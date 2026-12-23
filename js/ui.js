// Helpers de interfaz. Todo el contenido del usuario se inserta como texto
// (nunca innerHTML), así un tema pegado de internet no puede inyectar código.

export function h(tag, props, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'value') el.value = v;
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  append(el, children);
  return el;
}

export function append(el, children) {
  for (const c of children.flat(Infinity)) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : String(c));
  }
  return el;
}

const SVG_NS = 'http://www.w3.org/2000/svg';
const ICONS = {
  plus: 'M12 5v14M5 12h14',
  back: 'M15 18l-6-6 6-6',
  forward: 'M9 18l6-6-6-6',
  clock: 'M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18ZM12 7v5l3 2',
  chevron: 'M6 9l6 6 6-6',
  setlist: 'M9 6h11M9 12h11M9 18h7M4.5 6h.01M4.5 12h.01M4.5 18h.01',
  key: 'M15 7a4 4 0 1 1-3.9 4.9L3 20v-3h2v-2h2l1.6-1.6A4 4 0 0 1 15 7ZM16 10h.01',
  edit: 'M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z',
  trash: 'M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6M10 11v6M14 11v6',
  search: 'M11 4a7 7 0 1 0 0 14a7 7 0 1 0 0-14ZM21 21l-4.3-4.3',
  columns: 'M4 4h7v16H4ZM13 4h7v16h-7Z',
  single: 'M6 4h12v16H6Z',
  sun: 'M12 8a4 4 0 1 0 0 8a4 4 0 1 0 0-8ZM12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4',
  moon: 'M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8Z',
  check: 'M5 12l5 5L20 7',
  download: 'M12 3v12M7 10l5 5 5-5M5 21h14',
  upload: 'M12 15V3M7 8l5-5 5 5M5 21h14',
  paste: 'M9 3h6v4H9ZM9 5H6v16h12V5h-3',
  note: 'M9 18V5l12-2v13M9 18a3 3 0 1 1-6 0a3 3 0 1 1 6 0ZM21 16a3 3 0 1 1-6 0a3 3 0 1 1 6 0Z',
  expand: 'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5',
  fit: 'M3 12h18M7 8l-4 4 4 4M17 8l4 4-4 4',
  close: 'M6 6l12 12M18 6L6 18',
  image: 'M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2ZM8.5 10a1.5 1.5 0 1 0 0-3a1.5 1.5 0 1 0 0 3ZM21 15l-5-5L5 21',
  draw: 'M15.2 4.8l4 4M3 21l1.2-4.8L16.6 3.8a1.7 1.7 0 0 1 2.4 0l1.2 1.2a1.7 1.7 0 0 1 0 2.4L7.8 19.8Z',
  highlighter: 'M9 11l-6 6v3h9l3-3M22 12l-4.6 4.6a2 2 0 0 1-2.8 0l-5.2-5.2a2 2 0 0 1 0-2.8L14 4',
  eraser: 'M7 21h12M5.6 13.4l7.8-7.8a2 2 0 0 1 2.8 0l2.2 2.2a2 2 0 0 1 0 2.8L10 19H7.2l-1.6-1.6a2.8 2.8 0 0 1 0-4ZM9 10l5 5',
  undo: 'M9 14L4 9l5-5M4 9h10.5a5.5 5.5 0 0 1 0 11H11',
  redo: 'M15 14l5-5-5-5M20 9H9.5a5.5 5.5 0 0 0 0 11H13',
  hand: 'M18 11V6a2 2 0 0 0-4 0M14 10V4a2 2 0 0 0-4 0v6M10 10.5V6a2 2 0 0 0-4 0v8M18 8a2 2 0 1 1 4 0v6a8 8 0 0 1-8 8h-2c-2.8 0-4.5-.9-6-2.3l-3.6-3.6a2 2 0 0 1 2.8-2.8L7 15',
  users: 'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8a4 4 0 1 0 0 8ZM22 21v-2a4 4 0 0 0-3-3.9M16 3.1a4 4 0 0 1 0 7.8',
  user: 'M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2M12 11a4 4 0 1 0 0-8a4 4 0 1 0 0 8Z',
  logout: 'M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5l-5-5M21 12H9',
  refresh: 'M21 12a9 9 0 1 1-2.6-6.4M21 3v6h-6',
  copy: 'M9 9h11v11H9zM5 15H4V4h11v1',
  play: 'M7 4v16l13-8Z',
  up: 'M18 15l-6-6-6 6',
  down: 'M6 9l6 6 6-6',
  share: 'M12 3v12M8 7l4-4 4 4M5 12v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-7',
  prev: 'M19 20L9 12l10-8ZM5 19V5',
  next: 'M5 4l10 8-10 8ZM19 5v14',
  flag: 'M5 21V4h12l-2.5 4.5L17 13H5',
  tag: 'M20.6 13.4l-7.2 7.2a2 2 0 0 1-2.8 0L3 13V3h10l7.6 7.6a2 2 0 0 1 0 2.8ZM7.5 7.5h.01',
  pause: 'M7 4h3v16H7ZM14 4h3v16h-3Z',
  mic: 'M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3ZM19 11a7 7 0 0 1-14 0M12 18v3M8 21h8',
  autoscroll: 'M7 5l5 5 5-5M7 13l5 5 5-5',
  doc: 'M14 3H6.5A1.5 1.5 0 0 0 5 4.5v15A1.5 1.5 0 0 0 6.5 21h11a1.5 1.5 0 0 0 1.5-1.5V8ZM14 3v5h5M9 13h6M9 17h4',
};

