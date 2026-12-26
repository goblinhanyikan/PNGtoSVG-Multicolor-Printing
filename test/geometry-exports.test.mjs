import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { defaultOpts, blobToBytes, createCanvasShim } from './harness.mjs';
import { FIXTURES, NON_EMPTY_FIXTURES } from './fixtures.mjs';
import {
  validateSolidMesh,
  validateBinarySTL,
  pointInTopCapXY,
  parseZip,
  validate3MFCore,
  validate3MFSlicerMetadata,
  validateZipAndXmlWithPython
} from './validators.mjs';
import { vectorize, extractPixelPayload, vectorizePixels } from '../src/core/vectorize.js';
import { runVectorizeAsync } from '../src/core/worker-client.js';
import { activeLayers, mergeColorLayers } from '../src/core/layers.js';
import { buildBasePlateLayer } from '../src/geometry/base-plate.js';
import { renderIsometric3DPreview } from '../src/exporters/preview3d.js';
import { readPixelBlocks } from '../src/geometry/clean-labels.js';
import { buildSolidMesh } from '../src/geometry/mesh.js';
import { layerToSTL } from '../src/exporters/stl.js';
import { layersTo3MF } from '../src/exporters/threemf.js';
import { makeZip } from '../src/exporters/zip.js';

const app = { vectorize, readPixelBlocks, buildSolidMesh, layerToSTL, layersTo3MF, makeZip };

let prevDocument;
before(() => {
  prevDocument = globalThis.document;
  globalThis.document = { createElement: () => createCanvasShim() };
});
after(() => {
  globalThis.document = prevDocument;
});

function expectClose(actual, expected, relTol = 1e-4, msg = '') {
  const absTol = Math.max(1e-5, Math.abs(expected) * relTol);
  assert.ok(
    Math.abs(actual - expected) <= absTol,
    `${msg ? msg + ': ' : ''}expected ${expected} +/- ${absTol}, got ${actual}`
  );
}

describe('SVG & Vectorization Consistency', () => {
  it('produces valid, dimensionally consistent SVGs across all non-empty fixtures', () => {
    for (const fixture of NON_EMPTY_FIXTURES) {
      const res = app.vectorize(fixture.image, defaultOpts());
      const { width: w, height: h } = fixture.image;

      assert.ok(res.svgString.startsWith('<svg '), `${fixture.name}: missing <svg> root`);
      assert.ok(res.svgString.endsWith('</svg>'), `${fixture.name}: missing </svg> close`);
      assert.ok(res.svgString.includes(`viewBox="0 0 ${w} ${h}"`),
        `${fixture.name}: viewBox mismatch`);
      assert.ok(res.svgString.includes(`width="${w}" height="${h}"`),
        `${fixture.name}: width/height mismatch`);

      const actualColors = Array.from(res.layers, l => l.hex).sort();
      const expectedColors = [...fixture.expected.colors].sort();
      assert.deepEqual(actualColors, expectedColors, `${fixture.name}: color palette mismatch`);

      for (const layer of res.layers) {
        assert.equal(layer.w, w, `${fixture.name}: layer width mismatch`);
        assert.equal(layer.h, h, `${fixture.name}: layer height mismatch`);
        assert.ok(layer.svgString.includes(`viewBox="0 0 ${w} ${h}"`),
          `${fixture.name}: per-layer SVG viewBox mismatch`);
        assert.ok(layer.svgString.includes(`fill="${layer.hex}"`),
          `${fixture.name}: per-layer SVG fill mismatch`);
      }
    }
  });

  it('never turns fully transparent pixels into a layer, even at alphaCutoff=0', () => {
    for (const alphaCutoff of [0, 1, 128, 255]) {
      const res = app.vectorize(FIXTURES.fullyTransparent.image, defaultOpts({ alphaCutoff }));
      assert.equal(res.layers.length, 0, `alphaCutoff=${alphaCutoff} should yield 0 layers`);
    }
  });

  it('respects alphaCutoff boundaries on partially transparent pixels', () => {
    const res128 = app.vectorize(FIXTURES.partiallyTransparent.image, defaultOpts({ alphaCutoff: 128 }));
    assert.equal(res128.layers.length, 1);
    const mesh128 = app.buildSolidMesh(res128.layers[0], 80, 1);
    const stats128 = validateSolidMesh(mesh128, { expectedThicknessMM: 1 });
    // scale = 80 / 8 = 10 mm/px -> 1 px^2 = 100 mm^2
    expectClose(stats128.volume, FIXTURES.partiallyTransparent.expected.totalAreaPxAt128 * 100 * 1, 1e-4);

    const res0 = app.vectorize(FIXTURES.partiallyTransparent.image, defaultOpts({ alphaCutoff: 0 }));
    assert.equal(res0.layers.length, 1);
    const mesh0 = app.buildSolidMesh(res0.layers[0], 80, 1);
    const stats0 = validateSolidMesh(mesh0, { expectedThicknessMM: 1 });
    expectClose(stats0.volume, FIXTURES.partiallyTransparent.expected.totalAreaPxAt0 * 100 * 1, 1e-4);
  });

  it('preserves holes in traced loops and SVG fill-rule="evenodd"', () => {
    for (const key of ['rectangleWithHole', 'nestedTransparentRegions']) {
      const fixture = FIXTURES[key];
      const res = app.vectorize(fixture.image, defaultOpts());
      assert.equal(res.layers.length, 1);
      const holes = res.layers[0].loops.filter(l => l.isHole);
      assert.equal(holes.length, fixture.expected.holes, `${key}: hole loop count mismatch`);
      assert.ok(res.layers[0].svgString.includes('fill-rule="evenodd"'),
        `${key}: missing evenodd fill-rule`);
    }
  });

  it('produces deterministic palette and SVG output for identical input and settings', () => {
    for (const key of ['fourColorJunction', 'smallCheckerboard', 'enlargedPixelArt']) {
      const img = FIXTURES[key].image;
      const a = app.vectorize(img, defaultOpts({ k: 4 }));
      const b = app.vectorize(img, defaultOpts({ k: 4 }));
      assert.equal(a.svgString, b.svgString, `${key}: non-deterministic SVG`);
      assert.deepEqual(a.layers.map(l => l.hex), b.layers.map(l => l.hex),
        `${key}: non-deterministic palette order`);
    }
  });
});

