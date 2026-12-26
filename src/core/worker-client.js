import { vectorizePixels } from './vectorize.js';

/* global __WORKER_SOURCE__ */
let activeWorker = null;
let jobCounter = 0;

export function cancelVectorize() {
  if (activeWorker) {
    activeWorker.terminate();
    activeWorker = null;
  }
  jobCounter++;
}

/**
 * Runs vectorizePixels inside an inline Blob Web Worker when supported,
 * terminating any prior in-flight job. Automatically falls back to synchronous
 * execution in Node or restricted file:// environments.
 */
export function runVectorizeAsync(payload, opts) {
  cancelVectorize();
  const id = ++jobCounter;
  const workerSource = typeof __WORKER_SOURCE__ === 'string' ? __WORKER_SOURCE__ : '';

  if (typeof Worker !== 'function' || !workerSource) {
    return Promise.resolve(vectorizePixels(payload, opts));
  }

  return new Promise((resolve, reject) => {
    let url = null;
    let worker = null;
    try {
      url = URL.createObjectURL(new Blob([workerSource], { type: 'application/javascript' }));
      worker = new Worker(url);
      URL.revokeObjectURL(url);
      activeWorker = worker;
    } catch {
      if (url) URL.revokeObjectURL(url);
      try {
        resolve(vectorizePixels(payload, opts));
      } catch (err) {
        reject(err);
      }
      return;
    }

    worker.onmessage = e => {
      if (worker === activeWorker) activeWorker = null;
      worker.terminate();
      if (e.data.id !== id) return;
      if (e.data.ok) resolve(e.data.result);
      else reject(new Error(e.data.error || 'Worker trace failed'));
    };

    worker.onerror = () => {
      if (worker === activeWorker) activeWorker = null;
      worker.terminate();
      if (id !== jobCounter) return;
      try {
        resolve(vectorizePixels(payload, opts));
      } catch (err) {
        reject(err);
      }
    };

    const copy = new Uint8ClampedArray(payload.data);
    worker.postMessage(
      { id, payload: { ...payload, data: copy }, opts },
      [copy.buffer]
    );
  });
}
