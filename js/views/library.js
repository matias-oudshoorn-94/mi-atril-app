import { h, icon, normalizeSearch } from '../ui.js';
import { songs } from '../db.js';
import { chordsUsed } from '../chords.js';
import { homeHeader } from './home.js';

export const byTitle = (a, b) => a.title.localeCompare(b.title, 'es', { sensitivity: 'base' });

export default async function library(root) {
  let all = (await songs.all()).sort(byTitle);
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
      h('h2', {}, 'Tu atril está vacío'),
      h('p', {}, 'Buscá la letra con acordes de un tema en internet, copiala y pegala acá. Mi Atril reconoce los acordes solo.'),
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
      onImported: async () => { all = (await songs.all()).sort(byTitle); renderList(); },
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
}
