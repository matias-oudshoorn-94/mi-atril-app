// Categorías de los temas ("Cumbia", "Rock", "Lentos"…): un tema puede tener varias.
// Se comparan sin importar mayúsculas ni acentos, y se respeta cómo se escribió la primera vez.
import { h, icon, normalizeSearch } from './ui.js';

export const MAX_CATEGORIES = 12;
export const sameCategory = (a, b) => normalizeSearch(a.trim()) === normalizeSearch(b.trim());

/** Categorías usadas en una lista de temas, sin repetir y en orden alfabético. */
export function categoriesOf(songList) {
  const out = [];
  for (const s of songList) for (const c of s.categories || []) if (!out.some((x) => sameCategory(x, c))) out.push(c);
  return out.sort((a, b) => a.localeCompare(b, 'es', { sensitivity: 'base' }));
}

/** Artistas de una lista de temas, sin repetir y en orden alfabético. */
export function artistsOf(songList) {
  const out = [];
  for (const s of songList) {
    const a = s.artist?.trim();
    if (a && !out.some((x) => sameCategory(x, a))) out.push(a);
  }
  return out.sort((a, b) => a.localeCompare(b, 'es', { sensitivity: 'base' }));
}

/**
 * Campo para elegir las categorías de un tema: chips con ✕, un campo para escribir una
 * nueva (Enter o coma) y las ya usadas en otros temas para tocarlas.
 */
export function categoryField({ value = [], known = [], onChange }) {
  let selected = value.slice();
  const chipsEl = h('div', { class: 'cat-chips' });
  const suggestEl = h('div', { class: 'cat-suggest' });
  const input = h('input', {
    class: 'field-input cat-input', placeholder: selected.length ? 'Agregar otra…' : 'Ej: Cumbia, Rock, Lentos…',
    maxlength: 30, autocomplete: 'off', 'aria-label': 'Agregar categoría',
    onkeydown: (e) => {
      if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); add(input.value); }
      else if (e.key === 'Backspace' && !input.value && selected.length) remove(selected[selected.length - 1]);
    },
    oninput: () => { if (input.value.includes(',')) add(input.value.replace(/,/g, '')); else paint(); },
    onblur: () => { if (input.value.trim()) add(input.value); },
  });

  function add(raw) {
    const name = raw.trim().replace(/\s+/g, ' ').slice(0, 30);
    input.value = '';
    if (!name || selected.length >= MAX_CATEGORIES) return paint();
    if (!selected.some((c) => sameCategory(c, name))) {
      selected.push(known.find((k) => sameCategory(k, name)) || name);
      onChange(selected.slice());
    }
    paint();
  }
  function remove(name) {
    selected = selected.filter((c) => c !== name);
    onChange(selected.slice());
    paint();
  }
  function paint() {
    chipsEl.replaceChildren(...selected.map((c) => h('span', { class: 'cat-chip' }, c,
      h('button', { type: 'button', class: 'cat-chip-x', 'aria-label': `Quitar ${c}`, title: `Quitar ${c}`, onclick: () => remove(c) }, icon('close', 14)))));
    input.placeholder = selected.length ? 'Agregar otra…' : 'Ej: Cumbia, Rock, Lentos…';
    const q = normalizeSearch(input.value.trim());
    const options = known.filter((k) => !selected.some((c) => sameCategory(c, k)) && (!q || normalizeSearch(k).includes(q))).slice(0, 12);
    suggestEl.replaceChildren(...options.map((k) => h('button', {
      type: 'button', class: 'chip chip-sm', onpointerdown: (e) => e.preventDefault(), onclick: () => add(k),
    }, '+ ', k)));
  }
  paint();
  return h('div', { class: 'field cat-field' },
    h('span', { class: 'field-label' }, 'Categorías'),
    h('div', { class: 'cat-box' }, chipsEl, input),
    suggestEl);
}
