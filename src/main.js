import '@fontsource-variable/inter';
import '@fontsource/cormorant-garamond/500.css';
import '@fontsource/cormorant-garamond/600.css';
import '@fontsource/cormorant-garamond/500-italic.css';
import * as pdfjs from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { PDFDocument, StandardFonts, rgb, degrees, LineCapStyle, BlendMode } from 'pdf-lib';
import { Filesystem, Directory } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import { Capacitor } from '@capacitor/core';
pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

const $ = s => document.querySelector(s);
const S = { bytes: null, doc: null, page: 1, ops: [], redo: [], tool: 'view', sig: null, pic: null, scale: 1.5, name: 'document.pdf',
  vp: null, items: [], color: '#111111', size: 14, findQ: '', rid: 0, task: null };
const clean = t => String(t).replace(/[^\x20-\xFF]/g, '?');
const fileBytes = async f => new Uint8Array(await f.arrayBuffer());
const hex = c => { const n = parseInt(c.slice(1), 16); return rgb((n >> 16 & 255) / 255, (n >> 8 & 255) / 255, (n & 255) / 255); };
const lw = () => Math.max(1.5, S.size / 6);
const base = () => S.name.replace(/\.pdf$/i, '');
const kb = n => (n / 1024).toFixed(0) + ' KB';
const where = () => Capacitor.isNativePlatform() ? 'Saved in Documents/PDFStudio.' : 'Check your downloads.';
const range = n => [...Array(n).keys()];

/* "all", "odd", "even" or numbers like 1-3,5  ->  sorted zero-based indexes */
function parseRange(str, n) {
  const t = (str || 'all').trim().toLowerCase(), r = new Set();
  if (t === 'all' || t === '') range(n).forEach(i => r.add(i));
  else if (t === 'odd') for (let i = 0; i < n; i += 2) r.add(i);
  else if (t === 'even') for (let i = 1; i < n; i += 2) r.add(i);
  else t.split(/[,\s]+/).forEach(x => {
    const m = x.match(/^(\d+)(?:-(\d+))?$/); if (!m) return;
    let a = +m[1], b = +(m[2] || m[1]); if (a > b) [a, b] = [b, a];
    for (let k = a; k <= b; k++) if (k >= 1 && k <= n) r.add(k - 1);
  });
  return [...r].sort((a, b) => a - b);
}
function askPages() {
  const t = prompt('Apply to which pages? Type all, odd, even, or numbers like 1-3,5', 'all'); if (t === null) return null;
  const r = parseRange(t, S.doc.numPages); if (!r.length) { alert('No valid pages in that selection.'); return null; } return r;
}

/* ---------- load / render ---------- */
async function load(bytes, name, keepPage) {
  S.bytes = bytes; if (name) S.name = name; S.ops = []; S.redo = [];
  S.doc = await pdfjs.getDocument({ data: bytes.slice() }).promise;
  S.page = keepPage ? Math.min(S.page, S.doc.numPages) : 1;
  await render();
  document.body.classList.add('hasdoc'); afterOpen();
  if ($('#pm').classList.contains('show')) buildThumbs();
}
async function render() {
  const my = ++S.rid, p = await S.doc.getPage(S.page), vp = p.getViewport({ scale: S.scale });
  if (S.task) { try { S.task.cancel(); } catch { } }
  const cv = $('#cv'); cv.width = vp.width; cv.height = vp.height; S.vp = vp;
  S.task = p.render({ canvasContext: cv.getContext('2d'), viewport: vp });
  try { await S.task.promise; } catch (e) { if (e && e.name === 'RenderingCancelledException') return; throw e; }
  if (my !== S.rid) return;
  S.items = (await p.getTextContent()).items;
  $('#stage').style.width = vp.width + 'px'; $('#stage').style.height = vp.height + 'px';
  $('#pg').textContent = `${S.page} / ${S.doc.numPages}`;
  drawOps();
}

