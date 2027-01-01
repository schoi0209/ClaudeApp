// The seven drawings and the A3 sheet, recorded as simple shapes in millimetres (y up). render.js turns them into SVG, PNG or PDF.
import * as G from './geom.js';
import { HOURS, hhmm, patches, sun } from './model.js';

const INK = '#1E1C1A', GREY = '#5F5A54', ACC = '#D94E27', LINE = '#C8BEAA', BG = '#F4EFE6';
const ZONE = { shared: '#E9AC52', private: '#86A0B6', service: '#BDB2A5', outdoor: '#A9BE94' };
const HOURC = ['#F9DC8C', '#F8CB66', '#F6B84B', '#F3A23C', '#EF8A35', '#E87030', '#DC552B'];
const SHADC = ['#2F6EA5', '#4C86B5', '#6E9EC4', '#97A9BF', '#BC93B0', '#B96F9B', '#A34B82'];
const CW = 95.25, CH = 124, TOP = 113, LOW = 27, PT = .3528;
export const CREDIT = 'Made by Sunny Apps';
export const NOTE = "Indicative drawings for illustration only. Sun is modelled from the plan with assumed ceiling and window heights; it includes the home's own walls and the slab above, not neighbouring buildings. Not a substitute for a solar access study, survey or approval drawings.";
const SMALL = ['storage', 'laundry'];

let measure = (t, size, bold) => t.length * size * PT * (bold ? .58 : .54);
/** fn(text, sizePt, bold) -> width in mm */
export const setMeasure = (fn) => { measure = fn; };

class Cell {
  constructor(ops, ox, oy, k = 1) { Object.assign(this, { ops, ox, oy, k }); }
  q(p) { return [p[0] * this.k + this.ox, p[1] * this.k + this.oy]; }
  add(o) { o.z ??= 5; this.ops.push(o); }
  text(x, y, t, size = 7, { b = false, c = INK, ha = 'left', va = 'base', rot = 0, z = 9 } = {}) {
    const ls = String(t).split('\n'), lead = size * PT * 1.22;
    ls.forEach((s, i) => {
      let dy = -i * lead;
      if (va === 'mid') dy += (ls.length - 1) * lead / 2 - size * PT * .36;
      const a = rot * Math.PI / 180;
      this.add({ t: 'text', p: this.q([x - Math.sin(a) * dy, y + Math.cos(a) * dy]), s, size: size * this.k, b, c, ha, rot, z });
    });
  }
  line(pts, c = INK, lw = .5, { dash, z = 5, round } = {}) { this.add({ t: 'line', pts: pts.map((p) => this.q(p)), c, lw: lw * PT * this.k, dash: dash?.map((d) => d * lw * PT * this.k), round, z }); }
  poly(g, fc, { ec, lw = 0, a = 1, z = 3 } = {}) {
    const rings = Array.isArray(g) ? [g] : G.rings(g);
    if (rings.length) this.add({ t: 'path', rings: rings.map((r) => r.map((p) => this.q(p))), fc, ec, lw: lw * PT * this.k, a, z });
  }
  rect(x0, y0, x1, y1, fc, o) { this.poly([[x0, y0], [x1, y0], [x1, y1], [x0, y1]], fc, o); }
  dot(x, y, r, fc, o) { this.poly(Array.from({ length: 40 }, (_, i) => [x + r * Math.cos(i * Math.PI / 20), y + r * Math.sin(i * Math.PI / 20)]), fc, o); }
}
export function wrap(t, size, w, b) {
  const out = []; let cur = '';
  for (const word of String(t).split(/\s+/)) {
    if (cur && measure(cur + ' ' + word, size, b) > w) { out.push(cur); cur = word; } else cur = (cur + ' ' + word).trim();
  }
  return [...out, cur];
}
function para(c, x, y, t, size, w, { c: col = GREY, b = false, lead = 1.32, max = 99 } = {}) {
  for (const ln of wrap(t, size, w, b).slice(0, max)) { c.text(x, y, ln, size, { b, c: col }); y -= size * PT * lead; }
  return y;
}
/** Shrinks text to fit a width. */
const fit = (t, size, w, b) => Math.min(size, size * w / Math.max(...String(t).split('\n').map((s) => measure(s, size, b)), .01));

