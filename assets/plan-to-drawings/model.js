// Turns a plan (rectangles in metres, y up) into everything the drawings need: rooms, sun, routes and plan strengths.
import * as G from './geom.js';

export const HOURS = [9, 10, 11, 12, 13, 14, 15];
const NORMAL = { top: [0, 1], bottom: [0, -1], left: [-1, 0], right: [1, 0] };
const rad = (d) => d * Math.PI / 180, deg = (r) => r * 180 / Math.PI;
const sum = (a) => a.reduce((s, v) => s + v, 0);
export const hhmm = (h) => `${(h - 1) % 12 + 1}${h < 12 ? 'am' : 'pm'}`;
export const COMPASS = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];

/** What kind of room a name means. */
export const kindOf = (n) => {
  const s = n.toLowerCase();
  if (/^(s\d*|ly|st)$/.test(s) || /stor|linen|cupb|laundry|pantry/.test(s)) return /^ly$|laundry/.test(s) ? 'laundry' : 'storage';
  if (/robe|wir|wardrobe/.test(s)) return 'robe';
  if (/ensuite|ens\b/.test(s)) return 'ensuite';
  if (/bath|powder|wc|toilet|shower/.test(s)) return 'bath';
  if (/master|main bed/.test(s)) return 'master';
  if (/bed/.test(s)) return 'bed';
  if (/living|lounge|family|dining/.test(s)) return 'living';
  if (/kitchen/.test(s)) return 'kitchen';
  if (/entry|foyer/.test(s)) return 'entry';
  if (/hall|corridor|passage|stair/.test(s)) return 'hall';
  if (/study|office|mpr|multi|media/.test(s)) return 'study';
  return 'other';
};
export const zoneOf = (n) => ({ living: 'shared', kitchen: 'shared', master: 'private', bed: 'private', robe: 'private', study: 'private' })[kindOf(n)] || (kindOf(n) === 'other' ? 'shared' : 'service');
const SMALL = ['storage', 'laundry'];