/* ---------- overlay items ---------- */
const SVGNS = 'http://www.w3.org/2000/svg';
function mk(o) {
  let e;
  if (o.t === 'pen') {
    e = document.createElementNS(SVGNS, 'svg'); e.setAttribute('class', 'op pen');
    e._v = document.createElementNS(SVGNS, 'polyline'); e._h = document.createElementNS(SVGNS, 'polyline'); e._h.setAttribute('class', 'hit');
    e.append(e._v, e._h);
  } else {
    e = document.createElement('div'); e.className = 'op ' + o.t;
    if (o.t === 'img') e.style.backgroundImage = `url(${o.data})`;
    if (['img', 'rect', 'hl', 'box'].includes(o.t)) {
      const h = document.createElement('i'); h.className = 'hd';
      h.onpointerdown = ev => { if (S.tool === 'move') { ev.stopPropagation(); startMove(ev, o, true); } };
      e.append(h);
    }
  }
  e.onpointerdown = ev => {
    if (S.tool === 'delete') { ev.stopPropagation(); const j = S.ops.indexOf(o); if (j > -1) S.ops.splice(j, 1); drawOps(); }
    else if (S.tool === 'move') { ev.stopPropagation(); startMove(ev, o, false); }
  };
  o.el = e; layout(o); return e;
}
function layout(o) {
  const e = o.el, k = S.scale; if (!e) return;
  if (o.t === 'pen') {
    const pts = o.pts.map(p => p[0] * k + ',' + p[1] * k).join(' ');
    e._v.setAttribute('points', pts); e._h.setAttribute('points', pts);
    e._v.setAttribute('stroke', o.color); e._v.setAttribute('stroke-width', o.lw * k); return;
  }
  e.style.left = o.x * k + 'px'; e.style.top = o.y * k + 'px';
  if (o.t === 'text') { e.textContent = o.text; e.style.fontSize = o.size * k + 'px'; e.style.color = o.color; return; }
  e.style.width = o.w * k + 'px'; e.style.height = o.h * k + 'px';
  if (o.t === 'hl') e.style.background = o.color;
  if (o.t === 'box') e.style.border = `${o.lw * k}px solid ${o.color}`;
}
function drawOps() {
  const ov = $('#ov'); ov.innerHTML = '';
  S.ops.forEach(o => { if (o.p === S.page - 1) ov.append(mk(o)); });
  if (S.findQ && S.vp) S.items.forEach(it => {
    if (!it.str || !it.str.toLowerCase().includes(S.findQ)) return;
    const s = it.height || Math.abs(it.transform[3]), a = D(it.transform[4] - 1, it.transform[5] - 0.25 * s), b = D(it.transform[4] + it.width + 1, it.transform[5] + s);
    const d = document.createElement('div'); d.className = 'op find';
    d.style.cssText = `left:${Math.min(a[0], b[0]) * S.scale}px;top:${Math.min(a[1], b[1]) * S.scale}px;width:${Math.abs(b[0] - a[0]) * S.scale}px;height:${Math.abs(b[1] - a[1]) * S.scale}px`;
    ov.append(d);
  });
  $('#undo').disabled = !S.ops.length; $('#redo').disabled = !S.redo.length;
}
/* user-space point -> display point in points */
const D = (a, b) => { const q = S.vp.convertToViewportPoint(a, b); return [q[0] / S.scale, q[1] / S.scale]; };
function startMove(ev, o, resize) {
  const sx = ev.clientX, sy = ev.clientY; let moved = false;
  const ox = o.x, oy = o.y, ow = o.w, oh = o.h, pts = o.pts && o.pts.map(p => [...p]);
  const mv = e => {
    const dx = (e.clientX - sx) / S.scale, dy = (e.clientY - sy) / S.scale; if (Math.abs(dx) + Math.abs(dy) > 1.5) moved = true;
    if (resize) { o.w = Math.max(8, ow + dx); o.h = o.t === 'img' ? o.w * oh / ow : Math.max(8, oh + dy); }
    else if (pts) o.pts = pts.map(p => [p[0] + dx, p[1] + dy]);
    else { o.x = ox + dx; o.y = oy + dy; }
    layout(o);
  };
  const up = () => {
    removeEventListener('pointermove', mv); removeEventListener('pointerup', up);
    if (!moved && o.t === 'text' && !resize) {
      const t = prompt('Edit text (empty = remove):', o.text); if (t === null) return;
      if (t) o.text = t; else S.ops.splice(S.ops.indexOf(o), 1);
      drawOps();
    }
  };
  addEventListener('pointermove', mv); addEventListener('pointerup', up);
}
const addOp = (...os) => { const g = os.length > 1 ? Date.now() + Math.random() : undefined; os.forEach(o => { if (g) o.g = g; S.ops.push(o); }); S.redo = []; drawOps(); };
function undo() {
  const l = S.ops[S.ops.length - 1]; if (!l) return; const g = l.g;
  do { S.redo.push(S.ops.pop()); } while (g && S.ops.length && S.ops[S.ops.length - 1].g === g);
  drawOps();
}
function redo() {
  if (!S.redo.length) return; const g = S.redo[S.redo.length - 1].g;
  do { S.ops.push(S.redo.pop()); } while (g && S.redo.length && S.redo[S.redo.length - 1].g === g);
  drawOps();
}

