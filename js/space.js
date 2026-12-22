// Espacio de trabajo actual: "Personal" (solo en este dispositivo) o una banda.
import { h, icon, showDialog } from './ui.js';
import { cachedBands, isLoggedIn } from './api.js';

const KEY = 'mi-atril:space';

/** bandId del espacio actual, o null para Personal. */
export function currentSpace() {
  const id = localStorage.getItem(KEY);
  if (!id || !isLoggedIn()) return null;
  return cachedBands().some((b) => b.id === id) ? id : null;
}

export function setSpace(bandId) {
  if (bandId) localStorage.setItem(KEY, bandId);
  else localStorage.removeItem(KEY);
  window.dispatchEvent(new CustomEvent('mi-atril:space'));
}

export const bandName = (bandId) => (bandId ? cachedBands().find((b) => b.id === bandId)?.name ?? 'Banda' : 'Personal');

/** Selector de espacio para la cabecera de inicio. */
export function spaceSwitcher(onChange) {
  const bands = isLoggedIn() ? cachedBands() : [];
  const current = currentSpace();
  if (!bands.length) {
    return h('a', { class: 'space-switch', href: '#/cuenta', title: 'Bandas: compartí temas con tus músicos' },
      icon('users', 18), h('span', {}, 'Personal'));
  }
  const select = h('select', {
    class: 'space-select', 'aria-label': 'Espacio de trabajo',
    onchange: () => { setSpace(select.value || null); onChange?.(); },
  },
  h('option', { value: '' }, 'Personal'),
  bands.map((b) => h('option', { value: b.id }, b.name)));
  select.value = current ?? '';
  return h('label', { class: 'space-switch' }, icon('users', 18), select);
}

/** Pregunta a qué banda pasar algo. Resuelve el bandId o null. */
export async function pickBand(what) {
  const bands = cachedBands();
  if (!bands.length) return null;
  const select = h('select', { class: 'field-input', autofocus: true }, bands.map((b) => h('option', { value: b.id }, b.name)));
  select.value = currentSpace() ?? bands[0].id;
  return showDialog({
    title: 'Pasar a una banda',
    body: [
      h('p', { class: 'dialog-msg' }, `${what} va a quedar en la banda: todos sus músicos lo van a poder ver y editar. Tus marcas personales siguen siendo solo tuyas.`),
      h('label', { class: 'field' }, h('span', { class: 'field-label' }, 'Banda'), select),
    ],
    actions: [
      { label: 'Cancelar', value: null },
      { label: 'Pasar a la banda', class: 'btn-teal', primary: true, get value() { return select.value; } },
    ],
  });
}
