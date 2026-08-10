#!/usr/bin/env node

import { createHash } from "node:crypto";
import {
  accessSync,
  constants as fsConstants,
  existsSync,
  lstatSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { spawnSync } from "node:child_process";
import { dirname, extname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(SCRIPT_DIR, "..");
const MANIFEST_PATH = join(ROOT, "config", "agency-media.json");
const KTX2_IDENTIFIER = Buffer.from([
  0xab, 0x4b, 0x54, 0x58, 0x20, 0x32, 0x30, 0xbb, 0x0d, 0x0a, 0x1a, 0x0a,
]);
const RESPONSIVE_ORDER = ["large", "medium", "small", "xsmall", "thumbnail"];
const MOTION_STYLES = [
  "page-scroll",
  "masked-reveal",
  "carousel-change",
  "hover-state",
  "restrained-parallax",
];
const TOPOLOGY = Object.freeze({
  slots: 22,
  projectVideos: 18,
  videos: 19,
  staticImages: 2,
  glbs: 1,
  posters: 21,
  ktx2: 21,
  landscape: 16,
  portrait: 5,
  square: 1,
  jpegFiles: 126,
  responsiveVariants: 105,
});
const ALLOWED_OLD_MEDIA_EXTENSIONS = new Set([
  ".glb",
  ".jpeg",
  ".jpg",
  ".ktx2",
  ".mp4",
  ".png",
  ".webp",
]);

function fail(message) {
  throw new Error(message);
}

function readManifest() {
  const manifest = JSON.parse(readFileSync(MANIFEST_PATH, "utf8"));
  validateManifest(manifest);
  return manifest;
}

function toFsPath(root, relativePath) {
  if (typeof relativePath !== "string" || relativePath.length === 0) {
    fail(`Invalid empty relative path: ${String(relativePath)}`);
  }
  if (isAbsolute(relativePath) || relativePath.includes("\\") || relativePath.split("/").includes("..")) {
    fail(`Unsafe manifest path: ${relativePath}`);
  }
  const target = resolve(root, ...relativePath.split("/"));
  assertInside(root, target);
  return target;
}

function assertInside(root, target) {
  const rel = relative(resolve(root), resolve(target));
  if (rel === "" || rel.startsWith(`..${sep}`) || rel === ".." || isAbsolute(rel)) {
    fail(`Refusing path outside or equal to protected root: ${target}`);
  }
}

function validateManifest(manifest) {
  if (manifest.version !== 1) fail("config/agency-media.json must have version 1.");
  if (manifest.inputRoot !== "output/imagegen/agency") {
    fail("inputRoot must remain output/imagegen/agency.");
  }
  if (manifest.outputRoot !== "public/media/agency") {
    fail("outputRoot must remain public/media/agency.");
  }
  if (!Array.isArray(manifest.slots) || manifest.slots.length !== TOPOLOGY.slots) {
    fail(`The media topology must contain exactly ${TOPOLOGY.slots} slots; found ${manifest.slots?.length ?? 0}.`);
  }

  const expectedIndexes = Array.from({ length: TOPOLOGY.slots }, (_, index) => index);
  const actualIndexes = manifest.slots.map((slot) => slot.index);
  if (JSON.stringify(actualIndexes) !== JSON.stringify(expectedIndexes)) {
    fail(`Media slot indexes must be unique, ordered, and cover 0 through ${TOPOLOGY.slots - 1}.`);
  }

  const counts = countBy(manifest.slots, (slot) => slot.kind);
  const expectedKinds = {
    glb: TOPOLOGY.glbs,
    image: TOPOLOGY.staticImages,
    showreel: 1,
    video: TOPOLOGY.projectVideos,
  };
  for (const [kind, expected] of Object.entries(expectedKinds)) {
    if ((counts[kind] ?? 0) !== expected) {
      fail(`Expected ${expected} ${kind} slot(s); found ${counts[kind] ?? 0}.`);
    }
  }

  const sourceSet = new Set();
  const outputSet = new Set();
  const posterSet = new Set();
  const orientations = { landscape: 0, portrait: 0, square: 0 };

  for (const slot of manifest.slots) {
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slot.id)) fail(`Invalid slot id: ${slot.id}`);
    if (sourceSet.has(slot.source)) fail(`Duplicate source: ${slot.source}`);
    if (outputSet.has(slot.output)) fail(`Duplicate output: ${slot.output}`);
    sourceSet.add(slot.source);
    outputSet.add(slot.output);
    toFsPath(ROOT, slot.source);
    toFsPath(ROOT, slot.output);

    if (extname(slot.source).toLowerCase() !== ".png") {
      fail(`GPT source files must be PNG: ${slot.source}`);
    }

    const expectedOutputExtension =
      slot.kind === "glb" ? ".glb" : slot.kind === "image" ? ".jpg" : ".mp4";
    if (extname(slot.output).toLowerCase() !== expectedOutputExtension) {
      fail(`${slot.id} must output ${expectedOutputExtension}.`);
    }

    if (slot.kind === "glb") {
      orientations.square += 1;
      if (slot.poster || slot.video || slot.posterSize) {
        fail(`${slot.id} is a GLB slot and must not declare poster or video fields.`);
      }
      continue;
    }

    if (!slot.poster || !slot.posterSize) fail(`${slot.id} is missing its poster contract.`);
    if (posterSet.has(slot.poster)) fail(`Duplicate poster: ${slot.poster}`);
    posterSet.add(slot.poster);
    if (slot.kind === "image" && slot.output !== slot.poster) {
      fail(`${slot.id} is a static image; output and poster must be identical.`);
    }

    const { width, height } = slot.posterSize;
    if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) {
      fail(`${slot.id} has an invalid poster size.`);
    }
    orientations[orientationOf(width, height)] += 1;

    if (slot.kind === "video" || slot.kind === "showreel") {
      const video = slot.video;
      if (
        !video ||
        !Number.isInteger(video.width) ||
        !Number.isInteger(video.height) ||
        !Number.isInteger(video.frames) ||
        video.width % 2 !== 0 ||
        video.height % 2 !== 0 ||
        video.frames < 1
      ) {
        fail(`${slot.id} has an invalid video contract.`);
      }
    }
  }

  if (sourceSet.size !== TOPOLOGY.slots || posterSet.size !== TOPOLOGY.posters) {
    fail(`Expected ${TOPOLOGY.slots} unique sources and ${TOPOLOGY.posters} unique posters; found ${sourceSet.size} and ${posterSet.size}.`);
  }
  if (
    orientations.landscape !== TOPOLOGY.landscape ||
    orientations.portrait !== TOPOLOGY.portrait ||
    orientations.square !== TOPOLOGY.square
  ) {
    fail(
      `Expected source orientations ${TOPOLOGY.landscape} landscape / ${TOPOLOGY.portrait} portrait / ${TOPOLOGY.square} square; found ` +
        `${orientations.landscape} / ${orientations.portrait} / ${orientations.square}.`,
    );
  }

  const expectedSourceSizes = {
    landscape: { width: 2048, height: 1152 },
    portrait: { width: 1024, height: 1536 },
    square: { width: 2048, height: 2048 },
  };
  if (JSON.stringify(manifest.sourceSizes) !== JSON.stringify(expectedSourceSizes)) {
    fail(
      "sourceSizes must preserve the approved GPT source contract: " +
        "2048x1152 landscape, 1024x1536 portrait, and 2048x2048 square.",
    );
  }

  if (!Array.isArray(manifest.showreelSources) || manifest.showreelSources.length !== 6) {
    fail("showreelSources must contain six project video paths.");
  }
  const projectVideoOutputs = new Set(
    manifest.slots.filter((slot) => slot.kind === "video").map((slot) => slot.output),
  );
  for (const source of manifest.showreelSources) {
    if (!projectVideoOutputs.has(source)) fail(`Unknown showreel source: ${source}`);
  }

  for (const name of RESPONSIVE_ORDER) {
    if (!Number.isInteger(manifest.responsiveWidths?.[name])) {
      fail(`Missing responsive long-edge size: ${name}`);
    }
  }
  if (manifest.video?.fps !== 60 || manifest.video?.pixelFormat !== "yuv420p") {
    fail("The preserved runtime contract requires 60 fps and yuv420p.");
  }
  if (JSON.stringify(manifest.motionStyles) !== JSON.stringify(MOTION_STYLES)) {
    fail(
      `motionStyles must preserve the deterministic motion cycle: ${MOTION_STYLES.join(", ")}.`,
    );
  }
}