/* ---------- bake edits into the PDF (handles rotated pages) ---------- */
const T = (x, y, W, H, r) => r === 90 ? [y, x] : r === 180 ? [W - x, y] : r === 270 ? [W - y, H - x] : [x, H - y];
async function bake() {
  const d = await PDFDocument.load(S.bytes), f = await d.embedFont(StandardFonts.Helvetica), pages = d.getPages();
  for (const o of S.ops) {
    const pg = pages[o.p], W = pg.getWidth(), H = pg.getHeight(), r = ((pg.getRotation().angle % 360) + 360) % 360;
    const P = (x, y) => T(x, y, W, H, r);
    const box = () => { const a = P(o.x, o.y), b = P(o.x + o.w, o.y + o.h); return { x: Math.min(a[0], b[0]), y: Math.min(a[1], b[1]), width: Math.abs(b[0] - a[0]), height: Math.abs(b[1] - a[1]) }; };
    const line = (a, b, t, c, cap) => { const s = P(a[0], a[1]), e = P(b[0], b[1]); pg.drawLine({ start: { x: s[0], y: s[1] }, end: { x: e[0], y: e[1] }, thickness: t, color: c, lineCap: cap }); };
    if (o.t === 'rect') pg.drawRectangle({ ...box(), color: rgb(1, 1, 1) });
    else if (o.t === 'hl') pg.drawRectangle({ ...box(), color: hex(o.color), opacity: 0.4, blendMode: BlendMode.Multiply });
    else if (o.t === 'box') {
      const c = hex(o.color), q = [[o.x, o.y], [o.x + o.w, o.y], [o.x + o.w, o.y + o.h], [o.x, o.y + o.h]];
      for (let i = 0; i < 4; i++) line(q[i], q[(i + 1) % 4], o.lw, c, LineCapStyle.Projecting);
    }
    else if (o.t === 'pen') { const c = hex(o.color); for (let i = 1; i < o.pts.length; i++) line(o.pts[i - 1], o.pts[i], o.lw, c, LineCapStyle.Round); }
    else if (o.t === 'text') o.text.split('\n').forEach((ln, n) => {
      const q = P(o.x, o.y + o.size * 0.85 + n * o.size * 1.2);
      pg.drawText(clean(ln), { x: q[0], y: q[1], size: o.size, font: f, color: hex(o.color), rotate: degrees(r) });
    });
    else if (o.t === 'img') {
      const im = o.data.startsWith('data:image/jpeg') ? await d.embedJpg(o.data) : await d.embedPng(o.data), q = P(o.x, o.y + o.h);
      pg.drawImage(im, { x: q[0], y: q[1], width: o.w, height: o.h, rotate: degrees(r) });
    }
  }
  return d.save();
}
async function commit() { if (S.ops.length) await load(await bake(), null, true); }
async function rebuild(order) {
  await commit();
  const src = await PDFDocument.load(S.bytes), out = await PDFDocument.create();
  (await out.copyPages(src, order)).forEach(p => out.addPage(p)); return out.save();
}