describe('Solid Mesh Invariants', () => {
  const WIDTH_MM = 100;
  const THICKNESS_MM = 0.4;

  it('builds watertight, positively-oriented meshes with exact rectilinear volume for all fixtures', () => {
    for (const fixture of NON_EMPTY_FIXTURES) {
      if (fixture.name === 'partiallyTransparent') continue;
      const res = app.vectorize(fixture.image, defaultOpts({ smooth: 0 }));
      const scale = WIDTH_MM / fixture.image.width;
      let totalVolume = 0;

      for (const layer of res.layers) {
        const mesh = app.buildSolidMesh(layer, WIDTH_MM, THICKNESS_MM);
        const stats = validateSolidMesh(mesh, { expectedThicknessMM: THICKNESS_MM });
        totalVolume += stats.volume;

        if (fixture.expected.areaByColor) {
          const expectedVol = fixture.expected.areaByColor[layer.hex] * scale * scale * THICKNESS_MM;
          expectClose(stats.volume, expectedVol, 1e-4, `${fixture.name} (${layer.hex}) volume`);
        }
      }

      const expectedTotal = fixture.expected.totalAreaPx * scale * scale * THICKNESS_MM;
      expectClose(totalVolume, expectedTotal, 1e-4, `${fixture.name} total volume`);
    }
  });

  it('preserves disconnected components and corner-touching regions without holes', () => {
    for (const key of ['disconnectedIslands', 'diagonalTouchingPixels', 'nestedTransparentRegions', 'smallCheckerboard']) {
      const fixture = FIXTURES[key];
      const res = app.vectorize(fixture.image, defaultOpts({ smooth: 0 }));
      const counts = Array.from(res.layers, layer => {
        const mesh = app.buildSolidMesh(layer, WIDTH_MM, THICKNESS_MM);
        return validateSolidMesh(mesh, { expectedThicknessMM: THICKNESS_MM }).componentCount;
      }).sort((a, b) => a - b);
      const want = [...fixture.expected.componentsPerColor].sort((a, b) => a - b);
      assert.deepEqual(counts, want, `${key}: connected component count mismatch`);
    }
  });

  it('keeps meshes watertight and seams gap-free with corner smoothing enabled', () => {
    for (const key of ['twoAdjacentColors', 'threeColorJunction', 'fourColorJunction']) {
      const fixture = FIXTURES[key];
      const res = app.vectorize(fixture.image, defaultOpts({ smooth: 2 }));
      const scale = WIDTH_MM / fixture.image.width;
      let totalVolume = 0;
      for (const layer of res.layers) {
        const mesh = app.buildSolidMesh(layer, WIDTH_MM, THICKNESS_MM);
        const stats = validateSolidMesh(mesh, { expectedThicknessMM: THICKNESS_MM });
        totalVolume += stats.volume;
      }
      // Outer canvas corners are rounded, but internal seams between colors are
      // untouched, so total volume stays close to full canvas minus 4 outer corner fillets.
      assert.ok(totalVolume > 0, `${key}: smoothed volume must be positive`);
      assert.ok(totalVolume <= fixture.expected.totalAreaPx * scale * scale * THICKNESS_MM + 1e-3,
        `${key}: smoothed layers must not overlap beyond canvas area`);
    }
  });
});

