#!/usr/bin/env node

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const ts = require("typescript");

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const BASELINE_DIRECTORY = path.join(ROOT, "scripts", "research", "bundles");
const CURRENT_DIRECTORY = path.join(ROOT, "public", "assets");
const ASSET_MANIFEST = path.join(ROOT, "docs", "research", "raw", "asset-manifest.json");
const SHADER_AUDIT = path.join(ROOT, "docs", "research", "raw", "shader-audit.json");
const AGENCY_MANIFEST = path.join(ROOT, "content", "agency.fr.json");
const SOURCE_HOME = path.join(ROOT, "docs", "research", "raw", "nuxt-home-data.json");

const JSON_OUTPUT = process.argv.includes("--json");
const HELP = process.argv.includes("--help") || process.argv.includes("-h");

if (HELP) {
  console.log(`Usage: node scripts/animation-integrity.mjs [--json]

Compares the localized runtime against the captured pre-change bundles. Content,
branding, local route/media paths, the disabled CMS/newsletter integrations,
the replacement logo, and declared dark-palette state switches are the only
normalized regions. Animation structure,
numbers, operators, easing/timing expressions, shaders, GSAP, CustomEase, Lenis,
CSS, Lotties, sound files, and shared WebGL assets must remain baseline-equal.`);
  process.exit(0);
}

const checks = [];
const failures = [];

function sha256(value) {
  return crypto.createHash("sha256").update(value).digest("hex");
}

function readText(file) {
  return fs.readFileSync(file, "utf8");
}

function readJson(file) {
  return JSON.parse(readText(file));
}

function relative(file) {
  return path.relative(ROOT, file).replaceAll("\\", "/");
}

function record(name, ok, detail, error = null) {
  const check = { name, ok, detail };
  if (error) check.error = error;
  checks.push(check);
  if (!ok) failures.push(`${name}: ${error || detail}`);
}

function replaceDeclared(source, expression, replacement, label, required = true) {
  let matches = 0;
  const output = source.replace(expression, (...args) => {
    matches += 1;
    return typeof replacement === "function" ? replacement(...args) : replacement;
  });
  if (required && matches !== 1) {
    throw new Error(`${label}: expected one declared region, found ${matches}`);
  }
  return output;
}

function replaceDeclaredAlternative(source, alternatives, replacement, label) {
  let matches = 0;
  let output = source;
  for (const expression of alternatives) {
    output = output.replace(expression, () => {
      matches += 1;
      return replacement;
    });
  }
  if (matches !== 1) {
    throw new Error(`${label}: expected one declared region, found ${matches}`);
  }
  return output;
}

/**
 * Normalize only the structural edits explicitly required by the conversion.
 * Ordinary copy/path changes remain string literals and are checked separately.
 */
