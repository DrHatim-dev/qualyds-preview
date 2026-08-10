#!/usr/bin/env node
"use strict";
/* eslint-disable @typescript-eslint/no-require-imports */

const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const root = path.resolve(__dirname, "..");
const sourceConfigPath = path.join(root, "config", "agency-template-sources.json");
const mediaConfigPath = path.join(root, "config", "agency-media.json");
const outputRoot = path.join(root, "output", "imagegen", "agency");
const backupRoot = path.join(root, "output", "imagegen", "agency-generated-backup");
const stageRoot = path.join(root, ".tmp", "agency-preview-capture-stage");
const reportPath = path.join(root, ".tmp", "agency-preview-capture-report.json");

function loadPackage(name) {
  try {
    return require(name);
  } catch {
    // The Codex desktop runtime includes browser and image tooling outside the project.
  }

  const candidates = [
    process.env.PLAYWRIGHT_MODULE_DIR,
    process.env.NODE_PATH,
    process.env.USERPROFILE &&
      path.join(
        process.env.USERPROFILE,
        ".cache",
        "codex-runtimes",
        "codex-primary-runtime",
        "dependencies",
        "node",
        "node_modules",
      ),
  ]
    .filter(Boolean)
    .flatMap((candidate) => String(candidate).split(path.delimiter));

  for (const candidate of candidates) {
    const packagePath = path.join(candidate, name);
    if (!fs.existsSync(packagePath)) continue;
    try {
      return require(packagePath);
    } catch {
      // Keep looking for a usable copy.
    }
  }
  throw new Error(`Unable to load ${name}. Set NODE_PATH to a directory that contains it.`);
}

const { chromium } = loadPackage("playwright");
const sharp = loadPackage("sharp");

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

function assertInside(parent, target) {
  const relative = path.relative(path.resolve(parent), path.resolve(target));
  if (!relative || relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
    throw new Error(`Unsafe path outside ${parent}: ${target}`);
  }
}

function resetStage() {
  assertInside(path.join(root, ".tmp"), stageRoot);
  if (fs.existsSync(stageRoot)) fs.rmSync(stageRoot, { recursive: true, force: true });
  fs.mkdirSync(stageRoot, { recursive: true });
}

function orientationForSlot(slot) {
  if (slot.kind === "glb") return "square";
  const { width, height } = slot.posterSize;
  if (width / height > 1.05) return "landscape";
  if (width / height < 0.95) return "portrait";
  return "square";
}

function conceptSlugForSlot(slot) {
  return slot.id.replace(/-(primary|secondary|square)$/, "");
}

