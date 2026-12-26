// Partes asignadas (en la edición del tema o dentro de un proyecto): "Coro: Ana y Juan", "Solo: Juan"…
// Quien canta lleva un corchete de su color al margen (con el nombre en vertical) y
// los coros van subrayados con el color de cada músico. Igual que la tinta, se anclan
// al número y texto de línea, así siguen al texto aunque cambie el diseño.
import { h, showDialog, avatar } from './ui.js';
import { classifyLine } from './chords.js';

export const PART_LABELS = ['Voz', 'Coro', 'Dúo', 'Solo', 'Instrumental', 'Rap', 'Todos'];

/** Índice actual de una línea guardada como (índice, texto): re-ancla si el tema cambió. */
export function resolveLine(i, text, lines) {
  if (lines[i] === text) return i;
  let best = -1;
  lines.forEach((l, idx) => { if (l === text && (best < 0 || Math.abs(idx - i) < Math.abs(best - i))) best = idx; });
  return best >= 0 ? best : Math.min(i, lines.length - 1);
}

// ── Partes de algunas palabras ──
// Una parte puede empezar y terminar a mitad de línea: `fromCol` (dónde empieza en la
// línea `from`) y `toCol` (dónde termina, sin incluir, en la línea `to`). Sin columnas
// abarca las líneas completas. Siempre se ajusta a palabras enteras.

const isSpace = (c) => /\s/.test(c);
const isLyric = (l) => classifyLine(l ?? '') === 'lyric';

/**
 * Ajusta columnas a palabras enteras. Devuelve { fromCol, toCol }; cada una queda en null
 * si llega hasta el borde de la línea (o la línea no es de letra).
 */
export function snapWords(lines, from, fromCol, to, toCol) {
  const a = lines[from] ?? '';
  const b = lines[to] ?? '';
  let fc = fromCol != null && isLyric(a) ? Math.min(Math.max(0, Math.round(fromCol)), a.length) : null;
  let tc = toCol != null && isLyric(b) ? Math.min(Math.max(0, Math.round(toCol)), b.length) : null;
  if (fc != null) {
    while (fc > 0 && !isSpace(a[fc - 1])) fc--;          // al principio de la palabra
    while (fc < a.length && isSpace(a[fc])) fc++;         // sin espacios adelante
    if (fc <= a.search(/\S|$/)) fc = null;               // desde el principio: línea completa
  }
  if (tc != null) {
    while (tc > 0 && tc < b.length && !isSpace(b[tc]) && !isSpace(b[tc - 1])) tc++; // hasta el final de la palabra
    while (tc > 0 && isSpace(b[tc - 1])) tc--;            // sin espacios atrás
    if (tc >= b.trimEnd().length) tc = null;              // hasta el final: línea completa
  }
  // Una sola línea sin ninguna palabra adentro: mejor la línea completa.
  if (from === to && fc != null && tc != null && tc <= fc) { fc = null; tc = null; }
  return { fromCol: fc, toCol: tc };
}

/** Columnas de una parte, solo si su línea no cambió (si el tema se editó, vuelve a líneas completas). */
export function partCols(part, lines, from, to) {
  return {
    fromCol: Number.isInteger(part.fromCol) && lines[from] === part.fromText ? part.fromCol : null,
    toCol: Number.isInteger(part.toCol) && lines[to] === part.toText ? part.toCol : null,
  };
}

/** Texto de la parte para mostrarla ("hoy te vi / bajo la luna …"). */
export function partSnippet(lines, from, to, fromCol = null, toCol = null) {
  const out = [];
  for (let i = from; i <= to; i++) {
    const l = lines[i] ?? '';
    if (!isLyric(l)) continue;
    const piece = l.slice(i === from && fromCol != null ? fromCol : 0, i === to && toCol != null ? toCol : l.length).trim();
    if (piece) out.push(piece);
  }
  if (!out.length) return null;
  return out.length > 2 ? `${out[0]} / ${out[1]} …` : out.join(' / ');
}

/** Texto de una línea dibujada (sin las etiquetas que flotan adentro). */
function textNodesOf(el) {
  const nodes = [];
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, {
    acceptNode: (n) => (n.parentElement?.closest('.mark-at') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
  });
  while (walker.nextNode()) nodes.push(walker.currentNode);
  return nodes;
}

