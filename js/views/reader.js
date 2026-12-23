import { h, icon, iconButton, toast, confirmDialog, debounce, avatar } from '../ui.js';
import { songs, annotations, projects, clips } from '../db.js';
import { transposeChord, isChord, longestLine, normalizeText, classifyLine } from '../chords.js';
import { renderParts, partDialog, resolveLine, expandRange, stanzaRange } from '../parts.js';
import { renderSheet, fitFontSize, monoCharRatio } from '../sheet.js';
import { createInkLayer, PEN_COLORS, HL_COLORS, PEN_SIZES } from '../ink.js';
import { playButton, stopPlayback, formatTime } from '../audio.js';
import { voiceSupported, createMatcher, createListener } from '../follow.js';
import { isNative } from '../env.js';

const THEME_KEY = 'mi-atril:theme';
const INK_PREFS_KEY = 'mi-atril:ink';
const TOOLBAR_HIDE_MS = 3500;

const COLOR_NAMES = {
  ink: 'Tinta', '#c0392b': 'Rojo', '#0f766e': 'Verde petróleo', '#1d4ed8': 'Azul', '#7e22ce': 'Violeta', '#c2410c': 'Naranja',
  '#facc15': 'Amarillo', '#4ade80': 'Verde', '#f472b6': 'Rosa', '#38bdf8': 'Celeste', '#fb923c': 'Naranja',
};

const withColor = (c, el) => { if (c !== 'ink') el.style.backgroundColor = c; return el; };

function navButton(iconName, label, href) {
  return href
    ? h('a', { class: 'icon-btn', href, 'aria-label': label, title: label }, icon(iconName))
    : h('button', { type: 'button', class: 'icon-btn', 'aria-label': label, title: label, disabled: true }, icon(iconName));
}

function loadInkPrefs() {
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem(INK_PREFS_KEY)) || {}; } catch { /* prefs corruptas */ }
  return {
    tool: ['pen', 'hl', 'eraser', 'part'].includes(saved.tool) ? saved.tool : 'pen',
    penColor: PEN_COLORS.includes(saved.penColor) ? saved.penColor : PEN_COLORS[0],
    hlColor: HL_COLORS.includes(saved.hlColor) ? saved.hlColor : HL_COLORS[0],
    penSize: PEN_SIZES[saved.penSize] ? saved.penSize : 'medio',
    finger: saved.finger === true,
    hinted: saved.hinted === true,
  };
}

