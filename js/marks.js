// Etiquetas del tema ("Instrumental", "Percu suave", "Platillo"…): se ponen en la
// edición, donde está el cursor, y se arrastran libres a cualquier lugar de la hoja.
// Se guardan relativas a la línea más cercana (columna y altura), así se ven en el
// mismo lugar con cualquier tamaño de letra. Viajan con el tema (las ve toda la banda) y se anclan
// al número y texto de línea, así siguen al texto aunque se edite.
import { h, showDialog } from './ui.js';
import { MARK_DY } from './db.js';

const LINE = 1.28; // alto de línea de la hoja, en em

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
    // Un toque y listo: elige esa etiqueta y cierra el diálogo.
    type: 'button', class: 'chip', onclick: (e) => { input.value = l; e.target.closest('dialog')?.querySelector('.btn-red')?.click(); },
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
 * Dónde queda una etiqueta cuyo borde superior izquierdo está en (left, top) de la
 * pantalla: la línea más cercana (en la misma columna de la hoja si hay dos), la
 * columna en caracteres y la altura en altos de línea respecto de esa línea.
 */
function placeAt(body, left, top, height, charWidth) {
  const x = left;
  const y = top + height / 2;
  let best = null;
  for (const ln of body.querySelectorAll('.ln[data-i]')) {
    const r = ln.getBoundingClientRect();
    const dx = x < r.left ? r.left - x : x > r.right ? x - r.right : 0;
    const d = Math.abs(r.top + r.height / 2 - y) + dx * 4;
    if (!best || d < best.d) best = { ln, r, d };
  }
  if (!best) return null;
  const em = parseFloat(getComputedStyle(best.ln).fontSize) || 16;
  return {
    line: Number(best.ln.dataset.i),
    col: Math.max(0, Math.min(500, (left - best.r.left) / charWidth(best.ln))),
    dy: Math.max(-6, Math.min(6, (top - best.r.top) / (em * LINE))),
    lineText: best.ln.textContent,
  };
}

/** Si el dedo está cerca del borde de un contenedor con scroll, lo desplaza (arrastrando). */
function edgeScroll(scroller, clientY) {
  if (!scroller) return;
  // La página entera (document.scrollingElement): el borde es el de la pantalla.
  const r = scroller === document.scrollingElement ? { top: 0, bottom: window.innerHeight } : scroller.getBoundingClientRect();
  const zone = 48;
  if (clientY < r.top + zone) scroller.scrollTop -= 12;
  else if (clientY > r.bottom - zone) scroller.scrollTop += 12;
}

/**
 * Arrastrar etiquetas dentro de una hoja (`.sheet-body`) a cualquier lugar.
 * Al soltar llama a `onDrop(id, { line, col, dy })`: queda donde se soltó.
 */
export function enableMarkDrag(body, { charWidth, onDrop, scroller }) {
  let suppressClick = false;
  body.addEventListener('click', (e) => {
    if (suppressClick && e.target.closest('.mark')) { e.preventDefault(); e.stopPropagation(); }
  }, true);
  body.addEventListener('pointerdown', (e) => {
    const pill = e.target.closest('button.mark');
    if (!pill || e.button > 0) return;
    const start = { x: e.clientX, y: e.clientY };
    const r0 = pill.getBoundingClientRect();
    const scroll0 = scroller?.scrollTop ?? 0;
    let dragging = false;
    pill.setPointerCapture(e.pointerId);
    let last = start;
    const move = (ev) => {
      last = { x: ev.clientX, y: ev.clientY };
      if (!dragging && Math.hypot(ev.clientX - start.x, ev.clientY - start.y) < 6) return;
      dragging = true;
      pill.classList.add('is-dragging');
      edgeScroll(scroller, ev.clientY);
      const dScroll = (scroller?.scrollTop ?? 0) - scroll0;
      pill.style.transform = `translate(${ev.clientX - start.x}px, ${ev.clientY - start.y + dScroll}px)`;
    };
    const end = (ev) => {
      pill.removeEventListener('pointermove', move);
      pill.removeEventListener('pointerup', end);
      pill.removeEventListener('pointercancel', end);
      if (!dragging) return;
      suppressClick = true;
      setTimeout(() => { suppressClick = false; }, 300);
      pill.classList.remove('is-dragging');
      pill.style.transform = '';
      if (ev.type === 'pointercancel') return;
      const spot = placeAt(body, r0.left + (last.x - start.x), r0.top + (last.y - start.y), r0.height, charWidth);
      if (spot) onDrop(pill.dataset.markId, spot);
    };
    pill.addEventListener('pointermove', move);
    pill.addEventListener('pointerup', end);
    pill.addEventListener('pointercancel', end);
  });
}