class Plan {
  constructor(c, M, x, y, k) { Object.assign(this, { c, M, x, y, k }); }
  p(q) { return [(q[0] - this.M.x0) * this.k + this.x, (q[1] - this.M.y0) * this.k + this.y]; }
  poly(g, fc, o) { const r = Array.isArray(g) ? [g] : G.rings(g); if (r.length) this.c.add({ t: 'path', rings: r.map((a) => a.map((p) => this.c.q(this.p(p)))), fc, ec: o?.ec, lw: (o?.lw || 0) * PT * this.c.k, a: o?.a ?? 1, z: o?.z ?? 3 }); }
  rect(r, fc, o) { this.poly([[r[0], r[1]], [r[2], r[1]], [r[2], r[3]], [r[0], r[3]]], fc, o); }
  line(pts, ...o) { this.c.line(pts.map((p) => this.p(p)), ...o); }
  base({ floor = 'white', doors = false, z = 4 } = {}) {
    const { M } = this;
    if (floor) {
      for (const r of M.rooms) this.poly(G.buffer(r.g, .06), floor, { z: 1 });
      for (const d of M.doors) this.rect(d.gap, floor, { z: 1 });
    }
    if (M.balArea) this.poly(M.bal, 'none', { ec: GREY, lw: .5, z: z - .5 });
    this.poly(M.wall, INK, { ec: INK, lw: .1, z });
    for (const w of M.win) {
      const [x0, y0, x1, y1] = w.rect;
      this.rect(w.rect, 'white', { ec: GREY, lw: .35, z });
      this.line(x1 - x0 < y1 - y0 ? [[(x0 + x1) / 2, y0], [(x0 + x1) / 2, y1]] : [[x0, (y0 + y1) / 2], [x1, (y0 + y1) / 2]], GREY, .35, { z });
    }
    for (const q of M.cupboards) this.line(q, GREY, .35, { z });
    if (doors) for (const d of M.doors) {
      if (!d.hinge) continue;
      const [h, o, e] = [d.hinge, d.open, d.shut], r = Math.hypot(o[0] - h[0], o[1] - h[1]), a0 = Math.atan2(o[1] - h[1], o[0] - h[0]), a1 = Math.atan2(e[1] - h[1], e[0] - h[0]);
      const da = ((a1 - a0 + Math.PI) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI) - Math.PI;
      this.line([h, o], INK, .6, { z });
      this.line(Array.from({ length: 25 }, (_, i) => [h[0] + r * Math.cos(a0 + da * i / 24), h[1] + r * Math.sin(a0 + da * i / 24)]), GREY, .3, { z });
    }
  }
  labels(size = 5.4, { c: col = INK, skip = [], b = false, bal = true, small = true } = {}) {
    const { M } = this;
    for (const r of M.rooms) {
      if (skip.includes(r.name) || skip.includes(r.kind) || (!small && [...SMALL, 'robe', 'bath', 'ensuite', 'entry', 'hall'].includes(r.kind))) continue;
      const [x, y] = r.at, w = (r.vertical ? r.b[3] - r.b[1] : 2 * Math.min(x - r.b[0], r.b[2] - x)) * this.k - 1;
      let t = r.name;
      if (measure(t, size, b) > w && t.includes(' ')) { const s = t.split(' '), h = Math.ceil(s.length / 2); t = s.slice(0, h).join(' ') + '\n' + s.slice(h).join(' '); }
      const sz = fit(t, size, w, b);
      if (sz < 2.4) continue;
      this.c.text(...this.p([x, y]), t, sz, { b, c: col, ha: 'center', va: 'mid', rot: r.vertical ? 90 : 0 });
    }
    if (bal && M.balLabel) { const b0 = G.bounds(G.largest(M.bal)), vert = b0[2] - b0[0] < 1.6 && b0[3] - b0[1] > b0[2] - b0[0]; this.c.text(...this.p(M.balLabel), 'Balcony', fit('Balcony', size, (vert ? b0[3] - b0[1] : b0[2] - b0[0]) * this.k - 1), { b, c: col, ha: 'center', va: 'mid', rot: vert ? 90 : 0 }); }
  }
}
function north(c, M, x, y, r = 3) {
  const a = M.north * Math.PI / 180, d = [Math.sin(a), Math.cos(a)], n = [d[1], -d[0]], at = (u, v) => [x + d[0] * u * r + n[0] * v * r, y + d[1] * u * r + n[1] * v * r];
  c.dot(x, y, r, 'none', { ec: GREY, lw: .4 });
  c.poly([at(1, 0), at(-.55, .45), at(-.2, 0), at(-.55, -.45)], INK, { z: 6 });
  c.text(...at(1 + 1.9 / r, 0), 'N', 7, { b: true, ha: 'center', va: 'mid' });
}

/** Plan beside its table, or above it when the plan is wide. */
function layout(c, M, side = 49) {
  const a = Math.min(side / M.W, 82 / M.H), b = Math.min(87 / M.W, 47 / M.H);
  if (a >= b * .9) return { plan: new Plan(c, M, 4.5 + (side - M.W * a) / 2, LOW + 2.5 + (82 - M.H * a), a), x: side + 7.5, w: CW - 4 - side - 7.5, y: 107, cols: 1 };
  return { plan: new Plan(c, M, (CW - M.W * b) / 2, TOP - 3 - M.H * b, b), x: 4, w: 41, y: TOP - 3 - M.H * b - 7, cols: 2 };
}
function flow(L, items) {
  let { x, y } = L, col = 0;
  for (const it of items) {
    if (y - it.h < LOW + .5 && col + 1 < L.cols) { col++; x += L.w + 5.25; y = L.y; }
    if (y - it.h < LOW - 1) continue;
    it.draw(x, y, L.w);
    y -= it.h;
  }
  return y;
}