export function build(plan) {
  const m = { city: '', lat: -33.87, north_deg: 0, ceiling: 2.7, floor_to_floor: 3.1, storeys: 1, name: 'Floor plan', sub: '', ...plan.meta };
  const M = { m, lat: m.lat, north: m.north_deg, ceil: m.ceiling, ftf: m.floor_to_floor, south: m.lat < 0 };
  M.winterDay = M.south ? '21 June' : '21 December';
  M.summerDay = M.south ? '21 December' : '21 June';

  // walls as rectangles that do not overlap
  M.walls = [];
  for (const w of plan.walls) {
    let q = [w];
    for (const o of M.walls) q = q.flatMap((r) => G.cutRect(r, o));
    M.walls.push(...q);
  }
  M.wall = G.union(M.walls.map((r) => G.box(...r)));
  M.win = plan.windows;
  M.doors = plan.doors;
  M.cupboards = plan.cupboards || [];
  M.fixed = plan.fixed || [];
  M.glass = [...M.win.map((w) => w.rect), ...M.doors.map((d) => d.gap)];
  M.rooms = plan.rooms.map((r) => {
    const g = G.difference(G.union(r.rects.map((q) => G.box(...q))), M.wall);
    return { ...r, kind: kindOf(r.name), zone: r.zone || zoneOf(r.name), g, area: G.area(g) };
  }).filter((r) => r.area > .05);
  M.room = Object.fromEntries(M.rooms.map((r) => [r.name, r]));
  const bal = plan.balcony ? (plan.balcony.rects || [plan.balcony.rect]) : [];
  M.bal = bal.length ? G.difference(G.union(bal.map((q) => G.box(...q))), M.wall) : G.empty();
  M.balArea = G.area(M.bal);
  M.balLabel = plan.balcony?.label || (M.balArea ? labelPoint(G.largest(M.bal)) : null);
  M.slabRects = [...(plan.slab || [...plan.rooms.flatMap((r) => r.rects), ...bal, ...M.glass]), ...M.walls];
  let slab = G.union(M.slabRects.map((r) => G.box(...r)));
  if (!plan.slab) slab = G.buffer(G.buffer(slab, .25), -.25);          // closes the thin joints between rooms and walls
  M.slab = slab;
  M.outline = G.union(G.shells(G.largest(G.buffer(G.buffer(slab, .6), -.6))).slice(0, 1).map(G.poly));      // small steps between columns smoothed out
  [M.x0, M.y0, M.x1, M.y1] = G.bounds(slab);
  M.W = M.x1 - M.x0; M.H = M.y1 - M.y0;
  for (const r of M.rooms) {
    const b = r.b = G.bounds(r.g);
    r.at = r.label || labelPoint(r.g);
    r.vertical ??= b[2] - b[0] < 1.3 && b[3] - b[1] > 2 * (b[2] - b[0]) && !SMALL.includes(r.kind);
  }
  M.total = sum(M.rooms.map((r) => r.area));
  // rooms with no wall between them share light
  const open = (a, b) => G.area(G.intersection(G.buffer(a.g, .03), G.buffer(b.g, .03))) > .045;
  M.rooms.forEach((r, i) => { r.group = i; });
  M.rooms.forEach((a, i) => M.rooms.slice(i + 1).forEach((b) => {
    if (SMALL.includes(a.kind) || SMALL.includes(b.kind) || a.group === b.group || !open(a, b)) return;
    const [to, from] = [a.group, b.group];
    M.rooms.forEach((r) => { if (r.group === from) r.group = to; });
  }));
  M.pick = (...ks) => M.rooms.filter((r) => ks.includes(r.kind)).sort((a, b) => b.area - a.area);
  M.living = M.pick('living')[0] || M.pick('other', 'kitchen')[0] || [...M.rooms].sort((a, b) => b.area - a.area)[0];
  const beds = M.pick('master', 'bed');
  M.master = M.pick('master')[0] || (beds.length > 1 ? beds[0] : null);
  M.beds = beds;
  M.baths = M.pick('bath', 'ensuite');
  M.entry = M.doors.find((d) => d.entry);
  M.compass = (v) => COMPASS[Math.round((((deg(Math.atan2(v[0], v[1])) - M.north) % 360 + 360) % 360) / 22.5) % 16];

  M.winter = sunHours(M);
  M.cut = sectionCut(M, m);
  M.shadow = shadows(M);
  M.trips = routes(M, m.trips);
  return M;
}

function labelPoint(g) {
  const c = G.centroid(g);
  return G.inside(g, c) ? c : G.inner(g);
}

/** Altitude, azimuth and plan direction towards the sun at a solar hour on the solstice. */
export function sun(M, hour, season = 'winter') {
  const dec = rad(23.44 * ((season === 'winter') === M.south ? 1 : -1)), la = rad(M.lat), H = rad(15 * (hour - 12));
  const alt = Math.asin(Math.sin(la) * Math.sin(dec) + Math.cos(la) * Math.cos(dec) * Math.cos(H));
  const e = -Math.cos(dec) * Math.sin(H), n = Math.sin(dec) * Math.cos(la) - Math.cos(dec) * Math.sin(la) * Math.cos(H);
  const az = (deg(Math.atan2(e, n)) + 360) % 360, a = rad(az + M.north);
  return { alt: deg(alt), az, d: [Math.sin(a), Math.cos(a)] };
}

/** Lit height range of each strip of a window, shaded by own walls, glass and the slab above. */
function lit(M, w, s, step = .05) {
  const n = NORMAL[w.side];
  if (!n || s.alt <= 1 || s.d[0] * n[0] + s.d[1] * n[1] <= .02) return [];
  const t = Math.tan(rad(s.alt)), [x0, y0, x1, y1] = w.rect, flat = n[0] === 0;
  const out = flat ? (n[1] > 0 ? y1 : y0) : (n[0] > 0 ? x1 : x0);
  const a = flat ? [x0, out] : [out, y0], L = flat ? x1 - x0 : y1 - y0, k = Math.max(1, Math.round(L / step)), res = [];
  const at = (i) => (flat ? [a[0] + L * i / k, out] : [out, a[1] + L * i / k]);
  for (let i = 0; i < k; i++) {
    const p0 = at(i), p1 = at(i + 1), p = [(p0[0] + p1[0]) / 2 + s.d[0] * .01, (p0[1] + p1[1]) / 2 + s.d[1] * .01];
    const thru = (r) => { const h = G.rayRect(p, s.d, r); return h ? h[1] - h[0] : 0; };
    if (M.walls.some((r) => thru(r) > 1e-6) || sum(M.glass.map(thru)) > .01) continue;
    let ex = 0;
    for (const r of M.slabRects) { const h = G.rayRect(p, s.d, r); if (h) ex = Math.max(ex, h[1]); }
    const top = Math.min(w.head, M.ceil - ex * t);
    if (top > w.sill + .02) res.push([p0, p1, w.sill, top]);
  }
  return res;
}

