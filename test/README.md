# Geometry & Export Regression Tests

Automated regression suite for the vectorization, solid mesh, binary STL, 3MF, and ZIP export pipeline in `index.html`.

## Running the Tests

Requires **Node.js 22+** (no `npm install` or external packages needed):

```bash
node --test 'test/*.test.mjs'
```

### Optional Independent Python Validation

One test cross-checks generated 3MF packages with Python 3's standard library (`zipfile.ZipFile.testzip()` and `xml.etree.ElementTree.fromstring()`). If `python3` is not on `PATH`, that test is explicitly marked **skipped** rather than silently passing.

## What Is Covered

- **SVG & vectorization:** `viewBox`/dimension consistency, deterministic palette extraction, hole preservation (`fill-rule="evenodd"`), `alphaCutoff` filtering, and exclusion of fully transparent pixels.
- **Solid mesh topology:** finite coordinates, valid distinct indices, non-degenerate triangles, closed oriented 2-manifold edge pairing per indexed component, positive enclosed volume per component, exact extrusion thickness, and corner-touching solids.
- **Binary STL:** header/length structure, unit outward normals, balanced edge incidence, hole emptiness, thin 1 px features, aspect ratio, and explicit anti-mirroring checks on an asymmetric L-shape.
- **3MF & ZIP packaging:** independent CRC-32 verification, ZIP container structure, 3MF core object/material/component referential integrity, embedded mesh geometry, and Bambu/Orca slicer metadata structure.
- **De-pixelate:** multi-level curve fitting, enlarged pixel-art block detection (`readPixelBlocks`), and crash-free handling of 1 px lines (respecting the documented limitation at higher settings).

## What Is Not Covered

- Browser Canvas2D/DOM rendering, drag-and-drop UI, `file://` loading, and EN/TR interface interactions.
- Official 3MF XSD schema validation.
- Live import inside desktop slicers (Bambu Studio, OrcaSlicer, PrusaSlicer, etc.).

## Harness Assumptions

`test/harness.mjs` extracts inline `<script>` blocks from `index.html` and runs them inside a Node `vm` context without modifying `index.html`. It assumes:

- The main app script defines `vectorize` and `layersTo3MF` inside a trailing IIFE (`})();`).
- Synthetic fixtures are tested at native resolution (no downscaling); when downscaling occurs, the Canvas2D shim uses nearest-neighbor sampling rather than browser bilinear/bicubic filtering.

## Adding a Fixture

Add an entry to `FIXTURES` in `test/fixtures.mjs` using `fromGrid(rows, LEGEND)` and document its expected `colors`, `totalAreaPx`, and optional `holes`, `areaByColor`, or `componentsPerColor`. Non-empty fixtures are automatically picked up by the SVG and solid-mesh test loops.