function frame(c, key, no, title, sub, note, S) {
  c.rect(0, 0, CW, CH, '#FBF8F2', { ec: LINE, lw: .5, z: 0 });
  c.text(4, CH - 7, String(no).padStart(2, '0'), 11, { b: true, c: ACC });
  c.text(11.5, CH - 7, title, 11, { b: true });
  c.text(4, CH - 11.2, sub, fit(sub, 6.2, CW - 18), { c: GREY });
  const items = (S.drawings?.[key] || []).filter((i) => i.title || i.text).slice(0, 2);
  let y = LOW - 1;
  if (items.length) {
    c.line([[4, y], [CW - 4, y]], ACC, .9);
    c.text(4, y -= 4, 'Plan strengths', 7.5, { b: true, c: ACC });
    y -= 4;
    const w = (CW - 8 - 4 * (items.length - 1)) / items.length;
    items.forEach((it, i) => {
      const x = 4 + i * (w + 4), yy = para(c, x, y, it.title, 6.8, w, { c: INK, b: true, max: 2 });
      para(c, x, yy - .2, it.text, 6.2, w, { max: 4 });
    });
  }
  c.text(4, 2.2, note, fit(note, 4.9, CW - 8), { c: '#857E75' });
}

// ---------- 1 exploded axonometric ----------
function axono(c, M, no, S) {
  frame(c, 'axono', no, 'Exploded Axonometric', "Floor, walls and ceiling lifted apart · seen from the plan's lower right", `Ceiling ${M.ceil} m, window and door heights are assumed · furniture not shown`, S);
  const dz = Math.max(4.5, .325 * (M.W + M.H)), iso = (x, y, z) => [(x + y) * .866, (y - x) * .5 + z], ring = G.shells(M.outline)[0];
  const ext = ring.flatMap(([x, y]) => [iso(x, y, 0), iso(x, y, 2 * dz + .2)]), xs = ext.map((e) => e[0]), ys = ext.map((e) => e[1]);
  const [ax, bx, ay, by] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)], k = Math.min((CW - 24) / (bx - ax), (TOP - LOW - 5) / (by - ay));
  const ox = 18 + (CW - 20 - (bx - ax) * k) / 2 - ax * k, oy = LOW + 2.5 + (TOP - LOW - 5 - (by - ay) * k) / 2 - ay * k;
  const q = (x, y, z) => { const p = iso(x, y, z); return [p[0] * k + ox, p[1] * k + oy]; };
  const flat = (g, z, fc, o) => { const r = (Array.isArray(g) ? [g] : G.rings(g)).map((a) => a.map(([x, y]) => c.q(q(x, y, z)))); if (r.length) c.add({ t: 'path', rings: r, fc, ec: o.ec, lw: (o.lw || 0) * PT * c.k, a: o.a ?? 1, z: o.z }); };
  flat(ring, 0, '#E6DED0', { ec: INK, lw: .4, z: 1 });
  for (const r of M.rooms) flat(G.buffer(r.g, .05), 0, ZONE[r.zone], { ec: 'white', lw: .35, z: 2 });
  flat(M.bal, 0, ZONE.outdoor, { ec: 'white', lw: .35, z: 2 });
  ring.slice(1).forEach(([x, y]) => c.line([q(x, y, 0), q(x, y, 2 * dz)], '#A79E90', .3, { dash: [3, 3], z: 1.5 }));
  const B = [...M.walls.map((r) => [r, [[0, M.ceil, 'wall']]]),
    ...M.win.map((w) => [w.gap || w.rect, [[0, w.sill, 'wall'], [w.sill, w.head, 'glass'], [w.head, M.ceil, 'wall']]]),
    ...M.doors.map((d) => [d.gap, [[2.1, M.ceil, 'wall']]])];
  order(B.map((b) => b[0])).forEach((i, n) => {
    const [[x0, y0, x1, y1], ps] = B[i], z = 3 + n * .001;
    for (const [z0, z1, kind] of ps) {
      if (z1 - z0 < .01) continue;
      const wall = kind === 'wall', [f1, f2] = wall ? ['#E9E3D8', '#CFC6B7'] : ['#BFD9E6', '#A5C6D8'], a = z0 + dz, b = z1 + dz, al = wall ? 1 : .75, tp = z1 === M.ceil ? INK : f1;
      c.poly([q(x1, y0, a), q(x1, y1, a), q(x1, y1, b), q(x1, y0, b)], f1, { ec: f1, lw: .15, a: al, z });
      c.poly([q(x0, y0, a), q(x1, y0, a), q(x1, y0, b), q(x0, y0, b)], f2, { ec: f2, lw: .15, a: al, z });
      c.poly([q(x0, y0, b), q(x1, y0, b), q(x1, y1, b), q(x0, y1, b)], tp, { ec: tp, lw: .15, z });
    }
  });
  flat(ring, 2 * dz, 'white', { ec: INK, lw: .6, a: .38, z: 6 });
  for (const r of M.rooms) flat(r.g, 2 * dz, 'none', { ec: '#A79E90', lw: .25, z: 6 });
  const l = ring.reduce((a, b) => (b[0] + b[1] < a[0] + a[1] ? b : a));
  for (const [z, t] of [[0, 'Floor\nzone colours'], [dz + M.ceil / 2, `Walls\n${M.ceil} m`], [2 * dz, 'Ceiling']]) { const p = q(...l, z); c.text(p[0] - 2, p[1], t, 6.2, { c: GREY, ha: 'right', va: 'mid' }); }
  for (const r of M.rooms) {
    if (!['living', 'kitchen', 'master', 'bed', 'study', 'other'].includes(r.kind)) continue;
    const t = r.name.replace('Master Bedroom', 'Master').replace('Bedroom', 'Bed').replace(/^Living.*/, 'Living');
    c.text(...q(...r.at, 0), t, fit(t, 5.2, Math.min(r.b[2] - r.b[0], r.b[3] - r.b[1]) * 1.5 * k, true), { b: true, ha: 'center', va: 'mid', z: 2.5 });
  }
  [['shared', 'Shared'], ['private', 'Private'], ['service', 'Service'], ...(M.balArea ? [['outdoor', 'Balcony']] : [])].forEach(([z, t], i) => { const y = TOP - 4 - i * 3.8; c.rect(4, y - .4, 6.4, y + 2, ZONE[z], { z: 7 }); c.text(7.6, y, t, 6.2); });
}
/** Back-to-front order of boxes seen from the lower right. */
function order(R) {
  const n = R.length, next = R.map(() => []), deg = Array(n).fill(0), e = .004;
  R.forEach((a, i) => R.forEach((b, j) => {
    if (i === j || a[0] + a[1] >= b[2] + b[3] - 1e-6 || b[0] + b[1] >= a[2] + a[3] - 1e-6) return;
    if ((a[2] <= b[0] + e || a[1] >= b[3] - e) && !(b[2] <= a[0] + e || b[1] >= a[3] - e)) { next[i].push(j); deg[j]++; }
  }));
  const out = [], left = new Set(R.keys()), key = (i) => R[i][0] - R[i][3];
  while (left.size) {
    let free = [...left].filter((i) => deg[i] === 0);
    if (!free.length) free = [[...left].sort((a, b) => key(a) - key(b))[0]];
    for (const i of free) { left.delete(i); out.push(i); for (const j of next[i]) deg[j]--; }
  }
  return out;
}