function countBy(items, keyFunction) {
  return items.reduce((result, item) => {
    const key = keyFunction(item);
    result[key] = (result[key] ?? 0) + 1;
    return result;
  }, {});
}

function orientationOf(width, height) {
  const ratio = width / height;
  if (ratio > 1.05) return "landscape";
  if (ratio < 0.95) return "portrait";
  return "square";
}

function findOnPath(command) {
  const finder = process.platform === "win32" ? "where.exe" : "which";
  const result = spawnSync(finder, [command], { encoding: "utf8", windowsHide: true });
  if (result.status !== 0) return null;
  const candidate = result.stdout
    .split(/\r?\n/)
    .map((value) => value.trim())
    .find(Boolean);
  return candidate && existsSync(candidate) ? candidate : null;
}

function findTool(name) {
  const envName = `${name.toUpperCase().replace(/-/g, "_")}_PATH`;
  const candidates = [];
  if (process.env[envName]) candidates.push(process.env[envName]);
  if (name === "toktx" || name === "ktx") {
    if (process.env.KTX_HOME) candidates.push(join(process.env.KTX_HOME, "bin", `${name}.exe`));
    if (process.env.ProgramFiles) {
      candidates.push(join(process.env.ProgramFiles, "KTX-Software", "bin", `${name}.exe`));
    }
    candidates.push(join(ROOT, "tools", "ktx", "bin", `${name}.exe`));
  }
  for (const candidate of candidates) {
    if (!candidate) continue;
    try {
      accessSync(candidate, fsConstants.X_OK);
      return resolve(candidate);
    } catch {
      // Keep searching.
    }
  }
  return findOnPath(name);
}

function commandVersion(command, args = ["-version"]) {
  if (!command) return null;
  const result = spawnSync(command, args, { encoding: "utf8", windowsHide: true });
  return `${result.stdout ?? ""}\n${result.stderr ?? ""}`.trim().split(/\r?\n/)[0] || null;
}

function discoverTools({ requireAll = true } = {}) {
  const tools = {
    ffmpeg: findTool("ffmpeg"),
    ffprobe: findTool("ffprobe"),
    ktx: findTool("ktx"),
    toktx: findTool("toktx"),
  };
  if (requireAll) {
    for (const [name, executable] of Object.entries(tools)) {
      if (!executable) fail(`Required tool not found: ${name}. See docs/AGENCY_MEDIA_PIPELINE.md.`);
    }
    const toktxVersion = commandVersion(tools.toktx, ["--version"]);
    const ktxVersion = commandVersion(tools.ktx, ["--version"]);
    if (!toktxVersion?.includes("4.4.2") || !ktxVersion?.includes("4.4.2")) {
      fail(`KTX Software 4.4.2 is required; found "${toktxVersion}" and "${ktxVersion}".`);
    }
  }
  return tools;
}

function run(command, args, options = {}) {
  const result = spawnSync(command, args, {
    cwd: options.cwd ?? ROOT,
    encoding: options.capture ? "utf8" : undefined,
    maxBuffer: 32 * 1024 * 1024,
    stdio: options.capture ? "pipe" : "inherit",
    windowsHide: true,
  });
  if (result.error) fail(`${command} could not start: ${result.error.message}`);
  if (result.status !== 0) {
    const detail = options.capture
      ? `\n${`${result.stdout ?? ""}\n${result.stderr ?? ""}`.trim()}`
      : "";
    fail(`${command} exited with status ${result.status}.${detail}`);
  }
  return options.capture ? result.stdout : "";
}

function probe(tools, file, countFrames = false) {
  const args = [
    "-v",
    "error",
    ...(countFrames ? ["-count_frames"] : []),
    "-show_streams",
    "-show_format",
    "-of",
    "json",
    file,
  ];
  const output = run(tools.ffprobe, args, { capture: true });
  return JSON.parse(output);
}

function sourcePath(manifest, slot) {
  return toFsPath(ROOT, `${manifest.inputRoot}/${slot.source}`);
}

function checkSources(manifest, tools, { strictExtras = true } = {}) {
  const inputRoot = resolve(ROOT, manifest.inputRoot);
  const missing = [];
  const invalid = [];
  const expected = new Set(manifest.slots.map((slot) => slot.source.toLowerCase()));

  for (const slot of manifest.slots) {
    const file = sourcePath(manifest, slot);
    if (!existsSync(file)) {
      missing.push(relative(ROOT, file));
      continue;
    }
    const details = probe(tools, file);
    const stream = details.streams?.find((entry) => entry.codec_type === "video");
    if (!stream?.width || !stream?.height) {
      invalid.push(`${slot.source}: no readable image stream`);
      continue;
    }
    const actualOrientation = orientationOf(stream.width, stream.height);
    const expectedOrientation =
      slot.kind === "glb"
        ? "square"
        : orientationOf(slot.posterSize.width, slot.posterSize.height);
    const expectedSize = manifest.sourceSizes[expectedOrientation];
    if (
      actualOrientation !== expectedOrientation ||
      stream.width !== expectedSize.width ||
      stream.height !== expectedSize.height ||
      stream.width * stream.height < 1_000_000
    ) {
      invalid.push(
        `${slot.source}: expected ${expectedOrientation} ${expectedSize.width}x${expectedSize.height}, ` +
          `got ${stream.width}x${stream.height}`,
      );
    }
  }

  const extras = [];
  if (strictExtras && existsSync(inputRoot)) {
    for (const file of collectFiles(inputRoot)) {
      const rel = relative(inputRoot, file).split(sep).join("/").toLowerCase();
      if (extname(file).toLowerCase() === ".png" && !expected.has(rel)) extras.push(rel);
    }
  }

  if (missing.length || invalid.length || extras.length) {
    const lines = ["GPT source validation failed."];
    if (missing.length) lines.push(`Missing (${missing.length}):\n  ${missing.join("\n  ")}`);
    if (invalid.length) lines.push(`Invalid (${invalid.length}):\n  ${invalid.join("\n  ")}`);
    if (extras.length) lines.push(`Unexpected PNG files (${extras.length}):\n  ${extras.join("\n  ")}`);
    fail(lines.join("\n"));
  }
}

function ensureParent(file) {
  mkdirSync(dirname(file), { recursive: true });
}

