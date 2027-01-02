import { T } from './text.js';
import { blank, toPlan, fromKit } from './convert.js';
import { build, strengths, zoneOf } from './model.js';
import { DRAW, single, sheet, setMeasure } from './draw.js';
import { toSVG, toPNG, toPDF } from './render.js';
import { traceWalls } from './trace.js';
import { readPlan, PROVIDERS } from './ai.js';
import { refine } from './refine.js';

const $ = (s) => document.querySelector(s), NS = 'http://www.w3.org/2000/svg';
const el = (t, a = {}, ...kids) => { const e = document.createElement(t); for (const [k, v] of Object.entries(a)) k.startsWith('on') ? e.addEventListener(k.slice(2), v) : v === true ? e.setAttribute(k, '') : v !== false && v != null && e.setAttribute(k, v); e.append(...kids); return e; };
const svg = $('#svg'), CITIES = { Sydney: -33.87, Melbourne: -37.81, Brisbane: -27.47, 'Gold Coast': -28.02, Perth: -31.95, Adelaide: -34.93, Canberra: -35.28, Auckland: -36.85, Seoul: 37.57 };
const NAMES = ['Living / Dining', 'Kitchen', 'Master Bedroom', 'Bedroom 2', 'Bedroom 3', 'Bedroom 4', 'Bathroom', 'Ensuite', 'Robe', 'Study', 'Entry', 'Corridor', 'Laundry', 'Powder', 'S1', 'S2', 'S3'];
const COL = { walls: '#1E1C1A', windows: '#2D8FBF', slider: '#17708F', doors: '#D94E27', balcony: '#7FA05A', fixed: '#8E6BAF' }, ZC = { shared: '#E9AC52', private: '#86A0B6', service: '#A79B8C' };
let lang = 'ko'; try { lang = localStorage.getItem('p2d-lang') || 'ko'; } catch { /* private mode */ }
let doc = blank(), image = null, job = null, started = false, tool = 'select', sel = null, view = { x: 0, y: 0, w: 1600, h: 1100 }, undo = [], redo = [], model = null, pdfPage = null, scaleLine = null;
const t = (k, ...a) => { const v = T[lang][k]; return typeof v === 'function' ? v(...a) : v; };
const msg = (id, text = '', cls = '') => { const e = $(id); e.textContent = text; e.className = 'msg ' + cls; };

// ---------- text measuring for the drawings ----------
const mc = document.createElement('canvas').getContext('2d'), widths = new Map();
setMeasure((s, size, b) => { const k = (b ? 'b' : 'r') + s; let w = widths.get(k); if (w == null) { mc.font = `${b ? 700 : 400} 100px 'Inter Drawing','Noto Sans KR',sans-serif`; widths.set(k, w = mc.measureText(s).width / 100); } return w * size * .3528; });
const fontsReady = Promise.all([400, 700].map((w) => document.fonts.load(`${w} 20px 'Inter Drawing'`))).catch(() => {});

// ---------- undo and autosave ----------
const snap = () => JSON.stringify(doc);
let timer;
function change(f) { undo.push(snap()); if (undo.length > 80) undo.shift(); redo = []; f(); after(); }
function after() {
  render(); panel();
  clearTimeout(timer);
  timer = setTimeout(() => { try { localStorage.setItem('p2d-doc', snap()); } catch { try { localStorage.setItem('p2d-doc', JSON.stringify({ ...doc, image: null })); } catch { /* storage full or off */ } } }, 500);
}
function step(from, to) { if (!from.length) return; to.push(snap()); doc = JSON.parse(from.pop()); sel = null; after(); }

// ---------- views ----------
function show(v) {
  for (const k of ['edit', 'out']) { $('#' + k).hidden = k !== v; $('#tab-' + k).setAttribute('aria-selected', k === v); }
  document.body.classList.toggle('editing', v === 'edit');
  if (v === 'edit') resize(); else scrollTo(0, 0);
}
$('#tab-edit').onclick = () => show('edit');
$('#tab-out').onclick = () => make();

function words() {
  document.documentElement.lang = lang;
  document.querySelectorAll('[data-i]').forEach((e) => { e.textContent = t(e.dataset.i); });
  $('#lang').textContent = lang === 'ko' ? 'EN' : '한국어';
  toolbar(); panel(); hint(); service();
  if (model && !$('#out').hidden) editor();
}
$('#lang').onclick = () => { lang = lang === 'ko' ? 'en' : 'ko'; try { localStorage.setItem('p2d-lang', lang); } catch { /* private mode */ } words(); };

