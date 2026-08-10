#!/usr/bin/env node

import {
  copyFileSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const mediaManifest = JSON.parse(readFileSync(join(ROOT, "config", "agency-media.json"), "utf8"));
const contentPath = join(ROOT, "content", "agency.fr.json");
const agencyContent = JSON.parse(readFileSync(contentPath, "utf8"));
const outputRoot = resolve(ROOT, mediaManifest.inputRoot);
const ffmpeg = process.env.FFMPEG_PATH || "ffmpeg";
const temporaryRoot = mkdtempSync(join(tmpdir(), "qualyds-placeholders-"));

if (!Array.isArray(mediaManifest.slots) || mediaManifest.slots.length !== 22) {
  throw new Error("The placeholder generator requires the 22-slot media manifest.");
}
if (!Array.isArray(agencyContent.projects) || agencyContent.projects.length !== 10) {
  throw new Error("The placeholder generator requires exactly 10 project shells.");
}

const profiles = {
  landscape: { width: 2048, height: 1152, grid: 128, margin: 64, fontSize: 34 },
  portrait: { width: 1024, height: 1536, grid: 96, margin: 48, fontSize: 30 },
  square: { width: 2048, height: 2048, grid: 128, margin: 64, fontSize: 34 },
};

function orientation(slot) {
  if (slot.kind === "glb") return "square";
  const { width, height } = slot.posterSize;
  if (width / height > 1.05) return "landscape";
  if (width / height < 0.95) return "portrait";
  return "square";
}

function renderMaster(name, profile) {
  const target = join(temporaryRoot, `${name}.png`);
  const innerWidth = profile.width - profile.margin * 2;
  const innerHeight = profile.height - profile.margin * 2;
  const fontPath = process.platform === "win32"
    ? "C\\:/Windows/Fonts/arial.ttf"
    : "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf";
  const filter = [
    `drawgrid=w=${profile.grid}:h=${profile.grid}:t=1:c=0x333333@0.65`,
    `drawbox=x=${profile.margin}:y=${profile.margin}:w=${innerWidth}:h=${innerHeight}:color=0x666666@0.55:t=2`,
    `drawbox=x=${profile.margin}:y=${profile.margin * 3}:w=${Math.round(innerWidth * 0.36)}:h=2:color=0x777777@0.45:t=fill`,
    `drawbox=x=${profile.margin}:y=${profile.margin * 3.5}:w=${Math.round(innerWidth * 0.22)}:h=2:color=0x555555@0.45:t=fill`,
    `drawbox=x=${Math.round(profile.width * 0.62)}:y=${Math.round(profile.height * 0.22)}:w=${Math.round(profile.width * 0.24)}:h=${Math.round(profile.height * 0.42)}:color=0x2a2a2a@0.55:t=fill`,
    `drawbox=x=${Math.round(profile.width * 0.62)}:y=${Math.round(profile.height * 0.22)}:w=${Math.round(profile.width * 0.24)}:h=${Math.round(profile.height * 0.42)}:color=0x666666@0.45:t=2`,
    `drawtext=fontfile='${fontPath}':text='PROJET A VENIR':fontcolor=0xe8e8e8:fontsize=${profile.fontSize}:x=${profile.margin + 32}:y=${profile.margin + 32}`,
  ].join(",");
  const result = spawnSync(
    ffmpeg,
    [
      "-hide_banner", "-loglevel", "error", "-nostdin", "-y",
      "-f", "lavfi", "-i", `color=c=0x111111:s=${profile.width}x${profile.height}:d=1`,
      "-vf", filter, "-frames:v", "1", target,
    ],
    { cwd: ROOT, encoding: "utf8", windowsHide: true },
  );
  if (result.status !== 0) {
    throw new Error(`FFmpeg failed for ${name}: ${result.stderr || result.stdout}`);
  }
  return target;
}

try {
  Object.assign(agencyContent.global, {
    viewConcept: "Voir le projet",
    allConcepts: "Voir les projets",
    nextConcept: "Projet suivant",
    projectsTitle: "Projets",
    projectsIntro: "Les projets seront ajoutés bientôt.",
    projectsPopinTitle: "Projets à venir",
    projectPlaceholderLabel: "Projet à venir",
  });
  agencyContent.home.showreelLegend = "Aperçu à venir";
  agencyContent.projects = agencyContent.projects.map((project, index) => ({
    ...project,
    title: `Projet ${String(index + 1).padStart(2, "0")}`,
    type: "Projet à venir",
    specs: "Projet à venir",
    summary: "Bientôt disponible.",
    overview: "Projet en préparation.",
    approach: "Détails à venir.",
    deliverables: "Design : À venir<br/>Développement : À venir",
  }));
  writeFileSync(contentPath, `${JSON.stringify(agencyContent, null, 2)}\n`, "utf8");

  mkdirSync(outputRoot, { recursive: true });
  const masters = Object.fromEntries(
    Object.entries(profiles).map(([name, profile]) => [name, renderMaster(name, profile)]),
  );
  for (const slot of mediaManifest.slots) {
    const target = resolve(outputRoot, slot.source);
    if (!target.startsWith(`${outputRoot}\\`) && !target.startsWith(`${outputRoot}/`)) {
      throw new Error(`Unsafe placeholder target: ${slot.source}`);
    }
    mkdirSync(dirname(target), { recursive: true });
    copyFileSync(masters[orientation(slot)], target);
  }
  console.log(
    `Updated 10 placeholder entries and generated ${mediaManifest.slots.length} dark sources in ${mediaManifest.inputRoot}.`,
  );
} finally {
  rmSync(temporaryRoot, { recursive: true, force: true });
}