function renderJpeg(tools, source, output, width, height) {
  ensureParent(output);
  run(tools.ffmpeg, [
    "-y",
    "-hide_banner",
    "-loglevel",
    "error",
    "-i",
    source,
    "-map_metadata",
    "-1",
    "-vf",
    `scale=${width}:${height}:force_original_aspect_ratio=increase:flags=lanczos,` +
      `crop=${width}:${height}:exact=1`,
    "-frames:v",
    "1",
    "-pix_fmt",
    "yuvj420p",
    "-q:v",
    "2",
    output,
  ]);
}

function evenCeil(value) {
  return Math.ceil(value / 2) * 2;
}

function motionStyleForSlot(manifest, slot) {
  if (slot.kind !== "video") fail(`${slot.id} is not a project video slot.`);
  return manifest.motionStyles[(slot.index - 1) % manifest.motionStyles.length];
}

function motionFilter(manifest, slot) {
  const fps = manifest.video.fps;
  const { width, height, frames } = slot.video;
  const cycle = Math.max(frames - 1, 1);
  const style = motionStyleForSlot(manifest, slot);
  const scaleWidth = evenCeil(width * 1.22);
  const scaleHeight = evenCeil(height * 1.22);
  const base =
    `fps=${fps},scale=${scaleWidth}:${scaleHeight}:` +
    "force_original_aspect_ratio=increase:flags=lanczos";
  const centeredCrop = `crop=${width}:${height}:x='(iw-ow)/2':y='(ih-oh)/2'`;
  const finish = "setsar=1,format=yuv420p";

  if (style === "page-scroll") {
    return [
      base,
      `crop=${width}:${height}:x='(iw-ow)/2':` +
        `y='(ih-oh)*(0.5-0.5*cos(2*PI*n/${cycle}))'`,
      finish,
    ].join(",");
  }

  if (style === "masked-reveal") {
    const reveal =
      `(W*(0.5-0.5*cos(2*PI*N/${cycle}))-X)/(W*0.08)`;
    return (
      `${base},${centeredCrop},split=2[sharp][muted];` +
      "[muted]boxblur=lr=3:lp=1,eq=brightness=-0.055:saturation=0.72[mutedfx];" +
      `[sharp][mutedfx]blend=all_expr='A*clip(${reveal}\\,0\\,1)+` +
      `B*(1-clip(${reveal}\\,0\\,1))',${finish}`
    );
  }

  if (style === "carousel-change") {
    const carouselScaleWidth = evenCeil(width * 1.34);
    const carouselScaleHeight = evenCeil(height * 1.16);
    return (
      `fps=${fps},split=2[left][right];` +
      `[left]scale=${carouselScaleWidth}:${carouselScaleHeight}:` +
      `force_original_aspect_ratio=increase:flags=lanczos,` +
      `crop=${width}:${height}:x='(iw-ow)*0.08':y='(ih-oh)/2'[leftframe];` +
      `[right]scale=${carouselScaleWidth}:${carouselScaleHeight}:` +
      `force_original_aspect_ratio=increase:flags=lanczos,` +
      `crop=${width}:${height}:x='(iw-ow)*0.92':y='(ih-oh)/2'[rightframe];` +
      `[leftframe][rightframe]blend=all_expr='` +
      `A*(0.5+0.5*cos(2*PI*N/${cycle}))+` +
      `B*(0.5-0.5*cos(2*PI*N/${cycle}))',${finish}`
    );
  }

  if (style === "hover-state") {
    const cardWidth = Math.max(2, Math.floor((width * 0.58) / 2) * 2);
    const cardHeight = Math.max(2, Math.floor((height * 0.62) / 2) * 2);
    const cardX = Math.floor((width - cardWidth) / 2);
    const cardY = Math.floor((height - cardHeight) / 2);
    const pulse = `(0.5-0.5*cos(2*PI*n/${cycle}))`;
    return (
      `${base},${centeredCrop},split=2[baseframe][hover];` +
      `[hover]crop=${cardWidth}:${cardHeight}:${cardX}:${cardY},` +
      `eq=brightness='0.06*${pulse}':saturation='1+0.10*${pulse}':eval=frame,` +
      "drawbox=x=0:y=0:w=iw:h=ih:color=white@0.22:t=2[hoverfx];" +
      `[baseframe][hoverfx]overlay=x=${cardX}:y=${cardY}:format=auto,${finish}`
    );
  }

  if (style === "restrained-parallax") {
    const panelWidth = Math.max(2, Math.floor((width * 0.78) / 2) * 2);
    const panelHeight = Math.max(2, Math.floor((height * 0.76) / 2) * 2);
    const panelX = Math.floor((width - panelWidth) / 2);
    const panelY = Math.floor((height - panelHeight) / 2);
    return (
      `fps=${fps},split=2[background][foreground];` +
      `[background]scale=${evenCeil(width * 1.3)}:${evenCeil(height * 1.3)}:` +
      "force_original_aspect_ratio=increase:flags=lanczos," +
      `crop=${width}:${height}:` +
      `x='(iw-ow)/2+(iw-ow)*0.22*sin(2*PI*n/${cycle})':` +
      `y='(ih-oh)/2-(ih-oh)*0.16*sin(2*PI*n/${cycle})',` +
      "boxblur=lr=4:lp=1,eq=brightness=-0.045:saturation=0.82[backgroundfx];" +
      `[foreground]scale=${scaleWidth}:${scaleHeight}:` +
      "force_original_aspect_ratio=increase:flags=lanczos," +
      `crop=${width}:${height}:` +
      `x='(iw-ow)/2-(iw-ow)*0.12*sin(2*PI*n/${cycle})':` +
      `y='(ih-oh)/2+(ih-oh)*0.08*sin(2*PI*n/${cycle})',` +
      `crop=${panelWidth}:${panelHeight}:${panelX}:${panelY},` +
      "drawbox=x=0:y=0:w=iw:h=ih:color=white@0.16:t=2[foregroundfx];" +
      `[backgroundfx][foregroundfx]overlay=x=${panelX}:y=${panelY}:format=auto,${finish}`
    );
  }

  fail(`Unknown motion style for ${slot.id}: ${style}`);
}

function renderMotionVideo(tools, manifest, slot, source, output) {
  ensureParent(output);
  run(tools.ffmpeg, [
    "-y",
    "-hide_banner",
    "-loglevel",
    "error",
    "-loop",
    "1",
    "-i",
    source,
    "-an",
    "-vf",
    motionFilter(manifest, slot),
    "-frames:v",
    String(slot.video.frames),
    "-r",
    String(manifest.video.fps),
    "-c:v",
    manifest.video.codec,
    "-preset",
    manifest.video.preset,
    "-crf",
    String(manifest.video.crf),
    "-pix_fmt",
    manifest.video.pixelFormat,
    "-profile:v",
    "high",
    "-movflags",
    "+faststart",
    "-map_metadata",
    "-1",
    output,
  ]);
}