/* ---------- drawing tools on the page ---------- */
const ov = $('#ov'), pv = $('#pv'); let drag = null;
const DRAG = ['erase', 'hl', 'box', 'draw'];
const pos = e => { const r = ov.getBoundingClientRect(); return [(e.clientX - r.left) / S.scale, (e.clientY - r.top) / S.scale]; };
ov.onpointerdown = e => {
  if (!S.doc || ['view', 'delete', 'move'].includes(S.tool)) return;
  const [x, y] = pos(e), p = S.page - 1;
  if (DRAG.includes(S.tool)) { drag = { t: S.tool, x, y, w: 0, h: 0, pts: [[x, y]] }; ov.setPointerCapture(e.pointerId); return; }
  if (S.tool === 'text') { const t = prompt('Text to add:'); if (t) addOp({ t: 'text', p, x, y, text: t, size: S.size, color: S.color }); }
  else if (S.tool === 'edit') {
    const [ux, uy] = S.vp.convertToPdfPoint(x * S.scale, y * S.scale), sz = i => i.height || Math.abs(i.transform[3]);
    const it = S.items.find(i => i.str && i.transform[4] <= ux && ux <= i.transform[4] + i.width && i.transform[5] - 0.25 * sz(i) <= uy && uy <= i.transform[5] + sz(i));
    if (!it) { alert('No text found here. Use Erase Area, then Add Text, for scanned pages.'); return; }
    const t = prompt('Edit text (empty = delete it):', it.str); if (t === null) return;
    const tx = it.transform[4], ty = it.transform[5], s = sz(it);
    const a = D(tx - 1, ty - 0.25 * s), b = D(tx + it.width + 1, ty + s * 1.05), q = D(tx, ty);
    const cover = { t: 'rect', p, x: Math.min(a[0], b[0]), y: Math.min(a[1], b[1]), w: Math.abs(b[0] - a[0]), h: Math.abs(b[1] - a[1]) };
    if (t) addOp(cover, { t: 'text', p, x: q[0], y: q[1] - s * 0.85, text: t, size: s, color: '#000000' }); else addOp(cover);
  }
  else if (S.tool === 'sign') {
    if (!S.sig) { openSig(); return; }
    const w = 140, h = w * S.sig.h / S.sig.w; addOp({ t: 'img', p, x: x - w / 2, y: y - h / 2, w, h, data: S.sig.data });
  }
  else if (S.tool === 'pic') {
    if (!S.pic) { $('#f-pic').click(); return; }
    const w = Math.min(180, S.vp.width / S.scale * 0.45), h = w * S.pic.h / S.pic.w;
    addOp({ t: 'img', p, x: x - w / 2, y: y - h / 2, w, h, data: S.pic.data }); S.pic = null;
  }
};
function preview() {
  const k = S.scale, d = drag; if (!d) { pv.innerHTML = ''; return; }
  if (d.t === 'draw') { pv.innerHTML = `<svg style="position:absolute;left:0;top:0;overflow:visible" width="1" height="1"><polyline fill="none" stroke="${S.color}" stroke-width="${lw() * k}" stroke-linecap="round" stroke-linejoin="round" points="${d.pts.map(p => p[0] * k + ',' + p[1] * k).join(' ')}"/></svg>`; return; }
  pv.innerHTML = `<div class="pvbox" style="left:${Math.min(d.x, d.x + d.w) * k}px;top:${Math.min(d.y, d.y + d.h) * k}px;width:${Math.abs(d.w) * k}px;height:${Math.abs(d.h) * k}px"></div>`;
}
ov.onpointermove = e => {
  if (!drag) return; const [x, y] = pos(e); drag.w = x - drag.x; drag.h = y - drag.y;
  if (drag.t === 'draw') drag.pts.push([x, y]); preview();
};
ov.onpointerup = ov.onpointercancel = () => {
  if (!drag) return; const d = drag, p = S.page - 1; drag = null; preview();
  if (d.t === 'draw') { if (d.pts.length > 1) addOp({ t: 'pen', p, pts: d.pts, lw: lw(), color: S.color }); return; }
  if (Math.abs(d.w) < 3 || Math.abs(d.h) < 3) return;
  const r = { p, x: Math.min(d.x, d.x + d.w), y: Math.min(d.y, d.y + d.h), w: Math.abs(d.w), h: Math.abs(d.h) };
  if (d.t === 'erase') addOp({ t: 'rect', ...r });
  if (d.t === 'hl') addOp({ t: 'hl', ...r, color: '#ffe14a' });
  if (d.t === 'box') addOp({ t: 'box', ...r, lw: lw(), color: S.color });
};

/* ---------- signature pad and image picker ---------- */
const sc = $('#sigcv'), g = sc.getContext('2d'); let down = false;
g.lineWidth = 3; g.lineCap = 'round'; g.strokeStyle = '#111';
const pt = e => { const r = sc.getBoundingClientRect(); return [(e.clientX - r.left) * sc.width / r.width, (e.clientY - r.top) * sc.height / r.height]; };
sc.onpointerdown = e => { down = true; g.beginPath(); g.moveTo(...pt(e)); sc.setPointerCapture(e.pointerId); };
sc.onpointermove = e => { if (down) { g.lineTo(...pt(e)); g.stroke(); } };
sc.onpointerup = () => down = false;
const openSig = () => { g.clearRect(0, 0, sc.width, sc.height); $('#sigdlg').showModal(); };
$('#sigclear').onclick = () => g.clearRect(0, 0, sc.width, sc.height);
$('#sigcancel').onclick = () => $('#sigdlg').close();
$('#sigok').onclick = () => { S.sig = { data: sc.toDataURL('image/png'), w: sc.width, h: sc.height }; $('#sigdlg').close(); alert('Now tap the page where the signature should go.'); };
$('#newsig').onclick = () => { S.sig = null; openSig(); };
$('#f-pic').onchange = async e => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return;
  const url = URL.createObjectURL(f), im = new Image(); im.src = url; await im.decode();
  const m = Math.min(1, 1600 / Math.max(im.width, im.height)), c = document.createElement('canvas'); c.width = im.width * m; c.height = im.height * m;
  c.getContext('2d').drawImage(im, 0, 0, c.width, c.height); URL.revokeObjectURL(url);
  S.pic = { data: c.toDataURL(f.type === 'image/png' ? 'image/png' : 'image/jpeg', 0.9), w: c.width, h: c.height };
  alert('Image ready. Tap the page where it should go.');
};

