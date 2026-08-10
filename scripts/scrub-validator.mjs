#!/usr/bin/env node

import { createHash } from "node:crypto";
import {
  existsSync,
  lstatSync,
  readFileSync,
  readdirSync,
  statSync,
} from "node:fs";
import { dirname, extname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const PUBLIC_ROOT = join(ROOT, "public");
const AGENCY_MANIFEST_PATH = join(ROOT, "content", "agency.fr.json");
const JSON_MODE = process.argv.slice(2).includes("--json");
const HELP_MODE = process.argv.slice(2).some((argument) =>
  ["--help", "-h"].includes(argument),
);
const UNKNOWN_ARGUMENTS = process.argv
  .slice(2)
  .filter((argument) => !["--json", "--help", "-h"].includes(argument));

const MAX_DETAILS_PER_CHECK = 12;
const EXPECTED_PROJECT_COUNT = 10;
const EXPECTED_METADATA = Object.freeze({
  name: "Qualyds",
  baseUrl: "https://qualyds.com",
  email: "contact@qualyds.com",
  location: "Casablanca, Maroc",
  title: "Qualyds — Création et refonte de sites web",
  description:
    "Qualyds conçoit et développe des sites web sur mesure, à partir de zéro ou en refonte, adaptés à votre activité, votre produit, votre marque et vos préférences.",
});

const EXPECTED_CONCEPT_SLUGS = Object.freeze([
  "aster-atelier",
  "northline-homes",
  "solace-skin",
  "vela-coffee",
  "lumen-dental",
  "kinetic-labs",
  "formwell",
  "noura-jewelry",
  "roamstead",
  "onda-house",
]);

const OLD_PROJECTS = Object.freeze([
  ["0 days off", "0-days-off"],
  ["2219 Mechachain", "2219-mechachain"],
  ["65db", "65db"],
  ["Carolina Herrera Virtual Store", "Carolina-Herrera"],
  ["Alireza", "alireza"],
  ["Amazon New World", "amazon-new-world"],
  ["Artisans d'Idées", "artisans-d-idees"],
  ["Aten7", "aten7"],
  ["Cartier End of Year 22", "cartier-end-of-year-22"],
  ["Cartier End of Year 23", "cartier-end-of-year-23"],
  ["Cartier in Time", "cartier-in-time"],
  ["Cartier Love Is All", "cartier-love-is-all"],
  ["Cartier Watches and Wonders 23", "cartier-watches-and-wonders-23"],
  ["Cartier Watches and Wonders 24", "cartier-watches-and-wonders-24"],
  ["Chartogne Taillet", "chartogne-taillet-1"],
  [
    "Citrix New Mobile Workforce Experience",
    "citrix-new-mobile-workforce-experience",
  ],
  ["Creandum", "creandum"],
  ["David Whyte Experience", "david-whyte-experience"],
  ["Dioriviera", "dioriviera-1"],
  ["DNA Capital", "dna-capital"],
  ["Eight Advisory", "eight-advisory"],
  ["EQT Ventures", "eqt-ventures"],
  ["Girard Perregaux Casquette", "girard-perregaux-casquette-1"],
  ["Gleec", "gleec"],
  ["Hatom", "hatom"],
  ["Le Dernier Gaulois", "le-dernier-gaulois"],
  ["Leroy Merlin", "leroy-merlin"],
  ["Longines Spirit Flyback", "longines-flyback"],
  ["Longines Mini Dolce Vita", "longines-mini-dolce-vita"],
  ["Longines Positioning System", "longines-positioning-system-1"],
  ["Longines Smash Corner", "longines-smash-corner"],
  ["Longines Touch Screen", "longines-touch-screen"],
  ["Longines Spirit Zulu Time", "longines-zulu-time"],
  ["Louis Vuitton VIA", "louis-vuitton-1"],
  [
    "Louis Vuitton VIA Nicolas Ghesquière",
    "louis-vuitton-via-nicolas-ghesquiere",
  ],
  [
    "Louis Vuitton VIA Pharrell Williams",
    "louis-vuitton-via-pharrell-williams",
  ],
  ["Maman Corp", "maman-corp"],
  [
    "Masar Cityscape Global Exhibition",
    "masar-cityscape-global-exhibition",
  ],
  ["Masar Destination", "masar-destination"],
  ["Midwam", "midwam"],
  ["Mimco", "mimco"],
  ["Omega Clearspace", "omega-clearspace"],
  ["Omega Space Sustainability", "omega-space"],
  ["Orano", "orano"],
  ["Prior Holding", "prior-holding"],
  ["Rain Forest Food", "rain-forest-food"],
  ["The Hunt for the Cheshire Cat", "the-hunt-for-the-cheshire-cat"],
  ["Travelshift", "travelshift"],
  ["UASC", "uasc"],
  ["Vallourec", "vallourec"],
  ["Varagon", "varagon"],
  ["You Are The Stylist", "you-are-the-stylist"],
]);

const OLD_PROJECT_SLUGS = new Set(
  OLD_PROJECTS.map(([, slug]) => slug.toLowerCase()),
);
const EXPECTED_SLUG_SET = new Set(EXPECTED_CONCEPT_SLUGS);

const TEXT_EXTENSIONS = new Set([
  ".cjs",
  ".css",
  ".htm",
  ".html",
  ".js",
  ".json",
  ".map",
  ".mjs",
  ".svg",
  ".txt",
  ".webmanifest",
  ".xml",
]);

const MEDIA_EXTENSIONS = new Set([
  ".3dl",
  ".avif",
  ".gif",
  ".glb",
  ".gltf",
  ".jpeg",
  ".jpg",
  ".ktx",
  ".ktx2",
  ".m4a",
  ".m4v",
  ".mov",
  ".mp3",
  ".mp4",
  ".ogg",
  ".png",
  ".svg",
  ".wav",
  ".webm",
  ".webp",
]);

const SHARED_MEDIA_PREFIXES = Object.freeze([
  "assets/",
  "images/projects/",
  "lotties/",
  "sounds/",
  "webgl/",
]);
const AGENCY_MEDIA_PREFIXES = Object.freeze([
  "images/favicon/",
  "media/agency/",
]);
const GENERIC_ROOT_MEDIA = new Set([
  "file.svg",
  "globe.svg",
  "next.svg",
  "window.svg",
]);

// This is the source studio mark that originally shipped inside the otherwise
// licensed about-detail scene. Reusing the path is fine after replacing the
// bytes; retaining these exact bytes is not.
const FORBIDDEN_MEDIA_HASHES = new Map([
  [
    "111d8c72e804169616f4e4686f371544210007a4bd6258fadfe8f7599eca7255",
    "original about-scene studio logo",
  ],
]);

const CHECK_DEFINITIONS = Object.freeze([
  ["scanErrors", "Public tree is readable and contains no symbolic links"],
  ["sourceBrand", "Source studio branding"],
  ["sourceProjects", "Source portfolio or client names"],
  ["sourceDomains", "Source studio and media domains"],
  ["legacyContact", "Old contact, address, or newsletter endpoint"],
  ["legacyAnalytics", "Old analytics identifier"],
  ["cmsCredentials", "CMS URL, key, or credential pattern"],
  ["remoteMedia", "Remote portfolio media URL"],
  ["originalMedia", "Original public media outside the allowlist"],
  ["manifestMetadata", "Qualyds manifest metadata"],
  ["publicMetadata", "Qualyds deployable metadata and identity"],
  ["manifestConcepts", "Exactly 10 declared placeholder projects"],
  ["payloadConcepts", "Exactly 10 project slugs in payload references"],
  ["projectRoutes", "Exactly 10 local project payload routes"],
  ["oldProjectRoutes", "No old project payload routes"],
]);

const SOURCE_BRAND_RULES = Object.freeze([
  {
    label: "Immersive Garden",
    regex: /\bimmersive(?:[\s_-]|&nbsp;|\\u00a0)*(?:garden|g)\b/giu,
  },
  {
    label: "Immersive G social handle",
    regex: /(?:^|[^a-z0-9])immersive_g(?:[^a-z0-9]|$)/giu,
  },
]);

const SOURCE_DOMAIN_RULES = Object.freeze([
  {
    label: "immersive-g.com",
    regex: /\b(?:www\.)?immersive-g\.com\b/giu,
  },
  {
    label: "original production media host",
    regex: /\big-medias-prod\.ams3\.digitaloceanspaces\.com\b/giu,
  },
  {
    label: "original staging media host",
    regex: /\bcms-staging-medias\.ams3\.digitaloceanspaces\.com\b/giu,
  },
  {
    label: "original CMS host",
    regex: /\big-cms-prod-[a-z0-9-]+\.ondigitalocean\.app\b/giu,
  },
]);

const LEGACY_CONTACT_RULES = Object.freeze([
  {
    label: "old studio email",
    regex: /\b(?:inquiries|jobs)@immersive-g\.com\b/giu,
  },
  {
    label: "old street address",
    regex:
      /\b14(?:\s|&nbsp;|\\u00a0)+avenue(?:\s|&nbsp;|\\u00a0)+claude(?:\s|&nbsp;|\\u00a0)+vellefaux\b/giu,
  },
  {
    label: "old Paris postal address",
    regex: /\bparis(?:\s|&nbsp;|\\u00a0)+75010\b/giu,
  },
  {
    label: "old newsletter host",
    regex: /\bfaas-lon1-[a-z0-9-]+\.doserverless\.co\b/giu,
  },
  {
    label: "old newsletter API route",
    regex: /\/ig-api\/newsletter\b/giu,
  },
  {
    label: "old newsletter runtime setting",
    regex: /\bNEWSLETTER_API_URL\b/gu,
  },
]);

const LEGACY_ANALYTICS_RULES = Object.freeze([
  {
    label: "old Google Analytics measurement ID",
    regex: /\bG-C3MZ78DBY2\b/gu,
  },
  {
    label: "non-empty legacy Google Analytics setting",
    regex:
      /\bGOOGLE_G4_ID\b\s*[:=]\s*["'][A-Z][A-Z0-9-]{7,}["']/giu,
  },
]);

const CMS_RULES = Object.freeze([
  {
    label: "legacy CMS runtime setting",
    regex: /\bAPI_CMS_(?:URL|KEY)\b/gu,
  },
  {
    label: "original CMS GraphQL endpoint",
    regex:
      /https?:\/\/ig-cms-prod-[a-z0-9-]+\.ondigitalocean\.app\/graphql\b/giu,
  },
  {
    label: "CMS/API credential literal",
    regex:
      /(?:api[_-]?cms[_-]?key|cms[_-]?(?:api[_-]?)?key|strapi[_-]?(?:api[_-]?)?(?:key|token)|api[_-]?key)\s*["']?\s*[:=]\s*["'][a-z0-9._~+/=-]{20,}["']/giu,
  },
  {
    label: "authorization credential literal",
    regex:
      /\bauthorization\b\s*["']?\s*[:=]\s*["'](?:bearer\s+)?[a-z0-9._~+/=-]{16,}["']/giu,
  },
]);

const REMOTE_MEDIA_RULE = Object.freeze({
  label: "absolute remote media URL",
  regex:
    /https?:\/\/[^\s"'<>\\)]+?\.(?:avif|gif|glb|gltf|jpe?g|ktx2?|m4v|mov|mp4|png|webm|webp)(?:\?[^\s"'<>\\)]*)?/giu,
  ignore(match) {
    try {
      const host = new URL(match).hostname.toLowerCase();
      return host === "qualyds.com" || host === "www.qualyds.com";
    } catch {
      return false;
    }
  },
});

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function loosePhraseSource(value) {
  return value
    .split(/[\s_-]+/u)
    .filter(Boolean)
    .map((part) => escapeRegExp(part).replace(/[’']/g, "[’']"))
    .join("[\\s_/-]+");
}

const SOURCE_PROJECT_RULES = OLD_PROJECTS.flatMap(([title, slug]) => [
  {
    label: title,
    regex: new RegExp(
      `(?<![\\p{L}\\p{N}])${loosePhraseSource(title)}(?![\\p{L}\\p{N}])`,
      "giu",
    ),
  },
  {
    label: `${title} route`,
    regex: new RegExp(
      `(?<![\\p{L}\\p{N}])${escapeRegExp(slug)}(?![\\p{L}\\p{N}])`,
      "giu",
    ),
  },
]);

const SOURCE_CLIENT_MARKER_RULES = Object.freeze([
  {
    label: "Cartier asset marker",
    regex: /(?<![a-z0-9])cartier(?=[_\s/-])/giu,
  },
  {
    label: "Louis Vuitton asset marker",
    regex: /(?<![a-z0-9])(?:louis[\s_/-]+vuitton|lv(?=[_/-]))/giu,
  },
  {
    label: "Longines asset marker",
    regex: /(?<![a-z0-9])longines(?=[_\s/-])/giu,
  },
  {
    label: "Omega portfolio asset marker",
    regex: /(?<![a-z0-9])omega(?=[_\s/-]+(?:space|clear))/giu,
  },
  {
    label: "8 Advisory asset marker",
    regex: /(?<![a-z0-9])8[\s_/-]+advisory(?![a-z0-9])/giu,
  },
  {
    label: "Mechachain asset marker",
    regex: /(?<![a-z0-9])mecchachain2219(?![a-z0-9])/giu,
  },
  {
    label: "DNA Capital asset marker",
    regex: /(?<![a-z0-9])dna(?=_[a-f0-9]{6,})/giu,
  },
  {
    label: "EQT Ventures asset marker",
    regex: /(?<![a-z0-9])eqt(?=_[a-f0-9]{6,})/giu,
  },
]);

function posixPath(path) {
  return path.split(sep).join("/");
}

function publicRelative(path) {
  return posixPath(relative(PUBLIC_ROOT, path));
}

function projectRelative(path) {
  return posixPath(relative(ROOT, path));
}

function fingerprint(value) {
  return createHash("sha256").update(value).digest("hex").slice(0, 8);
}

function redaction(value) {
  return `<redacted:${value.length}:sha256-${fingerprint(value)}>`;
}

function redactSensitive(value) {
  if (typeof value !== "string") return value;
  let output = value;
  output = output.replace(
    /([?&](?:access_token|api[_-]?key|authorization|cms[_-]?key|key|secret|token)=)([^&#\s"']+)/giu,
    (_, prefix, secret) => `${prefix}${redaction(secret)}`,
  );
  output = output.replace(
    /((?:api[_-]?cms[_-]?key|cms[_-]?(?:api[_-]?)?key|strapi[_-]?(?:api[_-]?)?(?:key|token)|api[_-]?key|authorization|bearer|secret|token)\s*["']?\s*[:=]?\s*["']?)([a-z0-9._~+/=-]{16,})/giu,
    (_, prefix, secret) => `${prefix}${redaction(secret)}`,
  );
  output = output.replace(/\beyJ[a-z0-9_-]{16,}(?:\.[a-z0-9_-]+){1,2}\b/giu, (secret) =>
    redaction(secret),
  );
  output = output.replace(/\b[a-f0-9]{32,}\b/giu, (secret) => redaction(secret));
  output = output.replace(
    /(?<![a-z0-9])[a-z0-9+/_=-]{64,}(?![a-z0-9])/giu,
    (secret) => redaction(secret),
  );
  return output;
}

function sanitizeForOutput(value, parentKey = "") {
  if (typeof value === "string") {
    if (
      value &&
      /(?:api.*key|authorization|credential|password|secret|token)/iu.test(
        parentKey,
      )
    ) {
      return redaction(value);
    }
    return redactSensitive(value);
  }
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeForOutput(item, parentKey));
  }
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [
        key,
        sanitizeForOutput(item, key),
      ]),
    );
  }
  return value;
}

function displayValue(value) {
  if (Array.isArray(value)) return value.join(", ");
  if (value && typeof value === "object") return JSON.stringify(value);
  return String(value);
}

function makeLineStarts(text) {
  const starts = [0];
  for (let index = 0; index < text.length; index += 1) {
    if (text.charCodeAt(index) === 10) starts.push(index + 1);
  }
  return starts;
}

function lineAndColumn(lineStarts, index) {
  let low = 0;
  let high = lineStarts.length - 1;
  while (low <= high) {
    const middle = (low + high) >> 1;
    if (lineStarts[middle] <= index) low = middle + 1;
    else high = middle - 1;
  }
  const lineIndex = Math.max(0, high);
  return {
    line: lineIndex + 1,
    column: index - lineStarts[lineIndex] + 1,
  };
}

function excerpt(text, start, length) {
  const before = 75;
  const after = 115;
  const left = Math.max(0, start - before);
  const right = Math.min(text.length, start + Math.max(length, 1) + after);
  return redactSensitive(
    text
      .slice(left, right)
      .replace(/\s+/gu, " ")
      .trim(),
  );
}

function printableBinaryStrings(buffer) {
  return (buffer.toString("latin1").match(/[\x20-\x7e]{8,}/gu) ?? []).join("\n");
}

function collectPublicFiles() {
  const files = [];
  const symlinks = [];
  const readErrors = [];
  if (!existsSync(PUBLIC_ROOT)) {
    return {
      files,
      symlinks,
      readErrors: [`Missing public directory: ${PUBLIC_ROOT}`],
    };
  }
  const stack = [PUBLIC_ROOT];
  while (stack.length) {
    const directory = stack.pop();
    let entries;
    try {
      entries = readdirSync(directory, { withFileTypes: true });
    } catch (error) {
      readErrors.push(
        `${projectRelative(directory)}: ${error instanceof Error ? error.message : String(error)}`,
      );
      continue;
    }
    for (const entry of entries) {
      const path = join(directory, entry.name);
      try {
        const details = lstatSync(path);
        if (details.isSymbolicLink()) {
          symlinks.push(path);
        } else if (details.isDirectory()) {
          stack.push(path);
        } else if (details.isFile()) {
          files.push(path);
        }
      } catch (error) {
        readErrors.push(
          `${projectRelative(path)}: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
  }
  files.sort();
  symlinks.sort();
  return { files, symlinks, readErrors };
}

function isTextFile(path) {
  return TEXT_EXTENSIONS.has(extname(path).toLowerCase());
}

function isAllowedMedia(relativePath) {
  const normalized = relativePath.toLowerCase();
  if (GENERIC_ROOT_MEDIA.has(normalized)) return true;
  if (AGENCY_MEDIA_PREFIXES.some((prefix) => normalized.startsWith(prefix))) return true;
  return SHARED_MEDIA_PREFIXES.some((prefix) => normalized.startsWith(prefix));
}

function decodeHtml(value) {
  return value
    .replace(/&#(\d+);/gu, (_, number) => String.fromCodePoint(Number(number)))
    .replace(/&#x([a-f0-9]+);/giu, (_, number) =>
      String.fromCodePoint(Number.parseInt(number, 16)),
    )
    .replace(/&nbsp;/giu, "\u00a0")
    .replace(/&amp;/giu, "&")
    .replace(/&quot;/giu, '"')
    .replace(/&apos;/giu, "'")
    .replace(/&lt;/giu, "<")
    .replace(/&gt;/giu, ">");
}

function decodeJsonEscapes(value) {
  return value
    .replace(/\\u([a-f0-9]{4})/giu, (_, number) =>
      String.fromCodePoint(Number.parseInt(number, 16)),
    )
    .replace(/\\\//gu, "/");
}

function normalizedPublicText(value) {
  return decodeHtml(decodeJsonEscapes(value)).replace(/\u00a0/gu, " ");
}

function parseHtmlAttributes(tag) {
  const attributes = {};
  const matcher =
    /([:@a-z][:\w.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/giu;
  for (const match of tag.matchAll(matcher)) {
    attributes[match[1].toLowerCase()] = decodeHtml(
      match[2] ?? match[3] ?? match[4] ?? "",
    );
  }
  return attributes;
}

function extractMetadata(html) {
  const titleMatch = html.match(/<title\b[^>]*>([\s\S]*?)<\/title>/iu);
  let description = null;
  for (const metaMatch of html.matchAll(/<meta\b[^>]*>/giu)) {
    const attributes = parseHtmlAttributes(metaMatch[0]);
    if ((attributes.name ?? "").toLowerCase() === "description") {
      description = attributes.content ?? null;
      break;
    }
  }
  const htmlTag = html.match(/<html\b[^>]*>/iu);
  const htmlAttributes = htmlTag ? parseHtmlAttributes(htmlTag[0]) : {};
  return {
    title: titleMatch ? decodeHtml(titleMatch[1]).trim() : null,
    description: description?.trim() ?? null,
    lang: htmlAttributes.lang ?? null,
  };
}

function setDifference(left, right) {
  return [...left].filter((item) => !right.has(item)).sort();
}

function normalizedSlug(value) {
  return typeof value === "string" ? value.trim().toLowerCase() : "";
}

function printHelp() {
  process.stdout.write(`Qualyds deployable-output scrub validator

Usage:
  node scripts/scrub-validator.mjs
  node scripts/scrub-validator.mjs --json

The validator scans public/ recursively, validates the Qualyds content
manifest and route/payload invariants, redacts credential-like values in
all output, and exits nonzero when a violation is found.
`);
}

function run() {
  const checks = new Map(
    CHECK_DEFINITIONS.map(([id, label]) => [
      id,
      {
        id,
        label,
        ok: true,
        count: 0,
        details: [],
        truncated: 0,
      },
    ]),
  );
  const dedupe = new Set();

  function check(id) {
    const result = checks.get(id);
    if (!result) throw new Error(`Unknown validator check: ${id}`);
    return result;
  }

  function annotate(id, values) {
    Object.assign(check(id), values);
  }

  function record(id, finding) {
    const result = check(id);
    const safeFinding = {
      ...finding,
      file: finding.file ? redactSensitive(finding.file) : undefined,
      match: finding.match ? redactSensitive(finding.match) : undefined,
      snippet: finding.snippet ? redactSensitive(finding.snippet) : undefined,
      message: redactSensitive(finding.message ?? result.label),
    };
    for (const [key, value] of Object.entries(safeFinding)) {
      if (value === undefined) delete safeFinding[key];
    }
    const key = [
      id,
      safeFinding.file ?? "",
      safeFinding.line ?? "",
      safeFinding.column ?? "",
      safeFinding.match ?? "",
      safeFinding.message ?? "",
    ].join("\u0000");
    if (dedupe.has(key)) return;
    dedupe.add(key);
    result.ok = false;
    result.count += 1;
    if (result.details.length < MAX_DETAILS_PER_CHECK) {
      result.details.push(safeFinding);
    } else {
      result.truncated += 1;
    }
  }

  function scanRules(id, path, text, lineStarts, rules, surface = "content") {
    for (const rule of rules) {
      rule.regex.lastIndex = 0;
      let match;
      while ((match = rule.regex.exec(text)) !== null) {
        if (rule.ignore?.(match[0])) {
          if (match[0].length === 0) rule.regex.lastIndex += 1;
          continue;
        }
        const location =
          surface === "content"
            ? lineAndColumn(lineStarts, match.index)
            : { line: undefined, column: undefined };
        record(id, {
          file: projectRelative(path),
          ...location,
          surface,
          match: match[0],
          message: rule.label,
          snippet:
            surface !== "path"
              ? excerpt(text, match.index, match[0].length)
              : redactSensitive(text),
        });
        if (match[0].length === 0) rule.regex.lastIndex += 1;
      }
    }
  }

  if (UNKNOWN_ARGUMENTS.length) {
    record("scanErrors", {
      message: `Unknown argument(s): ${UNKNOWN_ARGUMENTS.join(", ")}`,
    });
  }

  const inventory = collectPublicFiles();
  for (const path of inventory.symlinks) {
    record("scanErrors", {
      file: projectRelative(path),
      surface: "path",
      message: "Symbolic links are not accepted in the deployable public tree.",
    });
  }
  for (const message of inventory.readErrors) {
    record("scanErrors", { message });
  }

  const textByPath = new Map();
  let scannedBytes = 0;
  let textBytes = 0;
  let mediaFileCount = 0;
  let allowlistedMediaCount = 0;
  const prohibitedMediaPaths = new Set();

  for (const path of inventory.files) {
    let size = 0;
    try {
      size = statSync(path).size;
      scannedBytes += size;
    } catch (error) {
      record("scanErrors", {
        file: projectRelative(path),
        message: error instanceof Error ? error.message : String(error),
      });
    }

    const relativePath = publicRelative(path);
    const pathText = `/${relativePath}`;
    const emptyLineStarts = [0];
    scanRules(
      "sourceBrand",
      path,
      pathText,
      emptyLineStarts,
      SOURCE_BRAND_RULES,
      "path",
    );
    scanRules(
      "sourceProjects",
      path,
      pathText,
      emptyLineStarts,
      [...SOURCE_PROJECT_RULES, ...SOURCE_CLIENT_MARKER_RULES],
      "path",
    );
    scanRules(
      "sourceDomains",
      path,
      pathText,
      emptyLineStarts,
      SOURCE_DOMAIN_RULES,
      "path",
    );

    if (MEDIA_EXTENSIONS.has(extname(path).toLowerCase())) {
      mediaFileCount += 1;
      const allowedMedia = isAllowedMedia(relativePath);
      if (!allowedMedia) {
        prohibitedMediaPaths.add(relativePath);
        record("originalMedia", {
          file: projectRelative(path),
          surface: "path",
          message:
            "Media is outside public/media/agency and the narrow shared-runtime allowlist.",
        });
      } else {
        allowlistedMediaCount += 1;
      }
      try {
        const mediaBytes = readFileSync(path);
        const hash = createHash("sha256").update(mediaBytes).digest("hex");
        if (FORBIDDEN_MEDIA_HASHES.has(hash)) {
          prohibitedMediaPaths.add(relativePath);
          record("originalMedia", {
            file: projectRelative(path),
            surface: "binary hash",
            match: redaction(hash),
            message: FORBIDDEN_MEDIA_HASHES.get(hash),
          });
        }
        if (allowedMedia && !isTextFile(path)) {
          const binaryStrings = printableBinaryStrings(mediaBytes);
          const binaryLineStarts = [0];
          scanRules(
            "sourceBrand",
            path,
            binaryStrings,
            binaryLineStarts,
            SOURCE_BRAND_RULES,
            "binary strings",
          );
          scanRules(
            "sourceProjects",
            path,
            binaryStrings,
            binaryLineStarts,
            [...SOURCE_PROJECT_RULES, ...SOURCE_CLIENT_MARKER_RULES],
            "binary strings",
          );
          scanRules(
            "sourceDomains",
            path,
            binaryStrings,
            binaryLineStarts,
            SOURCE_DOMAIN_RULES,
            "binary strings",
          );
          scanRules(
            "legacyContact",
            path,
            binaryStrings,
            binaryLineStarts,
            LEGACY_CONTACT_RULES,
            "binary strings",
          );
          scanRules(
            "legacyAnalytics",
            path,
            binaryStrings,
            binaryLineStarts,
            LEGACY_ANALYTICS_RULES,
            "binary strings",
          );
          scanRules(
            "cmsCredentials",
            path,
            binaryStrings,
            binaryLineStarts,
            CMS_RULES,
            "binary strings",
          );
          scanRules(
            "remoteMedia",
            path,
            binaryStrings,
            binaryLineStarts,
            [REMOTE_MEDIA_RULE],
            "binary strings",
          );
        }
      } catch (error) {
        record("scanErrors", {
          file: projectRelative(path),
          message: error instanceof Error ? error.message : String(error),
        });
      }
    }

    if (!isTextFile(path)) continue;
    let text;
    try {
      text = readFileSync(path, "utf8");
    } catch (error) {
      record("scanErrors", {
        file: projectRelative(path),
        message: error instanceof Error ? error.message : String(error),
      });
      continue;
    }
    textBytes += size;
    textByPath.set(path, text);
    const lineStarts = makeLineStarts(text);
    scanRules("sourceBrand", path, text, lineStarts, SOURCE_BRAND_RULES);
    scanRules(
      "sourceProjects",
      path,
      text,
      lineStarts,
      [...SOURCE_PROJECT_RULES, ...SOURCE_CLIENT_MARKER_RULES],
    );
    scanRules("sourceDomains", path, text, lineStarts, SOURCE_DOMAIN_RULES);
    scanRules("legacyContact", path, text, lineStarts, LEGACY_CONTACT_RULES);
    scanRules(
      "legacyAnalytics",
      path,
      text,
      lineStarts,
      LEGACY_ANALYTICS_RULES,
    );
    scanRules("cmsCredentials", path, text, lineStarts, CMS_RULES);
    scanRules("remoteMedia", path, text, lineStarts, [REMOTE_MEDIA_RULE]);
  }

  annotate("originalMedia", {
    expected: "0 non-allowlisted or byte-identical branded source media files",
    observed: {
      totalMediaFiles: mediaFileCount,
      allowlistedMediaFiles:
        allowlistedMediaCount -
        [...prohibitedMediaPaths].filter((path) => isAllowedMedia(path)).length,
      prohibitedMediaFiles: prohibitedMediaPaths.size,
    },
  });

  let manifest = null;
  if (!existsSync(AGENCY_MANIFEST_PATH)) {
    record("manifestMetadata", {
      file: projectRelative(AGENCY_MANIFEST_PATH),
      message: "Missing agency content manifest.",
    });
    record("manifestConcepts", {
      file: projectRelative(AGENCY_MANIFEST_PATH),
      message: "Missing agency content manifest.",
    });
  } else {
    try {
      manifest = JSON.parse(readFileSync(AGENCY_MANIFEST_PATH, "utf8"));
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      record("manifestMetadata", {
        file: projectRelative(AGENCY_MANIFEST_PATH),
        message: `Invalid JSON: ${message}`,
      });
      record("manifestConcepts", {
        file: projectRelative(AGENCY_MANIFEST_PATH),
        message: `Invalid JSON: ${message}`,
      });
    }
  }

  if (manifest) {
    const brand = manifest.brand ?? {};
    for (const [field, expected] of Object.entries(EXPECTED_METADATA)) {
      if (brand[field] !== expected) {
        record("manifestMetadata", {
          file: projectRelative(AGENCY_MANIFEST_PATH),
          message: `brand.${field} does not match the required Qualyds value.`,
          match: `observed=${displayValue(brand[field])}`,
        });
      }
    }
    if (manifest.locale !== "fr") {
      record("manifestMetadata", {
        file: projectRelative(AGENCY_MANIFEST_PATH),
        message: 'locale must be exactly "fr".',
        match: `observed=${displayValue(manifest.locale)}`,
      });
    }
    annotate("manifestMetadata", {
      expected: { locale: "fr", brand: EXPECTED_METADATA },
      observed: { locale: manifest.locale ?? null, brand },
    });

    const projects = Array.isArray(manifest.projects) ? manifest.projects : [];
    const manifestSlugs = projects.map((project) => normalizedSlug(project?.slug));
    const manifestSlugSet = new Set(manifestSlugs.filter(Boolean));
    if (projects.length !== EXPECTED_PROJECT_COUNT) {
      record("manifestConcepts", {
        file: projectRelative(AGENCY_MANIFEST_PATH),
        message: `Expected ${EXPECTED_PROJECT_COUNT} concepts; found ${projects.length}.`,
      });
    }
    if (manifestSlugSet.size !== manifestSlugs.length) {
      record("manifestConcepts", {
        file: projectRelative(AGENCY_MANIFEST_PATH),
        message: "Concept slugs must be present and unique.",
      });
    }
    const missing = setDifference(EXPECTED_SLUG_SET, manifestSlugSet);
    const unexpected = setDifference(manifestSlugSet, EXPECTED_SLUG_SET);
    if (missing.length) {
      record("manifestConcepts", {
        file: projectRelative(AGENCY_MANIFEST_PATH),
        message: `Missing required concept slug(s): ${missing.join(", ")}`,
      });
    }
    if (unexpected.length) {
      record("manifestConcepts", {
        file: projectRelative(AGENCY_MANIFEST_PATH),
        message: `Unexpected concept slug(s): ${unexpected.join(", ")}`,
      });
    }
    const placeholderLabel = manifest?.global?.projectPlaceholderLabel;
    if (typeof placeholderLabel !== "string" || placeholderLabel.length === 0) {
      record("manifestConcepts", {
        file: projectRelative(AGENCY_MANIFEST_PATH),
        message: "The project placeholder label is missing.",
      });
    }
    for (const project of projects) {
      if (
        typeof project?.specs !== "string" ||
        !project.specs.toLocaleLowerCase("fr").includes(
          String(placeholderLabel).toLocaleLowerCase("fr"),
        )
      ) {
        record("manifestConcepts", {
          file: projectRelative(AGENCY_MANIFEST_PATH),
          message: `${project?.slug || project?.title || "Unnamed project"} is not explicitly labeled "${placeholderLabel}".`,
        });
      }
    }
    annotate("manifestConcepts", {
      expected: EXPECTED_CONCEPT_SLUGS,
      observed: [...manifestSlugSet].sort(),
    });
  } else {
    annotate("manifestMetadata", { expected: EXPECTED_METADATA, observed: null });
    annotate("manifestConcepts", {
      expected: EXPECTED_CONCEPT_SLUGS,
      observed: [],
    });
  }

  const vendorIndexPath = join(PUBLIC_ROOT, "vendor", "index.html");
  const vendorIndex = textByPath.get(vendorIndexPath);
  if (!vendorIndex) {
    record("publicMetadata", {
      file: projectRelative(vendorIndexPath),
      message: "Missing or unreadable localized vendor index.",
    });
    annotate("publicMetadata", {
      expected: {
        title: EXPECTED_METADATA.title,
        description: EXPECTED_METADATA.description,
        lang: "fr",
      },
      observed: null,
    });
  } else {
    const metadata = extractMetadata(vendorIndex);
    if (metadata.title !== EXPECTED_METADATA.title) {
      record("publicMetadata", {
        file: projectRelative(vendorIndexPath),
        message: "The document title is not the required Qualyds title.",
        match: `observed=${displayValue(metadata.title)}`,
      });
    }
    if (metadata.description !== EXPECTED_METADATA.description) {
      record("publicMetadata", {
        file: projectRelative(vendorIndexPath),
        message: "The meta description is not the required Qualyds description.",
        match: `observed=${displayValue(metadata.description)}`,
      });
    }
    if (metadata.lang !== "fr") {
      record("publicMetadata", {
        file: projectRelative(vendorIndexPath),
        message: 'The document language must be exactly "fr".',
        match: `observed=${displayValue(metadata.lang)}`,
      });
    }

    const identityFiles = [...textByPath.entries()].filter(([path]) => {
      const rel = publicRelative(path);
      return (
        rel === "_payload.json" ||
        rel === "projects/_payload.json" ||
        rel === "the-studio/_payload.json" ||
        rel === "vendor/index.html"
      );
    });
    const publicIdentityText = normalizedPublicText(
      identityFiles.map(([, text]) => text).join("\n"),
    );
    for (const [label, expected] of [
      ["brand name", EXPECTED_METADATA.name],
      ["contact email", EXPECTED_METADATA.email],
      ["location", EXPECTED_METADATA.location],
      ["metadata title", EXPECTED_METADATA.title],
      ["metadata description", EXPECTED_METADATA.description],
    ]) {
      if (!publicIdentityText.includes(expected)) {
        record("publicMetadata", {
          message: `Required Qualyds ${label} is absent from the deployable identity payloads.`,
          match: `expected=${expected}`,
        });
      }
    }
    annotate("publicMetadata", {
      expected: {
        title: EXPECTED_METADATA.title,
        description: EXPECTED_METADATA.description,
        lang: "fr",
        identity: [
          EXPECTED_METADATA.name,
          EXPECTED_METADATA.email,
          EXPECTED_METADATA.location,
        ],
      },
      observed: metadata,
    });
  }

  const payloadReferenceFiles = [...textByPath.entries()].filter(([path]) => {
    const rel = publicRelative(path);
    return rel.endsWith("_payload.json") || rel === "vendor/index.html";
  });
  const payloadSlugSet = new Set();
  for (const [, text] of payloadReferenceFiles) {
    const normalized = normalizedPublicText(text);
    for (const match of normalized.matchAll(
      /(?:^|[^a-z0-9-])\/?projects\/([a-z0-9-]+)(?=$|[^a-z0-9-])/giu,
    )) {
      payloadSlugSet.add(match[1].toLowerCase());
    }
  }
  const missingPayloadSlugs = setDifference(EXPECTED_SLUG_SET, payloadSlugSet);
  const unexpectedPayloadSlugs = setDifference(payloadSlugSet, EXPECTED_SLUG_SET);
  if (payloadSlugSet.size !== EXPECTED_PROJECT_COUNT) {
    record("payloadConcepts", {
      message: `Expected ${EXPECTED_PROJECT_COUNT} unique concept route references; found ${payloadSlugSet.size}.`,
    });
  }
  if (missingPayloadSlugs.length) {
    record("payloadConcepts", {
      message: `Payload references are missing: ${missingPayloadSlugs.join(", ")}`,
    });
  }
  if (unexpectedPayloadSlugs.length) {
    record("payloadConcepts", {
      message: `Payload references contain unexpected routes: ${unexpectedPayloadSlugs.join(", ")}`,
    });
  }
  annotate("payloadConcepts", {
    expected: EXPECTED_CONCEPT_SLUGS,
    observed: [...payloadSlugSet].sort(),
  });

  const routePayloadSlugs = new Set();
  for (const path of inventory.files) {
    const rel = publicRelative(path);
    const match = rel.match(/^projects\/([^/]+)\/_payload\.json$/iu);
    if (!match) continue;
    const slug = match[1].toLowerCase();
    routePayloadSlugs.add(slug);
    if (OLD_PROJECT_SLUGS.has(slug)) {
      record("oldProjectRoutes", {
        file: projectRelative(path),
        surface: "path",
        match: slug,
        message: "Old project payload route remains in public.",
      });
    }
  }
  const missingRouteSlugs = setDifference(EXPECTED_SLUG_SET, routePayloadSlugs);
  const unexpectedRouteSlugs = setDifference(routePayloadSlugs, EXPECTED_SLUG_SET);
  if (routePayloadSlugs.size !== EXPECTED_PROJECT_COUNT) {
    record("projectRoutes", {
      message: `Expected ${EXPECTED_PROJECT_COUNT} project payload routes; found ${routePayloadSlugs.size}.`,
    });
  }
  if (missingRouteSlugs.length) {
    record("projectRoutes", {
      message: `Missing project payload route(s): ${missingRouteSlugs.join(", ")}`,
    });
  }
  if (unexpectedRouteSlugs.length) {
    record("projectRoutes", {
      message: `Unexpected project payload route(s): ${unexpectedRouteSlugs.join(", ")}`,
    });
  }
  annotate("projectRoutes", {
    expected: EXPECTED_CONCEPT_SLUGS,
    observed: [...routePayloadSlugs].sort(),
  });
  annotate("oldProjectRoutes", {
    expected: [],
    observed: [...routePayloadSlugs]
      .filter((slug) => OLD_PROJECT_SLUGS.has(slug))
      .sort(),
  });

  const checkList = [...checks.values()];
  const failedChecks = checkList.filter((item) => !item.ok);
  const totalViolations = failedChecks.reduce((sum, item) => sum + item.count, 0);
  const report = {
    tool: "qualyds-deployable-output-scrub-validator",
    ok: failedChecks.length === 0,
    generatedAt: new Date().toISOString(),
    roots: {
      workspace: ROOT,
      public: PUBLIC_ROOT,
      agencyManifest: AGENCY_MANIFEST_PATH,
    },
    scanned: {
      files: inventory.files.length,
      bytes: scannedBytes,
      textFiles: textByPath.size,
      textBytes,
      mediaFiles: mediaFileCount,
      payloadReferenceFiles: payloadReferenceFiles.length,
    },
    summary: {
      checks: checkList.length,
      passedChecks: checkList.length - failedChecks.length,
      failedChecks: failedChecks.length,
      violations: totalViolations,
    },
    checks: checkList,
  };
  return sanitizeForOutput(report);
}

function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(1)} KiB`;
  if (bytes < 1024 ** 3) return `${(bytes / 1024 ** 2).toFixed(1)} MiB`;
  return `${(bytes / 1024 ** 3).toFixed(1)} GiB`;
}

function humanFinding(finding) {
  const location = finding.file
    ? `${finding.file}${finding.line ? `:${finding.line}:${finding.column}` : ""}`
    : "invariant";
  const parts = [`${location} — ${finding.message}`];
  if (finding.match) parts.push(`match: ${finding.match}`);
  if (finding.snippet) parts.push(`context: ${finding.snippet}`);
  return parts.join("\n      ");
}

function printHuman(report) {
  const status = report.ok ? "PASS" : "FAIL";
  process.stdout.write(`Qualyds deployable scrub: ${status}\n`);
  process.stdout.write(
    `Scanned ${report.scanned.files} files (${formatBytes(report.scanned.bytes)}), ` +
      `${report.scanned.textFiles} text files (${formatBytes(report.scanned.textBytes)}), ` +
      `${report.scanned.mediaFiles} media files, and ` +
      `${report.scanned.payloadReferenceFiles} payload/reference files.\n\n`,
  );
  for (const item of report.checks) {
    const marker = item.ok ? "PASS" : "FAIL";
    process.stdout.write(`[${marker}] ${item.label}: ${item.count} violation(s)\n`);
    for (const finding of item.details) {
      process.stdout.write(`  - ${humanFinding(finding)}\n`);
    }
    if (item.truncated) {
      process.stdout.write(`  - … ${item.truncated} additional finding(s) omitted\n`);
    }
    if (
      !item.ok &&
      Object.hasOwn(item, "expected") &&
      Object.hasOwn(item, "observed")
    ) {
      process.stdout.write(
        `    expected: ${redactSensitive(displayValue(item.expected))}\n`,
      );
      process.stdout.write(
        `    observed: ${redactSensitive(displayValue(item.observed))}\n`,
      );
    }
  }
  process.stdout.write(
    `\n${report.summary.violations} violation(s) across ` +
      `${report.summary.failedChecks} failed check(s); ` +
      `${report.summary.passedChecks}/${report.summary.checks} checks passed.\n`,
  );
}

if (HELP_MODE) {
  printHelp();
} else {
  try {
    const report = run();
    if (JSON_MODE) {
      process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
    } else {
      printHuman(report);
    }
    if (!report.ok) process.exitCode = 1;
  } catch (error) {
    const message = redactSensitive(
      error instanceof Error ? error.stack ?? error.message : String(error),
    );
    if (JSON_MODE) {
      process.stdout.write(
        `${JSON.stringify(
          {
            tool: "qualyds-deployable-output-scrub-validator",
            ok: false,
            fatal: message,
          },
          null,
          2,
        )}\n`,
      );
    } else {
      process.stderr.write(`Qualyds deployable scrub: FATAL\n${message}\n`);
    }
    process.exitCode = 1;
  }
}
