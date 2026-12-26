import { h, icon, iconButton, toolButton, setCaption, toast, debounce } from '../ui.js';
import { songs, annotations, projects } from '../db.js';
import { transposeChord, isChord, longestLine, normalizeText } from '../chords.js';
import { renderParts } from '../parts.js';
import { renderSheet, fitFontSize, monoCharRatio } from '../sheet.js';
import { formatTime } from '../audio.js';
import { voiceSupported, createMatcher, createListener } from '../follow.js';
import { isNative } from '../env.js';
import { showFor, endShow, remainingText } from '../show.js';
import { markSeen } from '../seen.js';

const THEME_KEY = 'mi-atril:theme';
const TOOLBAR_HIDE_MS = 3500;
const SIDES_HINT_KEY = 'mi-atril:hint-sides';

function navButton(iconName, caption, label, href) {
  return href
    ? toolButton(iconName, caption, null, { label, href })
    : h('button', { type: 'button', class: 'lbl-btn', 'aria-label': label, title: label, disabled: true }, icon(iconName, 20), h('span', { class: 'lbl-cap' }, caption));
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
  const setSongs = project ? (await Promise.all(project.songIds.map((sid) => songs.get(sid)))).filter((s) => s && !s.deletedAt) : [];
  const setIds = setSongs.map((s) => s.id);
  const position = setIds.indexOf(song.id);
  const songHref = (sid) => `#/proyecto/${project.id}/tema/${sid}`;
  const prevHref = position > 0 ? songHref(setIds[position - 1]) : null;
  const nextHref = position >= 0 && position < setIds.length - 1 ? songHref(setIds[position + 1]) : null;
  const nextSong = nextHref ? setSongs[position + 1] : null;
  // Modo show: arrancó desde el proyecto ("Arrancar show").
  const show = project && showFor(project.id);
  const remaining = show ? remainingText(setSongs.slice(position)) : '';
  markSeen(song.id); // ya no es "nuevo" ni "cambió" en el listado

  // "Ver: Todos / Solo Juan", recordado por proyecto en este dispositivo.
  const filterKey = project && `mi-atril:filter:${project.id}`;
  let filter = project && musicianById.has(localStorage.getItem(filterKey)) ? localStorage.getItem(filterKey) : 'all';

  // Partes que se asignaron dentro del proyecto (solo se ven en el proyecto).
  const saved = await annotations.get(song.id, LAYER);

  const view = { fontSize: null, columns: 1, transpose: 0, scrollSpeed: 6, scrollMode: 'time', ...song.view };
  const lines = normalizeText(song.content).split('\n');
  let theme = localStorage.getItem(THEME_KEY) || 'paper';

  // Partes del tema (de la edición): se ven en todos lados. Las del proyecto, solo en el proyecto.
  const songParts = song.parts || [];
  const songMusicians = song.musicians || [];
  const hasParts = !!project || songParts.length > 0;
  const body = h('div', { class: `sheet-body${hasParts ? ' has-gutter' : ''}` });
  const partsLayer = hasParts && h('div', { class: 'parts-layer', 'aria-hidden': 'true' });
  // Los audios del tema no se muestran acá (se escuchan y graban en la edición): la hoja queda limpia para tocar.
  const surface = h('div', { class: 'sheet-canvas' }, partsLayer, body);
  let parts = saved.parts || [];
  const keyLabel = h('span', { class: 'transpose-label' });
  const sizeLabel = h('span', { class: 'size-label' });
  const sheet = h('article', { class: 'sheet sheet-reader' },
    h('header', { class: 'sheet-header' },
      h('h1', { class: 'sheet-title' }, song.title),
      (song.artist || song.key) && h('p', { class: 'sheet-meta' },
        song.artist, song.artist && song.key ? ' · ' : '', song.key && h('span', { class: 'sheet-key' }))),
    surface,
    project && nextUpCard());

  /** Al final de la hoja: qué tema sigue (o el fin del proyecto / del show). */
  function nextUpCard() {
    if (nextSong) {
      return h('section', { class: 'next-up' },
        h('div', { class: 'next-up-text' },
          h('span', { class: 'next-up-kicker' }, 'Sigue'),
          h('strong', { class: 'next-up-title' }, nextSong.title),
          h('span', { class: 'next-up-meta' }, [nextSong.key && `Tono ${nextSong.key}`, nextSong.duration > 0 && formatTime(nextSong.duration), remaining && `Show: ${remaining}`].filter(Boolean).join(' · '))),
        h('a', { class: 'btn btn-red btn-lg next-up-go', href: nextHref }, 'Siguiente tema', icon('next', 20)));
    }
    return h('section', { class: 'next-up is-last' },
      h('div', { class: 'next-up-text' },
        h('span', { class: 'next-up-kicker' }, show ? '¡Fin del show!' : 'Último tema'),
        h('strong', { class: 'next-up-title' }, show ? 'Muy bien tocado 👏' : project.name)),
      show
        ? h('button', { type: 'button', class: 'btn btn-teal btn-lg', onclick: finishShow }, icon('check', 20), 'Terminar show')
        : h('a', { class: 'btn btn-ghost btn-lg', href: `#/proyecto/${project.id}` }, icon('back', 20), 'Volver al proyecto'));
  }
  function finishShow() {
    endShow();
    location.hash = `#/proyecto/${project.id}`;
  }

  let currentSize = 18;
  /** Caja de cada línea dibujada, relativa a la hoja: Map índice → { i, x, y, w, h }. */
  function lineBoxes() {
    const boxes = new Map();
    const base = surface.getBoundingClientRect();
    for (const el of surface.querySelectorAll('.ln[data-i]')) {
      const r = el.getBoundingClientRect();
      if (!r.width && !r.height) continue;
      const i = Number(el.dataset.i);
      boxes.set(i, { i, x: r.left - base.left, y: r.top - base.top, w: r.width, h: r.height });
    }
    return boxes;
  }

  // ── Barra superior (se oculta sola para no tapar la letra) ──
  const columnsBtn = toolButton('columns', '2 columnas', () => { view.columns = view.columns === 1 ? 2 : 1; persist(); layout(); });
  const themeBtn = toolButton('moon', 'Oscuro', () => { theme = theme === 'paper' ? 'stage' : 'paper'; localStorage.setItem(THEME_KEY, theme); applyTheme(); }, { label: 'Fondo claro u oscuro' });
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
      drawParts();
    },
  },
  h('option', { value: 'all' }, 'Ver: todos'),
  musicians.map((m) => h('option', { value: m.id }, `Ver: ${m.name}`)));
  if (filterSelect) filterSelect.value = filter;

  // Pocos botones a la vista; tamaño, tono, columnas y fondo van en el panel "Aa".
  const viewBtn = toolButton(null, 'Vista', () => toggleViewPanel(), { glyph: 'Aa', label: 'Tamaño, tono y vista' });
  const viewPanel = h('div', { class: 'view-panel', hidden: true, role: 'dialog', 'aria-label': 'Tamaño, tono y vista' },
    h('div', { class: 'view-row' },
      h('span', { class: 'view-row-label' }, 'Letra'),
      h('div', { class: 'control-group', 'aria-label': 'Tamaño de letra' },
        toolButton(null, 'Achicar', () => resize(-2), { glyph: 'A−', label: 'Achicar letra' }),
        toolButton('fit', 'Ajustar', () => { view.fontSize = null; persist(); layout(); }, { label: 'Ajustar la letra al ancho' }),
        sizeLabel,
        toolButton(null, 'Agrandar', () => resize(2), { glyph: 'A+', label: 'Agrandar letra' }))),
    h('div', { class: 'view-row' },
      h('span', { class: 'view-row-label' }, 'Tono'),
      h('div', { class: 'control-group', 'aria-label': 'Transponer' },
        toolButton(null, 'Bajar', () => transpose(-1), { glyph: '♭', label: 'Bajar medio tono' }),
        keyLabel,
        toolButton(null, 'Subir', () => transpose(1), { glyph: '♯', label: 'Subir medio tono' }))),
    h('div', { class: 'view-row' },
      h('div', { class: 'control-group' },
        columnsBtn,
        themeBtn,
        canFullscreen && toolButton('expand', 'Pantalla', toggleFullscreen, { label: 'Pantalla completa' }))),
    filterSelect && h('div', { class: 'view-row' }, filterSelect),
    show && h('div', { class: 'view-row' }, h('button', { type: 'button', class: 'btn btn-ghost btn-sm', onclick: finishShow }, icon('close', 16), 'Terminar show')));
  function toggleViewPanel(open = viewPanel.hidden) {
    viewPanel.hidden = !open;
    viewBtn.setAttribute('aria-expanded', String(open));
    if (open) { clearTimeout(hideTimer); stage.classList.remove('toolbar-hidden'); } else showToolbar();
  }

  const toolbar = h('header', { class: 'reader-toolbar' },
    toolButton('back', project ? 'Proyecto' : 'Temas', null, { label: project ? 'Volver al proyecto' : 'Volver a mis temas', href: project ? `#/proyecto/${project.id}` : '#/' }),
    h('span', { class: 'reader-toolbar-title' }, project ? `${position + 1}/${setIds.length} · ${song.title}${remaining ? ` · ${remaining}` : ''}` : song.title),
    project && h('div', { class: 'control-group', 'aria-label': 'Lista de temas' },
      navButton('prev', 'Anterior', 'Tema anterior', prevHref),
      navButton('next', 'Siguiente', 'Tema siguiente', nextHref)),
    viewBtn,
    toolButton('autoscroll', 'Auto-scroll', () => toggleScrollPanel(), { label: 'Desplazamiento automático' }),
    // Un solo botón para pasar al modo edición (letra, datos, partes y audios).
    h('a', { class: 'btn btn-red btn-sm edit-btn', href: `#/tema/${song.id}/editar`, 'aria-label': 'Editar el tema', title: 'Editar el tema' }, icon('edit', 18), h('span', {}, 'Editar')),
  );

  const stage = h('div', { class: `reader${show ? ' is-show' : ''}` }, toolbar, viewPanel, sheet);
  root.append(stage);
  document.body.classList.add('is-reading');

  let hideTimer;
  function showToolbar() {
    stage.classList.remove('toolbar-hidden');
    clearTimeout(hideTimer);
    hideTimer = setTimeout(() => { if (viewPanel.hidden) stage.classList.add('toolbar-hidden'); }, TOOLBAR_HIDE_MS);
  }
  // Tocar los costados pasa de pantalla (al final, al tema siguiente); el centro muestra/oculta la barra.
  const page = () => Math.round(window.innerHeight * 0.8);
  const atBottom = () => window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 4;
  function pageBy(dir) {
    if (dir > 0 && atBottom() && nextHref) { location.hash = nextHref; return; }
    window.scrollBy({ top: dir * page(), behavior: 'smooth' });
  }
  sheet.addEventListener('click', (e) => {
    if (e.target.closest('a, button, select, input')) return;
    if (!viewPanel.hidden) { toggleViewPanel(false); return; }
    if (String(window.getSelection?.() || '').trim()) return; // estaba seleccionando texto
    const x = e.clientX / window.innerWidth;
    if (x < 0.25 || x > 0.75) { pageBy(x < 0.25 ? -1 : 1); return; }
    if (stage.classList.contains('toolbar-hidden')) showToolbar();
    else { clearTimeout(hideTimer); stage.classList.add('toolbar-hidden'); }
  });
  if (!localStorage.getItem(SIDES_HINT_KEY)) {
    localStorage.setItem(SIDES_HINT_KEY, '1');
    setTimeout(() => toast('Tip: tocá el costado derecho o izquierdo de la hoja para pasar de pantalla.'), 1200);
  }
  toolbar.addEventListener('pointerdown', showToolbar);

  // ── Render y layout ──
  function draw() {
    body.replaceChildren(...renderSheet(song.content, { transpose: view.transpose, marks: song.marks || [], bold: song.bold || [] }));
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
    setCaption(columnsBtn, view.columns === 1 ? '2 columnas' : '1 columna', view.columns === 1 ? 'columns' : 'single');
    columnsBtn.setAttribute('aria-label', view.columns === 1 ? 'Ver en dos columnas' : 'Ver en una columna');
    const width = columnWidth();
    const fitted = fitFontSize(song.content, width, { max: 34 });
    currentSize = view.fontSize ?? fitted;
    sheet.style.setProperty('--sheet-font', `${currentSize}px`);
    // Si la línea más larga no entra (letra agrandada a mano), se corta la línea.
    body.classList.toggle('wrap', longestLine(song.content) * monoCharRatio() * currentSize > width);
    sizeLabel.textContent = view.fontSize == null ? 'Auto' : `${currentSize}`;
    drawParts();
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
    // Lo subrayado ya dice que es coro (o la parte de otro): en el atril va sin cartel.
    renderParts(partsLayer, [...fromSong, ...parts], { boxes: lineBoxes(), lines, musicianById: allMusicians, filter, em: currentSize, underlineTags: false });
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
    setCaption(themeBtn, theme === 'paper' ? 'Oscuro' : 'Claro', theme === 'paper' ? 'moon' : 'sun');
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
  const playBtn = h('button', { type: 'button', class: 'icon-btn scroll-play', 'aria-label': 'Empezar a desplazar', onclick: () => toggleScroll() }, icon('play'));
  // En el show, un botón grande siempre a mano para arrancar o pausar.
  const showPlay = show && h('button', { type: 'button', class: 'show-play', 'aria-label': 'Empezar a desplazar', onclick: () => toggleScroll() }, icon('play', 34));
  const toggleScroll = () => setScrolling(!scrolling);
  /** ▶ o ⏸ en los dos botones de play (el del panel y el grande del show). */
  function paintPlay(busy = scrolling) {
    for (const b of [playBtn, showPlay].filter(Boolean)) {
      b.replaceChildren(icon(busy ? 'pause' : 'play', b === showPlay ? 34 : 22));
      b.setAttribute('aria-label', busy ? 'Pausar' : 'Empezar a desplazar');
    }
  }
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
    paintPlay();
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
      const visible = [...lineBoxes().values()].find((b) => b.y + surface.getBoundingClientRect().top >= window.innerHeight * 0.2);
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
    const visible = [...lineBoxes().values()].find((b) => b.y + surface.getBoundingClientRect().top >= window.innerHeight * 0.2);
    if (visible) matcher.seek(visible.i);
  }, 500);
  window.addEventListener('touchend', onManualScroll, { passive: true });
  window.addEventListener('wheel', onManualScroll, { passive: true });
  setSpeed(view.scrollSpeed);
  // Sin tiempo cargado arranca por velocidad (sin cambiar la preferencia guardada).
  setMode(duration ? view.scrollMode : 'speed', { save: false });
  stage.append(scrollPanel);
  if (showPlay) stage.append(showPlay);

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
    switch (e.key) {
      case 'PageDown': case ' ': case 'ArrowDown':
        e.preventDefault();
        // Al final de la hoja, la pedalera pasa al tema siguiente del proyecto.
        if (atBottom() && nextHref && e.key !== 'ArrowDown') location.hash = nextHref;
        else window.scrollBy({ top: e.key === 'ArrowDown' ? 80 : page(), behavior: 'smooth' });
        break;
      case 'PageUp': case 'ArrowUp':
        e.preventDefault();
        window.scrollBy({ top: e.key === 'ArrowUp' ? -80 : -page(), behavior: 'smooth' });
        break;
      case 'ArrowRight': if (nextHref) { e.preventDefault(); location.hash = nextHref; } break;
      case 'ArrowLeft': if (prevHref) { e.preventDefault(); location.hash = prevHref; } break;
      case 'Enter': case 'p': case 'P':
        // Muchas pedaleras tienen un botón que manda Enter: arranca/pausa el desplazamiento.
        e.preventDefault();
        if (!show) scrollPanel.hidden = false;
        toggleScroll();
        break;
      case 'Escape': if (!viewPanel.hidden) toggleViewPanel(false); break;
      default:
    }
  }
  document.addEventListener('keydown', onKey);

  const resizeObserver = new ResizeObserver(() => layout());

  applyTheme();
  draw();
  layout();
  resizeObserver.observe(body);
  showToolbar();

  // ── Cambios que llegan de la banda ──
  async function onRemote(changed) {
    if (song.bandId && changed.has('band:' + song.bandId)) { location.replace('#/'); return null; } // me sacaron de la banda
    if (changed.has(`song:${song.id}`)) {
      const fresh = await songs.get(song.id);
      if (!fresh || fresh.deletedAt) { toast(fresh ? 'Mandaron este tema a la papelera.' : 'Este tema se borró en la banda.'); location.replace(project ? `#/proyecto/${project.id}` : '#/'); return null; }
      // Se vuelve a abrir el tema con la letra nueva, salvo que esté marcando o desplazándose.
      if (!scrolling) return 'rerender';
    }
    if (changed.has(`annotation:${song.id}:${LAYER}`)) {
      parts = (await annotations.get(song.id, LAYER)).parts || [];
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
      wakeLock?.release().catch(() => {});
      document.body.classList.remove('is-reading');
      if (saveTimer) { clearTimeout(saveTimer); saveView(); }
    },
  };
}
