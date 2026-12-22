// Partes asignadas (en la edición del tema o dentro de un proyecto): "Coro: Ana y Juan", "Solo: Juan"…
// Se dibujan como una barra de color al margen de las líneas (con la etiqueta
// en vertical) y un tinte suave detrás de la letra. Igual que la tinta, se anclan
// al número y texto de línea, así siguen al texto aunque cambie el diseño.
import { h, showDialog, avatar } from './ui.js';

export const PART_LABELS = ['Voz', 'Coro', 'Dúo', 'Solo', 'Instrumental', 'Rap', 'Todos'];

/** Índice actual de una línea guardada como (índice, texto): re-ancla si el tema cambió. */
export function resolveLine(i, text, lines) {
  if (lines[i] === text) return i;
  let best = -1;
  lines.forEach((l, idx) => { if (l === text && (best < 0 || Math.abs(idx - i) < Math.abs(best - i))) best = idx; });
  return best >= 0 ? best : Math.min(i, lines.length - 1);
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

/** Franjas netas (barra) o degradado suave (tinte) con los colores de los músicos. */
function stripes(colors, smooth = false) {
  if (colors.length <= 1) return colors[0] || 'var(--section)';
  if (smooth) return `linear-gradient(to right, ${colors.join(', ')})`;
  const step = 100 / colors.length;
  return `linear-gradient(to right, ${colors.map((c, k) => `${c} ${k * step}% ${(k + 1) * step}%`).join(', ')})`;
}

/**
 * Dibuja las partes en `layerEl` (posicionado sobre la superficie de la hoja).
 * @param boxes  Map índice → caja de línea (de la capa de tinta)
 */
export function renderParts(layerEl, parts, { boxes, lines, musicianById, filter, em }) {
  const nodes = [];
  for (const part of parts) {
    const from = resolveLine(part.from, part.fromText, lines);
    const to = Math.max(from, resolveLine(part.to, part.toText, lines));
    const people = part.who.map((id) => musicianById.get(id)).filter(Boolean);
    const colors = people.map((m) => m.color);
    const mine = filter === 'all' || part.who.includes(filter) || !!part.alsoMatches?.includes(filter);

    // Agrupar las líneas del rango por columna (misma x).
    const columns = new Map();
    for (const b of boxes.values()) {
      if (b.i < from || b.i > to) continue;
      const key = Math.round(b.x);
      const col = columns.get(key) || { x: b.x, w: b.w, top: Infinity, bottom: -Infinity };
      col.top = Math.min(col.top, b.y);
      col.bottom = Math.max(col.bottom, b.y + b.h);
      columns.set(key, col);
    }
    let firstColumn = true;
    for (const col of [...columns.values()].sort((a, b) => a.x - b.x)) {
      const height = col.bottom - col.top;
      const state = filter === 'all' ? '' : mine ? ' is-mine' : ' is-other';
      const tint = h('div', { class: `part-tint${state}` });
      Object.assign(tint.style, { left: `${col.x - em * 0.3}px`, top: `${col.top}px`, width: `${col.w + em * 0.3}px`, height: `${height}px` });
      tint.style.background = stripes(colors.map((c) => `color-mix(in srgb, ${c} var(--tint), transparent)`), true);

      const names = people.map((m) => m.name.split(/\s+/)[0]).join(', ');
      const bar = h('div', { class: `part-bar${state}`, title: `${part.label}${names ? `: ${names}` : ''}`, dataset: { partId: part.id } },
        firstColumn && h('span', { class: 'part-label' }, part.label, names && h('span', { class: 'part-names' }, ` · ${names}`)));
      Object.assign(bar.style, { left: `${col.x - em * 1.6}px`, top: `${col.top}px`, width: `${em * 1.2}px`, height: `${height}px` });
      bar.style.background = stripes(colors);
      nodes.push(tint, bar);
      firstColumn = false;
    }
  }
  layerEl.replaceChildren(...nodes);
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