describe('Binary STL Export Regressions', () => {
  const WIDTH_MM = 80;
  const THICKNESS_MM = 2.0;

  it('exports valid binary STL geometry without mirroring (asymmetricL regression)', () => {
    const fixture = FIXTURES.asymmetricL;
    const res = app.vectorize(fixture.image, defaultOpts({ smooth: 0 }));
    assert.equal(res.layers.length, 1);

    const stlBytes = app.layerToSTL(res.layers[0], WIDTH_MM, THICKNESS_MM);
    const stl = validateBinarySTL(stlBytes, { expectedThicknessMM: THICKNESS_MM });

    const scale = WIDTH_MM / fixture.image.width; // 10 mm/px
    expectClose(stl.volume, fixture.expected.totalAreaPx * scale * scale * THICKNESS_MM, 1e-3, 'asymmetricL STL volume');

    // Image Y points down, printer Y points up: y_printer = (H - y_img) * scale.
    // L stem is at x_img in [1,3], y_img in [1,7] -> x_p in [10,30], y_p in [10,70].
    // L foot is at x_img in [1,6], y_img in [5,7] -> x_p in [10,60], y_p in [10,30].
    assert.equal(pointInTopCapXY(stl, 15, 65), true, 'top-left of L stem must be occupied');
    assert.equal(pointInTopCapXY(stl, 15, 25), true, 'bottom-left corner of L must be occupied');
    assert.equal(pointInTopCapXY(stl, 55, 25), true, 'bottom-right of L foot must be occupied');
    assert.equal(pointInTopCapXY(stl, 55, 65), false, 'top-right empty quadrant must NOT be occupied');
  });

  it('preserves transparent holes in exported binary STL', () => {
    const fixture = FIXTURES.rectangleWithHole;
    const res = app.vectorize(fixture.image, defaultOpts({ smooth: 0 }));
    const stlBytes = app.layerToSTL(res.layers[0], WIDTH_MM, THICKNESS_MM);
    const stl = validateBinarySTL(stlBytes, { expectedThicknessMM: THICKNESS_MM });

    const scale = WIDTH_MM / fixture.image.width; // 8 mm/px
    expectClose(stl.volume, fixture.expected.totalAreaPx * scale * scale * THICKNESS_MM, 1e-3, 'rectangleWithHole STL volume');
    assert.equal(pointInTopCapXY(stl, 5 * scale, 5 * scale), false, 'hole center must be empty in STL');
    assert.equal(pointInTopCapXY(stl, 1.5 * scale, 1.5 * scale), true, 'outer frame must be occupied in STL');
  });

  it('preserves 1px thin horizontal, vertical, and diagonal features in binary STL', () => {
    for (const key of ['onePxHorizontalLine', 'onePxVerticalLine', 'thinDiagonal']) {
      const fixture = FIXTURES[key];
      const res = app.vectorize(fixture.image, defaultOpts({ smooth: 0 }));
      assert.equal(res.layers.length, 1, `${key}: expected 1 layer`);
      const stlBytes = app.layerToSTL(res.layers[0], WIDTH_MM, THICKNESS_MM);
      const stl = validateBinarySTL(stlBytes, { expectedThicknessMM: THICKNESS_MM });
      const scale = WIDTH_MM / fixture.image.width;
      expectClose(stl.volume, fixture.expected.totalAreaPx * scale * scale * THICKNESS_MM, 1e-3, `${key} STL volume`);
    }
  });

  it('preserves non-square canvas aspect ratio in binary STL bounding box', () => {
    const fixture = FIXTURES.nonSquareCanvas; // 24x8, rect x=2..21 (20px), y=1..6 (6px)
    const res = app.vectorize(fixture.image, defaultOpts({ smooth: 0 }));
    const stlBytes = app.layerToSTL(res.layers[0], 120, 1.0);
    const stl = validateBinarySTL(stlBytes, { expectedThicknessMM: 1.0 });
    // scale = 120 / 24 = 5 mm/px -> rect width = 100mm, height = 30mm
    expectClose(stl.bbox.maxX - stl.bbox.minX, 100, 1e-3, 'nonSquareCanvas X span');
    expectClose(stl.bbox.maxY - stl.bbox.minY, 30, 1e-3, 'nonSquareCanvas Y span');
  });
});

