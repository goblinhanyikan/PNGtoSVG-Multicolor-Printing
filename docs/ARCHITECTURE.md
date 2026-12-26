# Architecture & Development Guide

This project separates **modular development source (`src/`)** from its **standalone distribution artifact (`index.html`)**. End users still download or open `index.html` directly (offline, `file://`, or GitHub Pages) with zero installation or runtime dependencies.

## Directory Layout

```text
src/
  template.html           HTML shell with inline CSS and bundle placeholders
  styles/main.css         App styles + embedded Anton WOFF2 font (SIL OFL 1.1)
  vendor/earcut.cjs       Vendored earcut v3.2.3 UMD (ISC License, © Mapbox)
  core/
    palette.js            Color histogram, seeded k-means++ quantization
    vectorize.js          End-to-end raster-to-SVG/layer orchestration
  geometry/
    polygon.js            Signed area, corner cutting, curve tessellation
    tracer.js             4-connected region labeling and boundary loop tracing
    clean-labels.js       Pixel-art block detection, blur/speck/diagonal cleanup
    fit-curves.js         De-pixelate stroke splitting, smoothing, cubic fitting
    mesh.js               Indexed watertight solid mesh & earcut cap triangulation
  exporters/
    svg.js                Hex/RGB helpers and SVG path builder
    zip.js                Streaming STORE ZIP writer and CRC-32
    stl.js                Binary STL exporter
    threemf.js            3MF core + Bambu/Orca metadata package builder
  i18n/
    en.js, tr.js, index.js English/Turkish translations and DOM translator
  ui/app.js               DOM controls, file input, preview, export actions
  main.js                 Browser entry point
scripts/build.mjs         Deterministic esbuild IIFE bundler + HTML assembler
test/                     Regression tests (direct src/ + standalone index.html)
index.html                Generated standalone distribution file
```

## Dependency Direction

- `geometry/` and `core/palette.js` are pure ES modules with no UI or DOM dependencies (except `readPixelBlocks` and `vectorize` reading pixels via Canvas2D).
- `exporters/` depend only on `geometry/` (and `zip.js`), never on DOM elements.
- `i18n/` contains only translation tables and text binding.
- `ui/app.js` orchestrates `i18n/`, `core/vectorize.js`, and `exporters/`.

## Commands

Requires **Node.js 22+**:

```bash
npm ci              # Install esbuild (devDependency only)
npm run build       # Regenerate standalone index.html from src/
npm run build:check # Verify committed index.html matches src/
npm test            # Run source-level and artifact-level tests
```

## Common Tasks

- **Add an exporter:** Create `src/exporters/<format>.js` importing `buildSolidMesh` from `../geometry/mesh.js`, wire a button in `src/ui/app.js`, add tests in `test/`, and run `npm run build`.
- **Modify UI or styles:** Edit `src/template.html`, `src/styles/main.css`, or `src/ui/app.js`, then run `npm run build`.
- **Update translations:** Edit `src/i18n/en.js` and `src/i18n/tr.js` in tandem, then run `npm run build`.
- **Verify offline execution:** Open the generated `index.html` directly in a browser via `file://` with network disabled; `test/artifact.test.mjs` also verifies zero external scripts, stylesheets, or `fetch()` calls.
