/**
 * js/workers/build-worker.js
 *
 * WebWorker entry point for model building.
 * Receives files as text strings (decoded by the main thread),
 * runs ModelBuilder, streams progress, returns the JSON model.
 *
 * Message protocol (main → worker):
 *   { type: 'build', texText, dicText, affText, opts }
 *
 * Message protocol (worker → main):
 *   { type: 'progress', step, stepLabel, word, total, pct }
 *   { type: 'done',     model }
 *   { type: 'error',    message, stack }
 */

import { buildModel } from '../core/model-builder.js';

self.addEventListener('message', async (e) => {
  const msg = e.data;
  if (msg?.type !== 'build') return;

  try {
    const model = await buildModel(
      {
        texText: msg.texText,
        dicText: msg.dicText,
        affText: msg.affText ?? null,
      },
      {
        ...msg.opts,
        onProgress: (p) => self.postMessage({ type: 'progress', ...p }),
      }
    );

    self.postMessage({ type: 'done', model });
  } catch (err) {
    self.postMessage({
      type:    'error',
      message: err.message,
      stack:   err.stack ?? '',
    });
  }
});