function renderShowreel(
  tools,
  manifest,
  outputRoot,
  slot,
  introSource = sourcePath(manifest, slot),
) {
  const sourceSlots = manifest.showreelSources.map((output) => {
    const sourceSlot = manifest.slots.find((candidate) => candidate.output === output);
    if (!sourceSlot) fail(`Showreel source is not a slot: ${output}`);
    return sourceSlot;
  });
  const targetFrames = slot.video.frames;
  const introFrames = Math.min(48, Math.max(1, Math.floor(targetFrames * 0.1)));
  const montageFrames = targetFrames - introFrames;
  const baseFrames = Math.floor(montageFrames / sourceSlots.length);
  let assignedFrames = 0;
  const args = [
    "-y",
    "-hide_banner",
    "-loglevel",
    "error",
    "-loop",
    "1",
    "-framerate",
    String(manifest.video.fps),
    "-i",
    introSource,
  ];
  for (const sourceSlot of sourceSlots) {
    args.push("-i", toFsPath(outputRoot, sourceSlot.output));
  }

  const filters = [
    `[0:v]trim=start_frame=0:end_frame=${introFrames},setpts=PTS-STARTPTS,` +
      `scale=${slot.video.width}:${slot.video.height}:force_original_aspect_ratio=increase:flags=lanczos,` +
      `crop=${slot.video.width}:${slot.video.height},fps=${manifest.video.fps},format=yuv420p[v0]`,
  ];
  filters.push(...sourceSlots.map((sourceSlot, index) => {
    const frames =
      index === sourceSlots.length - 1 ? montageFrames - assignedFrames : baseFrames;
    assignedFrames += frames;
    const available = sourceSlot.video.frames;
    const startFrame = Math.max(0, Math.floor((available - frames) / 2));
    return (
      `[${index + 1}:v]trim=start_frame=${startFrame}:end_frame=${startFrame + frames},` +
      `setpts=PTS-STARTPTS,` +
      `scale=${slot.video.width}:${slot.video.height}:force_original_aspect_ratio=increase:flags=lanczos,` +
      `crop=${slot.video.width}:${slot.video.height},fps=${manifest.video.fps},format=yuv420p[v${index + 1}]`
    );
  }));
  filters.push(
    `${Array.from({ length: sourceSlots.length + 1 }, (_, index) => `[v${index}]`).join("")}` +
      `concat=n=${sourceSlots.length + 1}:v=1:a=0[outv]`,
  );

  ensureParent(toFsPath(outputRoot, slot.output));
  args.push(
    "-filter_complex",
    filters.join(";"),
    "-map",
    "[outv]",
    "-an",
    "-frames:v",
    String(targetFrames),
    "-r",
    String(manifest.video.fps),
    "-c:v",
    manifest.video.codec,
    "-preset",
    manifest.video.preset,
    "-crf",
    String(manifest.video.crf),
    "-pix_fmt",
    manifest.video.pixelFormat,
    "-profile:v",
    "high",
    "-movflags",
    "+faststart",
    "-map_metadata",
    "-1",
    toFsPath(outputRoot, slot.output),
  );
  run(tools.ffmpeg, args);
}

function responsivePath(poster, name) {
  const extension = extname(poster);
  return `${poster.slice(0, -extension.length)}-${name}${extension}`;
}

function responsiveSize(slot, longEdge) {
  const { width, height } = slot.posterSize;
  if (width >= height) {
    return { width: longEdge, height: Math.max(1, Math.round((longEdge * height) / width)) };
  }
  return { width: Math.max(1, Math.round((longEdge * width) / height)), height: longEdge };
}

function ktxPath(poster) {
  const extension = extname(poster);
  const name = poster.slice(poster.lastIndexOf("/") + 1, -extension.length);
  const parent = poster.includes("/") ? poster.slice(0, poster.lastIndexOf("/")) : "";
  return `${parent}/ktx2/${name}.ktx2`;
}

function renderKtx2(tools, poster, output) {
  ensureParent(output);
  run(tools.toktx, [
    "--t2",
    "--encode",
    "etc1s",
    "--clevel",
    "5",
    "--qlevel",
    "160",
    "--genmipmap",
    "--filter",
    "lanczos4",
    "--assign_oetf",
    "srgb",
    "--assign_primaries",
    "bt709",
    "--threads",
    "1",
    output,
    poster,
  ]);
}

function typedArrayBuffer(value) {
  return Buffer.from(value.buffer, value.byteOffset, value.byteLength);
}

function padBuffer(buffer, alignment, fill = 0) {
  const remainder = buffer.length % alignment;
  if (remainder === 0) return buffer;
  return Buffer.concat([buffer, Buffer.alloc(alignment - remainder, fill)]);
}

function buildTexturedCardGlb(textureFile, output, name) {
  const positions = new Float32Array([
    -1.35, -1.0, 0.0,
    1.35, -1.0, 0.0,
    1.35, 1.0, 0.0,
    -1.35, 1.0, 0.0,
  ]);
  const normals = new Float32Array([
    0, 0, -1,
    0, 0, -1,
    0, 0, -1,
    0, 0, -1,
  ]);
  const texcoords = new Float32Array([
    0, 1,
    1, 1,
    1, 0,
    0, 0,
  ]);
  const indices = new Uint16Array([0, 1, 2, 0, 2, 3]);
  const texture = readFileSync(textureFile);
  const parts = [];
  const views = [];
  let byteOffset = 0;

  function append(data, target) {
    const aligned = padBuffer(data, 4);
    const view = { buffer: 0, byteOffset, byteLength: data.length };
    if (target) view.target = target;
    views.push(view);
    parts.push(aligned);
    byteOffset += aligned.length;
    return views.length - 1;
  }

  const positionView = append(typedArrayBuffer(positions), 34962);
  const normalView = append(typedArrayBuffer(normals), 34962);
  const texcoordView = append(typedArrayBuffer(texcoords), 34962);
  const indexView = append(typedArrayBuffer(indices), 34963);
  const imageView = append(texture);
  const binaryChunk = Buffer.concat(parts);
  const radians = (degrees) => (degrees * Math.PI) / 180;
  const yRotation = (degrees) => [0, Math.sin(radians(degrees) / 2), 0, Math.cos(radians(degrees) / 2)];

  const gltf = {
    asset: { generator: "Qualyds deterministic media pipeline", version: "2.0" },
    scene: 0,
    scenes: [{ name: "Scene", nodes: [0, 1, 2, 3] }],
    nodes: [
      {
        camera: 0,
        name: "Camera",
        rotation: [0, 1, 0, 0],
        translation: [0, 0, -10.12],
      },
      {
        mesh: 0,
        name: `${name}_CARD_LEFT`,
        rotation: yRotation(-12),
        scale: [0.88, 0.88, 0.88],
        translation: [-0.72, 0.18, 0.5],
      },
      { mesh: 0, name: `${name}_CARD_CENTER`, scale: [1.08, 1.08, 1.08] },
      {
        mesh: 0,
        name: `${name}_CARD_RIGHT`,
        rotation: yRotation(12),
        scale: [0.88, 0.88, 0.88],
        translation: [0.72, -0.18, -0.5],
      },
    ],
    cameras: [
      {
        name: "Camera",
        perspective: {
          aspectRatio: 1,
          yfov: 0.39959652046304894,
          zfar: 1000,
          znear: 0.1,
        },
        type: "perspective",
      },
    ],
    meshes: [
      {
        name: `${name}_BROWSER_CARD`,
        primitives: [
          {
            attributes: { NORMAL: 1, POSITION: 0, TEXCOORD_0: 2 },
            indices: 3,
            material: 0,
            mode: 4,
          },
        ],
      },
    ],
    materials: [
      {
        doubleSided: true,
        emissiveFactor: [1, 1, 1],
        emissiveTexture: { index: 0 },
        name: `${name}_EMISSIVE`,
        pbrMetallicRoughness: {
          baseColorFactor: [0, 0, 0, 1],
          metallicFactor: 0,
          roughnessFactor: 1,
        },
      },
    ],
    textures: [{ sampler: 0, source: 0 }],
    samplers: [{ magFilter: 9729, minFilter: 9987, wrapS: 33071, wrapT: 33071 }],
    images: [{ bufferView: imageView, mimeType: "image/jpeg", name: `${name}_TEXTURE` }],
    accessors: [
      {
        bufferView: positionView,
        byteOffset: 0,
        componentType: 5126,
        count: 4,
        max: [1.35, 1, 0],
        min: [-1.35, -1, 0],
        type: "VEC3",
      },
      { bufferView: normalView, byteOffset: 0, componentType: 5126, count: 4, type: "VEC3" },
      { bufferView: texcoordView, byteOffset: 0, componentType: 5126, count: 4, type: "VEC2" },
      {
        bufferView: indexView,
        byteOffset: 0,
        componentType: 5123,
        count: 6,
        max: [3],
        min: [0],
        type: "SCALAR",
      },
    ],
    bufferViews: views,
    buffers: [{ byteLength: binaryChunk.length }],
  };

  const jsonChunk = padBuffer(Buffer.from(JSON.stringify(gltf), "utf8"), 4, 0x20);
  const paddedBinary = padBuffer(binaryChunk, 4);
  const totalLength = 12 + 8 + jsonChunk.length + 8 + paddedBinary.length;
  const header = Buffer.alloc(12);
  header.write("glTF", 0, "ascii");
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(totalLength, 8);
  const jsonHeader = Buffer.alloc(8);
  jsonHeader.writeUInt32LE(jsonChunk.length, 0);
  jsonHeader.writeUInt32LE(0x4e4f534a, 4);
  const binaryHeader = Buffer.alloc(8);
  binaryHeader.writeUInt32LE(paddedBinary.length, 0);
  binaryHeader.writeUInt32LE(0x004e4942, 4);

  ensureParent(output);
  writeFileSync(
    output,
    Buffer.concat([header, jsonHeader, jsonChunk, binaryHeader, paddedBinary]),
  );
}