// ---------- opening files ----------
async function start(d, img) {
  job?.abort();
  doc = d; image = img; started = true; sel = null; undo = []; redo = []; model = null; scaleLine = null;
  $('#scale-f').hidden = true; msg('#read-msg'); msg('#go-msg');
  setTool('select'); show('edit'); fit(); after();
}
const loadImg = (src) => new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = src; });
async function openPlan(file) {
  try {
    let cv, scale = null;
    if (file.type === 'application/pdf' || /\.pdf$/i.test(file.name)) {
      const pdf = await import('./vendor/pdf.min.mjs');
      pdf.GlobalWorkerOptions.workerSrc = new URL('./vendor/pdf.worker.min.mjs', import.meta.url).href;
      const page = await (await pdf.getDocument({ data: await file.arrayBuffer() }).promise).getPage(1), v1 = page.getViewport({ scale: 1 }), s = 2600 / Math.max(v1.width, v1.height), v = page.getViewport({ scale: s });
      cv = el('canvas', { width: Math.round(v.width), height: Math.round(v.height) });
      await page.render({ canvas: cv, canvasContext: cv.getContext('2d'), viewport: v, background: '#fff' }).promise;
      scale = .0254 / 72 / s;                                  // metres of paper per pixel
    } else {
      const i = await loadImg(URL.createObjectURL(file)), s = Math.min(1, 2600 / Math.max(i.naturalWidth, i.naturalHeight));
      cv = el('canvas', { width: Math.round(i.naturalWidth * s), height: Math.round(i.naturalHeight * s) });
      const g = cv.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, cv.width, cv.height); g.drawImage(i, 0, 0, cv.width, cv.height);
      URL.revokeObjectURL(i.src);
    }
    const d = blank();
    d.w = cv.width; d.h = cv.height; d.image = cv.toDataURL('image/jpeg', .9); d.paper = scale;
    d.meta.name = file.name.replace(/\.\w+$/, '').replace(/[_-]+/g, ' ').slice(0, 60);
    await start(d, await loadImg(d.image));
    autoRead();
  } catch (e) { console.error(e); alertHint(t('badFile')); }
}
const isRect = (r) => Array.isArray(r) && r.length === 4 && r.every(Number.isFinite);
function clean(j) {
  if (!j || typeof j !== 'object') throw new Error('format');
  const d = j.v === 1 ? { ...blank(), ...j, meta: { ...blank().meta, ...j.meta } } : fromKit(j), n = (v, f) => (Number.isFinite(+v) && v !== null && v !== '' ? +v : f), b = blank().meta;
  const Z = (r) => (ZC[r.zone] ? r.zone : zoneOf(String(r.name)));
  for (const k of ['walls', 'balcony', 'fixed']) d[k] = d[k].filter(isRect);
  d.rooms = d.rooms.map((r) => ({ name: String(r.name).slice(0, 40), zone: Z(r), rects: r.rects.filter(isRect) })).filter((r) => r.rects.length);
  for (const k of ['windows', 'doors']) d[k] = d[k].filter((w) => isRect(w.rect));
  for (const k of ['lat', 'ceiling', 'floor_to_floor', 'storeys', 'sill', 'head']) d.meta[k] = n(d.meta[k], b[k]);
  for (const k of ['internal', 'external']) d.meta[k] = n(d.meta[k], null);
  for (const k of ['name', 'sub', 'city']) d.meta[k] = String(d.meta[k] ?? '').slice(0, 90);
  d.w = n(d.w, 1600); d.h = n(d.h, 1100); d.mpp = n(d.mpp, null); d.north = n(d.north, null);
  if (!/^data:image\/(jpeg|png|webp);base64,/.test(d.image || '')) d.image = null;
  return d;
}
async function openJson(file) {
  try { const d = clean(JSON.parse(await file.text())); await start(d, d.image ? await loadImg(d.image) : null); } catch (e) { console.error(e); alertHint(t('badJson')); }
}
$('#upload').onclick = () => $('#pick').click();
$('#pick').onchange = (e) => { if (e.target.files[0]) openPlan(e.target.files[0]); e.target.value = ''; };
$('#pick-json').onchange = (e) => { if (e.target.files[0]) openJson(e.target.files[0]); e.target.value = ''; };
$('#open').onclick = () => { $('#pick-json').accept = 'application/json,.json,image/png,image/jpeg,image/webp,application/pdf'; $('#pick-json').onchange = (e) => { const f = e.target.files[0]; if (f) (/\.json$/i.test(f.name) ? openJson : openPlan)(f); e.target.value = ''; }; $('#pick-json').click(); };
$('#sample').onclick = async () => { const { SAMPLE } = await import('./sample.js'); await start(clean(SAMPLE), null); make(); };
$('#save').onclick = () => { if (started) save(new Blob([snap()], { type: 'application/json' }), file('plan.json')); };
const board = $('#board');
board.ondragover = (e) => { e.preventDefault(); board.classList.add('drag'); };
board.ondragleave = () => board.classList.remove('drag');
board.ondrop = (e) => { e.preventDefault(); board.classList.remove('drag'); const f = e.dataTransfer.files[0]; if (f) (/\.json$/i.test(f.name) ? openJson : openPlan)(f); };
function save(blob, name) { const a = el('a', { href: URL.createObjectURL(blob), download: name }); document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 30000); }
const file = (x) => `${(doc.meta.name || 'plan').replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '') || 'plan'}-${x}`;

// ---------- editor canvas ----------
const TOOLS = [['select'], ['hr'], ['wall', COL.walls], ['thin', COL.walls], ['room', ZC.shared], ['window', COL.windows], ['slider', COL.slider], ['door', COL.doors], ['bal', COL.balcony], ['fixed', COL.fixed], ['hr'], ['undo'], ['redo'], ['fit']];
const KEYS = { v: 'select', w: 'wall', t: 'thin', r: 'room', n: 'window', g: 'slider', d: 'door', b: 'bal', k: 'fixed' };
function toolbar() {
  $('#tools').replaceChildren(...TOOLS.map(([k, c]) => {
    if (k === 'hr') return el('hr');
    const act = { undo: () => step(undo, redo), redo: () => step(redo, undo), fit }[k];
    const b = el('button', { type: 'button', onclick: act || (() => setTool(k)), 'aria-pressed': act ? null : String(tool === k) }, t(k));
    if (c) { const i = el('i'); i.style.background = c; b.prepend(i); }
    return b;
  }));
}
function setTool(k) { tool = k; if (k !== 'select') sel = null; svg.classList.toggle('draw', k !== 'select'); toolbar(); hint(); render(); panel(); }
let hintTimer;
const hint = () => { $('#hint').textContent = started && tool !== 'select' ? t('h_' + (tool === 'thin' ? 'wall' : tool)) : ''; };
function alertHint(s) { $('#hint').textContent = s; clearTimeout(hintTimer); hintTimer = setTimeout(hint, 5000); }

