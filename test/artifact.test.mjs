import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadApp, defaultOpts, blobToBytes } from './harness.mjs';
import { FIXTURES } from './fixtures.mjs';
import { validateBinarySTL, validate3MFCore, validate3MFSlicerMetadata } from './validators.mjs';
import { buildStandaloneHtml } from '../scripts/build.mjs';
import { vectorize as srcVectorize } from '../src/core/vectorize.js';
import { layerToSTL as srcLayerToSTL } from '../src/exporters/stl.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const INDEX_PATH = path.resolve(__dirname, '..', 'index.html');

describe('Standalone index.html Artifact', () => {
  const html = fs.readFileSync(INDEX_PATH, 'utf8');

  it('matches the output of scripts/build.mjs byte-for-byte', async () => {
    const built = await buildStandaloneHtml();
    assert.equal(html, built, 'index.html is stale; run `npm run build`');
  });

  it('is self-contained with no external scripts, stylesheets, or network fetches', () => {
    assert.ok(html.startsWith('<!DOCTYPE html>'), 'must start with <!DOCTYPE html>');
    assert.ok(html.includes('GENERATED FILE'), 'must carry generated-file banner');
    assert.ok(!/<script[^>]+src\s*=/i.test(html), 'must not contain external <script src>');
    assert.ok(!/<link[^>]+rel\s*=\s*["']?stylesheet/i.test(html), 'must not contain external stylesheets');
    assert.ok(!/\bfetch\s*\(/.test(html), 'must not call fetch()');
  });

  it('preserves required third-party and font license notices', () => {
    assert.ok(html.includes('SIL Open Font License 1.1'), 'missing Anton OFL 1.1 license');
    assert.ok(html.includes('earcut v3.2.3') && html.includes('ISC License'), 'missing earcut ISC license');
    assert.ok(html.includes('MIT License'), 'missing MIT license notice');
  });

  it('includes keyboard accessibility and live status attributes', () => {
    assert.ok(html.includes('tabindex="0"'), 'missing keyboard focusable drop zone');
    assert.ok(html.includes('aria-live="polite"'), 'missing aria-live status region');
    assert.ok(html.includes('<label for="stlWidth">'), 'missing label association');
  });

  it('ships valid PWA manifest, icons, and guarded service worker registration', () => {
    const root = path.resolve(__dirname, '..');
    const manifest = JSON.parse(fs.readFileSync(path.join(root, 'manifest.webmanifest'), 'utf8'));
    assert.equal(manifest.display, 'standalone');
    assert.ok(Array.isArray(manifest.icons) && manifest.icons.length >= 2);
    for (const icon of manifest.icons) {
      assert.ok(fs.existsSync(path.join(root, icon.src)), `missing manifest icon ${icon.src}`);
    }
    assert.ok(fs.existsSync(path.join(root, 'sw.js')), 'missing sw.js');
    assert.ok(html.includes('rel="manifest" href="manifest.webmanifest"'), 'missing manifest link in index.html');
    assert.ok(html.includes("register('./sw.js')") || html.includes('register("./sw.js")'), 'missing sw.js registration');

    const robots = fs.readFileSync(path.join(root, 'robots.txt'), 'utf8');
    const sitemap = fs.readFileSync(path.join(root, 'sitemap.xml'), 'utf8');
    assert.ok(robots.includes('sitemap.xml'), 'robots.txt must reference sitemap.xml');
    assert.ok(sitemap.includes('goblinhanyikan.github.io/PNGtoSVG-Multicolor-Printing/'), 'sitemap.xml missing canonical URL');
  });

  it('produces identical SVG and binary STL to src/ ES modules and valid 3MF', async () => {
    const app = loadApp();
    // Provide minimal canvas shim for direct src/ vectorize() call
    const prevDoc = globalThis.document;
    globalThis.document = {
      createElement() {
        const c = { width: 0, height: 0, _data: new Uint8ClampedArray(0) };
        c.getContext = () => ({
          drawImage(img) {
            c._data = new Uint8ClampedArray(img.rgba);
          },
          getImageData: (sx, sy, sw, sh) => ({ width: sw, height: sh, data: new Uint8ClampedArray(c._data) })
        });
        return c;
      }
    };
    try {
      for (const key of ['asymmetricL', 'rectangleWithHole', 'fourColorJunction']) {
        const fixture = FIXTURES[key];
        const opts = defaultOpts({ smooth: 0, depixel: 0 });
        const artRes = app.vectorize(fixture.image, opts);
        const srcRes = srcVectorize(fixture.image, opts);

        assert.equal(artRes.svgString, srcRes.svgString, `${key}: artifact SVG differs from src/`);
        assert.equal(artRes.layers.length, srcRes.layers.length);

        for (let i = 0; i < srcRes.layers.length; i++) {
          const artStl = app.layerToSTL(artRes.layers[i], 100, 0.4);
          const srcStl = srcLayerToSTL(srcRes.layers[i], 100, 0.4);
          assert.deepEqual(artStl, srcStl, `${key}[${i}]: artifact STL differs from src/`);
          validateBinarySTL(artStl, { expectedThicknessMM: 0.4 });
        }

        const mfBytes = await blobToBytes(app.layersTo3MF(artRes.layers, 100, 0.4));
        const core = validate3MFCore(mfBytes, {
          expectedColors: fixture.expected.colors,
          expectedThicknessMM: 0.4
        });
        validate3MFSlicerMetadata(core);
      }
    } finally {
      globalThis.document = prevDoc;
    }
  });
});
