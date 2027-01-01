// Recorded shapes -> SVG (screen), canvas (PNG) and jsPDF (vector A3).
const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const f = (v) => +v.toFixed(3), PT = .3528;

export function toSVG(d, label = '') {
  const Y = (y) => d.h - y, out = [];
  for (const o of d.ops) {
    if (o.t === 'path') out.push(`<path d="${o.rings.map((r) => 'M' + r.map((p) => `${f(p[0])} ${f(Y(p[1]))}`).join('L') + 'Z').join('')}" fill="${o.fc}" fill-rule="evenodd"${o.a < 1 ? ` opacity="${o.a}"` : ''}${o.ec && o.lw ? ` stroke="${o.ec}" stroke-width="${f(o.lw)}"` : ''}/>`);
    else if (o.t === 'line') out.push(`<path d="M${o.pts.map((p) => `${f(p[0])} ${f(Y(p[1]))}`).join('L')}" fill="none" stroke="${o.c}" stroke-width="${f(o.lw)}"${o.dash ? ` stroke-dasharray="${o.dash.map(f).join(' ')}"` : ''}${o.round ? ' stroke-linecap="round" stroke-linejoin="round"' : ''}/>`);
    else { const [x, y] = [f(o.p[0]), f(Y(o.p[1]))]; out.push(`<text x="${x}" y="${y}" font-size="${f(o.size * PT)}"${o.b ? ' font-weight="700"' : ''} fill="${o.c}"${o.ha !== 'left' ? ` text-anchor="${o.ha === 'center' ? 'middle' : 'end'}"` : ''}${o.rot ? ` transform="rotate(${-o.rot} ${x} ${y})"` : ''}>${esc(o.s)}</text>`); }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${f(d.w)} ${f(d.h)}" font-family="'Inter Drawing','Noto Sans KR',sans-serif" role="img" aria-label="${esc(label)}"><rect width="100%" height="100%" fill="${d.bg}"/>${out.join('')}</svg>`;
}

export function toCanvas(d, dpi) {
  const s = dpi / 25.4, cv = document.createElement('canvas'), g = cv.getContext('2d'), Y = (y) => d.h - y;
  cv.width = Math.round(d.w * s); cv.height = Math.round(d.h * s);
  g.fillStyle = d.bg; g.fillRect(0, 0, cv.width, cv.height); g.scale(s, s);
  for (const o of d.ops) {
    g.globalAlpha = o.a ?? 1; g.setLineDash(o.dash || []); g.lineCap = o.round ? 'round' : 'butt'; g.lineJoin = o.round ? 'round' : 'miter';
    if (o.t === 'text') {
      g.save(); g.translate(o.p[0], Y(o.p[1])); g.rotate(-o.rot * Math.PI / 180);
      // tiny font sizes are unreliable in canvas, so draw at 100x and scale down
      g.scale(.01, .01); g.font = `${o.b ? 700 : 400} ${o.size * PT * 100}px 'Inter Drawing','Noto Sans KR',sans-serif`; g.textAlign = o.ha; g.fillStyle = o.c; g.fillText(o.s, 0, 0); g.restore();
      continue;
    }
    g.beginPath();
    for (const r of o.rings || [o.pts]) { r.forEach((p, i) => g[i ? 'lineTo' : 'moveTo'](p[0], Y(p[1]))); if (o.rings) g.closePath(); }
    if (o.t === 'path' && o.fc !== 'none') { g.fillStyle = o.fc; g.fill('evenodd'); }
    const ec = o.t === 'line' ? o.c : o.ec;
    if (ec && o.lw) { g.strokeStyle = ec; g.lineWidth = o.lw; g.stroke(); }
  }
  return cv;
}
export const toPNG = (d, dpi) => new Promise((ok, no) => toCanvas(d, dpi).toBlob((b) => (b ? ok(b) : no(new Error('PNG export failed'))), 'image/png'));

let fonts;
const b64 = async (u) => { const b = new Uint8Array(await (await fetch(u)).arrayBuffer()); let s = ''; for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192)); return btoa(s); };
const inFont = (s) => /^[\x20-\u017e\u2013\u2014\u2018\u2019\u201c\u201d\u2022\u2026\u2192\u2248]*$/.test(s);

export async function toPDF(d, title) {
  const { jsPDF } = await import('./vendor/export.js');
  const pdf = new jsPDF({ orientation: d.w > d.h ? 'l' : 'p', unit: 'mm', format: [d.w, d.h], compress: true });
  pdf.setProperties({ title, creator: 'Plan to Drawings, Made by Sunny Apps' });
  if (d.ops.some((o) => o.t === 'text' && !inFont(o.s))) {        // other scripts (Korean, for example) are not in the embedded font
    pdf.addImage(toCanvas(d, 300).toDataURL('image/jpeg', .93), 'JPEG', 0, 0, d.w, d.h);
    return pdf.output('blob');
  }
  fonts ||= Promise.all(['Regular', 'Bold'].map((w) => b64(new URL(`./fonts/Inter-${w}.ttf`, import.meta.url))));
  (await fonts).forEach((v, i) => { const n = `Inter${i}.ttf`; pdf.addFileToVFS(n, v); pdf.addFont(n, 'InterD', i ? 'bold' : 'normal'); });
  const Y = (y) => d.h - y, hex = (c) => (c === 'white' ? '#FFFFFF' : c);
  let alpha = 1;
  const setA = (a) => { if (a !== alpha) { pdf.setGState(pdf.GState({ opacity: a, 'stroke-opacity': a })); alpha = a; } };
  pdf.setFillColor(d.bg); pdf.rect(0, 0, d.w, d.h, 'F');
  for (const o of d.ops) {
    setA(o.a ?? 1);
    if (o.t === 'text') {
      pdf.setFont('InterD', o.b ? 'bold' : 'normal'); pdf.setFontSize(o.size); pdf.setTextColor(hex(o.c));
      const w = o.ha === 'left' ? 0 : pdf.getTextWidth(o.s) * (o.ha === 'center' ? .5 : 1), a = o.rot * Math.PI / 180;
      pdf.text(o.s, o.p[0] - w * Math.cos(a), Y(o.p[1]) + w * Math.sin(a), { angle: o.rot });
      continue;
    }
    const ec = o.t === 'line' ? o.c : o.ec, fill = o.t === 'path' && o.fc !== 'none', stroke = ec && o.lw;
    if (!fill && !stroke) continue;
    if (fill) pdf.setFillColor(hex(o.fc));
    if (stroke) { pdf.setDrawColor(hex(ec)); pdf.setLineWidth(o.lw); pdf.setLineDashPattern(o.dash || [], 0); pdf.setLineCap(o.round ? 1 : 0); pdf.setLineJoin(o.round ? 1 : 0); }
    for (const r of o.rings || [o.pts]) { r.forEach((p, i) => pdf[i ? 'lineTo' : 'moveTo'](p[0], Y(p[1]))); if (o.rings) pdf.close(); }
    if (fill && stroke) pdf.fillStrokeEvenOdd(); else if (fill) pdf.fillEvenOdd(); else pdf.stroke();
  }
  return pdf.output('blob');
}
