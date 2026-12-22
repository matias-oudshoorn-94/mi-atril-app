import { h, icon, iconButton, toast, normalizeSearch } from '../ui.js';
import { songs, exportBackup, importBackup } from '../db.js';
import { chordsUsed } from '../chords.js';

const byTitle = (a, b) => a.title.localeCompare(b.title, 'es', { sensitivity: 'base' });

export default async function library(root) {
  let all = (await songs.all()).sort(byTitle);
  let query = '';

  const list = h('div', { class: 'song-grid' });
  const count = h('span', { class: 'count' });

  const fileInput = h('input', {
    type: 'file', accept: 'application/json,.json', hidden: true,
    onchange: async () => {
      const file = fileInput.files[0];
      fileInput.value = '';
      if (!file) return;
      try {
        const n = await importBackup(JSON.parse(await file.text()));
        all = (await songs.all()).sort(byTitle);
        renderList();
        toast(n ? `Se importaron ${n} tema${n === 1 ? '' : 's'}.` : 'No había temas nuevos para importar.');
      } catch (err) {
        toast(err instanceof SyntaxError ? 'El archivo no es un JSON válido.' : err.message);
      }
    },
  });

  async function downloadBackup() {
    const data = await exportBackup();
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = h('a', { href: url, download: `mi-atril-respaldo-${new Date().toISOString().slice(0, 10)}.json` });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
    toast('Respaldo descargado.');
  }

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
    h('header', { class: 'topbar topbar-home' },
      h('div', { class: 'brand' },
        h('img', { src: 'assets/logo-360.webp', alt: '', class: 'brand-logo', width: 56, height: 56 }),
        h('div', {},
          h('h1', { class: 'brand-name' }, 'Mi Atril'),
          count)),
      h('div', { class: 'topbar-actions' },
        iconButton('upload', 'Importar respaldo', () => fileInput.click()),
        iconButton('download', 'Descargar respaldo', downloadBackup),
        h('a', { class: 'btn btn-red', href: '#/tema/nuevo' }, icon('plus'), h('span', { class: 'hide-sm' }, 'Nuevo tema')))),
    h('div', { class: 'container' },
      h('label', { class: 'search' },
        icon('search'),
        h('input', {
          type: 'search', class: 'search-input', placeholder: 'Buscar por tema o artista…',
          autocomplete: 'off', 'aria-label': 'Buscar temas',
          oninput: (e) => { query = e.target.value; renderList(); },
        })),
      list),
    fileInput,
  );
  renderList();
}