// ---------- 2 section ----------
function section(c, M, no, S) {
  const X = M.cut, names = X.rooms.filter((r) => !r.out).map((r) => r.name), ax = X.vert ? 'x' : 'y', off = X.at - (X.vert ? M.x0 : M.y0);
  frame(c, 'section', no, 'Section', names.length ? `Cut through ${names.join(', ')} (${ax} = ${off.toFixed(1)} m)` : `Cut at ${ax} = ${off.toFixed(1)} m`,
    `Floor-to-floor ${M.ftf} m, ceiling ${M.ceil} m${X.w ? `, window ${X.w.sill}–${X.w.head} m` : ''} assumed · schematic · solar noon`, S);
  const k = Math.min(84 / X.len, 44 / (2 * M.ftf + M.ceil)), x0 = (CW - X.len * k) / 2, z0 = 64.5 + M.ftf * k, fx = (s) => x0 + s * k, fz = (z) => z0 + z * k;
  const bx = (s, a, b, fc, o) => c.rect(fx(s[0]), fz(a), fx(s[1]), fz(b), fc, o);
  for (const s of X.slab) {
    for (const z of [0, M.ftf]) bx(s, z - (M.ftf - M.ceil), z, INK, { z: 4 });
    bx(s, M.ftf + M.ceil, M.ftf + M.ceil + .12, LINE); bx(s, -M.ftf, -M.ftf + .12, LINE);
    for (const e of s) c.line([[fx(e), fz(-M.ftf)], [fx(e), fz(M.ftf + M.ceil)]], LINE, .4, { z: 2 });
  }
  const last = X.slab.at(-1)?.[1] ?? X.len;
  c.text(fx(last) - 1, fz(M.ftf + M.ceil) - 2.6, 'Level above', 5.6, { c: GREY, ha: 'right' });
  c.text(fx(last) - 1, fz(-M.ftf) + 1.6, 'Level below', 5.6, { c: GREY, ha: 'right' });
  for (const r of X.rooms) bx(r.s, 0, M.ceil, r.out ? '#EEF2E8' : 'white', { z: 1 });
  for (const s of X.walls) bx(s, 0, M.ceil, INK, { z: 4 });
  for (const s of X.doors) { bx(s, 2.1, M.ceil, INK, { z: 4 }); bx(s, 0, 2.1, 'white', { z: 1 }); }
  for (const { w, s } of X.glass) { bx(s, 0, w.sill, INK, { z: 4 }); bx(s, w.head, M.ceil, INK, { z: 4 }); bx(s, w.sill, w.head, '#BFD9E6', { ec: GREY, lw: .3, z: 4 }); }
  for (const [se, col, a] of [['winter', '#F3A23C', .5], ['summer', '#DC552B', .6]]) {
    const s = X.sun[se];
    if (!s || !s.far) continue;
    const e = s.edge, wallAt = X.from + X.run, beam = [[e, X.w.sill], [e, s.top], [e + s.top / s.t, 0], [e + s.near, 0]].map(([u, v]) => [u, v]);
    const g = G.intersection(G.poly(s.near < 1e-6 ? [beam[0], beam[1], beam[2]] : beam), G.box(0, 0, wallAt, M.ceil));
    for (const r of G.rings(g)) c.poly(r.map(([u, v]) => [fx(u), fz(v)]), col, { a, z: 2 });
    if (se === 'winter') { const L = Math.min(1.1, (x0 - 1.5) / k + e); if (L > .1) c.line([[fx(e), fz(s.top)], [fx(e - L), fz(s.top + L * s.t)]], col, 1, { dash: [3, 1.5] }); }
  }
  // a person for scale, in the widest room away from the window
  const inn = X.rooms.filter((r) => !r.out), big = [...inn].sort((a, b) => (b.s[1] - b.s[0]) - (a.s[1] - a.s[0]))[0];
  const man = big && big.s[1] - big.s[0] > 2.4;
  for (const r of X.rooms) { const e = r === big && man ? r.s[1] - .9 : r.s[1], w = (e - r.s[0]) * k - 1, sz = fit(r.name, 7, w, true); if (sz > 3) c.text((fx(r.s[0]) + fx(e)) / 2, fz(1.15), r.name, sz, { b: true, ha: 'center' }); }
  if (man) {
    const px = fx(big.s[1] - .55);
    c.dot(px, fz(1.58), .13 * k, INK, { z: 6 });
    c.rect(px - .2 * k, fz(.75), px + .2 * k, fz(1.42), INK, { z: 6 });
    for (const s of [-.09, .09]) c.rect(px + (s - .07) * k, fz(0), px + (s + .07) * k, fz(.78), INK, { z: 6 });
    c.text(px, fz(1.9), '1.7 m', 5, { c: GREY, ha: 'center' });
  }
  c.text(fx(0), fz(-(M.ftf - M.ceil)) - 3.4, X.ends[0], 7, { b: true });
  c.text(fx(X.len), fz(-(M.ftf - M.ceil)) - 3.4, X.ends[1], 7, { b: true, ha: 'right' });
  if (inn.length) {
    const a = inn[0].s[0], b = inn.at(-1).s[1], y = fz(-M.ftf * .62);
    c.line([[fx(a), y], [fx(b), y]], ACC, .7);
    for (const e of [a, b]) c.line([[fx(e), y - .9], [fx(e), y + .9]], ACC, .7);
    c.text((fx(a) + fx(b)) / 2, y + 1.2, `${(b - a).toFixed(1)} m inside, end to end`, 6.6, { b: true, c: ACC, ha: 'center' });
  }
  const kk = Math.min(33 / M.W, 31 / M.H), p = new Plan(c, M, 4.5 + (33 - M.W * kk) / 2, LOW + 2 + (31 - M.H * kk) / 2, kk);
  p.base();
  p.line(X.vert ? [[X.at, M.y0 - .8], [X.at, M.y1 + .8]] : [[M.x0 - .8, X.at], [M.x1 + .8, X.at]], ACC, 1, { dash: [4, 2], z: 7 });
  north(c, M, CW - 8, CH - 9);
  let y = 54;
  for (const [se, col] of [['winter', '#F3A23C'], ['summer', '#DC552B']]) {
    const s = X.sun[se];
    c.rect(42, y - .4, 45, y + 2, col, { a: .75 });
    c.text(47, y, `${se === 'winter' ? 'Winter' : 'Summer'} noon, ${M[se + 'Day']}`, 7, { b: true });
    if (s) c.text(47, y - 3.6, `Sun altitude ${s.alt.toFixed(1)}°`, 6.4, { c: GREY });
    c.text(47, y - (s ? 7 : 3.6), !s ? 'No direct noon sun on this side' : s.far < .05 ? 'Shaded at the window' : s.near >= .5 ? `Reaches ${s.near.toFixed(1)}–${s.far.toFixed(1)} m in from the glass` : `Reaches ${s.far.toFixed(1)} m in from the glass`, 6.4, { c: GREY });
    y -= 14;
  }
}

