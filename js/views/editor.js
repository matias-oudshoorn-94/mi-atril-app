import { h, icon, iconButton, toast, confirmDialog, debounce } from '../ui.js';
import { songs, clips, moveSongToBand } from '../db.js';
import { currentSpace, bandName, pickBand } from '../space.js';
import { cachedBands } from '../api.js';
import { normalizeText, classifyLine } from '../chords.js';
import { renderSheet } from '../sheet.js';
import { resolveLine } from '../parts.js';
import { canRecord, recordDialog, playButton, stopPlayback, formatTime } from '../audio.js';

const PLACEHOLDER = `Pegá acá la letra con acordes, por ejemplo:

E              F#m
ayer tuve un asco de día
G#m                 A
entonces te he buscado entre sueños`;

export default async function editor(root, { id } = {}) {
  const existing = id ? await songs.get(id) : null;
  if (id && !existing) { toast('Ese tema no existe.'); location.replace('#/'); return; }

  const song = existing ? structuredClone(existing) : { id: crypto.randomUUID(), title: '', artist: '', key: '', content: '', bandId: currentSpace() };
  let dirty = false;
  let savedOnce = false;
  const markDirty = () => { dirty = true; };
  let songClips = existing ? await clips.forSong(existing.id) : [];

  const field = (label, input) => h('label', { class: 'field' }, h('span', { class: 'field-label' }, label), input);
  const title = h('input', { class: 'field-input', value: song.title, placeholder: 'Ej: Lomas de Santa María', maxlength: 120, autocomplete: 'off', oninput: markDirty });
  const artist = h('input', { class: 'field-input', value: song.artist, placeholder: 'Ej: Las Pastillas del Abuelo', maxlength: 120, autocomplete: 'off', oninput: markDirty });
  const key = h('input', { class: 'field-input', value: song.key, placeholder: 'Ej: E', maxlength: 12, autocomplete: 'off', autocapitalize: 'off', oninput: markDirty });

  const preview = h('div', { class: 'sheet-body' });
  const currentLines = () => normalizeText(text.value).split('\n');
  const clipRange = (c, lines) => {
    const from = resolveLine(c.from, c.fromText, lines);
    return { from, to: Math.max(from, resolveLine(c.to, c.toText, lines)) };
  };
  const updatePreview = () => {
    preview.replaceChildren(...renderSheet(text.value));
    // En cada estrofa: 🎤 para grabarla y ▶ de los audios que empiezan ahí.
    const lines = currentLines();
    for (const stanza of preview.querySelectorAll('.stanza')) {
      const lns = stanza.querySelectorAll('.ln[data-i]');
      if (!lns.length) continue;
      const from = Number(lns[0].dataset.i);
      const to = Number(lns[lns.length - 1].dataset.i);
      const here = songClips.filter((c) => { const r = clipRange(c, lines); return r.from >= from && r.from <= to; });
      stanza.append(h('div', { class: 'stanza-tools' },
        here.map((c) => playButton(c, { compact: true })),
        canRecord() && h('button', {
          type: 'button', class: 'stanza-mic', 'aria-label': 'Grabar audio de esta estrofa', title: 'Grabar audio de esta estrofa',
          onclick: () => record(from, to),
        }, icon('mic', 16))));
    }
    renderClipList();
  };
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

  // ── Audios por parte ──
  const clipList = h('div', { class: 'clip-list' });
  function labelFor(from, to, lines) {
    const first = lines[from] ?? '';
    if (classifyLine(first) === 'section') return first.replace(/[[\]():]/g, '').trim().replace(/^\w/, (c) => c.toUpperCase());
    const lyric = lines.slice(from, to + 1).find((l) => classifyLine(l) === 'lyric');
    if (!lyric) return 'Audio';
    const words = lyric.trim().split(/\s+/);
    return words.slice(0, 4).join(' ') + (words.length > 4 ? '…' : '');
  }
  function previewOf(from, to, lines) {
    const lyric = lines.slice(from, to + 1).filter((l) => classifyLine(l) === 'lyric').map((l) => l.trim());
    return lyric.length > 2 ? `${lyric[0]} / ${lyric[1]} …` : lyric.join(' / ') || null;
  }
  async function record(from, to) {
    const lines = currentLines();
    try {
      const result = await recordDialog({ label: labelFor(from, to, lines), preview: previewOf(from, to, lines) });
      if (!result) return;
      const clip = await clips.put({
        bandId: existing || savedOnce ? song.bandId : null, // tema nuevo: el audio se comparte al guardar
        songId: song.id, from, to, fromText: lines[from] ?? '', toText: lines[to] ?? '',
        label: result.label, duration: result.duration, blob: result.blob,
      });
      songClips = [...songClips, clip].sort((a, b) => a.from - b.from);
      if (!existing && !savedOnce) markDirty(); // tema nuevo: avisar si se sale sin guardar
      updatePreview();
      toast(`Audio “${clip.label}” guardado.`);
    } catch (err) {
      toast(err.message);
    }
  }
  function recordSelection() {
    const a = text.selectionStart;
    const b = text.selectionEnd;
    if (a === b) { toast('Seleccioná en el texto las líneas que querés grabar, o usá el 🎤 de cada estrofa en la vista previa.'); return; }
    const raw = text.value;
    const rawLines = raw.split('\n');
    const lines = currentLines();
    const at = (pos) => raw.slice(0, pos).split('\n').length - 1;
    const startRaw = at(Math.min(a, b));
    const endRaw = at(Math.max(a, b) - 1);
    const from = resolveLine(startRaw, normalizeText(rawLines[startRaw]), lines);
    const to = Math.max(from, resolveLine(endRaw, normalizeText(rawLines[endRaw]), lines));
    record(from, to);
  }
  async function deleteClip(clip) {
    if (!(await confirmDialog(`¿Borrar el audio “${clip.label}”?`, { ok: 'Borrar', danger: true }))) return;
    stopPlayback();
    await clips.delete(clip.id);
    songClips = songClips.filter((c) => c.id !== clip.id);
    updatePreview();
  }
  function renderClipList() {
    const lines = currentLines();
    clipList.replaceChildren(...(songClips.length ? songClips.map((c) => {
      const { from, to } = clipRange(c, lines);
      return h('div', { class: 'clip-row' },
        playButton(c),
        h('div', { class: 'clip-info' },
          h('strong', {}, c.label),
          h('span', { class: 'muted' }, [formatTime(c.duration), previewOf(from, to, lines)].filter(Boolean).join(' · '))),
        iconButton('trash', `Borrar audio ${c.label}`, () => deleteClip(c), 'icon-btn-danger'));
    }) : [h('p', { class: 'muted clip-empty' }, canRecord()
      ? 'Grabá un coro o un solo con el 🎤 de cada estrofa en la vista previa, o seleccioná líneas en el texto y tocá “Grabar selección”.'
      : 'Este navegador no permite grabar audio.')]));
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
    if (!existing && !savedOnce && saved.bandId) {
      for (const c of songClips) await clips.put({ ...c, bandId: saved.bandId, uploaded: false });
    }
    dirty = false;
    savedOnce = true;
    toast('Tema guardado.');
    location.hash = `#/tema/${saved.id}`;
  }

  async function remove() {
    const msg = existing.bandId
      ? `¿Borrar “${existing.title}” de la banda ${bandName(existing.bandId)}? Se borra para todos los músicos y no se puede deshacer.`
      : `¿Borrar “${existing.title}”? No se puede deshacer.`;
    const ok = await confirmDialog(msg, { ok: 'Borrar', danger: true });
    if (!ok) return;
    await songs.delete(existing.id); // borra también sus marcas y audios
    dirty = false;
    toast('Tema borrado.');
    location.hash = '#/';
  }

  // Dónde vive el tema: Personal o una banda (y la opción de pasarlo a una).
  const spaceRow = h('div', { class: 'space-row' });
  function renderSpace() {
    const canMove = !song.bandId && cachedBands().length > 0;
    spaceRow.replaceChildren(...[
      h('span', { class: `space-badge${song.bandId ? ' is-band' : ''}` }, icon('users', 16), song.bandId ? `Banda: ${bandName(song.bandId)}` : 'Personal'),
      canMove && existing && h('button', { type: 'button', class: 'btn btn-ghost btn-sm', onclick: moveToBand }, 'Pasar a una banda'),
      canMove && !existing && h('span', { class: 'muted' }, 'Guardalo y después podés pasarlo a una banda.'),
    ].filter(Boolean));
  }
  async function moveToBand() {
    if (dirty) { toast('Guardá los cambios antes de pasarlo a la banda.'); return; }
    const bandId = await pickBand('El tema');
    if (!bandId) return;
    const moved = await moveSongToBand(song.id, bandId);
    song.bandId = moved.bandId;
    existing.bandId = moved.bandId;
    songClips = await clips.forSong(song.id);
    renderSpace();
    toast(`“${song.title}” ahora es de ${bandName(bandId)}.`);
  }
  renderSpace();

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
      spaceRow,
      tabs,
      append(layout,
        h('div', { class: 'editor-pane pane-text' },
          h('div', { class: 'pane-toolbar' },
            h('button', { type: 'button', class: 'btn btn-teal btn-sm', onclick: pasteFromClipboard }, icon('paste', 18), 'Pegar'),
            h('button', { type: 'button', class: 'btn btn-ghost btn-sm', onclick: tidy }, 'Ordenar texto'),
            canRecord() && h('button', { type: 'button', class: 'btn btn-ghost btn-sm', onclick: recordSelection, onpointerdown: (e) => e.preventDefault() }, icon('mic', 16), 'Grabar selección')),
          text),
        h('div', { class: 'editor-pane pane-preview' },
          h('div', { class: 'pane-toolbar' }, h('span', { class: 'pane-hint' }, 'Así se va a ver en el atril')),
          h('div', { class: 'sheet theme-paper' }, preview))),
      h('section', { class: 'panel clips-panel' },
        h('div', { class: 'panel-head' },
          h('h2', { class: 'panel-title' }, 'Audios del tema'),
          h('span', { class: 'muted' }, 'Se guardan solos al terminar de grabar')),
        clipList)),
  );
  updatePreview();
  if (!existing) title.focus();

  const onBeforeUnload = (e) => { if (dirty) e.preventDefault(); };
  window.addEventListener('beforeunload', onBeforeUnload);

  return {
    canLeave: () => !dirty || confirmDialog('Tenés cambios sin guardar. ¿Salir igual?', { ok: 'Salir sin guardar', cancel: 'Seguir editando', danger: true }),
    cleanup: () => {
      window.removeEventListener('beforeunload', onBeforeUnload);
      stopPlayback();
      // Audios de un tema nuevo que nunca se guardó: no dejar huérfanos.
      if (!existing && !savedOnce) clips.discardForSong(song.id).catch(() => {});
    },
  };
}

function append(el, ...children) { el.append(...children); return el; }
