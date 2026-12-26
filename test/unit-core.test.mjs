import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  extractPalette,
  colorHistogram,
  seededRandom,
  sqDist,
  nearestColor
} from '../src/core/palette.js';
import {
  MAX_TIGHT_RADIUS,
  signedArea,
  samePoint,
  cutCorner,
  tessellateLoop
} from '../src/geometry/polygon.js';
import { labelRegions, traceLoops } from '../src/geometry/tracer.js';
import { absorbEdgeBlur, dropSpecks, joinDiagonals } from '../src/geometry/clean-labels.js';
import { activeLayers, mergeColorLayers } from '../src/core/layers.js';
import { buildBasePlateLayer } from '../src/geometry/base-plate.js';
import { buildSolidMesh } from '../src/geometry/mesh.js';
import { validateSolidMesh } from './validators.mjs';

describe('Core Palette Unit Tests', () => {
  it('seededRandom is deterministic and bounded in [0, 1)', () => {
    const a = seededRandom(42);
    const b = seededRandom(42);
    for (let i = 0; i < 50; i++) {
      const va = a();
      const vb = b();
      assert.equal(va, vb);
      assert.ok(va >= 0 && va < 1);
    }
  });

  it('sqDist and nearestColor pick the closest RGB centroid', () => {
    assert.equal(sqDist([0, 0, 0], [3, 4, 12]), 169);
    const palette = [[255, 0, 0], [0, 255, 0], [0, 0, 255]];
    assert.equal(nearestColor(palette, 200, 10, 10), 0);
    assert.equal(nearestColor(palette, 20, 210, 40), 1);
    assert.equal(nearestColor(palette, 10, 30, 240), 2);
  });

  it('colorHistogram handles both exact (<=4096) and 32x32x32 binned (>4096) paths', () => {
    const smallData = new Uint8ClampedArray([
      10, 20, 30, 255,
      10, 20, 30, 255,
      200, 100, 50, 255
    ]);
    const smallHist = colorHistogram(smallData, new Uint8Array([1, 1, 1]));
    assert.equal(smallHist.length, 2);

    // Build >4096 distinct RGB colors to exercise the 32x32x32 binned path.
    const count = 4200;
    const bigData = new Uint8ClampedArray(count * 4);
    const bigMask = new Uint8Array(count).fill(1);
    for (let i = 0; i < count; i++) {
      bigData[i * 4] = i & 255;
      bigData[i * 4 + 1] = (i >> 4) & 255;
      bigData[i * 4 + 2] = (i >> 8) & 255;
      bigData[i * 4 + 3] = 255;
    }
    const bigHist = colorHistogram(bigData, bigMask);
    assert.ok(bigHist.length > 0 && bigHist.length <= 32768);
    const totalPixels = bigHist.reduce((s, c) => s + c[3], 0);
    assert.equal(totalPixels, count);
  });

  it('extractPalette recovers exact colors when unique count <= k', () => {
    const data = new Uint8ClampedArray([
      255, 0, 0, 255,
      0, 255, 0, 255,
      0, 0, 255, 0 // transparent -> ignored
    ]);
    const pal = extractPalette(data, new Uint8Array([1, 1, 0]), 4);
    assert.equal(pal.length, 2);
  });
});

