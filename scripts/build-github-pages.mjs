#!/usr/bin/env node

import {
  cp,
  mkdir,
  readFile,
  readdir,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const publicDir = path.join(projectRoot, "public");
const outputDir = path.join(projectRoot, "dist-pages");
const templatePath = path.join(publicDir, "vendor", "index.html");
const contentPath = path.join(projectRoot, "content", "agency.fr.json");
const repositoryName = process.env.GITHUB_REPOSITORY?.split("/").at(-1) || "qualyds-preview";
const configuredBasePath = process.env.GITHUB_PAGES_BASE_PATH || `/${repositoryName}`;
const basePath = `/${configuredBasePath.replace(/^\/+|\/+$/g, "")}`;
const nuxtDataPattern =
  /(<script type="application\/json" id="__NUXT_DATA__"[^>]*)(>)([\s\S]*?)(<\/script>)/;
const textExtensions = new Set([
  ".css",
  ".html",
  ".js",
  ".json",
  ".map",
  ".svg",
  ".txt",
  ".webmanifest",
  ".xml",
]);
const publicRootPattern =
  /(?<![A-Za-z0-9.:/])\/(assets|images|lotties|media|sounds|vendor|webgl)(?=\/)/g;
const rootPayloadPattern = /(?<![A-Za-z0-9.:/])\/_payload\.json/g;

function escapeHtml(value) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function routePayloadPath(routePath) {
  return routePath === "/" ? "/_payload.json" : `${routePath}/_payload.json`;
}

function directRoutePayload(match, routePath) {
  if (routePath === "/") return match[0];

  const flattened = JSON.parse(match[3]);
  const root = flattened[0];
  if (!root || Array.isArray(root) || typeof root !== "object") {
    throw new Error("Invalid Nuxt payload root");
  }

  root.path = flattened.push(routePath) - 1;
  let falseIndex = flattened.findIndex((value) => value === false);
  if (falseIndex === -1) falseIndex = flattened.push(false) - 1;
  root.serverRendered = falseIndex;

  const openingTag = match[1]
    .replace(/data-ssr="[^"]*"/, 'data-ssr="false"')
    .replace(
      /data-src="[^"]*"/,
      `data-src="${basePath}${routePayloadPath(routePath)}"`,
    );
  const inlinePayload = JSON.stringify(flattened).replaceAll("<", "\\u003c");
  return `${openingTag}${match[2]}${inlinePayload}${match[4]}`;
}

function accessibleRouteText(routePath, content) {
  const sharedHome = [
    content.home.hero.replace(/<br\s*\/?\s*>/gi, " "),
    content.home.showreelLegend,
    content.home.methodEyebrow,
    content.home.missionEyebrow,
  ];
  if (routePath === "/") {
    return [...sharedHome, ...content.projects.map((project) => project.title)].join(" · ");
  }
  if (routePath === "/projects") {
    return [
      content.global.projectsIntro,
      ...content.projects.map((project) => project.title),
    ].join(" · ");
  }
  if (routePath.startsWith("/projects/")) {
    const slug = routePath.slice("/projects/".length);
    const project = content.projects.find((item) => item.slug === slug);
    return project
      ? `${project.title} · ${content.global.projectPlaceholderLabel}`
      : content.global.projectPlaceholderLabel;
  }
  if (routePath === "/the-studio") {
    return [
      ...content.studio.map((section) => section.title),
      content.brand.email,
      content.brand.location,
    ].join(" · ");
  }
  const studioSlug = routePath.slice("/the-studio/".length);
  return content.studio.find((item) => item.slug === studioSlug)?.title || "Qualyds";
}