async function adaptPage(page, concept, variant) {
  await page.evaluate(
    ({ concept, variant }) => {
      const escaped = concept.replace.map((value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
      const replacements = escaped.map((value) => new RegExp(value, "gi"));
      const ignoredParents = new Set(["SCRIPT", "STYLE", "NOSCRIPT", "TEXTAREA"]);
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      const nodes = [];
      while (walker.nextNode()) nodes.push(walker.currentNode);

      for (const node of nodes) {
        if (!node.parentElement || ignoredParents.has(node.parentElement.tagName)) continue;
        let value = node.nodeValue || "";
        replacements.forEach((pattern) => {
          value = value.replace(pattern, concept.name);
        });
        value = value
          .replace(/[$€£]\s*[\d.,]+(?:[KMB])?/gi, "—")
          .replace(/\b\d+(?:[.,]\d+)?\s*%/g, "—")
          .replace(/\b\d{2,}\s*\+/g, "—");
        node.nodeValue = value;
      }

      for (const image of document.querySelectorAll("img")) {
        const identity = `${image.alt || ""} ${image.getAttribute("src") || ""}`;
        const matchesIdentity = replacements.some((pattern) => {
          pattern.lastIndex = 0;
          return pattern.test(identity);
        });
        if (!matchesIdentity) continue;
        const width = Math.max(Number(image.getAttribute("width")) || image.clientWidth || 180, 140);
        const height = Math.max(Number(image.getAttribute("height")) || image.clientHeight || 42, 36);
        const fontSize = Math.min(52, Math.max(18, Math.round(height * 0.34)));
        const svg =
          `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">` +
          `<rect width="100%" height="100%" fill="transparent"/>` +
          `<text x="50%" y="50%" dominant-baseline="middle" text-anchor="middle" font-family="Arial,sans-serif" ` +
          `font-size="${fontSize}" font-weight="700" fill="currentColor">` +
          `${concept.name.replaceAll("&", "&amp;").replaceAll("<", "&lt;")}</text></svg>`;
        image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
        image.alt = concept.name;
        image.style.objectFit = "contain";
      }

      for (const selector of [
        '[class*="testimonial" i]',
        '[id*="testimonial" i]',
        '[class*="client-logo" i]',
        '[class*="trusted" i]',
        '[class*="cookie" i]',
      ]) {
        document.querySelectorAll(selector).forEach((element) => {
          element.style.display = "none";
        });
      }

      const bannedClassTokens = /^(?:stat|stats|metric|metrics|counter|testimonial|testimonials|award|awards|rating|ratings|review|reviews|client-logo|client-logos|trusted|kpi|kpis|proof|results|numbers)$/i;
      for (const element of document.querySelectorAll("[class], [id]")) {
        const tokens = `${element.className?.toString() || ""} ${element.id || ""}`
          .split(/[^a-z0-9-]+/i)
          .filter(Boolean);
        if (tokens.some((token) => bannedClassTokens.test(token) || /^(?:stat|metric|counter)[-_]/i.test(token))) {
          element.style.display = "none";
        }
      }

      const claimWords = /\b(?:metrics?|clients?|awards?|results?|revenue|repeat-client|frames shot|campaigns delivered|engagements?|renewal rate|median time|api query|conversion growth)\b/i;
      const compactMetric = /(?:\b\d+(?:[.,]\d+)?\s*%|\b\d+(?:[.,]\d+)?\s*[x×]|\b\d+(?:[.,]\d+)?\s*[kmb]\b|\b\d+\s*d\b|\b\d{2,}\s*\+)/i;
      const standaloneNumber = /^\d{2,}(?:[.,]\d+)?$/;
      for (const element of document.querySelectorAll("body *")) {
        const leafLike =
          element.children.length === 0 ||
          /^(?:P|H1|H2|H3|H4|H5|H6|SPAN|STRONG|SMALL|EM|LABEL)$/i.test(element.tagName);
        if (!leafLike) continue;
        const text = (element.innerText || "").replace(/\s+/g, " ").trim();
        if (!text || text.length > 180) continue;
        if (claimWords.test(text) || compactMetric.test(text) || standaloneNumber.test(text)) {
          element.style.visibility = "hidden";
        }
      }

      document.querySelectorAll("iframe").forEach((frame) => frame.remove());
      document.documentElement.style.scrollBehavior = "auto";
      document.documentElement.style.scrollbarWidth = "none";
      document.body.style.scrollbarWidth = "none";
      document.body.style.minHeight = "100vh";

      document.querySelectorAll("[data-qualyds-preview-badge]").forEach((element) => element.remove());
      const badge = document.createElement("div");
      badge.setAttribute("data-qualyds-preview-badge", "");
      badge.innerHTML =
        `<span style="font-size:11px;letter-spacing:.16em;opacity:.72">CONCEPT FICTIF</span>` +
        `<strong style="font-size:18px;letter-spacing:-.02em">${concept.name}</strong>`;
      badge.style.cssText =
        "position:fixed;left:22px;bottom:22px;z-index:2147483647;display:flex;" +
        "flex-direction:column;gap:3px;padding:12px 16px;border-radius:12px;" +
        "background:rgba(10,10,10,.9);color:#fff;border:1px solid rgba(255,255,255,.18);" +
        "box-shadow:0 14px 38px rgba(0,0,0,.26);font-family:Arial,sans-serif;line-height:1.05;" +
        "backdrop-filter:blur(10px)";
      document.body.appendChild(badge);
      document.title = `${concept.name} — Concept fictif`;
      document.documentElement.dataset.qualydsVariant = variant;
    },
    { concept, variant },
  );
}

async function waitForVisuals(page) {
  await page
    .evaluate(async () => {
      if (document.fonts?.ready) await document.fonts.ready;
      await Promise.all(
        Array.from(document.images)
          .filter((image) => !image.complete)
          .map(
            (image) =>
              new Promise((resolve) => {
                image.addEventListener("load", resolve, { once: true });
                image.addEventListener("error", resolve, { once: true });
                setTimeout(resolve, 2500);
              }),
          ),
      );
    })
    .catch(() => {});
  await page.waitForTimeout(700);
}

async function captureSlot(browser, mediaConfig, concept, slot, target) {
  const orientation = orientationForSlot(slot);
  const viewport = mediaConfig.sourceSizes[orientation];
  const page = await browser.newPage({ viewport, deviceScaleFactor: 1 });
  await page.route("**/*", (route) => {
    const url = route.request().url();
    if (/google-analytics|googletagmanager|doubleclick|adsbygoogle|cloudflareinsights|softtor\.com/i.test(url)) {
      return route.abort();
    }
    return route.continue();
  });

  try {
    await page.goto(concept.demo, { waitUntil: "domcontentloaded", timeout: 60_000 });
    await waitForVisuals(page);
    const variant = slot.id.endsWith("-primary") ? "primary" : slot.id.endsWith("-square") ? "square" : "secondary";
    await adaptPage(page, concept, variant);
    const scrollRatio = variant === "secondary" ? 0.38 : variant === "square" ? 0.18 : 0;
    if (scrollRatio > 0) {
      await page.evaluate((ratio) => {
        const root = document.scrollingElement || document.documentElement;
        const maximum = Math.max(0, root.scrollHeight - window.innerHeight);
        window.scrollTo(0, Math.round(maximum * ratio));
      }, scrollRatio);
      await page.waitForTimeout(500);
    }
    await adaptPage(page, concept, variant);
    await page.screenshot({ path: target, type: "png", fullPage: false, animations: "disabled" });
  } finally {
    await page.close();
  }

  const metadata = await sharp(target).metadata();
  if (metadata.width !== viewport.width || metadata.height !== viewport.height) {
    const normalized = await sharp(target)
      .resize(viewport.width, viewport.height, { fit: "cover", position: "centre" })
      .png()
      .toBuffer();
    fs.writeFileSync(target, normalized);
  }
}

async function buildShowreelKeyframe(mediaConfig, target) {
  const names = [
    "aster-atelier-primary.png",
    "northline-homes-primary.png",
    "solace-skin-primary.png",
    "vela-coffee-primary.png",
    "kinetic-labs-primary.png",
    "foundry-ai-primary.png",
  ];
  const { width, height } = mediaConfig.sourceSizes.landscape;
  const gap = 8;
  const tileWidths = [677, 678, 677];
  const tileHeight = Math.floor((height - gap) / 2);
  const composites = [];
  for (let index = 0; index < names.length; index += 1) {
    const column = index % 3;
    const row = Math.floor(index / 3);
    const left = tileWidths.slice(0, column).reduce((sum, value) => sum + value, 0) + gap * column;
    const top = row * (tileHeight + gap);
    const input = await sharp(path.join(stageRoot, names[index]))
      .resize(tileWidths[column], tileHeight, { fit: "cover", position: "centre" })
      .png()
      .toBuffer();
    composites.push({ input, left, top });
  }
  const title = Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">` +
      `<rect x="0" y="${height - 132}" width="${width}" height="132" fill="rgba(0,0,0,.76)"/>` +
      `<text x="62" y="${height - 70}" fill="#fff" font-family="Arial" font-size="24" letter-spacing="6">QUALYDS</text>` +
      `<text x="62" y="${height - 31}" fill="#fff" font-family="Arial" font-size="42" font-weight="700">Nos sites en mouvement</text>` +
      `<text x="${width - 62}" y="${height - 45}" text-anchor="end" fill="#fff" font-family="Arial" font-size="19">CONCEPTS FICTIFS</text>` +
      `</svg>`,
  );
  await sharp({ create: { width, height, channels: 3, background: "#0b0b0b" } })
    .composite([...composites, { input: title, left: 0, top: 0 }])
    .png()
    .toFile(target);
}

function hashFile(file) {
  return crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
}

async function main() {
  const sourceConfig = readJson(sourceConfigPath);
  const mediaConfig = readJson(mediaConfigPath);
  if (sourceConfig.version !== 2 || sourceConfig.concepts.length !== 10) {
    throw new Error("agency-template-sources.json must contain exactly 10 concepts.");
  }
  if (mediaConfig.slots.length !== 22) {
    throw new Error("agency-media.json must contain exactly 22 slots.");
  }

  const concepts = new Map(sourceConfig.concepts.map((concept) => [concept.slug, concept]));
  const projectSlots = mediaConfig.slots.filter((slot) => slot.kind !== "showreel");
  for (const slot of projectSlots) {
    const slug = conceptSlugForSlot(slot);
    if (!concepts.has(slug)) throw new Error(`No licensed template source configured for ${slot.id}.`);
  }

  resetStage();
  const browser = await chromium.launch({ headless: true });
  try {
    for (const slot of projectSlots) {
      const concept = concepts.get(conceptSlugForSlot(slot));
      const target = path.join(stageRoot, slot.source);
      console.log(`Capturing ${slot.source} from ${concept.theme}...`);
      await captureSlot(browser, mediaConfig, concept, slot, target);
    }
  } finally {
    await browser.close();
  }

  await buildShowreelKeyframe(mediaConfig, path.join(stageRoot, "showreel-keyframe.png"));

  if (fs.existsSync(outputRoot) && !fs.existsSync(backupRoot)) {
    fs.cpSync(outputRoot, backupRoot, { recursive: true });
  }
  fs.mkdirSync(outputRoot, { recursive: true });

  const report = {
    generatedAt: new Date().toISOString(),
    provider: sourceConfig.provider,
    license: sourceConfig.license,
    files: [],
  };
  for (const slot of mediaConfig.slots) {
    const staged = path.join(stageRoot, slot.source);
    const destination = path.join(outputRoot, slot.source);
    if (!fs.existsSync(staged)) throw new Error(`Missing staged capture: ${slot.source}`);
    fs.copyFileSync(staged, destination);
    const metadata = await sharp(destination).metadata();
    const concept = slot.kind === "showreel" ? null : concepts.get(conceptSlugForSlot(slot));
    report.files.push({
      file: slot.source,
      width: metadata.width,
      height: metadata.height,
      sha256: hashFile(destination),
      source: concept?.source || "Qualyds montage",
      demo: concept?.demo || null,
    });
  }
  fs.mkdirSync(path.dirname(reportPath), { recursive: true });
  fs.writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  console.log(`Captured ${report.files.length} licensed web-design preview sources.`);
  console.log(`Report: ${reportPath}`);
}

main().catch((error) => {
  console.error(error.stack || error.message || error);
  process.exitCode = 1;
});
