// Shared local image math and editor history. No DOM, network, profiles or Electron at load time.
'use strict';
(function () {
  const MAX_PIXELS = 16 * 1024 * 1024;
  function dimensions(width, height) {
    if (![width, height].every(n => Number.isInteger(n) && n > 0 && n <= 8192) || width * height > MAX_PIXELS) throw Error('Choose a smaller image');
    return { width, height };
  }
  // Circular dots sampled at cell centres; alpha is composited on black before luminance is measured.
  function dotStyle(data, width, height, density = 'M', palette = ['#ff6a2b', '#ecebe6', '#858585']) {
    dimensions(width, height);
    const step = { S: 16, M: 10, L: 6 }[density];
    if (!step || data.length !== width * height * 4 || palette.length !== 3 || palette.some(s => !/^#[a-f0-9]{6}$/i.test(s))) throw Error('Choose valid dot settings');
    const colors = palette.map(s => [1, 3, 5].map(i => parseInt(s.slice(i, i + 2), 16))), out = new Uint8ClampedArray(data.length);
    for (let i = 3; i < out.length; i += 4) out[i] = 255;
    for (let y = step / 2; y < height; y += step) for (let x = step / 2; x < width; x += step) {
      const i = (Math.floor(y) * width + Math.floor(x)) * 4, a = data[i + 3] / 255;
      const l = (.2126 * data[i] + .7152 * data[i + 1] + .0722 * data[i + 2]) / 255 * a;
      const r = step * .46 * Math.sqrt(l), color = colors[l > .72 ? 1 : l < .28 ? 2 : 0];
      for (let py = Math.max(0, Math.floor(y - r)); py < Math.min(height, Math.ceil(y + r)); py++) for (let px = Math.max(0, Math.floor(x - r)); px < Math.min(width, Math.ceil(x + r)); px++) {
        if ((px + .5 - x) ** 2 + (py + .5 - y) ** 2 > r * r) continue;
        const j = (py * width + px) * 4; out[j] = color[0]; out[j + 1] = color[1]; out[j + 2] = color[2];
      }
    }
    return out;
  }
  class History {
    constructor(maxBytes = 100 * 1024 * 1024) { this.entries = []; this.at = -1; this.maxBytes = maxBytes; }
    push(value) {
      if (typeof value !== 'string' || value.length > 28 * 1024 * 1024 || value.length * 2 > this.maxBytes) throw Error('Image history is full');
      if (this.current === value) return value;
      this.entries.splice(this.at + 1); this.entries.push(value);
      while (this.entries.length > 12 || this.entries.reduce((n, s) => n + s.length * 2, 0) > this.maxBytes) this.entries.shift();
      this.at = this.entries.length - 1; return value;
    }
    get current() { return this.entries[this.at]; }
    get canUndo() { return this.at > 0; }
    get canRedo() { return this.at + 1 < this.entries.length; }
    undo() { if (this.canUndo) this.at--; return this.current; }
    redo() { if (this.canRedo) this.at++; return this.current; }
  }
  const api = { dimensions, dotStyle, History, MAX_PIXELS };
  if (typeof module === 'object') module.exports = api; else window.EpochImageTools = api;
})();