describe('3MF Package & Bundled STL ZIP Regressions', () => {
  const WIDTH_MM = 100;
  const THICKNESS_MM = 0.6;

  it('exports valid 3MF core structure and slicer metadata for multi-color fixtures', async () => {
    for (const key of ['twoAdjacentColors', 'threeColorJunction', 'fourColorJunction', 'asymmetricL', 'smallCheckerboard']) {
      const fixture = FIXTURES[key];
      const res = app.vectorize(fixture.image, defaultOpts({ smooth: 0 }));
      const blob = app.layersTo3MF(res.layers, WIDTH_MM, THICKNESS_MM);
      const bytes = await blobToBytes(blob);

      const heightMM = WIDTH_MM * (fixture.image.height / fixture.image.width);
      const coreInfo = validate3MFCore(bytes, {
        expectedColors: fixture.expected.colors,
        expectedThicknessMM: THICKNESS_MM,
        expectedWidthMM: WIDTH_MM,
        expectedHeightMM: heightMM
      });
      validate3MFSlicerMetadata(coreInfo);

      const scale = WIDTH_MM / fixture.image.width;
      let totalVol = 0;
      for (const part of coreInfo.partObjects.values()) totalVol += part.meshStats.volume;
      expectClose(totalVol, fixture.expected.totalAreaPx * scale * scale * THICKNESS_MM, 1e-3, `${key} 3MF total volume`);
    }
  });

  it('bundles per-color STLs into a valid ZIP matching individual STL exports byte-for-byte', async () => {
    const fixture = FIXTURES.threeColorJunction;
    const res = app.vectorize(fixture.image, defaultOpts({ smooth: 0 }));
    const expectedEntries = res.layers.map((layer, i) => ({
      name: `color${i + 1}-${layer.hex.replace('#', '')}.stl`,
      bytes: app.layerToSTL(layer, WIDTH_MM, THICKNESS_MM)
    }));

    const zipBlob = app.makeZip(res.layers.map((layer, i) => ({
      name: `color${i + 1}-${layer.hex.replace('#', '')}.stl`,
      data: (function* () { yield app.layerToSTL(layer, WIDTH_MM, THICKNESS_MM); })()
    })));
    const zipBytes = await blobToBytes(zipBlob);
    const parsed = parseZip(zipBytes);

    assert.equal(parsed.size, expectedEntries.length);
    for (const { name, bytes } of expectedEntries) {
      assert.ok(parsed.has(name), `ZIP missing ${name}`);
      assert.deepEqual(parsed.get(name), bytes, `ZIP entry ${name} differs from individual STL`);
    }
  });

  it('passes independent Python zipfile + XML parser validation on 3MF and STL ZIP', async (t) => {
    const fixture = FIXTURES.fourColorJunction;
    const res = app.vectorize(fixture.image, defaultOpts({ smooth: 0 }));
    const mfBytes = await blobToBytes(app.layersTo3MF(res.layers, WIDTH_MM, THICKNESS_MM));

    const check = validateZipAndXmlWithPython(mfBytes, [
      '[Content_Types].xml',
      '_rels/.rels',
      '3D/3dmodel.model',
      'Metadata/model_settings.config'
    ]);
    if (!check.available) {
      t.skip('python3 not available for independent ZIP/XML validation');
      return;
    }
    assert.equal(check.stdout, 'OK');
  });

  it('writes configurable filamentType and XML-escaped custom layer names to 3MF', async (t) => {
    const fixture = FIXTURES.twoAdjacentColors;
    const res = app.vectorize(fixture.image, defaultOpts({ smooth: 0 }));
    res.layers[0].name = 'Red & <Primary>';
    const bytes = await blobToBytes(
      app.layersTo3MF(res.layers, WIDTH_MM, THICKNESS_MM, { filamentType: 'PETG' })
    );
    const core = validate3MFCore(bytes, {
      expectedColors: fixture.expected.colors,
      expectedThicknessMM: THICKNESS_MM
    });
    validate3MFSlicerMetadata(core);
    const proj = JSON.parse(new TextDecoder().decode(core.entries.get('Metadata/project_settings.config')));
    assert.deepEqual(proj.filament_type, ['PETG', 'PETG']);
    assert.equal(proj.filament_settings_id[0], 'Red & <Primary>');

    const check = validateZipAndXmlWithPython(bytes, ['3D/3dmodel.model', 'Metadata/model_settings.config']);
    if (!check.available) t.skip('python3 not available');
    else assert.equal(check.stdout, 'OK');
  });

  it('filters disabled layers and merges color layers into a watertight solid', () => {
    const fixture = FIXTURES.threeColorJunction;
    const res = app.vectorize(fixture.image, defaultOpts({ smooth: 0 }));
    assert.equal(res.layers.length, 3);

    res.layers[2].enabled = false;
    assert.equal(activeLayers(res.layers).length, 2);
    res.layers[2].enabled = true;

    const merged = mergeColorLayers(res.layers, 1, 0);
    assert.equal(merged.length, 2);
    const scale = WIDTH_MM / fixture.image.width;
    const stats0 = validateSolidMesh(app.buildSolidMesh(merged[0], WIDTH_MM, THICKNESS_MM), { expectedThicknessMM: THICKNESS_MM });
    const stats1 = validateSolidMesh(app.buildSolidMesh(merged[1], WIDTH_MM, THICKNESS_MM), { expectedThicknessMM: THICKNESS_MM });
    expectClose(stats0.volume + stats1.volume, fixture.expected.totalAreaPx * scale * scale * THICKNESS_MM, 1e-4);
    validateBinarySTL(app.layerToSTL(merged[0], WIDTH_MM, THICKNESS_MM), { expectedThicknessMM: THICKNESS_MM });
  });

  it('builds watertight base plate with optional keychain hole and stacks 3MF layers flush at z=0', async () => {
    const base = buildBasePlateLayer(20, 20, { hex: '#111111', keychainHole: true });
    const baseMesh = app.buildSolidMesh(base, 100, 1.2, 0);
    const baseStats = validateSolidMesh(baseMesh, { expectedThicknessMM: 1.2 });
    assert.ok(baseStats.volume < 100 * 100 * 1.2, 'keychain hole must reduce base volume');

    const fixture = FIXTURES.twoAdjacentColors;
    const res = app.vectorize(fixture.image, defaultOpts({ smooth: 0 }));
    const bytes = await blobToBytes(app.layersTo3MF(res.layers, 100, 0.4, {
      baseThicknessMM: 1.2,
      baseColor: '#111111',
      keychainHole: true
    }));
    const core = validate3MFCore(bytes, {
      expectedColors: ['#111111', ...fixture.expected.colors]
    });
    validate3MFSlicerMetadata(core);
    assert.equal(core.partObjects.size, 3);
    const parts = [...core.partObjects.values()];
    assert.ok(Math.abs(parts[0].meshStats.bbox.minZ - 0) < 1e-3);
    assert.ok(Math.abs(parts[0].meshStats.bbox.maxZ - 1.2) < 1e-3);
    assert.ok(Math.abs(parts[1].meshStats.bbox.minZ - 1.2) < 1e-3);
    assert.ok(Math.abs(parts[1].meshStats.bbox.maxZ - 1.6) < 1e-3);
  });

  it('renders a valid isometric 3D SVG preview with layer colors and optional base plate', () => {
    const fixture = FIXTURES.twoAdjacentColors;
    const res = app.vectorize(fixture.image, defaultOpts({ smooth: 0 }));
    const svg = renderIsometric3DPreview(res.layers, 100, 0.4, { baseThicknessMM: 1.2, baseColor: '#111111' });
    assert.ok(svg.startsWith('<svg ') && svg.endsWith('</svg>'));
    assert.ok(svg.includes('#dc2828') && svg.includes('#285adc') && svg.includes('#111111'));
    assert.ok(svg.includes('<polygon '));
  });

  it('produces identical SVG via vectorizePixels and runVectorizeAsync sync fallback', async () => {
    const fixture = FIXTURES.fourColorJunction;
    const opts = defaultOpts({ smooth: 0, depixel: 0 });
    const syncRes = app.vectorize(fixture.image, opts);
    const payload = extractPixelPayload(fixture.image, opts);
    const pixRes = vectorizePixels(payload, opts);
    const asyncRes = await runVectorizeAsync(payload, opts);
    assert.equal(pixRes.svgString, syncRes.svgString);
    assert.equal(asyncRes.svgString, syncRes.svgString);
  });
});