function buildGlb(tools, slot, source, output, workRoot) {
  const texture = join(workRoot, `${slot.id}.jpg`);
  renderJpeg(tools, source, texture, 1024, 1024);
  buildTexturedCardGlb(texture, output, slot.id.toUpperCase().replace(/-/g, "_"));
}

function fileSha256(file) {
  return createHash("sha256").update(readFileSync(file)).digest("hex");
}

function publicUrl(relativeOutput) {
  return `/media/agency/${relativeOutput}`;
}

function createBuiltManifest(manifest, outputRoot) {
  const slots = manifest.slots.map((slot) => {
    const result = {
      index: slot.index,
      id: slot.id,
      kind: slot.kind,
      output: publicUrl(slot.output),
      original: slot.original,
    };
    if (slot.video) {
      result.video = {
        ...slot.video,
        duration: slot.video.frames / manifest.video.fps,
        fps: manifest.video.fps,
      };
      if (slot.kind === "video") {
        result.video.motionStyle = motionStyleForSlot(manifest, slot);
      }
    }
    if (slot.poster) {
      result.poster = {
        output: publicUrl(slot.poster),
        ...slot.posterSize,
        responsive: Object.fromEntries(
          RESPONSIVE_ORDER.map((name) => {
            const size = responsiveSize(slot, manifest.responsiveWidths[name]);
            return [
              name,
              {
                output: publicUrl(responsivePath(slot.poster, name)),
                ...size,
              },
            ];
          }),
        ),
        ktx2: publicUrl(ktxPath(slot.poster)),
      };
    }
    return result;
  });

  const files = collectFiles(outputRoot)
    .filter((file) => !file.endsWith(`${sep}manifest.json`))
    .map((file) => ({
      path: relative(outputRoot, file).split(sep).join("/"),
      bytes: statSync(file).size,
      sha256: fileSha256(file),
    }))
    .sort((a, b) => a.path.localeCompare(b.path));

  return {
    version: 1,
    topology: {
      sourceImages: TOPOLOGY.slots,
      videos: TOPOLOGY.videos,
      staticImageSurfaces: TOPOLOGY.staticImages,
      glbs: TOPOLOGY.glbs,
      ktx2: TOPOLOGY.ktx2,
      responsiveVariantsPerPoster: RESPONSIVE_ORDER.length,
    },
    slots,
    files,
  };
}

function safeReplaceDirectory(stageRoot, finalRoot) {
  const mediaRoot = resolve(ROOT, "public", "media");
  assertInside(mediaRoot, stageRoot);
  assertInside(mediaRoot, finalRoot);
  if (!stageRoot.includes(".agency-staging-")) fail(`Unexpected staging path: ${stageRoot}`);
  if (finalRoot !== join(mediaRoot, "agency")) fail(`Unexpected agency output path: ${finalRoot}`);

  const backup = join(mediaRoot, `.agency-backup-${process.pid}`);
  let movedExisting = false;
  try {
    if (existsSync(backup)) {
      assertInside(mediaRoot, backup);
      rmSync(backup, { recursive: true, force: true });
    }
    if (existsSync(finalRoot)) {
      renameSync(finalRoot, backup);
      movedExisting = true;
    }
    renameSync(stageRoot, finalRoot);
    if (movedExisting && existsSync(backup)) {
      rmSync(backup, { recursive: true, force: true });
    }
  } catch (error) {
    if (!existsSync(finalRoot) && movedExisting && existsSync(backup)) {
      renameSync(backup, finalRoot);
    }
    throw error;
  }
}

function build() {
  const manifest = readManifest();
  const tools = discoverTools();
  checkSources(manifest, tools);
  const mediaRoot = resolve(ROOT, "public", "media");
  const finalRoot = resolve(ROOT, manifest.outputRoot);
  const stageRoot = join(mediaRoot, `.agency-staging-${process.pid}`);
  const workRoot = join(stageRoot, ".work");
  assertInside(mediaRoot, stageRoot);
  if (existsSync(stageRoot)) rmSync(stageRoot, { recursive: true, force: true });
  mkdirSync(workRoot, { recursive: true });

  try {
    console.log(`Building ${TOPOLOGY.projectVideos} project video loops...`);
    for (const slot of manifest.slots.filter((candidate) => candidate.kind === "video")) {
      renderMotionVideo(
        tools,
        manifest,
        slot,
        sourcePath(manifest, slot),
        toFsPath(stageRoot, slot.output),
      );
    }

    console.log("Building the 569-frame showreel montage...");
    const showreel = manifest.slots.find((slot) => slot.kind === "showreel");
    renderShowreel(tools, manifest, stageRoot, showreel);

    console.log(
      `Building ${TOPOLOGY.posters} first-frame-matched posters, ${TOPOLOGY.responsiveVariants} responsive variants, and ${TOPOLOGY.ktx2} KTX2 textures...`,
    );
    for (const slot of manifest.slots.filter((candidate) => candidate.kind !== "glb")) {
      const source =
        slot.kind === "image"
          ? sourcePath(manifest, slot)
          : toFsPath(stageRoot, slot.output);
      const poster = toFsPath(stageRoot, slot.poster);
      renderJpeg(tools, source, poster, slot.posterSize.width, slot.posterSize.height);
      for (const name of RESPONSIVE_ORDER) {
        const size = responsiveSize(slot, manifest.responsiveWidths[name]);
        renderJpeg(
          tools,
          poster,
          toFsPath(stageRoot, responsivePath(slot.poster, name)),
          size.width,
          size.height,
        );
      }
      renderKtx2(tools, poster, toFsPath(stageRoot, ktxPath(slot.poster)));
    }

    console.log(`Building ${TOPOLOGY.glbs} emissive, camera-equipped GLB...`);
    for (const slot of manifest.slots.filter((candidate) => candidate.kind === "glb")) {
      buildGlb(
        tools,
        slot,
        sourcePath(manifest, slot),
        toFsPath(stageRoot, slot.output),
        workRoot,
      );
    }
    rmSync(workRoot, { recursive: true, force: true });

    const builtManifest = createBuiltManifest(manifest, stageRoot);
    writeFileSync(
      join(stageRoot, "manifest.json"),
      `${JSON.stringify(builtManifest, null, 2)}\n`,
      "utf8",
    );
    validateOutput(stageRoot, manifest, tools);
    safeReplaceDirectory(stageRoot, finalRoot);
    console.log(`Agency media build complete: ${relative(ROOT, finalRoot)}`);
  } catch (error) {
    if (existsSync(stageRoot)) rmSync(stageRoot, { recursive: true, force: true });
    throw error;
  }
}

