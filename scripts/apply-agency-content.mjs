import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CHECK = process.argv.includes("--check");
const STAMP = Date.parse("2026-07-30T00:00:00.000Z");
const manifest = readJson("content/agency.fr.json");
const sourceHome = readJson("docs/research/raw/nuxt-home-data.json").en_home;
const outputs = new Map();
const DARK_THEME_STYLESHEET = '<link id="qualyds-dark-theme" rel="stylesheet" href="/assets/qualyds-dark.css">';
const PROJECT_COUNT = 10;
const RETIRED_PROJECT_SLUGS = [
  "halcyon-hotel",
  "morrow-finance",
  "fieldnote-studio",
  "ember-and-oak",
  "everkind",
  "foundry-ai",
  "arc-motors",
  "mono-objects",
];

if (!Array.isArray(manifest.projects) || manifest.projects.length !== PROJECT_COUNT) {
  throw new Error(`The Qualyds manifest must contain exactly ${PROJECT_COUNT} projects.`);
}

class Tagged {
  constructor(tag, value) {
    this.tag = tag;
    this.value = value;
  }
}

function readText(relativePath) {
  return fs.readFileSync(path.join(ROOT, relativePath), "utf8");
}

function readJson(relativePath) {
  return JSON.parse(readText(relativePath));
}

function clone(value) {
  return structuredClone(value);
}

function preserveBreakSpacing(value) {
  return value.replace(/(?<![\s\u00a0])(<br\s*\/?>)/gi, "\u00a0$1");
}

function unwrap(value) {
  return value instanceof Tagged ? value.value : value;
}

function unflatten(input) {
  if (!Array.isArray(input) || input.length === 0) throw new Error("Invalid devalue payload");
  const hydrated = new Array(input.length);
  const get = (index, root = false) => {
    if (index === -1) return undefined;
    if (index === -2) return undefined;
    if (index === -3) return Number.NaN;
    if (index === -4) return Number.POSITIVE_INFINITY;
    if (index === -5) return Number.NEGATIVE_INFINITY;
    if (index === -6) return -0;
    if (root && typeof index !== "number") throw new Error("Invalid devalue root");
    if (index in hydrated) return hydrated[index];
    const node = input[index];
    if (!node || typeof node !== "object") {
      hydrated[index] = node;
    } else if (Array.isArray(node)) {
      if (typeof node[0] === "string") {
        const tag = node[0];
        if (tag === "Reactive") {
          const tagged = new Tagged(tag, null);
          hydrated[index] = tagged;
          tagged.value = get(node[1]);
        } else if (tag === "Set") {
          const set = new Set();
          hydrated[index] = set;
          for (let i = 1; i < node.length; i += 1) set.add(get(node[i]));
        } else if (tag === "Map") {
          const map = new Map();
          hydrated[index] = map;
          for (let i = 1; i < node.length; i += 2) map.set(get(node[i]), get(node[i + 1]));
        } else if (tag === "Date") hydrated[index] = new Date(node[1]);
        else if (tag === "RegExp") hydrated[index] = new RegExp(node[1], node[2]);
        else if (tag === "BigInt") hydrated[index] = BigInt(node[1]);
        else if (tag === "Object") hydrated[index] = Object(node[1]);
        else if (tag === "null") {
          const object = Object.create(null);
          hydrated[index] = object;
          for (let i = 1; i < node.length; i += 2) object[node[i]] = get(node[i + 1]);
        } else throw new Error(`Unsupported devalue tag: ${tag}`);
      } else {
        const array = new Array(node.length);
        hydrated[index] = array;
        for (let i = 0; i < node.length; i += 1) if (node[i] !== -2) array[i] = get(node[i]);
      }
    } else {
      const object = {};
      hydrated[index] = object;
      for (const [key, reference] of Object.entries(node)) object[key] = get(reference);
    }
    return hydrated[index];
  };
  return get(0, true);
}

function flatten(value) {
  const table = [];
  const objects = new WeakMap();
  const primitives = new Map();
  const encode = (item) => {
    if (item === undefined) return -1;
    if (typeof item === "number") {
      if (Number.isNaN(item)) return -3;
      if (item === Number.POSITIVE_INFINITY) return -4;
      if (item === Number.NEGATIVE_INFINITY) return -5;
      if (Object.is(item, -0)) return -6;
    }
    if (item === null || (typeof item !== "object" && typeof item !== "bigint")) {
      const key = `${typeof item}:${String(item)}`;
      if (primitives.has(key)) return primitives.get(key);
      const index = table.length;
      primitives.set(key, index);
      table.push(item);
      return index;
    }
    if (typeof item === "bigint") {
      const index = table.length;
      table.push(["BigInt", item.toString()]);
      return index;
    }
    if (objects.has(item)) return objects.get(item);
    const index = table.length;
    objects.set(item, index);
    table.push(null);
    if (item instanceof Tagged) table[index] = [item.tag, encode(item.value)];
    else if (item instanceof Set) table[index] = ["Set", ...Array.from(item, encode)];
    else if (item instanceof Map) {
      const entries = [];
      for (const [key, entry] of item) entries.push(encode(key), encode(entry));
      table[index] = ["Map", ...entries];
    } else if (item instanceof Date) table[index] = ["Date", item.toISOString()];
    else if (item instanceof RegExp) table[index] = ["RegExp", item.source, item.flags];
    else if (Array.isArray(item)) table[index] = item.map((entry) => encode(entry));
    else {
      const object = {};
      table[index] = object;
      for (const [key, entry] of Object.entries(item)) object[key] = encode(entry);
    }
    return index;
  };
  if (encode(value) !== 0) throw new Error("Devalue root was not encoded at index 0");
  return table;
}

function serialize(value) {
  return JSON.stringify(flatten(value))
    .replaceAll("<", "\\u003C")
    .replaceAll(">", "\\u003E")
    .replaceAll("\u2028", "\\u2028")
    .replaceAll("\u2029", "\\u2029");
}