/** Minutes per room with at least 0.5 m2 of its glass in direct sun, 8am-4pm in 3-minute steps. */
function sunHours(M, need = .5) {
  const mins = {}, span = {};
  for (const r of M.win) if (M.room[r.room]) mins[r.room] = 0;
  for (let i = 0; i < 160; i++) {
    const h = 8 + (i + .5) * .05, s = sun(M, h), a = {};
    for (const w of M.win) for (const [p0, p1, z0, z1] of lit(M, w, s, .1)) a[w.room] = (a[w.room] || 0) + Math.hypot(p1[0] - p0[0], p1[1] - p0[1]) * (z1 - z0);
    for (const r in a) if (a[r] >= need && r in mins) { mins[r] += 3; span[r] = [Math.min(span[r]?.[0] ?? h, h), h]; }
  }
  return { mins, span, rows: Object.keys(mins).sort((a, b) => mins[b] - mins[a]) };
}

/** Sunlight on the floor at one hour. */
export function patches(M, hour, season = 'winter') {
  const s = sun(M, hour, season), t = Math.tan(rad(Math.max(s.alt, .1))), out = [];
  for (const w of M.win) {
    const room = M.room[w.room];
    if (!room) continue;
    const q = [];
    for (const [p0, p1, z0, z1] of lit(M, w, s)) {
      const p = [(p0[0] + p1[0]) / 2, (p0[1] + p1[1]) / 2], back = [-s.d[0], -s.d[1]];
      let far = z1 / t;
      for (const r of M.walls) { const h = G.rayRect([p[0] + back[0] * .01, p[1] + back[1] * .01], back, r); if (h) far = Math.min(far, h[0] + .02); }
      const near = z0 / t;
      if (far <= near) continue;
      const f = (u, l) => [u[0] - s.d[0] * l, u[1] - s.d[1] * l];
      q.push([f(p0, near), f(p1, near), f(p1, far), f(p0, far)]);
    }
    if (!q.length) continue;
    const floor = G.union(M.rooms.filter((r) => r.group === room.group).map((r) => G.buffer(r.g, .01)));
    out.push(G.intersection(G.union(q.map((r) => G.buffer(G.poly(r), .002))), floor));
  }
  return G.union(out);
}

