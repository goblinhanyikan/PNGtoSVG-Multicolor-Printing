import { vectorizePixels } from './vectorize.js';

self.onmessage = e => {
  const { id, payload, opts } = e.data;
  try {
    const result = vectorizePixels(payload, opts);
    self.postMessage({ id, ok: true, result });
  } catch (err) {
    self.postMessage({ id, ok: false, error: err && err.message ? err.message : String(err) });
  }
};