/* ---------- light, menu, dock ---------- */
const SETS = { edit: ['edit'], text: ['text'], erase: ['erase'], sign: ['sign'], draw: ['draw'], hl: ['hl'], box: ['box'], pic: ['pic'], move: ['move'],
  all: ['edit', 'text', 'erase', 'sign', 'draw', 'hl', 'box', 'pic', 'move', 'delete'] };
const LABEL = { edit: 'Edit Text', text: 'Add Text', erase: 'Erase Area', sign: 'Sign', draw: 'Draw', hl: 'Highlight', box: 'Box', pic: 'Image', move: 'Move & Resize', delete: 'Remove Item' };
let pending = null;
function setTool(t) {
  S.tool = t; document.body.dataset.tool = t;
  document.querySelectorAll('#tools [data-tool],#panel [data-tool]').forEach(b => b.classList.toggle('on', b.dataset.tool === t));
  if (t === 'sign' && !S.sig) openSig();
  if (t === 'pic' && !S.pic) $('#f-pic').click();
}
function buildTools(k) {
  const box = $('#tools'); box.innerHTML = '';
  SETS[k].forEach(t => { const b = document.createElement('button'); b.className = 'chip'; b.textContent = LABEL[t]; b.dataset.tool = t; b.onclick = () => setTool(t); box.append(b); });
  setTool(SETS[k][0]);
}
function showUpload() { $('#upload').classList.add('show'); }
function afterOpen() { $('#upload').classList.remove('show'); if (pending) { const k = pending; pending = null; buildTools(k); } }
function closeMenu() { $('#menu').classList.remove('open'); $('#burger').classList.remove('open'); }
function pick(k) { closeMenu(); if (!S.doc) { pending = k; showUpload(); } else buildTools(k); }
const need = () => S.doc || (showUpload(), false);
document.querySelectorAll('[data-pick]').forEach(b => b.onclick = () => pick(b.dataset.pick));
document.querySelectorAll('#panel [data-tool]').forEach(b => b.onclick = () => setTool(b.dataset.tool));
document.querySelectorAll('.acc').forEach(b => b.onclick = () => $('#' + b.dataset.acc).classList.toggle('open'));
$('#lamp').onclick = () => { if (!document.body.classList.toggle('lit')) closeMenu(); };
$('#burger').onclick = () => { $('#menu').classList.toggle('open'); $('#burger').classList.toggle('open'); };
$('#m-open').onclick = () => $('#f-open').click();
$('#menu').addEventListener('click', e => { const b = e.target.closest('button'); if (b && !b.classList.contains('acc')) closeMenu(); });
document.addEventListener('click', e => { if (!e.target.closest('#menu,#burger')) closeMenu(); });
$('#grab').onclick = () => $('#dock').classList.toggle('up');
$('#upclose').onclick = () => { pending = null; $('#upload').classList.remove('show'); };
$('#zin').onclick = () => { S.scale = Math.min(3, S.scale + 0.25); if (S.doc) render(); };
$('#zout').onclick = () => { S.scale = Math.max(0.75, S.scale - 0.25); if (S.doc) render(); };
$('#prev').onclick = () => { if (S.doc && S.page > 1) { S.page--; render(); } };
$('#next').onclick = () => { if (S.doc && S.page < S.doc.numPages) { S.page++; render(); } };
$('#undo').onclick = undo; $('#redo').onclick = redo;
document.querySelectorAll('.dot').forEach(b => b.onclick = () => { S.color = b.dataset.c; document.querySelectorAll('.dot').forEach(x => x.classList.toggle('on', x === b)); });
$('#szm').onclick = () => { S.size = Math.max(6, S.size - 2); $('#szv').textContent = S.size; };
$('#szp').onclick = () => { S.size = Math.min(60, S.size + 2); $('#szv').textContent = S.size; };

