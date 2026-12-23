import { h, icon, iconButton, toast, confirmDialog, debounce, avatar } from '../ui.js';
import { songs, clips, moveSongToBand } from '../db.js';
import { currentSpace, bandName, pickBand } from '../space.js';
import { cachedBands } from '../api.js';
import { normalizeText, classifyLine } from '../chords.js';
import { renderSheet, monoCharRatio } from '../sheet.js';
import { resolveLine, partDialog, renderParts } from '../parts.js';
import { musicianDialog, freeColor } from '../musicians.js';
import { markDialog, enableMarkDrag } from '../marks.js';
import { categoryField, categoriesOf } from '../categories.js';
import { confirmTrash } from './trash.js';
import { canRecord, recordDialog, playButton, stopPlayback, formatTime } from '../audio.js';

const PLACEHOLDER = `Pegá acá la letra con acordes, por ejemplo:

E              F#m
ayer tuve un asco de día
G#m                 A
entonces te he buscado entre sueños`;

export default async function editor(root, { id } = {}) {
  const existing = id ? await songs.get(id) : null;
  if (id && !existing) { toast('Ese tema no existe.'); location.replace('#/'); return; }
  if (existing?.deletedAt) { toast('Ese tema está en la papelera.'); location.replace('#/papelera'); return; }

  const song = existing ? structuredClone(existing) : { id: crypto.randomUUID(), title: '', artist: '', key: '', content: '', bandId: currentSpace() };
  let dirty = false;
  let savedOnce = false;
  const markDirty = () => { dirty = true; };
  let songClips = existing ? await clips.forSong(existing.id) : [];
  // Al crear un tema solo se escribe la letra; audios y partes se agregan al editarlo.
  const canRecordHere = !!existing && canRecord();
  let musicians = (song.musicians || []).slice();
  let parts = (song.parts || []).slice();
  let marks = (song.marks || []).slice();
  let categories = (song.categories || []).slice();
  // Las categorías ya usadas en este espacio (Personal o la banda), para elegirlas rápido.
  const knownCategories = categoriesOf((await songs.inSpace(song.bandId ?? null)).filter((s) => s.id !== song.id));
  const categoriesField = categoryField({ value: categories, known: knownCategories, onChange: (list) => { categories = list; markDirty(); } });

  const field = (label, input) => h('label', { class: 'field' }, h('span', { class: 'field-label' }, label), input);
  const title = h('input', { class: 'field-input', value: song.title, placeholder: 'Ej: Lomas de Santa María', maxlength: 120, autocomplete: 'off', oninput: markDirty });
  const artist = h('input', { class: 'field-input', value: song.artist, placeholder: 'Ej: Las Pastillas del Abuelo', maxlength: 120, autocomplete: 'off', oninput: markDirty });
  const key = h('input', { class: 'field-input', value: song.key, placeholder: 'Ej: E', maxlength: 12, autocomplete: 'off', autocapitalize: 'off', oninput: markDirty });
  // Cuánto dura el tema: el desplazamiento automático recorre la hoja en ese tiempo.
  const duration = h('input', {
    class: 'field-input', value: song.duration ? formatTime(song.duration) : '', placeholder: 'Ej: 3:30', maxlength: 6,
    autocomplete: 'off', inputmode: 'numeric', title: 'Minutos:segundos. La hoja se desplaza sola en ese tiempo.', oninput: markDirty,
  });

  const preview = h('div', { class: 'sheet-body' });
  const previewLayer = h('div', { class: 'parts-layer', 'aria-hidden': 'true' });
  const previewCanvas = h('div', { class: 'sheet-canvas' }, previewLayer, preview);
  const currentLines = () => normalizeText(text.value).split('\n');
  const clipRange = (c, lines) => {
    const from = resolveLine(c.from, c.fromText, lines);
    return { from, to: Math.max(from, resolveLine(c.to, c.toText, lines)) };
  };
  const updatePreview = () => {
    preview.replaceChildren(...renderSheet(text.value, existing ? { marks, onMarkClick: editMark } : {}));
    // En cada estrofa: 🎤 para grabarla y ▶ de los audios que empiezan ahí.
    const lines = currentLines();
    for (const stanza of preview.querySelectorAll('.stanza')) {
      const lns = stanza.querySelectorAll('.ln[data-i]');
      if (!lns.length) continue;
      const from = Number(lns[0].dataset.i);
      const to = Number(lns[lns.length - 1].dataset.i);
      const here = songClips.filter((c) => { const r = clipRange(c, lines); return r.from >= from && r.from <= to; });
      const partsHere = existing ? parts.filter((p) => { const r = clipRange(p, lines); return r.from >= from && r.from <= to; }) : [];
      stanza.append(h('div', { class: 'stanza-tools' },
        partsHere.map((p) => partChip(p)),
        existing && h('button', {
          type: 'button', class: 'stanza-mic', 'aria-label': 'Asignar parte a esta estrofa', title: 'Asignar parte (quién canta, coros…)',
          onclick: () => assignPart(from, to),
        }, icon('tag', 16)),
        here.map((c) => h('span', { class: 'clip-chip' },
          playButton(c, { compact: true, onLongPress: deleteClip }),
          h('button', {
            type: 'button', class: 'clip-del', 'aria-label': `Borrar audio ${c.label}`, title: `Borrar audio ${c.label}`,
            onclick: (e) => { e.stopPropagation(); deleteClip(c); },
          }, icon('close', 14)))),
        canRecordHere && h('button', {
          type: 'button', class: 'stanza-mic', 'aria-label': 'Grabar audio de esta estrofa', title: 'Grabar audio de esta estrofa',
          onclick: () => record(from, to),
        }, icon('mic', 16))));
    }
    drawPreviewParts(lines);
    renderClipList();
    renderPartsPanel();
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
  /** Líneas seleccionadas en el texto, como rango de la letra ordenada. */
  function selectedRange() {
    const a = text.selectionStart;
    const b = text.selectionEnd;
    if (a === b) return null;
    const raw = text.value;
    const rawLines = raw.split('\n');
    const lines = currentLines();
    const at = (pos) => raw.slice(0, pos).split('\n').length - 1;
    const startRaw = at(Math.min(a, b));
    const endRaw = at(Math.max(a, b) - 1);
    const from = resolveLine(startRaw, normalizeText(rawLines[startRaw]), lines);
    return { from, to: Math.max(from, resolveLine(endRaw, normalizeText(rawLines[endRaw]), lines)) };
  }
  // ── Etiquetas sueltas ("Platillo", "Percu suave"…): van donde está el cursor ──
  async function addMark() {
    const raw = text.value;
    const pos = text.selectionStart ?? 0;
    const before = raw.slice(0, pos).split('\n');
    const rawLine = before.length - 1;
    const lines = currentLines();
    const lineText = normalizeText(raw.split('\n')[rawLine] ?? '');
    const line = resolveLine(rawLine, lineText, lines);
    const col = Math.max(0, Math.min(before[before.length - 1].length, 500));
    const where = lineText.trim() ? `${lineText.slice(0, col)}▸${lineText.slice(col)}` : null;
    const label = await markDialog({ where });
    if (!label) return;
    marks.push({ id: crypto.randomUUID(), line, lineText: lines[line] ?? lineText, col, label });
    markDirty();
    updatePreview();
    toast(`Etiqueta “${label}” agregada. En la vista previa, arrastrala para moverla o tocala para cambiarla.`);
  }
  async function editMark(mark) {
    const res = await markDialog({ mark });
    if (!res) return;
    marks = res === 'delete' ? marks.filter((m) => m.id !== mark.id) : marks.map((m) => (m.id === mark.id ? { ...m, label: res } : m));
    markDirty();
    updatePreview();
  }
  if (existing) {
    enableMarkDrag(preview, {
      charWidth: (ln) => (parseFloat(getComputedStyle(ln).fontSize) || 14) * monoCharRatio(),
      onDrop: (id, line, col, dy) => {
        const lines = currentLines();
        marks = marks.map((m) => (m.id === id ? { ...m, line, lineText: lines[line] ?? '', col, dy } : m));
        markDirty();
        updatePreview();
      },
    });
  }
  function recordSelection() {
    const r = selectedRange();
    if (!r) { toast('Seleccioná en el texto las líneas que querés grabar, o usá el 🎤 de cada estrofa en la vista previa.'); return; }
    record(r.from, r.to);
  }

  // ── Músicos y partes del tema (quién canta qué, quién hace los coros…) ──
  const musiciansEl = h('div', { class: 'musician-list' });
  const partListEl = h('div', { class: 'clip-list' });
  /** Músicos para elegir: los del tema y, si es de una banda, también sus integrantes. */
  function available() {
    const list = musicians.slice();
    const band = song.bandId && cachedBands().find((b) => b.id === song.bandId);
    for (const m of band?.members || []) {
      if (list.some((x) => x.id === m.id)) continue;
      list.push({ id: m.id, name: m.name || m.email.split('@')[0], role: '', color: freeColor(list), fromBand: true });
    }
    return list;
  }
  const musicianById = () => new Map(available().map((m) => [m.id, m]));
  const namesOf = (p) => { const map = musicianById(); return p.who.map((id) => map.get(id)?.name.split(/\s+/)[0]).filter(Boolean).join(', '); };
  function partChip(p) {
    const map = musicianById();
    const chip = h('button', { type: 'button', class: 'part-chip', title: 'Editar parte', onclick: () => editPart(p) },
      h('span', { class: 'part-dots' }, p.who.map((id) => { const d = h('i'); d.style.background = map.get(id)?.color || 'var(--section)'; return d; })),
      p.label, namesOf(p) && h('span', { class: 'part-chip-names' }, ` · ${namesOf(p)}`));
    return chip;
  }
  /** Corchetes (quién canta) y subrayados (coros) en la vista previa, igual que en el atril. */
  function drawPreviewParts(lines = currentLines()) {
    if (!existing) return;
    preview.classList.toggle('has-gutter', parts.length > 0);
    const base = previewCanvas.getBoundingClientRect();
    const boxes = new Map();
    for (const el of preview.querySelectorAll('.ln[data-i]')) {
      const r = el.getBoundingClientRect();
      if (!r.width) continue;
      const i = Number(el.dataset.i);
      boxes.set(i, { i, x: r.left - base.left, y: r.top - base.top, w: r.width, h: r.height });
    }
    renderParts(previewLayer, parts, {
      boxes, lines, musicianById: musicianById(), filter: 'all', em: parseFloat(getComputedStyle(preview).fontSize) || 14,
    });
  }
  /** Guarda en el tema a los integrantes de la banda que ahora tienen una parte. */
  function keepReferenced(who) {
    const all = available();
    for (const id of who) {
      if (musicians.some((m) => m.id === id)) continue;
      const m = all.find((x) => x.id === id);
      if (m) { const { fromBand, ...rest } = m; musicians.push(rest); }
    }
  }
  async function assignPart(from, to) {
    if (!available().length) {
      toast('Primero agregá los músicos del tema (abajo, en “Músicos y partes”).');
      return addMusician();
    }
    const lines = currentLines();
    const result = await partDialog({ musicians: available(), preview: previewOf(from, to, lines) });
    if (!result || result === 'delete') return;
    keepReferenced(result.who);
    parts = [...parts, { id: crypto.randomUUID(), from, to, fromText: lines[from] ?? '', toText: lines[to] ?? '', ...result, updatedAt: Date.now() }]
      .sort((a, b) => a.from - b.from);
    markDirty();
    updatePreview();
    toast(`${result.label} asignado. Acordate de guardar.`);
  }
  function assignSelection() {
    const r = selectedRange();
    if (!r) { toast('Seleccioná en el texto las líneas de la parte, o usá la etiqueta de cada estrofa en la vista previa.'); return; }
    assignPart(r.from, r.to);
  }
  async function editPart(part) {
    const lines = currentLines();
    const { from, to } = clipRange(part, lines);
    const result = await partDialog({ musicians: available(), part, preview: previewOf(from, to, lines) });
    if (!result) return;
    if (result === 'delete') parts = parts.filter((p) => p.id !== part.id);
    else { keepReferenced(result.who); parts = parts.map((p) => (p.id === part.id ? { ...p, ...result, updatedAt: Date.now() } : p)); }
    markDirty();
    updatePreview();
  }
  async function addMusician() {
    const m = await musicianDialog(available());
    if (!m || m === 'delete') return;
    musicians = [...musicians, m];
    markDirty();
    updatePreview();
  }
  async function editMusician(m) {
    const result = await musicianDialog(available(), m);
    if (!result) return;
    if (result === 'delete') {
      const used = parts.some((p) => p.who.includes(m.id));
      if (used && !(await confirmDialog(`${m.name} tiene partes asignadas en este tema. ¿Quitarlo igual?`, { ok: 'Quitar', danger: true }))) return;
      musicians = musicians.filter((x) => x.id !== m.id);
      parts = parts.map((p) => ({ ...p, who: p.who.filter((id) => id !== m.id) })).filter((p) => p.who.length);
    } else {
      musicians = musicians.some((x) => x.id === m.id) ? musicians.map((x) => (x.id === m.id ? result : x)) : [...musicians, result];
    }
    markDirty();
    updatePreview();
  }
  function renderPartsPanel() {
    if (!existing) return;
    const lines = currentLines();
    musiciansEl.replaceChildren(
      ...available().map((m) => h('button', { type: 'button', class: 'musician-chip', onclick: () => editMusician(m) },
        avatar(m),
        h('span', { class: 'musician-text' }, h('strong', {}, m.name), h('span', { class: 'muted' }, m.role || (m.fromBand ? 'De la banda' : ''))))),
      h('button', { type: 'button', class: 'musician-chip musician-add', onclick: addMusician }, icon('plus'), 'Agregar músico'));
    partListEl.replaceChildren(...(parts.length ? parts.map((p) => {
      const { from, to } = clipRange(p, lines);
      return h('div', { class: 'clip-row' },
        partChip(p),
        h('div', { class: 'clip-info' }, h('span', { class: 'muted' }, previewOf(from, to, lines) || '')),
        iconButton('trash', `Quitar parte ${p.label}`, () => { parts = parts.filter((x) => x.id !== p.id); markDirty(); updatePreview(); }, 'icon-btn-danger'));
    }) : [h('p', { class: 'muted clip-empty' }, 'Tocá la etiqueta de cada estrofa en la vista previa, o seleccioná líneas en el texto y tocá “Asignar parte”, para decir quién canta, quién hace los coros, el solo…')]));
  }
  async function deleteClip(clip) {
    const msg = song.bandId && (existing || savedOnce)
      ? `¿Borrar el audio “${clip.label}”? Se borra para toda la banda.`
      : `¿Borrar el audio “${clip.label}”?`;
    if (!(await confirmDialog(msg, { ok: 'Borrar', danger: true }))) return;
    stopPlayback();
    await clips.delete(clip.id);
    songClips = songClips.filter((c) => c.id !== clip.id);
    updatePreview();
    toast(`Audio “${clip.label}” borrado.`);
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
    const seconds = parseDuration(duration.value);
    if (seconds == null) { duration.focus(); return toast('Escribí la duración como minutos:segundos, por ejemplo 3:30.'); }
    const saved = await songs.put({
      ...song,
      title: title.value,
      artist: artist.value,
      key: key.value,
      content: normalizeText(text.value),
      musicians,
      parts,
      marks,
      categories,
      duration: seconds,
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
    if (!(await confirmTrash(existing))) return;
    await songs.trash(existing.id); // queda 30 días en la papelera, con sus marcas y audios
    dirty = false;
    toast('Tema enviado a la papelera.');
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
        field('Tono', key),
        field('Duración', duration)),
      categoriesField,
      spaceRow,
      tabs,
      append(layout,
        h('div', { class: 'editor-pane pane-text' },
          h('div', { class: 'pane-toolbar' },
            h('button', { type: 'button', class: 'btn btn-teal btn-sm', onclick: pasteFromClipboard }, icon('paste', 18), 'Pegar'),
            h('button', { type: 'button', class: 'btn btn-ghost btn-sm', onclick: tidy }, 'Ordenar texto'),
            existing && h('button', { type: 'button', class: 'btn btn-ghost btn-sm', onclick: assignSelection, onpointerdown: (e) => e.preventDefault() }, icon('tag', 16), 'Asignar parte'),
            existing && h('button', { type: 'button', class: 'btn btn-ghost btn-sm', onclick: addMark, onpointerdown: (e) => e.preventDefault(), title: 'Poné el cursor donde la querés y tocá acá' }, icon('flag', 16), 'Etiqueta'),
            canRecordHere && h('button', { type: 'button', class: 'btn btn-ghost btn-sm', onclick: recordSelection, onpointerdown: (e) => e.preventDefault() }, icon('mic', 16), 'Grabar selección')),
          text),
        h('div', { class: 'editor-pane pane-preview' },
          h('div', { class: 'pane-toolbar' }, h('span', { class: 'pane-hint' }, 'Así se va a ver en el atril')),
          h('div', { class: 'sheet theme-paper' }, previewCanvas))),
      existing && h('section', { class: 'panel clips-panel' },
        h('div', { class: 'panel-head' },
          h('h2', { class: 'panel-title' }, 'Músicos y partes'),
          h('span', { class: 'muted' }, 'Quién canta, quién hace los coros… se ve en todos los proyectos')),
        musiciansEl,
        h('div', { class: 'parts-list-head muted' }, 'Partes'),
        partListEl),
      existing && h('section', { class: 'panel clips-panel' },
        h('div', { class: 'panel-head' },
          h('h2', { class: 'panel-title' }, 'Audios del tema'),
          h('span', { class: 'muted' }, 'Se guardan solos al terminar de grabar')),
        clipList)),
  );
  updatePreview();
  if (!existing) title.focus();

  const onBeforeUnload = (e) => { if (dirty) e.preventDefault(); };
  window.addEventListener('beforeunload', onBeforeUnload);
  // Las partes se dibujan sobre la vista previa: redibujar cuando aparece o cambia de tamaño.
  const previewResize = existing && new ResizeObserver(() => drawPreviewParts());
  if (previewResize) previewResize.observe(previewCanvas);

  return {
    canLeave: () => !dirty || confirmDialog('Tenés cambios sin guardar. ¿Salir igual?', { ok: 'Salir sin guardar', cancel: 'Seguir editando', danger: true }),
    cleanup: () => {
      window.removeEventListener('beforeunload', onBeforeUnload);
      previewResize?.disconnect();
      stopPlayback();
      // Audios de un tema nuevo que nunca se guardó: no dejar huérfanos.
      if (!existing && !savedOnce) clips.discardForSong(song.id).catch(() => {});
    },
  };
}

function append(el, ...children) { el.append(...children); return el; }

/** "3:30" → 210 segundos; "3" → 180. Vacío → 0 (sin tiempo). Inválido → null. */
export function parseDuration(value) {
  const v = String(value ?? '').trim().replace(/[.,']/g, ':');
  if (!v) return 0;
  const m = /^(\d{1,2})(?::([0-5]?\d))?$/.exec(v);
  if (!m) return null;
  const total = Number(m[1]) * 60 + Number(m[2] || 0);
  return total > 0 && total <= 3600 ? total : null;
}