/** Rango del DOM entre dos posiciones de caracteres de una línea dibujada. */
function textRange(el, start, end) {
  const nodes = textNodesOf(el);
  const range = document.createRange();
  let acc = 0;
  let started = false;
  for (const n of nodes) {
    const len = n.length;
    if (!started && start <= acc + len) { range.setStart(n, Math.max(0, start - acc)); started = true; }
    if (started && end <= acc + len) { range.setEnd(n, Math.max(0, end - acc)); return range; }
    acc += len;
  }
  if (!started) return null;
  const last = nodes[nodes.length - 1];
  range.setEnd(last, last.length);
  return range;
}

/** Posición en caracteres de un punto del DOM dentro de una línea dibujada. */
function textOffset(el, node, offset) {
  const r = document.createRange();
  r.setStart(el, 0);
  r.setEnd(node, offset);
  const frag = r.cloneContents();
  frag.querySelectorAll('.mark-at').forEach((m) => m.remove());
  return frag.textContent.length;
}

/**
 * Lo que está seleccionado (con el dedo o el mouse) en la hoja `body`, como
 * { from, fromCol, to, toCol }, o null si no hay nada seleccionado ahí.
 */
export function rangeFromSelection(body) {
  const sel = window.getSelection?.();
  if (!sel || !sel.rangeCount || sel.isCollapsed) return null;
  const r = sel.getRangeAt(0);
  if (!body.contains(r.commonAncestorContainer)) return null;
  const lineOf = (node) => (node.nodeType === 3 ? node.parentElement : node)?.closest('.ln[data-i]');
  let startLn = lineOf(r.startContainer);
  let endLn = lineOf(r.endContainer);
  const all = [...body.querySelectorAll('.ln[data-i]')].filter((ln) => r.intersectsNode(ln));
  if (!all.length) return null;
  const fromCol = startLn && startLn === all[0] ? textOffset(startLn, r.startContainer, r.startOffset) : null;
  let toCol = endLn && endLn === all[all.length - 1] ? textOffset(endLn, r.endContainer, r.endOffset) : null;
  startLn = all[0];
  endLn = all[all.length - 1];
  // Seleccionar hasta el principio de la línea siguiente no la incluye.
  if (all.length > 1 && toCol === 0) { endLn = all[all.length - 2]; toCol = null; }
  return { from: Number(startLn.dataset.i), fromCol, to: Number(endLn.dataset.i), toCol };
}

/**
 * Recuerda lo último seleccionado en `body`. En el iPad, tocar un botón borra la
 * selección antes de que el botón la lea: si se perdió recién (al tocar), vale la anterior.
 * Devuelve { get, stop }.
 */
export function trackSelection(body, { grace = 1500 } = {}) {
  let last = null; // { range, lostAt }
  const onChange = () => {
    const range = rangeFromSelection(body);
    if (range) last = { range, lostAt: 0 };
    else if (last && !last.lostAt) last.lostAt = Date.now();
  };
  document.addEventListener('selectionchange', onChange);
  return {
    get() {
      const now = rangeFromSelection(body);
      if (now) return now;
      return last && (!last.lostAt || Date.now() - last.lostAt < grace) ? last.range : null;
    },
    clear() { last = null; },
    stop() { document.removeEventListener('selectionchange', onChange); },
  };
}

/**
 * Otras apariciones idénticas de las líneas [from, to] (el coro que se repite):
 * devuelve dónde empieza cada una. Solo si hay letra adentro.
 */
export function repeatsOf(lines, from, to) {
  const block = lines.slice(from, to + 1);
  if (!block.some((l) => isLyric(l) && l.trim())) return [];
  const n = block.length;
  const out = [];
  for (let i = 0; i + n <= lines.length; i++) {
    if (i + n - 1 >= from && i <= to) continue; // se pisa con la original
    if (out.length && i <= out[out.length - 1] + n - 1) continue; // se pisa con otra repetición
    if (block.every((l, k) => lines[i + k] === l)) out.push(i);
  }
  return out;
}

/** Extiende un rango para incluir pares completos (acordes + letra) usando el DOM renderizado. */
export function expandRange(body, from, to) {
  const first = body.querySelector(`.ln[data-i="${from}"]`)?.closest('.pair')?.firstElementChild;
  const last = body.querySelector(`.ln[data-i="${to}"]`)?.closest('.pair')?.lastElementChild;
  return { from: first ? Number(first.dataset.i) : from, to: last ? Number(last.dataset.i) : to };
}