export function icon(name, size = 22) {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', size);
  svg.setAttribute('height', size);
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('class', 'icon');
  const path = document.createElementNS(SVG_NS, 'path');
  path.setAttribute('d', ICONS[name]);
  svg.append(path);
  return svg;
}

/** Botón redondo con ícono; el label es para accesibilidad y tooltip. */
/** Ícono con un "+" chiquito en la esquina (para botones de crear: nuevo tema, nuevo proyecto). */
export function addIcon(name, size = 22) {
  return h('span', { class: 'add-icon', 'aria-hidden': 'true' }, icon(name, size), h('span', { class: 'add-icon-plus' }, icon('plus', 11)));
}

export function iconButton(name, label, onclick, extraClass = '') {
  return h('button', { type: 'button', class: `icon-btn ${extraClass}`, 'aria-label': label, title: label, onclick }, icon(name));
}

/**
 * Botón con ícono y una palabra abajo ("Editar", "Columnas"…), para que se entienda
 * sin adivinar. `glyph` reemplaza al ícono por un texto (ej. "A+"). Con `href` es un link.
 */
export function toolButton(name, caption, onclick, { label, cls = '', glyph, href } = {}) {
  const props = { class: `lbl-btn ${cls}`, 'aria-label': label || caption, title: label || caption };
  const inner = [glyph ? h('span', { class: 'lbl-glyph' }, glyph) : icon(name, 20), h('span', { class: 'lbl-cap' }, caption)];
  return href ? h('a', { ...props, href }, inner) : h('button', { ...props, type: 'button', onclick }, inner);
}
/** Cambia la palabra de un toolButton (ej. "Oscuro" ↔ "Claro"). */
export function setCaption(btn, caption, iconName) {
  btn.querySelector('.lbl-cap').textContent = caption;
  if (iconName) btn.firstChild.replaceWith(icon(iconName, 20));
}

/**
 * Menú desplegable debajo de `anchor`. `items`: { label, sub, icon, checked, onSelect }
 * o 'divider'. Se cierra al elegir, al tocar afuera o con Escape.
 */
export function openMenu(anchor, items, { label = 'Menú' } = {}) {
  document.querySelector('.menu-pop')?.remove();
  const close = () => {
    menu.remove();
    anchor.setAttribute('aria-expanded', 'false');
    document.removeEventListener('pointerdown', onOutside, true);
    document.removeEventListener('keydown', onKey, true);
    window.removeEventListener('resize', close);
    window.removeEventListener('scroll', close, true);
  };
  const menu = h('div', { class: 'menu-pop', role: 'menu', 'aria-label': label },
    items.filter(Boolean).map((it) => (it === 'divider'
      ? h('div', { class: 'menu-divider', role: 'separator' })
      : h('button', {
        type: 'button', class: `menu-item${it.checked ? ' is-checked' : ''}${it.accent ? ' is-accent' : ''}`,
        role: it.checked == null ? 'menuitem' : 'menuitemradio', 'aria-checked': it.checked == null ? null : String(it.checked),
        onclick: () => { close(); it.onSelect?.(); },
      },
      h('span', { class: 'menu-check', 'aria-hidden': 'true' }, it.checked ? icon('check', 16) : null),
      it.node || (it.icon && icon(it.icon, 18)),
      h('span', { class: 'menu-text' }, h('span', {}, it.label), it.sub && h('span', { class: 'menu-sub' }, it.sub))))));
  document.body.append(menu);
  // Debajo del botón, alineado a su borde derecho (sin salirse de la pantalla).
  const r = anchor.getBoundingClientRect();
  const w = menu.offsetWidth;
  menu.style.top = `${r.bottom + 6}px`;
  menu.style.left = `${Math.max(8, Math.min(window.innerWidth - w - 8, r.right - w))}px`;
  anchor.setAttribute('aria-expanded', 'true');
  const onOutside = (e) => { if (!menu.contains(e.target) && !anchor.contains(e.target)) close(); };
  const onKey = (e) => {
    const list = [...menu.querySelectorAll('.menu-item')];
    const i = list.indexOf(document.activeElement);
    if (e.key === 'Escape') { e.preventDefault(); close(); anchor.focus(); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); list[(i + 1) % list.length]?.focus(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); list[(i - 1 + list.length) % list.length]?.focus(); }
  };
  document.addEventListener('pointerdown', onOutside, true);
  document.addEventListener('keydown', onKey, true);
  window.addEventListener('resize', close);
  window.addEventListener('scroll', close, true);
  (menu.querySelector('.menu-item.is-checked') || menu.querySelector('.menu-item'))?.focus({ preventScroll: true });
  return close;
}