/** Where to cut: through the best sunlit window, along the longest clear run behind it. */
function sectionCut(M, m) {
  const noon = sun(M, 12), cands = M.win.filter((w) => M.room[w.room] && NORMAL[w.side]);
  if (!cands.length) {                       // no window known: cut the long way through the middle
    const vert = M.H >= M.W, mid = m.section_x ?? (vert ? (M.x0 + M.x1) / 2 : (M.y0 + M.y1) / 2);
    return finishCut(M, { vert, at: mid, n: vert ? [0, 1] : [1, 0], w: null });
  }
  const score = (w) => {
    const n = NORMAL[w.side], f = n[0] * noon.d[0] + n[1] * noon.d[1], L = Math.max(w.rect[2] - w.rect[0], w.rect[3] - w.rect[1]);
    return (f > .25 ? 10 * f : 0) + (M.room[w.room] === M.living ? 3 : 0) + Math.min(L, 4) * .5;
  };
  const w = [...cands].sort((a, b) => score(b) - score(a))[0], n = NORMAL[w.side], vert = n[0] === 0;
  const [lo, hi] = vert ? [w.rect[0], w.rect[2]] : [w.rect[1], w.rect[3]];
  let best = null;
  for (let i = 1; i < 20; i++) {
    const at = lo + (hi - lo) * i / 20, p = vert ? [at, n[1] > 0 ? w.rect[1] : w.rect[3]] : [n[0] > 0 ? w.rect[0] : w.rect[2], at];
    const run = clearRun(M, [p[0] - n[0] * .02, p[1] - n[1] * .02], [-n[0], -n[1]]);
    if (!best || run > best.run + .05) best = { at, run };
  }
  let at = best.at;
  if (m.section_x != null && vert && m.section_x > lo && m.section_x < hi) at = m.section_x;
  return finishCut(M, { vert, at, n, w });
}
function clearRun(M, p, d) {
  let run = Infinity;
  for (const r of M.walls) { const h = G.rayRect(p, d, r); if (h) run = Math.min(run, h[0]); }
  if (run === Infinity) run = 0;
  return run;
}
function finishCut(M, c) {
  // s runs from the window side inwards, so the sun always comes from the left of the section
  const sgn = c.vert ? c.n[1] : c.n[0], lo = c.vert ? M.y0 : M.x0, hi = c.vert ? M.y1 : M.x1;
  c.len = hi - lo;
  const S = (v) => (sgn > 0 ? hi - v : v - lo);
  const through = (r) => { const [a0, a1, b0, b1] = c.vert ? [r[0], r[2], r[1], r[3]] : [r[1], r[3], r[0], r[2]]; return c.at > a0 && c.at < a1 ? [S(b0), S(b1)].sort((x, y) => x - y) : null; };
  const all = (rs) => rs.map(through).filter((v) => v && v[1] - v[0] > .02);
  c.walls = all(M.walls);
  c.doors = all(M.doors.map((d) => d.gap));
  c.glass = M.win.map((w) => ({ w, s: through(w.rect) })).filter((q) => q.s);
  const band = (g) => {
    const strip = c.vert ? G.box(c.at - .005, M.y0 - 1, c.at + .005, M.y1 + 1) : G.box(M.x0 - 1, c.at - .005, M.x1 + 1, c.at + .005);
    return G.parts(G.intersection(g, strip)).map((p) => { const b = G.bounds(p); return (c.vert ? [S(b[1]), S(b[3])] : [S(b[0]), S(b[2])]).sort((x, y) => x - y); });
  };
  c.slab = band(M.slab);
  c.rooms = M.rooms.flatMap((r) => band(r.g).filter((s) => s[1] - s[0] > .6).map((s) => ({ name: r.name, s })));
  for (const s of band(M.bal)) if (s[1] - s[0] > .4) c.rooms.push({ name: 'Balcony', s, out: true });
  c.rooms.sort((a, b) => a.s[0] - b.s[0]);
  c.ends = [M.compass(c.n), M.compass([-c.n[0], -c.n[1]])];
  c.sun = {};
  if (c.w) {
    const face = (se) => { const s = sun(M, 12, se); return { ...s, f: s.d[0] * c.n[0] + s.d[1] * c.n[1] }; };
    for (const se of ['winter', 'summer']) {
      const s = face(se);
      if (s.f < .15 || s.alt < 2) continue;
      const t = Math.tan(rad(s.alt)) / s.f;
      // the slab above (balcony over the window, for example) cuts the top of the beam
      const edge = Math.max(...c.glass.filter((g) => g.w === c.w).map((g) => g.s[0]), 0), cover = c.slab.find((b) => b[0] <= edge + .01 && b[1] >= edge), ex = cover ? edge - cover[0] : 0;
      const top = Math.min(c.w.head, M.ceil - ex * t);
      c.sun[se] = { alt: s.alt, t, edge, top, near: c.w.sill / t, far: top > c.w.sill + .02 ? top / t : 0 };
    }
    const g = c.glass.find((q) => q.w === c.w);
    if (g) {
      const next = c.walls.filter((s) => s[0] > g.s[1] - .01).map((s) => s[0]);
      c.run = Math.max(0, (next.length ? Math.min(...next) : c.len) - g.s[1]);
      c.from = g.s[1];
      for (const q of Object.values(c.sun)) q.far = Math.min(q.far, c.run + c.from - q.edge);
    }
  }
  return c;
}