/* ---------- open / merge / make ---------- */
$('#open').onclick = () => $('#f-open').click();
$('#f-open').onchange = async e => { const f = e.target.files[0]; if (f) await load(await fileBytes(f), f.name); e.target.value = ''; };
$('#merge').onclick = () => $('#f-merge').click();
$('#f-merge').onchange = async e => {
  const out = await PDFDocument.create();
  if (S.doc) { await commit(); const cur = await PDFDocument.load(S.bytes); (await out.copyPages(cur, cur.getPageIndices())).forEach(p => out.addPage(p)); }
  for (const f of e.target.files) { const d = await PDFDocument.load(await fileBytes(f)); (await out.copyPages(d, d.getPageIndices())).forEach(p => out.addPage(p)); }
  await load(await out.save(), S.doc ? S.name : 'merged.pdf'); e.target.value = '';
};
$('#imgs').onclick = () => $('#f-imgs').click();
$('#f-imgs').onchange = async e => {
  const out = S.doc ? (await commit(), await PDFDocument.load(S.bytes)) : await PDFDocument.create();
  for (const f of e.target.files) {
    const b = await fileBytes(f), im = f.type === 'image/png' ? await out.embedPng(b) : await out.embedJpg(b);
    const k = Math.min(1, 595 / im.width), pg = out.addPage([im.width * k, im.height * k]);
    pg.drawImage(im, { x: 0, y: 0, width: im.width * k, height: im.height * k });
  }
  await load(await out.save(), S.doc ? S.name : 'images.pdf', !!S.doc); e.target.value = '';
};
$('#blank').onclick = async () => {
  const had = !!S.doc, d = had ? (await commit(), await PDFDocument.load(S.bytes)) : await PDFDocument.create();
  d.addPage([595, 842]); await load(await d.save(), had ? S.name : 'new.pdf', had); S.page = S.doc.numPages; await render();
};
$('#delpage').onclick = async () => {
  if (!need() || S.doc.numPages < 2 || !confirm('Delete this page?')) return;
  await commit(); const d = await PDFDocument.load(S.bytes); d.removePage(S.page - 1); await load(await d.save(), null, true);
};
$('#compress').onclick = async () => {
  if (!need()) return; await commit();
  const q = Math.min(95, Math.max(20, +prompt('JPEG quality 20-95 (lower = smaller file). Pages become images, so text is no longer selectable.', '60') || 0));
  if (!q) return; const out = await PDFDocument.create(), before = S.bytes.length;
  for (let i = 1; i <= S.doc.numPages; i++) {
    const p = await S.doc.getPage(i), v = p.getViewport({ scale: 1.3 }), c = document.createElement('canvas'); c.width = v.width; c.height = v.height;
    await p.render({ canvasContext: c.getContext('2d'), viewport: v }).promise;
    const blob = await new Promise(r => c.toBlob(r, 'image/jpeg', q / 100)), im = await out.embedJpg(await fileBytes(blob)), o = p.getViewport({ scale: 1 });
    out.addPage([o.width, o.height]).drawImage(im, { x: 0, y: 0, width: o.width, height: o.height });
  }
  const nb = await out.save();
  if (nb.length < before) { await load(nb, null, true); alert(`Reduced from ${kb(before)} to ${kb(nb.length)}.`); }
  else alert(`The result (${kb(nb.length)}) was not smaller than the original (${kb(before)}). Try a lower quality.`);
};

