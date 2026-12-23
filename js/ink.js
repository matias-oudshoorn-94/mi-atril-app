// Capa de tinta para el Apple Pencil sobre la hoja del atril.
//
// Cada trazo se ancla a la línea de letra donde empezó y sus puntos se guardan
// en "em" (múltiplos del tamaño de letra) relativos a esa línea. Así el trazo
// acompaña al texto si cambia el tamaño de letra, las columnas, la orientación
// o la transposición. Si el tema se edita, se busca la línea por su texto.
//
// Con el Pencil se dibuja; con el dedo se scrollea (salvo que se active
// "dibujar con el dedo" para iPhone o iPad sin lápiz).

import { monoCharRatio } from './sheet.js';
import { snapWords } from './parts.js';

const SVG_NS = 'http://www.w3.org/2000/svg';

export const PEN_COLORS = ['ink', '#c0392b', '#0f766e', '#1d4ed8', '#7e22ce', '#c2410c'];
export const HL_COLORS = ['#facc15', '#4ade80', '#f472b6', '#38bdf8', '#fb923c'];
export const PEN_SIZES = { fino: 0.06, medio: 0.11, grueso: 0.2 };
export const HL_WIDTH = 1.05; // casi una línea de alto
const MIN_STEP_PX = 0.75;

const svgEl = (tag, attrs = {}) => {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  return el;
};
const f = (n) => Math.round(n * 10) / 10;

/** Contorno relleno de un trazo de lapicera con ancho variable según la presión. */
function penOutline(pts, width) {
  const radius = (p) => (width / 2) * (0.35 + 0.65 * p);
  if (pts.length === 1) {
    const [x, y, p] = pts[0];
    const r = Math.max(radius(p), 0.6);
    return `M${f(x - r)} ${f(y)}a${f(r)} ${f(r)} 0 1 0 ${f(2 * r)} 0a${f(r)} ${f(r)} 0 1 0 ${f(-2 * r)} 0Z`;
  }
  const n = pts.length;
  const left = [];
  const right = [];
  const radii = [];
  for (let i = 0; i < n; i++) {
    const a = pts[Math.max(0, i - 1)];
    const b = pts[Math.min(n - 1, i + 1)];
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const len = Math.hypot(dx, dy) || 1;
    const nx = -dy / len;
    const ny = dx / len;
    // presión suavizada con los vecinos para evitar "dientes"
    const p = (a[2] + 2 * pts[i][2] + b[2]) / 4;
    const r = Math.max(radius(p), 0.5);
    radii.push(r);
    left.push([pts[i][0] + nx * r, pts[i][1] + ny * r]);
    right.push([pts[i][0] - nx * r, pts[i][1] - ny * r]);
  }
  const side = (arr) => {
    let d = '';
    for (let i = 1; i < arr.length - 1; i++) {
      const mx = (arr[i][0] + arr[i + 1][0]) / 2;
      const my = (arr[i][1] + arr[i + 1][1]) / 2;
      d += `Q${f(arr[i][0])} ${f(arr[i][1])} ${f(mx)} ${f(my)}`;
    }
    const last = arr[arr.length - 1];
    return d + `L${f(last[0])} ${f(last[1])}`;
  };
  const rEnd = radii[n - 1];
  const rStart = radii[0];
  const rr = right.slice().reverse();
  return `M${f(left[0][0])} ${f(left[0][1])}${side(left)}`
    + `A${f(rEnd)} ${f(rEnd)} 0 0 0 ${f(rr[0][0])} ${f(rr[0][1])}`
    + side(rr)
    + `A${f(rStart)} ${f(rStart)} 0 0 0 ${f(left[0][0])} ${f(left[0][1])}Z`;
}

const polyline = (pts) => pts.map(([x, y], i) => `${i ? 'L' : 'M'}${f(x)} ${f(y)}`).join('');

