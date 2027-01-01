// Thin wrapper around JSTS (the JavaScript port of the JTS geometry library). Plain arrays in, JTS geometry inside.
import * as J from './vendor/jsts.js';
const F = new J.GeometryFactory();
const gf = () => F;
const C = (p) => new J.Coordinate(p[0], p[1]);
const list = (a) => { const l = new J.ArrayList(); a.forEach((g) => l.add(g)); return l; };

export const poly = (pts) => {
  const q = pts.map(C);
  if (pts[0][0] !== pts.at(-1)[0] || pts[0][1] !== pts.at(-1)[1]) q.push(C(pts[0]));
  return gf().createPolygon(gf().createLinearRing(q), []);
};
export const box = (x0, y0, x1, y1) => poly([[x0, y0], [x1, y0], [x1, y1], [x0, y1]]);
export const empty = () => gf().createPolygon();
export const union = (gs) => {
  gs = gs.filter((g) => g && !g.isEmpty());
  if (!gs.length) return empty();
  return gs.length === 1 ? gs[0] : J.UnaryUnionOp.union(list(gs));
};
export const buffer = (g, d, mitre = true) => {
  if (g.isEmpty()) return g;
  const P = J.BufferParameters;
  return J.BufferOp.bufferOp(g, d, new P(8, P.CAP_FLAT, mitre ? P.JOIN_MITRE : P.JOIN_ROUND, 5));
};
const op = (k) => (a, b) => (a.isEmpty() || b.isEmpty() ? (k === 'DIFFERENCE' ? a : empty()) : J.SnapIfNeededOverlayOp.overlayOp(a, b, J.OverlayOp[k]));
export const intersection = op('INTERSECTION');
export const difference = op('DIFFERENCE');
export const parts = (g) => {
  const out = [];
  for (let i = 0; i < g.getNumGeometries(); i++) {
    const h = g.getGeometryN(i);
    if (h.getGeometryType() === 'Polygon' && !h.isEmpty()) out.push(h);
  }
  return out;
};
const ring = (r) => r.getCoordinates().map((c) => [c.x, c.y]);
/** All rings (shells and holes) of every polygon; draw with the even-odd rule. */
export const rings = (g) => parts(g).flatMap((p) => [ring(p.getExteriorRing()), ...Array.from({ length: p.getNumInteriorRing() }, (_, i) => ring(p.getInteriorRingN(i)))]);
export const shells = (g) => parts(g).map((p) => ring(p.getExteriorRing()));
export const area = (g) => g.getArea();
export const bounds = (g) => { const e = g.getEnvelopeInternal(); return [e.getMinX(), e.getMinY(), e.getMaxX(), e.getMaxY()]; };
export const largest = (g) => parts(g).sort((a, b) => b.getArea() - a.getArea())[0] || empty();
export const inside = (g, p) => !g.isEmpty() && J.Locator.locate(C(p), g) !== 2;
export const inner = (g) => { const c = J.InteriorPoint.getInteriorPoint(g); return [c.x, c.y]; };
export const centroid = (g) => { const c = J.Centroid.getCentroid(g); return [c.x, c.y]; };
export const nearest = (g, p) => {
  if (inside(g, p)) return p;
  const c = J.DistanceOp.nearestPoints(g, gf().createPoint(C(p)))[0];
  return [c.x, c.y];
};
export const distance = (a, b) => J.DistanceOp.distance(a, b);

/** Axis-aligned rectangle a minus b, as up to four rectangles. */
export const cutRect = (a, b, eps = 1e-6) => {
  const [x0, y0, x1, y1] = a, X0 = Math.max(x0, b[0]), Y0 = Math.max(y0, b[1]), X1 = Math.min(x1, b[2]), Y1 = Math.min(y1, b[3]);
  if (X1 - X0 <= eps || Y1 - Y0 <= eps) return [a];
  const out = x1 - x0 >= y1 - y0
    ? [[x0, y0, X0, y1], [X1, y0, x1, y1], [X0, y0, X1, Y0], [X0, Y1, X1, y1]]
    : [[x0, y0, x1, Y0], [x0, Y1, x1, y1], [x0, Y0, X0, Y1], [X1, Y0, x1, Y1]];
  return out.filter((r) => r[2] - r[0] > .004 && r[3] - r[1] > .004);
};
/** Distances [enter, leave] of a ray p + t d through a rectangle, or null. */
export const rayRect = (p, d, r) => {
  let a = 0, b = Infinity;
  for (const i of [0, 1]) {
    if (Math.abs(d[i]) < 1e-12) { if (p[i] < r[i] || p[i] > r[i + 2]) return null; continue; }
    let s = (r[i] - p[i]) / d[i], e = (r[i + 2] - p[i]) / d[i];
    if (s > e) [s, e] = [e, s];
    a = Math.max(a, s); b = Math.min(b, e);
  }
  return b > a ? [a, b] : null;
};
