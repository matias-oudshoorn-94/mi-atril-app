import { h, icon, iconButton, toast, confirmDialog, debounce } from '../ui.js';
import { songs, annotations } from '../db.js';
import { transposeChord, isChord, longestLine, normalizeText } from '../chords.js';
import { renderSheet, fitFontSize, monoCharRatio } from '../sheet.js';
import { createInkLayer, PEN_COLORS, HL_COLORS, PEN_SIZES } from '../ink.js';

const THEME_KEY = 'mi-atril:theme';
const INK_PREFS_KEY = 'mi-atril:ink';
const TOOLBAR_HIDE_MS = 3500;
const LAYER = 'personal';

const COLOR_NAMES = {
  ink: 'Tinta', '#c0392b': 'Rojo', '#0f766e': 'Verde petróleo', '#1d4ed8': 'Azul', '#7e22ce': 'Violeta', '#c2410c': 'Naranja',
  '#facc15': 'Amarillo', '#4ade80': 'Verde', '#f472b6': 'Rosa', '#38bdf8': 'Celeste', '#fb923c': 'Naranja',
};

const withColor = (c, el) => { if (c !== 'ink') el.style.backgroundColor = c; return el; };

function loadInkPrefs() {
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem(INK_PREFS_KEY)) || {}; } catch { /* prefs corruptas */ }
  return {
    tool: ['pen', 'hl', 'eraser'].includes(saved.tool) ? saved.tool : 'pen',
    penColor: PEN_COLORS.includes(saved.penColor) ? saved.penColor : PEN_COLORS[0],
    hlColor: HL_COLORS.includes(saved.hlColor) ? saved.hlColor : HL_COLORS[0],
    penSize: PEN_SIZES[saved.penSize] ? saved.penSize : 'medio',
    finger: saved.finger === true,
    hinted: saved.hinted === true,
  };
}

export default async function reader(root, { id }) {
  const song = await songs.get(id);
  if (!song) { toast('Ese tema no existe.'); location.replace('#/'); return; }
  const saved = await annotations.get(song.id, LAYER);

  const view = { fontSize: null, columns: 1, transpose: 0, ...song.view };
  const lines = normalizeText(song.content).split('\n');
  let theme = localStorage.getItem(THEME_KEY) || 'paper';
  let annotating = false;
  const inkPrefs = loadInkPrefs();

  const body = h('div', { class: 'sheet-body' });
  const surface = h('div', { class: 'sheet-canvas' }, body);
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
  const saveInk = debounce((strokes) => annotations.put({ songId: song.id, layer: LAYER, strokes }).catch(() => toast('No se pudieron guardar las anotaciones.')), 500);
  let inkDirty = false;
  const ink = createInkLayer(surface, {
    getEm: () => currentSize,
    getLines: () => lines,
    onChange: (strokes) => { inkDirty = true; saveInk(strokes); updateHistoryButtons(); },
  });

  // ── Barra superior (se oculta sola para no tapar la letra) ──
  const columnsBtn = iconButton('columns', 'Columnas', () => { view.columns = view.columns === 1 ? 2 : 1; persist(); layout(); });
  const themeBtn = iconButton('moon', 'Tema claro u oscuro', () => { theme = theme === 'paper' ? 'stage' : 'paper'; localStorage.setItem(THEME_KEY, theme); applyTheme(); });
  const canFullscreen = !!(document.documentElement.requestFullscreen || document.documentElement.webkitRequestFullscreen);

  const toolbar = h('header', { class: 'reader-toolbar' },
    h('a', { class: 'icon-btn', href: '#/', 'aria-label': 'Volver a mis temas', title: 'Volver' }, icon('back')),
    h('span', { class: 'reader-toolbar-title' }, song.title),
    h('div', { class: 'reader-controls' },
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
        h('a', { class: 'icon-btn', href: `#/tema/${song.id}/editar`, 'aria-label': 'Editar letra', title: 'Editar letra' }, icon('doc'))),
      h('button', { type: 'button', class: 'btn btn-red btn-sm annotate-btn', onclick: () => setAnnotating(true) }, icon('draw', 18), h('span', { class: 'hide-sm' }, 'Anotar'))),
  );

  // ── Paleta de anotación ──
  const toolButtons = {};
  const toolBtn = (tool, iconName, label) => (toolButtons[tool] = h('button', {
    type: 'button', class: 'icon-btn tool-btn', 'aria-label': label, title: label,
    onclick: () => selectTool(tool),
  }, icon(iconName)));
  const swatches = h('div', { class: 'swatches', role: 'radiogroup', 'aria-label': 'Color' });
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
      toolBtn('eraser', 'eraser', 'Borrador')),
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
    swatches.hidden = inkPrefs.tool === 'eraser';
    sizes.hidden = inkPrefs.tool !== 'pen';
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
    body.replaceChildren(...renderSheet(song.content, { transpose: view.transpose }));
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
    if (document.fullscreenElement || document.webkitFullscreenElement) (document.exitFullscreen || document.webkitExitFullscreen).call(document);
    else (el.requestFullscreen || el.webkitRequestFullscreen).call(el);
  }

  let saveTimer;
  function persist() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => { saveTimer = null; songs.put({ ...song, view: { ...view } }).catch(() => {}); }, 400);
  }

  // ── Pantalla siempre encendida mientras se lee ──
  let wakeLock = null;
  async function keepAwake() {
    try { if ('wakeLock' in navigator && document.visibilityState === 'visible') wakeLock = await navigator.wakeLock.request('screen'); } catch { /* sin soporte */ }
  }
  const onVisibility = () => { if (document.visibilityState === 'visible') keepAwake(); };
  document.addEventListener('visibilitychange', onVisibility);
  keepAwake();

  const resizeObserver = new ResizeObserver(() => layout());

  applyTheme();
  draw();
  layout();
  ink.setStrokes(saved.strokes || []);
  resizeObserver.observe(body);
  showToolbar();

  return {
    cleanup() {
      clearTimeout(hideTimer);
      resizeObserver.disconnect();
      document.removeEventListener('visibilitychange', onVisibility);
      wakeLock?.release().catch(() => {});
      document.body.classList.remove('is-reading');
      if (saveTimer) { clearTimeout(saveTimer); songs.put({ ...song, view: { ...view } }).catch(() => {}); }
      if (inkDirty) annotations.put({ songId: song.id, layer: LAYER, strokes: ink.strokes }).catch(() => {});
    },
  };
}