/* ---------- page manager ---------- */
let PM = { sel: new Set(), token: 0 };
function mark() {
  document.querySelectorAll('.th').forEach(t => t.classList.toggle('sel', PM.sel.has(+t.dataset.i)));
  $('#pmcount').textContent = `${PM.sel.size} of ${S.doc.numPages} selected`;
}
async function buildThumbs() {
  const tok = ++PM.token, gr = $('#pmgrid'), n = S.doc.numPages, doc = S.doc; gr.innerHTML = '';
  PM.sel = new Set([...PM.sel].filter(i => i < n));
  for (let i = 0; i < n; i++) {
    const t = document.createElement('div'); t.className = 'th'; t.dataset.i = i; t.innerHTML = `<canvas></canvas><span>${i + 1}</span>`;
    t.onclick = () => { PM.sel.has(i) ? PM.sel.delete(i) : PM.sel.add(i); S.page = i + 1; mark(); };
    gr.append(t);
  }
  mark();
  for (let i = 0; i < n; i++) {
    if (tok !== PM.token) return;
    const p = await doc.getPage(i + 1), v0 = p.getViewport({ scale: 1 }), v = p.getViewport({ scale: 150 / v0.width });
    const c = gr.children[i] && gr.children[i].firstChild; if (!c) return; c.width = v.width; c.height = v.height;
    await p.render({ canvasContext: c.getContext('2d'), viewport: v }).promise;
  }
}
async function openPM() { if (!need()) return; await commit(); PM.sel = new Set(); $('#pm').classList.add('show'); buildThumbs(); }
$('#pmdone').onclick = () => { PM.token++; $('#pm').classList.remove('show'); render(); };
document.querySelectorAll('[data-sel]').forEach(b => b.onclick = () => {
  if (!S.doc) return; const n = S.doc.numPages, k = b.dataset.sel;
  if (k === 'all') PM.sel = new Set(range(n)); else if (k === 'none') PM.sel = new Set();
  else if (k === 'odd' || k === 'even') PM.sel = new Set(parseRange(k, n));
  else if (k === 'inv') PM.sel = new Set(range(n).filter(i => !PM.sel.has(i)));
  else { const t = prompt('Select pages: all, odd, even, or numbers like 1-3,5', ''); if (t === null) return; PM.sel = new Set(parseRange(t, n)); }
  mark();
});
async function rotateSel(a, delta) {
  await commit(); const d = await PDFDocument.load(S.bytes);
  a.forEach(i => { const p = d.getPage(i); p.setRotation(degrees((((p.getRotation().angle + delta) % 360) + 360) % 360)); });
  await load(await d.save(), null, true);
}
async function moveSel(dir) {
  const n = S.doc.numPages, arr = range(n), s = arr.map(i => PM.sel.has(i)), sw = (i, j) => { [arr[i], arr[j]] = [arr[j], arr[i]]; [s[i], s[j]] = [s[j], s[i]]; };
  if (dir < 0) { for (let i = 1; i < n; i++) if (s[i] && !s[i - 1]) sw(i, i - 1); }
  else { for (let i = n - 2; i >= 0; i--) if (s[i] && !s[i + 1]) sw(i, i + 1); }
  PM.sel = new Set(s.map((v, i) => v ? i : -1).filter(i => i >= 0)); await load(await rebuild(arr), null, true);
}
async function askDeliver(bytes, fn) {
  if (confirm('Open the new file here?\nOK opens it. Cancel saves it to your phone.')) { PM.token++; $('#pm').classList.remove('show'); await load(bytes, fn); }
  else { await deliver(bytes, fn); alert(where()); }
}
const PA = {
  async del(a) {
    const n = S.doc.numPages; if (a.length >= n) { alert('A PDF needs at least one page.'); return; }
    if (!confirm(`Delete ${a.length} page(s)?`)) return; PM.sel = new Set(); await load(await rebuild(range(n).filter(i => !a.includes(i))), null, true);
  },
  async ext(a) { await askDeliver(await rebuild(a), base() + '-extract.pdf'); },
  async rl(a) { await rotateSel(a, -90); }, async rr(a) { await rotateSel(a, 90); },
  async dup(a) { const o = []; range(S.doc.numPages).forEach(i => { o.push(i); if (a.includes(i)) o.push(i); }); PM.sel = new Set(); await load(await rebuild(o), null, true); },
  async ml() { await moveSel(-1); }, async mr() { await moveSel(1); },
  async rev() { PM.sel = new Set(); await load(await rebuild(range(S.doc.numPages).reverse()), null, true); }
};
document.querySelectorAll('[data-pa]').forEach(b => b.onclick = async () => {
  if (!S.doc) return; if (b.dataset.pa !== 'rev' && !PM.sel.size) { alert('Select pages first.'); return; }
  await PA[b.dataset.pa]([...PM.sel].sort((x, y) => x - y));
});

