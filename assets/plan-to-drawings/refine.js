// The AI model says what each thing is, to within a few pixels. This lines it up with what is actually drawn: solid walls are
// traced from the picture, openings are fitted between wall ends, and room edges are moved into the walls.
import { traceWalls } from './trace.js';

const area = (rects) => {                                           // of the union, in square pixels
  const xs = [...new Set(rects.flatMap((r) => [r[0], r[2]]))].sort((a, b) => a - b); let s = 0;
  for (let i = 1; i < xs.length; i++) { let y = -Infinity; for (const r of rects.filter((r) => r[0] <= xs[i - 1] && r[2] >= xs[i]).sort((a, b) => a[1] - b[1])) { s += Math.max(0, r[3] - Math.max(y, r[1])) * (xs[i] - xs[i - 1]); y = Math.max(y, r[3]); } }
  return s;
};
const mid = (v) => { const s = [...v].sort((a, b) => a - b), n = s.length >> 1; return s.length % 2 ? s[n] : (s[n - 1] + s[n]) / 2; };
const over = (a0, a1, b0, b1) => Math.min(a1, b1) - Math.max(a0, b0);

/** Metres per pixel, from the best evidence on the plan. how says which. */
export function scaleOf(a, paper) {
  // a stated internal area runs to the inside of the outer walls and counts the partitions, which take about 4.5% of a home
  const rects = a.rooms.flatMap((r) => r.rects), inside = a.fitted ? (area([...rects, ...a.walls]) - area(a.walls)) * 1.045 : area(rects) * .94, byArea = a.meta.internal ? Math.sqrt(a.meta.internal / inside) : null, byRatio = a.ratio && paper ? a.ratio * paper : null;
  const byLine = a.scales.length ? mid(a.scales.map((s) => s.mpp)) : null, near = (p, q) => !p || !q || Math.abs(p / q - 1) < .12;
  if (byLine && (near(byLine, byArea) || near(byLine, byRatio) && byRatio)) return { mpp: byLine, how: 'line', basis: a.scales[0].basis };
  if (byRatio && near(byRatio, byArea)) return { mpp: byRatio, how: 'ratio', basis: `1:${a.ratio}` };
  if (byArea) return { mpp: byArea, how: 'area', basis: `${a.meta.internal} m²` };
  if (byLine || byRatio) return { mpp: byLine || byRatio, how: byLine ? 'line' : 'ratio', basis: byLine ? a.scales[0].basis : `1:${a.ratio}` };
  const w = a.doors.filter((d) => !d.entry).map((d) => Math.max(d.rect[2] - d.rect[0], d.rect[3] - d.rect[1]));
  return w.length ? { mpp: .87 / mid(w), how: 'door', basis: '' } : null;
}

export function refine(a, img, paper) {
  let s = scaleOf(a, paper);
  if (!s) return { ...a, mpp: null, how: null };
  let out = fit(a, img, s.mpp);
  if (s.how === 'area') { s = scaleOf({ ...a, rooms: out.rooms, walls: out.walls, fitted: true }, paper); out = fit(a, img, s.mpp); }       // measured again on the corrected rooms
  return { ...out, mpp: s.mpp, how: s.how, basis: s.basis };
}

