import { h, icon, iconButton, toolButton, toast, undoToast, confirmDialog, debounce, avatar } from '../ui.js';
import { songs, clips, moveSongToBand } from '../db.js';
import { currentSpace, bandName, pickBand } from '../space.js';
import { cachedBands } from '../api.js';
import { normalizeText, classifyLine, transposeLine, transposeChord, isChord } from '../chords.js';
import { renderSheet, renderEditLines, monoCharRatio } from '../sheet.js';
import { anchorsFromRanges, rangesFromAnchors, shiftRanges, toggleBold, wordAt } from '../bold.js';
import { resolveLine, partDialog, renderParts, partCols, partSnippet, snapWords, trackSelection, repeatsOf } from '../parts.js';
import { musicianDialog, freeColor } from '../musicians.js';
import { markDialog, enableMarkDrag, markSource } from '../marks.js';
import { categoryField, categoriesOf } from '../categories.js';
import { trashWithUndo } from './trash.js';
import { markSeen } from '../seen.js';
import { canRecord, recordDialog, playButton, stopPlayback, formatTime } from '../audio.js';

const PLACEHOLDER = `Pegá acá la letra con acordes, por ejemplo:

E              F#m
ayer tuve un asco de día
G#m                 A
entonces te he buscado entre sueños`;

const STEP_KEY = 'mi-atril:editor-step';
const STEPS = [
  { id: 'letra', label: 'Letra', icon: 'paste', hint: 'Pegá o escribí la letra con acordes directo en la hoja: los acordes se pintan solos. Para resaltar palabras, seleccionalas y tocá “Negrita”. Con la duración, la hoja baja sola al tocar.' },
  {
    id: 'partes', label: 'Partes y etiquetas', icon: 'tag', needsSaved: true,
    hint: 'Quién canta cada parte: tocá la etiqueta 🏷 de una estrofa, o seleccioná palabras o líneas en la hoja y “Asignar parte”. Para una etiqueta (“Platillo”, “Break”…) arrastrá “+ Etiqueta” a la hoja, soltala donde va y escribí el nombre.',
    hintNew: 'Acá asignás quién canta cada parte y ponés etiquetas como “Platillo” o “Break”.',
  },
  {
    id: 'audios', label: 'Audios', icon: 'mic', needsSaved: true,
    hint: 'Grabá un coro, un solo o una estrofa: tocá el 🎤 de la estrofa, o seleccioná líneas en la hoja y “Grabar selección”.',
    hintNew: 'Acá grabás audios de cada parte para que la banda los escuche.',
  },
];