function distToSegment(px, py, [ax, ay], [bx, by]) {
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  const t = len2 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2)) : 0;
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

/**
 * @param surface  contenedor posicionado que envuelve al `.sheet-body`
 * @param opts.getEm      () => tamaño de letra actual en px
 * @param opts.getLines   () => líneas del texto normalizado (para re-anclar por texto)
 * @param opts.onChange   (strokes) => void, se llama tras cada cambio para guardar
 * @param opts.styleFor   (stroke) => { visible, color }: filtra por músico y aplica su color
 * @param opts.onSelectLines  ({ from, to, fromCol, toCol, tap }) => void: herramienta "parte" (elegir
 *   líneas o algunas palabras; las columnas quedan en null si abarca la línea completa)
 */
export function createInkLayer(surface, { getEm, getLines, onChange, styleFor = (s) => ({ visible: true, color: s.color }), onSelectLines = () => {} }) {
  const layer = document.createElement('div');
  layer.className = 'ink-layer';
  // El resaltador va DEBAJO del texto (como en papel); la lapicera, encima.
  const under = svgEl('svg', { class: 'ink-svg ink-under', 'aria-hidden': 'true' });
  const svg = svgEl('svg', { class: 'ink-svg', 'aria-hidden': 'true' });
  const committedHl = svgEl('g');
  const committed = svgEl('g');
  const live = svgEl('g');
  under.append(committedHl);
  svg.append(committed, live);
  layer.append(svg);
  surface.prepend(under);
  surface.append(layer);

  let strokes = [];
  let undoStack = [];
  let redoStack = [];
  let enabled = false;
  let fingerDraws = false;
  let tool = 'pen';
  let penColor = PEN_COLORS[0];
  let hlColor = HL_COLORS[0];
  let penSize = 'medio';
  let who = null; // músico que está marcando (en proyectos)

  let boxes = new Map();   // índice de línea → caja en px (relativa a la superficie)
  let rendered = new Map(); // id de trazo → puntos en px (para el borrador)

  // ── Geometría ──
  function measure() {
    boxes = new Map();
    const base = surface.getBoundingClientRect();
    for (const el of surface.querySelectorAll('.ln[data-i]')) {
      const r = el.getBoundingClientRect();
      boxes.set(Number(el.dataset.i), { i: Number(el.dataset.i), x: r.left - base.left, y: r.top - base.top, w: r.width, h: r.height });
    }
  }

  function nearestBox(x, y) {
    let best = null;
    let bestD = Infinity;
    for (const b of boxes.values()) {
      const dx = x < b.x ? b.x - x : x > b.x + b.w ? x - (b.x + b.w) : 0;
      const dy = y < b.y ? b.y - y : y > b.y + b.h ? y - (b.y + b.h) : 0;
      const d = dx * 3 + dy; // preferimos la línea de la misma columna
      if (d < bestD) { bestD = d; best = b; }
    }
    return best;
  }

  /** Encuentra la línea a la que está anclado un trazo (re-ancla por texto si el tema cambió). */
  function anchorBox(stroke) {
    const lines = getLines();
    const { i, text } = stroke.line;
    if (lines[i] === text && boxes.has(i)) return boxes.get(i);
    let best = null;
    for (const [idx, box] of boxes) {
      if (lines[idx] === text && (best == null || Math.abs(idx - i) < Math.abs(best.i - i))) best = box;
    }
    if (best) return best;
    if (boxes.has(i)) return boxes.get(i);
    let last = null;
    for (const box of boxes.values()) if (box.i <= i && (!last || box.i > last.i)) last = box;
    return last;
  }

  function toPx(stroke, box, em) {
    return stroke.pts.map(([x, y, p]) => [box.x + x * em, box.y + y * em, p]);
  }

  function strokeNode(stroke, pts, em, color = stroke.color) {
    const width = stroke.width * em;
    if (stroke.tool === 'hl') {
      return svgEl('path', { class: 'ink-hl', d: polyline(pts), stroke: color === 'ink' ? HL_COLORS[0] : color, 'stroke-width': f(width) });
    }
    const attrs = { class: color === 'ink' ? 'ink-pen ink-auto' : 'ink-pen', d: penOutline(pts, width) };
    if (color !== 'ink') attrs.fill = color;
    return svgEl('path', attrs);
  }

  function render() {
    measure();
    const em = getEm();
    rendered = new Map();
    const hl = [];
    const pens = [];
    for (const stroke of strokes) {
      const style = styleFor(stroke);
      if (!style.visible) continue; // filtrado: tampoco se puede borrar sin verlo
      const box = anchorBox(stroke);
      if (!box) continue;
      const pts = toPx(stroke, box, em);
      rendered.set(stroke.id, { pts, radius: (stroke.width * em) / 2 });
      (stroke.tool === 'hl' ? hl : pens).push(strokeNode(stroke, pts, em, style.color));
    }
    committedHl.replaceChildren(...hl);
    committed.replaceChildren(...pens);
  }

  // ── Historial ──
  function apply(op, direction) {
    const add = direction === 'do' ? op.add : op.remove;
    const remove = direction === 'do' ? op.remove : op.add;
    if (remove.length) {
      const ids = new Set(remove.map((s) => s.id));
      strokes = strokes.filter((s) => !ids.has(s.id));
    }
    if (add.length) {
      // Un trazo que vuelve (deshacer un borrado) entra con id nuevo: el viejo
      // ya quedó como borrado para la banda y no debe "revivir" en otros equipos.
      const fresh = add.map((s) => ({ ...s, id: crypto.randomUUID() }));
      if (direction === 'do') op.add = fresh; else op.remove = fresh;
      strokes = strokes.concat(fresh);
    }
  }
  function commit(op) {
    if (!op.add.length && !op.remove.length) return;
    apply(op, 'do');
    undoStack.push(op);
    if (undoStack.length > 200) undoStack.shift();
    redoStack = [];
    render();
    onChange(strokes);
  }

  // ── Entrada (Pointer Events) ──
  let drawing = null; // { pointerId, stroke, box, em, pts(px) }
  let selecting = null; // herramienta "parte": { pointerId, start, end, touch, x0, y0 }
  let erasing = null; // { pointerId, removed: [] }
  let frame = 0;

  const local = (e) => {
    const r = surface.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  };
  const accepts = (e) => enabled && (e.pointerType !== 'touch' || fingerDraws) && (e.pointerType !== 'mouse' || e.button === 0);

  function eraseAt(x, y) {
    const hits = [];
    for (const stroke of strokes) {
      const info = rendered.get(stroke.id);
      if (!info) continue;
      const reach = info.radius + 8;
      const { pts } = info;
      const hit = pts.length === 1
        ? Math.hypot(x - pts[0][0], y - pts[0][1]) < reach
        : pts.some((p, k) => k > 0 && distToSegment(x, y, pts[k - 1], p) < reach);
      if (hit) hits.push(stroke);
    }
    if (!hits.length) return;
    const ids = new Set(hits.map((s) => s.id));
    strokes = strokes.filter((s) => !ids.has(s.id));
    erasing.removed.push(...hits);
    render();
  }

  function drawLive() {
    frame = 0;
    if (!drawing) return;
    const { stroke, pts, em } = drawing;
    live.replaceChildren(strokeNode(stroke, pts, em, styleFor(stroke).color));
  }

  // Columna (carácter) de la línea bajo el lápiz: la letra es monoespaciada.
  const charW = () => getEm() * monoCharRatio();
  const colAt = (box, x) => Math.max(0, Math.round((x - box.x) / charW()));

  /** Selección en curso ordenada y ajustada a palabras: { from, to, fromCol, toCol }. */
  function selectionRange(sel) {
    let [a, b] = [sel.start, sel.end];
    if (a.box.i > b.box.i || (a.box.i === b.box.i && a.col > b.col)) [a, b] = [b, a];
    const cols = snapWords(getLines(), a.box.i, a.col, b.box.i, b.col);
    return { from: a.box.i, to: b.box.i, ...cols };
  }

  function drawSelection() {
    if (!selecting) { live.replaceChildren(); return; }
    const { from, to, fromCol, toCol } = selectionRange(selecting);
    const lines = getLines();
    const cw = charW();
    const rects = [];
    for (const b of boxes.values()) {
      if (b.i < from || b.i > to) continue;
      const text = lines[b.i] ?? '';
      const x0 = b.i === from && fromCol != null ? b.x + fromCol * cw : b.x - 4;
      const x1 = b.i === to && toCol != null ? b.x + toCol * cw : Math.max(b.x + text.trimEnd().length * cw, b.x) + 4;
      if (x1 > x0) rects.push(svgEl('rect', { class: 'ink-select', x: f(x0), y: f(b.y), width: f(x1 - x0), height: f(b.h) }));
    }
    live.replaceChildren(...rects);
  }

  layer.addEventListener('pointerdown', (e) => {
    // Herramienta "parte": tocar una línea (también con el dedo) o arrastrar sobre varias.
    if (enabled && tool === 'part' && !selecting && (e.pointerType !== 'mouse' || e.button === 0)) {
      measure();
      const [x, y] = local(e);
      const box = nearestBox(x, y);
      if (!box) return;
      const touch = e.pointerType === 'touch' && !fingerDraws; // el dedo sigue pudiendo scrollear
      const at = { box, col: colAt(box, x) };
      selecting = { pointerId: e.pointerId, start: at, end: at, touch, x0: e.clientX, y0: e.clientY };
      if (!touch) { e.preventDefault(); layer.setPointerCapture(e.pointerId); drawSelection(); }
      return;
    }
    if (!accepts(e) || drawing || erasing || tool === 'part') return;
    measure();
    if (!boxes.size) return;
    e.preventDefault();
    layer.setPointerCapture(e.pointerId);
    const [x, y] = local(e);
    // El botón de goma de algunos lápices (button 5) borra.
    if (tool === 'eraser' || e.button === 5) {
      erasing = { pointerId: e.pointerId, removed: [] };
      eraseAt(x, y);
      return;
    }
    const box = nearestBox(x, y);
    const em = getEm();
    const isHl = tool === 'hl';
    drawing = {
      pointerId: e.pointerId,
      box,
      em,
      pts: [[x, y, e.pointerType === 'pen' ? e.pressure || 0.5 : 0.5]],
      stroke: {
        id: crypto.randomUUID(),
        tool: isHl ? 'hl' : 'pen',
        color: isHl ? hlColor : penColor,
        width: isHl ? HL_WIDTH : PEN_SIZES[penSize],
        line: { i: box.i, text: getLines()[box.i] ?? '' },
        who,
        pts: [],
      },
    };
    drawLive();
  });

  layer.addEventListener('pointermove', (e) => {
    if (selecting && e.pointerId === selecting.pointerId) {
      if (selecting.touch) return;
      e.preventDefault();
      const [x, y] = local(e);
      const box = nearestBox(x, y);
      if (!box) return;
      const col = colAt(box, x);
      if (box !== selecting.end.box || col !== selecting.end.col) { selecting.end = { box, col }; drawSelection(); }
      return;
    }
    if (erasing && e.pointerId === erasing.pointerId) {
      for (const ev of e.getCoalescedEvents?.() ?? [e]) eraseAt(...local(ev));
      return;
    }
    if (!drawing || e.pointerId !== drawing.pointerId) return;
    e.preventDefault();
    for (const ev of e.getCoalescedEvents?.() ?? [e]) {
      const [x, y] = local(ev);
      const last = drawing.pts[drawing.pts.length - 1];
      if (Math.hypot(x - last[0], y - last[1]) < MIN_STEP_PX) continue;
      drawing.pts.push([x, y, ev.pointerType === 'pen' ? ev.pressure || 0.5 : 0.5]);
    }
    frame ||= requestAnimationFrame(drawLive);
  });

  function finish(e) {
    if (selecting && e.pointerId === selecting.pointerId) {
      const sel = selecting;
      selecting = null;
      drawSelection();
      if (e.type === 'pointercancel') return; // el dedo scrolleó
      if (sel.touch && Math.hypot(e.clientX - sel.x0, e.clientY - sel.y0) > 12) return;
      // Tocar (sin arrastrar) elige la estrofa; arrastrar elige líneas o palabras.
      const tap = sel.start.box === sel.end.box && Math.abs(sel.start.col - sel.end.col) < 1;
      onSelectLines({ ...selectionRange(sel), tap });
      return;
    }
    if (erasing && e.pointerId === erasing.pointerId) {
      const { removed } = erasing;
      erasing = null;
      if (removed.length) {
        undoStack.push({ add: [], remove: removed });
        redoStack = [];
        onChange(strokes);
      }
      return;
    }
    if (!drawing || e.pointerId !== drawing.pointerId) return;
    const { stroke, box, em, pts } = drawing;
    drawing = null;
    live.replaceChildren();
    // El resaltador sale recto: horizontal si el gesto fue mayormente horizontal.
    let final = pts;
    if (stroke.tool === 'hl' && pts.length > 1) {
      const first = pts[0];
      const lastPt = pts[pts.length - 1];
      const ys = pts.map((p) => p[1]);
      if (Math.abs(lastPt[0] - first[0]) > 3 * (Math.max(...ys) - Math.min(...ys))) {
        const yAvg = ys.reduce((a, b) => a + b, 0) / ys.length;
        final = [[first[0], yAvg, 0.5], [lastPt[0], yAvg, 0.5]];
      }
    }
    stroke.pts = final.map(([x, y, p]) => [(x - box.x) / em, (y - box.y) / em, p]);
    commit({ add: [stroke], remove: [] });
  }
  layer.addEventListener('pointerup', finish);
  layer.addEventListener('pointercancel', finish);

  // Safari: evitar que el Pencil scrollee o seleccione texto, pero dejar el dedo libre.
  const blockStylus = (e) => {
    if (!enabled) return;
    for (const t of e.changedTouches) {
      if (t.touchType === 'stylus' || fingerDraws) { e.preventDefault(); return; }
    }
  };
  layer.addEventListener('touchstart', blockStylus, { passive: false });
  layer.addEventListener('touchmove', blockStylus, { passive: false });

  return {
    render,
    /** Cajas de las líneas medidas en el último render (índice → caja en px). */
    get boxes() { return boxes; },
    setStrokes(list) { strokes = list.slice(); undoStack = []; redoStack = []; render(); },
    get strokes() { return strokes; },
    setEnabled(on) { enabled = on; layer.classList.toggle('is-active', on); },
    setFingerDraws(on) { fingerDraws = on; layer.classList.toggle('finger-draws', on); },
    setTool(t) { tool = t; layer.dataset.tool = t; },
    setPenColor(c) { penColor = c; },
    setHlColor(c) { hlColor = c; },
    setPenSize(s) { if (PEN_SIZES[s]) penSize = s; },
    setWho(id) { who = id || null; },
    undo() { const op = undoStack.pop(); if (!op) return; apply(op, 'undo'); redoStack.push(op); render(); onChange(strokes); },
    redo() { const op = redoStack.pop(); if (!op) return; apply(op, 'do'); undoStack.push(op); render(); onChange(strokes); },
    clear() { if (strokes.length) commit({ add: [], remove: strokes.slice() }); },
    get canUndo() { return undoStack.length > 0; },
    get canRedo() { return redoStack.length > 0; },
  };
}