// ---------- 3 sun ----------
function sunplan(c, M, no, S) {
  const noon = Math.max(0, sun(M, 12).alt), { mins, span, rows } = M.winter, hm = (m) => `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`;
  frame(c, 'sun', no, 'Winter Sun', `${M.m.city ? M.m.city + ' ' : ''}${Math.abs(M.lat).toFixed(2)}°${M.south ? 'S' : 'N'} · ${M.winterDay}, the shortest day · noon altitude ${noon.toFixed(1)}°`,
    'Solar time · own walls, columns and slab above included · neighbouring buildings not modelled', S);
  const L = layout(c, M), p = L.plan;
  p.base();
  HOURS.forEach((h, i) => p.poly(patches(M, h), HOURC[i], { a: .62, z: 2 }));
  p.labels(5.4);
  north(c, M, CW - 8, CH - 9);
  const items = [{ h: 9.6, draw: (x, y) => { c.text(x, y, 'Direct sun by room', 7.6, { b: true }); c.text(x, y - 3.6, 'out of 8 hours, 8am–4pm', 5.8, { c: GREY }); } }];
  for (const r of rows.slice(0, 7)) items.push({ h: 7.6, draw: (x, y, w) => {
    c.text(x, y, r, fit(r, 6.6, w - 14, true), { b: true });
    c.text(x + w, y, hm(mins[r]), 6.6, { b: true, c: ACC, ha: 'right' });
    c.rect(x, y - 2.9, x + w, y - 1.3, '#E9E1D3');
    if (mins[r]) { const [a, b] = span[r].map((v) => (v - 8) / 8); c.rect(x + a * w, y - 2.9, x + b * w, y - 1.3, HOURC[4], { z: 4 }); }
  } });
  if (!rows.length) items.push({ h: 7, draw: (x, y, w) => para(c, x, y, 'No windows are marked on this plan.', 6, w) });
  items.push({ h: 10.5, draw: (x, y, w) => {
    c.text(x, y, 'Sun on floor', 5.8, { b: true });
    HOURS.forEach((h, i) => { c.rect(x + i * w / 7, y - 3.6, x + (i + .9) * w / 7, y - 1.6, HOURC[i], { z: 4 }); if (i % 3 === 0) c.text(x + (i + .45) * w / 7, y - 6.2, hhmm(h), 5.2, { c: GREY, ha: 'center' }); });
  } });
  items.push({ h: 6, draw: (x, y, w) => para(c, x, y, "Counted when at least 0.5 m² of a room's glass is in direct sun.", 5.6, w) });
  flow(L, items);
}

