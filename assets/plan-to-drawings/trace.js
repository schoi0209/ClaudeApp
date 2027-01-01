// Finds solid (filled) walls in a plan image: dark pixels thick enough to be a wall, covered with as few rectangles as possible.

/** img = {data, width, height} (RGBA), mpp = metres per pixel. Returns rectangles in image pixels. */
export function traceWalls(img, mpp, { dark = 110, thick = .07 } = {}) {
  const step = Math.max(1, .025 / mpp), W = Math.floor(img.width / step), H = Math.floor(img.height / step), g = step * mpp;
  let m = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    // a grid cell is wall when most of a small sample of it is dark
    let n = 0, t = 0;
    for (const fy of [.2, .5, .8]) for (const fx of [.2, .5, .8]) {
      const i = (Math.floor((y + fy) * step) * img.width + Math.floor((x + fx) * step)) * 4, d = img.data;
      t++; if (d[i + 3] > 128 && .3 * d[i] + .59 * d[i + 1] + .11 * d[i + 2] < dark) n++;
    }
    m[y * W + x] = n * 2 > t ? 1 : 0;
  }
  // opening: keep only squares of wall thickness, so thin lines and lettering drop out
  const r = Math.max(2, Math.round(thick / g)), sat = new Int32Array((W + 1) * (H + 1)), keep = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) sat[(y + 1) * (W + 1) + x + 1] = m[y * W + x] + sat[y * (W + 1) + x + 1] + sat[(y + 1) * (W + 1) + x] - sat[y * (W + 1) + x];
  for (let y = 0; y + r <= H; y++) for (let x = 0; x + r <= W; x++) {
    if (sat[(y + r) * (W + 1) + x + r] - sat[y * (W + 1) + x + r] - sat[(y + r) * (W + 1) + x] + sat[y * (W + 1) + x] !== r * r) continue;
    for (let j = 0; j < r; j++) keep.fill(1, (y + j) * W + x, (y + j) * W + x + r);
  }
  m = keep;
  // drop specks: connected pieces shorter than 35 cm
  const seen = new Uint8Array(W * H), st = [];
  for (let i = 0; i < m.length; i++) {
    if (!m[i] || seen[i]) continue;
    const q = [i]; seen[i] = 1; let a = W, b = 0, c = H, d = 0;
    for (let h = 0; h < q.length; h++) {
      const p = q[h], x = p % W, y = (p / W) | 0;
      a = Math.min(a, x); b = Math.max(b, x); c = Math.min(c, y); d = Math.max(d, y);
      for (const n of [x > 0 ? p - 1 : -1, x < W - 1 ? p + 1 : -1, p - W, p + W]) if (n >= 0 && n < m.length && m[n] && !seen[n]) { seen[n] = 1; q.push(n); }
    }
    if (Math.max(b - a, d - c) * g < .35) for (const p of q) m[p] = 0;
  }
  const out = [], h = new Int32Array(W);
  for (let n = 0; n < 250; n++) {                    // biggest rectangle first
    let best = null; h.fill(0);
    for (let y = 0; y < H; y++) {
      st.length = 0;
      for (let x = 0; x <= W; x++) {
        const v = x < W ? (h[x] = m[y * W + x] ? h[x] + 1 : 0) : 0; let s = x;
        while (st.length && st.at(-1)[1] >= v) { const [a, t] = st.pop(); s = a; if (!best || t * (x - a) > best.n) best = { n: t * (x - a), x0: a, x1: x, y0: y - t + 1, y1: y + 1 }; }
        if (v) st.push([s, v]);
      }
    }
    if (!best || best.n * g * g < .012) break;
    for (let y = best.y0; y < best.y1; y++) m.fill(0, y * W + best.x0, y * W + best.x1);
    if (Math.min(best.x1 - best.x0, best.y1 - best.y0) >= 2) out.push([best.x0 * step, best.y0 * step, best.x1 * step, best.y1 * step].map((v) => +v.toFixed(1)));
  }
  // keep the home itself: the largest group of walls with no gap over 2.5 m, without key plans and title blocks
  const gap = 2.5 / mpp, grp = out.map((_, i) => i), size = {};
  out.forEach((a, i) => out.forEach((b, j) => { if (j > i && a[0] < b[2] + gap && b[0] < a[2] + gap && a[1] < b[3] + gap && b[1] < a[3] + gap && grp[i] !== grp[j]) { const f = grp[j], t = grp[i]; grp.forEach((v, k) => { if (v === f) grp[k] = t; }); } }));
  out.forEach((r, i) => { size[grp[i]] = (size[grp[i]] || 0) + (r[2] - r[0]) * (r[3] - r[1]); });
  const top = Object.keys(size).sort((a, b) => size[b] - size[a])[0];
  return out.filter((_, i) => String(grp[i]) === top);
}
