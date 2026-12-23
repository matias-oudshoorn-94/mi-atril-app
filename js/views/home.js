// Cabecera de las pantallas principales: marca, pestañas, espacio y cuenta.
import { h, icon } from '../ui.js';
import { spaceSwitcher } from '../space.js';
import { currentUser, isLoggedIn } from '../api.js';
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
      spaceSwitcher(onSpaceChange),
      accountButton(),
      action));
}

const SYNC_LABELS = { syncing: 'Sincronizando…', offline: 'Sin conexión: los cambios se suben al volver', error: 'No se pudo sincronizar' };

/** Botón de cuenta, con un puntito si hay problemas de sincronización. */
function accountButton() {
  const user = currentUser();
  const dot = h('span', { class: 'sync-dot', 'aria-hidden': 'true' });
  const paint = () => {
    dot.dataset.state = isLoggedIn() ? syncState.status : 'idle';
    btn.title = (user ? `Cuenta: ${user.name || user.email}` : 'Entrar para usar bandas') + (SYNC_LABELS[syncState.status] && isLoggedIn() ? ` · ${SYNC_LABELS[syncState.status]}` : '');
    btn.setAttribute('aria-label', btn.title);
  };
  const btn = h('a', { class: 'lbl-btn account-btn', href: '#/cuenta' }, icon('user', 20), h('span', { class: 'lbl-cap' }, 'Cuenta'), dot);
  paint();
  const onState = () => { if (!btn.isConnected) window.removeEventListener('mi-atril:sync-state', onState); else paint(); };
  window.addEventListener('mi-atril:sync-state', onState);
  return btn;
}