export default async function editor(root, { id } = {}) {
  const existing = id ? await songs.get(id) : null;
  if (id && !existing) { toast('Ese tema no existe.'); location.replace('#/'); return; }
  if (existing?.deletedAt) { toast('Ese tema está en la papelera.'); location.replace('#/papelera'); return; }
  if (existing) markSeen(existing.id); // ya no es "nuevo" ni "cambió" en el listado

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
  const previewSheet = h('div', { class: 'sheet theme-paper' }, previewCanvas);
  const currentLines = () => normalizeText(text.value).split('\n');
  const clipRange = (c, lines) => {
    const from = resolveLine(c.from, c.fromText, lines);
    return { from, to: Math.max(from, resolveLine(c.to, c.toText, lines)) };
  };
  const updatePreview = () => {
    preview.replaceChildren(...renderSheet(text.value, { bold: anchorsFromRanges(text.value, boldRanges), ...(existing && { marks, onMarkClick: editMark }) }));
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
        partsHere.map((p) => { const c = partChip(p); c.classList.add('step-partes'); return c; }),
        existing && h('button', {
          type: 'button', class: 'stanza-mic step-partes', 'aria-label': 'Asignar parte a esta estrofa', title: 'Asignar parte (quién canta, coros…)',
          onclick: () => assignPart(from, to),
        }, icon('tag', 16)),
        here.map((c) => h('span', { class: 'clip-chip step-audios' },
          playButton(c, { compact: true, onLongPress: deleteClip }),
          h('button', {
            type: 'button', class: 'clip-del', 'aria-label': `Borrar audio ${c.label}`, title: `Borrar audio ${c.label}`,
            onclick: (e) => { e.stopPropagation(); deleteClip(c); },
          }, icon('close', 14)))),
        canRecordHere && h('button', {
          type: 'button', class: 'stanza-mic step-audios', 'aria-label': 'Grabar audio de esta estrofa', title: 'Grabar audio de esta estrofa',
          onclick: () => record(from, to),
        }, icon('mic', 16))));
    }
    drawPreviewParts(lines);
    renderClipList();
    renderPartsPanel();
    paintSteps();
  };
  const debouncedPreview = debounce(updatePreview, 150);

  // ── La hoja editable: el texto (transparente) va encima de la hoja dibujada, renglón por
  // renglón, así se escribe directo sobre cómo queda (acordes en color, negritas). ──
  const text = h('textarea', {
    class: 'live-input', placeholder: PLACEHOLDER, spellcheck: 'false', autocapitalize: 'off',
    autocorrect: 'off', autocomplete: 'off', wrap: 'off', 'aria-label': 'Letra y acordes',
    oninput: () => { boldRanges = shiftRanges(boldRanges, lastValue, text.value); textChanged(); },
    onkeydown: (e) => {
      if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === 'b') { e.preventDefault(); toggleBoldSelection(); }
    },
  });
  text.value = song.content;
  let lastValue = text.value;
  let boldRanges = rangesFromAnchors(song.content, song.bold || []);
  const backdrop = h('div', { class: 'live-lines', 'aria-hidden': 'true' });
  const liveSheet = h('div', { class: 'sheet theme-paper live-sheet step-letra' }, h('div', { class: 'live-stack' }, backdrop, text));
  const paintLive = () => backdrop.replaceChildren(...renderEditLines(text.value, boldRanges));
  function textChanged() {
    lastValue = text.value;
    paintLive();
    markDirty();
    debouncedPreview();
  }
  /** Reemplaza todo el texto (ordenar), manteniendo las negritas en sus palabras. */
  function replaceAllText(value) {
    const anchors = anchorsFromRanges(text.value, boldRanges);
    text.value = value;
    boldRanges = rangesFromAnchors(value, anchors);
    textChanged();
  }
  /**
   * Cambia el tono del tema para siempre: transpone las líneas de acordes y el tono.
   * Las partes, etiquetas y audios anclados a esas líneas siguen en su lugar.
   */
  function transposeSong(delta) {
    const before = normalizeText(text.value).split('\n');
    const value = text.value.split('\n').map((l) => (classifyLine(l) === 'chords' ? transposeLine(l, delta) : l)).join('\n');
    if (value === text.value) { toast('Este tema no tiene acordes para transponer.'); return; }
    replaceAllText(value);
    const after = normalizeText(value).split('\n');
    const reanchor = (i, t) => { const at = resolveLine(i, t, before); return { at, text: after[at] ?? t }; };
    parts = parts.map((p) => {
      const a = reanchor(p.from, p.fromText);
      const b = reanchor(p.to, p.toText);
      return { ...p, from: a.at, fromText: a.text, to: b.at, toText: b.text };
    });
    marks = marks.map((m) => { const a = reanchor(m.line, m.lineText); return { ...m, line: a.at, lineText: a.text }; });
    if (key.value.trim() && isChord(key.value.trim())) key.value = transposeChord(key.value.trim(), delta);
    markDirty();
    updatePreview();
    toast(`Tono ${delta > 0 ? 'subido' : 'bajado'} medio tono${key.value.trim() ? `: ahora está en ${key.value.trim()}` : ''}. Acordate de guardar.`);
  }
  function toggleBoldSelection() {
    let a = Math.min(text.selectionStart, text.selectionEnd);
    let b = Math.max(text.selectionStart, text.selectionEnd);
    if (a === b) ({ start: a, end: b } = wordAt(text.value, a)); // sin selección: la palabra del cursor
    if (a === b) { toast('Seleccioná las palabras que querés en negrita.'); return; }
    boldRanges = toggleBold(boldRanges, text.value, a, b);
    paintLive();
    markDirty();
    debouncedPreview();
  }

  async function pasteFromClipboard() {
    try {
      const clip = await navigator.clipboard.readText();
      if (!clip) return toast('El portapapeles está vacío.');
      const start = text.selectionStart ?? text.value.length;
      const end = text.selectionEnd ?? text.value.length;
      text.setRangeText(normalizeText(clip), start, end, 'end');
      boldRanges = shiftRanges(boldRanges, lastValue, text.value);
      textChanged();
      text.focus();
    } catch {
      toast('No se pudo leer el portapapeles. Mantené apretado el texto y elegí “Pegar”.');
    }
  }

  function tidy() {
    replaceAllText(normalizeText(text.value));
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
  const previewOf = (from, to, lines, cols = {}) => partSnippet(lines, from, to, cols.fromCol, cols.toCol);
  /** Texto de una parte guardada (solo sus palabras, si es de algunas palabras). */
  function partPreview(p, lines) {
    const { from, to } = clipRange(p, lines);
    return previewOf(from, to, lines, partCols(p, lines, from, to));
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
  // ── Etiquetas sueltas ("Platillo", "Percu suave"…): se arrastran a la hoja y después se nombran ──
  const charWidth = (ln) => (parseFloat(getComputedStyle(ln).fontSize) || 14) * monoCharRatio();
  async function dropNewMark(spot) {
    const lines = currentLines();
    // Se ve ya en el lugar mientras se elige el nombre.
    const draft = { id: crypto.randomUUID(), line: spot.line, lineText: lines[spot.line] ?? '', col: spot.col, dy: spot.dy, label: '…' };
    marks = [...marks, draft];
    updatePreview();
    const label = await markDialog({ where: (lines[spot.line] ?? '').trim() || null });
    marks = marks.filter((m) => m.id !== draft.id);
    if (label) {
      marks = [...marks, { ...draft, label }];
      markDirty();
      toast(`Etiqueta “${label}” puesta. Arrastrala para moverla o tocala para cambiarla.`);
    }
    updatePreview();
  }
  const markSourceEl = existing && markSource({
    className: 'step-partes', body: preview, scroller: document.scrollingElement, charWidth, onDrop: dropNewMark,
    onTap: () => toast('Arrastrá la etiqueta hasta la hoja y soltala donde va.'),
  });
  async function editMark(mark) {
    const res = await markDialog({ mark });
    if (!res) return;
    marks = res === 'delete' ? marks.filter((m) => m.id !== mark.id) : marks.map((m) => (m.id === mark.id ? { ...m, label: res } : m));
    markDirty();
    updatePreview();
  }
  if (existing) {
    enableMarkDrag(preview, {
      charWidth, scroller: document.scrollingElement,
      onDrop: (id, { line, col, dy }) => {
        const lines = currentLines();
        marks = marks.map((m) => (m.id === id ? { ...m, line, lineText: lines[line] ?? '', col, dy } : m));
        markDirty();
        updatePreview();
      },
    });
  }
  // Lo seleccionado en la hoja (en el iPad se pierde al tocar el botón: se recuerda).
  const sheetSelection = trackSelection(preview);
  const takeSelection = () => {
    const r = sheetSelection.get();
    sheetSelection.clear();
    window.getSelection()?.removeAllRanges();
    return r;
  };
  function recordSelection() {
    const r = takeSelection();
    if (!r) { toast('Seleccioná en la hoja las líneas que querés grabar, o usá el 🎤 de cada estrofa.'); return; }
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
  async function assignPart(from, to, cols = {}) {
    if (!available().length) {
      toast('Primero agregá los músicos del tema (abajo, en “Músicos y partes”).');
      return addMusician();
    }
    const lines = currentLines();
    const result = await partDialog({ musicians: available(), preview: previewOf(from, to, lines, cols) });
    if (!result || result === 'delete') return;
    keepReferenced(result.who);
    const partAt = (at) => ({
      id: crypto.randomUUID(), from: at, to: at + (to - from), fromText: lines[at] ?? '', toText: lines[at + (to - from)] ?? '',
      ...(cols.fromCol != null && { fromCol: cols.fromCol }), ...(cols.toCol != null && { toCol: cols.toCol }),
      ...result, updatedAt: Date.now(),
    });
    let added = [partAt(from)];
    // El coro se repite igual: ofrecer asignarlo en todas sus apariciones de una vez.
    const repeats = repeatsOf(lines, from, to).filter((at) => !parts.some((p) => p.from === at && p.label === result.label));
    if (repeats.length) {
      const names = namesOf({ who: result.who });
      const all = await confirmDialog(`Esto aparece ${repeats.length === 1 ? 'otra vez' : `${repeats.length} veces más`} en el tema. ¿Asignar “${result.label}${names ? ` · ${names}` : ''}” en todas?`, { ok: 'Sí, en todas', cancel: 'Solo acá' });
      if (all) added = added.concat(repeats.map(partAt));
    }
    parts = [...parts, ...added].sort((a, b) => a.from - b.from);
    markDirty();
    updatePreview();
    toast(`${result.label} asignado${added.length > 1 ? ` en ${added.length} lugares` : ''}. Acordate de guardar.`);
  }
  /** "Asignar parte" con lo seleccionado en la hoja: palabras o líneas. */
  function assignSelection() {
    const r = takeSelection();
    if (!r) { toast('Seleccioná en la hoja las palabras o líneas de la parte, o usá la etiqueta 🏷 de cada estrofa.'); return; }
    const lines = currentLines();
    const cols = snapWords(lines, r.from, r.fromCol, r.to, r.toCol);
    assignPart(r.from, r.to, cols);
  }
  async function editPart(part) {
    const lines = currentLines();
    const { from, to } = clipRange(part, lines);
    const result = await partDialog({ musicians: available(), part, preview: previewOf(from, to, lines, partCols(part, lines, from, to)) });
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
  function removePart(part) {
    parts = parts.filter((x) => x.id !== part.id);
    markDirty();
    updatePreview();
    undoToast(`Quitaste la parte “${part.label}”.`, () => {
      if (parts.some((x) => x.id === part.id)) return;
      parts = [...parts, part].sort((a, b) => a.from - b.from);
      updatePreview();
    });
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
      return h('div', { class: 'clip-row' },
        partChip(p),
        h('div', { class: 'clip-info' }, h('span', { class: 'muted' }, partPreview(p, lines) || '')),
        iconButton('trash', `Quitar parte ${p.label}`, () => removePart(p), 'icon-btn-danger'));
    }) : [h('p', { class: 'muted clip-empty' }, 'Tocá la etiqueta de cada estrofa en la vista previa, o seleccioná palabras o líneas y tocá “Asignar parte”, para decir quién canta, quién hace los coros, el solo…')]));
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

  async function save({ goTo } = {}) {
    if (!title.value.trim()) { title.focus(); return toast('Ponele un nombre al tema.'); }
    const seconds = parseDuration(duration.value);
    if (seconds == null) { setStep('letra'); duration.focus(); return toast('Escribí la duración como minutos:segundos, por ejemplo 3:30.'); }
    const saved = await songs.put({
      ...song,
      title: title.value,
      artist: artist.value,
      key: key.value,
      content: normalizeText(text.value),
      bold: anchorsFromRanges(text.value, boldRanges),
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
    // "Guardar y seguir": vuelve al editor del tema ya guardado, en el paso elegido.
    if (goTo) { sessionStorage.setItem(STEP_KEY, goTo); location.hash = `#/tema/${saved.id}/editar`; return; }
    location.hash = `#/tema/${saved.id}`;
  }

  async function remove() {
    dirty = false;
    await trashWithUndo(existing); // queda 30 días en la papelera, con sus marcas y audios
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

  // ── Pasos: ① Letra → ② Datos → ③ Partes y etiquetas → ④ Audios ──
  const stepped = h('div', { class: 'container editor' });
  let step = STEPS.some((x) => x.id === sessionStorage.getItem(STEP_KEY)) ? sessionStorage.getItem(STEP_KEY) : 'letra';
  sessionStorage.removeItem(STEP_KEY);
  const stepButtons = STEPS.map((x, i) => h('button', {
    type: 'button', class: 'step-btn', dataset: { step: x.id }, onclick: () => setStep(x.id),
  }, h('span', { class: 'step-num' }, String(i + 1)), h('span', { class: 'step-name' }, x.label)));
  const stepHint = h('p', { class: 'step-hint' });
  const prevBtn = h('button', { type: 'button', class: 'btn btn-ghost', onclick: () => moveStep(-1) });
  const nextBtn = h('button', { type: 'button', class: 'btn btn-teal', onclick: () => moveStep(1) });
  const finishBtn = h('button', { type: 'button', class: 'btn btn-red', onclick: () => save() }, icon('check'), 'Guardar tema');
  function setStep(id) {
    step = id;
    stepped.dataset.step = id;
    const i = STEPS.findIndex((x) => x.id === id);
    const info = STEPS[i];
    stepHint.replaceChildren(icon(info.icon, 18), h('span', {}, existing || !info.needsSaved ? info.hint : info.hintNew));
    prevBtn.hidden = i === 0;
    prevBtn.replaceChildren(icon('back', 18), STEPS[i - 1]?.label ?? '');
    nextBtn.hidden = i === STEPS.length - 1;
    nextBtn.replaceChildren(`Siguiente: ${STEPS[i + 1]?.label ?? ''}`, icon('forward', 18));
    finishBtn.hidden = i !== STEPS.length - 1;
    if (id === 'partes' || id === 'audios') updatePreview(); // la hoja, con lo último que se escribió
    paintSteps();
  }
  function moveStep(delta) {
    const i = STEPS.findIndex((x) => x.id === step) + delta;
    if (STEPS[i]) { setStep(STEPS[i].id); stepped.scrollIntoView({ block: 'start', behavior: 'smooth' }); }
  }
  /** Marca con ✓ los pasos que ya tienen algo cargado. */
  function paintSteps() {
    const done = {
      letra: !!text.value.trim(),
      partes: parts.length > 0 || marks.length > 0,
      audios: songClips.length > 0,
    };
    for (const b of stepButtons) {
      b.setAttribute('aria-current', b.dataset.step === step ? 'step' : 'false');
      b.classList.toggle('is-done', !!done[b.dataset.step]);
    }
  }
  // Tema nuevo: partes y audios se agregan después de guardarlo una vez.
  const locked = (what) => !existing && h('div', { class: `step-locked step-${what}` },
    h('p', {}, 'Para esto el tema tiene que estar guardado. Guardalo y seguís acá mismo.'),
    h('button', { type: 'button', class: 'btn btn-red', onclick: () => save({ goTo: what }) }, icon('check'), 'Guardar y seguir'));

  const cancelHref = existing ? `#/tema/${existing.id}` : '#/';
  root.append(
    h('header', { class: 'topbar' },
      toolButton('back', 'Volver', null, { label: 'Volver sin guardar', href: cancelHref }),
      h('h1', { class: 'topbar-title' }, existing ? 'Editar tema' : 'Nuevo tema'),
      h('div', { class: 'topbar-actions' },
        existing && toolButton('trash', 'Papelera', remove, { label: 'Mandar el tema a la papelera', cls: 'is-danger' }),
        h('button', { type: 'button', class: 'btn btn-red', onclick: () => save() }, icon('check'), 'Guardar'))),
    append(stepped,
      // Los datos van arriba, a la vista: nombre, artista, tono y duración.
      h('div', { class: 'fields fields-main' },
        field('Tema', title),
        field('Artista', artist),
        field('Tono', key),
        field('Duración (min:seg)', duration)),
      h('nav', { class: 'steps', 'aria-label': 'Pasos' }, stepButtons),
      stepHint,
      locked('partes'),
      locked('audios'),
      // Una sola hoja: en "Letra" se escribe sobre ella; en "Partes" y "Audios" se ve tal cual el atril.
      h('div', { class: 'editor-sheet' },
        append(h('div', { class: 'pane-toolbar sheet-toolbar' }),
          h('button', { type: 'button', class: 'btn btn-teal btn-sm step-letra', onclick: pasteFromClipboard }, icon('paste', 18), 'Pegar'),
          h('button', { type: 'button', class: 'btn btn-ghost btn-sm step-letra bold-btn', onclick: toggleBoldSelection, onpointerdown: (e) => e.preventDefault(), title: 'Negrita (⌘B)', 'aria-label': 'Negrita en lo seleccionado' }, h('b', { class: 'bold-glyph' }, 'B'), 'Negrita'),
          h('button', { type: 'button', class: 'btn btn-ghost btn-sm step-letra', onclick: tidy }, icon('fit', 16), 'Ordenar texto'),
          h('div', { class: 'control-group tone-group step-letra', role: 'group', 'aria-label': 'Cambiar el tono del tema' },
            h('button', { type: 'button', class: 'btn btn-ghost btn-sm', onclick: () => transposeSong(-1), title: 'Bajar medio tono (cambia los acordes del tema)' }, '♭ Bajar'),
            h('span', { class: 'tone-label' }, 'Tono'),
            h('button', { type: 'button', class: 'btn btn-ghost btn-sm', onclick: () => transposeSong(1), title: 'Subir medio tono (cambia los acordes del tema)' }, '♯ Subir')),
          existing && h('button', { type: 'button', class: 'btn btn-teal btn-sm step-partes', onclick: assignSelection, onpointerdown: (e) => e.preventDefault(), title: 'Seleccioná palabras o líneas en la hoja y tocá acá' }, icon('tag', 16), 'Asignar parte'),
          markSourceEl,
          canRecordHere && h('button', { type: 'button', class: 'btn btn-teal btn-sm step-audios', onclick: recordSelection, onpointerdown: (e) => e.preventDefault() }, icon('mic', 16), 'Grabar selección')),
        liveSheet,
        h('div', { class: 'sheet-view' }, previewSheet)),
      h('div', { class: 'editor-extra step-letra' }, categoriesField, spaceRow),
      existing && h('section', { class: 'panel clips-panel step-partes' },
        h('div', { class: 'panel-head' },
          h('h2', { class: 'panel-title' }, 'Músicos y partes'),
          h('span', { class: 'muted' }, 'Quién canta, quién hace los coros… se ve en todos los proyectos')),
        musiciansEl,
        h('div', { class: 'parts-list-head muted' }, 'Partes'),
        partListEl),
      existing && h('section', { class: 'panel clips-panel step-audios' },
        h('div', { class: 'panel-head' },
          h('h2', { class: 'panel-title' }, 'Audios del tema'),
          h('span', { class: 'muted' }, 'Se guardan solos al terminar de grabar')),
        clipList),
      h('div', { class: 'step-nav' }, prevBtn, h('span', { class: 'step-nav-gap' }), nextBtn, finishBtn)),
  );
  setStep(step);
  // La barra de la hoja queda pegada justo debajo de la barra de arriba (su alto cambia según el equipo).
  const topbarEl = root.querySelector('.topbar');
  const topbarResize = new ResizeObserver(() => stepped.style.setProperty('--topbar-h', `${topbarEl.offsetHeight}px`));
  topbarResize.observe(topbarEl);
  for (const input of [key, duration]) input.addEventListener('input', paintSteps);
  paintLive();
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
      topbarResize.disconnect();
      sheetSelection.stop();
      stopPlayback();
      // Audios de un tema nuevo que nunca se guardó: no dejar huérfanos.
      if (!existing && !savedOnce) clips.discardForSong(song.id).catch(() => {});
    },
  };
}

function append(el, ...children) { el.append(...children.filter((c) => c != null && c !== false)); return el; }

/** "3:30" → 210 segundos; "3" → 180. Vacío → 0 (sin tiempo). Inválido → null. */
export function parseDuration(value) {
  const v = String(value ?? '').trim().replace(/[.,']/g, ':');
  if (!v) return 0;
  const m = /^(\d{1,2})(?::([0-5]?\d))?$/.exec(v);
  if (!m) return null;
  const total = Number(m[1]) * 60 + Number(m[2] || 0);
  return total > 0 && total <= 3600 ? total : null;
}
