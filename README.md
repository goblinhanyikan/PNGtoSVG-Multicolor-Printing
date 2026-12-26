[Türkçe](./README.tr.md)

<p align="center">
  <img src="docs/diagrams/logo-3d.svg" alt="3D extruded multicolor emblem of logo.png" width="128" />
</p>

# PNGtoSVG-Multicolor-Printing
Experimental tool that converts png files to svg, then creates seperate stl files for each colors, allowing the user to print PNG files with multicolor capabilities. The app is open source and under the MIT license.

For those that don't want to download the tool, you can also access it here:
https://goblinhanyikan.github.io/PNGtoSVG-Multicolor-Printing/

DISCLAIMER: This app is made with the assistance of AI. If you are avoiding AI for ethical reasons, I totally understand.

A tiny, dependency-free PNG → SVG converter that runs entirely in the browser.
No upload, no backend, no build step — open `index.html` and it works.

**Live tool:** enable GitHub Pages on this repo (see below) and it's hosted for free on GitHub's own servers.

## Quick Start

**Use immediately (no installation):** open the [live tool](https://goblinhanyikan.github.io/PNGtoSVG-Multicolor-Printing/) or download and open `index.html` directly in any browser (`file://`).

**Local development (Node.js 22+):**

```bash
make install   # Install pinned esbuild devDependency
make build     # Regenerate standalone index.html from src/
make ci        # Verify build freshness and run all 22 regression tests
make serve     # Preview at http://127.0.0.1:8765/index.html
```

## How it works

![PNG to SVG, STL, and 3MF conversion pipeline](docs/diagrams/pipeline.svg)

1. **Quantize** — the image is downscaled for performance, then its colors are
   reduced to a small palette using seeded, deterministic k-means++ clustering
   over a weighted pixel histogram so thin or small color regions are not skipped.
2. **Mask** — for each palette color, a binary mask of "this pixel is this
   color" is built. Fully transparent pixels (`alpha = 0`) are always treated as
   background and never become a layer.
3. **Trace** — each mask's boundary (including holes) is traced by walking
   pixel-grid edges into closed 4-connected loops. Collinear points are merged
   away, so straight edges collapse to a single line segment instead of one per
   pixel.
4. **Compose** — each color becomes one `<path>` with `fill-rule="evenodd"`,
   which makes holes render correctly with no extra bookkeeping.

By default (`De-pixelate = 0`, `Corner smoothing = 0`), the output is
rectilinear and pixel-accurate — it suits icons, logos, pixel art, and flat
illustrations best. Raising **De-pixelate** fits shared cubic curves across
adjacent color boundaries (and automatically detects enlarged pixel art) while
keeping seams gap-free. Photos will convert but look posterized/blocky, which
is a property of this approach, not a bug.

## Using it

- **Mode** — `Full color` runs k-means palette extraction as above.
  `Monochrome` instead thresholds the image into a single ink color, useful
  for line art, stencils, or laser/vinyl-cutter files.
- **Palette size** *(full color only)* — how many colors to keep. Fewer
  colors = simpler, smaller SVG; more colors = closer to the original.
- **Threshold / Invert / Ink color** *(monochrome only)* — threshold sets the
  luminance cutoff between ink and blank; invert flips which side is filled;
  ink color sets the fill.
- **Max working size** — the image is downscaled to this before tracing.
  Larger values preserve more detail but are slower and produce heavier SVGs.
- **Alpha cutoff** — pixels with alpha below this are treated as transparent
  and left untraced. Pixels with `alpha = 0` are always excluded at any cutoff.
- **Corner smoothing** — at `0` every corner stays a sharp pixel-accurate
  right angle. Raising it rounds each corner by cutting it back and bridging
  the cut with a curve, which softens the "staircase" look of traced pixel
  edges. Large values on small shapes are automatically clipped so opposite
  corners never overlap.

  Smoothing only ever rounds corners on the **outer silhouette** — the edge
  facing background/transparency (or a hole's edge, which also faces open
  space). Any corner that sits on a **seam between two colors** is left
  exactly where it is. Rounding both sides of a shared seam independently
  would pull each color back from the same point and open a gap between
  them — harmless in a browser preview, but a real defect if you're cutting
  or printing the result (a seam between two colors/materials needs to stay
  a closed line, not a gap). This holds even at three- and four-way
  junctions where multiple colors meet at a single point.
- **De-pixelate** (`0–10`, default `0`) — replaces pixel staircases with fitted
  lines and cubic curves and cleans antialiased edge blur and stray specks.
  Shared boundaries between colors are fitted once and reused by both sides so
  adjacent colors meet without gaps or overlaps. Enlarged pixel art is
  automatically detected and smoothed on its native pixel grid. Known limit:
  lines only 1 px wide can break up at higher settings (mostly `4` and above);
  increasing **Max working size** helps.

Everything runs client-side; your image never leaves your machine.

## Language

The language toggle (top right) switches the interface between English and
Turkish. Your choice is remembered in the browser for next time.

## 3D print friendly mode

![Multicolor layer registration and 3D export flow](docs/diagrams/multicolor-export.svg)

Check "3D print friendly" and the tool switches into a workflow for
multi-color/multi-material printing:

- The palette is locked to a fixed color count you choose with a **2–8
  slider** instead of the continuous palette-size slider (fewer, larger
  regions trace and print more reliably than a large open palette).
- **Print width (mm)** and **Layer thickness (mm)** (defaults `100 mm` and
  `0.4 mm`) set the real-world extrusion size shared by all color layers.
  Non-positive values reset to defaults. Coordinates are flipped from image
  Y-down to printer Y-up so exported models are not mirrored.
- After tracing, a **Print layers** section appears below with one card per
  color: a small preview, its hex value, and individual **SVG** and **STL**
  download buttons.
- Each per-color SVG shares the exact same `viewBox`/width/height as the full
  combined image, and each binary STL is a closed, watertight indexed solid
  (triangulated with `earcut`, preserving holes and corner-touching pixels).
  Importing all layers into the same slicer project without rescaling keeps
  them in registration.
- **Export options:**
  - **Per-color SVG / STL** — download each color individually (highest slicer
    reliability).
  - **Download all as STL (.zip)** — bundles every color's binary STL into an
    uncompressed (STORE) ZIP archive.
  - **Download all as 3MF (colored)** — bundles all color layers as parts of a
    single multi-part object in one 3MF file using standard `<basematerials>`
    plus Bambu Studio / OrcaSlicer `Metadata/*.config` filament assignments.
- Seams between colors are never rounded (see above), so adjacent layers
  still meet exactly with no gap between them even with smoothing on.

## Install as an App (PWA)

The hosted site can be installed as a standalone offline desktop or mobile app in Google Chrome:

- **Chrome (Desktop):** Open the [live tool](https://goblinhanyikan.github.io/PNGtoSVG-Multicolor-Printing/) (or `make serve` locally), then click the **Install** icon on the right side of the address bar, or open the Chrome menu (`⋮`) -> **Cast, save, and share** -> **Install page as app**.
- **Chrome (Android):** Open the site in Chrome, tap the menu (`⋮`) -> **Install app** (or **Add to Home screen**).

Once installed, the service worker (`sw.js`) caches the app shell so it launches in its own window and works offline. Direct `file://` usage remains unaffected.

## Hosting on GitHub Pages

1. Push this folder to a new GitHub repository.
2. In the repo, go to **Settings → Pages**.
3. Under "Build and deployment", set **Source** to `Deploy from a branch`,
   branch `main`, folder `/ (root)`.
4. Save. GitHub will publish it at `https://<your-username>.github.io/<repo-name>/`.

Alternatively, select **Source: GitHub Actions** to use the included `.github/workflows/pages.yml` workflow, which automatically builds `index.html`, runs all tests, and deploys only the static web assets on every push to `main`.

## Development

Source modules live under `src/` and compile into the standalone root
`index.html` with `make build` (`npm run build`). Run `make ci` (`npm run build:check && npm test`)
to verify build freshness and geometry regression tests. See
[docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md) and [test/README.md](./test/README.md).

## Attributions

This project includes earcut v3.2.3, © Mapbox, ISC License.

## License

MIT — see [LICENSE](./LICENSE).
