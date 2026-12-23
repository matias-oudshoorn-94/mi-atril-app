// Cabecera de las pantallas principales: marca, pestañas, espacio y cuenta.
import { h, icon, openMenu } from '../ui.js';
import { currentSpace, setSpace, bandName } from '../space.js';
import { currentUser, isLoggedIn, cachedBands } from '../api.js';
import { createBandDialog, joinDialog } from './account.js';
import { bandAvatar } from '../bandlogo.js';
import { syncState } from '../sync.js';

export function homeHeader({ active, subtitle, action, onSpaceChange }) {
  const tab = (id, label, href) => h('a', { class: 'home-tab', href, 'aria-current': id === active ? 'page' : null }, label);

  return h('header', { class: 'topbar topbar-home' },
    h('div', { class: 'brand' },
      h('img', { src: 'assets/logo-360.webp', alt: '', class: 'brand-logo', width: 56, height: 56 }),
      h('div', {},
        h('h1', { class: 'brand-name' }, 'Mi Atril'),
        subtitle)),
    h('nav', { class: 'home-tabs', 'aria-label': 'Secciones' },
      tab('songs', 'Temas', '#/'),
      tab('projects', 'Proyectos', '#/proyectos')),
    h('div', { class: 'topbar-actions' },
      spaceButton(onSpaceChange),
      action));
}

const SYNC_LABELS = { syncing: 'Sincronizando…', offline: 'Sin conexión: los cambios se suben al volver', error: 'No se pudo sincronizar' };

/**
 * Botón único de espacio: muestra dónde estás (👤 Personal o 👥 la banda) y al tocarlo
 * abre un menú para cambiar de espacio, crear o sumarte a una banda, o ver tu cuenta.
 * Lleva un puntito si hay problemas de sincronización.
 */
function spaceButton(onChange) {
  const user = currentUser();
  const bands = isLoggedIn() ? cachedBands() : [];
  const current = currentSpace();
  const currentBand = current && bands.find((b) => b.id === current);
  const dot = h('span', { class: 'sync-dot', 'aria-hidden': 'true' });
  const btn = h('button', {
    type: 'button', class: 'space-switch account-btn', 'aria-haspopup': 'menu', 'aria-expanded': 'false',
    onclick: () => openMenu(btn, menuItems(), { label: 'Espacio y bandas' }),
  }, currentBand ? bandAvatar(currentBand, { size: 22, fallback: 'users', className: 'band-logo-sm' }) : icon(current ? 'users' : 'user', 18), h('span', { class: 'space-name' }, bandName(current)), icon('chevron', 16), dot);

  const go = (bandId) => { if ((bandId ?? null) !== current) { setSpace(bandId); onChange?.(); } };
  function menuItems() {
    if (!isLoggedIn()) {
      return [
        { label: 'Personal', sub: 'Solo en este dispositivo', icon: 'user', checked: true },
        'divider',
        { label: 'Entrar con mi mail', sub: 'Guardá tus temas en tu cuenta y armá bandas', icon: 'users', accent: true, onSelect: () => { location.hash = '#/cuenta'; } },
      ];
    }
    return [
      { label: 'Personal', sub: 'Guardado en tu cuenta · solo vos', icon: 'user', checked: !current, onSelect: () => go(null) },
      ...bands.map((b) => ({ label: b.name, sub: 'Banda', icon: 'users', node: b.logoAt && bandAvatar(b, { size: 20, fallback: 'users', className: 'band-logo-sm' }), checked: b.id === current, onSelect: () => go(b.id) })),
      'divider',
      current && { label: 'Músicos e invitación', sub: bandName(current), icon: 'share', onSelect: () => { location.hash = `#/banda/${current}`; } },
      { label: 'Nueva banda', icon: 'plus', accent: true, onSelect: () => createBandDialog() },
      { label: 'Unirme con un código', icon: 'key', onSelect: async () => { if (await joinDialog()) onChange?.(); } },
      'divider',
      { label: 'Mi cuenta', sub: user?.email, icon: 'user', onSelect: () => { location.hash = '#/cuenta'; } },
    ];
  }

  const paint = () => {
    dot.dataset.state = isLoggedIn() ? syncState.status : 'idle';
    const where = current ? `Banda ${bandName(current)}` : 'Personal';
    btn.title = `${where}: tocá para cambiar de espacio o armar una banda` + (SYNC_LABELS[syncState.status] && isLoggedIn() ? ` · ${SYNC_LABELS[syncState.status]}` : '');
    btn.setAttribute('aria-label', btn.title);
  };
  paint();
  const onState = () => { if (!btn.isConnected) window.removeEventListener('mi-atril:sync-state', onState); else paint(); };
  window.addEventListener('mi-atril:sync-state', onState);
  return btn;
}