function parseKtx2(file) {
  const data = readFileSync(file);
  if (data.length < 80 || !data.subarray(0, 12).equals(KTX2_IDENTIFIER)) {
    fail(`${file} is not a valid KTX2 file.`);
  }
  return {
    width: data.readUInt32LE(20),
    height: data.readUInt32LE(24),
    faceCount: data.readUInt32LE(36),
    levelCount: data.readUInt32LE(40),
    supercompressionScheme: data.readUInt32LE(44),
  };
}

function parseGlb(file) {
  const data = readFileSync(file);
  if (data.length < 20 || data.toString("ascii", 0, 4) !== "glTF") {
    fail(`${file} is not a GLB file.`);
  }
  if (data.readUInt32LE(4) !== 2 || data.readUInt32LE(8) !== data.length) {
    fail(`${file} has an invalid GLB header.`);
  }
  const jsonLength = data.readUInt32LE(12);
  if (data.readUInt32LE(16) !== 0x4e4f534a) fail(`${file} is missing its JSON chunk.`);
  const jsonEnd = 20 + jsonLength;
  const json = JSON.parse(data.subarray(20, jsonEnd).toString("utf8").trim());
  if (jsonEnd + 8 > data.length || data.readUInt32LE(jsonEnd + 4) !== 0x004e4942) {
    fail(`${file} is missing its BIN chunk.`);
  }
  return json;
}

function validateGlb(file) {
  const gltf = parseGlb(file);
  if (!Array.isArray(gltf.cameras) || gltf.cameras.length < 1) {
    fail(`${file} must contain a camera.`);
  }
  if (!gltf.nodes?.some((node) => Number.isInteger(node.camera))) {
    fail(`${file} must contain a camera node.`);
  }
  if (!Array.isArray(gltf.materials) || gltf.materials.length < 1) {
    fail(`${file} must contain a material.`);
  }
  for (const [index, material] of gltf.materials.entries()) {
    if (!material.emissiveTexture || material.emissiveFactor?.some((value) => value <= 0)) {
      fail(`${file} material ${index} must have a non-black emissive texture.`);
    }
  }
  for (const [meshIndex, mesh] of (gltf.meshes ?? []).entries()) {
    for (const [primitiveIndex, primitive] of (mesh.primitives ?? []).entries()) {
      if (!Number.isInteger(primitive.material)) {
        fail(`${file} mesh ${meshIndex} primitive ${primitiveIndex} has no material.`);
      }
      if (!gltf.materials[primitive.material]?.emissiveTexture) {
        fail(`${file} mesh ${meshIndex} primitive ${primitiveIndex} is not emissive-textured.`);
      }
    }
  }
  if (!gltf.images?.every((image) => image.mimeType === "image/jpeg" && Number.isInteger(image.bufferView))) {
    fail(`${file} must embed its JPEG texture.`);
  }
}

function validateVideo(tools, file, slot, fps) {
  const details = probe(tools, file, true);
  const videoStreams = details.streams?.filter((stream) => stream.codec_type === "video") ?? [];
  const audioStreams = details.streams?.filter((stream) => stream.codec_type === "audio") ?? [];
  if (videoStreams.length !== 1 || audioStreams.length !== 0) {
    fail(`${file} must contain one video stream and no audio streams.`);
  }
  const stream = videoStreams[0];
  const frames = Number(stream.nb_read_frames ?? stream.nb_frames);
  const rate = stream.avg_frame_rate || stream.r_frame_rate;
  if (
    stream.codec_name !== "h264" ||
    stream.pix_fmt !== "yuv420p" ||
    stream.width !== slot.video.width ||
    stream.height !== slot.video.height ||
    rate !== `${fps}/1` ||
    frames !== slot.video.frames
  ) {
    fail(
      `${file} violates its video contract: ` +
        `${stream.codec_name}/${stream.pix_fmt}, ${stream.width}x${stream.height}, ` +
        `${rate}, ${frames} frames.`,
    );
  }
}

function validateJpeg(tools, file, width, height) {
  const details = probe(tools, file);
  const stream = details.streams?.find((entry) => entry.codec_type === "video");
  if (
    !stream ||
    !["mjpeg", "jpeg"].includes(stream.codec_name) ||
    stream.width !== width ||
    stream.height !== height
  ) {
    fail(`${file} is not the expected ${width}x${height} JPEG.`);
  }
}