function renderRoute(template, content, routePath) {
  const match = nuxtDataPattern.exec(template);
  if (!match) throw new Error("Nuxt payload marker not found");
  const routePayload = directRoutePayload(match, routePath);
  const accessibleText = escapeHtml(accessibleRouteText(routePath, content));
  const accessibleMarkup =
    `<div data-qualyds-accessible-route style="position:absolute!important;width:1px!important;height:1px!important;` +
    `padding:0!important;margin:-1px!important;overflow:hidden!important;clip:rect(0,0,0,0)!important;` +
    `white-space:nowrap!important;border:0!important">${accessibleText}</div>`;
  return (
    template.slice(0, match.index) +
    routePayload +
    accessibleMarkup +
    template.slice(match.index + match[0].length)
  );
}

function applyPagesBasePath(source) {
  let output = source
    .replace(
      /app:\{baseURL:"\/",buildAssetsDir:"\/assets\/",cdnURL:""\}/g,
      `app:{baseURL:"${basePath}/",buildAssetsDir:"assets/",cdnURL:""}`,
    )
    .replace(publicRootPattern, `${basePath}/$1`)
    .replace(rootPayloadPattern, `${basePath}/_payload.json`);

  // These are server-rendered anchors only. Nuxt uses app.baseURL for all
  // hydrated navigation and keeps route payloads expressed from the app root.
  output = output.replace(
    /(href|action)="\/(projects|the-studio)(?=\/|"|#|\?)/g,
    `$1="${basePath}/$2`,
  );
  return output;
}

async function transformTextFiles(directory) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const entryPath = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      await transformTextFiles(entryPath);
      continue;
    }
    if (!textExtensions.has(path.extname(entry.name).toLowerCase())) continue;
    const source = await readFile(entryPath, "utf8");
    const transformed = applyPagesBasePath(source);
    if (transformed !== source) await writeFile(entryPath, transformed, "utf8");
  }
}

async function assertOutput(routes) {
  const requiredFiles = [
    "index.html",
    ".nojekyll",
    "assets/entry.nmlBdY4S.js",
    "media/agency/showreel/showreel.mp4",
    ...routes.map((routePath) =>
      routePath === "/" ? "index.html" : `${routePath.slice(1)}/index.html`,
    ),
  ];
  for (const relativePath of new Set(requiredFiles)) {
    const info = await stat(path.join(outputDir, relativePath));
    if (!info.isFile()) throw new Error(`Missing Pages output: ${relativePath}`);
  }

  const entry = await readFile(path.join(outputDir, "index.html"), "utf8");
  if (!entry.includes(`baseURL:"${basePath}/"`)) {
    throw new Error("Pages baseURL was not applied to index.html");
  }
  if (/(?:href|src|data-src)="\/(?:assets|images|lotties|media|sounds|vendor|webgl)\//.test(entry)) {
    throw new Error("Root-relative public asset remains in index.html");
  }
}

async function main() {
  const [template, contentText] = await Promise.all([
    readFile(templatePath, "utf8"),
    readFile(contentPath, "utf8"),
  ]);
  const content = JSON.parse(contentText);
  const routes = [
    "/",
    "/projects",
    ...content.projects.map((project) => `/projects/${project.slug}`),
    "/the-studio",
    ...content.studio.map((section) => `/the-studio/${section.slug}`),
  ];

  await rm(outputDir, { recursive: true, force: true });
  await mkdir(outputDir, { recursive: true });
  await cp(publicDir, outputDir, { recursive: true });

  for (const routePath of routes) {
    const targetPath =
      routePath === "/"
        ? path.join(outputDir, "index.html")
        : path.join(outputDir, routePath.slice(1), "index.html");
    await mkdir(path.dirname(targetPath), { recursive: true });
    await writeFile(targetPath, renderRoute(template, content, routePath), "utf8");
  }

  await writeFile(path.join(outputDir, ".nojekyll"), "", "utf8");
  await transformTextFiles(outputDir);
  await assertOutput(routes);
  console.log(`GitHub Pages output: ${path.relative(projectRoot, outputDir)}`);
  console.log(`Base path: ${basePath}/`);
  console.log(`Static routes: ${routes.length}`);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
