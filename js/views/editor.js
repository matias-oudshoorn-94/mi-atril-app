import { h, icon, iconButton, toast, confirmDialog, debounce } from '../ui.js';
import { songs, annotations } from '../db.js';
import { normalizeText } from '../chords.js';
import { renderSheet } from '../sheet.js';

const PLACEHOLDER = `Pegá acá la letra con acordes, por ejemplo:

E              F#m
ayer tuve un asco de día
G#m                 A
entonces te he buscado entre sueños`;

export default async function editor(root, { id } = {}) {
  const existing = id ? await songs.get(id) : null;
  if (id && !existing) { toast('Ese tema no existe.'); location.replace('#/'); return; }

  const song = existing ? structuredClone(existing) : { id: crypto.randomUUID(), title: '', artist: '', key: '', content: '' };
  let dirty = false;
  const markDirty = () => { dirty = true; };

  const field = (label, input) => h('label', { class: 'field' }, h('span', { class: 'field-label' }, label), input);
  const title = h('input', { class: 'field-input', value: song.title, placeholder: 'Ej: Lomas de Santa María', maxlength: 120, autocomplete: 'off', oninput: markDirty });
  const artist = h('input', { class: 'field-input', value: song.artist, placeholder: 'Ej: Las Pastillas del Abuelo', maxlength: 120, autocomplete: 'off', oninput: markDirty });
  const key = h('input', { class: 'field-input', value: song.key, placeholder: 'Ej: E', maxlength: 12, autocomplete: 'off', autocapitalize: 'off', oninput: markDirty });

  const preview = h('div', { class: 'sheet-body' });
  const updatePreview = () => preview.replaceChildren(...renderSheet(text.value));
  const debouncedPreview = debounce(updatePreview, 150);

  const text = h('textarea', {
    class: 'lyrics-input', placeholder: PLACEHOLDER, spellcheck: 'false', autocapitalize: 'off',
    autocorrect: 'off', autocomplete: 'off', wrap: 'off', 'aria-label': 'Letra y acordes',
    oninput: () => { markDirty(); debouncedPreview(); },
  });
  text.value = song.content;

  async function pasteFromClipboard() {
    try {
      const clip = await navigator.clipboard.readText();
      if (!clip) return toast('El portapapeles está vacío.');
      const start = text.selectionStart ?? text.value.length;
      const end = text.selectionEnd ?? text.value.length;
      text.setRangeText(normalizeText(clip), start, end, 'end');
      markDirty();
      updatePreview();
      text.focus();
    } catch {
      toast('No se pudo leer el portapapeles. Mantené apretado el texto y elegí “Pegar”.');
    }
  }

  function tidy() {
    text.value = normalizeText(text.value);
    markDirty();
    updatePreview();
    toast('Texto ordenado: tabs, espacios y líneas vacías de más.');
  }

  async function save() {
    if (!title.value.trim()) { title.focus(); return toast('Ponele un nombre al tema.'); }
    const saved = await songs.put({
      ...song,
      title: title.value,
      artist: artist.value,
      key: key.value,
      content: normalizeText(text.value),
      updatedAt: Date.now(),
    });
    dirty = false;
    toast('Tema guardado.');
    location.hash = `#/tema/${saved.id}`;
  }

  async function remove() {
    const ok = await confirmDialog(`¿Borrar “${existing.title}”? No se puede deshacer.`, { ok: 'Borrar', danger: true });
    if (!ok) return;
    await songs.delete(existing.id);
    await annotations.deleteForSong(existing.id);
    dirty = false;
    toast('Tema borrado.');
    location.hash = '#/';
  }

  const layout = h('div', { class: 'editor-layout', dataset: { tab: 'text' } });
  const tabButton = (tab, label) => h('button', {
    type: 'button', class: 'tab', role: 'tab', dataset: { tab },
    onclick: () => {
      layout.dataset.tab = tab;
      tabs.querySelectorAll('.tab').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.tab === tab)));
      if (tab === 'preview') updatePreview();
    },
  }, label);
  const tabs = h('div', { class: 'tabs', role: 'tablist' }, tabButton('text', 'Texto'), tabButton('preview', 'Vista previa'));
  tabs.firstChild.setAttribute('aria-selected', 'true');

  const cancelHref = existing ? `#/tema/${existing.id}` : '#/';
  root.append(
    h('header', { class: 'topbar' },
      h('a', { class: 'icon-btn', href: cancelHref, 'aria-label': 'Volver', title: 'Volver' }, icon('back')),
      h('h1', { class: 'topbar-title' }, existing ? 'Editar tema' : 'Nuevo tema'),
      h('div', { class: 'topbar-actions' },
        existing && iconButton('trash', 'Borrar tema', remove, 'icon-btn-danger'),
        h('button', { type: 'button', class: 'btn btn-red', onclick: save }, icon('check'), 'Guardar'))),
    h('div', { class: 'container editor' },
      h('div', { class: 'fields' },
        field('Tema', title),
        field('Artista', artist),
        field('Tono', key)),
      tabs,
      append(layout,
        h('div', { class: 'editor-pane pane-text' },
          h('div', { class: 'pane-toolbar' },
            h('button', { type: 'button', class: 'btn btn-teal btn-sm', onclick: pasteFromClipboard }, icon('paste', 18), 'Pegar'),
            h('button', { type: 'button', class: 'btn btn-ghost btn-sm', onclick: tidy }, 'Ordenar texto')),
          text),
        h('div', { class: 'editor-pane pane-preview' },
          h('div', { class: 'pane-toolbar' }, h('span', { class: 'pane-hint' }, 'Así se va a ver en el atril')),
          h('div', { class: 'sheet theme-paper' }, preview)))),
  );
  updatePreview();
  if (!existing) title.focus();

  const onBeforeUnload = (e) => { if (dirty) e.preventDefault(); };
  window.addEventListener('beforeunload', onBeforeUnload);

  return {
    canLeave: () => !dirty || confirmDialog('Tenés cambios sin guardar. ¿Salir igual?', { ok: 'Salir sin guardar', cancel: 'Seguir editando', danger: true }),
    cleanup: () => window.removeEventListener('beforeunload', onBeforeUnload),
  };
}

function append(el, ...children) { el.append(...children); return el; }
