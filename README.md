# Sirov Artsakhits (`www.sirovartsakhits.com`)

Clean, standalone static website migrated from Weebly with zero external dependencies on Weebly or Square.

## Project Structure

- `site/` — **Ready-to-deploy static website** (57 HTML pages, `styles.css`, `site.js`, `_redirects`, and all 334 local image/theme assets under `site/uploads/`).
- `raw-export/` — Complete lossless Weebly backup:
  - `full_weebly_dump.json` — Full site metadata, hierarchy, theme settings, and raw element trees for all 57 pages.
  - `pages/` — Individual JSON files per page (`01-index.json` … `57-gishart1.json`).
  - `assets/uploads/` — All 334 original and cropped images/assets downloaded from Weebly.
- `build.mjs` — Clean static site generator script that compiles `raw-export/full_weebly_dump.json` into `site/`.
- `pages_index.json` — Mapping of all 57 page IDs, Armenian/English titles, old Weebly slugs, and new clean `.html` filenames.

## Local Preview & Rebuild

Preview `site/` locally:
```bash
python3 -m http.server 4173 --bind 127.0.0.1
# Open http://127.0.0.1:4173
```

Rebuild `site/` from `raw-export/` after tweaking `build.mjs`:
```bash
/Users/gagik/.gemini/antigravity/scratch/.tools/node/bin/node build.mjs
```

## Deploying (`site/` folder)

- **Cloudflare Pages / Netlify (Drag & Drop or Git)**:
  - Publish directory: `site` (no build command needed if deploying `site/` directly, or `node build.mjs` with publish dir `site`).
  - `site/_redirects` is already included for automatic 301 redirects from legacy Weebly slugs.
- **Form submissions (`submit-business.html`)**:
  - Includes `data-netlify="true"` for automatic Netlify Forms handling, and defaults `action` to `https://formsubmit.co/nazelib@hiddenroadinitiative.org` so submissions work on any static host (Cloudflare Pages, GitHub Pages, Vercel) after clicking the one-time confirmation email sent to `nazelib@hiddenroadinitiative.org`.