/* ---------- tools ---------- */
async function watermark() {
  if (!need()) return; await commit();
  const text = prompt('Watermark text:', 'CONFIDENTIAL'); if (!text) return; const pr = askPages(); if (!pr) return;
  const d = await PDFDocument.load(S.bytes), f = await d.embedFont(StandardFonts.HelveticaBold), ps = d.getPages();
  pr.forEach(i => {
    const pg = ps[i], W = pg.getWidth(), H = pg.getHeight(), size = Math.max(18, Math.min(90, 1.2 * Math.min(W, H) / clean(text).length * 1.3));
    const w = f.widthOfTextAtSize(clean(text), size), c = 0.7071;
    pg.drawText(clean(text), { x: W / 2 - w / 2 * c, y: H / 2 - w / 2 * c, size, font: f, color: rgb(0.5, 0.5, 0.5), opacity: 0.25, rotate: degrees(45) });
  });
  await load(await d.save(), null, true);
}
async function pagenums() {
  if (!need()) return; await commit(); const pr = askPages(); if (!pr) return;
  const d = await PDFDocument.load(S.bytes), f = await d.embedFont(StandardFonts.Helvetica), ps = d.getPages(), n = ps.length;
  pr.forEach(i => { const pg = ps[i], t = `${i + 1} / ${n}`, w = f.widthOfTextAtSize(t, 10); pg.drawText(t, { x: (pg.getWidth() - w) / 2, y: 20, size: 10, font: f, color: rgb(0.25, 0.25, 0.25) }); });
  await load(await d.save(), null, true);
}
async function reverse() { if (!need()) return; if (confirm('Reverse the order of all pages?')) await load(await rebuild(range(S.doc.numPages).reverse()), null, true); }
async function split() {
  if (!need()) return; await commit(); const n = S.doc.numPages;
  const k = parseInt(prompt(`Split ${n} pages into files of how many pages each?`, '1')); if (!k || k < 1) return;
  const src = await PDFDocument.load(S.bytes); let c = 0;
  for (let i = 0; i < n; i += k) {
    const out = await PDFDocument.create(), idx = []; for (let j = i; j < Math.min(n, i + k); j++) idx.push(j);
    (await out.copyPages(src, idx)).forEach(p => out.addPage(p)); await deliver(await out.save(), `${base()}-part${++c}.pdf`);
  }
  alert(`Created ${c} files. ${where()}`);
}
let found = { q: '', hits: [], k: -1 };
async function find() {
  if (!need()) return; const q = prompt('Find text:', found.q); if (!q) return;
  if (q !== found.q) {
    found = { q, hits: [], k: -1 };
    for (let i = 1; i <= S.doc.numPages; i++) {
      const tc = await (await S.doc.getPage(i)).getTextContent();
      if (tc.items.map(x => x.str).join(' ').toLowerCase().includes(q.toLowerCase())) found.hits.push(i);
    }
  }
  S.findQ = q.toLowerCase();
  if (!found.hits.length) { S.findQ = ''; drawOps(); alert('No matches found.'); return; }
  found.k = (found.k + 1) % found.hits.length; S.page = found.hits[found.k]; await render();
  alert(`Page ${S.page} (match ${found.k + 1} of ${found.hits.length} pages). Run Find Text again for the next one.`);
}
async function copytext() {
  if (!need()) return; let out = '';
  for (let i = 1; i <= S.doc.numPages; i++) out += `--- Page ${i} ---\n` + (await (await S.doc.getPage(i)).getTextContent()).items.map(x => x.str + (x.hasEOL ? '\n' : '')).join('') + '\n\n';
  try { await navigator.clipboard.writeText(out); alert('All text copied to the clipboard.'); } catch { prompt('Copy the text below:', out.slice(0, 20000)); }
}
async function exportimg() {
  if (!need()) return; await commit(); const pr = askPages(); if (!pr) return;
  for (const i of pr) {
    const p = await S.doc.getPage(i + 1), v = p.getViewport({ scale: 2 }), c = document.createElement('canvas'); c.width = v.width; c.height = v.height;
    await p.render({ canvasContext: c.getContext('2d'), viewport: v }).promise;
    const blob = await new Promise(r => c.toBlob(r, 'image/png')); await deliver(await fileBytes(blob), `${base()}-page${i + 1}.png`, { mime: 'image/png' });
  }
  alert(`Exported ${pr.length} image(s). ${where()}`);
}
async function info() {
  if (!need()) return; await commit(); const d = await PDFDocument.load(S.bytes);
  const t = prompt(`${d.getPageCount()} pages, ${kb(S.bytes.length)}.\nTitle:`, d.getTitle() || ''); if (t === null) return;
  const a = prompt('Author:', d.getAuthor() || ''); if (a === null) return;
  d.setTitle(t); d.setAuthor(a); await load(await d.save(), null, true);
}
const ACT = { pages: openPM, watermark, pagenums, reverse, split, find, copytext, exportimg, info };
document.querySelectorAll('[data-act]').forEach(b => b.onclick = () => ACT[b.dataset.act]());

/* ---------- save / share ---------- */
const b64 = u8 => { let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode(...u8.subarray(i, i + 0x8000)); return btoa(s); };
async function deliver(u8, fn, o = {}) {
  if (Capacitor.isNativePlatform()) {
    if (o.share) { const r = await Filesystem.writeFile({ path: fn, data: b64(u8), directory: Directory.Cache }); await Share.share({ title: fn, url: r.uri }); }
    else await Filesystem.writeFile({ path: `PDFStudio/${fn}`, data: b64(u8), directory: Directory.Documents, recursive: true });
  } else if (o.pick && window.showSaveFilePicker) {
    const h = await showSaveFilePicker({ suggestedName: fn, types: [{ accept: { 'application/pdf': ['.pdf'] } }] });
    const w = await h.createWritable(); await w.write(u8); await w.close();
  } else {
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([u8], { type: o.mime || 'application/pdf' })); a.download = fn; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  }
}
async function saveFile(share) {
  if (!need()) return; await commit();
  const name = prompt('File name:', S.name); if (name === null) return;
  const fn = (name || S.name).replace(/\.pdf$/i, '') + '.pdf';
  await deliver(S.bytes, fn, { share, pick: true }); S.name = fn;
  if (Capacitor.isNativePlatform() && !share) alert(`Saved to Documents/PDFStudio/${fn}`);
}
$('#save').onclick = () => saveFile(false);
$('#share').onclick = () => saveFile(true);