function imageEntity(base, width, height) {
  const sizes = width < height
    ? { large: [1069, 1900], medium: [788, 1400], small: [506, 900], xsmall: [225, 400], thumbnail: [138, 245] }
    : width === height
      ? { large: [1400, 1400], medium: [1000, 1000], small: [700, 700], xsmall: [400, 400], thumbnail: [245, 245] }
      : { large: [1900, 1069], medium: [1400, 788], small: [900, 506], xsmall: [400, 225], thumbnail: [245, 138] };
  const formats = {};
  for (const [name, [formatWidth, formatHeight]] of Object.entries(sizes)) {
    formats[name] = {
      ext: ".jpg",
      url: `${base}-${name}.jpg`,
      hash: path.posix.basename(base),
      mime: "image/jpeg",
      name: `${path.posix.basename(base)}-${name}.jpg`,
      path: null,
      size: 0,
      width: formatWidth,
      height: formatHeight
    };
  }
  return {
    type: "image",
    url: `${base}.jpg`,
    mime: "image/jpeg",
    width,
    height,
    size: 0,
    formats
  };
}

function dimensions(media) {
  const width = media.mediaWidth || media.media?.width || 1920;
  const height = media.mediaHeight || media.media?.height || 1080;
  return [width, height];
}

function rewriteMediaSlot(slot, base, type) {
  const [width, height] = dimensions(slot);
  if (type === "video") {
    slot.media = { type: "video", url: `${base}.mp4`, mime: "video/mp4", width: null, height: null, size: 0, formats: null };
    slot.videoPreview = imageEntity(base, width, height);
  } else if (type === "image") {
    slot.media = imageEntity(base, width, height);
    slot.videoPreview = imageEntity(base, width, height);
  } else {
    slot.media = { type: "glb", url: `${base}.glb`, mime: "application/octet-stream", width: null, height: null, size: 0, formats: null };
    slot.videoPreview = null;
  }
  return slot;
}

function keepFirstProjectBlocks(blocks, count) {
  let projectsSeen = 0;
  return blocks.filter((block) => {
    if (block.type !== "project") return true;
    projectsSeen += 1;
    return projectsSeen <= count;
  });
}

function buildHome() {
  const home = clone(sourceHome);
  home.title = "Accueil";
  home.slug = "home";
  home.uri = "";
  home.url = "/";
  home.loaded = true;
  home.loading = false;
  home.metas = null;
  home.blocks[0].text1 = preserveBreakSpacing(manifest.home.hero);
  const showreel = home.blocks[1];
  rewriteMediaSlot(showreel.medias[0], "/media/agency/showreel/poster".replace(/\/poster$/, "/showreel"), "video");
  showreel.medias[0].videoPreview = imageEntity("/media/agency/showreel/poster", 1920, 1080);
  showreel.videoPlayerSrc = "/media/agency/showreel/showreel.mp4";
  showreel.legend = manifest.home.showreelLegend;
  home.blocks[2].text1 = manifest.home.methodEyebrow;
  home.blocks[2].text2 = manifest.home.methodBody;
  home.blocks[6].text1 = manifest.home.missionEyebrow;
  home.blocks[6].text2 = manifest.home.missionBody;
  home.blocks = keepFirstProjectBlocks(home.blocks, manifest.projects.length);
  const projectBlocks = home.blocks.filter((block) => block.type === "project");
  if (projectBlocks.length !== manifest.projects.length) throw new Error("Homepage project count does not match manifest");
  projectBlocks.forEach((block, projectIndex) => {
    const project = manifest.projects[projectIndex];
    block.title = project.title;
    block.slug = project.slug;
    block.projectType = project.type;
    block.projectSpecs = project.specs;
    block.projectUrl = null;
    block.uri = `projects/${project.slug}`;
    block.url = `/projects/${project.slug}/`;
    if (Array.isArray(block.blocks)) {
      for (const nested of block.blocks) if (nested.type === "hero") nested.text1 = project.title;
    }
    let scene = 0;
    for (const slot of block.medias) {
      if (slot.legend) slot.legend = project.summary;
      if (!slot.media) continue;
      scene += 1;
      const type = slot.media.type;
      rewriteMediaSlot(slot, `/media/agency/${project.slug}/scene-${String(scene).padStart(2, "0")}`, type);
    }
  });
  return home;
}

function actualMedia(projectBlock) {
  return projectBlock.medias.filter((slot) => slot.media);
}

function forProjectPage(slot, width = 10, position = "center") {
  const copy = clone(slot);
  copy.width = width;
  copy.position = position;
  copy.margin = "none";
  copy.offsetY = null;
  copy.legend = null;
  return copy;
}

function buildProjectPage(project, homeBlock) {
  const media = actualMedia(homeBlock);
  const first = media[0];
  const second = media[1] || media[0];
  return {
    type: "project",
    title: project.title,
    slug: project.slug,
    projectType: project.type,
    projectSpecs: project.specs,
    projectUrl: null,
    uri: `projects/${project.slug}`,
    url: `/projects/${project.slug}/`,
    loaded: true,
    loading: false,
    metas: null,
    backstage: null,
    blocks: [
      { type: "hero", text1: project.title, textAlign: "left", hasScrollIndication: true },
      { type: "media", title: project.title, projectType: project.type, uri: `projects/${project.slug}`, medias: [forProjectPage(first, 10, "center")] },
      { type: "text", align: "left-right", text1: manifest.global.projectPlaceholderLabel, text2: project.overview, text1Size: "small", text2Size: "medium", text1Layout: "default", text2Layout: "default" },
      { type: "media", split: true, title: project.title, projectType: project.type, uri: `projects/${project.slug}`, medias: [forProjectPage(first, 5, "left"), forProjectPage(second, 5, "right")] },
      { type: "text", align: "right-left", text1: project.approach, text2: preserveBreakSpacing(project.deliverables), text1Size: "medium", text2Size: "small", text1Layout: "default", text2Layout: "two_columns_lists" },
      { type: "push", title: null, footerText1: project.title, footerText2: preserveBreakSpacing(`${project.type}<br/>${manifest.global.projectPlaceholderLabel}`), uri: `projects/${project.slug}`, medias: [forProjectPage(second, 10, "center")] },
      { type: "footer" }
    ]
  };
}

