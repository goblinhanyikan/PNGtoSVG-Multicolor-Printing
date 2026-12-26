import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const INDEX_PATH = path.resolve(__dirname, '..', 'index.html');

const REQUIRED_EXPORTS = [
  'vectorize', 'extractPalette', 'traceLoops', 'cleanLabels', 'fitCurves',
  'tessellateLoop', 'buildSolidMesh', 'triangulateCap', 'layerToSTL',
  'layersTo3MF', 'mesh3MFChunks', 'makeZip', 'crc32', 'readPixelBlocks',
  'signedArea', 'buildProjectSettingsConfig', 'buildModelSettingsConfig'
];

const CONTROL_DEFAULTS = {
  colors: '8', size: '300', alpha: '128', thresh: '128', smooth: '0',
  depixel: '0', printFriendlyColors: '4', stlWidth: '100',
  stlThickness: '0.4', mode: 'color', ink: '#111111'
};

function createMockElement(id = '') {
  return {
    id, value: CONTROL_DEFAULTS[id] ?? '', checked: false, disabled: false,
    textContent: '', innerHTML: '', title: '', style: {},
    classList: { add() {}, remove() {}, toggle() {} },
    setAttribute() {}, getAttribute() { return null; }, appendChild() {}, click() {}
  };
}

/**
 * Minimal Canvas2D shim for synthetic RGBA fixtures.
 * Exact 1:1 copy when dimensions match; nearest-neighbor when downscaling
 * (differs from browser bilinear/bicubic resampling — see test/README.md).
 */
export function createCanvasShim() {
  const canvas = { width: 0, height: 0, _data: new Uint8ClampedArray(0) };
  canvas.getContext = kind => {
    if (kind !== '2d') throw new Error(`Unsupported canvas context: ${kind}`);
    return {
      drawImage(img, dx = 0, dy = 0, dw = img.width, dh = img.height) {
        const { width: w, height: h } = canvas;
        if (canvas._data.length !== w * h * 4) canvas._data = new Uint8ClampedArray(w * h * 4);
        if (dx === 0 && dy === 0 && dw === img.width && dh === img.height && w === img.width && h === img.height) {
          canvas._data.set(img.rgba);
          return;
        }
        for (let y = 0; y < dh; y++) {
          const ty = Math.floor(dy + y);
          if (ty < 0 || ty >= h) continue;
          const sy = Math.min(img.height - 1, Math.floor((y + 0.5) * img.height / dh));
          for (let x = 0; x < dw; x++) {
            const tx = Math.floor(dx + x);
            if (tx < 0 || tx >= w) continue;
            const sx = Math.min(img.width - 1, Math.floor((x + 0.5) * img.width / dw));
            const si = (sy * img.width + sx) * 4, di = (ty * w + tx) * 4;
            canvas._data.set(img.rgba.subarray(si, si + 4), di);
          }
        }
      },
      getImageData(sx, sy, sw, sh) {
        const out = new Uint8ClampedArray(sw * sh * 4);
        for (let y = 0; y < sh; y++) {
          const srcY = sy + y;
          if (srcY < 0 || srcY >= canvas.height) continue;
          for (let x = 0; x < sw; x++) {
            const srcX = sx + x;
            if (srcX < 0 || srcX >= canvas.width) continue;
            const si = (srcY * canvas.width + srcX) * 4, di = (y * sw + x) * 4;
            out.set(canvas._data.subarray(si, si + 4), di);
          }
        }
        return { width: sw, height: sh, data: out };
      }
    };
  };
  return canvas;
}

let cachedExports = null;

/**
 * Extracts inline <script> blocks from index.html and executes them in an
 * isolated Node vm context without modifying index.html on disk.
 */
