import { h, icon, iconButton, toast } from '../ui.js';
import { songs } from '../db.js';
import { transposeChord, isChord, longestLine } from '../chords.js';
import { renderSheet, fitFontSize, monoCharRatio } from '../sheet.js';

const THEME_KEY = 'mi-atril:theme';
const TOOLBAR_HIDE_MS = 3500;

export default async function reader(root, { id }) {
  const song = await songs.get(id);
  if (!song) { toast('Ese tema no existe.'); location.replace('#/'); return; }

  const view = { fontSize: null, columns: 1, transpose: 0, ...song.view };
  let theme = localStorage.getItem(THEME_KEY) || 'paper';

  const body = h('div', { class: 'sheet-body' });
  const keyLabel = h('span', { class: 'transpose-label' });
  const sizeLabel = h('span', { class: 'size-label' });
  const sheet = h('article', { class: 'sheet sheet-reader' },
    h('header', { class: 'sheet-header' },
      h('h1', { class: 'sheet-title' }, song.title),
      (song.artist || song.key) && h('p', { class: 'sheet-meta' },
        song.artist, song.artist && song.key ? ' · ' : '', song.key && h('span', { class: 'sheet-key' }))),
    body);

  // ── Barra de herramientas (se oculta sola para no tapar la letra) ──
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
        h('a', { class: 'icon-btn', href: `#/tema/${song.id}/editar`, 'aria-label': 'Editar tema', title: 'Editar' }, icon('edit')))),
  );

  const stage = h('div', { class: 'reader' }, toolbar, sheet);
  root.append(stage);
  document.body.classList.add('is-reading');

  let hideTimer;
  function showToolbar() {
    stage.classList.remove('toolbar-hidden');
    clearTimeout(hideTimer);
    hideTimer = setTimeout(() => stage.classList.add('toolbar-hidden'), TOOLBAR_HIDE_MS);
  }
  // Un toque en la hoja muestra/oculta la barra (scrollear no cuenta como toque).
  sheet.addEventListener('click', () => {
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

  let currentSize = 18;
  function columnWidth() {
    const style = getComputedStyle(body);
    const gap = parseFloat(style.columnGap) || 0;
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
    saveTimer = setTimeout(() => songs.put({ ...song, view: { ...view } }).catch(() => {}), 400);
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
    },
  };
}