function buildProjectItem(project, page, homeBlock) {
  return {
    type: "projectItem",
    title: project.title,
    media: clone(actualMedia(homeBlock)[0].media),
    slug: project.slug,
    projectType: project.type,
    projectSpecs: project.specs,
    projectUrl: null,
    blocks: [{ type: "hero", text1: project.title }, { type: "footer" }],
    uri: page.uri,
    external: false,
    url: page.url,
    loaded: true
  };
}

const studioLayouts = [
  [
    ["12", "center-left", "medium", "default", "small", "default"],
    ["13", "center-right", "medium", "default", "small", "default"],
    ["14", "center-left", "large", "default", "small", "default"],
    ["30", "center-left", "medium", "default", "small", "default"],
    ["282", "center-right", "medium", "default", "medium", "default"],
    ["283", "center-left", "medium", "default", "medium", "default"]
  ],
  [
    ["38", "center-right", "medium", "default", "medium", "default"],
    ["37", "center-left", "medium", "default", "medium", "default"],
    ["202", "center-right", "medium", "default", "small", "default"],
    ["203", "center-left", "large", "default", "medium", "default"],
    ["204", "center-left", "medium", "default", "medium", "default"]
  ],
  [
    ["33", "center-left", "medium", "default", "medium", "default"],
    ["34", "center-right", "medium", "default", "medium", "default"],
    ["284", "center-right", "medium", "default", "medium", "default"]
  ],
  [
    ["86", "center-left", "medium", "default", "medium", "default"],
    ["87", "center-right", "medium", "two_columns_lists", "medium", "default"]
  ],
  [
    ["35", "center-right", "medium", "default", "medium", "default"],
    ["36", "center-left", "medium", "default", "medium", "default"],
    ["205", "center-right", "large", "default", "medium", "default"]
  ],
  [
    ["32", "center-right", "medium", "default", "medium", "default"],
    ["31", "center-right", "medium", "default", "medium", "default"]
  ]
];

function groupParagraphs(paragraphs, count) {
  if (paragraphs.length === count) return paragraphs;
  return [...paragraphs.slice(0, count - 1), paragraphs.slice(count - 1).join("<br/><br/>")];
}

function buildStudioDetail(section, sceneIndex) {
  const layout = studioLayouts[sceneIndex - 1];
  const paragraphs = groupParagraphs(section.paragraphs, layout.length).map(preserveBreakSpacing);
  return {
    type: "about-detail",
    title: section.title,
    slug: section.slug,
    sceneIndex,
    uri: `the-studio/${section.slug}`,
    url: `/the-studio/${section.slug}/`,
    loaded: true,
    loading: false,
    metas: null,
    blocks: layout.map(([id, align, text1Size, text1Layout, text2Size, text2Layout], index) => ({
      type: "text",
      id,
      align,
      text1: paragraphs[index],
      text2: "",
      text1Size,
      text1Layout,
      text2Size,
      text2Layout
    }))
  };
}

function buildStudioIndex() {
  return {
    type: "about",
    title: "À propos",
    slug: "the-studio",
    uri: "the-studio",
    url: "/the-studio/",
    loaded: true,
    loading: false,
    metas: null,
    sections: manifest.studio.map((section) => ({
      type: "about-section",
      number: section.number,
      title: section.title,
      desc: section.description,
      cta: manifest.global.viewConcept,
      link: { type: "about-detail", title: section.title, slug: section.slug, uri: `the-studio/${section.slug}` },
      uri: `the-studio/${section.slug}`
    })),
    blocks: [{ type: "hero", text1: "À propos" }, { type: "footer" }]
  };
}

function payload(key, page) {
  return serialize({ data: new Tagged("Reactive", { [key]: page }), prerenderedAt: STAMP });
}

function escapeHtml(value) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

function htmlValue(value) {
  return value.split(/<br\s*\/?>/i).map(escapeHtml).join("<br>");
}

function collectStringPairs(source, target, pairs = []) {
  if (typeof source === "string" && typeof target === "string" && source !== target) {
    pairs.push([source, target]);
    try {
      const url = new URL(source);
      if (url.protocol.startsWith("http")) pairs.push([`/media/${path.posix.basename(url.pathname)}`, target]);
    } catch {}
    return pairs;
  }
  if (!source || !target || typeof source !== "object" || typeof target !== "object") return pairs;
  if (Array.isArray(source) && Array.isArray(target)) {
    for (let index = 0; index < Math.min(source.length, target.length); index += 1) collectStringPairs(source[index], target[index], pairs);
  } else {
    for (const key of Object.keys(source)) if (key in target) collectStringPairs(source[key], target[key], pairs);
  }
  return pairs;
}

function replaceAll(source, from, to) {
  return from && source.includes(from) ? source.split(from).join(to) : source;
}

