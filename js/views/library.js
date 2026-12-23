import { h, icon, normalizeSearch, toast } from '../ui.js';
import { songs } from '../db.js';
import { confirmTrash } from './trash.js';
import { chordsUsed } from '../chords.js';
import { homeHeader } from './home.js';
import { currentSpace, bandName } from '../space.js';
import { categoriesOf, artistsOf, sameCategory } from '../categories.js';

export const byTitle = (a, b) => a.title.localeCompare(b.title, 'es', { sensitivity: 'base' });

export default async function library(root) {
  const space = currentSpace();
  const load = async () => (await songs.inSpace(space)).sort(byTitle);
  await songs.purgeTrash(); // lo que lleva más de 30 días en la papelera
  let all = await load();
  let trashCount = (await songs.trashed(space)).length;
  const trashLink = h('a', { class: 'btn btn-ghost btn-sm trash-link', href: '#/papelera' }, icon('trash', 16), h('span', {}, 'Papelera'));
  let query = '';
  // Filtros (por espacio): se recuerdan al volver de un tema.
  const FILTER_KEY = `mi-atril:lib-filter:${space || 'personal'}`;
  let filter = { category: null, artist: null };
  try { filter = { ...filter, ...JSON.parse(sessionStorage.getItem(FILTER_KEY) || '{}') }; } catch { /* filtro vacío */ }
  const saveFilter = () => sessionStorage.setItem(FILTER_KEY, JSON.stringify(filter));
  const filtersEl = h('div', { class: 'lib-filters' });

  const list = h('div', { class: 'song-grid' });
  const count = h('span', { class: 'count' });

  async function trash(song) {
    if (!(await confirmTrash(song))) return;
    await songs.trash(song.id);
    toast(`“${song.title}” está en la papelera.`);
    all = await load();
    trashCount = (await songs.trashed(space)).length;
    renderList();
  }

  function card(song) {
    const chords = chordsUsed(song.content, 5);
    return h('div', { class: 'song-card-wrap' }, songCard(song, chords),
      h('button', {
        type: 'button', class: 'song-card-del', 'aria-label': `Mandar “${song.title}” a la papelera`, title: 'Mandar a la papelera',
        onclick: () => trash(song),
      }, icon('trash', 17)));
  }
  function songCard(song, chords) {
    return h('a', { class: 'song-card', href: `#/tema/${song.id}` },
      h('div', { class: 'song-card-band' }, chords.length ? chords.join(' | ') : '♪'),
      h('div', { class: 'song-card-body' },
        h('h3', { class: 'song-card-title' }, song.title),
        h('p', { class: 'song-card-artist' }, song.artist || 'Artista desconocido'),
        song.categories?.length > 0 && h('p', { class: 'song-card-cats' }, song.categories.map((c) => h('span', { class: 'song-card-cat' }, c)))),
      song.key && h('span', { class: 'key-badge', title: 'Tono' }, song.key));
  }

  function emptyState(noSongs) {
    if (!noSongs) {
      const filtered = filter.category || filter.artist;
      return h('div', { class: 'empty-search' },
        h('p', {}, query.trim() ? `No encontramos temas para “${query}”${filtered ? ' con esos filtros' : ''}.` : 'No hay temas con esos filtros.'),
        filtered && h('button', { type: 'button', class: 'btn btn-ghost btn-sm', onclick: () => { filter = { category: null, artist: null }; saveFilter(); renderList(); } }, 'Quitar filtros'));
    }
    return h('div', { class: 'empty' },
      h('div', { class: 'empty-icon' }, icon('note', 48)),
      h('h2', {}, space ? `${bandName(space)} todavía no tiene temas` : 'Tu atril está vacío'),
      h('p', {}, space
        ? 'Agregá un tema nuevo o pasá uno de tus temas personales a la banda desde su edición. Todos los músicos lo van a ver.'
        : 'Buscá la letra con acordes de un tema en internet, copiala y pegala acá. Mi Atril reconoce los acordes solo.'),
      h('a', { class: 'btn btn-red btn-lg', href: '#/tema/nuevo' }, icon('plus'), 'Agregar mi primer tema'));
  }

  function renderFilters() {
    const cats = categoriesOf(all);
    const artists = artistsOf(all);
    // Si el filtro guardado ya no existe (se borró la categoría o el artista), se limpia.
    if (filter.category && !cats.some((c) => sameCategory(c, filter.category))) filter.category = null;
    if (filter.artist && !artists.some((a) => sameCategory(a, filter.artist))) filter.artist = null;
    if (!cats.length && artists.length < 2) { filtersEl.replaceChildren(); filtersEl.hidden = true; return; }
    filtersEl.hidden = false;
    const pick = (category) => () => { filter.category = filter.category && category && sameCategory(filter.category, category) ? null : category; saveFilter(); renderList(); };
    const chip = (label, category) => h('button', {
      type: 'button', class: 'chip lib-chip', 'aria-pressed': String(category ? !!filter.category && sameCategory(filter.category, category) : !filter.category),
      onclick: pick(category),
    }, label);
    const artistSelect = artists.length > 1 && h('select', {
      class: 'lib-artist', 'aria-label': 'Filtrar por artista',
      onchange: (e) => { filter.artist = e.target.value || null; saveFilter(); renderList(); },
    }, h('option', { value: '' }, 'Todos los artistas'),
    artists.map((a) => h('option', { value: a, selected: !!filter.artist && sameCategory(filter.artist, a) }, a)));
    // replaceChildren escribiría "false" como texto: se filtran los que no van.
    filtersEl.replaceChildren(...[
      cats.length > 0 && h('div', { class: 'chip-row lib-cats', role: 'group', 'aria-label': 'Filtrar por categoría' },
        chip('Todas', null), cats.map((c) => chip(c, c))),
      artistSelect,
    ].filter(Boolean));
  }

  function renderList() {
    renderFilters();
    const q = normalizeSearch(query.trim());
    const items = all.filter((s) =>
      (!q || normalizeSearch(`${s.title} ${s.artist} ${(s.categories || []).join(' ')}`).includes(q))
      && (!filter.category || (s.categories || []).some((c) => sameCategory(c, filter.category)))
      && (!filter.artist || sameCategory(s.artist || '', filter.artist)));
    list.replaceChildren(...(items.length ? items.map(card) : [emptyState(all.length === 0)]));
    const shown = items.length !== all.length ? `${items.length} de ` : '';
    count.textContent = all.length ? `${shown}${all.length} tema${all.length === 1 ? '' : 's'}` : '';
    trashLink.hidden = !trashCount;
    trashLink.lastChild.textContent = `Papelera (${trashCount})`;
  }

  root.append(
    homeHeader({
      active: 'songs',
      subtitle: count,
      action: h('a', { class: 'btn btn-red', href: '#/tema/nuevo' }, icon('plus'), h('span', { class: 'hide-sm' }, 'Nuevo tema')),
      onImported: async () => { all = await load(); trashCount = (await songs.trashed(space)).length; renderList(); },
      onSpaceChange: rerender,
    }),
    h('div', { class: 'container' },
      h('label', { class: 'search' },
        icon('search'),
        h('input', {
          type: 'search', class: 'search-input', placeholder: 'Buscar por tema, artista o categoría…',
          autocomplete: 'off', 'aria-label': 'Buscar temas',
          oninput: (e) => { query = e.target.value; renderList(); },
        })),
      filtersEl,
      list,
      h('div', { class: 'lib-foot' }, trashLink)),
  );
  renderList();
  return { refreshOnRemote: true };
}

const rerender = () => window.dispatchEvent(new CustomEvent('mi-atril:rerender'));
