# Qualyds — developer handoff

## Access

Repository: https://github.com/DrHatim-dev/qualyds-preview

Live preview: https://drhatim-dev.github.io/qualyds-preview/

Accept the GitHub collaborator invitation before pushing. Use your own GitHub
account and SSH key or GitHub CLI login. Never request or share the owner's
password, personal access token, or OpenAI API key.

## Local setup

```powershell
gh auth login
git clone https://github.com/DrHatim-dev/qualyds-preview.git
cd qualyds-preview
npm install
npm run dev
```

The local preview runs at `http://localhost:3000`.

## Where to edit

- Agency copy and the 10 project slots: `content/agency.fr.json`
- Next.js wrapper and local route handling: `src/app`
- WebGL runtime bundles and styles: `public/assets`
- Project, showreel, audio, and WebGL media: `public/media`, `public/sounds`,
  and `public/webgl`
- Content compilation: `scripts/apply-agency-content.mjs`
- GitHub Pages export: `scripts/build-github-pages.mjs`

Run `npm run agency:content` after changing the content manifest. Do not run the
disabled legacy downloader. It is intentionally blocked so old portfolio media
cannot be restored.

## Normal change and deployment flow

```powershell
git switch main
git pull
git switch -c lina/short-change-name

# Make changes, then verify them.
npm run lint
npm run build
npm run agency:qa

git add <changed-files>
git commit -m "Describe the change"
git push -u origin lina/short-change-name
gh pr create --base main --fill
```

Merging the pull request into `main` automatically rebuilds and deploys the
GitHub Pages preview. Direct pushes to `main` also deploy, but a pull request is
recommended so a broken WebGL build can be caught before it reaches the live
preview.

## Full validation commands

```powershell
npm run agency:content:check
npm run agency:validate
npm run agency:animations
npm run agency:scrub
npm run lint
npm run build
npm run agency:qa
npm run pages:build
```

`OPENAI_API_KEY` is only required for optional image generation. Keep it in the
local environment; never commit it or paste it into GitHub.