function patchHtml(html, home, inlineJson) {
  const match = html.match(/<script type="application\/json" id="__NUXT_DATA__"[^>]*>[\s\S]*?<\/script>/);
  if (!match) throw new Error("Could not locate __NUXT_DATA__");
  const token = "__QUALYDS_NUXT_DATA__";
  let output = html.replace(match[0], token);
  const alignedSourceHome = clone(sourceHome);
  alignedSourceHome.blocks = keepFirstProjectBlocks(
    alignedSourceHome.blocks,
    manifest.projects.length,
  );
  const pairs = collectStringPairs(alignedSourceHome, home)
    .filter(([from]) => from.length > 1 && from !== "Home")
    .sort((a, b) => b[0].length - a[0].length);
  for (const [from, to] of pairs) {
    output = replaceAll(output, from, htmlValue(to));
    output = replaceAll(output, htmlValue(from), htmlValue(to));
    output = replaceAll(output, from.replaceAll("<br/>", "<br>"), htmlValue(to));
  }
  const literals = [
    ["Immersive Garden", manifest.brand.name],
    ["https://immersive-g.com", manifest.brand.baseUrl],
    ["inquiries@immersive-g.com", manifest.brand.email],
    ["Immersive Garden<br/>14 avenue Claude Vellefaux<br/>Paris 75010", `${manifest.brand.name}<br/>${manifest.brand.location}`],
    ["Work with us", manifest.global.contactTitle],
    ["About", manifest.global.about],
    ["Scroll down", manifest.global.scrollDown],
    ["See all projects", manifest.global.allConcepts],
    ["See next project", manifest.global.nextConcept],
    ["Newsletter", manifest.global.startProject],
    ["Projects listing", manifest.global.projectsPopinTitle],
    ["Since 2013 we have produced more than 67 projects.", manifest.global.projectsIntro],
    ["Voir le concept suivant", manifest.global.nextConcept],
    ["Voir tous les concepts", manifest.global.allConcepts],
    ["Voir le concept", manifest.global.viewConcept],
    ["Tous les concepts", manifest.global.projectsPopinTitle],
    ["18 concepts fictifs pour différents métiers.", manifest.global.projectsIntro],
    ["(51)", `(${manifest.projects.length})`],
    ["(18)", `(${manifest.projects.length})`],
    ["https://x.com/Immersive_g", manifest.global.footerLinks[0].url],
    ["https://www.instagram.com/immersive_g/", manifest.global.footerLinks[1].url],
    ["https://fr.linkedin.com/company/immersive-garden", manifest.global.footerLinks[2].url],
    ["/images/share/immersive-garden.jpg", "/media/agency/showreel/poster.jpg"]
  ];
  for (const [from, to] of literals) output = replaceAll(output, from, htmlValue(to));
  output = replaceAll(output, "/media/media/agency/", "/media/agency/");
  output = replaceAll(output, "AccueilPage.", "HomePage.");
  output = replaceAll(output, "Northline Accueils", "Northline Homes");
  output = replaceAll(output, "https:/immersive-g.com", manifest.brand.baseUrl);
  const loaderFragments = manifest.global.loader.split(" ");
  const loaderMarkup = loaderFragments.map((fragment) => `<div data-v-6b7470de>${escapeHtml(fragment)}  </div>`).join("");
  output = output.replace(
    /(<div class="introLoader__baseline"[^>]*><!--\[-->)[\s\S]*?(<!--\]--><\/div>)/g,
    `$1${loaderMarkup}$2`
  );
  output = output.replace(
    /(<g id="logo"[^>]*>)[\s\S]*?(<\/g>)/g,
    '$1<text x="0" y="17" fill="#e8e8e8" font-family="HelveticaNeueRegular,Arial,sans-serif" font-size="18" font-weight="500" letter-spacing="1.5">Qualyds</text>$2'
  );
  output = output.replace(
    /(<div class="hero[^"]*"(?=[^>]*block-index="0")[^>]*>[\s\S]*?<h1 class="hero__text1[^"]*"[^>]*>)[\s\S]*?(<\/h1>)/,
    `$1${htmlValue(home.blocks[0].text1)}$2`
  );
  for (const blockIndex of [2, 6]) {
    const block = home.blocks[blockIndex];
    const pattern = new RegExp(
      `(<div class="gridWrapper padding textBlock[^"]*"(?=[^>]*block-index="${blockIndex}")[^>]*>[\\s\\S]*?<div class="textBlock__text textBlock__text--1[^"]*"[^>]*>)[\\s\\S]*?(<\\/div>)(<div class="textBlock__text textBlock__text--2[^"]*"[^>]*>)[\\s\\S]*?(<\\/div>)`
    );
    output = output.replace(
      pattern,
      `$1${htmlValue(block.text1)}$2$3${htmlValue(block.text2)}$4`
    );
  }
  for (const project of manifest.projects) {
    const sectionPattern = new RegExp(`<section class="projectBlock"(?=[^>]*data-uri="projects/${project.slug}")[\\s\\S]*?<\\/section>`);
    output = output.replace(sectionPattern, (section) => section
      .replace(/data-name="[^"]*"/, `data-name="${escapeHtml(project.title)}"`)
      .replace(/projectspecs="[^"]*"/, `projectspecs="${escapeHtml(project.specs)}"`)
      .replace(/<p class="title"([^>]*)>[\s\S]*?<\/p>/g, `<p class="title"$1>${escapeHtml(project.title)}</p>`)
      .replace(/<p class="type"([^>]*)>[\s\S]*?<\/p>/g, `<p class="type"$1>${escapeHtml(project.type)}</p>`)
      .replace(/<p data-v-5b17b7a3>[\s\S]*?<\/p>/g, `<p data-v-5b17b7a3>${escapeHtml(project.summary)}</p>`));
  }
  const activeProjectUris = new Set(
    manifest.projects.map((project) => `projects/${project.slug}`),
  );
  output = output.replace(
    /<section class="projectBlock"[\s\S]*?<\/section>/g,
    (section) => {
      const uri = section.match(/data-uri="([^"]+)"/)?.[1];
      return uri && activeProjectUris.has(uri) ? section : "";
    },
  );
  output = output.replace(
    /(<div class="footer__address"[^>]*>[\s\S]*?<p[^>]*>)[\s\S]*?(<\/p>)/g,
    `$1${escapeHtml(manifest.brand.name)} <br/>${escapeHtml(manifest.brand.location)}$2`
  );
  const footerLinksMarkup = manifest.global.footerLinks.map((link) =>
    `<a href="${escapeHtml(link.url)}" target="_blank" class="basicButton" data-v-aa8f9b4c data-v-13ca49d5><!--[--><!--[--> ${escapeHtml(link.label)} <!--]--><!--]--></a>`
  ).join("");
  output = output.replace(
    /(<div class="footer__networks"[^>]*>)[\s\S]*?(<\/div>)/g,
    `$1${footerLinksMarkup}$2`
  );
  output = output.replace(/<html lang="[^"]*"/, '<html lang="fr"');
  output = output.replace(/<title>[\s\S]*?<\/title>/, `<title>${escapeHtml(manifest.brand.title)}</title>`);
  const description = escapeHtml(manifest.brand.description);
  const title = escapeHtml(manifest.brand.title);
  const absolutePoster = `${manifest.brand.baseUrl}/media/agency/showreel/poster.jpg`;
  output = output
    .replace(/<meta name="description" content="[^"]*">/g, `<meta name="description" content="${description}">`)
    .replace(/<meta name="author" content="[^"]*">/g, `<meta name="author" content="${escapeHtml(manifest.brand.name)}">`)
    .replace(/<meta name="apple-mobile-web-app-title" content="[^"]*">/g, `<meta name="apple-mobile-web-app-title" content="${escapeHtml(manifest.brand.name)}">`)
    .replace(/<meta property="og:site_name" content="[^"]*">/g, `<meta property="og:site_name" content="${escapeHtml(manifest.brand.name)}">`)
    .replace(/<meta property="og:title" content="[^"]*">/g, `<meta property="og:title" content="${title}">`)
    .replace(/<meta property="og:description" content="[^"]*">/g, `<meta property="og:description" content="${description}">`)
    .replace(/<meta property="og:url" content="[^"]*">/g, `<meta property="og:url" content="${manifest.brand.baseUrl}/">`)
    .replace(/<meta property="og:image" content="[^"]*">/g, `<meta property="og:image" content="${absolutePoster}">`)
    .replace(/<meta name="twitter:title" content="[^"]*">/g, `<meta name="twitter:title" content="${title}">`)
    .replace(/<meta name="twitter:description" content="[^"]*">/g, `<meta name="twitter:description" content="${description}">`)
    .replace(/<meta name="twitter:site" content="[^"]*">/g, `<meta name="twitter:site" content="${escapeHtml(manifest.brand.name)}">`)
    .replace(/<link rel="canonical" href="[^"]*">/g, `<link rel="canonical" href="${manifest.brand.baseUrl}/">`);
  output = output
    .replace(/GOOGLE_G4_ID:"[^"]*",?/, "")
    .replace(/API_CMS_URL:"[^"]*",?/, "")
    .replace(/API_CMS_KEY:"[^"]*",?/, "")
    .replace(/NEWSLETTER_API_URL:"[^"]*",?/, "")
    .replace(/FIREBASE_API_KEY:"[^"]*",?/, "")
    .replace(/VERSIONING_GITHUB_TOKEN:"[^"]*",?/, "");
  const script = `<script type="application/json" id="__NUXT_DATA__" data-ssr="true" data-src="/_payload.json">${inlineJson}</script>`;
  output = output.replace(token, script);
  output = output.replace(/<link id="qualyds-dark-theme"[^>]*>\s*/g, "");
  return output.replace("</head>", `${DARK_THEME_STYLESHEET}</head>`);
}