function shadows(M) {
  const foot = M.outline, ring = G.shells(foot)[0] || [];
  return HOURS.map((h) => {
    const s = sun(M, h), L = s.alt > 0 ? M.ftf / Math.tan(rad(s.alt)) : 0, v = [-s.d[0] * L, -s.d[1] * L];
    const sweep = ring.slice(1).map((b, i) => { const a = ring[i]; return G.poly([a, b, [b[0] + v[0], b[1] + v[1]], [a[0] + v[0], a[1] + v[1]]]); }).filter((p) => G.area(p) > 1e-6).map((p) => G.buffer(p, 1e-5));
    return { h, ...s, L, v, g: L && L < 400 ? G.union([foot, G.poly(ring.map((p) => [p[0] + v[0], p[1] + v[1]])), ...sweep]) : foot };
  });
}

/** Shortest walks 20 cm clear of the walls, on a visibility graph. */
function routes(M, want) {
  const free = [...M.rooms.filter((r) => !SMALL.includes(r.kind)).map((r) => r.g), M.bal, ...M.doors.map((d) => G.box(...d.gap)), ...M.win.filter((w) => w.door).map((w) => G.box(...(w.gap || w.rect)))].filter((g) => !g.isEmpty());
  let a = G.union(free.map((g) => G.buffer(g, .02)));
  a = G.difference(G.difference(a, M.wall), G.union(M.fixed.map((r) => G.box(...r))));
  const areas = G.parts(G.buffer(a, -.2));
  const trips = [];
  if (want?.length) for (const [from, to, why] of want) trips.push({ from, to, why });
  else {
    const k = M.pick('kitchen')[0], bath = M.pick('bath')[0], b2 = M.beds.filter((r) => r !== M.master).sort((a, b) => a.name.localeCompare(b.name))[0];
    const bed = b2 || M.master;
    if (M.entry && k) trips.push({ from: 'Entry', to: k.name, why: 'bringing in groceries' });
    if (M.entry && M.master) trips.push({ from: 'Entry', to: M.master.name, why: 'home from work' });
    if (bed && (bath || M.baths[0])) trips.push({ from: bed.name, to: (bath || M.baths[0]).name, why: 'night-time trip' });
    const src = k || M.living;
    if (M.balArea && src) trips.push({ from: src.name, to: 'Balcony', why: 'taking dinner outside' });
    if (M.entry && M.living && trips.length < 4) trips.push({ from: 'Entry', to: M.living.name, why: 'welcoming guests' });
  }
  const spot = (n) => {
    if (n === 'Entry' && M.entry) return [entryPoint(M)];
    if (n === 'Balcony') return around(M.balLabel);
    const r = M.room[n];
    return r ? around(r.at) : [];
  };
  const around = (p) => [-.5, .5].map((o) => [p[0], p[1] + o]);
  const out = [];
  for (const t of trips) {
    let best = null;
    for (const A of spot(t.from)) for (const B of spot(t.to)) for (const ar of areas) {
      const near = (p) => { const q = G.nearest(ar, p); return Math.hypot(q[0] - p[0], q[1] - p[1]) < 1.3 ? q : null; };
      const p = near(A), q = near(B);
      if (!p || !q) continue;
      const r = walk(ar, p, q);
      if (r && (!best || r.len < best.len)) best = r;
    }
    if (best) out.push({ ...t, ...best });
  }
  return out;
}
export function entryPoint(M) {
  const g = M.entry.gap, c = [(g[0] + g[2]) / 2, (g[1] + g[3]) / 2], flat = g[2] - g[0] > g[3] - g[1], h = (flat ? g[3] - g[1] : g[2] - g[0]) / 2 + .3;
  const at = (s) => (flat ? [c[0], c[1] + s * h] : [c[0] + s * h, c[1]]);
  return [1, -1].map(at).find((p) => M.rooms.some((r) => G.inside(r.g, p))) || at(1);
}
const graphs = new WeakMap();
function walk(ar, A, B) {
  let g = graphs.get(ar);
  if (!g) {
    const rs = G.rings(ar), edges = rs.flatMap((r) => r.slice(1).map((b, i) => [r[i], b])), pts = [];
    for (const r of rs) for (const p of r.slice(1)) if (!pts.some((q) => Math.hypot(q[0] - p[0], q[1] - p[1]) < .002)) pts.push(p);
    const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
    const see = (a, b) => {
      const L = Math.hypot(b[0] - a[0], b[1] - a[1]), e = 1e-6 * Math.max(L, 1);
      if (L < 1e-9) return false;
      for (const [c, d] of edges) { const p = cross(a, b, c), q = cross(a, b, d), u = cross(c, d, a), v = cross(c, d, b); if (((p > e && q < -e) || (p < -e && q > e)) && ((u > e && v < -e) || (u < -e && v > e))) return false; }
      for (const f of [.02, .25, .5, .75, .98]) if (!G.inside(big, [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f])) return false;
      return true;
    };
    const big = G.buffer(ar, 1e-4);
    const adj = pts.map(() => []);
    pts.forEach((p, i) => pts.forEach((q, j) => { if (j > i && see(p, q)) { const l = Math.hypot(p[0] - q[0], p[1] - q[1]); adj[i].push([j, l]); adj[j].push([i, l]); } }));
    graphs.set(ar, g = { pts, adj, see });
  }
  const d = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]);
  if (g.see(A, B)) return { path: [A, B], len: d(A, B) };
  const n = g.pts.length, dist = Array(n).fill(Infinity), prev = Array(n).fill(-1), done = Array(n).fill(false), end = g.pts.map((p) => (g.see(p, B) ? d(p, B) : Infinity));
  g.pts.forEach((p, i) => { if (g.see(A, p)) dist[i] = d(A, p); });
  let best = Infinity, last = -1;
  for (;;) {
    let u = -1;
    for (let i = 0; i < n; i++) if (!done[i] && dist[i] < Infinity && (u < 0 || dist[i] < dist[u])) u = i;
    if (u < 0 || dist[u] >= best) break;
    done[u] = true;
    if (dist[u] + end[u] < best) { best = dist[u] + end[u]; last = u; }
    for (const [v, l] of g.adj[u]) if (dist[u] + l < dist[v]) { dist[v] = dist[u] + l; prev[v] = u; }
  }
  if (last < 0) return null;
  const path = [B];
  for (let i = last; i >= 0; i = prev[i]) path.unshift(g.pts[i]);
  return { path: [A, ...path], len: best };
}