function validateOutput(outputRoot, manifest = readManifest(), tools = discoverTools()) {
  if (!existsSync(outputRoot)) fail(`Agency media output does not exist: ${outputRoot}`);
  const files = collectFiles(outputRoot);
  const extensionCounts = countBy(
    files.filter((file) => !file.endsWith(`${sep}manifest.json`)),
    (file) => extname(file).toLowerCase(),
  );
  const expectedCounts = {
    ".glb": TOPOLOGY.glbs,
    ".jpg": TOPOLOGY.jpegFiles,
    ".ktx2": TOPOLOGY.ktx2,
    ".mp4": TOPOLOGY.videos,
  };
  for (const [extension, expected] of Object.entries(expectedCounts)) {
    if ((extensionCounts[extension] ?? 0) !== expected) {
      fail(
        `${outputRoot} must contain ${expected} ${extension} file(s); ` +
          `found ${extensionCounts[extension] ?? 0}.`,
      );
    }
  }
  for (const extension of Object.keys(extensionCounts)) {
    if (!(extension in expectedCounts)) fail(`Unexpected output extension: ${extension}`);
  }

  for (const slot of manifest.slots) {
    const output = toFsPath(outputRoot, slot.output);
    if (!existsSync(output)) fail(`Missing output: ${slot.output}`);
    if (slot.kind === "video" || slot.kind === "showreel") {
      validateVideo(tools, output, slot, manifest.video.fps);
    } else if (slot.kind === "glb") {
      validateGlb(output);
    }

    if (slot.poster) {
      const poster = toFsPath(outputRoot, slot.poster);
      validateJpeg(tools, poster, slot.posterSize.width, slot.posterSize.height);
      for (const name of RESPONSIVE_ORDER) {
        const size = responsiveSize(slot, manifest.responsiveWidths[name]);
        validateJpeg(
          tools,
          toFsPath(outputRoot, responsivePath(slot.poster, name)),
          size.width,
          size.height,
        );
      }
      const ktx = toFsPath(outputRoot, ktxPath(slot.poster));
      const header = parseKtx2(ktx);
      if (
        header.width !== slot.posterSize.width ||
        header.height !== slot.posterSize.height ||
        header.faceCount !== 1 ||
        header.levelCount < 2 ||
        header.supercompressionScheme !== 1
      ) {
        fail(`${ktx} violates its BasisLZ KTX2 contract.`);
      }
      run(tools.ktx, ["validate", "--warnings-as-errors", ktx], { capture: true });
    }
  }

  const builtManifestPath = join(outputRoot, "manifest.json");
  if (!existsSync(builtManifestPath)) fail(`${builtManifestPath} is missing.`);
  const builtManifest = JSON.parse(readFileSync(builtManifestPath, "utf8"));
  if (
    builtManifest.topology?.videos !== TOPOLOGY.videos ||
    builtManifest.topology?.staticImageSurfaces !== TOPOLOGY.staticImages ||
    builtManifest.topology?.glbs !== TOPOLOGY.glbs ||
    builtManifest.topology?.ktx2 !== TOPOLOGY.ktx2
  ) {
    fail("Generated manifest topology is invalid.");
  }
  const payloadFiles = files.filter((file) => file !== builtManifestPath);
  if (!Array.isArray(builtManifest.files) || builtManifest.files.length !== payloadFiles.length) {
    fail(
      `Generated manifest must inventory all ${payloadFiles.length} media files; ` +
        `found ${builtManifest.files?.length ?? 0}.`,
    );
  }
  const inventory = new Map(builtManifest.files.map((entry) => [entry.path, entry]));
  if (inventory.size !== builtManifest.files.length) fail("Generated manifest has duplicate file paths.");
  for (const file of payloadFiles) {
    const manifestPath = relative(outputRoot, file).split(sep).join("/");
    const entry = inventory.get(manifestPath);
    if (
      !entry ||
      entry.bytes !== statSync(file).size ||
      entry.sha256 !== fileSha256(file)
    ) {
      fail(`Generated manifest hash or byte size mismatch: ${manifestPath}`);
    }
  }
  console.log(`Validated agency media topology at ${relative(ROOT, outputRoot)}.`);
}

function collectFiles(root) {
  if (!existsSync(root)) return [];
  const result = [];
  const stack = [root];
  while (stack.length) {
    const directory = stack.pop();
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const file = join(directory, entry.name);
      if (entry.isSymbolicLink()) fail(`Refusing symbolic link in managed media tree: ${file}`);
      if (entry.isDirectory()) stack.push(file);
      else if (entry.isFile()) result.push(file);
    }
  }
  return result.sort();
}

function removeEmptyDirectories(root, protectedDirectory) {
  const directories = [];
  const stack = [root];
  while (stack.length) {
    const directory = stack.pop();
    directories.push(directory);
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      if (entry.isDirectory() && !entry.isSymbolicLink()) stack.push(join(directory, entry.name));
    }
  }
  directories
    .sort((a, b) => b.length - a.length)
    .filter((directory) => directory !== root && directory !== protectedDirectory)
    .forEach((directory) => {
      if (readdirSync(directory).length === 0) {
        rmSync(directory, { recursive: true, force: false });
      }
    });
}

function deployableTextFiles() {
  const candidates = [
    join(ROOT, "public"),
    join(ROOT, "src"),
    join(ROOT, "next.config.ts"),
  ];
  const textExtensions = new Set([
    ".css",
    ".html",
    ".js",
    ".json",
    ".mjs",
    ".ts",
    ".tsx",
    ".txt",
    ".webmanifest",
  ]);
  const files = [];
  for (const candidate of candidates) {
    if (!existsSync(candidate)) continue;
    if (statSync(candidate).isFile()) {
      files.push(candidate);
      continue;
    }
    for (const file of collectFiles(candidate)) {
      const rel = relative(ROOT, file).split(sep).join("/");
      if (rel.startsWith("public/media/")) continue;
      if (textExtensions.has(extname(file).toLowerCase())) files.push(file);
    }
  }
  return files;
}

function oldPortfolioFiles() {
  const mediaRoot = join(ROOT, "public", "media");
  return collectFiles(mediaRoot).filter((file) => {
    const rel = relative(mediaRoot, file);
    if (rel === "agency" || rel.startsWith(`agency${sep}`)) return false;
    return true;
  });
}

function cleanup({ apply = false } = {}) {
  const manifest = readManifest();
  const tools = discoverTools();
  const finalRoot = resolve(ROOT, manifest.outputRoot);
  validateOutput(finalRoot, manifest, tools);

  const candidates = oldPortfolioFiles();
  const unknown = candidates.filter(
    (file) => !ALLOWED_OLD_MEDIA_EXTENSIONS.has(extname(file).toLowerCase()),
  );
  if (unknown.length) {
    fail(`Refusing cleanup because unknown files exist in public/media:\n  ${unknown.join("\n  ")}`);
  }

  const basenames = new Map(candidates.map((file) => [file.slice(file.lastIndexOf(sep) + 1), file]));
  const references = [];
  for (const textFile of deployableTextFiles()) {
    const text = readFileSync(textFile, "utf8");
    for (const [basename, mediaFile] of basenames) {
      if (text.includes(basename)) {
        references.push(
          `${relative(ROOT, textFile)} still references ${relative(ROOT, mediaFile)}`,
        );
        if (references.length >= 100) break;
      }
    }
    if (references.length >= 100) break;
  }
  if (references.length) {
    fail(
      `Old portfolio cleanup is blocked by deployable references (${references.length}${references.length === 100 ? "+" : ""}):\n  ` +
        references.join("\n  "),
    );
  }

  const bytes = candidates.reduce((total, file) => total + statSync(file).size, 0);
  if (!apply) {
    console.log(
      `Cleanup dry run: ${candidates.length} unreferenced old portfolio files ` +
        `(${(bytes / 1024 / 1024).toFixed(1)} MiB) are eligible.`,
    );
    console.log(
      "Run `node scripts/media-pipeline.mjs cleanup --apply` to archive them outside the deployable public tree.",
    );
    return;
  }

  const mediaRoot = join(ROOT, "public", "media");
  const archiveRoot = join(ROOT, ".tmp", "legacy-portfolio");
  if (candidates.length && existsSync(archiveRoot)) {
    fail(
      `Refusing cleanup because the recoverable archive already exists: ${archiveRoot}`,
    );
  }
  for (const file of candidates) {
    assertInside(mediaRoot, file);
    if (lstatSync(file).isSymbolicLink()) fail(`Refusing to move symbolic link: ${file}`);
    const target = resolve(archiveRoot, relative(mediaRoot, file));
    assertInside(archiveRoot, target);
    if (existsSync(target)) fail(`Refusing to overwrite archived media: ${target}`);
    mkdirSync(dirname(target), { recursive: true });
    renameSync(file, target);
  }
  removeEmptyDirectories(mediaRoot, finalRoot);
  console.log(
    `Archived ${candidates.length} unreferenced old portfolio files ` +
      `(${(bytes / 1024 / 1024).toFixed(1)} MiB) outside public at ${relative(ROOT, archiveRoot)}.`,
  );
}