function resize() {
  const r = svg.getBoundingClientRect();
  if (!r.width || !r.height) return;
  const c = [view.x + view.w / 2, view.y + view.h / 2], s = Math.max(view.w / r.width, view.h / r.height);
  view.w = r.width * s; view.h = r.height * s; view.x = c[0] - view.w / 2; view.y = c[1] - view.h / 2;
  render();
}
function fit() { view = { x: -doc.w * .03, y: -doc.h * .03, w: doc.w * 1.06, h: doc.h * 1.06 }; resize(); }
new ResizeObserver(resize).observe(svg);
const px = () => view.w / (svg.clientWidth || 1);                       // image pixels per screen pixel
const at = (e) => { const r = svg.getBoundingClientRect(); return [view.x + (e.clientX - r.left) * view.w / r.width, view.y + (e.clientY - r.top) * view.h / r.height]; };
function zoom(f, p) { const w = Math.min(Math.max(view.w * f, 60), doc.w * 5), k = w / view.w; view = { x: p[0] - (p[0] - view.x) * k, y: p[1] - (p[1] - view.y) * k, w, h: view.h * k }; render(); }
svg.addEventListener('wheel', (e) => { e.preventDefault(); if (started) zoom(Math.exp(e.deltaY * (e.ctrlKey ? .01 : .0015)), at(e)); }, { passive: false });

const LISTS = { wall: 'walls', thin: 'walls', bal: 'balcony', fixed: 'fixed', window: 'windows', slider: 'windows', door: 'doors' };
const rectOf = (s) => (s.k === 'rooms' ? doc.rooms[s.i].rects[s.j] : s.k === 'windows' || s.k === 'doors' ? doc[s.k][s.i].rect : doc[s.k][s.i]);
function setRect(s, r) { if (s.k === 'rooms') doc.rooms[s.i].rects[s.j] = r; else if (s.k === 'windows' || s.k === 'doors') doc[s.k][s.i].rect = r; else doc[s.k][s.i] = r; }
const norm = (r) => [Math.min(r[0], r[2]), Math.min(r[1], r[3]), Math.max(r[0], r[2]), Math.max(r[1], r[3])];

let temp = null, guide = null;
function render() {
  const S = (n, a, ...kids) => { const e = document.createElementNS(NS, n); for (const k in a) if (a[k] != null) e.setAttribute(k, a[k]); e.append(...kids); return e; }, u = px(), out = [];
  svg.setAttribute('viewBox', `${view.x} ${view.y} ${view.w} ${view.h}`);
  $('#start').hidden = started; $('#busy').hidden = !job;
  if (!started) { svg.replaceChildren(); return; }
  out.push(S('rect', { x: 0, y: 0, width: doc.w, height: doc.h, fill: '#fff' }));
  if (image) out.push(S('image', { href: doc.image, width: doc.w, height: doc.h, opacity: .75 }));
  const R = (r, a, key) => S('rect', { x: r[0], y: r[1], width: Math.max(r[2] - r[0], .1), height: Math.max(r[3] - r[1], .1), class: 's', 'data-k': key, ...a });
  const on = (k, i, j) => sel && sel.k === k && sel.i === i && (j == null || sel.j === j), edge = (s, c) => ({ stroke: s ? '#0B5CD6' : c, 'stroke-width': (s ? 2.5 : 1) * u });
  doc.balcony.forEach((r, i) => out.push(R(r, { fill: COL.balcony, 'fill-opacity': .35, ...edge(on('balcony', i), COL.balcony) }, `balcony,${i}`)));
  doc.rooms.forEach((m, i) => m.rects.forEach((r, j) => out.push(R(r, { fill: ZC[m.zone], 'fill-opacity': .38, ...edge(on('rooms', i, j), '#7A6A4A') }, `rooms,${i},${j}`))));
  doc.fixed.forEach((r, i) => out.push(R(r, { fill: COL.fixed, 'fill-opacity': .35, ...edge(on('fixed', i), COL.fixed) }, `fixed,${i}`)));
  doc.walls.forEach((r, i) => out.push(R(r, { fill: COL.walls, 'fill-opacity': image ? .72 : .92, ...edge(on('walls', i), 'none') }, `walls,${i}`)));
  doc.windows.forEach((w, i) => out.push(R(w.rect, { fill: w.door ? COL.slider : COL.windows, ...edge(on('windows', i), '#fff') }, `windows,${i}`)));
  doc.doors.forEach((w, i) => out.push(R(w.rect, { fill: w.entry ? '#8F2C10' : COL.doors, ...edge(on('doors', i), '#fff') }, `doors,${i}`)));
  // door swings, as the drawings will show them
  try { if (doc.mpp && doc.walls.length && doc.rooms.length && doc.doors.length) { const p = toPlan(doc), Q = (q) => `${p.at[0] + q[0] / doc.mpp} ${p.at[1] - q[1] / doc.mpp}`; for (const d of p.doors) out.push(S('path', { d: `M${Q(d.hinge)}L${Q(d.open)}L${Q(d.shut)}`, fill: 'none', stroke: COL.doors, 'stroke-width': 1.5 * u, 'pointer-events': 'none' })); } } catch { /* plan not complete yet */ }
  doc.rooms.forEach((m) => { const r = [...m.rects].sort((a, b) => (b[2] - b[0]) * (b[3] - b[1]) - (a[2] - a[0]) * (a[3] - a[1]))[0], v = r[3] - r[1] > 2 * (r[2] - r[0]), w = v ? r[3] - r[1] : r[2] - r[0], x = (r[0] + r[2]) / 2, y = (r[1] + r[3]) / 2; out.push(S('text', { x, y, 'font-size': Math.min(14 * u, w / Math.max(m.name.length, 1) * 1.5), 'text-anchor': 'middle', 'dominant-baseline': 'central', 'font-weight': 600, fill: '#14203A', stroke: '#fff', 'stroke-width': 3 * u, 'paint-order': 'stroke', 'pointer-events': 'none', transform: v ? `rotate(-90 ${x} ${y})` : null }, m.name)); });
  if (sel) { const r = rectOf(sel), h = 5 * u; for (const [a, b] of HANDLES) { const x = a < 0 ? r[0] : a > 0 ? r[2] : (r[0] + r[2]) / 2, y = b < 0 ? r[1] : b > 0 ? r[3] : (r[1] + r[3]) / 2; out.push(S('rect', { x: x - h, y: y - h, width: 2 * h, height: 2 * h, fill: '#fff', stroke: '#0B5CD6', 'stroke-width': 1.5 * u, 'data-h': `${a},${b}`, style: `cursor:${a && b ? (a * b > 0 ? 'nwse' : 'nesw') : a ? 'ew' : 'ns'}-resize` })); } }
  if (temp) out.push(S('rect', { x: temp[0], y: temp[1], width: temp[2] - temp[0], height: temp[3] - temp[1], fill: '#0B5CD6', 'fill-opacity': .25, stroke: '#0B5CD6', 'stroke-width': 1.5 * u, 'pointer-events': 'none' }));
  const ln = guide || scaleLine;
  if (ln) out.push(S('path', { d: `M${ln[0]} ${ln[1]}L${ln[2]} ${ln[3]}`, stroke: '#D94E27', 'stroke-width': 2.5 * u, fill: 'none', 'pointer-events': 'none' }), ...[0, 2].map((i) => S('circle', { cx: ln[i], cy: ln[i + 1], r: 4 * u, fill: '#D94E27', 'pointer-events': 'none' })));
  if (temp && doc.mpp) out.push(S('text', { x: temp[2] + 8 * u, y: temp[3] + 14 * u, 'font-size': 13 * u, fill: '#0B5CD6', 'font-weight': 600, stroke: '#fff', 'stroke-width': 3 * u, 'paint-order': 'stroke' }, `${((temp[2] - temp[0]) * doc.mpp).toFixed(2)} × ${((temp[3] - temp[1]) * doc.mpp).toFixed(2)} m`));
  svg.replaceChildren(...out);
}
const HANDLES = [[-1, -1], [1, -1], [-1, 1], [1, 1], [0, -1], [0, 1], [-1, 0], [1, 0]];