function fit(a, img, mpp) {
  const m = 1 / mpp, lum = new Uint8Array(img.width * img.height);
  for (let i = 0; i < lum.length; i++) lum[i] = .3 * img.data[i * 4] + .59 * img.data[i * 4 + 1] + .11 * img.data[i * 4 + 2];
  const openings = [...a.windows, ...a.doors].map((o) => o.rect), inside = (p, r, e) => p[0] > r[0] - e && p[0] < r[2] + e && p[1] > r[1] - e && p[1] < r[3] + e;

  // solid walls: the darkness that finds most of the walls the model saw
  const pts = a.walls.flatMap((r) => { const flat = r[2] - r[0] > r[3] - r[1], n = Math.max(2, Math.ceil((flat ? r[2] - r[0] : r[3] - r[1]) * mpp / .1)); return Array.from({ length: n }, (_, i) => { const t = (i + .5) / n; return flat ? [r[0] + t * (r[2] - r[0]), (r[1] + r[3]) / 2] : [(r[0] + r[2]) / 2, r[1] + t * (r[3] - r[1])]; }); }).filter((p) => !openings.some((o) => inside(p, o, .1 * m)));
  let solid = [], got = 0;
  for (const dark of [110, 160, 200]) {
    const w = traceWalls(img, mpp, { dark }).filter((r) => a.walls.some((q) => over(r[0], r[2], q[0], q[2]) > -.3 * m && over(r[1], r[3], q[1], q[3]) > -.3 * m));
    const c = pts.length ? pts.filter((p) => w.some((r) => inside(p, r, .2 * m))).length / pts.length : w.length ? 1 : 0;
    if (c > got + .12) { solid = w; got = c; }
    if (got > .6) break;
  }
  if (got < .25) solid = [];

  // walls drawn as outlines or too thin to trace: keep the model's, moved onto the nearest ink
  const ink = (x, y) => { const X = Math.round(x), Y = Math.round(y); return X >= 0 && Y >= 0 && X < img.width && Y < img.height && lum[Y * img.width + X] < 170 ? 1 : 0; };
  const thin = [];
  for (const r of a.walls) {
    const flat = r[2] - r[0] > r[3] - r[1], [u, v] = flat ? [0, 1] : [1, 0], t = r[v + 2] - r[v];
    let parts = [[r[u], r[u + 2]]];
    for (const [w, e] of [...solid.map((w) => [w, .15]), ...openings.map((o) => [o, .25])]) if (over(r[v], r[v + 2], w[v], w[v + 2]) > -e * m) parts = parts.flatMap(([p, q]) => (over(p, q, w[u], w[u + 2]) <= 0 ? [[p, q]] : [[p, w[u]], [w[u + 2], q]].filter((k) => k[1] - k[0] > .1 * m)));
    for (const [p, q] of parts) {
      if (q - p < .3 * m) continue;
      // each face of the wall goes to the strongest line near it
      const line = (y) => { let n = 0, hit = 0; for (let k = p; k <= q; k += Math.max(1, .05 * m)) { n++; if ([-1, 0, 1].some((j) => (flat ? ink(k, y + j) : ink(y + j, k)))) hit++; } return hit / n; };
      const face = (y) => { let b = { s: -1 }; for (let d = -.18 * m; d <= .18 * m; d += 1) { const h = line(y + d), sc = h - Math.abs(d) * mpp * .5; if (sc > b.s) b = { s: sc, y: y + d, h }; } return b; };
      let lo = face(r[v]), hi = face(r[v + 2]);
      if (Math.max(lo.h, hi.h) < .6) continue;                      // nothing is drawn there
      if (lo.h < .6 || hi.h < .6 || hi.y - lo.y < .04 * m) { const c = lo.h >= hi.h ? lo : hi, near = lo.h >= .6 && hi.h >= .6; lo = { y: near ? c.y - t / 2 : c === lo ? c.y : c.y - t }; hi = { y: lo.y + t }; }
      const b = [0, 0, 0, 0]; b[u] = p; b[u + 2] = q; b[v] = lo.y; b[v + 2] = hi.y; thin.push(b);
    }
  }
  const walls = [...solid, ...thin];

  // openings: from wall end to wall end, in line with those walls
  const seat = (o) => {
    const r = [...o.rect], flat = r[2] - r[0] >= r[3] - r[1], [u, v] = flat ? [0, 1] : [1, 0], tol = Math.min(.4 * m, (r[u + 2] - r[u]) * .45);
    const line = solid.filter((w) => over(w[v], w[v + 2], r[v], r[v + 2]) > -.12 * m), ends = [];
    for (const [i, k, sgn] of [[u, u + 2, 1], [u + 2, u, -1]]) {
      const c = line.filter((w) => Math.abs(w[k] - r[i]) < tol && sgn * (r[u] + r[u + 2] - w[u] - w[u + 2]) > 0).sort((p, q) => sgn * (q[k] - p[k]) * .5 + Math.abs(p[k] - r[i]) - Math.abs(q[k] - r[i]))[0];
      if (c) { ends.push(c); r[i] = c[k]; }
    }
    if (ends.length) { const lo = Math.max(...ends.map((w) => w[v])), hi = Math.min(...ends.map((w) => w[v + 2])), c = (r[v] + r[v + 2]) / 2; if (hi > lo && (c < lo || c > hi)) { const d = (lo + hi) / 2 - c; r[v] += d; r[v + 2] += d; } }
    return r[u + 2] - r[u] > .3 * m ? { ...o, rect: r } : o;
  };
  const windows = a.windows.map(seat), doors = a.doors.map(seat), stops = [...walls, ...windows.map((w) => w.rect), ...doors.map((d) => d.rect)];

  // room edges: to where they lie in walls for the greatest length, otherwise together with the next room's edge
  const settle = (r) => {
    const q = [...r];
    for (const i of [0, 1, 2, 3]) {
      const v = i % 2, u = 1 - v, L = r[u + 2] - r[u], at = (p) => { let n = 0; const iv = stops.filter((w) => w[v] <= p && w[v + 2] >= p).map((w) => [Math.max(w[u], r[u]), Math.min(w[u + 2], r[u + 2])]).filter((k) => k[1] > k[0]).sort((a, b) => a[0] - b[0]); let e = -Infinity; for (const [a, b] of iv) { n += Math.max(0, b - Math.max(a, e)); e = Math.max(e, b); } return n / L; };
      const c = []; for (let d = -.35 * m; d <= .35 * m; d += Math.max(.5, .01 * m)) c.push([r[i] + d, at(r[i] + d)]);
      const top = Math.max(...c.map((k) => k[1]));
      if (top < .25) continue;
      // the stretch of equally good positions nearest the original edge; its middle is the middle of the wall
      const good = c.map((k) => k[1] >= top - .04), runs = []; good.forEach((g, k) => { if (g && !good[k - 1]) runs.push([k, k]); else if (g) runs.at(-1)[1] = k; });
      const run = runs.sort((p, s) => Math.min(...p.map((k) => Math.abs(c[k][0] - r[i]))) - Math.min(...s.map((k) => Math.abs(c[k][0] - r[i]))))[0];
      q[i] = (c[run[0]][0] + c[run[1]][0]) / 2; q.set ||= []; q.set[i] = true;
    }
    return q;
  };
  const rooms = a.rooms.map((r) => ({ ...r, rects: r.rects.map(settle) })), balcony = a.balcony.map(settle), flatRects = rooms.flatMap((r) => r.rects);
  for (const p of flatRects) for (const i of [0, 1, 2, 3]) for (const q of flatRects) {
    const v = i % 2, u = 1 - v, j = (i + 2) % 4;
    if (p === q || p.set?.[i] || over(p[u], p[u + 2], q[u], q[u + 2]) < .2 * m || Math.abs(p[i] - q[j]) > .35 * m) continue;
    if (q.set?.[j]) p[i] = q[j]; else p[i] = q[j] = (p[i] + q[j]) / 2;
  }
  const clean = (v) => v.map((r) => [...r].map((x) => +x.toFixed(1))).filter((r) => r[2] - r[0] > 1 && r[3] - r[1] > 1);
  return { ...a, walls: clean(walls), rooms: rooms.map((r) => ({ ...r, rects: clean(r.rects) })).filter((r) => r.rects.length), balcony: clean(balcony), windows: windows.map((w) => ({ ...w, rect: clean([w.rect])[0] })), doors: doors.map((d) => ({ ...d, rect: clean([d.rect])[0] })), traced: solid.length };
}