// ---------- 4 shadow ----------
function shadow(c, M, no, S) {
  const n = M.m.storeys || 1;
  frame(c, 'shadow', no, 'Shadows', `${M.winterDay}, 9am–3pm · this home alone as one ${M.ftf} m storey`, 'Solar time · flat ground · no other buildings · length = height ÷ tan(sun altitude)', S);
  const b = G.bounds(G.union(M.shadow.map((s) => s.g))), side = Math.min(55 / (b[2] - b[0]), 80 / (b[3] - b[1])), stack = Math.min(87 / (b[2] - b[0]), 46 / (b[3] - b[1])), st = stack * .9 > side;
  const k = st ? stack : side, w = (b[2] - b[0]) * k, h = (b[3] - b[1]) * k, x0 = st ? (CW - w) / 2 : 4 + (55 - w) / 2, y0 = st ? TOP - 3 - h : LOW + 3 + (80 - h) / 2;
  const p = new Plan(c, M, x0 + (M.x0 - b[0]) * k, y0 + (M.y0 - b[1]) * k, k);
  M.shadow.forEach((s, i) => p.poly(s.g, SHADC[i], { a: .27, z: 1 }));
  p.poly(M.outline, 'white', { z: 1.5 });
  p.base();
  p.labels(4.6, { small: false });
  for (const s of M.shadow) if ([9, 12, 15].includes(s.h) && s.L) {
    const c0 = G.centroid(M.outline), ring = G.shells(M.outline)[0], far = ring.map((q) => [q[0] + s.v[0], q[1] + s.v[1]]).reduce((a, q) => ((q[0] - c0[0]) * s.v[0] + (q[1] - c0[1]) * s.v[1] > (a[0] - c0[0]) * s.v[0] + (a[1] - c0[1]) * s.v[1] ? q : a));
    const q = p.p([far[0] + (c0[0] - far[0]) * .12, far[1] + (c0[1] - far[1]) * .05]);
    c.text(q[0], q[1], hhmm(s.h), 6.6, { b: true, c: s.h < 15 ? '#1F4E79' : '#7A2D60', ha: 'center', va: 'mid' });
  }
  north(c, M, CW - 8, CH - 9);
  const L = st ? { x: 4, w: 41, y: TOP - 3 - h - 6, cols: 2 } : { x: 63, w: CW - 67, y: 107, cols: 1 };
  const items = [{ h: 5.2, draw: (x, y, w0) => { ['Time', 'Sun', 'Shadow'].forEach((t, i) => c.text([x, x + w0 * .55, x + w0][i], y, t, 6.2, { b: true, c: GREY, ha: i ? 'right' : 'left' })); c.line([[x, y - 1.6], [x + w0, y - 1.6]], LINE, .5); } }];
  M.shadow.forEach((s, i) => items.push({ h: 4.2, draw: (x, y, w0) => { c.text(x, y, hhmm(s.h), 6.6, { b: true, c: SHADC[i] }); c.text(x + w0 * .55, y, `${s.alt.toFixed(1)}°`, 6.6, { ha: 'right' }); c.text(x + w0, y, s.L ? `${s.L.toFixed(1)} m` : '–', 6.6, { ha: 'right' }); } }));
  const noon = M.shadow[3];
  if (n > 1 && noon.L) items.push({ h: 12, draw: (x, y, w0) => { const y1 = para(c, x, y - 1.5, `For scale, ${[8, 11, 18].includes(n) || (n >= 80 && n < 90) ? 'an' : 'a'} ${n}-storey block (${(n * M.ftf).toFixed(0)} m)`, 6, w0); c.text(x, y1 - 1.6, `Noon shadow ${(n * noon.L).toFixed(0)} m`, 7.2, { b: true, c: ACC }); } });
  flow(L, items);
}

