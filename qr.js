// Minimal QR Code encoder (byte mode, error correction L, versions 1-20), no dependencies.
// Used only to draw the temporary WhatsApp pairing code on a <canvas>; nothing is stored or sent.
(function (root) {
  'use strict';
  // [ecc codewords per block, [[blocks, data codewords per block], ...]] for level L
  const SPEC = [null,
    [7, [[1, 19]]], [10, [[1, 34]]], [15, [[1, 55]]], [20, [[1, 80]]], [26, [[1, 108]]],
    [18, [[2, 68]]], [20, [[2, 78]]], [24, [[2, 97]]], [30, [[2, 116]]], [18, [[2, 68], [2, 69]]],
    [20, [[4, 81]]], [24, [[2, 92], [2, 93]]], [26, [[4, 107]]], [30, [[3, 115], [1, 116]]], [22, [[5, 87], [1, 88]]],
    [24, [[5, 98], [1, 99]]], [28, [[1, 107], [5, 108]]], [30, [[5, 120], [1, 121]]], [28, [[3, 113], [4, 114]]], [28, [[3, 107], [5, 108]]],
  ];
  const ALIGN = [null, [], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34], [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50],
    [6, 30, 54], [6, 32, 58], [6, 34, 62], [6, 26, 46, 66], [6, 26, 48, 70], [6, 26, 50, 74], [6, 30, 54, 78], [6, 30, 56, 82], [6, 30, 58, 86], [6, 34, 62, 90]];

  const EXP = new Uint8Array(512); const LOG = new Uint8Array(256);
  for (let i = 0, x = 1; i < 255; i++) { EXP[i] = x; LOG[x] = i; x <<= 1; if (x & 256) x ^= 0x11d; }
  for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];
  const mul = (a, b) => (a && b ? EXP[LOG[a] + LOG[b]] : 0);

  function generator(deg) {
    let poly = [1];
    for (let i = 0; i < deg; i++) {
      const next = new Array(poly.length + 1).fill(0);
      for (let j = 0; j < poly.length; j++) { next[j] ^= poly[j]; next[j + 1] ^= mul(poly[j], EXP[i]); }
      poly = next;
    }
    return poly;
  }
  function remainder(data, deg) {
    const gen = generator(deg); const rem = new Array(deg).fill(0);
    for (const byte of data) {
      const factor = byte ^ rem.shift(); rem.push(0);
      for (let i = 0; i < deg; i++) rem[i] ^= mul(gen[i + 1], factor);
    }
    return rem;
  }

  const dataCapacity = (v) => SPEC[v][1].reduce((n, [blocks, per]) => n + blocks * per, 0);

  function layout(v) {
    const size = 17 + 4 * v;
    const fn = Array.from({ length: size }, () => new Uint8Array(size));
    const mod = Array.from({ length: size }, () => new Uint8Array(size));
    const set = (x, y, dark) => { mod[y][x] = dark ? 1 : 0; fn[y][x] = 1; };
    for (let i = 0; i < size; i++) { set(6, i, i % 2 === 0); set(i, 6, i % 2 === 0); }
    const finder = (cx, cy) => {
      for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) {
        const x = cx + dx; const y = cy + dy;
        if (x < 0 || y < 0 || x >= size || y >= size) continue;
        const d = Math.max(Math.abs(dx), Math.abs(dy));
        set(x, y, d !== 2 && d !== 4);
      }
    };
    finder(3, 3); finder(size - 4, 3); finder(3, size - 4);
    const pos = ALIGN[v];
    for (let a = 0; a < pos.length; a++) for (let b = 0; b < pos.length; b++) {
      if ((a === 0 && b === 0) || (a === 0 && b === pos.length - 1) || (a === pos.length - 1 && b === 0)) continue;
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) set(pos[a] + dx, pos[b] + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
    }
    const L = { size, fn, mod, set };
    drawFormat(L, 0); drawVersion(L, v); // reserve format/version areas (rewritten per mask later)
    return L;
  }

  function drawFormat(L, mask) {
    const data = (1 << 3) | mask; // level L = 01
    let rem = data << 10;
    for (let i = 14; i >= 10; i--) if ((rem >> i) & 1) rem ^= 0x537 << (i - 10);
    const bits = ((data << 10) | rem) ^ 0x5412;
    const bit = (i) => ((bits >> i) & 1) === 1;
    const { size, set } = L;
    for (let i = 0; i <= 5; i++) set(8, i, bit(i));
    set(8, 7, bit(6)); set(8, 8, bit(7)); set(7, 8, bit(8));
    for (let i = 9; i < 15; i++) set(14 - i, 8, bit(i));
    for (let i = 0; i < 8; i++) set(size - 1 - i, 8, bit(i));
    for (let i = 8; i < 15; i++) set(8, size - 15 + i, bit(i));
    set(8, size - 8, true);
  }
  function drawVersion(L, v) {
    if (v < 7) return;
    let rem = v;
    for (let i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >> 11) * 0x1f25);
    const bits = (v << 12) | rem;
    for (let i = 0; i < 18; i++) {
      const dark = ((bits >> i) & 1) === 1; const a = L.size - 11 + (i % 3); const b = Math.floor(i / 3);
      L.set(a, b, dark); L.set(b, a, dark);
    }
  }

  const MASKS = [
    (x, y) => (x + y) % 2 === 0, (x, y) => y % 2 === 0, (x) => x % 3 === 0, (x, y) => (x + y) % 3 === 0,
    (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0, (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
    (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0, (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
  ];

  function penalty(mod, size) {
    let score = 0; let dark = 0;
    const lines = [];
    for (let i = 0; i < size; i++) {
      let row = ''; let col = '';
      for (let j = 0; j < size; j++) { row += mod[i][j]; col += mod[j][i]; dark += mod[i][j]; }
      lines.push(row, col);
    }
    for (const line of lines) {
      const runs = line.match(/0+|1+/g);
      for (const r of runs) if (r.length >= 5) score += 3 + (r.length - 5);
      for (const re of [/10111010000/g, /00001011101/g]) score += 40 * (line.match(re) || []).length;
    }
    for (let y = 0; y < size - 1; y++) for (let x = 0; x < size - 1; x++) {
      const c = mod[y][x];
      if (c === mod[y][x + 1] && c === mod[y + 1][x] && c === mod[y + 1][x + 1]) score += 3;
    }
    const total = size * size;
    score += 10 * (Math.ceil(Math.abs(dark * 20 - total * 10) / total) - 1);
    return score;
  }

  function encode(text) {
    const bytes = Array.from(new TextEncoder().encode(String(text)));
    let v = 1;
    for (; v <= 20; v++) {
      const header = 4 + (v < 10 ? 8 : 16);
      if (Math.ceil((header + bytes.length * 8) / 8) <= dataCapacity(v)) break;
    }
    if (v > 20) throw new RangeError('QR payload too large');
    const bits = [];
    const push = (value, n) => { for (let i = n - 1; i >= 0; i--) bits.push((value >> i) & 1); };
    push(4, 4); push(bytes.length, v < 10 ? 8 : 16); bytes.forEach((b) => push(b, 8));
    const capBits = dataCapacity(v) * 8;
    push(0, Math.min(4, capBits - bits.length));
    while (bits.length % 8) bits.push(0);
    const data = [];
    for (let i = 0; i < bits.length; i += 8) data.push(parseInt(bits.slice(i, i + 8).join(''), 2));
    for (let pad = 0xec; data.length < dataCapacity(v); pad ^= 0xec ^ 0x11) data.push(pad);

    const [eccLen, groups] = SPEC[v];
    const blocks = []; let at = 0;
    for (const [count, per] of groups) for (let i = 0; i < count; i++) { blocks.push(data.slice(at, at + per)); at += per; }
    const eccs = blocks.map((b) => remainder(b, eccLen));
    const out = [];
    for (let i = 0; i < Math.max(...blocks.map((b) => b.length)); i++) for (const b of blocks) if (i < b.length) out.push(b[i]);
    for (let i = 0; i < eccLen; i++) for (const e of eccs) out.push(e[i]);

    const base = layout(v);
    const { size, fn } = base;
    const placed = base.mod.map((r) => Uint8Array.from(r));
    let i = 0;
    for (let right = size - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5;
      for (let vert = 0; vert < size; vert++) for (let j = 0; j < 2; j++) {
        const x = right - j; const y = ((right + 1) & 2) === 0 ? size - 1 - vert : vert;
        if (!fn[y][x] && i < out.length * 8) { placed[y][x] = (out[i >> 3] >> (7 - (i & 7))) & 1; i++; }
      }
    }
    let best = null;
    for (let m = 0; m < 8; m++) {
      const L = layout(v);
      const mod = placed.map((r) => Uint8Array.from(r));
      for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) if (!fn[y][x] && MASKS[m](x, y)) mod[y][x] ^= 1;
      L.mod.forEach((row, y) => row.forEach((val, x) => { if (fn[y][x]) mod[y][x] = val; }));
      const full = { size, fn: L.fn, mod, set: (x, y, d) => { mod[y][x] = d ? 1 : 0; } };
      drawFormat(full, m); drawVersion(full, v);
      const score = penalty(mod, size);
      if (!best || score < best.score) best = { score, mod, mask: m };
    }
    return { version: v, size, mask: best.mask, modules: best.mod.map((r) => Array.from(r, Boolean)) };
  }

  // Draws onto a canvas with a 4-module quiet zone. Uses fillRect only.
  function draw(canvas, text, px = 4) {
    const qr = encode(text); const margin = 4; const total = (qr.size + margin * 2) * px;
    canvas.width = total; canvas.height = total;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, total, total);
    ctx.fillStyle = '#000';
    qr.modules.forEach((row, y) => row.forEach((d, x) => { if (d) ctx.fillRect((x + margin) * px, (y + margin) * px, px, px); }));
  }
  function clear(canvas) { canvas.width = 0; canvas.height = 0; }

  const api = { encode, draw, clear, _internals: { layout, remainder, SPEC, MASKS, dataCapacity } };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.BalaqyQR = api;
})(typeof window !== 'undefined' ? window : globalThis);
