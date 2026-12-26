[Repository Root](../README.md) | [Test Suite](../test/README.md)

# Architecture & Development Guide

This repository separates modular development source under `src/` from its standalone distribution artifact at `index.html`. End users open or download `index.html` directly over `file://` or GitHub Pages with zero installation, zero backend, and zero runtime dependencies.

## Build & Module Pipeline

```mermaid
flowchart LR
    UI["src/ui/app.js"] -->|"translates via"| I18N["src/i18n/*"]
    UI -->|"invokes"| Core["src/core/vectorize.js"]
    Core -->|"quantizes & traces"| Geo["src/geometry/*"]
    Geo -->|"triangulates via"| Earcut["src/vendor/earcut.cjs"]
    UI -->|"exports via"| Exp["src/exporters/*"]
    Exp -->|"reads meshes from"| Geo
    Build["scripts/build.mjs"] -->|"bundles src/main.js + main.css"| Dist["index.html"]
```

## Module Responsibilities

| Path | Role |
| :--- | :--- |
| `src/template.html` | HTML shell with `/* INLINE_CSS */` and `/* INLINE_APP */` markers. |
| `src/styles/main.css` | Application styles and embedded Anton WOFF2 font under SIL OFL 1.1. |
| `src/vendor/earcut.cjs` | Vendored `earcut` v3.2.3 UMD bundle under ISC License. |
| `src/core/palette.js` | Exact/binned color histogram and seeded k-means++ quantization. |
| `src/core/vectorize.js` | Raster-to-SVG and per-color layer orchestration. |
| `src/geometry/polygon.js` | Signed area, point equality, seam-safe corner cutting, and curve tessellation. |
| `src/geometry/tracer.js` | 4-connected region labeling and pixel-grid boundary loop tracing. |
| `src/geometry/clean-labels.js` | Enlarged pixel-art block detection, edge-blur absorption, speck removal, and diagonal joining. |
| `src/geometry/fit-curves.js` | De-pixelate stroke splitting, corner detection, smoothing, cubic fitting, and clash resolution. |
| `src/geometry/mesh.js` | Watertight indexed solid mesh generation and `earcut` cap triangulation. |
| `src/exporters/svg.js` | Hex/RGB conversion and SVG path serialization. |
| `src/exporters/zip.js` | Streaming uncompressed STORE ZIP writer and CRC-32. |
| `src/exporters/stl.js` | Binary STL serializer with outward normals. |
| `src/exporters/threemf.js` | 3MF core XML package and Bambu/Orca metadata builder. |
| `src/i18n/en.js`, `src/i18n/tr.js` | English and Turkish UI string tables. |
| `src/i18n/index.js` | Language state, DOM text binding, and `localStorage` persistence. |
| `src/ui/app.js` | DOM controls, drag-and-drop file loading, preview rendering, and export triggers. |
| `src/main.js` | Browser entry point invoking `initApp()`. |
| `scripts/build.mjs` | Deterministic `esbuild` IIFE bundler and HTML assembler with `--check` mode. |
| `index.html` | Generated standalone distribution file committed for direct offline and GitHub Pages use. |

## Dependency Direction

- `src/geometry/` and `src/core/palette.js` contain pure ES modules with no UI dependencies.
- `src/exporters/` depend only on `src/geometry/` and `src/exporters/zip.js`, never on DOM elements.
- `src/i18n/` contains only translation tables and DOM text binding.
- `src/ui/app.js` orchestrates `src/i18n/`, `src/core/vectorize.js`, and `src/exporters/`.

## Quick Start

Requires Node.js 22+.

```bash
make install
make build
make ci
```

| Make Target | Equivalent Command | Purpose |
| :--- | :--- | :--- |
| `make install` | `npm ci` | Install pinned `esbuild` devDependency. |
| `make build` | `npm run build` | Regenerate standalone `index.html` from `src/`. |
| `make build-check` | `npm run build:check` | Fail if committed `index.html` differs from `src/`. |
| `make test` | `npm test` | Run source-level and artifact-level tests. |
| `make ci` | `npm run build:check && npm test` | Run full CI verification locally. |
| `make serve` | `python3 -m http.server 8765 --bind 127.0.0.1` | Serve `index.html` over local HTTP. |
| `make open` | `open index.html` / `xdg-open index.html` | Open `index.html` directly via `file://`. |

## Common Tasks

- **Add an exporter:** Create `src/exporters/<format>.js` importing `buildSolidMesh` from `../geometry/mesh.js`, wire a control in `src/ui/app.js`, add tests in `test/`, and run `make build && make ci`.
- **Modify UI or styles:** Edit `src/template.html`, `src/styles/main.css`, or `src/ui/app.js`, then run `make build`.
- **Update translations:** Update `src/i18n/en.js` and `src/i18n/tr.js` together, then run `make build`.
- **Verify offline behavior:** Run `make test-artifact` to confirm zero external scripts, stylesheets, or `fetch()` calls, then test `index.html` via `make open` with network disabled.

## Technical Design Decisions

**Why use `esbuild` as a devDependency instead of a custom bundler?**
Stripping `import` and `export` statements with regular expressions risks top-level identifier collisions across modules. A single pinned `esbuild` binary produces deterministic, scope-hoisted IIFE output with zero runtime dependencies.

**Why keep the generated `index.html` committed at repository root?**
End users download `index.html` directly for offline `file://` execution, and GitHub Pages serves the root branch without a build step. CI enforces freshness via `npm run build:check`.

**How are third-party licenses preserved?**
`src/styles/main.css` retains the Anton SIL OFL 1.1 header, and `src/vendor/earcut.cjs` uses a `/*! ... */` legal comment so `esbuild` keeps the Mapbox ISC notice inline in `index.html`.