describe('Geometry Polygon, Tracer & Cleanup Unit Tests', () => {
  it('signedArea distinguishes CW vs CCW and samePoint respects 1e-9 tolerance', () => {
    assert.equal(signedArea([[0, 0], [4, 0], [4, 2], [0, 2]]), 8);
    assert.equal(signedArea([[0, 0], [0, 2], [4, 2], [4, 0]]), -8);
    assert.equal(samePoint([1, 2], [1 + 5e-10, 2 - 5e-10]), true);
    assert.equal(samePoint([1, 2], [1.001, 2]), false);
  });

  it('cutCorner never rounds seam (inner) vertices and respects MAX_TIGHT_RADIUS', () => {
    const loop = {
      pts: [[0, 0], [10, 0], [10, 10], [0, 10]],
      edgeTypes: ['outer', 'inner', 'outer', 'outer'],
      tight: [true, false, false, false]
    };
    // Vertex 1 touches an 'inner' edge -> must stay sharp.
    assert.equal(cutCorner(loop, 1, 4), null);
    assert.equal(cutCorner(loop, 2, 4), null);
    // Vertex 0 is 'outer' on both sides and tight -> capped at MAX_TIGHT_RADIUS.
    const c0 = cutCorner(loop, 0, 5);
    assert.ok(c0 !== null);
    assert.equal(c0.to[0], MAX_TIGHT_RADIUS);
    // Vertex 3 is 'outer' and non-tight -> clipped to min(amount, edgeLen * 0.5).
    const c3 = cutCorner(loop, 3, 6);
    assert.ok(c3 !== null);
    assert.equal(c3.from[0], 5);
  });

  it('tessellateLoop deduplicates endpoints and passes through loop.ring', () => {
    const ring = [[0, 0], [2, 0], [2, 2]];
    assert.strictEqual(tessellateLoop({ ring }, 2, 8), ring);

    const loop = {
      pts: [[0, 0], [4, 0], [4, 4], [0, 4]],
      edgeTypes: ['outer', 'outer', 'outer', 'outer'],
      tight: [false, false, false, false]
    };
    const pts = tessellateLoop(loop, 1, 4);
    assert.ok(pts.length > 4);
    assert.equal(samePoint(pts[0], pts[pts.length - 1]), false);
  });

  it('labelRegions uses 4-connectivity and traceLoops classifies outer/inner seams and holes', () => {
    // 2x2 diagonal of color 0 -> 2 separate 4-connected regions
    const diag = new Int32Array([0, -1, -1, 0]);
    const reg = labelRegions(diag, 2, 2);
    assert.notEqual(reg[0], reg[3]);

    // 2x1 adjacent colors 0 and 1 -> shared vertical seam tagged 'inner'
    const adj = new Int32Array([0, 1]);
    const loopsByColor = traceLoops(adj, 2, 1, 2);
    assert.equal(loopsByColor[0].length, 1);
    assert.ok(loopsByColor[0][0].edgeTypes.includes('inner'));
    assert.ok(loopsByColor[0][0].edgeTypes.includes('outer'));
  });

  it('dropSpecks merges isolated 1px speck into larger neighbor', () => {
    // 3x3 of color 0 with center pixel color 1
    const labels = new Int32Array([
      0, 0, 0,
      0, 1, 0,
      0, 0, 0
    ]);
    const palette = [[200, 0, 0], [180, 20, 20]];
    dropSpecks(labels, palette, 3, 3, 2);
    assert.equal(labels[4], 0);
  });

  it('absorbEdgeBlur and joinDiagonals run cleanly on synthetic label grids', () => {
    const w = 6, h = 6;
    const labels = new Int32Array(w * h).fill(0);
    const palette = [[220, 40, 40], [40, 40, 220], [130, 40, 130]];
    const data = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        const c = x < 2 ? 0 : (x === 2 ? 2 : 1);
        labels[i] = c;
        data.set([...palette[c], 255], i * 4);
      }
    }
    const cleaned = absorbEdgeBlur(labels, palette, data, w, h, 2);
    assert.equal(cleaned.length, w * h);
    // Antialiased middle column (color 2) should be absorbed into 0 or 1.
    assert.notEqual(cleaned[2], 2);

    // Diagonal join on a 4x4 grid with large surrounding region (>=8 px)
    const dLabels = new Int32Array(16).fill(0);
    dLabels[5] = 1;
    dLabels[10] = 1;
    const dData = new Uint8ClampedArray(16 * 4);
    for (let i = 0; i < 16; i++) dData.set([...palette[dLabels[i]], 255], i * 4);
    joinDiagonals(dLabels, palette, dData, 4, 4);
    assert.ok(dLabels[6] === 1 || dLabels[9] === 1, 'expected diagonal pixels to be bridged');
  });
});

describe('Layers & Base Plate Unit Tests', () => {
  it('mergeColorLayers guards invalid indices and activeLayers filters disabled layers', () => {
    const base = buildBasePlateLayer(10, 10, { hex: '#111111' });
    const list = [base, { ...base, hex: '#222222', enabled: false }];
    assert.equal(activeLayers(list).length, 1);
    assert.strictEqual(mergeColorLayers(list, 0, 0), list);
    assert.strictEqual(mergeColorLayers(list, -1, 0), list);
    assert.strictEqual(mergeColorLayers(list, 0, 5), list);
  });

  it('buildBasePlateLayer produces watertight meshes on non-square and tiny canvases', () => {
    for (const [w, h, hole] of [[24, 8, false], [24, 8, true], [6, 6, true]]) {
      const layer = buildBasePlateLayer(w, h, { hex: '#111111', keychainHole: hole });
      const mesh = buildSolidMesh(layer, 60, 1.0, 0);
      validateSolidMesh(mesh, { expectedThicknessMM: 1.0 });
    }
  });
});
