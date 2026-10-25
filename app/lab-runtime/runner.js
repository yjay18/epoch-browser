'use strict';
window.runLab = payload =>
  new Promise((resolve, reject) => {
    const worker = new Worker('worker.js');
    worker.onerror = () => {
      worker.terminate();
      reject(new Error('Lab worker failed'));
    };
    worker.onmessage = e => {
      worker.terminate();
      resolve(e.data);
    };
    worker.postMessage(payload);
  });
