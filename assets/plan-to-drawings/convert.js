// The editor keeps rectangles in image pixels (y down). The drawings need metres (y up), with openings cut out of the walls.
import * as G from './geom.js';
import { kindOf } from './model.js';

export const blank = () => ({
  v: 1, w: 1600, h: 1100, mpp: null, north: null, walls: [], rooms: [], windows: [], doors: [], balcony: [], fixed: [],
  meta: { name: '', sub: '', city: 'Sydney', lat: -33.87, ceiling: 2.7, floor_to_floor: 3.1, storeys: 1, sill: .9, head: 2.2, internal: null, external: null }, strengths: null,
});
const norm = (r) => [Math.min(r[0], r[2]), Math.min(r[1], r[3]), Math.max(r[0], r[2]), Math.max(r[1], r[3])];
const hit = (a, b, e = 0) => a[0] < b[2] + e && b[0] < a[2] + e && a[1] < b[3] + e && b[1] < a[3] + e;

/** Stretch an opening across the full thickness of the wall it sits in. flat = the wall runs left-right. */
function through(rect, flat, walls) {
  const g = [...rect], [lo, hi] = flat ? [1, 3] : [0, 2], [a, b] = flat ? [0, 2] : [1, 3];
  let t0 = Infinity, t1 = -Infinity;
  for (const w of walls) {
    // only walls in line with the opening: touching it, and running the same way or broken at it
    if (!hit(w, rect, .03) || w[hi] - w[lo] > .7) continue;
    const touchesSide = w[b] <= rect[a] + .03 || w[a] >= rect[b] - .03;
    if (touchesSide && w[hi] - w[lo] > (w[b] - w[a]) && w[b] - w[a] < .35) continue;      // a cross wall butting into the end
    t0 = Math.min(t0, w[lo]); t1 = Math.max(t1, w[hi]);
  }
  if (t0 < Infinity) { g[lo] = Math.min(t0, rect[lo]); g[hi] = Math.max(t1, rect[hi]); if (g[hi] - g[lo] > .75) { g[lo] = rect[lo]; g[hi] = rect[hi]; } }
  return g;
}