function patchBundles() {
  const historicalProjectMappings = [
    ...manifest.projects,
    ...RETIRED_PROJECT_SLUGS.map((slug, index) => ({
      title: `Projet ${String(PROJECT_COUNT + index + 1).padStart(2, "0")}`,
      slug,
      uri: `projects/${slug}`,
    })),
  ];
  const sourceProjectBlocks = sourceHome.blocks.filter(
    (block) => block.type === "project",
  );
  if (sourceProjectBlocks.length !== historicalProjectMappings.length) {
    throw new Error("Historical project substitution map is incomplete.");
  }
  const projectMap = sourceProjectBlocks.map(
    (block, index) => [block, historicalProjectMappings[index]],
  );
  const literalPairs = [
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
    ["Voir le concept suivant", manifest.global.nextConcept],
    ["Voir tous les concepts", manifest.global.allConcepts],
    ["Voir le concept", manifest.global.viewConcept],
    ["Tous les concepts", manifest.global.projectsPopinTitle],
    ["18 concepts fictifs pour différents métiers.", manifest.global.projectsIntro],
    ...projectMap.flatMap(([source, target]) => [[source.title, target.title], [source.slug, target.slug], [source.uri, target.uri]])
  ];
  for (const file of fs.readdirSync(path.join(ROOT, "public/assets")).filter((name) => name.endsWith(".js"))) {
    const relativePath = `public/assets/${file}`;
    let content = readText(relativePath);
    const before = content;
    for (const [from, to] of literalPairs) content = replaceAll(content, from, to);
    if (file === "entry.nmlBdY4S.js") {
      content = content
        .replace(
          'this.apiUrl=L.public.API_CMS_URL||"",this.cacheEnabled=!!L.public.CACHE_ENABLED;const $=L.public.API_CMS_KEY||"";',
          'this.apiUrl="",this.cacheEnabled=!1;const $="";'
        )
        .replace('repoPath:"immersive-garden/immersive-garden-2023"', 'repoPath:""');
      const initialUiLight = 'bg:{color:"white",dark:!1,transition:{duration:0,ease:null}}';
      const initialUiDark = 'bg:{color:"black",dark:!0,transition:{duration:0,ease:null}}';
      const initialUiLightCount = content.split(initialUiLight).length - 1;
      const initialUiDarkCount = content.split(initialUiDark).length - 1;
      if (initialUiLightCount + initialUiDarkCount !== 1) {
        throw new Error(
          `Unexpected initial UI theme count: light=${initialUiLightCount}, dark=${initialUiDarkCount}`,
        );
      }
      content = replaceAll(content, initialUiLight, initialUiDark);
      const initialRouteLight = 'let de="white";ce.section==="the-studio"||ce.subPage==="backstage"?de="black":!ce.section&&!ce.subPage&&(de="white"),this.setBackground(de)';
      const initialRouteDark = 'let de="black";ce.section==="the-studio"||ce.subPage==="backstage"?de="black":!ce.section&&!ce.subPage&&(de="black"),this.setBackground(de)';
      const initialRouteLightCount = content.split(initialRouteLight).length - 1;
      const initialRouteDarkCount = content.split(initialRouteDark).length - 1;
      if (initialRouteLightCount + initialRouteDarkCount !== 1) {
        throw new Error(
          `Unexpected initial route background count: light=${initialRouteLightCount}, dark=${initialRouteDarkCount}`,
        );
      }
      content = replaceAll(content, initialRouteLight, initialRouteDark);
      content = content.replace(
        ',Ee=ne.getTransitions(ve,g);if(!Ee)return;',
        ',Ee=ne.getTransitions(ve,g);if(!Ee){L();return}'
      );
      content = content.replace(
        'return typeof(Ee==null?void 0:Ee[u])=="function"&&xe.add(Ee[u](m),Se),xe.call',
        'if(typeof(Ee==null?void 0:Ee[u])=="function"&&xe.add(Ee[u](m),Se),xe.totalDuration()===0){destroyTimeline(xe),L();return}return xe.call'
      );
      content = content.replace(
        'if(typeof(Ee==null?void 0:Ee[u])=="function"&&xe.add(Ee[u](m),Se),xe.totalDuration()===0){destroyTimeline(xe),L();return}return xe.call(()=>{destroyTimeline(xe),L()})',
        'let De=!1;const Oe=()=>{De||(De=!0,L())},Be=typeof(Ee==null?void 0:Ee[u])=="function"?Ee[u](m):null;if(Be&&typeof Be.eventCallback=="function"){const $e=Be.eventCallback("onComplete");typeof $e=="function"&&Be.eventCallback("onComplete",()=>{Oe(),$e()})}if(Be&&xe.add(Be,Se),xe.totalDuration()===0){destroyTimeline(xe),Oe();return}return xe.call(()=>{destroyTimeline(xe),Oe()})'
      );
      content = content.replace(
        'Be.eventCallback("onComplete",()=>{$e(),Oe()})',
        'Be.eventCallback("onComplete",()=>{Oe(),$e()})'
      );
      content = content.replace(
        'const $=gsapWithCSS.timeline();$.add([executeTransition({type:"layout",direction:"leave",element:u,done:()=>{}}),executeTransition({type:"page",direction:"leave",element:u,done:()=>{}})],0),$.call(m),L.setCancelCallback',
        'const $=gsapWithCSS.timeline(),j={count:0,called:!1},ne=()=>{j.called||(j.count+=1,j.count>=2&&(j.called=!0,m()))};$.add([executeTransition({type:"layout",direction:"leave",element:u,done:ne}),executeTransition({type:"page",direction:"leave",element:u,done:ne})],0),$.call(()=>{j.called||(j.called=!0,m())}),L.setCancelCallback'
      );
      const fallback = {
        general: {
          metas: { baseUrl: manifest.brand.baseUrl, seo: { title: manifest.brand.title, description: manifest.brand.description } },
          nav: [
            { uri: "", slug: "", title: manifest.global.close, type: "home" },
            { uri: "the-studio", slug: "the-studio", title: manifest.global.about, type: "about" }
          ]
        },
        pages: [{ uri: "projects", slug: "projects", title: manifest.global.projectsTitle, type: "ProjectsEntity", loaded: true, blocks: [{ type: "hero", align: "center", text1: manifest.global.projectsIntro }, { type: "listingProjects" }] }]
      };
      content = content.replace(/const enDatas=\(\)=>\(\{[\s\S]*?\}\);var Locale=/, `const enDatas=()=>(${JSON.stringify(fallback)});var Locale=`);
      content = content.replace(
        /,\{name:void 0,path:"[^"]+",meta:\{\},alias:\[\],redirect:__nuxt_page_meta==null\?void 0:__nuxt_page_meta\.redirect,component:\(\)=>__vitePreload\(\(\)=>import\("\.\/component-stub\.FmFgRqLi\.js"\),__vite__mapDeps\(\[\]\),import\.meta\.url\)\.then\(g=>g\.default\|\|g\)\}/g,
        ""
      );
    }
    if (file === "AllProjectsButton.Bx43zUpN.js") {
      const oldCall = 'd=t=>$fetch(c.public.NEWSLETTER_API_URL,{method:"POST",body:{email:t}})';
      const newCall = `d=t=>(window.location.href="mailto:${manifest.brand.email}?subject=Projet%20web%20Qualyds&body="+encodeURIComponent("Bonjour Qualyds,\\n\\nMon adresse e-mail : "+t+"\\n\\nJe souhaite parler de mon projet web."),Promise.resolve({}))`;
      content = replaceAll(content, oldCall, newCall);
      content = replaceAll(content, '" Newsletter "', ` ${JSON.stringify(manifest.global.startProject)} `);
      content = replaceAll(content, 'placeholder:"Newsletter"', `placeholder:${JSON.stringify(manifest.global.emailPlaceholder)}`);
      content = replaceAll(content, "Invalid email format", manifest.global.emailInvalid);
      content = replaceAll(content, "Thank you for subscribing to the newsletter!", manifest.global.emailOpened);
      const oldLinks = [
        ["https://x.com/Immersive_g", " X "],
        ["https://www.instagram.com/immersive_g/", " Instagram "],
        ["https://fr.linkedin.com/company/immersive-garden", " Linkedin "]
      ];
      oldLinks.forEach(([url, label], index) => {
        content = replaceAll(content, url, manifest.global.footerLinks[index].url);
        content = replaceAll(content, `U(${JSON.stringify(label)})`, `U(${JSON.stringify(` ${manifest.global.footerLinks[index].label} `)})`);
      });
      content = content.replace(
        /baseline:\{type:String,default:"[^"]*"\}/,
        `baseline:{type:String,default:${JSON.stringify(manifest.global.footerBaseline)}}`,
      );
    }
    if (file === "IntroLoader.D9qttrK0.js") {
      content = content.replace(
        /B1=u1\('[\s\S]*?',\d+\),D1=\[B1\]/,
        'B1=u1(\'<text x="0" y="17" fill="#e8e8e8" font-family="HelveticaNeueRegular,Arial,sans-serif" font-size="18" font-weight="500" letter-spacing="1.5">Qualyds</text>\',1),D1=[B1]'
      );
    }
    const darkRouteBackgrounds = {
      "HomePage.BJ24Kf7s.js": ['o.setBackground("grey")', 'o.setBackground("black")'],
      "BlocksPage.nOUIs4dF.js": ['v.setBackground("grey")', 'v.setBackground("black")'],
      "index.DH69l2oz.js": ['t.setBackground("grey")', 't.setBackground("black")'],
      "ProjectPage.C5ArecO2.js": ['o.setBackground("grey")', 'o.setBackground("black")'],
    };
    if (file in darkRouteBackgrounds) {
      const [lightCall, darkCall] = darkRouteBackgrounds[file];
      const lightCount = content.split(lightCall).length - 1;
      const darkCount = content.split(darkCall).length - 1;
      if (lightCount + darkCount !== 1) {
        throw new Error(`Unexpected ${file} route-background call count: light=${lightCount}, dark=${darkCount}`);
      }
      content = replaceAll(content, lightCall, darkCall);
    }
    if (file === "default.BZYNaK9D.js") {
      const paletteEdits = [
        ['const Qa={renderer:{clearColor:"#e8e8e8"}', 'const Qa={renderer:{clearColor:"#030303"}', "home renderer clear color"],
        ['uColor:{value:new V("#030303")},tFont', 'uColor:{value:new V("#e8e8e8")},tFont', "project WebGL title color"],
        ['this.uSwitchColorTransition={value:0}', 'this.uSwitchColorTransition={value:.92}', "home relief initial dark state"],
        ['this._components.homeRelief.uSwitchColorTransition.value=0', 'this._components.homeRelief.uSwitchColorTransition.value=.92', "home relief reset dark state"],
        ['{value:e?1:0,duration:1.2,ease:"sine.inOut"}', '{value:e?1:.92,duration:1.2,ease:"sine.inOut"}', "home relief footer dark transition"],
        ['e.set(s,{fadeToBlack:.92,explodeCoef:0},0)', 'e.set(s,{fadeToBlack:0,explodeCoef:0},0)', "studio relief baseline show state"],
        ['o.to(t,{fadeToBlack:.92,...O(n)},n.delay)', 'o.to(t,{fadeToBlack:0,...O(n)},n.delay)', "studio relief baseline detail-return state"],
        ['e&&(e.explodeProgress=0,e.fadeToBlack=.92,e.rotation.y=0)', 'e&&(e.explodeProgress=0,e.fadeToBlack=0,e.rotation.y=0)', "studio relief baseline reset state"],
        ['vec4 backgroundColor=vec4(244./255.);', 'vec4 backgroundColor=vec4(3./255.);', "projects WebGL resting background"],
      ];
      for (const [lightValue, darkValue, label] of paletteEdits) {
        const lightCount = content.split(lightValue).length - 1;
        const darkCount = content.split(darkValue).length - 1;
        if (lightCount + darkCount !== 1) {
          throw new Error(`Unexpected ${label} count: light=${lightCount}, dark=${darkCount}`);
        }
        content = replaceAll(content, lightValue, darkValue);
      }
    }
    if (file === "HeroBlock.DUCPflPV.js") {
      content = content.replace(
        /m=k\(\(\)=>\{let a;return d\.title==="Foundry AI"\?a="[^"]*":d\.title==="Roamstead"\?a="[^"]*":d\.title==="Northline Homes"\?a="[^"]*":a=d\.title,a\}\)/,
        "m=k(()=>d.title)"
      );
    }
    if (file === "ProjectPage.C5ArecO2.js") {
      const unsafeBackstageUrl = "url:i.value.backstage.url},null,8";
      const safeBackstageUrl = "url:i.value.backstage&&i.value.backstage.url},null,8";
      const unsafeCount = content.split(unsafeBackstageUrl).length - 1;
      const safeCount = content.split(safeBackstageUrl).length - 1;
      if (unsafeCount + safeCount !== 1) {
        throw new Error(
          `Unexpected ProjectPage backstage URL access count: unsafe=${unsafeCount}, safe=${safeCount}`
        );
      }
      content = replaceAll(content, unsafeBackstageUrl, safeBackstageUrl);
    }
    if (content !== before) outputs.set(relativePath, content);
  }
}

function createOutputs() {
  const home = buildHome();
  const homeBlocks = home.blocks.filter((block) => block.type === "project");
  const projectPages = manifest.projects.map((project, index) => buildProjectPage(project, homeBlocks[index]));
  const projectItems = manifest.projects.map((project, index) => buildProjectItem(project, projectPages[index], homeBlocks[index]));
  const projectsPage = {
    uri: "projects",
    slug: "projects",
    title: manifest.global.projectsTitle,
    type: "projects",
    loaded: true,
    loading: false,
    blocks: [
      { type: "hero", align: "center", text1: manifest.global.projectsIntro },
      { type: "listingProjects" },
      { type: "footer" }
    ],
    metas: null,
    url: "/projects/"
  };
  const studioIndex = buildStudioIndex();
  const studioDetails = manifest.studio.map((section, index) => buildStudioDetail(section, index + 1));
  outputs.set("public/_payload.json", payload("en_home", home));
  outputs.set("public/projects/_payload.json", payload("en_page_projects", projectsPage));
  projectPages.forEach((page) => outputs.set(`public/projects/${page.slug}/_payload.json`, payload(`en_page_projects_${page.slug}`, page)));
  outputs.set("public/the-studio/_payload.json", payload("en_page_the-studio", studioIndex));
  studioDetails.forEach((page) => outputs.set(`public/the-studio/${page.slug}/_payload.json`, payload(`en_page_the-studio_${page.slug}`, page)));
  const buildMetaDirectory = path.join(ROOT, "public/assets/builds/meta");
  if (fs.existsSync(buildMetaDirectory)) {
    for (const file of fs.readdirSync(buildMetaDirectory).filter((name) => name.endsWith(".json"))) {
      const routes = [
        "/",
        "/projects",
        ...projectPages.map((page) => page.url.replace(/\/$/, "")),
        "/the-studio",
        ...studioDetails.map((page) => page.url.replace(/\/$/, ""))
      ];
      outputs.set(`public/assets/builds/meta/${file}`, JSON.stringify({
        id: path.basename(file, ".json"),
        timestamp: STAMP,
        matcher: { static: Object.fromEntries(routes.map((route) => [route, null])), wildcard: {}, dynamic: {} },
        prerendered: routes
      }));
    }
  }

  const html = readText("public/vendor/index.html");
  const inlineRoot = unflatten(JSON.parse(html.match(/<script type="application\/json" id="__NUXT_DATA__"[^>]*>([\s\S]*?)<\/script>/)[1]));
  const pinia = unwrap(inlineRoot.pinia);
  pinia.datas = {
    apiUrl: "",
    routeParams: {},
    cacheEnabled: false,
    lang: "en",
    langs: ["en"],
    urlPrefix: "/",
    general: {
      metas: { baseUrl: manifest.brand.baseUrl, seo: new Tagged("Reactive", { title: manifest.brand.title, description: manifest.brand.description }) },
      nav: [
        { uri: "", slug: "", title: manifest.global.close, type: "home" },
        { uri: "the-studio", slug: "the-studio", title: manifest.global.about, type: "about" }
      ]
    },
    footer: {
      contactTitle: manifest.global.contactTitle,
      contactEmail: manifest.brand.email,
      contactAddress: preserveBreakSpacing(`${manifest.brand.name}<br/>${manifest.brand.location}`)
    },
    nav: [
      { id: "", label: manifest.global.close, url: "/", urlPrefix: "/", uri: "", type: "home" },
      { id: "the-studio", label: manifest.global.about, url: "/the-studio/", urlPrefix: "/", uri: "the-studio/", type: "about" }
    ],
    pages: [home, projectsPage, ...projectPages, studioIndex, ...studioDetails],
    projectsList: projectItems,
    base: {
      en: {
        loaded: true,
        loading: false,
        data: new Tagged("Reactive", {
          global: { type: "GlobalEntity", footer: null, projectsPopinTitle: manifest.global.projectsPopinTitle, projectsList: projectItems },
          pages: [home, projectsPage, ...projectPages, studioIndex, ...studioDetails]
        })
      }
    }
  };
  inlineRoot._errors = new Tagged("Reactive", { en_home: null });
  inlineRoot.path = "/";
  inlineRoot.prerenderedAt = STAMP;
  const inlineJson = serialize(inlineRoot);
  outputs.set("public/vendor/index.html", patchHtml(html, home, inlineJson));
  patchBundles();

  const counts = { video: 0, image: 0, glb: 0 };
  for (const block of home.blocks) for (const slot of block.medias || []) if (slot.media) counts[slot.media.type] += 1;
  if (home.blocks.length !== PROJECT_COUNT + 5 || homeBlocks.length !== PROJECT_COUNT) {
    throw new Error("Homepage topology changed");
  }
  if (counts.video !== 19 || counts.image !== 2 || counts.glb !== 1) {
    throw new Error(`Unexpected active media topology: ${JSON.stringify(counts)}`);
  }
  if (projectPages.some((page) => page.blocks.length !== 7)) throw new Error("A project page does not have seven blocks");
  if (studioDetails.map((page) => page.blocks.length).join(",") !== "6,5,3,2,3,2") throw new Error("Studio block topology changed");
}

function verifyScrubbed() {
  const forbidden = [
    "Immersive Garden",
    "ig-cms-prod",
    "ondigitalocean.app/graphql",
    "inquiries@immersive-g.com",
    "G-C3MZ78DBY2",
    "faas-lon1-917a94a7",
    "14 avenue Claude Vellefaux",
    "Paris 75010",
    "https:/x.com/Immersive_g",
    "instagram.com/immersive_g",
    "linkedin.com/company/immersive-garden",
    "immersive-garden/immersive-garden-2023",
    "API_CMS_URL",
    "API_CMS_KEY",
    "NEWSLETTER_API_URL",
    "Louis Vuitton VIA",
    "Cartier End of Year 23",
    "David Whyte Experience"
  ];
  for (const [relativePath, content] of outputs) {
    for (const needle of forbidden) if (content.includes(needle)) throw new Error(`${relativePath} still contains forbidden string: ${needle}`);
  }
  const html = outputs.get("public/vendor/index.html");
  const projectSections = html.match(/<section class="projectBlock"[\s\S]*?<\/section>/g) || [];
  if (projectSections.length !== PROJECT_COUNT) {
    throw new Error(`Expected ${PROJECT_COUNT} SSR project sections, found ${projectSections.length}`);
  }
  manifest.projects.forEach((project, index) => {
    const section = projectSections[index];
    for (const expected of [project.title, project.type, project.summary]) {
      if (!section.includes(escapeHtml(expected))) throw new Error(`SSR project ${project.slug} is missing exact content: ${expected}`);
    }
  });
  for (const block of sourceHome.blocks.filter((entry) => entry.type === "project")) {
    for (const slot of block.medias || []) {
      if (slot.legend && (html.includes(slot.legend) || html.includes(htmlValue(slot.legend)))) throw new Error(`Stale source legend remains in SSR: ${slot.legend}`);
    }
  }
  for (const fragment of manifest.global.loader.split(" ")) {
    const count = html.split(`${escapeHtml(fragment)}  `).length - 1;
    if (count !== 2) throw new Error(`Expected loader fragment twice in SSR: ${fragment}; found ${count}`);
  }
  const introBundle = outputs.get("public/assets/IntroLoader.D9qttrK0.js") || readText("public/assets/IntroLoader.D9qttrK0.js");
  for (const content of [html, introBundle]) {
    if (content.includes("M16 0H0V13.5368")) throw new Error("Original inline studio logo artwork remains");
    if (!content.includes(">Qualyds<")) throw new Error("Qualyds loader wordmark is missing");
  }
}

function applyOutputs() {
  const mismatches = [];
  for (const [relativePath, content] of outputs) {
    const absolutePath = path.join(ROOT, relativePath);
    const current = fs.existsSync(absolutePath) ? fs.readFileSync(absolutePath, "utf8") : null;
    if (current === content) continue;
    if (CHECK) mismatches.push(relativePath);
    else {
      fs.mkdirSync(path.dirname(absolutePath), { recursive: true });
      fs.writeFileSync(absolutePath, content, "utf8");
    }
  }
  const legacy = [
    "public/the-studio/the-studio",
    "public/the-studio/our-approach",
    "public/the-studio/awards",
    "public/the-studio/clients",
    "public/the-studio/contact-us",
    ...RETIRED_PROJECT_SLUGS.map((slug) => `public/projects/${slug}`),
  ];
  for (const relativePath of legacy) {
    const absolutePath = path.join(ROOT, relativePath);
    if (!fs.existsSync(absolutePath)) continue;
    if (CHECK) mismatches.push(`${relativePath} (legacy directory)`);
    else fs.rmSync(absolutePath, { recursive: true, force: true });
  }
  if (mismatches.length) throw new Error(`Agency content is stale:\n${mismatches.map((item) => `- ${item}`).join("\n")}`);
}

createOutputs();
verifyScrubbed();
applyOutputs();
console.log(`${CHECK ? "Verified" : "Wrote"} ${outputs.size} deterministic agency runtime files.`);