/**
 * Una etiqueta "de muestra" para arrastrar a la hoja y soltarla donde va (sirve con
 * el dedo, el Pencil o el mouse). Al soltarla sobre la hoja llama a `onDrop({ line, col, dy })`.
 * Tocarla sin arrastrar llama a `onTap()`.
 */
export function markSource({ body, scroller, charWidth, onDrop, onTap, className = '' }) {
  const source = h('button', {
    type: 'button', class: `mark-source ${className}`, title: 'Arrastrala a la hoja y soltala donde va',
  }, h('span', { class: 'mark mark-source-pill' }, '+ Etiqueta'), h('span', { class: 'mark-source-hint' }, 'arrastrala a la hoja'));
  source.addEventListener('pointerdown', (e) => {
    if (e.button > 0) return;
    e.preventDefault();
    const start = { x: e.clientX, y: e.clientY };
    source.setPointerCapture(e.pointerId);
    let ghost = null;
    let last = start;
    // La etiqueta flota arriba y a la derecha del dedo, para que se vea dónde cae.
    const OFFSET = { x: 8, y: -36 };
    // Cuenta como "sobre la hoja" el papel (no toda la página, si la que se desplaza es la página).
    const over = (x, y) => { const r = (body.closest('.sheet') || body).getBoundingClientRect(); return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom; };
    const move = (ev) => {
      last = { x: ev.clientX, y: ev.clientY };
      if (!ghost && Math.hypot(ev.clientX - start.x, ev.clientY - start.y) < 6) return;
      if (!ghost) {
        ghost = h('div', { class: 'mark-ghost sheet theme-paper' }, h('span', { class: 'mark' }, 'Etiqueta'));
        ghost.style.fontSize = getComputedStyle(body).fontSize;
        document.body.append(ghost);
        source.classList.add('is-dragging');
      }
      ghost.style.transform = `translate(${ev.clientX + OFFSET.x}px, ${ev.clientY + OFFSET.y}px)`;
      ghost.classList.toggle('is-over', over(ev.clientX, ev.clientY));
      if (over(ev.clientX, ev.clientY)) edgeScroll(scroller, ev.clientY);
    };
    const end = (ev) => {
      source.removeEventListener('pointermove', move);
      source.removeEventListener('pointerup', end);
      source.removeEventListener('pointercancel', end);
      source.classList.remove('is-dragging');
      if (!ghost) { if (ev.type !== 'pointercancel') onTap?.(); return; }
      const g = ghost.firstChild.getBoundingClientRect();
      ghost.remove();
      if (ev.type === 'pointercancel' || !over(last.x, last.y)) return;
      const spot = placeAt(body, g.left, g.top, g.height, charWidth);
      if (spot) onDrop(spot);
    };
    source.addEventListener('pointermove', move);
    source.addEventListener('pointerup', end);
    source.addEventListener('pointercancel', end);
  });
  return source;
}

/** Una etiqueta, ubicada libre respecto de su línea (columna en caracteres, altura en líneas). */
export function markNode(m, onMarkClick) {
  const pill = onMarkClick
    ? h('button', { type: 'button', class: 'mark', title: 'Tocá para editarla, arrastrala para moverla', dataset: { markId: m.id }, onclick: (e) => { e.stopPropagation(); onMarkClick(m); } }, m.label)
    : h('span', { class: 'mark' }, m.label);
  const at = h('span', { class: 'mark-at' }, pill);
  at.style.left = `${m.col}ch`;
  at.style.top = `${(m.dy ?? MARK_DY) * LINE}em`;
  return at;
}
