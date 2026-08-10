# Qualyds WebGL Agency

Site français de Qualyds pour la création et la refonte de sites web. Le projet
contient 10 emplacements de projets, un thème sombre, le runtime WebGL local et
les routes de présentation de l’agence.

- Aperçu public : https://drhatim-dev.github.io/qualyds-preview/
- Dépôt : https://github.com/DrHatim-dev/qualyds-preview
- Guide développeur : [`DEVELOPER_HANDOFF.md`](DEVELOPER_HANDOFF.md)

## Démarrage rapide

```powershell
npm install
npm run dev
```

Ouvrir ensuite `http://localhost:3000`.

## Fichiers principaux

- `content/agency.fr.json` : textes, projets et sections de l’agence.
- `public/vendor/index.html` : document localisé utilisé par le runtime.
- `public/assets` et `public/webgl` : animations, shaders et ressources WebGL.
- `public/media/agency` : médias des projets et du showreel.
- `src/app` : routes Next.js qui servent l’expérience locale.
- `scripts/apply-agency-content.mjs` : compilation du contenu.
- `scripts/build-github-pages.mjs` : export statique pour GitHub Pages.

## Vérification

```powershell
npm run lint
npm run agency:content:check
npm run agency:validate
npm run agency:animations
npm run agency:scrub
npm run build
npm run agency:qa
```

Le push sur `main` lance automatiquement le déploiement GitHub Pages. Les clés
API et fichiers `.env` restent locaux et ne doivent jamais être ajoutés au
dépôt.
