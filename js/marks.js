// Etiquetas del tema ("Instrumental", "Percu suave", "Platillo"…): se ponen en la
// edición, donde está el cursor, y se ven en el atril justo arriba de esa línea, a
// la altura de esa columna. Viajan con el tema (las ve toda la banda) y se anclan
// al número y texto de línea, así siguen al texto aunque se edite.
import { h, showDialog } from './ui.js';

export const MARK_PRESETS = ['Instrumental', 'Percu 3 tiempos', 'Percu suave', 'Platillo', 'Corte', 'Break', 'Todos', 'Baja', 'Sube', 'Fade out'];
const RECENT_KEY = 'mi-atril:mark-labels';

/** Etiquetas propias usadas hace poco (para tenerlas a mano en el diálogo). */
export function recentLabels() {
  try {
    const list = JSON.parse(localStorage.getItem(RECENT_KEY) || '[]');
    return Array.isArray(list) ? list.filter((l) => typeof l === 'string') : [];
  } catch { return []; }
}
function rememberLabel(label) {
  if (MARK_PRESETS.some((p) => p.toLowerCase() === label.toLowerCase())) return;
  const list = [label, ...recentLabels().filter((l) => l.toLowerCase() !== label.toLowerCase())].slice(0, 12);
  localStorage.setItem(RECENT_KEY, JSON.stringify(list));
}

/** Diálogo para crear/editar una etiqueta. Devuelve el texto | 'delete' | null. */
export async function markDialog({ mark, where } = {}) {
  const input = h('input', { class: 'field-input', value: mark?.label ?? '', maxlength: 40, autocomplete: 'off', placeholder: 'Ej: Percu suave', 'aria-label': 'Texto de la etiqueta' });
  const chips = (labels) => h('div', { class: 'chip-row' }, labels.map((l) => h('button', {
    type: 'button', class: 'chip', onclick: () => { input.value = l; input.focus(); },
  }, l)));
  const recent = recentLabels();
  const error = h('p', { class: 'field-error', hidden: true }, 'Escribí el texto de la etiqueta.');
  const result = await showDialog({
    title: mark ? 'Editar etiqueta' : 'Agregar etiqueta',
    body: [
      where && h('blockquote', { class: 'part-preview' }, where),
      h('div', { class: 'field' }, h('span', { class: 'field-label' }, 'Etiqueta'), input, error),
      h('div', { class: 'field' }, h('span', { class: 'field-label' }, 'Rápidas'), chips(MARK_PRESETS)),
      recent.length > 0 && h('div', { class: 'field' }, h('span', { class: 'field-label' }, 'Usadas hace poco'), chips(recent)),
    ],
    actions: [
      mark && { label: 'Quitar', value: 'delete', class: 'btn-ghost btn-danger-text', align: 'start' },
      { label: 'Cancelar', value: null },
      {
        label: mark ? 'Guardar' : 'Agregar', value: 'ok', class: 'btn-red', primary: true,
        validate: () => { const ok = !!input.value.trim(); error.hidden = ok; return ok; },
      },
    ].filter(Boolean),
  });
  if (result === 'delete') return 'delete';
  if (result !== 'ok') return null;
  const label = input.value.trim().slice(0, 40);
  rememberLabel(label);
  return label;
}

/**
 * Arrastrar etiquetas dentro de una hoja (`.sheet-body`) para moverlas.
 * Al soltar llama a `onDrop(id, línea, columna)`: queda arriba de la línea más cercana,
 * en la columna donde quedó el borde izquierdo de la etiqueta.
 */
export function enableMarkDrag(body, { charWidth, onDrop }) {
  let suppressClick = false;
  body.addEventListener('click', (e) => {
    if (suppressClick && e.target.closest('.mark')) { e.preventDefault(); e.stopPropagation(); }
  }, true);
  body.addEventListener('pointerdown', (e) => {
    const pill = e.target.closest('button.mark');
    if (!pill || e.button > 0) return;
    const start = { x: e.clientX, y: e.clientY };
    const r0 = pill.getBoundingClientRect();
    let dragging = false;
    let target = null;
    pill.setPointerCapture(e.pointerId);
    const nearestLine = (y) => {
      let best = null;
      // Las etiquetas van arriba del par acorde + letra: se apunta a su primera línea.
      for (const pair of body.querySelectorAll('.pair')) {
        const ln = pair.querySelector('.ln[data-i]');
        if (!ln) continue;
        const r = ln.getBoundingClientRect();
        // La etiqueta va arriba de su línea: apuntamos a la línea que queda justo debajo.
        const d = Math.abs(r.top + r.height / 2 - (y + r.height));
        if (!best || d < best.d) best = { ln, r, d };
      }
      return best;
    };
    const move = (ev) => {
      const dx = ev.clientX - start.x;
      const dy = ev.clientY - start.y;
      if (!dragging && Math.hypot(dx, dy) < 6) return;
      dragging = true;
      pill.classList.add('is-dragging');
      pill.style.transform = `translate(${dx}px, ${dy}px)`;
      const next = nearestLine(r0.top + r0.height / 2 + dy);
      if (next?.ln !== target?.ln) {
        target?.ln.classList.remove('mark-drop');
        next?.ln.classList.add('mark-drop');
      }
      target = next;
    };
    const end = (ev) => {
      pill.removeEventListener('pointermove', move);
      pill.removeEventListener('pointerup', end);
      pill.removeEventListener('pointercancel', end);
      target?.ln.classList.remove('mark-drop');
      if (!dragging) return;
      suppressClick = true;
      setTimeout(() => { suppressClick = false; }, 300);
      pill.classList.remove('is-dragging');
      pill.style.transform = '';
      if (ev.type === 'pointercancel' || !target) return;
      const left = r0.left + (ev.clientX - start.x);
      const cw = charWidth(target.ln);
      const col = Math.max(0, Math.min(500, Math.round((left - target.r.left) / cw)));
      onDrop(pill.dataset.markId, Number(target.ln.dataset.i), col);
    };
    pill.addEventListener('pointermove', move);
    pill.addEventListener('pointerup', end);
    pill.addEventListener('pointercancel', end);
  });
}

/** Fila con las etiquetas que van arriba de una línea (posicionadas por columna). */
export function markRow(marks, onMarkClick) {
  return h('div', { class: 'mark-row' }, marks.map((m) => {
    const pill = onMarkClick
      ? h('button', { type: 'button', class: 'mark', title: 'Tocá para editarla, arrastrala para moverla', dataset: { markId: m.id }, onclick: (e) => { e.stopPropagation(); onMarkClick(m); } }, m.label)
      : h('span', { class: 'mark' }, m.label);
    const at = h('span', { class: 'mark-at' }, pill);
    at.style.left = `${m.col}ch`;
    return at;
  }));
}