// ---------- 5 circulation ----------
function route(c, M, no, S) {
  frame(c, 'route', no, 'Circulation', 'Shortest walking path, keeping 20 cm off the walls', 'Between room centres, loose furniture ignored · one step = 65 cm', S);
  const L = layout(c, M), p = L.plan, cols = [ACC, '#2B6CB0', '#2F9E6B', '#8E4FA8'];
  p.base({ doors: true });
  for (const q of M.fixed) p.rect(q, '#EFE9DE', { ec: GREY, lw: .3 });
  p.labels(5, { c: '#6F685F' });
  const items = [];
  M.trips.slice(0, 4).forEach((t, i) => {
    const col = cols[i], off = (i - 1.5) * .09, q = t.path.map((u) => p.p([u[0] + off, u[1] + off])), e = q.at(-1), f = q.at(-2), l = Math.hypot(e[0] - f[0], e[1] - f[1]) || 1, d = [(e[0] - f[0]) / l, (e[1] - f[1]) / l], n = [-d[1], d[0]];
    c.line(q, col, 1.5, { z: 7, round: true });
    c.dot(...q[0], .8, 'white', { ec: col, lw: .8, z: 8 });
    c.poly([[e[0] + d[0] * 1.6, e[1] + d[1] * 1.6], ...[1, -1].map((s) => [e[0] - d[0] * .8 + s * n[0] * 1.1, e[1] - d[1] * .8 + s * n[1] * 1.1])], col, { z: 8 });
    items.push({ h: 13.6, draw: (x, y, w) => {
      c.text(x, y, `${t.from} →`, fit(t.from + ' →', 6.6, w - 15, true), { b: true, c: col }); c.text(x, y - 3.4, t.to, fit(t.to, 6.6, w - 15, true), { b: true, c: col });
      c.text(x + w, y - 1.8, `${t.len.toFixed(1)} m`, 9, { b: true, ha: 'right' });
      const s = `about ${Math.round(t.len / .65)} steps · ${t.why}`; c.text(x, y - 7, s, fit(s, 5.7, w), { c: GREY });
    } });
  });
  if (!items.length) items.push({ h: 12, draw: (x, y, w) => para(c, x, y, 'Mark the doors on the plan, including the front door, to see the walking paths.', 6, w) });
  flow(L, items);
  north(c, M, CW - 8, CH - 9);
}

// ---------- 6 zones ----------
function zones(c, M, no, S) {
  const d = M.m.declared?.internal;
  frame(c, 'zones', no, 'Zones', 'Where you gather, where you rest', 'Clear floor area inside the walls · rooms grouped by use' + (d ? ` · plan states ${d} m² internal including inner walls` : ''), S);
  const L = layout(c, M), p = L.plan;
  p.base();
  for (const r of M.rooms) p.poly(r.g, ZONE[r.zone], { z: 2 });
  p.poly(M.bal, ZONE.outdoor, { z: 2 });
  for (const q of M.doors) p.rect(q.gap, ZONE.service, { z: 1.5 });
  p.labels(5.4);
  const items = [];
  for (const [z, t] of [['shared', 'Shared'], ['private', 'Private'], ['service', 'Service']]) {
    const rs = M.rooms.filter((r) => r.zone === z), a = rs.reduce((s, r) => s + r.area, 0), st = rs.filter((r) => r.kind === 'storage');
    if (!rs.length) continue;
    const names = [...rs.filter((r) => r.kind !== 'storage').map((r) => (r.name === 'LY' ? 'Laundry' : r.name)), ...(st.length ? [st.length > 1 ? `Storage ×${st.length}` : 'Storage'] : [])].join(', ');
    const w = L.w - 11, n = wrap(names, 5.9, w).length;
    items.push({ h: Math.max(3.6 + n * 2.75, 8) + 3.2, draw: (x, y, W) => {
      c.rect(x, y - .5, x + 3, y + 2.4, ZONE[z]); c.text(x + 4.5, y, t, 7.4, { b: true });
      c.text(x + W, y, `${a.toFixed(1)} m²`, 7.4, { b: true, ha: 'right' }); c.text(x + W, y - 3.6, `${Math.round(100 * a / M.total)}%`, 6.4, { b: true, c: ACC, ha: 'right' });
      para(c, x + 4.5, y - 3.6, names, 5.9, w);
    } });
  }
  items.push({ h: 7, draw: (x, y, W) => { c.line([[x, y + 3.4], [x + W, y + 3.4]], LINE, .6); c.text(x + 4.5, y - .8, 'Total indoors', 7, { b: true }); c.text(x + W, y - .8, `${M.total.toFixed(1)} m²`, 7.4, { b: true, ha: 'right' }); } });
  if (M.balArea) items.push({ h: 5, draw: (x, y, W) => { c.rect(x, y - .5, x + 3, y + 2.4, ZONE.outdoor); c.text(x + 4.5, y, 'Balcony', 7, { b: true }); c.text(x + W, y, `${M.balArea.toFixed(1)} m²`, 7.4, { b: true, ha: 'right' }); } });
  flow(L, items);
  north(c, M, CW - 8, CH - 9);
}