// ---------- plan strengths: only what the numbers above support ----------
const hm = (m) => (m % 60 ? `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m` : `${m / 60} hour${m === 60 ? '' : 's'}`);
const list = (a) => (a.length < 2 ? a.join('') : a.slice(0, -1).join(', ') + ' and ' + a.at(-1));
export function strengths(M) {
  const d = { axono: [], section: [], sun: [], shadow: [], route: [], zones: [], poche: [] }, top = [];
  const add = (k, title, text, score = 0, long) => { if (d[k].length < 2) d[k].push({ title, text }); if (score) top.push({ title, text: long || text, score }); };
  const L = M.living, n = L?.name, short = L?.kind === 'living' ? 'living area' : n, mins = M.winter.mins, W = M.winterDay;
  const sides = [...new Set(M.win.filter((w) => w.room === n && w.side).map((w) => w.side))], faces = sides.map((s) => M.compass(NORMAL[s]));
  const kitchen = M.pick('kitchen')[0], others = M.beds.filter((r) => r !== M.master).sort((a, b) => a.name.localeCompare(b.name)), stores = M.pick('storage').length, robes = M.pick('robe').length;
  if (sides.length > 1) add('axono', `Glass on ${['', '', 'two', 'three', 'four'][sides.length]} sides`, `The ${short} has glass facing ${list(faces)}.`, 9);
  const apart = M.master && others.length && others.every((r) => G.distance(r.g, M.master.g) > .5);
  if (apart) add('axono', 'Main bedroom set apart', `No shared wall with ${list(others.map((r) => r.name))}.`, 7);
  if (kitchen && L && kitchen !== L && kitchen.group === L.group) add('axono', 'Open-plan kitchen', 'The kitchen opens to the living space with no wall between.', 5);
  if (M.cut.run >= 6) add('section', 'A long line of sight', `${M.cut.run.toFixed(1)} m clear from the window to the facing wall, with doors open.`, 4);
  const { winter: a, summer: b } = M.cut.sun;
  if (a && a.far - (b?.far || 0) > .8) add('section', 'Winter sun in, summer sun out', b ? `Noon sun reaches ${a.far.toFixed(1)} m in on ${W}, and ${b.far < .05 ? 'is shaded at the glass' : `only ${b.far.toFixed(1)} m`} on ${M.summerDay}.` : `Noon sun reaches ${a.far.toFixed(1)} m in on ${W}.`, 6);
  if (mins[n] >= 120) add('sun', `${L.kind === 'living' ? 'Living' : n} sun for ${hm(mins[n])}`, `Modelled on ${W}, the shortest day, between 8am and 4pm.`, 10, `Modelled on ${W}, the shortest day, before any shade from neighbouring buildings.`);
  const lit = M.beds.filter((r) => mins[r.name] >= 60);
  if (M.beds.length > 1 && lit.length === M.beds.length) add('sun', 'Direct sun in every bedroom', `Each gets at least ${hm(Math.min(...lit.map((r) => mins[r.name])))} on the shortest day.`, 7);
  else if (lit.length) add('sun', `Winter sun in ${lit[0].name}`, `${hm(mins[lit[0].name])} on the shortest day.`, 3);
  if (M.balArea) {
    const c = M.balLabel, hrs = HOURS.filter((h) => { const s = sun(M, h); return s.alt > 1 && !M.walls.some((r) => G.rayRect(c, s.d, r)); });
    if (hrs.length >= 3) add('shadow', 'Balcony open to the winter sun', `No wall of this home stands between the balcony and the sun at ${hrs.length} of the 7 hours drawn.`, 5);
  }
  const trip = (f) => M.trips.find(f), km = trip((t) => t.from === 'Entry' && M.room[t.to]?.kind === 'kitchen'), bt = trip((t) => ['bath', 'ensuite'].includes(M.room[t.to]?.kind)), ms = trip((t) => t.from === 'Entry' && M.room[t.to] === M.master);
  if (km && km.len <= 9) add('route', 'Groceries straight in', `${km.len.toFixed(1)} m from the front door to the kitchen.`, 2);
  if (bt && bt.len <= 7) add('route', 'Easy night-time trips', `${bt.from} to ${bt.to} is ${bt.len.toFixed(1)} m.`, 3);
  if (ms && ms.len <= 7) add('route', `${M.master.name} near the entry`, `${ms.len.toFixed(1)} m from the front door.`);
  if (M.pick('ensuite').length && M.pick('bath').length) add('zones', 'Ensuite plus main bathroom', `${M.baths.length} bathrooms, so the main bedroom has its own.`, 6);
  if (stores + robes + M.pick('laundry').length >= 2) add('zones', 'Storage built into the plan', list([stores && `${stores} storage ${stores > 1 ? 'cupboards' : 'cupboard'}`, robes && `${robes} ${robes > 1 ? 'robes' : 'robe'}`, M.pick('laundry').length && 'a laundry'].filter(Boolean)).replace(/^./, (c) => c.toUpperCase()) + '.', 4);
  if (M.balArea >= 6) add('zones', `${M.balArea.toFixed(0)} m² of balcony`, `On top of ${M.total.toFixed(0)} m² of floor area indoors.`, 4);
  if (L) {
    const [x0, y0, x1, y1] = L.b, w = x1 - x0, h = y1 - y0;
    if (L.area > .97 * w * h && Math.min(w, h) >= 3) add('poche', 'A clear rectangle to furnish', `The ${short} is ${w.toFixed(1)} × ${h.toFixed(1)} m with no wall or column inside.`, 5);
  }
  return { summary: top.sort((p, q) => q.score - p.score).slice(0, 5).map(({ title, text }) => ({ title, text })), drawings: d };
}