let toastTimer;
/**
 * Aviso abajo de la pantalla. Con `action` ({ label, onClick }) muestra un botón,
 * por ejemplo "Deshacer", y queda más tiempo.
 */
export function toast(message, { action, duration } = {}) {
  let el = document.getElementById('toast');
  if (!el) {
    el = h('div', { id: 'toast', class: 'toast', role: 'status' });
    document.body.append(el);
  }
  const hide = () => { el.classList.remove('show', 'has-action'); };
  el.replaceChildren(...[h('span', {}, message), action && h('button', {
    type: 'button', class: 'toast-action',
    onclick: () => { clearTimeout(toastTimer); hide(); action.onClick(); },
  }, icon('undo', 16), action.label)].filter(Boolean));
  el.classList.toggle('has-action', !!action);
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(hide, duration ?? (action ? 7000 : 2600));
}

/** Aviso con "Deshacer". */
export const undoToast = (message, undo) => toast(message, { action: { label: 'Deshacer', onClick: undo } });

/**
 * Diálogo modal nativo (<dialog>). Resuelve con el `value` de la acción elegida,
 * o con `null` si se cierra con Escape / tocando "Cancelar".
 * Enter en un campo de texto activa la acción marcada como `primary`.
 */
export function showDialog({ title, body = [], actions = [], className = '' }) {
  return new Promise((resolve) => {
    const primary = actions.find((a) => a.primary);
    const dialog = h('dialog', { class: `dialog ${className}` },
      title && h('h2', { class: 'dialog-title' }, title),
      h('div', { class: 'dialog-body' }, body),
      h('div', { class: 'dialog-actions' },
        actions.map((a) => h('button', {
          type: 'button', class: `btn ${a.class || 'btn-ghost'}${a.align === 'start' ? ' dialog-action-start' : ''}`,
          onclick: () => choose(a),
        }, a.label))));
    let done = false;
    function choose(action) {
      if (action?.validate && !action.validate()) return;
      close(action ? action.value : null);
    }
    function close(value) {
      if (done) return;
      done = true;
      dialog.close();
      dialog.remove();
      resolve(value);
    }
    dialog.addEventListener('cancel', (e) => { e.preventDefault(); close(null); });
    dialog.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && primary && e.target instanceof HTMLInputElement && e.target.type !== 'checkbox') {
        e.preventDefault();
        choose(primary);
      }
    });
    document.body.append(dialog);
    dialog.showModal();
    dialog.querySelector('[autofocus]')?.focus();
  });
}

/** Diálogo de confirmación. Resuelve true/false. */
export async function confirmDialog(message, { ok = 'Aceptar', cancel = 'Cancelar', danger = false } = {}) {
  const result = await showDialog({
    body: [h('p', { class: 'dialog-msg' }, message)],
    actions: [
      { label: cancel, value: false },
      { label: ok, value: true, class: danger ? 'btn-red' : 'btn-teal', primary: true },
    ],
  });
  return result === true;
}

/** Iniciales para el "avatar" de un músico. */
export const initials = (name) => String(name).trim().split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase() ?? '').join('') || '?';

/** Circulito con las iniciales del músico en su color. */
export function avatar(musician, size = 'md') {
  const el = h('span', { class: `avatar avatar-${size}`, title: musician.name, 'aria-hidden': 'true' }, initials(musician.name));
  el.style.backgroundColor = musician.color;
  return el;
}

export const normalizeSearch = (s) => String(s ?? '').normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();

export function debounce(fn, ms) {
  let t;
  return (...args) => { clearTimeout(t); t = setTimeout(() => fn(...args), ms); };
}

/** Texto para el resultado de importar un respaldo o un proyecto compartido. */
export function importSummary({ songs = 0, projects = 0, clips = 0 } = {}) {
  const parts = [];
  if (songs) parts.push(`${songs} tema${songs === 1 ? '' : 's'}`);
  if (projects) parts.push(`${projects} proyecto${projects === 1 ? '' : 's'}`);
  if (clips) parts.push(`${clips} audio${clips === 1 ? '' : 's'}`);
  return parts.length ? `Se importaron ${parts.join(' y ')}.` : 'No había nada nuevo para importar.';
}