/** Snap one coordinate to nearby edges. */
function snapTo(v, axis, skip) {
  const tol = 7 * px(), c = [];
  const push = (r) => { if (r !== skip) c.push(r[axis], r[axis + 2]); };
  doc.walls.forEach((r) => { push(r); if (tool === 'room' && r !== skip && r[axis + 2] - r[axis] < .5 / (doc.mpp || .01)) c.push((r[axis] + r[axis + 2]) / 2); });
  doc.rooms.forEach((m) => m.rects.forEach(push)); doc.balcony.forEach(push);
  const b = c.reduce((a, x) => (Math.abs(x - v) < Math.abs(a - v) ? x : a), Infinity);
  return Math.abs(b - v) < tol ? b : v;
}
/** The wall an opening sits in decides its depth. */
function opening(a, b) {
  const flat = Math.abs(b[0] - a[0]) >= Math.abs(b[1] - a[1]), [u, v] = flat ? [0, 1] : [1, 0], lo = Math.min(a[u], b[u]), hi = Math.max(a[u], b[u]), c = (a[v] + b[v]) / 2, tol = 12 * px(), max = .6 / (doc.mpp || .01);
  const near = doc.walls.filter((w) => w[u] < hi + tol && w[u + 2] > lo - tol && w[v] - tol < c && w[v + 2] + tol > c && w[v + 2] - w[v] < max).sort((p, q) => Math.min(q[u + 2], hi) - Math.max(q[u], lo) - (Math.min(p[u + 2], hi) - Math.max(p[u], lo)))[0];
  const [d0, d1] = near ? [near[v], near[v + 2]] : [c - .05 / (doc.mpp || .01), c + .05 / (doc.mpp || .01)];
  return flat ? [lo, d0, hi, d1] : [d0, lo, d1, hi];
}
function shape(a, b) {
  if (['window', 'slider', 'door'].includes(tool)) return opening(a, b);
  if (tool === 'wall' || tool === 'thin') {
    const th = (tool === 'wall' ? .2 : .1) / (doc.mpp || 10 / doc.w), flat = Math.abs(b[0] - a[0]) >= Math.abs(b[1] - a[1]), minor = Math.abs(flat ? b[1] - a[1] : b[0] - a[0]);
    if (minor < th * 1.5) return norm(flat ? [a[0], a[1] - th / 2, b[0], a[1] + th / 2] : [a[0] - th / 2, a[1], a[0] + th / 2, b[1]]);
  }
  return norm([...a, ...b]);
}