export default async function reader(root, { id, projectId }) {
  const song = await songs.get(id);
  if (!song) { toast('Ese tema no existe.'); location.replace('#/'); return; }
  if (song.deletedAt) { toast('Ese tema está en la papelera.'); location.replace('#/papelera'); return; }

  // ── Contexto de proyecto: lista de temas, músicos y su capa de anotaciones ──
  const project = projectId ? await projects.get(projectId) : null;
  if (projectId && (!project || !project.songIds.includes(id))) { toast('Ese tema no está en el proyecto.'); location.replace(projectId ? `#/proyecto/${projectId}` : '#/'); return; }
  const LAYER = project ? project.id : 'personal';
  const musicians = project?.musicians ?? [];
  const musicianById = new Map(musicians.map((m) => [m.id, m]));
  const setIds = project ? (await Promise.all(project.songIds.map((sid) => songs.get(sid)))).filter((s) => s && !s.deletedAt).map((s) => s.id) : [];
  const position = setIds.indexOf(song.id);
  const songHref = (sid) => `#/proyecto/${project.id}/tema/${sid}`;
  const prevHref = position > 0 ? songHref(setIds[position - 1]) : null;
  const nextHref = position >= 0 && position < setIds.length - 1 ? songHref(setIds[position + 1]) : null;

  // "Ver: Todos / Solo Juan" y "Marcando como: Juan", recordados por proyecto en este dispositivo.
  const filterKey = project && `mi-atril:filter:${project.id}`;
  const whoKey = project && `mi-atril:who:${project.id}`;
  let filter = project && musicianById.has(localStorage.getItem(filterKey)) ? localStorage.getItem(filterKey) : 'all';
  let who = project && musicianById.has(localStorage.getItem(whoKey)) ? localStorage.getItem(whoKey) : null;

  let saved = await annotations.get(song.id, LAYER);
  // Las marcas de la capa del proyecto son de la banda si el proyecto lo es; la personal nunca se comparte.
  const layerBand = project ? project.bandId ?? null : null;
  // Todo lo que se vio en pantalla: si desaparece, se borró acá y hay que avisarle a la banda.
  const seenStrokes = new Set((saved.strokes || []).map((s) => s.id));
  const seenParts = new Set((saved.parts || []).map((p) => p.id));

  const view = { fontSize: null, columns: 1, transpose: 0, scrollSpeed: 6, scrollMode: 'time', ...song.view };
  let songClips = await clips.forSong(song.id);
  const lines = normalizeText(song.content).split('\n');
  let theme = localStorage.getItem(THEME_KEY) || 'paper';
  let annotating = false;
  const inkPrefs = loadInkPrefs();
  if (!project && inkPrefs.tool === 'part') inkPrefs.tool = 'pen'; // "parte" solo existe en proyectos

  // Partes del tema (de la edición): se ven en todos lados. Las del proyecto, solo en el proyecto.
  const songParts = song.parts || [];
  const songMusicians = song.musicians || [];
  const hasParts = !!project || songParts.length > 0;
  const body = h('div', { class: `sheet-body${hasParts ? ' has-gutter' : ''}` });
  const partsLayer = hasParts && h('div', { class: 'parts-layer', 'aria-hidden': 'true' });
  const clipsLayer = songClips.length > 0 && h('div', { class: 'clips-layer' });
  const surface = h('div', { class: 'sheet-canvas' }, partsLayer, body, clipsLayer);
  let parts = saved.parts || [];
  const keyLabel = h('span', { class: 'transpose-label' });
  const sizeLabel = h('span', { class: 'size-label' });
  const sheet = h('article', { class: 'sheet sheet-reader' },
    h('header', { class: 'sheet-header' },
      h('h1', { class: 'sheet-title' }, song.title),
      (song.artist || song.key) && h('p', { class: 'sheet-meta' },
        song.artist, song.artist && song.key ? ' · ' : '', song.key && h('span', { class: 'sheet-key' }))),
    surface);

  // ── Tinta ──
  let currentSize = 18;
  // Trazos y partes se guardan juntos en el mismo registro de la capa.
  const writeAnnotations = () => {
    const strokes = ink.strokes;
    for (const s of strokes) seenStrokes.add(s.id);
    for (const p of parts) seenParts.add(p.id);
    const liveS = new Set(strokes.map((s) => s.id));
    const liveP = new Set(parts.map((p) => p.id));
    return annotations.put({
      songId: song.id, layer: LAYER, bandId: layerBand, strokes, parts,
      deletedStrokes: [...(saved.deletedStrokes || []), ...[...seenStrokes].filter((x) => !liveS.has(x))],
      deletedParts: [...(saved.deletedParts || []), ...[...seenParts].filter((x) => !liveP.has(x))],
    }).then((rec) => { if (rec) saved = rec; return rec; });
  };
  let editSeq = 0;
  const saveInk = debounce(() => {
    const seq = ++editSeq;
    writeAnnotations()
      .then(() => { if (seq === editSeq) inkDirty = false; })
      .catch(() => toast('No se pudieron guardar las anotaciones.'));
  }, 500);
  let inkDirty = false;
  const ink = createInkLayer(surface, {
    getEm: () => currentSize,
    getLines: () => lines,
    onChange: () => { inkDirty = true; editSeq++; saveInk(); updateHistoryButtons(); drawParts(); },
    onSelectLines: (range) => selectLines(range),
    styleFor: (stroke) => {
      const m = stroke.who && musicianById.get(stroke.who);
      // Las marcas generales (sin músico) se ven siempre; las de otro músico se ocultan al filtrar.
      const visible = filter === 'all' || !m || m.id === filter;
      return { visible, color: m ? m.color : stroke.color };
    },
  });
  ink.setWho(who);

  // ── Barra superior (se oculta sola para no tapar la letra) ──
  const columnsBtn = iconButton('columns', 'Columnas', () => { view.columns = view.columns === 1 ? 2 : 1; persist(); layout(); });
  const themeBtn = iconButton('moon', 'Tema claro u oscuro', () => { theme = theme === 'paper' ? 'stage' : 'paper'; localStorage.setItem(THEME_KEY, theme); applyTheme(); });
  // En la app nativa ya se ve a pantalla completa, y pedírselo a la vista web de iOS
  // puede cerrar la app: el botón solo aparece en el navegador, si lo soporta.
  const canFullscreen = !isNative()
    && (document.fullscreenEnabled || document.webkitFullscreenEnabled)
    && !!(document.documentElement.requestFullscreen || document.documentElement.webkitRequestFullscreen);

  const filterSelect = project && musicians.length > 0 && h('select', {
    class: 'filter-select', 'aria-label': 'Ver marcas de',
    onchange: () => {
      filter = filterSelect.value;
      localStorage.setItem(filterKey, filter);
      ink.render();
      drawParts();
    },
  },
  h('option', { value: 'all' }, 'Ver: todos'),
  musicians.map((m) => h('option', { value: m.id }, `Ver: ${m.name}`)));
  if (filterSelect) filterSelect.value = filter;

  const toolbar = h('header', { class: 'reader-toolbar' },
    h('a', { class: 'icon-btn', href: project ? `#/proyecto/${project.id}` : '#/', 'aria-label': project ? 'Volver al proyecto' : 'Volver a mis temas', title: 'Volver' }, icon('back')),
    h('span', { class: 'reader-toolbar-title' }, project ? `${position + 1}/${setIds.length} · ${song.title}` : song.title),
    h('div', { class: 'reader-controls' },
      project && h('div', { class: 'control-group', 'aria-label': 'Lista de temas' },
        navButton('prev', 'Tema anterior', prevHref),
        navButton('next', 'Tema siguiente', nextHref)),
      filterSelect,
      h('div', { class: 'control-group', 'aria-label': 'Tamaño de letra' },
        h('button', { type: 'button', class: 'icon-btn text-btn', 'aria-label': 'Achicar letra', onclick: () => resize(-2) }, 'A−'),
        h('button', { type: 'button', class: 'icon-btn', 'aria-label': 'Ajustar al ancho', title: 'Ajustar al ancho', onclick: () => { view.fontSize = null; persist(); layout(); } }, icon('fit')),
        sizeLabel,
        h('button', { type: 'button', class: 'icon-btn text-btn', 'aria-label': 'Agrandar letra', onclick: () => resize(2) }, 'A+')),
      h('div', { class: 'control-group', 'aria-label': 'Transponer' },
        h('button', { type: 'button', class: 'icon-btn text-btn', 'aria-label': 'Bajar medio tono', onclick: () => transpose(-1) }, '♭'),
        keyLabel,
        h('button', { type: 'button', class: 'icon-btn text-btn', 'aria-label': 'Subir medio tono', onclick: () => transpose(1) }, '♯')),
      h('div', { class: 'control-group' },
        columnsBtn,
        themeBtn,
        canFullscreen && iconButton('expand', 'Pantalla completa', toggleFullscreen),
        h('a', { class: 'icon-btn', href: `#/tema/${song.id}/editar`, 'aria-label': 'Editar letra', title: 'Editar letra' }, icon('doc')))),
    iconButton('autoscroll', 'Desplazamiento automático', () => toggleScrollPanel()),
    h('button', { type: 'button', class: 'btn btn-red btn-sm annotate-btn', onclick: () => setAnnotating(true) }, icon('draw', 18), h('span', { class: 'hide-sm' }, 'Anotar')),
  );

  // ── Paleta de anotación ──
  const toolButtons = {};
  const toolBtn = (tool, iconName, label) => (toolButtons[tool] = h('button', {
    type: 'button', class: 'icon-btn tool-btn', 'aria-label': label, title: label,
    onclick: () => selectTool(tool),
  }, icon(iconName)));
  const swatches = h('div', { class: 'swatches', role: 'radiogroup', 'aria-label': 'Color' });
  // En proyectos: quién marca. Con un músico elegido, el color es el suyo.
  const whoPicker = project && musicians.length > 0 && h('div', { class: 'who-picker', role: 'radiogroup', 'aria-label': 'Marcando como' });
  const sizes = h('div', { class: 'sizes', role: 'radiogroup', 'aria-label': 'Grosor' },
    Object.keys(PEN_SIZES).map((s) => h('button', {
      type: 'button', class: 'size-btn', role: 'radio', dataset: { size: s }, 'aria-label': `Trazo ${s}`, title: `Trazo ${s}`,
      onclick: () => { inkPrefs.penSize = s; ink.setPenSize(s); savePrefs(); renderPaletteState(); },
    }, h('span', { class: `size-dot size-${s}` }))));
  const undoBtn = iconButton('undo', 'Deshacer', () => ink.undo());
  const redoBtn = iconButton('redo', 'Rehacer', () => ink.redo());
  const fingerBtn = iconButton('hand', 'Dibujar con el dedo', () => {
    inkPrefs.finger = !inkPrefs.finger;
    ink.setFingerDraws(inkPrefs.finger);
    savePrefs();
    renderPaletteState();
    toast(inkPrefs.finger ? 'Ahora el dedo dibuja. Para scrollear, desactivalo.' : 'El dedo vuelve a scrollear; dibujá con el Pencil.');
  });
  const clearBtn = iconButton('trash', 'Borrar todas las anotaciones', async () => {
    if (!ink.strokes.length) return;
    if (await confirmDialog('¿Borrar todas las anotaciones de este tema?', { ok: 'Borrar todo', danger: true })) ink.clear();
  }, 'icon-btn-danger');

  const palette = h('div', { class: 'ink-palette', role: 'toolbar', 'aria-label': 'Herramientas de anotación' },
    h('div', { class: 'palette-group' },
      toolBtn('pen', 'draw', 'Lapicera'),
      toolBtn('hl', 'highlighter', 'Resaltador'),
      toolBtn('eraser', 'eraser', 'Borrador'),
      project && toolBtn('part', 'tag', 'Asignar parte (coro, solo…)')),
    whoPicker && h('div', { class: 'palette-group palette-style' }, whoPicker),
    h('div', { class: 'palette-group palette-style' }, swatches, sizes),
    h('div', { class: 'palette-group' }, undoBtn, redoBtn, fingerBtn, clearBtn),
    h('button', { type: 'button', class: 'btn btn-teal btn-sm', onclick: () => setAnnotating(false) }, icon('check', 18), 'Listo'));

  function selectTool(tool) {
    inkPrefs.tool = tool;
    ink.setTool(tool);
    savePrefs();
    renderPaletteState();
  }

  function renderPaletteState() {
    for (const [t, btn] of Object.entries(toolButtons)) btn.setAttribute('aria-pressed', String(t === inkPrefs.tool));
    const isHl = inkPrefs.tool === 'hl';
    const colors = isHl ? HL_COLORS : PEN_COLORS;
    const selected = isHl ? inkPrefs.hlColor : inkPrefs.penColor;
    swatches.hidden = inkPrefs.tool === 'eraser' || inkPrefs.tool === 'part' || !!who;
    sizes.hidden = inkPrefs.tool !== 'pen';
    if (whoPicker) {
      const option = (m) => h('button', {
        type: 'button', role: 'radio', class: 'who-btn', 'aria-checked': String((m?.id ?? null) === who),
        'aria-label': m ? `Marcar como ${m.name}` : 'Marca general', title: m ? m.name : 'General',
        onclick: () => {
          who = m?.id ?? null;
          ink.setWho(who);
          if (who) localStorage.setItem(whoKey, who); else localStorage.removeItem(whoKey);
          renderPaletteState();
        },
      }, m ? avatar(m, 'sm') : h('span', { class: 'avatar avatar-sm avatar-general' }, 'Gral'));
      whoPicker.replaceChildren(option(null), ...musicians.map(option));
      whoPicker.parentElement.hidden = inkPrefs.tool === 'eraser' || inkPrefs.tool === 'part';
    }
    swatches.replaceChildren(...colors.map((c) => withColor(c, h('button', {
      type: 'button', role: 'radio', class: `swatch${c === 'ink' ? ' swatch-ink' : ''}${isHl ? ' swatch-hl' : ''}`,
      'aria-checked': String(c === selected), 'aria-label': COLOR_NAMES[c] || c, title: COLOR_NAMES[c] || c,
      dataset: { color: c },
      onclick: () => {
        if (isHl) { inkPrefs.hlColor = c; ink.setHlColor(c); } else { inkPrefs.penColor = c; ink.setPenColor(c); }
        savePrefs();
        renderPaletteState();
      },
    }))));
    for (const btn of sizes.children) btn.setAttribute('aria-checked', String(btn.dataset.size === inkPrefs.penSize));
    fingerBtn.setAttribute('aria-pressed', String(inkPrefs.finger));
    updateHistoryButtons();
  }
  function updateHistoryButtons() {
    undoBtn.disabled = !ink.canUndo;
    redoBtn.disabled = !ink.canRedo;
  }
  const savePrefs = () => localStorage.setItem(INK_PREFS_KEY, JSON.stringify(inkPrefs));

  function setAnnotating(on) {
    annotating = on;
    stage.classList.toggle('annotating', on);
    ink.setEnabled(on);
    if (on) {
      clearTimeout(hideTimer);
      stage.classList.add('toolbar-hidden');
      renderPaletteState();
      if (!inkPrefs.hinted) {
        toast('Anotá con el Apple Pencil. Con el dedo seguís scrolleando.');
        inkPrefs.hinted = true;
        savePrefs();
      }
    } else {
      showToolbar();
    }
  }

  ink.setTool(inkPrefs.tool);
  ink.setPenColor(inkPrefs.penColor);
  ink.setHlColor(inkPrefs.hlColor);
  ink.setPenSize(inkPrefs.penSize);
  ink.setFingerDraws(inkPrefs.finger);

  const stage = h('div', { class: 'reader' }, toolbar, sheet, palette);
  root.append(stage);
  document.body.classList.add('is-reading');

  let hideTimer;
  function showToolbar() {
    if (annotating) return;
    stage.classList.remove('toolbar-hidden');
    clearTimeout(hideTimer);
    hideTimer = setTimeout(() => stage.classList.add('toolbar-hidden'), TOOLBAR_HIDE_MS);
  }
  // Un toque en la hoja muestra/oculta la barra (scrollear no cuenta como toque).
  sheet.addEventListener('click', () => {
    if (annotating) return;
    if (stage.classList.contains('toolbar-hidden')) showToolbar();
    else { clearTimeout(hideTimer); stage.classList.add('toolbar-hidden'); }
  });
  toolbar.addEventListener('pointerdown', showToolbar);

  // ── Render y layout ──
  function draw() {
    body.replaceChildren(...renderSheet(song.content, { transpose: view.transpose, marks: song.marks || [] }));
    const key = song.key && isChord(song.key) ? transposeChord(song.key, view.transpose) : song.key;
    const keyEl = sheet.querySelector('.sheet-key');
    if (keyEl) keyEl.textContent = `Tono: ${key}`;
    const t = view.transpose;
    keyLabel.textContent = t === 0 ? (song.key ? key : 'Tono') : `${t > 0 ? '+' : ''}${t}${song.key && isChord(song.key) ? ` · ${key}` : ''}`;
  }

  function columnWidth() {
    const gap = parseFloat(getComputedStyle(body).columnGap) || 0;
    return (body.clientWidth - gap * (view.columns - 1)) / view.columns;
  }
  function layout() {
    body.dataset.columns = String(view.columns);
    columnsBtn.replaceChildren(icon(view.columns === 1 ? 'columns' : 'single'));
    columnsBtn.setAttribute('aria-label', view.columns === 1 ? 'Ver en dos columnas' : 'Ver en una columna');
    const width = columnWidth();
    const fitted = fitFontSize(song.content, width, { max: 34 });
    currentSize = view.fontSize ?? fitted;
    sheet.style.setProperty('--sheet-font', `${currentSize}px`);
    // Si la línea más larga no entra (letra agrandada a mano), se corta la línea.
    body.classList.toggle('wrap', longestLine(song.content) * monoCharRatio() * currentSize > width);
    sizeLabel.textContent = view.fontSize == null ? 'Auto' : `${currentSize}`;
    ink.render();
    drawParts();
    drawClips();
  }

  // ── Audios grabados en el editor: ▶ al lado de su parte ──
  function drawClips() {
    if (!clipsLayer) return;
    // Los audios que empiezan en la misma línea van juntos, uno al lado del otro.
    const stacks = new Map();
    for (const c of songClips) {
      const from = resolveLine(c.from, c.fromText, lines);
      const box = ink.boxes.get(from) || [...ink.boxes.values()].find((b) => b.i >= from);
      if (!box) continue;
      let stack = stacks.get(box);
      if (!stack) {
        stack = h('div', { class: 'clip-stack' });
        Object.assign(stack.style, { left: `${box.x + box.w}px`, top: `${box.y}px` });
        stacks.set(box, stack);
      }
      stack.append(playButton(c, { compact: true, onLongPress: deleteClip }));
    }
    clipsLayer.replaceChildren(...stacks.values());
  }

  async function deleteClip(clip) {
    const msg = song.bandId
      ? `¿Borrar el audio “${clip.label}”? Se borra para toda la banda.`
      : `¿Borrar el audio “${clip.label}”?`;
    if (!(await confirmDialog(msg, { ok: 'Borrar', danger: true }))) return;
    stopPlayback();
    await clips.delete(clip.id);
    songClips = songClips.filter((c) => c.id !== clip.id);
    drawClips();
    toast(`Audio “${clip.label}” borrado.`);
  }

  // ── Partes (coros, solos…) ──
  function drawParts() {
    if (!partsLayer) return;
    // "Ver: Ana" del proyecto también destaca a Ana en las partes del tema (se compara por nombre).
    const sameName = (a, b) => a && b && a.trim().toLowerCase() === b.trim().toLowerCase();
    const fromSong = songParts.map((p) => ({
      ...p,
      alsoMatches: musicians.filter((pm) => p.who.some((id) => sameName(songMusicians.find((sm) => sm.id === id)?.name, pm.name))).map((pm) => pm.id),
    }));
    const allMusicians = new Map([...songMusicians.map((m) => [m.id, m]), ...musicianById]);
    renderParts(partsLayer, [...fromSong, ...parts], { boxes: ink.boxes, lines, musicianById: allMusicians, filter, em: currentSize });
  }
  function partRange(p) {
    const from = resolveLine(p.from, p.fromText, lines);
    return { from, to: Math.max(from, resolveLine(p.to, p.toText, lines)) };
  }
  function previewOf(from, to) {
    const lyric = lines.slice(from, to + 1).filter((l) => classifyLine(l) === 'lyric').map((l) => l.trim());
    if (!lyric.length) return null;
    return lyric.length > 2 ? `${lyric[0]} / ${lyric[1]} …` : lyric.join(' / ');
  }
  function savePartsNow() {
    inkDirty = true;
    editSeq++;
    saveInk();
    drawParts();
  }
  async function editPart(part) {
    const { from, to } = partRange(part);
    const result = await partDialog({ musicians, part, preview: previewOf(from, to) });
    if (result === 'delete') parts = parts.filter((p) => p.id !== part.id);
    else if (result) parts = parts.map((p) => (p.id === part.id ? { ...p, ...result, updatedAt: Date.now() } : p));
    else return;
    savePartsNow();
  }
  async function selectLines({ from, to, tap }) {
    if (!musicians.length) { toast('Agregá músicos al proyecto para asignarles partes.'); return; }
    if (tap) {
      // Tocar una parte existente la edita; tocar otra línea elige su estrofa.
      const hit = parts.find((p) => { const r = partRange(p); return from >= r.from && from <= r.to; });
      if (hit) { editPart(hit); return; }
      ({ from, to } = stanzaRange(body, from));
    } else {
      ({ from, to } = expandRange(body, from, to));
    }
    const initialWho = who ? [who] : filter !== 'all' ? [filter] : [];
    const result = await partDialog({ musicians, preview: previewOf(from, to), initialWho });
    if (!result || result === 'delete') return;
    parts = [...parts, { id: crypto.randomUUID(), from, to, fromText: lines[from] ?? '', toText: lines[to] ?? '', ...result, updatedAt: Date.now() }];
    savePartsNow();
    toast(`${result.label} asignado.`);
  }

  function resize(delta) {
    view.fontSize = Math.min(64, Math.max(10, currentSize + delta));
    persist();
    layout();
  }
  function transpose(delta) {
    view.transpose = ((view.transpose + delta + 17) % 12) - 5; // rango -5..+6
    persist();
    draw();
    layout();
  }
  function applyTheme() {
    sheet.classList.toggle('theme-paper', theme === 'paper');
    sheet.classList.toggle('theme-stage', theme === 'stage');
    stage.dataset.theme = theme;
    themeBtn.replaceChildren(icon(theme === 'paper' ? 'moon' : 'sun'));
  }
  function toggleFullscreen() {
    const el = document.documentElement;
    try {
      const r = document.fullscreenElement || document.webkitFullscreenElement
        ? (document.exitFullscreen || document.webkitExitFullscreen).call(document)
        : (el.requestFullscreen || el.webkitRequestFullscreen).call(el);
      r?.catch?.(() => toast('Este navegador no permite pantalla completa.'));
    } catch {
      toast('Este navegador no permite pantalla completa.');
    }
  }

  let saveTimer;
  // La vista (tamaño, columnas, tono) es de este dispositivo: no se sincroniza.
  // Se relee el tema por si llegó una versión nueva de la banda mientras tanto.
  const saveView = () => songs.get(song.id)
    .then((cur) => cur && songs.put({ ...cur, view: { ...view } }, { local: true }))
    .catch(() => {});
  function persist() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => { saveTimer = null; saveView(); }, 400);
  }

  // ── Desplazamiento automático: en el tiempo del tema, por velocidad o siguiendo la voz ──
  // Con tiempo (ej. 3:30) la hoja entera se recorre en ese tiempo, a ritmo parejo.
  let duration = song.duration || 0;
  let scrolling = false;
  let scrollRaf = 0;
  let lastT = 0;
  let carry = 0;
  const playBtn = h('button', { type: 'button', class: 'icon-btn scroll-play', 'aria-label': 'Empezar a desplazar', onclick: () => setScrolling(!scrolling) }, icon('play'));
  const speedLabel = h('span', { class: 'speed-label' });
  const timeLabel = h('span', { class: 'speed-label time-label' });
  const modeBtn = (mode, label) => h('button', { type: 'button', class: 'mode-btn', 'aria-pressed': 'false', dataset: { mode }, onclick: () => setMode(mode) }, label);
  const modeSwitch = h('div', { class: 'mode-switch', role: 'group', 'aria-label': 'Desplazar según' }, modeBtn('time', 'Tiempo'), modeBtn('speed', 'Velocidad'));
  const speedGroup = h('div', { class: 'control-group' },
    h('button', { type: 'button', class: 'icon-btn text-btn', 'aria-label': 'Más lento', onclick: () => setSpeed(view.scrollSpeed - 1) }, '−'),
    speedLabel,
    h('button', { type: 'button', class: 'icon-btn text-btn', 'aria-label': 'Más rápido', onclick: () => setSpeed(view.scrollSpeed + 1) }, '+'));
  const timeGroup = h('div', { class: 'control-group' },
    h('button', { type: 'button', class: 'icon-btn text-btn', 'aria-label': 'Menos tiempo (5 segundos)', onclick: () => setDuration(duration - 5) }, '−'),
    timeLabel,
    h('button', { type: 'button', class: 'icon-btn text-btn', 'aria-label': 'Más tiempo (5 segundos)', onclick: () => setDuration(duration + 5) }, '+'));
  const voiceBtn = voiceSupported() && h('button', {
    type: 'button', class: 'btn btn-ghost btn-sm voice-btn', 'aria-pressed': 'false',
    title: 'Experimental: la hoja sigue lo que cantás', onclick: () => setVoice(!listener.active),
  }, icon('mic', 16), 'Seguir mi voz');
  const scrollPanel = h('div', { class: 'scroll-panel', hidden: true, role: 'toolbar', 'aria-label': 'Desplazamiento automático' },
    playBtn,
    modeSwitch,
    timeGroup,
    speedGroup,
    voiceBtn,
    iconButton('close', 'Cerrar', () => { setScrolling(false); setVoice(false); scrollPanel.hidden = true; }));

  function setSpeed(level) {
    view.scrollSpeed = Math.min(20, Math.max(1, level));
    speedLabel.textContent = `Velocidad ${view.scrollSpeed}`;
    persist();
  }
  const maxScroll = () => Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
  const timeMode = () => view.scrollMode === 'time' && duration > 0;
  function setMode(mode, { save = true } = {}) {
    if (save) view.scrollMode = mode;
    if (mode === 'time' && !duration) setDuration(180, { quiet: true }); // sin tiempo cargado: arranca en 3:00
    for (const b of modeSwitch.children) b.setAttribute('aria-pressed', String(b.dataset.mode === mode));
    timeGroup.hidden = mode !== 'time';
    speedGroup.hidden = mode === 'time';
    paintTime();
    if (save) persist();
  }
  // Lo que falta, al ritmo del tema: se ve cuánto queda mientras se desplaza.
  function paintTime() {
    if (!duration) { timeLabel.textContent = 'Sin tiempo'; return; }
    const left = Math.round(duration * (1 - Math.min(1, window.scrollY / maxScroll())));
    timeLabel.textContent = scrolling || window.scrollY > 2 ? `${formatTime(left)} de ${formatTime(duration)}` : `Tiempo ${formatTime(duration)}`;
  }
  // El tiempo es del tema (lo ve toda la banda): se guarda con él, sin apurar.
  let durationTimer;
  function setDuration(seconds, { quiet = false } = {}) {
    duration = Math.min(3600, Math.max(5, Math.round(seconds)));
    paintTime();
    clearTimeout(durationTimer);
    durationTimer = setTimeout(() => songs.get(song.id)
      .then((cur) => cur && cur.duration !== duration && songs.put({ ...cur, duration, updatedAt: Date.now() }))
      .catch(() => {}), quiet ? 0 : 800);
  }
  function toggleScrollPanel() {
    scrollPanel.hidden = !scrollPanel.hidden;
    if (scrollPanel.hidden) { setScrolling(false); setVoice(false); }
  }
  function frame(t) {
    if (!scrolling) return;
    const dt = Math.min(0.1, (t - (lastT || t)) / 1000);
    lastT = t;
    // Con tiempo: la hoja entera en la duración del tema. Si no, velocidad 1..20 →
    // 0.06..1.2 líneas de letra por segundo, proporcional al tamaño.
    carry += timeMode() ? (maxScroll() / duration) * dt : view.scrollSpeed * 0.06 * currentSize * dt;
    const step = Math.floor(carry);
    if (step >= 1) { window.scrollBy(0, step); carry -= step; }
    const atBottom = window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 2;
    if (timeMode()) paintTime();
    if (atBottom) { setScrolling(false); return; }
    scrollRaf = requestAnimationFrame(frame);
  }
  function setScrolling(on) {
    scrolling = on;
    cancelAnimationFrame(scrollRaf);
    playBtn.replaceChildren(icon(on ? 'pause' : 'play'));
    playBtn.setAttribute('aria-label', on ? 'Pausar' : 'Empezar a desplazar');
    paintTime();
    if (on) {
      if (listener.active) setVoice(false);
      // Al final de la hoja, darle play vuelve a empezar desde arriba.
      if (window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 2) window.scrollTo(0, 0);
      lastT = 0;
      carry = 0;
      scrollRaf = requestAnimationFrame(frame);
    }
  }

  const matcher = createMatcher(lines);
  let currentLineEl = null;
  function followLine(i) {
    const el = body.querySelector(`.ln[data-i="${i}"]`);
    if (!el) return;
    currentLineEl?.classList.remove('is-current');
    el.classList.add('is-current');
    currentLineEl = el;
    // La línea que se canta queda en el tercio superior de la pantalla.
    const anchor = el.closest('.pair') || el;
    const top = anchor.getBoundingClientRect().top + window.scrollY - window.innerHeight * 0.28;
    if (Math.abs(top - window.scrollY) > currentSize) window.scrollTo({ top, behavior: 'smooth' });
  }
  const listener = createListener({
    lang: /^es/i.test(navigator.language) ? navigator.language : 'es-AR',
    onHeard: (text) => { const i = matcher.update(text); if (i != null) followLine(i); },
    onState: (state) => {
      if (state === 'denied') { toast('Sin permiso para el micrófono o el reconocimiento de voz. Activalo en Ajustes → Mi Atril.'); paintVoice(false); }
      if (state === 'error') { toast('El reconocimiento de voz no está disponible ahora (¿sin internet?).'); paintVoice(false); }
    },
  });
  function paintVoice(on) {
    if (!voiceBtn) return;
    voiceBtn.setAttribute('aria-pressed', String(on));
    voiceBtn.classList.toggle('is-listening', on);
  }
  function setVoice(on) {
    if (!voiceBtn) return;
    if (on) {
      if (!matcher.size) { toast('Este tema no tiene letra para seguir.'); return; }
      setScrolling(false);
      // Arranca desde lo que se ve en pantalla.
      const visible = [...ink.boxes.values()].find((b) => b.y + surface.getBoundingClientRect().top >= window.innerHeight * 0.2);
      matcher.seek(visible ? visible.i : 0);
      listener.start();
      toast('Escuchando… cantá y la hoja te sigue. (Experimental)');
    } else {
      listener.stop();
      currentLineEl?.classList.remove('is-current');
    }
    paintVoice(on && listener.active);
  }
  // Si el músico scrollea a mano mientras se sigue la voz, se reubica ahí.
  const onManualScroll = debounce(() => {
    if (!listener.active) return;
    const visible = [...ink.boxes.values()].find((b) => b.y + surface.getBoundingClientRect().top >= window.innerHeight * 0.2);
    if (visible) matcher.seek(visible.i);
  }, 500);
  window.addEventListener('touchend', onManualScroll, { passive: true });
  window.addEventListener('wheel', onManualScroll, { passive: true });
  setSpeed(view.scrollSpeed);
  // Sin tiempo cargado arranca por velocidad (sin cambiar la preferencia guardada).
  setMode(duration ? view.scrollMode : 'speed', { save: false });
  stage.append(scrollPanel);

  // ── Pantalla siempre encendida mientras se lee ──
  let wakeLock = null;
  async function keepAwake() {
    try { if ('wakeLock' in navigator && document.visibilityState === 'visible') wakeLock = await navigator.wakeLock.request('screen'); } catch { /* sin soporte */ }
  }
  const onVisibility = () => { if (document.visibilityState === 'visible') keepAwake(); };
  document.addEventListener('visibilitychange', onVisibility);
  keepAwake();

  // ── Teclado y pedaleras Bluetooth (envían flechas o Re Pág / Av Pág) ──
  function onKey(e) {
    if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.target instanceof HTMLElement && e.target.closest('input, textarea, select, dialog')) return;
    const page = () => Math.round(window.innerHeight * 0.8);
    const atBottom = window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 4;
    switch (e.key) {
      case 'PageDown': case ' ': case 'ArrowDown':
        e.preventDefault();
        // Al final de la hoja, la pedalera pasa al tema siguiente del proyecto.
        if (atBottom && nextHref && e.key !== 'ArrowDown') location.hash = nextHref;
        else window.scrollBy({ top: e.key === 'ArrowDown' ? 80 : page(), behavior: 'smooth' });
        break;
      case 'PageUp': case 'ArrowUp':
        e.preventDefault();
        window.scrollBy({ top: e.key === 'ArrowUp' ? -80 : -page(), behavior: 'smooth' });
        break;
      case 'ArrowRight': if (nextHref) { e.preventDefault(); location.hash = nextHref; } break;
      case 'ArrowLeft': if (prevHref) { e.preventDefault(); location.hash = prevHref; } break;
      case 'Escape': if (annotating) setAnnotating(false); break;
      case 'Enter': case 'p': case 'P':
        // Muchas pedaleras tienen un botón que manda Enter: arranca/pausa el desplazamiento.
        e.preventDefault();
        scrollPanel.hidden = false;
        setScrolling(!scrolling);
        break;
      default:
    }
  }
  document.addEventListener('keydown', onKey);

  const resizeObserver = new ResizeObserver(() => layout());

  applyTheme();
  draw();
  layout();
  ink.setStrokes(saved.strokes || []);
  resizeObserver.observe(body);
  showToolbar();

  // ── Cambios que llegan de la banda ──
  async function onRemote(changed) {
    if (song.bandId && changed.has('band:' + song.bandId)) { location.replace('#/'); return null; } // me sacaron de la banda
    if (changed.has(`song:${song.id}`)) {
      const fresh = await songs.get(song.id);
      if (!fresh || fresh.deletedAt) { toast(fresh ? 'Mandaron este tema a la papelera.' : 'Este tema se borró en la banda.'); location.replace(project ? `#/proyecto/${project.id}` : '#/'); return null; }
      // Se vuelve a abrir el tema con la letra nueva, salvo que esté marcando o desplazándose.
      if (!annotating && !scrolling) return 'rerender';
    }
    if (changed.has(`annotation:${song.id}:${LAYER}`) && !annotating && !inkDirty) {
      saved = await annotations.get(song.id, LAYER);
      for (const st of saved.strokes || []) seenStrokes.add(st.id);
      for (const p of saved.parts || []) seenParts.add(p.id);
      parts = saved.parts || [];
      ink.setStrokes(saved.strokes || []);
      updateHistoryButtons();
      drawParts();
    }
    return null;
  }

  return {
    onRemote,
    cleanup() {
      clearTimeout(hideTimer);
      resizeObserver.disconnect();
      document.removeEventListener('visibilitychange', onVisibility);
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('touchend', onManualScroll);
      window.removeEventListener('wheel', onManualScroll);
      setScrolling(false);
      listener.stop();
      stopPlayback();
      wakeLock?.release().catch(() => {});
      document.body.classList.remove('is-reading');
      if (saveTimer) { clearTimeout(saveTimer); saveView(); }
      if (inkDirty) writeAnnotations().catch(() => {});
    },
  };
}