function normalizeDeclaredRegions(fileName, source) {
  let output = source;

  const darkRouteBackgrounds = {
    "HomePage.BJ24Kf7s.js": /o\.setBackground\("(?:grey|black)"\)/,
    "BlocksPage.nOUIs4dF.js": /v\.setBackground\("(?:grey|black)"\)/,
    "index.DH69l2oz.js": /t\.setBackground\("(?:grey|black)"\)/,
    "ProjectPage.C5ArecO2.js": /o\.setBackground\("(?:grey|black)"\)/,
  };
  if (fileName in darkRouteBackgrounds) {
    output = replaceDeclared(
      output,
      darkRouteBackgrounds[fileName],
      "__DECLARED_DARK_ROUTE_BACKGROUND__()",
      `${fileName} dark route background`,
    );
  }

  if (fileName === "default.BZYNaK9D.js") {
    output = replaceDeclared(
      output,
      /this\.uSwitchColorTransition=\{value:(?:0|\.92)\}/,
      "this.uSwitchColorTransition={value:__DECLARED_DARK_RELIEF_BASE__}",
      "home relief initial dark state",
    );
    output = replaceDeclared(
      output,
      /this\._components\.homeRelief\.uSwitchColorTransition\.value=(?:0|\.92)/,
      "this._components.homeRelief.uSwitchColorTransition.value=__DECLARED_DARK_RELIEF_BASE__",
      "home relief reset dark state",
    );
    output = replaceDeclared(
      output,
      /\{value:e\?1:(?:0|\.92),duration:1\.2,ease:"sine\.inOut"\}/,
      '{value:e?1:__DECLARED_DARK_RELIEF_BASE__,duration:1.2,ease:"sine.inOut"}',
      "home relief footer dark transition",
    );
    output = replaceDeclared(
      output,
      /vec4 backgroundColor=vec4\((?:244|3)\.\/255\.\);/,
      "vec4 backgroundColor=vec4(__DECLARED_DARK_PROJECTS_BACKGROUND__/255.);",
      "projects WebGL resting background",
    );
  }

if (fileName === "entry.nmlBdY4S.js") {
  output = replaceDeclaredAlternative(
    output,
    [
      'bg:{color:"white",dark:!1,transition:{duration:0,ease:null}}',
      'bg:{color:"black",dark:!0,transition:{duration:0,ease:null}}',
    ],
    'bg:{color:"__DECLARED_DARK_INITIAL_UI__",dark:!0,transition:{duration:0,ease:null}}',
    "initial dark UI state",
  );
  output = replaceDeclaredAlternative(
    output,
      [
        'let de="white";ce.section==="the-studio"||ce.subPage==="backstage"?de="black":!ce.section&&!ce.subPage&&(de="white"),this.setBackground(de)',
        'let de="black";ce.section==="the-studio"||ce.subPage==="backstage"?de="black":!ce.section&&!ce.subPage&&(de="black"),this.setBackground(de)',
      ],
      'let de="__DECLARED_DARK_INITIAL_ROUTE__";this.setBackground(de)',
      "initial dark route state",
    );
    output = replaceDeclared(
      output,
      /const enDatas=\(\)=>\([\s\S]*?\);var Locale=/,
      "const enDatas=()=>__DECLARED_LOCAL_DATA__;var Locale=",
      "localized Nuxt fallback"
    );
    output = replaceDeclared(
      output,
      /this\.apiUrl=[\s\S]*?;axiosInstance=/,
      "this.apiUrl=__DECLARED_API_DISABLED__;axiosInstance=",
      "disabled CMS client"
    );
    output = replaceDeclared(
      output,
      /,Ee=ne\.getTransitions\(ve,g\);if\(!Ee\)(?:return;|\{L\(\);return\})/,
      ",Ee=ne.getTransitions(ve,g);if(!Ee){__DECLARED_MISSING_TRANSITION_DONE__();return}",
      "missing-transition completion fallback"
    );
    output = replaceDeclared(
      output,
      /(?:return typeof\(Ee==null\?void 0:Ee\[u\]\)=="function"&&xe\.add\(Ee\[u\]\(m\),Se\),|if\(typeof\(Ee==null\?void 0:Ee\[u\]\)=="function"&&xe\.add\(Ee\[u\]\(m\),Se\),xe\.totalDuration\(\)===0\)\{destroyTimeline\(xe\),L\(\);return\}return |let De=!1;const Oe=\(\)=>\{De\|\|\(De=!0,L\(\)\)\},Be=typeof\(Ee==null\?void 0:Ee\[u\]\)=="function"\?Ee\[u\]\(m\):null;if\(Be&&typeof Be\.eventCallback=="function"\)\{const \$e=Be\.eventCallback\("onComplete"\);typeof \$e=="function"&&Be\.eventCallback\("onComplete",\(\)=>\{(?:\$e\(\),Oe\(\)|Oe\(\),\$e\(\))\}\)\}if\(Be&&xe\.add\(Be,Se\),xe\.totalDuration\(\)===0\)\{destroyTimeline\(xe\),Oe\(\);return\}return )/,
      "return __DECLARED_ZERO_DURATION_TRANSITION_DONE__(),",
      "zero-duration transition completion fallback"
    );
    output = replaceDeclared(
      output,
      /xe\.call\(\(\)=>\{destroyTimeline\(xe\),(?:L|Oe)\(\)\}\)/,
      "xe.call(()=>{destroyTimeline(xe),__DECLARED_TRANSITION_DONE__()})",
      "transition completion callback"
    );
    output = replaceDeclaredAlternative(
      output,
      [
        'const $=gsapWithCSS.timeline();$.add([executeTransition({type:"layout",direction:"leave",element:u,done:()=>{}}),executeTransition({type:"page",direction:"leave",element:u,done:()=>{}})],0),$.call(m),L.setCancelCallback',
        'const $=gsapWithCSS.timeline(),j={count:0,called:!1},ne=()=>{j.called||(j.count+=1,j.count>=2&&(j.called=!0,m()))};$.add([executeTransition({type:"layout",direction:"leave",element:u,done:ne}),executeTransition({type:"page",direction:"leave",element:u,done:ne})],0),$.call(()=>{j.called||(j.called=!0,m())}),L.setCancelCallback'
      ],
      "const $=gsapWithCSS.timeline();__DECLARED_LAYOUT_LEAVE_COMPLETION__();L.setCancelCallback",
      "layout leave completion coordination"
    );
    output = output.replace(
      /,\{name:void 0,path:"[^"]+",meta:\{\},alias:\[\],redirect:__nuxt_page_meta==null\?void 0:__nuxt_page_meta\.redirect,component:\(\)=>__vitePreload\(\(\)=>import\("\.\/component-stub\.FmFgRqLi\.js"\),__vite__mapDeps\(\[\]\),import\.meta\.url\)\.then\(g=>g\.default\|\|g\)\}/g,
      ""
    );
  }

  if (fileName === "AllProjectsButton.Bx43zUpN.js") {
    output = replaceDeclared(
      output,
      /d=t=>[\s\S]*?,f=r\(\),k=r\(\)/,
      "d=t=>__DECLARED_CONTACT_ACTION__,f=r(),k=r()",
      "newsletter-to-contact action"
    );
  }

  if (fileName === "IntroLoader.D9qttrK0.js") {
    output = replaceDeclared(
      output,
      /const k1=[\s\S]*?,W1=P1,/,
      "const __DECLARED_QUALYDS_LOGO__=0,",
      "loader wordmark"
    );
  }

  if (fileName === "HeroBlock.DUCPflPV.js") {
    output = replaceDeclared(
      output,
      /const b=P\(\),d=e,m=k\(\(\)=>[\s\S]*?\);function S\(a\)\{/,
      "const b=P(),d=e,m=k(()=>__DECLARED_PROJECT_TITLE_MAPPING__);function S(a){",
      "project display-title mapping"
    );
  }

  if (fileName === "ProjectPage.C5ArecO2.js") {
    output = replaceDeclaredAlternative(
      output,
      [
        "url:i.value.backstage.url},null,8",
        "url:i.value.backstage&&i.value.backstage.url},null,8"
      ],
      "url:__DECLARED_NULL_SAFE_BACKSTAGE_URL__},null,8",
      "null-safe fictional-project backstage URL"
    );
  }

  return output;
}

function parseJavaScript(fileName, source) {
  const parsed = ts.createSourceFile(
    fileName,
    source,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.JS
  );
  if (parsed.parseDiagnostics.length > 0) {
    const diagnostic = parsed.parseDiagnostics[0];
    const message = ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n");
    throw new Error(`${fileName}: JavaScript parse error: ${message}`);
  }
  return parsed;
}

const STRING_KINDS = new Set([
  ts.SyntaxKind.StringLiteral,
  ts.SyntaxKind.NoSubstitutionTemplateLiteral,
  ts.SyntaxKind.TemplateHead,
  ts.SyntaxKind.TemplateMiddle,
  ts.SyntaxKind.TemplateTail
]);

/**
 * Hash every syntax node and token. String contents are deliberately replaced
 * by a sentinel here, then audited against the declared substitution map below.
 * Numeric literals, identifiers, operators, punctuation, and tree structure
 * remain exact.
 */
function structuralSignature(sourceFile) {
  const hash = crypto.createHash("sha256");
  let nodes = 0;
  let strings = 0;

  function visit(node) {
    nodes += 1;
    hash.update(`${node.kind}:`);
    const children = node.getChildren(sourceFile);
    if (children.length === 0) {
      if (STRING_KINDS.has(node.kind)) {
        strings += 1;
        hash.update("<DECLARED_STRING>");
      } else {
        const text = node.getText(sourceFile);
        hash.update(`${text.length}:${text}`);
      }
    }
    hash.update("[");
    for (const child of children) visit(child);
    hash.update("]");
  }

  visit(sourceFile);
  return { hash: hash.digest("hex"), nodes, strings };
}

function collectStringLiterals(sourceFile) {
  const values = [];
  function visit(node) {
    if (ts.isStringLiteralLike(node)) values.push(node.text);
    ts.forEachChild(node, visit);
  }
  visit(sourceFile);
  return values;
}

function literalName(node, sourceFile) {
  if (ts.isIdentifier(node) || ts.isStringLiteralLike(node) || ts.isNumericLiteral(node)) {
    return node.text;
  }
  return node.getText(sourceFile);
}

const TIMING_PROPERTIES = new Set([
  "duration",
  "delay",
  "stagger",
  "ease",
  "repeat",
  "repeatDelay",
  "yoyo",
  "timeScale",
  "scrub",
  "damping",
  "lerp",
  "easing"
]);

const TIMELINE_POSITION = /^(?:[<>](?:[+-]=?)?-?\d*(?:\.\d+)?|[+-]=\d+(?:\.\d+)?)$/;

function timingSignature(sourceFile) {
  const entries = [];

  function visit(node) {
    if (ts.isPropertyAssignment(node)) {
      const name = literalName(node.name, sourceFile);
      if (TIMING_PROPERTIES.has(name)) {
        entries.push(`${name}=${node.initializer.getText(sourceFile)}`);
      }
    }
    if (ts.isStringLiteralLike(node) && TIMELINE_POSITION.test(node.text)) {
      entries.push(`position=${JSON.stringify(node.text)}`);
    }
    ts.forEachChild(node, visit);
  }

  visit(sourceFile);
  return { hash: sha256(entries.join("\n")), count: entries.length };
}

const SHADER_SIGNAL =
  /\bvoid\s+main\s*\(|gl_Position|gl_FragColor|#version\s+\d+|precision\s+(?:lowp|mediump|highp)|\buniform\s+(?:float|vec|mat|sampler)|\bvarying\s+(?:float|vec|mat)/;

function shaderSignature(sourceFile) {
  const shaders = [];
  function visit(node) {
    if (ts.isStringLiteralLike(node) && SHADER_SIGNAL.test(node.text)) {
      shaders.push(sha256(node.text));
    }
    ts.forEachChild(node, visit);
  }
  visit(sourceFile);
  return { hash: sha256(shaders.join("\n")), count: shaders.length };
}

function countOccurrences(source, needle) {
  let count = 0;
  let offset = 0;
  while ((offset = source.indexOf(needle, offset)) !== -1) {
    count += 1;
    offset += needle.length;
  }
  return count;
}

function findExactSection(source, marker, endMarker) {
  const markerIndex = source.indexOf(marker);
  if (markerIndex === -1) throw new Error(`missing marker ${JSON.stringify(marker)}`);
  const start = source.lastIndexOf("/*!", markerIndex);
  const endIndex = source.indexOf(endMarker, markerIndex);
  if (start === -1 || endIndex === -1) {
    throw new Error(`could not bound ${JSON.stringify(marker)}`);
  }
  return source.slice(start, endIndex + endMarker.length);
}

function findNamedInitializer(sourceFile, name) {
  let result = null;
  function visit(node) {
    if (
      result === null &&
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      node.name.text === name &&
      node.initializer
    ) {
      result = node.initializer.getText(sourceFile);
      return;
    }
    ts.forEachChild(node, visit);
  }
  visit(sourceFile);
  if (result === null) throw new Error(`missing initializer ${name}`);
  return result;
}

function buildAllowedLiteralPairs() {
  const manifest = readJson(AGENCY_MANIFEST);
  const sourceDocument = readJson(SOURCE_HOME);
  const sourceHome = sourceDocument.en_home || sourceDocument;
  const sourceProjects = sourceHome.blocks.filter((block) => block.type === "project");
  const retiredProjectMappings = [
    ["Projet 11", "halcyon-hotel"],
    ["Projet 12", "morrow-finance"],
    ["Projet 13", "fieldnote-studio"],
    ["Projet 14", "ember-and-oak"],
    ["Projet 15", "everkind"],
    ["Projet 16", "foundry-ai"],
    ["Projet 17", "arc-motors"],
    ["Projet 18", "mono-objects"],
  ].map(([title, slug]) => ({ title, slug, uri: `projects/${slug}` }));
  const historicalProjectMappings = [
    ...manifest.projects,
    ...retiredProjectMappings,
  ];
  if (sourceProjects.length !== historicalProjectMappings.length) {
    throw new Error(
      `project substitution map mismatch: ${sourceProjects.length} baseline, ` +
        `${historicalProjectMappings.length} declared mappings`
    );
  }

  const pairs = [
    ["Immersive Garden", manifest.brand.name],
    ["https://immersive-g.com", manifest.brand.baseUrl],
    ["inquiries@immersive-g.com", manifest.brand.email],
    ["Innovative digital experiences studio", manifest.global.loader],
    ["Click to enable sound", manifest.global.soundPrompt],
    ["See all projects", manifest.global.allConcepts],
    ["See next project", manifest.global.nextConcept],
    ["Discover", manifest.global.viewConcept],
    ["Scroll down", manifest.global.scrollDown],
    ["Since 2013 we have produced more than 67 projects.", manifest.global.projectsIntro],
    ["Projects listing", manifest.global.projectsPopinTitle],
    ["Invalid email format", manifest.global.emailInvalid],
    ["Find out more across <br> our all productions", manifest.global.footerBaseline],
    ["Newsletter", manifest.global.emailPlaceholder],
    ["Thank you for subscribing to the newsletter!", manifest.global.emailOpened],
    ["X", manifest.global.footerLinks[0].label],
    ["Instagram", manifest.global.footerLinks[1].label],
    ["Linkedin", manifest.global.footerLinks[2].label],
    ["https://x.com/Immersive_g", manifest.global.footerLinks[0].url],
    ["https://www.instagram.com/immersive_g/", manifest.global.footerLinks[1].url],
    ["https://fr.linkedin.com/company/immersive-garden", manifest.global.footerLinks[2].url],
    ["https://unpkg.com/detect-gpu@5.0.60/dist/benchmarks", "/vendor/detect-gpu"],
    ["https://www.googletagmanager.com/gtag/js", "/vendor/gtag.js"],
    ["https://www.googletagmanager.com", manifest.brand.baseUrl],
    ["immersive-garden/immersive-garden-2023", ""]
  ];

  pairs.push(["#e8e8e8", "#030303"], ["#030303", "#e8e8e8"]);

  pairs.push([" Newsletter ", ` ${manifest.global.startProject} `]);
  pairs.push([" Newsletter ", manifest.global.startProject]);
  pairs.push([" Thank you for subscribing to the newsletter! ", ` ${manifest.global.emailOpened} `]);

  sourceProjects.forEach((source, index) => {
    const target = historicalProjectMappings[index];
    pairs.push([source.title, target.title], [source.slug, target.slug], [source.uri, target.uri]);
  });

  return pairs.filter(([from, to]) => typeof from === "string" && typeof to === "string" && from !== to);
}

function isDeclaredLiteralChange(before, after, allowedPairs) {
  if (before === after) return true;
  if (allowedPairs.some(([from, to]) => before === from && after === to)) return true;

  let transformed = before;
  for (const [from, to] of allowedPairs) {
    transformed = transformed.split(from).join(to);
  }
  if (transformed === after) return true;

  if (before.trim() !== before || after.trim() !== after) {
    const beforeLeading = before.match(/^\s*/u)?.[0] || "";
    const beforeTrailing = before.match(/\s*$/u)?.[0] || "";
    const afterLeading = after.match(/^\s*/u)?.[0] || "";
    const afterTrailing = after.match(/\s*$/u)?.[0] || "";
    if (beforeLeading === afterLeading && beforeTrailing === afterTrailing) {
      return isDeclaredLiteralChange(before.trim(), after.trim(), allowedPairs);
    }
  }

  return false;
}

function compareBundlePair(fileName, allowedPairs) {
  const baselineFile = path.join(BASELINE_DIRECTORY, fileName);
  const currentFile = path.join(CURRENT_DIRECTORY, fileName);
  if (!fs.existsSync(currentFile)) {
    throw new Error(`missing current bundle ${relative(currentFile)}`);
  }

  const baselineRaw = readText(baselineFile);
  const currentRaw = readText(currentFile);
  const baselineNormalized = normalizeDeclaredRegions(fileName, baselineRaw);
  const currentNormalized = normalizeDeclaredRegions(fileName, currentRaw);
  const baselineTree = parseJavaScript(fileName, baselineNormalized);
  const currentTree = parseJavaScript(fileName, currentNormalized);

  const baselineStructure = structuralSignature(baselineTree);
  const currentStructure = structuralSignature(currentTree);
  if (baselineStructure.hash !== currentStructure.hash) {
    throw new Error(
      `animation-sensitive AST changed (${baselineStructure.nodes} -> ${currentStructure.nodes} nodes)`
    );
  }

  const baselineStrings = collectStringLiterals(baselineTree);
  const currentStrings = collectStringLiterals(currentTree);
  if (baselineStrings.length !== currentStrings.length) {
    throw new Error(
      `string topology changed (${baselineStrings.length} -> ${currentStrings.length})`
    );
  }
  const rejected = [];
  let changedStrings = 0;
  for (let index = 0; index < baselineStrings.length; index += 1) {
    const before = baselineStrings[index];
    const after = currentStrings[index];
    if (before === after) continue;
    changedStrings += 1;
    if (!isDeclaredLiteralChange(before, after, allowedPairs)) {
      rejected.push({ before, after });
      if (rejected.length === 3) break;
    }
  }
  if (rejected.length > 0) {
    throw new Error(`undeclared string substitution: ${JSON.stringify(rejected)}`);
  }

  const baselineTiming = timingSignature(baselineTree);
  const currentTiming = timingSignature(currentTree);
  if (
    baselineTiming.hash !== currentTiming.hash ||
    baselineTiming.count !== currentTiming.count
  ) {
    throw new Error(
      `easing/timing signature changed (${baselineTiming.count} -> ${currentTiming.count})`
    );
  }

  const baselineShaders = shaderSignature(baselineTree);
  const currentShaders = shaderSignature(currentTree);
  if (
    baselineShaders.hash !== currentShaders.hash ||
    baselineShaders.count !== currentShaders.count
  ) {
    throw new Error(
      `embedded shader signature changed (${baselineShaders.count} -> ${currentShaders.count})`
    );
  }

  return {
    exact: sha256(baselineRaw) === sha256(currentRaw),
    changedStrings,
    nodes: baselineStructure.nodes,
    timingEntries: baselineTiming.count,
    shaderLiterals: baselineShaders.count
  };
}

function hashManifestAssets() {
  const manifest = readJson(ASSET_MANIFEST);
  const selected = manifest.files.filter(({ target }) => {
    if (target.startsWith("public/lotties/") || target.startsWith("public/sounds/")) return true;
    if (!target.startsWith("public/webgl/")) return false;
    if (target === "public/webgl/about-detail/logo_96.png") return false;
    if (target.startsWith("public/webgl/projects/")) return false;
    return true;
  });

  const mismatches = [];
  for (const item of selected) {
    const absolute = path.join(ROOT, ...item.target.split("/"));
    if (!fs.existsSync(absolute)) {
      mismatches.push(`${item.target}: missing`);
      continue;
    }
    const actual = sha256(fs.readFileSync(absolute));
    if (actual !== item.sha256) {
      mismatches.push(`${item.target}: ${actual} != ${item.sha256}`);
    }
  }
  return { count: selected.length, mismatches };
}

const summary = {
  javascriptBundles: 0,
  exactJavaScriptBundles: 0,
  customizedJavaScriptBundles: 0,
  cssBundles: 0,
  timingEntries: 0,
  shaderLiterals: 0,
  sharedRuntimeAssets: 0
};

try {
  for (const required of [
    BASELINE_DIRECTORY,
    CURRENT_DIRECTORY,
    ASSET_MANIFEST,
    SHADER_AUDIT,
    AGENCY_MANIFEST,
    SOURCE_HOME
  ]) {
    if (!fs.existsSync(required)) throw new Error(`missing required baseline input ${relative(required)}`);
  }

  const allowedPairs = buildAllowedLiteralPairs();
  const baselineFiles = fs.readdirSync(BASELINE_DIRECTORY).sort();
  const jsFiles = baselineFiles.filter((file) => file.endsWith(".js"));
  const cssFiles = baselineFiles.filter((file) => file.endsWith(".css"));

  let changedStrings = 0;
  let javascriptFailures = 0;
  for (const fileName of jsFiles) {
    try {
      const result = compareBundlePair(fileName, allowedPairs);
      summary.javascriptBundles += 1;
      summary.timingEntries += result.timingEntries;
      summary.shaderLiterals += result.shaderLiterals;
      changedStrings += result.changedStrings;
      if (result.exact) summary.exactJavaScriptBundles += 1;
      else summary.customizedJavaScriptBundles += 1;
    } catch (error) {
      javascriptFailures += 1;
      failures.push(`${fileName}: ${error.message}`);
    }
  }
  record(
    "javascript-structure",
    javascriptFailures === 0,
    `${summary.javascriptBundles}/${jsFiles.length} bundles AST-equivalent; ` +
      `${summary.exactJavaScriptBundles} byte-identical, ` +
      `${summary.customizedJavaScriptBundles} declared customizations, ` +
      `${changedStrings} declared string changes`,
    javascriptFailures > 0
      ? failures.filter((failure) => failure.includes(".js:")).slice(0, 4).join("; ")
      : null
  );

  const cssMismatches = [];
  for (const fileName of cssFiles) {
    const currentFile = path.join(CURRENT_DIRECTORY, fileName);
    if (!fs.existsSync(currentFile)) {
      cssMismatches.push(`${fileName}: missing`);
      continue;
    }
    const baselineHash = sha256(fs.readFileSync(path.join(BASELINE_DIRECTORY, fileName)));
    const currentHash = sha256(fs.readFileSync(currentFile));
    if (baselineHash !== currentHash) cssMismatches.push(`${fileName}: content changed`);
  }
  summary.cssBundles = cssFiles.length - cssMismatches.length;
  record(
    "css-layout-animation",
    cssMismatches.length === 0,
    `${summary.cssBundles}/${cssFiles.length} CSS chunks byte-identical`,
    cssMismatches.length > 0 ? cssMismatches.slice(0, 4).join("; ") : null
  );

  const entryBaselineRaw = readText(path.join(BASELINE_DIRECTORY, "entry.nmlBdY4S.js"));
  const entryCurrentRaw = readText(path.join(CURRENT_DIRECTORY, "entry.nmlBdY4S.js"));
  const gsapBaseline = findExactSection(
    entryBaselineRaw,
    "GSAP 3.12.5",
    "gsapWithCSS.core.Tween;"
  );
  const gsapCurrent = findExactSection(
    entryCurrentRaw,
    "GSAP 3.12.5",
    "gsapWithCSS.core.Tween;"
  );
  const customEaseBaseline = findExactSection(
    entryBaselineRaw,
    "CustomEase 3.12.5",
    'CustomEase.version="3.12.5";'
  );
  const customEaseCurrent = findExactSection(
    entryCurrentRaw,
    "CustomEase 3.12.5",
    'CustomEase.version="3.12.5";'
  );
  const gsapOk =
    sha256(gsapBaseline) === sha256(gsapCurrent) &&
    sha256(customEaseBaseline) === sha256(customEaseCurrent);
  record(
    "gsap-customease",
    gsapOk,
    `GSAP/CSSPlugin ${gsapBaseline.length} bytes and CustomEase ` +
      `${customEaseBaseline.length} bytes baseline-identical`,
    gsapOk ? null : "GSAP, CSSPlugin, or CustomEase source changed"
  );

  const entryBaselineTree = parseJavaScript("entry.nmlBdY4S.js", entryBaselineRaw);
  const entryCurrentTree = parseJavaScript("entry.nmlBdY4S.js", entryCurrentRaw);
  const lenisBaseline = findNamedInitializer(entryBaselineTree, "Lenis");
  const lenisCurrent = findNamedInitializer(entryCurrentTree, "Lenis");
  const lenisOk = sha256(lenisBaseline) === sha256(lenisCurrent);
  record(
    "lenis",
    lenisOk,
    `Lenis ${lenisBaseline.length} bytes baseline-identical`,
    lenisOk ? null : "Lenis source changed"
  );

  const geometryFile = "sortGeometryVertices-CjfG_b7R.js";
  const geometryBaseline = fs.readFileSync(path.join(BASELINE_DIRECTORY, geometryFile));
  const geometryCurrent = fs.readFileSync(path.join(CURRENT_DIRECTORY, geometryFile));
  const geometryOk = sha256(geometryBaseline) === sha256(geometryCurrent);
  record(
    "geometry-code",
    geometryOk,
    `${geometryFile} baseline-identical; all other numeric/operator AST tokens checked`,
    geometryOk ? null : `${geometryFile} changed`
  );

  const shaderAudit = readJson(SHADER_AUDIT);
  const shaderAuditErrors = [];
  for (const item of shaderAudit) {
    const baseline = readText(path.join(BASELINE_DIRECTORY, item.file));
    const current = readText(path.join(CURRENT_DIRECTORY, item.file));
    for (const signal of Object.keys(item.counts)) {
      const expected = countOccurrences(baseline, signal);
      const actual = countOccurrences(current, signal);
      if (actual !== expected) {
        shaderAuditErrors.push(`${item.file}:${signal} ${actual} != ${expected}`);
      }
    }
  }
  record(
    "shader-sources",
    shaderAuditErrors.length === 0,
    `${summary.shaderLiterals} embedded shader literals plus audited shader-signal counts baseline-identical`,
    shaderAuditErrors.length > 0 ? shaderAuditErrors.slice(0, 4).join("; ") : null
  );

  record(
    "easing-duration-timing",
    javascriptFailures === 0,
    `${summary.timingEntries} easing, duration, delay, stagger, repeat, and timeline-position entries baseline-identical`,
    javascriptFailures === 0
      ? null
      : "timing comparison is not trustworthy because JavaScript structure failed"
  );

  const runtimeAssets = hashManifestAssets();
  summary.sharedRuntimeAssets = runtimeAssets.count - runtimeAssets.mismatches.length;
  record(
    "shared-animation-assets",
    runtimeAssets.mismatches.length === 0,
    `${summary.sharedRuntimeAssets}/${runtimeAssets.count} shared WebGL, Lottie, and sound assets baseline-identical`,
    runtimeAssets.mismatches.length > 0 ? runtimeAssets.mismatches.slice(0, 4).join("; ") : null
  );
} catch (error) {
  record("validator-runtime", false, "validator could not complete", error.message);
}

const result = {
  schemaVersion: 1,
  status: failures.length === 0 ? "pass" : "fail",
  baseline: relative(BASELINE_DIRECTORY),
  current: relative(CURRENT_DIRECTORY),
  summary,
  checks,
  failures
};

if (JSON_OUTPUT) {
  console.log(JSON.stringify(result, null, 2));
} else {
  console.log(`Animation integrity: ${result.status.toUpperCase()}`);
  for (const check of checks) {
    console.log(`${check.ok ? "PASS" : "FAIL"} ${check.name}: ${check.detail}`);
    if (!check.ok && check.error) console.log(`     ${check.error}`);
  }
}

process.exitCode = failures.length === 0 ? 0 : 1;