const touch = new Map();
let act = null;
svg.addEventListener('pointerdown', (e) => {
  if (!started) return;
  svg.setPointerCapture(e.pointerId); touch.set(e.pointerId, [e.clientX, e.clientY]);
  if (touch.size === 2) { act = { type: 'pinch', d: pinch() }; temp = guide = null; render(); return; }
  const p = at(e), h = e.target.dataset?.h, k = e.target.dataset?.k;
  if (e.button === 1 || e.button === 2 || e.altKey) act = { type: 'pan', p };
  else if (tool !== 'select') act = { type: 'draw', a: tool === 'scale' || tool === 'north' ? p : [snapTo(p[0], 0), snapTo(p[1], 1)] };
  else if (h && sel) act = { type: 'size', h: h.split(',').map(Number), r: [...rectOf(sel)], before: snap() };
  else if (k) { const [a, i, j] = k.split(','); sel = { k: a, i: +i, j: j == null ? null : +j }; act = { type: 'move', p, r: [...rectOf(sel)], before: snap() }; render(); panel(); }
  else { sel = null; act = { type: 'pan', p }; render(); panel(); }
});
const pinch = () => { const [a, b] = [...touch.values()]; return { l: Math.hypot(a[0] - b[0], a[1] - b[1]), c: { clientX: (a[0] + b[0]) / 2, clientY: (a[1] + b[1]) / 2 } }; };
svg.addEventListener('pointermove', (e) => {
  if (!touch.has(e.pointerId) || !act) return;
  touch.set(e.pointerId, [e.clientX, e.clientY]);
  const p = at(e);
  if (act.type === 'pinch') { if (touch.size < 2) return; const n = pinch(), o = at(act.d.c), c = at(n.c); view.x -= c[0] - o[0]; view.y -= c[1] - o[1]; zoom(act.d.l / Math.max(n.l, 1), at(n.c)); act.d = n; return; }
  if (act.type === 'pan') { view.x -= p[0] - act.p[0]; view.y -= p[1] - act.p[1]; render(); return; }
  if (act.type === 'draw') {
    if (tool === 'scale' || tool === 'north') { guide = [...act.a, ...p]; if (tool === 'scale') { if (Math.abs(p[0] - act.a[0]) < 6 * px()) guide[2] = act.a[0]; if (Math.abs(p[1] - act.a[1]) < 6 * px()) guide[3] = act.a[1]; } }
    else temp = shape(act.a, [snapTo(p[0], 0), snapTo(p[1], 1)]);
    render(); return;
  }
  if (act.type === 'move') { const d = [p[0] - act.p[0], p[1] - act.p[1]]; if (!act.go && Math.hypot(...d) < 4 * px()) return; act.go = true; setRect(sel, act.r.map((v, i) => v + d[i % 2])); render(); return; }
  if (act.type === 'size') { const r = [...act.r], me = rectOf(sel); act.h.forEach((s, i) => { if (s) r[s < 0 ? i : i + 2] = snapTo(p[i], i, me); }); setRect(sel, norm(r)); act.go = true; render(); }
});
function up(e) {
  if (!touch.delete(e.pointerId) || !act) return;
  const a = act; if (a.type === 'pinch' && touch.size) return; act = null;
  if (e.type === 'pointercancel') { temp = guide = null; render(); return; }
  if (a.type === 'draw') {
    if (guide) {
      const g = guide, l = Math.hypot(g[2] - g[0], g[3] - g[1]); guide = null;
      if (l < 10 * px()) { render(); return; }
      if (tool === 'north') { change(() => { doc.north = +((Math.atan2(g[2] - g[0], g[1] - g[3]) * 180 / Math.PI).toFixed(1)); }); setTool('select'); }
      else { scaleLine = g; setTool('select'); $('#scale-f').hidden = false; $('#scale-v').value = ''; $('#scale-v').focus(); }
    } else if (temp) {
      const r = temp.map((v) => +v.toFixed(1)); temp = null;
      const big = Math.max(r[2] - r[0], r[3] - r[1]), small = Math.min(r[2] - r[0], r[3] - r[1]);
      if (big < 8 * px() || small < 1) { render(); return; }
      change(() => add(r));
    }
  } else if (a.go) { undo.push(a.before); redo = []; after(); }
}
svg.addEventListener('pointerup', up); svg.addEventListener('pointercancel', up);
svg.addEventListener('contextmenu', (e) => e.preventDefault());
function add(r) {
  if (tool === 'room') {
    const used = new Set(doc.rooms.map((m) => m.name)), name = NAMES.find((n) => !used.has(n)) || `Room ${doc.rooms.length + 1}`;
    doc.rooms.push({ name, zone: zoneOf(name), rects: [r] }); sel = { k: 'rooms', i: doc.rooms.length - 1, j: 0 };
    return;
  }
  const k = LISTS[tool];
  doc[k].push(k === 'windows' ? { rect: r, door: tool === 'slider' } : k === 'doors' ? { rect: r, entry: false, swing: 0 } : r);
  sel = { k, i: doc[k].length - 1 };
}
function remove() {
  if (!sel) return;
  change(() => { if (sel.k === 'rooms' && doc.rooms[sel.i].rects.length > 1) doc.rooms[sel.i].rects.splice(sel.j, 1); else doc[sel.k].splice(sel.i, 1); sel = null; });
}
addEventListener('keydown', (e) => {
  if ($('#edit').hidden || !started || e.target.closest('input,select,textarea,dialog')) return;
  const z = e.ctrlKey || e.metaKey, k = e.key.toLowerCase();
  if (z && k === 'z') { e.preventDefault(); e.shiftKey ? step(redo, undo) : step(undo, redo); }
  else if (z && k === 'y') { e.preventDefault(); step(redo, undo); }
  else if (z) return;
  else if (k === 'delete' || k === 'backspace') { e.preventDefault(); remove(); }
  else if (k === 'escape') { sel = null; temp = guide = act = null; setTool('select'); }
  else if (sel && k.startsWith('arrow')) { e.preventDefault(); const d = (e.shiftKey ? .1 : .01) / (doc.mpp || .01), i = k === 'arrowleft' || k === 'arrowright' ? 0 : 1, s = k === 'arrowleft' || k === 'arrowup' ? -d : d; change(() => setRect(sel, rectOf(sel).map((v, j) => (j % 2 === i ? v + s : v)))); }
  else if (KEYS[k]) setTool(KEYS[k]);
});