// ---------- 7 poche ----------
function poche(c, M, no, S) {
  frame(c, 'poche', no, 'Poché', 'Walls only: black is structure, white is living space', 'Walls and columns as marked on the plan · windows as thin lines', S);
  const k = Math.min(66 / M.W, 82 / M.H), p = new Plan(c, M, 25 + (66 - M.W * k) / 2, LOW + 2.5 + (82 - M.H * k) / 2, k);
  p.base({ doors: true });
  p.poly(M.bal, 'white', { z: 1 });
  c.text(4.5, 107, 'Wall area', 6.2, { c: GREY });
  c.text(4.5, 102, `${G.area(M.wall).toFixed(1)} m²`, 9.5, { b: true });
  para(c, 4.5, 98, 'including columns and boundary walls', 5.7, 17);
  north(c, M, CW - 8, CH - 9);
  const r = M.living;
  if (r) {
    const [x0, y0, x1, y1] = r.b, w = x1 - x0, h = y1 - y0, y = y0 + h * .22, x = x1 - w * .24;
    p.line([[x0, y], [x1, y]], ACC, .7, { z: 6 });
    c.text(...((q) => [q[0], q[1] + .8])(p.p([x0 + w * .38, y])), `${w.toFixed(1)} m`, 6.2, { b: true, c: ACC, ha: 'center' });
    p.line([[x, y0], [x, y1]], ACC, .7, { z: 6 });
    c.text(...((q) => [q[0] - 1, q[1]])(p.p([x, y0 + h * .62])), `${h.toFixed(1)} m`, 6.2, { b: true, c: ACC, ha: 'center', rot: 90 });
  }
  const len = M.W > 14 ? 5 : 3, s = Math.min(1, 17 / (len * k)) * len * k;
  const u = s / k >= len - .01 ? len : Math.max(1, Math.floor(s / k)), e = u * k;
  c.line([[4.5, LOW + 4], [4.5 + e, LOW + 4]], INK, 1.4);
  c.text(4.5, LOW + 5.4, '0', 5.6); c.text(4.5 + e, LOW + 5.4, `${u} m`, 5.6, { ha: 'right' });
}

export const DRAW = [['axono', axono, 'Exploded Axonometric'], ['section', section, 'Section'], ['sun', sunplan, 'Winter Sun'], ['shadow', shadow, 'Shadows'], ['route', route, 'Circulation'], ['zones', zones, 'Zones'], ['poche', poche, 'Poché']];
const done = (w, h, ops) => ({ w, h, bg: BG, ops: ops.map((o, i) => [o, i]).sort((a, b) => a[0].z - b[0].z || a[1] - b[1]).map((o) => o[0]) });

/** One drawing on its own page. */
export function single(M, S, key) {
  const i = DRAW.findIndex((d) => d[0] === key), ops = [], k = 2, m = 6, c = new Cell(ops, m, m + 9, k), pg = new Cell(ops, 0, 0);
  DRAW[i][1](c, M, i + 1, S);
  pg.text(CW * k + m, m + 1, CREDIT, 12, { b: true, ha: 'right' });
  pg.text(m, m + 1, M.m.name, 12, { c: GREY });
  return done(CW * k + 2 * m, CH * k + 2 * m + 9, ops);
}
/** The A3 sheet. */
export function sheet(M, S, date = new Date()) {
  const ops = [], pg = new Cell(ops, 12, 0), d = M.m.declared, n = M.beds.length, b = M.baths.length;
  pg.text(0, 278, M.m.name, fit(M.m.name, 27, 390, true), { b: true });
  const bits = [M.m.sub, n && `${n} bed${b ? `, ${b} bath` : ''}`, d?.internal ? `${d.internal} m² internal${d.external ? ` + ${d.external} m² balcony` : ''} (as stated on the plan)` : `${M.total.toFixed(0)} m² clear floor area${M.balArea ? ` + ${M.balArea.toFixed(0)} m² balcony` : ''}`].filter(Boolean).join(' · ');
  pg.text(0, 271.5, bits, fit(bits, 9, 390), { c: GREY });
  const pos = (i) => [12 + (i % 4) * (CW + 5), 14 + (1 - Math.floor(i / 4)) * (CH + 5)];
  DRAW.forEach(([, f], i) => { const o = []; f(new Cell(o, ...pos(i)), M, i + 1, S); ops.push(...done(0, 0, o).ops.map((q) => ({ ...q, z: 20 + i }))); });
  const c = new Cell(ops, ...pos(7)), Y = '#F6B84B';
  c.rect(0, 0, CW, CH, INK, { z: 0 });
  c.text(6, CH - 11, 'Plan strengths', 16, { b: true, c: Y });
  const items = (S.summary || []).filter((i) => i.title || i.text).slice(0, 6);
  const tall = (k) => items.reduce((s, it) => s + (wrap(it.title, 10.6 * k, CW - 17, true).length * 10.6 + wrap(it.text, 8.7 * k, CW - 17).length * 8.7) * k * PT * 1.32 + 5 * k, 0);
  let k = 1, y = CH - 21;
  while (k > .5 && tall(k) > y - 3) k -= .04;
  for (const it of items) {
    c.dot(7, y + 1.3 * k, 1, Y);
    y = para(c, 11, y, it.title, 10.6 * k, CW - 17, { c: 'white', b: true });
    y = para(c, 11, y - .3, it.text, 8.7 * k, CW - 17, { c: '#D8D0C4' }) - 5 * k;
  }
  para(pg, 0, 7.6, `${date.toLocaleDateString('en-AU', { day: '2-digit', month: 'short', year: 'numeric' })} · ${NOTE}`, 6.4, 330, { lead: 1.35 });
  pg.text(396, 5.6, CREDIT, 12, { b: true, ha: 'right' });
  return done(420, 297, ops);
}