/** Rango de la estrofa que contiene una línea. */
export function stanzaRange(body, i) {
  const stanza = body.querySelector(`.ln[data-i="${i}"]`)?.closest('.stanza');
  const lns = stanza ? stanza.querySelectorAll('.ln[data-i]') : [];
  return lns.length ? { from: Number(lns[0].dataset.i), to: Number(lns[lns.length - 1].dataset.i) } : { from: i, to: i };
}

/** Los coros se subrayan; el resto (voz, solo, dúo…) lleva un corchete al margen. */
export const isChorus = (label) => /coro/i.test(label || '');

const firstName = (m) => m.name.trim().split(/\s+/)[0];

/** "CORO · Ana, Lucía" con cada nombre en el color de su músico. */
function partText(part, people) {
  const names = [];
  people.forEach((m, k) => {
    const span = h('span', { class: 'part-name' }, firstName(m));
    span.style.color = m.color;
    names.push(k ? ', ' : ' · ', span);
  });
  return [h('span', { class: 'part-kind' }, part.label), ...names];
}

const place = (el, x, y, w, ht) => {
  Object.assign(el.style, { left: `${x}px`, top: `${y}px` });
  if (w != null) el.style.width = `${w}px`;
  if (ht != null) el.style.height = `${ht}px`;
  return el;
};

/**
 * Dibuja las partes en `layerEl` (posicionado sobre la superficie de la hoja).
 * - Quien canta: corchete "[" del color del músico que abarca las líneas, con el nombre al costado.
 * - Coros: subrayado de la letra del color de cada músico, con el nombre al final de la primera línea.
 * @param boxes  Map índice → caja de línea (relativa a la superficie)
 * @param underlineTags  si los subrayados llevan el cartel con quién canta (en el atril, no)
 */
export function renderParts(layerEl, parts, { boxes, lines, musicianById, filter, em, underlineTags = true }) {
  const root = layerEl.parentElement;
  const base = layerEl.getBoundingClientRect();
  const nodes = [];
  const slots = new Map(); // línea → subrayados que ya tiene (los siguientes van más abajo)
  for (const part of parts) {
    const from = resolveLine(part.from, part.fromText, lines);
    const to = Math.max(from, resolveLine(part.to, part.toText, lines));
    const people = part.who.map((id) => musicianById.get(id)).filter(Boolean);
    const colors = people.length ? people.map((m) => m.color) : ['var(--section)'];
    const { fromCol, toCol } = partCols(part, lines, from, to);
    const words = fromCol != null || toCol != null;
    const mine = filter === 'all' || part.who.includes(filter) || !!part.alsoMatches?.includes(filter);
    const state = filter === 'all' ? '' : mine ? ' is-mine' : ' is-other';
    const title = `${part.label}${people.length ? `: ${people.map(firstName).join(', ')}` : ''}`;

    // Los coros, y cualquier parte de algunas palabras, van subrayados.
    if (isChorus(part.label) || words) {
      let tagged = false;
      for (let i = from; i <= to; i++) {
        const el = root?.querySelector(`.ln-lyric[data-i="${i}"]`);
        if (!el) continue;
        // Solo el texto de la línea, sin las etiquetas que flotan adentro.
        const text = textNodesOf(el).map((n) => n.data).join('');
        const start = Math.max(i === from && fromCol != null ? fromCol : 0, text.search(/\S|$/));
        const end = Math.min(i === to && toCol != null ? toCol : text.length, text.trimEnd().length);
        if (end <= start) continue;
        const range = textRange(el, start, end);
        if (!range) continue;
        const rects = [...range.getClientRects()].filter((r) => r.width > 0);
        const slot = slots.get(i) || 0;
        if (rects.length) slots.set(i, slot + colors.length);
        for (const r of rects) {
          colors.forEach((c, k) => {
            const u = place(h('div', { class: `part-underline${state}` }),
              r.left - base.left, r.bottom - base.top + (slot + k) * em * 0.2, r.width, null);
            u.style.background = c;
            nodes.push(u);
          });
        }
        if (underlineTags && !tagged && rects.length) {
          // El cartel va al final de la línea, así no tapa el resto de la letra.
          const lineEnd = textRange(el, 0, text.trimEnd().length)?.getClientRects();
          const r = lineEnd?.length ? lineEnd[lineEnd.length - 1] : rects[rects.length - 1];
          const tag = place(h('div', { class: `part-tag${state}`, title }, partText(part, people)),
            r.right - base.left + em * 0.6, r.top - base.top + (r.height - Math.max(11, em * 0.6) * 1.8) / 2, null, null);
          tag.style.borderColor = colors[0];
          tag.style.fontSize = `${Math.max(11, em * 0.6)}px`;
          nodes.push(tag);
          tagged = true;
        }
      }
      continue;
    }

    // Agrupar las líneas del rango por columna (misma x).
    const columns = new Map();
    for (const b of boxes.values()) {
      if (b.i < from || b.i > to) continue;
      const key = Math.round(b.x);
      const col = columns.get(key) || { x: b.x, top: Infinity, bottom: -Infinity };
      col.top = Math.min(col.top, b.y);
      col.bottom = Math.max(col.bottom, b.y + b.h);
      columns.set(key, col);
    }
    for (const col of columns.values()) {
      colors.forEach((c, k) => {
        const pad = k * 4;
        const br = place(h('div', { class: `part-bracket${state}`, title }),
          col.x - em * 0.55 - pad, col.top - pad, em * 0.45 + pad, col.bottom - col.top + pad * 2);
        br.style.borderColor = c;
        nodes.push(br);
      });
      const lbl = place(h('div', { class: `part-label${state}`, title }, h('span', { class: 'part-label-in' }, partText(part, people))),
        col.x - em * 1.8 - (colors.length - 1) * 4, col.top, em, col.bottom - col.top);
      lbl.style.fontSize = `${Math.max(11, em * 0.6)}px`;
      nodes.push(lbl);
    }
  }
  layerEl.replaceChildren(...nodes);
  // Varias partes en la misma línea: sus carteles van uno al lado del otro, sin pisarse.
  const placed = [];
  for (const tag of layerEl.querySelectorAll('.part-tag')) {
    const top = tag.offsetTop;
    let left = tag.offsetLeft;
    for (const p of placed) {
      if (Math.abs(p.top - top) < tag.offsetHeight && left < p.right + 4 && left + tag.offsetWidth > p.left) left = p.right + 6;
    }
    tag.style.left = `${left}px`;
    placed.push({ top, left, right: left + tag.offsetWidth });
  }
}