// ---------- side panel ----------
function panel() {
  const ok = (id, v) => $(id).classList.toggle('ok', !!v), m = doc.meta;
  document.querySelectorAll('#side button, #side input').forEach((b) => { b.disabled = b.closest('#ai') ? b.id === 'b-ai' && !!job : !started; });
  const all = [...doc.walls, ...doc.rooms.flatMap((r) => r.rects)], W = all.length && doc.mpp ? [0, 1].map((i) => ((Math.max(...all.map((r) => r[i + 2])) - Math.min(...all.map((r) => r[i]))) * doc.mpp).toFixed(1)) : null;
  ok('#st-scale', doc.mpp); $('#scale-o').textContent = W ? t('wide', ...W) : '';
  ok('#st-north', doc.north != null); $('#north-o').textContent = ''; if (document.activeElement !== $('#north-v')) $('#north-v').value = doc.north ?? '';
  ok('#st-walls', doc.walls.length); $('#walls-o').textContent = doc.walls.length || '';
  ok('#st-rooms', doc.rooms.length); $('#rooms-o').textContent = doc.rooms.length || '';
  ok('#st-open', doc.windows.length && doc.doors.some((d) => d.entry)); $('#open-o').textContent = doc.windows.length + doc.doors.length || '';
  $('#ratio').hidden = !doc.paper;
  document.querySelectorAll('[data-m]').forEach((i) => { if (i !== document.activeElement) i.value = m[i.dataset.m] ?? ''; });
  const s = $('#sel'); s.hidden = !sel;
  if (!sel || s.contains(document.activeElement) && document.activeElement.matches('input')) return;
  const del = el('button', { onclick: remove }, t('del')), title = (x) => el('h2', {}, x), set = (f) => () => { change(f); };
  if (sel.k === 'rooms') {
    const r = doc.rooms[sel.i], name = el('input', { value: r.name, list: 'room-names', maxlength: 40, 'aria-label': t('roomName') });
    name.onfocus = () => { name.value = ''; name.placeholder = r.name; };
    name.onblur = () => { if (!name.value) name.value = r.name; };
    name.onkeydown = (e) => { if (e.key === 'Enter') name.blur(); };
    name.onchange = () => rename(name.value.trim());
    const zone = el('select', { 'aria-label': t('zone'), onchange: (e) => change(() => { r.zone = e.target.value; }) }, ...Object.keys(ZC).map((z) => el('option', { value: z, selected: r.zone === z }, t(z))));
    s.replaceChildren(title(t('room')), el('datalist', { id: 'room-names' }, ...NAMES.map((n) => el('option', { value: n }))), el('div', { class: 'row' }, name, zone, del));
  } else if (sel.k === 'doors') {
    const d = doc.doors[sel.i], box = el('input', { type: 'checkbox', checked: !!d.entry, onchange: (e) => change(() => { const on = e.target.checked; doc.doors.forEach((x) => { x.entry = false; }); d.entry = on; }) });
    s.replaceChildren(title(t('selDoor')), el('div', { class: 'row' }, el('label', {}, box, t('entry')), el('button', { onclick: set(() => { d.swing = (d.swing || 0) ^ 2; }) }, t('side')), el('button', { onclick: set(() => { d.swing = (d.swing || 0) ^ 1; }) }, t('hinge')), del));
  } else if (sel.k === 'windows') {
    const w = doc.windows[sel.i], num = (k, v) => el('input', { type: 'number', min: 0, max: 5, step: .05, value: v, onchange: (e) => { const n = parseFloat(e.target.value); if (Number.isFinite(n)) change(() => { w[k] = n; }); } });
    s.replaceChildren(title(t(w.door ? 'slider' : 'selWin')), el('div', { class: 'row' }, ...(w.door ? [] : [el('label', {}, t('sillH'), num('sill', w.sill ?? m.sill))]), el('label', {}, t('headH'), num('head', w.head ?? m.head)), del));
  } else s.replaceChildren(title(t({ walls: 'selWall', balcony: 'selBal', fixed: 'selFixed' }[sel.k])), el('div', { class: 'row' }, del));
}
function rename(n) {
  const i = sel?.i, r = doc.rooms[i];
  if (!r || !n || n === r.name) return;
  change(() => {
    const same = doc.rooms.find((q) => q !== r && q.name === n);
    if (same) { const [q] = r.rects.splice(sel.j, 1); same.rects.push(q); if (!r.rects.length) doc.rooms.splice(i, 1); sel = { k: 'rooms', i: doc.rooms.indexOf(same), j: same.rects.length - 1 }; } else { r.name = n; r.zone = zoneOf(n); }
  });
}
$('#cities').append(...Object.keys(CITIES).map((c) => el('option', { value: c })));
document.querySelectorAll('[data-m]').forEach((i) => i.addEventListener('change', () => change(() => {
  const k = i.dataset.m, v = i.value.trim();
  if (i.type !== 'number') { doc.meta[k] = v; if (k === 'city' && CITIES[v] != null) doc.meta.lat = CITIES[v]; return; }
  const n = parseFloat(v), lo = i.min === '' ? -Infinity : +i.min, hi = i.max === '' ? Infinity : +i.max;
  doc.meta[k] = Number.isFinite(n) ? Math.min(Math.max(n, lo), hi) : blank().meta[k];
})));
$('#north-v').onchange = (e) => { const n = parseFloat(e.target.value); change(() => { doc.north = Number.isFinite(n) ? n : null; }); };
$('#b-scale').onclick = () => setTool('scale');
$('#b-north').onclick = () => setTool('north');
$('#scale-f').onsubmit = (e) => { e.preventDefault(); const v = parseFloat($('#scale-v').value); if (!(v > 0) || !scaleLine) return; const l = Math.hypot(scaleLine[2] - scaleLine[0], scaleLine[3] - scaleLine[1]); scaleLine = null; $('#scale-f').hidden = true; change(() => { doc.mpp = v / l; delete doc.auto; }); };
$('#ratio-b').onclick = () => { const n = parseFloat($('#ratio-v').value); if (n >= 10) change(() => { doc.mpp = doc.paper * n; delete doc.auto; }); };

