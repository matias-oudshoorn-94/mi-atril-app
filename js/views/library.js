import { h, icon, normalizeSearch } from '../ui.js';
import { songs } from '../db.js';
import { chordsUsed } from '../chords.js';
import { homeHeader } from './home.js';
import { currentSpace, bandName } from '../space.js';

export const byTitle = (a, b) => a.title.localeCompare(b.title, 'es', { sensitivity: 'base' });

export default async function library(root) {
  const space = currentSpace();
  const load = async () => (await songs.inSpace(space)).sort(byTitle);
  let all = await load();
  let query = '';

  const list = h('div', { class: 'song-grid' });
  const count = h('span', { class: 'count' });

  function card(song) {
    const chords = chordsUsed(song.content, 5);
    return h('a', { class: 'song-card', href: `#/tema/${song.id}` },
      h('div', { class: 'song-card-band' }, chords.length ? chords.join(' | ') : '♪'),
      h('div', { class: 'song-card-body' },
        h('h3', { class: 'song-card-title' }, song.title),
        h('p', { class: 'song-card-artist' }, song.artist || 'Artista desconocido')),
      song.key && h('span', { class: 'key-badge', title: 'Tono' }, song.key));
  }

  function emptyState(noSongs) {
    if (!noSongs) return h('p', { class: 'empty-search' }, `No encontramos temas para “${query}”.`);
    return h('div', { class: 'empty' },
      h('div', { class: 'empty-icon' }, icon('note', 48)),
      h('h2', {}, space ? `${bandName(space)} todavía no tiene temas` : 'Tu atril está vacío'),
      h('p', {}, space
        ? 'Agregá un tema nuevo o pasá uno de tus temas personales a la banda desde su edición. Todos los músicos lo van a ver.'
        : 'Buscá la letra con acordes de un tema en internet, copiala y pegala acá. Mi Atril reconoce los acordes solo.'),
      h('a', { class: 'btn btn-red btn-lg', href: '#/tema/nuevo' }, icon('plus'), 'Agregar mi primer tema'));
  }

  function renderList() {
    const q = normalizeSearch(query.trim());
    const items = q ? all.filter((s) => normalizeSearch(`${s.title} ${s.artist}`).includes(q)) : all;
    list.replaceChildren(...(items.length ? items.map(card) : [emptyState(all.length === 0)]));
    count.textContent = all.length ? `${all.length} tema${all.length === 1 ? '' : 's'}` : '';
  }

  root.append(
    homeHeader({
      active: 'songs',
      subtitle: count,
      action: h('a', { class: 'btn btn-red', href: '#/tema/nuevo' }, icon('plus'), h('span', { class: 'hide-sm' }, 'Nuevo tema')),
      onImported: async () => { all = await load(); renderList(); },
      onSpaceChange: rerender,
    }),
    h('div', { class: 'container' },
      h('label', { class: 'search' },
        icon('search'),
        h('input', {
          type: 'search', class: 'search-input', placeholder: 'Buscar por tema o artista…',
          autocomplete: 'off', 'aria-label': 'Buscar temas',
          oninput: (e) => { query = e.target.value; renderList(); },
        })),
      list),
  );
  renderList();
  return { refreshOnRemote: true };
}

const rerender = () => window.dispatchEvent(new CustomEvent('mi-atril:rerender'));
