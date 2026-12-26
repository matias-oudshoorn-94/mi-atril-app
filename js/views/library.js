import { h, icon, addIcon, normalizeSearch } from '../ui.js';
import { songs } from '../db.js';
import { isLoggedIn } from '../api.js';
import { trashWithUndo } from './trash.js';
import { formatTime } from '../audio.js';
import { artworkUrl } from '../artwork.js';
import { homeHeader } from './home.js';
import { currentSpace, bandName } from '../space.js';
import { unseenOf } from '../seen.js';
import { categoriesOf, artistsOf, sameCategory } from '../categories.js';

const DISC_COLORS = ['#0f5c55', '#a8261a', '#b8862a', '#35587f', '#6a4a86', '#3d6b3a'];
const hash = (str) => [...String(str)].reduce((n, c) => (n * 31 + c.codePointAt(0)) >>> 0, 7);
const initialOf = (title) => (String(title).trim().match(/[\p{L}\p{N}]/u)?.[0] ?? '♪').toUpperCase();

export const byTitle = (a, b) => a.title.localeCompare(b.title, 'es', { sensitivity: 'base' });

const NUDGE_KEY = 'mi-atril:nudge-account';

function saveNudge() {
  const box = h('aside', { class: 'save-nudge' },
    icon('user', 20),
    h('p', {}, h('strong', {}, 'Tus temas están solo en este dispositivo. '), 'Entrá con tu mail para guardarlos en tu cuenta y no perderlos nunca (también los vas a ver en tus otros dispositivos).'),
    h('a', { class: 'btn btn-teal btn-sm', href: '#/cuenta' }, 'Entrar'),
    h('button', { type: 'button', class: 'icon-btn', 'aria-label': 'Cerrar aviso', onclick: () => { localStorage.setItem(NUDGE_KEY, '1'); box.remove(); } }, icon('close', 18)));
  return box;
}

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
    await trashWithUndo(song);
    all = await load();
    trashCount = (await songs.trashed(space)).length;
    renderList();
  }

  function card(song) {
    return h('div', { class: 'song-card-wrap' }, songCard(song),
      h('div', { class: 'song-card-tools' },
        h('a', {
          class: 'song-card-tool', href: `#/tema/${song.id}/editar`, 'aria-label': `Editar “${song.title}”`, title: 'Editar',
        }, icon('edit', 17)),
        h('button', {
          type: 'button', class: 'song-card-tool', 'aria-label': `Mandar “${song.title}” a la papelera`, title: 'Mandar a la papelera',
          onclick: () => trash(song),
        }, icon('trash', 17))));
  }
  function songCard(song) {
    // Cada tema es un disquito con su inicial; el color sale del título (siempre el mismo).
    const disc = h('div', { class: 'song-card-disc', 'aria-hidden': 'true' }, h('span', {}, initialOf(song.title)));
    disc.style.setProperty('--disc', DISC_COLORS[hash(song.title) % DISC_COLORS.length]);
    // Si iTunes tiene la tapa del tema, va en lugar del disquito.
    artworkUrl(song).then((url) => {
      if (!url) return;
      const img = h('img', { class: 'song-card-art', src: url, alt: '', width: 62, height: 62 });
      img.addEventListener('load', () => disc.replaceWith(img), { once: true });
    });
    const meta = [
      song.key && h('span', { class: 'song-card-tag is-key', title: 'Tono' }, icon('note', 13), song.key),
      song.duration > 0 && h('span', { class: 'song-card-tag', title: 'Duración' }, icon('clock', 13), formatTime(song.duration)),
      ...(song.categories || []).map((c) => h('span', { class: 'song-card-tag is-cat' }, c)),
    ].filter(Boolean);
    // Aviso de la banda: tema nuevo o que cambió desde la última vez que lo abriste.
    const unseen = unseenOf(song.id);
    return h('a', { class: 'song-card', href: `#/tema/${song.id}` },
      unseen && h('span', { class: `song-card-badge is-${unseen}`, title: unseen === 'new' ? 'Lo agregó la banda' : 'Lo cambiaron desde la última vez que lo abriste' }, unseen === 'new' ? 'Nuevo' : 'Cambió'),
      disc,
      h('div', { class: 'song-card-body' },
        h('h3', { class: 'song-card-title' }, song.title),
        h('p', { class: 'song-card-artist' }, song.artist || 'Artista desconocido'),
        meta.length > 0 && h('div', { class: 'song-card-meta' }, meta)));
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
      action: h('a', { class: 'btn btn-red', href: '#/tema/nuevo', title: 'Nuevo tema' }, addIcon('note'), h('span', { class: 'hide-sm' }, 'Nuevo tema')),
      onSpaceChange: rerender,
    }),
    h('div', { class: 'container' },
      // Sin cuenta, los temas viven solo en este dispositivo: se avisa (se puede cerrar).
      !isLoggedIn() && all.length > 0 && !localStorage.getItem(NUDGE_KEY) && saveNudge(),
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
