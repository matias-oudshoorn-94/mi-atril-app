// Músicos (de un proyecto o de un tema): alta, edición y colores.
import { h, showDialog } from './ui.js';
import { MUSICIAN_COLORS } from './db.js';

const ROLES = ['Voz', 'Coros', 'Guitarra', 'Bajo', 'Batería', 'Teclados', 'Percusión', 'Vientos', 'Violín'];

/** Alta / edición de un músico. Devuelve el músico, 'delete' o null. */
export async function musicianDialog(list, musician) {
  const used = new Set(list.filter((m) => m.id !== musician?.id).map((m) => m.color));
  let color = musician?.color || MUSICIAN_COLORS.find((c) => !used.has(c)) || MUSICIAN_COLORS[0];
  const name = h('input', { class: 'field-input', value: musician?.name || '', placeholder: 'Ej: Juan', maxlength: 60, autocomplete: 'off', autofocus: true });
  const role = h('input', { class: 'field-input', value: musician?.role || '', placeholder: 'Ej: Guitarra y coros', maxlength: 60, autocomplete: 'off', list: 'roles' });
  const swatches = h('div', { class: 'swatches swatches-lg', role: 'radiogroup', 'aria-label': 'Color' });
  const renderSwatches = () => swatches.replaceChildren(...MUSICIAN_COLORS.map((c) => {
    const b = h('button', {
      type: 'button', class: 'swatch', role: 'radio', 'aria-checked': String(c === color), 'aria-label': `Color ${c}`,
      onclick: () => { color = c; renderSwatches(); },
    });
    b.style.backgroundColor = c;
    return b;
  }));
  renderSwatches();

  const result = await showDialog({
    title: musician ? 'Editar músico' : 'Agregar músico',
    body: [
      h('label', { class: 'field' }, h('span', { class: 'field-label' }, 'Nombre'), name),
      h('label', { class: 'field' }, h('span', { class: 'field-label' }, 'Qué toca'), role,
        h('datalist', { id: 'roles' }, ROLES.map((r) => h('option', { value: r })))),
      h('div', { class: 'field' }, h('span', { class: 'field-label' }, 'Color de sus marcas'), swatches),
    ],
    actions: [
      musician && { label: 'Quitar', value: 'delete', class: 'btn-ghost btn-danger-text', align: 'start' },
      { label: 'Cancelar', value: null },
      { label: musician ? 'Guardar' : 'Agregar', value: 'ok', class: 'btn-red', primary: true, validate: () => !!name.value.trim() || (name.focus(), false) },
    ].filter(Boolean),
  });
  if (result === 'delete') return 'delete';
  if (result !== 'ok') return null;
  return { id: musician?.id || crypto.randomUUID(), name: name.value.trim(), role: role.value.trim(), color };
}

/** Primer color que todavía no usa nadie de la lista. */
export const freeColor = (list) => MUSICIAN_COLORS.find((c) => !list.some((m) => m.color === c)) || MUSICIAN_COLORS[list.length % MUSICIAN_COLORS.length];
