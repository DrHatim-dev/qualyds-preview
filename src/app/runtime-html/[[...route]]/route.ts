import { readFile } from "node:fs/promises";
import path from "node:path";

export const dynamic = "force-dynamic";

const templatePath = path.join(process.cwd(), "public", "vendor", "index.html");
const contentPath = path.join(process.cwd(), "content", "agency.fr.json");
const nuxtDataPattern =
  /(<script type="application\/json" id="__NUXT_DATA__"[^>]*)(>)([\s\S]*?)(<\/script>)/;
const allowedRoutePattern =
  /^\/(?:projects(?:\/[a-z0-9-]+)?|the-studio(?:\/[a-z0-9-]+)?)?$/;

let templatePromise: Promise<string> | null = null;
let contentPromise: Promise<AgencyContent> | null = null;

type AgencyContent = {
  brand: { email: string; location: string };
  global: { projectsIntro: string; projectPlaceholderLabel: string };
  home: {
    hero: string;
    showreelLegend: string;
    methodEyebrow: string;
    missionEyebrow: string;
  };
  projects: Array<{ slug: string; title: string }>;
  studio: Array<{ slug: string; title: string }>;
};

function loadTemplate() {
  templatePromise ??= readFile(templatePath, "utf8");
  return templatePromise;
}

function loadContent() {
  contentPromise ??= readFile(contentPath, "utf8").then(
    (text) => JSON.parse(text) as AgencyContent,
  );
  return contentPromise;
}

function routeFromSegments(segments: string[] | undefined) {
  if (!segments?.length || (segments.length === 1 && segments[0] === "home")) return "/";
  const routePath = `/${segments.join("/")}`;
  return allowedRoutePattern.test(routePath) ? routePath : null;
}

function escapeHtml(value: string) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function routePayloadPath(routePath: string) {
  return routePath === "/" ? "/_payload.json" : `${routePath}/_payload.json`;
}

function isKnownRoute(routePath: string, content: AgencyContent) {
  if (["/", "/projects", "/the-studio"].includes(routePath)) return true;
  if (routePath.startsWith("/projects/")) {
    const slug = routePath.slice("/projects/".length);
    return content.projects.some((project) => project.slug === slug);
  }
  if (routePath.startsWith("/the-studio/")) {
    const slug = routePath.slice("/the-studio/".length);
    return content.studio.some((section) => section.slug === slug);
  }
  return false;
}

function directRoutePayload(
  match: RegExpExecArray,
  routePath: string,
) {
  if (routePath === "/") return match[0];

  const flattened = JSON.parse(match[3]) as Array<unknown>;
  const root = flattened[0];
  if (!root || Array.isArray(root) || typeof root !== "object") {
    throw new Error("Invalid Nuxt payload root");
  }

  const rootRecord = root as Record<string, number>;
  rootRecord.path = flattened.push(routePath) - 1;
  let falseIndex = flattened.findIndex((value) => value === false);
  if (falseIndex === -1) falseIndex = flattened.push(false) - 1;
  rootRecord.serverRendered = falseIndex;

  const openingTag = match[1]
    .replace(/data-ssr="[^"]*"/, 'data-ssr="false"')
    .replace(/data-src="[^"]*"/, `data-src="${routePayloadPath(routePath)}"`);
  const inlinePayload = JSON.stringify(flattened).replaceAll("<", "\\u003c");
  return `${openingTag}${match[2]}${inlinePayload}${match[4]}`;
}

function accessibleRouteText(routePath: string, content: AgencyContent) {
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
  const section = content.studio.find((item) => item.slug === studioSlug);
  return section?.title || "Qualyds";
}

export async function GET(
  _request: Request,
  context: { params: Promise<{ route?: string[] }> },
) {
  const { route } = await context.params;
  const routePath = routeFromSegments(route);
  if (!routePath) return new Response("Not found", { status: 404 });

  const [template, content] = await Promise.all([loadTemplate(), loadContent()]);
  if (!isKnownRoute(routePath, content)) {
    return new Response("Not found", { status: 404 });
  }
  const match = nuxtDataPattern.exec(template);
  if (!match) return new Response("Nuxt payload marker not found", { status: 500 });
  const routePayload = directRoutePayload(match, routePath);
  const accessibleText = escapeHtml(accessibleRouteText(routePath, content));
  const accessibleMarkup =
    `<div data-qualyds-accessible-route style="position:absolute!important;width:1px!important;height:1px!important;` +
    `padding:0!important;margin:-1px!important;overflow:hidden!important;clip:rect(0,0,0,0)!important;` +
    `white-space:nowrap!important;border:0!important">${accessibleText}</div>`;
  const html =
    template.slice(0, match.index) +
    routePayload +
    accessibleMarkup +
    template.slice(match.index + match[0].length);

  return new Response(html, {
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Qualyds-Route": routePath,
    },
  });
}

export async function POST() {
  return new Response(null, { status: 204 });
}