function pixels() { const c = el('canvas', { width: doc.w, height: doc.h }), g = c.getContext('2d'); g.drawImage(image, 0, 0, doc.w, doc.h); return g.getImageData(0, 0, doc.w, doc.h); }
$('#b-trace').onclick = () => {
  if (!image) return msg('#wall-msg', t('needImg'), 'bad');
  if (!doc.mpp) return msg('#wall-msg', t('needScale'), 'bad');
  const w = traceWalls(pixels(), doc.mpp, { dark: +$('#dark').value });
  if (!w.length) return msg('#wall-msg', t('traced0'), 'bad');
  sel = null; change(() => { doc.walls = w; }); msg('#wall-msg', t('traced', w.length), 'good');
};
$('#dark').onchange = () => { if (image && doc.mpp && doc.walls.length) $('#b-trace').click(); };

// ---------- automatic reading ----------
const store = (f) => { try { return f(localStorage); } catch { return null; } };
const who = () => $('#who').value, via = () => ($('#key').value.trim() ? PROVIDERS[who()]($('#key').value.trim()) : null);
const keepKey = () => store((l) => { l.setItem('p2d-ai', who()); if ($('#keep').checked && $('#key').value.trim()) l.setItem('p2d-key-' + who(), $('#key').value.trim()); else l.removeItem('p2d-key-' + who()); });
/** Each service has its own key, so a key never goes to the other one. */
function service() {
  const g = who() === 'google';
  $('#key').placeholder = g ? 'AI Studio' : 'sk-…';
  $('#get-key').href = g ? 'https://aistudio.google.com/apikey' : 'https://platform.openai.com/api-keys'; $('#who-p').textContent = t(g ? 'byGoogle' : 'byOpenai');
}
const savedKey = () => { const k = store((l) => l.getItem('p2d-key-' + who())) || ''; $('#key').value = k; $('#keep').checked = !!k; };
store((l) => l.removeItem('p2d-key'));                              // the key of a service this app no longer uses
$('#who').value = store((l) => l.getItem('p2d-ai')) === 'openai' ? 'openai' : 'google'; savedKey();
$('#who').onchange = () => { store((l) => l.setItem('p2d-ai', who())); savedKey(); service(); };
$('#key').onchange = $('#keep').onchange = keepKey;

/** Upload to drawings in one go: the plan is read, the walls are fitted to the picture, then the drawings are made. */
async function autoRead() {
  job?.abort();
  const ask = via();
  if (!ask) { $('#ai').open = true; msg('#read-msg', t('needAuto'), 'bad'); $('#ai').scrollIntoView({ block: 'nearest' }); return; }
  const my = job = new AbortController(), t0 = Date.now(), live = () => job === my; let text = '';
  const tick = () => { $('#busy-s').textContent = t('busy', (text.match(/"rects":/g) || []).length, Math.round((Date.now() - t0) / 1000)); };
  tick(); const clock = setInterval(tick, 1000); msg('#read-msg'); $('#b-ai').disabled = true; render();
  try {
    const a = await readPlan(image, ask, { signal: my.signal, onText: (s) => { text = s; } });
    if (!live()) return;
    const f = refine(a, pixels(), doc.paper);
    sel = null;
    change(() => {
      Object.assign(doc, { walls: f.walls, rooms: f.rooms, windows: f.windows, doors: f.doors, balcony: f.balcony, fixed: f.fixed, strengths: null, trips: undefined });
      if (f.north != null) doc.north = f.north;
      if (f.mpp) doc.mpp = f.mpp;
      for (const k of ['name', 'internal', 'external']) if (f.meta[k]) doc.meta[k] = f.meta[k];
      if (f.meta.city) { const c = Object.keys(CITIES).find((c) => f.meta.city.toLowerCase().includes(c.toLowerCase())); doc.meta.city = f.meta.city; if (c) doc.meta.lat = CITIES[c]; }
      doc.auto = { how: f.how, basis: f.basis, rooms: f.rooms.length, walls: f.walls.length };
    });
    msg('#read-msg', t('autoDone', doc.auto), f.how === 'door' || !f.how ? 'bad' : 'good');
    job = null; await make();
  } catch (e) {
    if (!live() || my.signal.aborted) return;
    console.error(e); msg('#read-msg', t(why(e)), 'bad'); $('#ai').open = true;
  } finally { clearInterval(clock); if (live() || !job) { job = null; $('#b-ai').disabled = !image; render(); } }
}
const why = (e) => ({ key: 'e401', limit: 'e429', credit: 'eCredit', net: 'eNet', busy: 'eBusy' })[e.kind] || 'eAi';
$('#b-ai').onclick = () => { if (!image) return msg('#read-msg', t('needImg'), 'bad'); keepKey(); if (!via()) return msg('#read-msg', t('needKey'), 'bad'); autoRead(); };
$('#busy-x').onclick = () => { job?.abort(); job = null; $('#b-ai').disabled = false; render(); };