export function toPlan(doc) {
  // walls far from every room are strays, such as a key plan in the corner of the page
  const k = doc.mpp, far = 1.5 / (k || 1), near = doc.walls.filter((w) => [...doc.rooms.flatMap((r) => r.rects), ...doc.balcony].some((r) => hit(w, r, far))), all = [...near, ...doc.rooms.flatMap((r) => r.rects), ...doc.balcony];
  if (!k) throw new Error('scale');
  if (!near.length) throw new Error('walls');
  if (!doc.rooms.length) throw new Error('rooms');
  const X0 = Math.min(...all.map((r) => r[0])), Y1 = Math.max(...all.map((r) => r[3]));
  const R = (r) => { const q = norm(r); return [(q[0] - X0) * k, (Y1 - q[3]) * k, (q[2] - X0) * k, (Y1 - q[1]) * k].map((v) => +v.toFixed(4)); };
  const walls = near.map(R).filter((r) => r[2] - r[0] > .01 && r[3] - r[1] > .01), rooms = doc.rooms.map((r) => ({ name: r.name, zone: r.zone, rects: r.rects.map(R) }));
  const roomAt = (p) => rooms.find((r) => r.rects.some((q) => p[0] > q[0] && p[0] < q[2] && p[1] > q[1] && p[1] < q[3]));
  const look = (g, flat, s) => { for (let d = .08; d < .8; d += .08) { const c = [(g[0] + g[2]) / 2, (g[1] + g[3]) / 2], h = (flat ? g[3] - g[1] : g[2] - g[0]) / 2 + d, r = roomAt(flat ? [c[0], c[1] + s * h] : [c[0] + s * h, c[1]]); if (r) return r; } return null; };
  const M = doc.meta;

  const windows = doc.windows.map((w) => {
    const r = R(w.rect), flat = r[2] - r[0] >= r[3] - r[1], gap = through(r, flat, walls), [lo, hi] = flat ? [1, 3] : [0, 2];
    const up = look(gap, flat, 1), dn = look(gap, flat, -1), room = up && dn ? null : up || dn;
    const mid = (gap[lo] + gap[hi]) / 2, t = Math.min(.05, (gap[hi] - gap[lo]) / 2), rect = [...gap];
    if (r[hi] - r[lo] < .16 && r[hi] - r[lo] < gap[hi] - gap[lo] - .02) { rect[lo] = r[lo]; rect[hi] = r[hi]; }      // glass drawn as a thin line: keep its depth in the wall
    else { rect[lo] = mid - t; rect[hi] = mid + t; }
    return { rect, gap, room: room?.name ?? null, door: !!w.door, sill: w.door ? 0 : w.sill ?? M.sill, head: w.head ?? M.head, side: room ? (flat ? (dn ? 'top' : 'bottom') : (dn ? 'right' : 'left')) : null };
  });
  const doors = doc.doors.map((d) => {
    const r = R(d.rect), flat = r[2] - r[0] >= r[3] - r[1], gap = through(r, flat, walls), sw = d.swing || 0;
    const out = { gap, entry: !!d.entry };
    if (!d.open) {
      // four ways to hang a door: which side it opens to, and which end the hinge is
      const [a0, a1, b0, b1] = flat ? [gap[0], gap[2], gap[1], gap[3]] : [gap[1], gap[3], gap[0], gap[2]], L = a1 - a0 - .04;
      const up = look(gap, flat, 1), dn = look(gap, flat, -1), pass = (r) => !r || ['hall', 'entry', 'living', 'kitchen'].includes(kindOf(r.name));
      let pos = (up && !dn) || (up && !pass(up) && pass(dn)) ? 1 : -1;           // opens into the room, not the corridor
      if (sw & 2) pos = -pos;
      const b = pos > 0 ? b1 : b0, h = sw & 1 ? a1 - .02 : a0 + .02, e = sw & 1 ? a0 + .02 : a1 - .02, P = (u, v) => (flat ? [u, v] : [v, u]);
      Object.assign(out, { hinge: P(h, b), open: P(h, b + pos * L), shut: P(e, b) });
    }
    return out;
  });
  const cut = [...windows, ...doors].map((o) => o.gap), solid = walls.flatMap((w) => cut.reduce((q, c) => q.flatMap((r) => G.cutRect(r, c)), [w]));
  return {
    at: [X0, Y1],
    meta: { ...M, name: M.name || 'Floor plan', north_deg: doc.north ?? 0, declared: M.internal ? { internal: M.internal, external: M.external } : undefined, trips: doc.trips, section_x: undefined },
    walls: solid, rooms, windows, doors, fixed: doc.fixed.map(R), balcony: doc.balcony.length ? { rects: doc.balcony.map(R) } : null,
  };
}

/** Opens a plan.json made by the original script (metres, y up). */
export function fromKit(p) {
  const doc = blank(), px = 100, pad = 60, all = [...p.walls, ...p.rooms.flatMap((r) => r.rects), ...(p.balcony ? [p.balcony.rect] : [])];
  const x0 = Math.min(...all.map((r) => r[0])), y1 = Math.max(...all.map((r) => r[3])), x1 = Math.max(...all.map((r) => r[2])), y0 = Math.min(...all.map((r) => r[1]));
  const R = (r) => [(r[0] - x0) * px + pad, (y1 - r[3]) * px + pad, (r[2] - x0) * px + pad, (y1 - r[1]) * px + pad].map((v) => +v.toFixed(2)), m = p.meta || {};
  Object.assign(doc, {
    w: (x1 - x0) * px + 2 * pad, h: (y1 - y0) * px + 2 * pad, mpp: 1 / px, north: m.north_deg ?? 0, walls: p.walls.map(R),
    rooms: p.rooms.map((r) => ({ name: r.name, zone: r.zone, rects: r.rects.map(R) })), windows: p.windows.map((w) => ({ rect: R(w.rect), door: !!w.door, sill: w.sill, head: w.head })),
    doors: p.doors.map((d) => ({ rect: R(d.gap), entry: !!d.entry, swing: swingOf(d) })), balcony: p.balcony ? [R(p.balcony.rect)] : [], fixed: (p.fixed || []).map(R), trips: m.trips,
  });
  for (const k of ['name', 'sub', 'city', 'lat', 'ceiling', 'floor_to_floor', 'storeys']) if (m[k] != null) doc.meta[k] = m[k];
  if (m.declared) Object.assign(doc.meta, { internal: m.declared.internal, external: m.declared.external });
  return doc;
}
function swingOf(d) {
  if (!d.hinge) return 0;
  const g = d.gap, flat = g[2] - g[0] >= g[3] - g[1];
  return d.hinge[flat ? 0 : 1] > (flat ? g[0] + g[2] : g[1] + g[3]) / 2 ? 1 : 0;
}
