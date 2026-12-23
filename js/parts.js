// Partes asignadas (en la edición del tema o dentro de un proyecto): "Coro: Ana y Juan", "Solo: Juan"…
// Quien canta lleva un corchete de su color al margen (con el nombre en vertical) y
// los coros van subrayados con el color de cada músico. Igual que la tinta, se anclan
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
 */
export function renderParts(layerEl, parts, { boxes, lines, musicianById, filter, em }) {
  const root = layerEl.parentElement;
  const base = layerEl.getBoundingClientRect();
  const nodes = [];
  for (const part of parts) {
    const from = resolveLine(part.from, part.fromText, lines);
    const to = Math.max(from, resolveLine(part.to, part.toText, lines));
    const people = part.who.map((id) => musicianById.get(id)).filter(Boolean);
    const colors = people.length ? people.map((m) => m.color) : ['var(--section)'];
    const mine = filter === 'all' || part.who.includes(filter) || !!part.alsoMatches?.includes(filter);
    const state = filter === 'all' ? '' : mine ? ' is-mine' : ' is-other';
    const title = `${part.label}${people.length ? `: ${people.map(firstName).join(', ')}` : ''}`;

    if (isChorus(part.label)) {
      let tagged = false;
      for (let i = from; i <= to; i++) {
        const el = root?.querySelector(`.ln-lyric[data-i="${i}"]`);
        // Solo el texto de la línea, sin las etiquetas que flotan adentro.
        if (!el) continue;
        const textNodes = [...el.childNodes].filter((n) => !n.classList?.contains('mark-at'));
        if (!textNodes.some((n) => n.textContent.trim())) continue;
        const range = document.createRange();
        range.setStart(el, 0);
        range.setEnd(el, textNodes.length);
        const rects = [...range.getClientRects()].filter((r) => r.width > 0);
        for (const r of rects) {
          colors.forEach((c, k) => {
            const u = place(h('div', { class: `part-underline${state}` }),
              r.left - base.left, r.bottom - base.top + k * em * 0.2, r.width, null);
            u.style.background = c;
            nodes.push(u);
          });
        }
        if (!tagged && rects.length) {
          const r = rects[rects.length - 1];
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