/** Diálogo para crear/editar una parte. Devuelve { label, who } | 'delete' | null. */
export async function partDialog({ musicians, part, preview, initialWho = [] }) {
  const selected = new Set(part?.who ?? initialWho);
  const label = h('input', { class: 'field-input', value: part?.label ?? 'Coro', maxlength: 40, autocomplete: 'off', 'aria-label': 'Qué parte es' });
  const presets = h('div', { class: 'chip-row' }, PART_LABELS.map((l) => h('button', {
    type: 'button', class: 'chip', onclick: () => { label.value = l; },
  }, l)));
  const people = h('div', { class: 'pick-list pick-people' }, musicians.map((m) => h('label', { class: 'pick-item' },
    h('input', {
      type: 'checkbox', checked: selected.has(m.id),
      onchange: (e) => (e.target.checked ? selected.add(m.id) : selected.delete(m.id)),
    }),
    avatar(m, 'sm'),
    h('span', { class: 'pick-text' }, h('strong', {}, m.name), m.role && h('span', { class: 'muted' }, ` · ${m.role}`)))));
  const error = h('p', { class: 'field-error', hidden: true }, 'Elegí al menos un músico.');

  const result = await showDialog({
    title: part ? 'Editar parte' : 'Asignar parte',
    body: [
      preview && h('blockquote', { class: 'part-preview' }, preview),
      h('div', { class: 'field' }, h('span', { class: 'field-label' }, 'Qué parte es'), label, presets),
      h('div', { class: 'field' }, h('span', { class: 'field-label' }, 'A quién le toca'), people, error),
    ],
    actions: [
      part && { label: 'Quitar parte', value: 'delete', class: 'btn-ghost btn-danger-text', align: 'start' },
      { label: 'Cancelar', value: null },
      {
        label: part ? 'Guardar' : 'Asignar', value: 'ok', class: 'btn-red', primary: true,
        validate: () => { error.hidden = selected.size > 0; return selected.size > 0; },
      },
    ].filter(Boolean),
  });
  if (result === 'delete') return 'delete';
  if (result !== 'ok') return null;
  // Mantener el orden de los músicos del proyecto.
  return { label: label.value.trim() || 'Parte', who: musicians.filter((m) => selected.has(m.id)).map((m) => m.id) };
}