// ---------- drawings ----------
let S = null, auto = null;
$('#go').onclick = () => make();
async function make() {
  const need = !started ? 'needPlan' : !doc.mpp ? 'needScale' : !doc.walls.length ? 'needWalls' : !doc.rooms.length ? 'needRooms' : null;
  if (need) { show('edit'); msg('#go-msg', t(need), 'bad'); return; }
  await fontsReady; msg('#go-msg');
  try { model = build(toPlan(doc)); auto = strengths(model); S = doc.strengths || auto; paint(); } catch (e) { console.error(e); model = null; show('edit'); msg('#go-msg', t('failed'), 'bad'); return; }
  const w = [doc.north == null && t('noNorth'), !doc.windows.length && t('noWin'), !doc.doors.some((d) => d.entry) && t('noDoor')].filter(Boolean).join(' ');
  msg('#out-msg', [doc.auto && t('autoDone', doc.auto), w].filter(Boolean).join(' '), w || doc.auto?.how === 'door' ? 'bad' : ''); show('out'); editor();
}
function paint() {
  $('#out-name').textContent = model.m.name; $('#out-sub').textContent = [model.m.sub, `${model.total.toFixed(1)} m²`].filter(Boolean).join(' · ');
  $('#sheet').innerHTML = toSVG(sheet(model, S), 'A3 sheet');
  $('#cards').replaceChildren(...DRAW.map(([k, , name]) => {
    const pic = el('div'); pic.innerHTML = toSVG(single(model, S, k), name); pic.onclick = () => enlarge(pic.innerHTML);
    return el('figure', {}, pic, el('figcaption', {}, name, el('button', { onclick: () => run(async () => save(await toPNG(single(model, S, k), 250), file(k + '.png'))) }, t('png'))));
  }));
}
function editor() {
  const rows = [['summary', t('summary'), S.summary, 5], ...DRAW.map(([k, , n]) => [k, n, S.drawings[k] || [], 2])];
  $('#str-f').replaceChildren(...rows.map(([k, n, items, max]) => el('fieldset', {}, el('legend', {}, n), ...Array.from({ length: max }, (_, i) => ['title', 'text'].map((f) => el('input', { value: items[i]?.[f] || '', 'aria-label': `${n} ${i + 1} ${t('p' + f)}`, placeholder: t('p' + f), maxlength: f === 'title' ? 60 : 160, onchange: (e) => {
    S = structuredClone(S); const a = k === 'summary' ? S.summary : (S.drawings[k] ||= []);
    while (a.length <= i) a.push({ title: '', text: '' });
    a[i][f] = e.target.value.trim(); change(() => { doc.strengths = S; }); paint();
  } }))).flat())));
}
$('#str-auto').onclick = () => { change(() => { doc.strengths = null; }); S = auto; paint(); editor(); };
function enlarge(html) { $('#big div').innerHTML = html; $('#big').showModal(); }
$('#sheet').onclick = () => enlarge($('#sheet').innerHTML);
$('#big-x').onclick = () => $('#big').close();
$('#big').onclick = (e) => { if (e.target === $('#big')) $('#big').close(); };
async function run(f) {
  const old = [$('#out-msg').textContent, $('#out-msg').className], bs = document.querySelectorAll('#out button'); bs.forEach((b) => { b.disabled = true; }); msg('#out-msg', t('making'));
  await new Promise((r) => setTimeout(r, 30));
  try { await f(); $('#out-msg').textContent = old[0]; $('#out-msg').className = old[1]; } catch (e) { console.error(e); msg('#out-msg', t('dlFail'), 'bad'); } finally { bs.forEach((b) => { b.disabled = false; }); }
}
$('#d-pdf').onclick = () => run(async () => save(await toPDF(sheet(model, S), model.m.name), file('A3.pdf')));
$('#d-png').onclick = () => run(async () => save(await toPNG(sheet(model, S), 250), file('A3.png')));
$('#d-zip').onclick = () => run(async () => {
  const { zipSync } = await import('./vendor/export.js'), bytes = async (b) => new Uint8Array(await b.arrayBuffer()), z = {};
  for (const [k] of DRAW) z[k + '.png'] = await bytes(await toPNG(single(model, S, k), 200));
  z['sheet.pdf'] = await bytes(await toPDF(sheet(model, S), model.m.name)); z['sheet.png'] = await bytes(await toPNG(sheet(model, S), 200));
  const q = (s) => `"${String(s).replace(/"/g, '""').replace(/^[=+\-@]/, "'$&")}"`;
  z['zones.csv'] = new TextEncoder().encode('room,zone,area_m2\n' + model.rooms.map((r) => `${q(r.name)},${r.zone},${r.area.toFixed(2)}\n`).join('') + (model.balArea ? `Balcony,outdoor,${model.balArea.toFixed(2)}\n` : ''));
  z['plan.json'] = new TextEncoder().encode(snap());
  save(new Blob([zipSync(z, { level: 0 })], { type: 'application/zip' }), file('drawings.zip'));
});

// ---------- start ----------
words(); show('edit');
try { const j = JSON.parse(localStorage.getItem('p2d-doc') || 'null'); if (j?.walls && (j.image || j.walls.length)) { const d = clean(j); await start(d, d.image ? await loadImg(d.image) : null); } } catch { /* nothing to restore */ }
