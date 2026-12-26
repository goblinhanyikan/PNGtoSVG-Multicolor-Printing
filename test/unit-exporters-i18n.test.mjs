import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { hexToRgb, rgbToHex, buildLoopPath } from '../src/exporters/svg.js';
import { crc32, makeZip } from '../src/exporters/zip.js';
import { makeUUID, mesh3MFChunks } from '../src/exporters/threemf.js';
import { renderIsometric3DPreview } from '../src/exporters/preview3d.js';
import { STRINGS, createI18n } from '../src/i18n/index.js';
import { runVectorizeAsync, cancelVectorize } from '../src/core/worker-client.js';
import { blobToBytes, defaultOpts } from './harness.mjs';
import { parseZip } from './validators.mjs';

describe('Exporters Unit Tests', () => {
  it('hexToRgb and rgbToHex round-trip cleanly', () => {
    assert.deepEqual(hexToRgb('#dc2828'), [220, 40, 40]);
    assert.equal(rgbToHex(220, 40, 40), '#dc2828');
    assert.equal(rgbToHex(0, 15, 255), '#000fff');
  });

  it('buildLoopPath serializes rectilinear, quadratic rounded, and cubic curve loops', () => {
    const rectLoop = {
      pts: [[0, 0], [4, 0], [4, 4], [0, 4]],
      edgeTypes: ['outer', 'outer', 'outer', 'outer'],
      tight: [false, false, false, false]
    };
    assert.equal(buildLoopPath(rectLoop, 0), 'M0,0L4,0L4,4L0,4Z');
    assert.ok(buildLoopPath(rectLoop, 1).includes('Q'));

    const curveLoop = {
      pts: [[0, 0], [2, 0], [2, 2]],
      curve: [[0, 0, 2, 0], [2, 0, 2, 1, 1, 2, 0, 0]]
    };
    const cd = buildLoopPath(curveLoop, 0);
    assert.ok(cd.startsWith('M0,0L2,0C') && cd.endsWith('Z'));
  });

  it('crc32 matches IEEE 802.3 standard vector and supports multi-chunk streaming', () => {
    const bytes = new TextEncoder().encode('123456789');
    assert.equal(crc32(bytes, 0), 0xCBF43926);

    const part1 = bytes.subarray(0, 4);
    const part2 = bytes.subarray(4);
    assert.equal(crc32(part2, crc32(part1, 0)), 0xCBF43926);
  });

  it('makeZip handles empty files and generator streams accurately', async () => {
    const blob = makeZip([
      { name: 'empty.txt', data: '' },
      { name: 'chunks.txt', data: (function* () { yield 'hello '; yield 'world'; })() }
    ]);
    const entries = parseZip(await blobToBytes(blob));
    assert.equal(entries.size, 2);
    assert.equal(entries.get('empty.txt').length, 0);
    assert.equal(new TextDecoder().decode(entries.get('chunks.txt')), 'hello world');
  });

  it('makeUUID produces valid RFC4122 v4 UUIDs and mesh3MFChunks emits valid tags', () => {
    const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
    for (let i = 0; i < 10; i++) assert.match(makeUUID(), uuidRe);

    const xml = [...mesh3MFChunks({ verts: [0, 0, 0, 1, 0, 0, 0, 1, 0], tris: [0, 1, 2] })].join('');
    assert.ok(xml.startsWith('<mesh><vertices>') && xml.endsWith('</triangles></mesh>'));
    assert.ok(xml.includes('<triangle v1="0" v2="1" v3="2"/>'));
  });

  it('renderIsometric3DPreview returns empty string for empty layer list', () => {
    assert.equal(renderIsometric3DPreview([], 100, 0.4), '');
  });
});

describe('i18n Parity & Resilience', () => {
  it('keeps 100% key parity and non-empty values between English and Turkish', () => {
    const enKeys = Object.keys(STRINGS.en).sort();
    const trKeys = Object.keys(STRINGS.tr).sort();
    assert.deepEqual(trKeys, enKeys, 'EN and TR translation keys must match');
    for (const k of enKeys) {
      assert.ok(typeof STRINGS.en[k] === 'string' && STRINGS.en[k].length > 0, `empty en.${k}`);
      assert.ok(typeof STRINGS.tr[k] === 'string' && STRINGS.tr[k].length > 0, `empty tr.${k}`);
    }
  });

  it('switches languages, ignores unknown codes, and survives storage errors', () => {
    const drop = { innerHTML: '' };
    const toggle = { textContent: '' };
    const fakeDoc = {
      documentElement: { lang: 'en' },
      querySelectorAll: () => [],
      getElementById: id => (id === 'drop' ? drop : toggle)
    };
    const throwingStorage = { setItem() { throw new Error('QuotaExceeded'); } };

    const i18n = createI18n(fakeDoc, throwingStorage);
    i18n.applyLang('tr');
    assert.equal(i18n.getLang(), 'tr');
    assert.equal(fakeDoc.documentElement.lang, 'tr');
    assert.equal(toggle.textContent, 'EN');

    i18n.applyLang('xx'); // unknown -> ignored
    assert.equal(i18n.getLang(), 'tr');
  });
});

describe('Worker Client Resilience', () => {
  it('cancelVectorize is safe when idle and runVectorizeAsync handles sync fallback', async () => {
    cancelVectorize();
    const payload = {
      data: new Uint8ClampedArray([220, 40, 40, 255, 220, 40, 40, 255, 220, 40, 40, 255, 220, 40, 40, 255]),
      w: 2, h: 2, outW: 2, outH: 2, isPixelArt: false
    };
    const res = await runVectorizeAsync(payload, defaultOpts());
    assert.equal(res.layers.length, 1);
    assert.equal(res.layers[0].hex, '#dc2828');
  });
});
