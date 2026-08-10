# Qualyds agency media pipeline

The media pipeline is deterministic and terminal-only. It consumes the 39 approved
`gpt-image-2` final PNGs and atomically builds the media tree used by the localized
WebGL runtime.

## Input contract

Put the final images in `output/imagegen/agency/`:

- `showreel-keyframe.png`
- `<slug>-primary.png` and `<slug>-secondary.png` for each of the 18 concepts
- `solace-skin-square.png`
- `foundry-ai-square.png`

The exact filename-to-slot mapping is in `config/agency-media.json` and can be
printed without building:

```powershell
node scripts/media-pipeline.mjs plan
```

Validation requires exactly:

- 29 landscape PNGs at 2048 × 1152
- 8 portrait PNGs at 1024 × 1536
- 2 square PNGs at 2048 × 2048

Unexpected PNGs, unreadable images, wrong dimensions, and missing images fail
before any public output is changed.

## Tools

The pipeline uses no npm packages. It detects:

- `ffmpeg` and `ffprobe` from `PATH`, `FFMPEG_PATH`, or `FFPROBE_PATH`
- Khronos KTX Software 4.4.2 from `PATH`, `KTX_HOME`, the project-local
  `tools/ktx/bin`, or `C:\Program Files\KTX-Software\bin`

The installed Windows x64 KTX 4.4.2 installer was verified before installation:

- SHA-256:
  `1F323B0FEC19794F5E6C0425A61D4B1DA396872A10BE862D105F4F4B2D2957FE`
- Authenticode: `Valid`
- Signer: `The Khronos Group Inc`

Check tools and all source files:

```powershell
node scripts/media-pipeline.mjs doctor
```

Exercise the encoders and GLB writer without touching the repository output:

```powershell
node scripts/media-pipeline.mjs selftest
```

The self-test uses a temporary directory and checks all five motion styles,
poster-matched H.264 showreel output, odd-sized JPEGs, BasisLZ KTX2 mipmaps,
Khronos validation, and camera/emissive GLB invariants.

## Build and output

```powershell
node scripts/media-pipeline.mjs build
node scripts/media-pipeline.mjs validate
```

The package aliases are `npm run agency:media` and `npm run agency:validate`.

`build` creates a staging directory under `public/media`, validates it completely,
and only then swaps it into `public/media/agency`. A failed build leaves the
previous agency output intact.

The output contract is:

- 34 silent H.264 MP4s, yuv420p, 60 fps, exact slot dimensions and frame counts
- 3 static JPEG project surfaces
- 2 GLBs with an embedded JPEG, a perspective camera, and emissive-textured
  materials required by the preserved runtime
- 37 ETC1S/BasisLZ KTX2 textures with mipmaps
- Base JPEG posters plus `large`, `medium`, `small`, `xsmall`, and `thumbnail`
  variants for every non-GLB slot
- `public/media/agency/manifest.json` with public paths, dimensions, durations,
  per-loop motion styles, byte sizes, and SHA-256 hashes

Project paths use:

```text
/media/agency/<slug>/scene-01.mp4
/media/agency/<slug>/scene-01.jpg
/media/agency/<slug>/scene-01-small.jpg
/media/agency/<slug>/ktx2/scene-01.ktx2
```

The showreel uses:

```text
/media/agency/showreel/showreel.mp4
/media/agency/showreel/poster.jpg
/media/agency/showreel/ktx2/poster.ktx2
```

The showreel is a 569-frame montage assembled from the generated showreel
keyframe and six generated project loops. Its first 48 frames use the generated
keyframe. The base poster is extracted from the encoded first frame, and all
responsive posters and the KTX2 preload are derived from that base poster, so
the preload and video start on the same composition.

Project loops cycle deterministically through page-scroll, masked-reveal,
carousel-change, hover-state, and restrained-parallax treatments. Every
treatment returns to its opening state on the final frame and retains the
reference slot duration, resolution, silent H.264/yuv420p encoding, and
60-fps cadence. Each video slot's poster is likewise extracted from its encoded
first frame to prevent a preload-to-video jump.

## Removing the old portfolio media

Cleanup is deliberately separate from the build and is a dry run by default:

```powershell
node scripts/media-pipeline.mjs cleanup
node scripts/media-pipeline.mjs cleanup --apply
```

Cleanup will not run unless the complete agency output validates. It scans the
deployable HTML, JavaScript, JSON, CSS, source, and Next configuration for every
old media basename. Any surviving reference blocks removal from `public`. Only allowlisted
media extensions below `public/media` and outside `public/media/agency` are
eligible, and symbolic links or unknown files are rejected.

`--apply` moves the eligible old portfolio files to the recoverable,
non-deployable `.tmp/legacy-portfolio` archive. It refuses to overwrite an
existing archive and prints the exact file count and total size.