describe('De-pixelate Regression Coverage', () => {
  const WIDTH_MM = 100;
  const THICKNESS_MM = 0.4;

  it('produces valid watertight meshes, STL, and 3MF across multiple De-pixelate levels', async () => {
    for (const key of ['solidRectangle', 'asymmetricL', 'twoAdjacentColors', 'threeColorJunction']) {
      const fixture = FIXTURES[key];
      for (const depixel of [1, 3, 6]) {
        const res = app.vectorize(fixture.image, defaultOpts({ depixel }));
        assert.equal(res.layers.length, fixture.expected.colors.length,
          `${key} depixel=${depixel}: layer count mismatch`);

        for (const layer of res.layers) {
          const mesh = app.buildSolidMesh(layer, WIDTH_MM, THICKNESS_MM);
          validateSolidMesh(mesh, { expectedThicknessMM: THICKNESS_MM });
          const stl = app.layerToSTL(layer, WIDTH_MM, THICKNESS_MM);
          validateBinarySTL(stl, { expectedThicknessMM: THICKNESS_MM });
        }

        const mfBytes = await blobToBytes(app.layersTo3MF(res.layers, WIDTH_MM, THICKNESS_MM));
        const coreInfo = validate3MFCore(mfBytes, {
          expectedColors: fixture.expected.colors,
          expectedThicknessMM: THICKNESS_MM
        });
        validate3MFSlicerMetadata(coreInfo);
      }
    }
  });

  it('detects enlarged pixel art blocks via readPixelBlocks and exports valid 3MF', async () => {
    const fixture = FIXTURES.enlargedPixelArt;
    const blocks = app.readPixelBlocks(fixture.image, 300);
    assert.ok(blocks !== null, 'expected readPixelBlocks to detect 4x upscaled pixel art');
    assert.equal(blocks.w, fixture.expected.nativeW);
    assert.equal(blocks.h, fixture.expected.nativeH);

    const res = app.vectorize(fixture.image, defaultOpts({ depixel: 2 }));
    assert.equal(res.layers.length, 2);
    const mfBytes = await blobToBytes(app.layersTo3MF(res.layers, WIDTH_MM, THICKNESS_MM));
    validate3MFCore(mfBytes, {
      expectedColors: fixture.expected.colors,
      expectedThicknessMM: THICKNESS_MM
    });
  });

  it('handles 1px lines with De-pixelate without crashing (respecting documented >=4 limitation)', () => {
    // Maintainer documented in v0.1.0 release notes that 1px-wide lines can break up
    // at higher De-pixelate settings (mostly >=4). Verify no crash/NaN and that any
    // surviving geometry remains valid.
    for (const key of ['onePxHorizontalLine', 'onePxVerticalLine']) {
      const fixture = FIXTURES[key];
      for (const depixel of [1, 2, 4, 6]) {
        const res = app.vectorize(fixture.image, defaultOpts({ depixel }));
        for (const layer of res.layers) {
          const mesh = app.buildSolidMesh(layer, WIDTH_MM, THICKNESS_MM);
          validateSolidMesh(mesh, { expectedThicknessMM: THICKNESS_MM });
        }
      }
    }
  });
});