function doctor() {
  const manifest = readManifest();
  const tools = discoverTools({ requireAll: false });
  console.log("Qualyds media pipeline");
  console.log(`  manifest: ${relative(ROOT, MANIFEST_PATH)}`);
  console.log(`  slots: ${manifest.slots.length} (${TOPOLOGY.videos} MP4 / ${TOPOLOGY.staticImages} JPEG surfaces / ${TOPOLOGY.glbs} GLB)`);
  console.log(`  source orientations: ${TOPOLOGY.landscape} landscape / ${TOPOLOGY.portrait} portrait / ${TOPOLOGY.square} square`);
  for (const [name, executable] of Object.entries(tools)) {
    const args = name === "ktx" ? ["--version"] : name === "toktx" ? ["--version"] : ["-version"];
    console.log(`  ${name}: ${executable ?? "MISSING"}${executable ? ` (${commandVersion(executable, args)})` : ""}`);
  }
  const missingTools = Object.entries(tools)
    .filter(([, executable]) => !executable)
    .map(([name]) => name);
  if (missingTools.length) fail(`Missing tools: ${missingTools.join(", ")}`);
  const toktxVersion = commandVersion(tools.toktx, ["--version"]);
  const ktxVersion = commandVersion(tools.ktx, ["--version"]);
  if (!toktxVersion?.includes("4.4.2") || !ktxVersion?.includes("4.4.2")) {
    fail(`KTX Software 4.4.2 is required; found "${toktxVersion}" and "${ktxVersion}".`);
  }
  checkSources(manifest, tools);
  console.log(`  GPT sources: ${TOPOLOGY.slots}/${TOPOLOGY.slots} valid`);
}

function printPlan() {
  const manifest = readManifest();
  console.log("idx  kind      source                           output");
  for (const slot of manifest.slots) {
    console.log(
      `${String(slot.index).padStart(2, "0")}   ${slot.kind.padEnd(9)} ${slot.source.padEnd(32)} ${slot.output}`,
    );
  }
  console.log(`\nContract: ${TOPOLOGY.slots} sources -> ${TOPOLOGY.videos} MP4 + ${TOPOLOGY.staticImages} JPEG surfaces + ${TOPOLOGY.glbs} GLB + ${TOPOLOGY.ktx2} BasisLZ KTX2.`);
}

function selftest() {
  const manifest = readManifest();
  const tools = discoverTools();
  const temporaryRoot = mkdtempSync(join(tmpdir(), "qualyds-media-selftest-"));
  try {
    const landscape = join(temporaryRoot, "landscape.png");
    const square = join(temporaryRoot, "square.png");
    run(tools.ffmpeg, [
      "-y",
      "-hide_banner",
      "-loglevel",
      "error",
      "-f",
      "lavfi",
      "-i",
      "color=c=0x6c5ce7:s=512x288",
      "-frames:v",
      "1",
      landscape,
    ]);
    run(tools.ffmpeg, [
      "-y",
      "-hide_banner",
      "-loglevel",
      "error",
      "-f",
      "lavfi",
      "-i",
      "color=c=0x00b894:s=256x256",
      "-frames:v",
      "1",
      square,
    ]);

    const miniatureVideos = [];
    for (const [styleIndex, style] of manifest.motionStyles.entries()) {
      const miniatureSlot = {
        index: styleIndex + 1,
        id: `selftest-${style}`,
        kind: "video",
        video: { width: 320, height: 180, frames: 12 },
      };
      const video = join(temporaryRoot, `${style}.mp4`);
      renderMotionVideo(tools, manifest, miniatureSlot, landscape, video);
      validateVideo(tools, video, miniatureSlot, manifest.video.fps);
      miniatureVideos.push({ slot: miniatureSlot, video });
    }
    const matchedPoster = join(temporaryRoot, "matched-poster.jpg");
    renderJpeg(tools, miniatureVideos[0].video, matchedPoster, 320, 180);
    validateJpeg(tools, matchedPoster, 320, 180);

    const miniatureProjectOutput = "selftest/scene-01.mp4";
    const miniatureProjectFile = toFsPath(temporaryRoot, miniatureProjectOutput);
    ensureParent(miniatureProjectFile);
    writeFileSync(miniatureProjectFile, readFileSync(miniatureVideos[0].video));
    const miniatureShowreel = {
      index: 0,
      id: "selftest-showreel",
      kind: "showreel",
      output: "selftest/showreel.mp4",
      video: { width: 320, height: 180, frames: 31 },
    };
    const miniatureManifest = {
      ...manifest,
      showreelSources: Array(6).fill(miniatureProjectOutput),
      slots: [
        { ...miniatureVideos[0].slot, output: miniatureProjectOutput },
        miniatureShowreel,
      ],
    };
    renderShowreel(
      tools,
      miniatureManifest,
      temporaryRoot,
      miniatureShowreel,
      landscape,
    );
    validateVideo(
      tools,
      toFsPath(temporaryRoot, miniatureShowreel.output),
      miniatureShowreel,
      manifest.video.fps,
    );

    const poster = join(temporaryRoot, "poster.jpg");
    const ktx = join(temporaryRoot, "poster.ktx2");
    renderJpeg(tools, landscape, poster, 257, 145);
    renderKtx2(tools, poster, ktx);
    const header = parseKtx2(ktx);
    if (
      header.width !== 257 ||
      header.height !== 145 ||
      header.supercompressionScheme !== 1 ||
      header.levelCount < 2
    ) {
      fail("Self-test KTX2 did not preserve its BasisLZ contract.");
    }
    run(tools.ktx, ["validate", "--warnings-as-errors", ktx], { capture: true });

    const glbTexture = join(temporaryRoot, "glb-texture.jpg");
    const glb = join(temporaryRoot, "card.glb");
    renderJpeg(tools, square, glbTexture, 256, 256);
    buildTexturedCardGlb(glbTexture, glb, "SELFTEST");
    validateGlb(glb);
    console.log(
      "Media pipeline self-test passed (five motion styles, poster-matched showreel, BasisLZ KTX2, emissive GLB).",
    );
  } finally {
    rmSync(temporaryRoot, { recursive: true, force: true });
  }
}

function usage() {
  console.log(`Usage: node scripts/media-pipeline.mjs <command>

Commands:
  plan                 Validate and print the immutable 22-slot mapping.
  doctor               Check FFmpeg, KTX Software 4.4.2, and all GPT inputs.
  selftest             Exercise H.264, KTX2, and GLB builders in a temp folder.
  build                Build atomically into public/media/agency.
  validate             Validate the completed public/media/agency tree.
  cleanup [--apply]    Reference-check and archive old public/media files; dry-run by default.
`);
}

function main() {
  const [command, ...args] = process.argv.slice(2);
  if (!command || command === "--help" || command === "-h" || command === "help") {
    usage();
    return;
  }
  if (command === "plan") return printPlan();
  if (command === "doctor") return doctor();
  if (command === "selftest") return selftest();
  if (command === "build") return build();
  if (command === "validate") {
    const manifest = readManifest();
    const tools = discoverTools();
    checkSources(manifest, tools);
    return validateOutput(resolve(ROOT, manifest.outputRoot), manifest, tools);
  }
  if (command === "cleanup") {
    const unknown = args.filter((value) => value !== "--apply");
    if (unknown.length) fail(`Unknown cleanup option(s): ${unknown.join(", ")}`);
    return cleanup({ apply: args.includes("--apply") });
  }
  fail(`Unknown command: ${command}`);
}

try {
  main();
} catch (error) {
  console.error(`media-pipeline: ${error.message}`);
  process.exitCode = 1;
}
