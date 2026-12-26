import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createCanvasShim, defaultOpts, makeImage, blobToBytes } from './harness.mjs';
import { FIXTURES } from './fixtures.mjs';
import {
  validateSolidMesh,
  validateBinarySTL,
  validate3MFCore,
  validate3MFSlicerMetadata,
  validateZipAndXmlWithPython
} from './validators.mjs';
import { vectorize } from '../src/core/vectorize.js';
import { buildSolidMesh } from '../src/geometry/mesh.js';
import { layerToSTL } from '../src/exporters/stl.js';
import { layersTo3MF } from '../src/exporters/threemf.js';

let prevDoc;
before(() => {
  prevDoc = globalThis.document;
  globalThis.document = { createElement: () => createCanvasShim() };
});
after(() => {
  globalThis.document = prevDoc;
});

describe('Monochrome Mode & Edge-Case Integration', () => {
  it('traces monochrome foreground/background with threshold, invert, and custom ink', () => {
    // Left half black (lum=0), right half white (lum=255)
    const rgba = new Uint8ClampedArray(4 * 2 * 4);
    for (let y = 0; y < 2; y++) {
      for (let x = 0; x < 4; x++) {
        const v = x < 2 ? 0 : 255;
        rgba.set([v, v, v, 255], (y * 4 + x) * 4);
      }
    }
    const img = makeImage(4, 2, rgba);

    const normal = vectorize(img, defaultOpts({ mode: 'mono', threshold: 128, invert: false, ink: '#ff00aa' }));
    assert.equal(normal.layers.length, 1);
    assert.equal(normal.layers[0].hex, '#ff00aa');
    validateBinarySTL(layerToSTL(normal.layers[0], 40, 1.0), { expectedThicknessMM: 1.0 });

    const inverted = vectorize(img, defaultOpts({ mode: 'mono', threshold: 128, invert: true, ink: '#112233' }));
    assert.equal(inverted.layers.length, 1);
    assert.equal(inverted.layers[0].hex, '#112233');
    assert.notEqual(inverted.svgString, normal.svgString);

    // Threshold 0 with invert=false -> nothing darker than 0 -> empty result
    const empty = vectorize(img, defaultOpts({ mode: 'mono', threshold: 0, invert: false }));
    assert.equal(empty.layers.length, 0);
  });

  it('downscales landscape and portrait images to exact maxDim on the long edge', () => {
    const land = makeImage(20, 10, new Uint8ClampedArray(20 * 10 * 4).fill(255));
    const rLand = vectorize(land, defaultOpts({ maxDim: 10 }));
    assert.equal(rLand.stats.w, 10);
    assert.equal(rLand.stats.h, 5);

    const port = makeImage(10, 20, new Uint8ClampedArray(10 * 20 * 4).fill(255));
    const rPort = vectorize(port, defaultOpts({ maxDim: 10 }));
    assert.equal(rPort.stats.w, 5);
    assert.equal(rPort.stats.h, 10);
  });

  it('exports valid 3MF and STL combining checkerboard, smoothing, base plate, keychain hole, and ABS', async (t) => {
    const fixture = FIXTURES.smallCheckerboard;
    const res = vectorize(fixture.image, defaultOpts({ smooth: 1.5, depixel: 0 }));
    for (const layer of res.layers) {
      validateSolidMesh(buildSolidMesh(layer, 80, 0.4, 1.2), { tolerance: 1e-3 });
      validateBinarySTL(layerToSTL(layer, 80, 0.4, 1.2));
    }

    const bytes = await blobToBytes(layersTo3MF(res.layers, 80, 0.4, {
      filamentType: 'ABS',
      baseThicknessMM: 1.2,
      baseColor: '#222222',
      keychainHole: true
    }));
    const core = validate3MFCore(bytes, {
      expectedColors: ['#222222', ...fixture.expected.colors]
    });
    validate3MFSlicerMetadata(core);
    assert.equal(core.partObjects.size, 3);

    const check = validateZipAndXmlWithPython(bytes, [
      '[Content_Types].xml', '_rels/.rels', '3D/3dmodel.model', 'Metadata/model_settings.config'
    ]);
    if (!check.available) t.skip('python3 not available');
    else assert.equal(check.stdout, 'OK');
  });
});
