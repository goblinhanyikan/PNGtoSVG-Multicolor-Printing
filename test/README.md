[Repository Root](../README.md) | [Architecture](../docs/ARCHITECTURE.md)

# Geometry & Export Regression Tests

Automated regression suite for the vectorization, solid mesh, binary STL, 3MF, and ZIP export pipeline.

## Quick Start

Requires Node.js 22+.

```bash
npm test
```

Equivalent shortcuts:

```bash
make test
make ci
node --test 'test/*.test.mjs'
```

## Suite Breakdown

| File | Target | Purpose |
| :--- | :--- | :--- |
| `test/geometry-exports.test.mjs` | `src/` ES modules | Direct algorithmic and export tests across 17 synthetic fixtures. |
| `test/artifact.test.mjs` | Generated `index.html` | Verifies build freshness, zero external URLs or `fetch()`, license notices, and byte parity with `src/`. |
| `test/fixtures.mjs` | Shared | 17 deterministic programmatic RGBA fixtures with expected colors, areas, holes, and components. |
| `test/validators.mjs` | Shared | Indexed manifold validator, binary STL parser and occupancy check, independent CRC-32 ZIP parser, 3MF core and slicer metadata checks, and Python verifier. |
| `test/harness.mjs` | Shared | Isolated Node `vm` loader for `index.html` plus minimal Canvas2D shim. |

## Runtime Compatibility & Optional Validation

| Runtime | Status | Notes |
| :--- | :--- | :--- |
| Node.js 22.24 | Verified | CI target in `.github/workflows/test.yml`. |
| Node.js 24.24 | Verified | Full suite passes. |
| Node.js 26.15 | Verified | Full suite passes. |
| Python 3 stdlib | Optional | Independently validates ZIP CRCs via `zipfile.ZipFile.testzip()` and XML well-formedness via `xml.etree.ElementTree.fromstring()`. Explicitly marked skipped when `python3` is absent from `PATH`. |

## Coverage Scope

- **SVG & vectorization:** `viewBox` and dimension consistency, deterministic palette extraction, hole preservation with `fill-rule="evenodd"`, `alphaCutoff` filtering, and exclusion of fully transparent pixels.
- **Solid mesh topology:** finite coordinates, valid distinct indices, non-degenerate triangles, closed oriented 2-manifold edge pairing per indexed component, positive enclosed volume per component, exact extrusion thickness, and corner-touching solids.
- **Binary STL:** header and byte-length structure, unit outward normals, balanced directed-edge incidence, hole emptiness, thin 1 px features, aspect ratio, and anti-mirroring checks on `asymmetricL`.
- **3MF & ZIP packaging:** independent CRC-32 verification, STORE ZIP container structure, 3MF core object, material, and component referential integrity, embedded mesh geometry, and Bambu/Orca metadata structure.
- **De-pixelate:** multi-level curve fitting, enlarged pixel-art block detection via `readPixelBlocks`, and crash-free handling of 1 px lines.

## Out of Scope

- Browser Canvas2D and DOM rendering, drag-and-drop UI, `file://` loading, and EN/TR interface interactions.
- Official 3MF XSD schema validation.
- Live import testing inside desktop slicers such as Bambu Studio, OrcaSlicer, or PrusaSlicer.

## Harness Assumptions

`test/harness.mjs` extracts inline `<script>` blocks from `index.html` and executes them in a Node `vm` context for artifact tests.

- The main script must define `vectorize` and `layersTo3MF` inside a trailing IIFE (`})();`).
- Fixtures run at native resolution. When downscaling occurs, the Canvas2D shim uses nearest-neighbor sampling rather than browser bilinear or bicubic filtering.

## Adding a Fixture

Add an entry to `FIXTURES` in `test/fixtures.mjs` using `fromGrid(rows, LEGEND)` and document `expected.colors`, `expected.totalAreaPx`, and optional `holes`, `areaByColor`, or `componentsPerColor`. All non-empty fixtures run automatically in the SVG and solid-mesh test loops.