export function loadApp({ transformAppScript } = {}) {
  if (!transformAppScript && cachedExports) return cachedExports;

  const html = fs.readFileSync(INDEX_PATH, 'utf8');
  const inlineScripts = [...html.matchAll(/<script(\s[^>]*)?>([\s\S]*?)<\/script>/gi)]
    .filter(m => !/\bsrc\s*=/i.test(m[1] || '') && !/\btype\s*=\s*["']?application\/ld\+json/i.test(m[1] || ''))
    .map(m => m[2]);

  const appIdx = inlineScripts.findIndex(
    s => (s.includes('function vectorize(') || s.includes('function vectorizePixels(')) && s.includes('function layersTo3MF(')
  );
  if (appIdx === -1) {
    throw new Error(
      'Could not locate main app <script> in index.html (expected function vectorize and function layersTo3MF).'
    );
  }

  let appScript = inlineScripts[appIdx];
  if (transformAppScript) appScript = transformAppScript(appScript);

  const iifeClose = /\}\s*\)\s*\(\s*\)\s*;?\s*$/;
  if (!iifeClose.test(appScript)) {
    throw new Error(
      'Main app <script> in index.html does not end with an IIFE closing "})();"; update test/harness.mjs.'
    );
  }

  const exportSnippet = `\nwindow.__testExports = { ${REQUIRED_EXPORTS.filter(n => n !== 'vectorize').join(', ')}, vectorize: typeof vectorize === 'function' ? vectorize : (img, opts) => vectorizePixels(extractPixelPayload(img, opts), opts) };\n})();`;
  const instrumentedApp = appScript.replace(iifeClose, exportSnippet);

  const elements = new Map();
  const storage = new Map();
  const sandbox = {
    Blob, TextEncoder, TextDecoder, URL, console, setTimeout, clearTimeout,
    Uint8Array, Uint8ClampedArray, Int32Array, Uint32Array, Float32Array, Float64Array,
    DataView, ArrayBuffer, Map, Set, Math, Date, JSON,
    crypto: globalThis.crypto,
    localStorage: {
      getItem: k => (storage.has(k) ? storage.get(k) : null),
      setItem: (k, v) => storage.set(k, String(v))
    },
    addEventListener() {},
    document: {
      documentElement: { lang: 'en' },
      querySelectorAll: () => [],
      getElementById(id) {
        if (!elements.has(id)) elements.set(id, createMockElement(id));
        return elements.get(id);
      },
      createElement: tag => (tag === 'canvas' ? createCanvasShim() : createMockElement())
    }
  };
  sandbox.window = sandbox.self = sandbox.globalThis = sandbox;

  const ctx = vm.createContext(sandbox);
  for (let i = 0; i < appIdx; i++) {
    vm.runInContext(inlineScripts[i], ctx, { filename: `index.html#script-${i}` });
  }
  vm.runInContext(instrumentedApp, ctx, { filename: 'index.html#app' });

  const exportsObj = sandbox.__testExports;
  if (!exportsObj) throw new Error('Harness failed to capture window.__testExports from index.html.');
  for (const name of REQUIRED_EXPORTS) {
    if (typeof exportsObj[name] !== 'function') {
      throw new Error(`Expected production function "${name}" was not found in index.html.`);
    }
  }

  if (!transformAppScript) cachedExports = exportsObj;
  return exportsObj;
}

export function makeImage(width, height, rgba) {
  const buf = rgba instanceof Uint8ClampedArray ? rgba : new Uint8ClampedArray(rgba);
  if (buf.length !== width * height * 4) {
    throw new Error(`RGBA buffer length ${buf.length} does not match ${width}x${height}x4`);
  }
  return { width, height, rgba: buf };
}

export function fromGrid(rows, legend) {
  const height = rows.length;
  const width = rows[0].length;
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    if (rows[y].length !== width) throw new Error(`Row ${y} width mismatch`);
    for (let x = 0; x < width; x++) {
      const color = legend[rows[y][x]];
      if (!color) throw new Error(`Unknown grid symbol "${rows[y][x]}" at (${x}, ${y})`);
      rgba.set(color, (y * width + x) * 4);
    }
  }
  return makeImage(width, height, rgba);
}

export function upscaleImage(img, factor) {
  const width = img.width * factor, height = img.height * factor;
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    const sy = Math.floor(y / factor);
    for (let x = 0; x < width; x++) {
      const si = (sy * img.width + Math.floor(x / factor)) * 4;
      rgba.set(img.rgba.subarray(si, si + 4), (y * width + x) * 4);
    }
  }
  return makeImage(width, height, rgba);
}

export async function blobToBytes(blob) {
  return new Uint8Array(await blob.arrayBuffer());
}

export function defaultOpts(overrides = {}) {
  return {
    mode: 'color', k: 8, maxDim: 300, alphaCutoff: 128, threshold: 128,
    invert: false, ink: '#111111', smooth: 0, depixel: 0, ...overrides
  };
}
