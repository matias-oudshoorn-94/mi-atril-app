// Cuenta (entrar con un código por mail), bandas y sus músicos.
import { h, toolButton, icon, iconButton, toast, showDialog, confirmDialog, avatar } from '../ui.js';
import { siteUrl } from '../env.js';
import { api, ApiError, currentUser, isLoggedIn, requestCode, verifyCode, logout, deleteAccount, updateName, refreshBands, cachedBands, cacheBand, uncacheBand, personalBandId } from '../api.js';
import { purgeBand, purgePersonal, outbox } from '../db.js';
import { setSpace, currentSpace } from '../space.js';
import { bandsChanged, syncNow, syncState } from '../sync.js';
import { bandAvatar, pickImage, squareJpeg, uploadBandLogo, removeBandLogo } from '../bandlogo.js';

const PENDING_JOIN_KEY = 'mi-atril:join';
const CODE_RE = /^[A-HJ-NP-Z2-9]{8}$/;
const COLORS = ['#e63946', '#2a9d8f', '#e9b949', '#3a86ff', '#9b5de5', '#f4845f', '#06d6a0', '#ef476f'];
const colorFor = (id) => COLORS[[...id].reduce((n, c) => (n * 31 + c.charCodeAt(0)) >>> 0, 7) % COLORS.length];
const memberAvatar = (m, size) => avatar({ name: m.name || m.email || '?', color: colorFor(m.id) }, size);

const field = (label, input, hint) => h('label', { class: 'field' }, h('span', { class: 'field-label' }, label), input, hint && h('span', { class: 'field-hint' }, hint));

/** Entrar: mail → código de 6 dígitos. Resuelve el usuario o null. */
export async function loginDialog() {
  const email = h('input', { class: 'field-input', type: 'email', placeholder: 'tu@mail.com', autocomplete: 'email', autocapitalize: 'off', maxlength: 200, autofocus: true });
  const error = h('p', { class: 'field-error', role: 'alert' });
  let sending = false;
  const sent = await showDialog({
    title: 'Entrar a Mi Atril',
    body: [
      h('p', { class: 'dialog-msg' }, 'Te mandamos un código por mail. Sin contraseñas.'),
      field('Mail', email), error,
    ],
    actions: [
      { label: 'Cancelar', value: null },
      {
        label: 'Mandarme el código', class: 'btn-red', primary: true, value: true,
        validate: () => {
          if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.value.trim())) { error.textContent = 'Revisá el mail.'; email.focus(); return false; }
          return true;
        },
      },
    ],
  });
  if (!sent || sending) return null;
  sending = true;
  const address = email.value.trim().toLowerCase();
  try {
    await requestCode(address);
  } catch (err) {
    toast(err.message);
    return null;
  }

  for (;;) {
    const code = h('input', {
      class: 'field-input code-input', inputmode: 'numeric', pattern: '[0-9]*', maxlength: 6, autocomplete: 'one-time-code',
      placeholder: '••••••', autofocus: true, 'aria-label': 'Código de 6 dígitos',
    });
    const ok = await showDialog({
      title: 'Revisá tu mail',
      body: [
        h('p', { class: 'dialog-msg' }, `Mandamos un código de 6 dígitos a ${address}. Vence en 10 minutos. Si no llega, mirá en spam.`),
        field('Código', code),
      ],
      actions: [
        { label: 'Cancelar', value: null },
        { label: 'Entrar', class: 'btn-red', primary: true, value: true, validate: () => /^\d{6}$/.test(code.value.trim()) || (code.focus(), false) },
      ],
    });
    if (!ok) return null;
    try {
      const user = await verifyCode(address, code.value.trim());
      toast('¡Listo! Ya entraste.');
      return user;
    } catch (err) {
      toast(err.message);
      if (!(err instanceof ApiError) || !(err.status === 422 || /incorrecto/i.test(err.message))) return null; // código mal tipeado: se puede reintentar
    }
  }
}

async function nameDialog(title, { value = '', label = 'Nombre', placeholder = '', ok = 'Guardar' } = {}) {
  const input = h('input', { class: 'field-input', value, placeholder, maxlength: 80, autocomplete: 'off', autofocus: true });
  const res = await showDialog({
    title,
    body: [field(label, input)],
    actions: [
      { label: 'Cancelar', value: null },
      { label: ok, class: 'btn-red', primary: true, validate: () => !!input.value.trim() || (input.focus(), false), get value() { return input.value.trim(); } },
    ],
  });
  return res || null;
}

async function joinBand(code) {
  try {
    const { band } = await api('bands/join', { method: 'POST', body: { code } });
    cacheBand(band);
    setSpace(band.id);
    bandsChanged();
    toast(`¡Bienvenido a ${band.name}!`);
    return band;
  } catch (err) {
    toast(err.status === 404 ? 'Ese código no existe o ya no es válido. Pedile uno nuevo al admin de la banda.' : err.message);
    return null;
  }
}

/** Crear una banda (pide el nombre) y abrirla para invitar a los músicos. */
export async function createBandDialog() {
  const name = await nameDialog('Nueva banda', { label: 'Nombre de la banda', placeholder: 'Ej: Los del Fondo', ok: 'Crear' });
  if (!name) return;
  try {
    const { band } = await api('bands', { method: 'POST', body: { name } });
    cacheBand(band);
    setSpace(band.id);
    bandsChanged();
    toast('Banda creada. Invitá a tus músicos con el código.');
    location.hash = `#/banda/${band.id}`;
  } catch (err) { toast(err.message); }
}

export async function joinDialog() {
  const input = h('input', { class: 'field-input code-input', placeholder: 'ABCD2345', maxlength: 40, autocomplete: 'off', autocapitalize: 'characters', autofocus: true });
  const code = await showDialog({
    title: 'Unirme a una banda',
    body: [field('Código de invitación', input, 'Te lo pasa el admin de la banda (o abrí el link que te mandó).')],
    actions: [
      { label: 'Cancelar', value: null },
      { label: 'Unirme', class: 'btn-red', primary: true, validate: () => CODE_RE.test(cleanCode(input.value)) || (input.focus(), false), get value() { return cleanCode(input.value); } },
    ],
  });
  return code ? joinBand(code) : null;
}
const cleanCode = (v) => String(v).toUpperCase().replace(/.*\/UNIRSE\//, '').replace(/[^A-Z0-9]/g, '');

// ── #/cuenta ──
export async function accountView(root) {
  const back = h('a', { class: 'icon-btn', href: '#/', 'aria-label': 'Volver', title: 'Volver' }, icon('back'));
  const header = h('header', { class: 'topbar' }, back, h('h1', { class: 'topbar-title' }, 'Cuenta y bandas'));

  if (!isLoggedIn()) {
    root.append(header, h('div', { class: 'container account' },
      h('section', { class: 'panel account-intro' },
        h('div', { class: 'empty-icon' }, icon('users', 48)),
        h('h2', {}, 'Tocá en banda'),
        h('p', {}, 'Entrá con tu mail y tus temas quedan guardados en tu cuenta: no se pierden y los tenés en el iPad, el celu y la compu. Además podés crear una banda e invitar a tus músicos: todos ven los mismos temas, proyectos, partes y audios. Tus temas personales siguen siendo solo tuyos.'),
        h('button', { type: 'button', class: 'btn btn-red btn-lg', onclick: async () => { if (await loginDialog()) rerender(); } }, 'Entrar con mi mail'))));
    return {};
  }

  const user = currentUser();
  const bandsEl = h('div', { class: 'band-list' });
  const status = h('p', { class: 'muted sync-status' });
  const paintStatus = async () => {
    const pending = await outbox.count().catch(() => 0);
    const s = syncState.status;
    status.textContent = s === 'syncing' ? 'Sincronizando…'
      : s === 'offline' ? `Sin conexión${pending ? `: ${pending} cambio${pending === 1 ? '' : 's'} esperando` : ''}.`
        : s === 'error' ? 'No se pudo sincronizar. Se reintenta solo.'
          : syncState.lastSync ? `Todo sincronizado${pending ? ` (quedan ${pending} cambios por subir)` : ''}.` : '';
  };
  window.addEventListener('mi-atril:sync-state', paintStatus);

  function renderBands(list) {
    bandsEl.replaceChildren(...(list.length ? list.map((b) => h('a', { class: 'band-card', href: `#/banda/${b.id}` },
      bandAvatar(b, { size: 52 }),
      h('div', { class: 'band-card-body' },
        h('strong', {}, b.name),
        h('span', { class: 'muted' }, `${b.memberCount ?? b.members?.length ?? ''} músico${(b.memberCount ?? b.members?.length) === 1 ? '' : 's'}${b.role === 'admin' ? ' · Sos admin' : ''}`)),
      icon('next', 20))) : [h('p', { class: 'muted' }, 'Todavía no estás en ninguna banda.')]));
  }

  const createBand = createBandDialog;
  async function editName() {
    const name = await nameDialog('Tu nombre', { value: user.name, placeholder: 'Como te ven los demás en la banda' });
    if (!name) return;
    try { await updateName(name); rerender(); } catch (err) { toast(err.message); }
  }
  async function doLogout() {
    await syncNow(); // primero, subir lo que falte
    const pending = await outbox.count().catch(() => 0);
    const msg = pending
      ? `Hay ${pending} cambio${pending === 1 ? '' : 's'} sin subir (¿sin internet?) y se van a perder. ¿Salir igual?`
      : '¿Salir de tu cuenta en este dispositivo? Tus temas personales y los de tus bandas quedan guardados en tu cuenta: se borran de este dispositivo y vuelven cuando entres de nuevo.';
    if (!(await confirmDialog(msg, { ok: 'Salir', danger: true }))) return;
    const ids = cachedBands().map((b) => b.id);
    const personalId = personalBandId();
    await logout();
    for (const id of ids) await purgeBand(id);
    await purgePersonal(personalId);
    setSpace(null);
    toast('Saliste de tu cuenta.');
    rerender();
  }
  async function doDelete() {
    const ok = await confirmDialog('¿Borrar tu cuenta? Salís de todas tus bandas (las que quedan sin músicos se borran con sus temas y audios) y se borra la copia de tus temas personales guardada en la cuenta. En este dispositivo tus temas personales quedan. No se puede deshacer.', { ok: 'Borrar mi cuenta', danger: true });
    if (!ok) return;
    const ids = cachedBands().map((b) => b.id);
    try { await deleteAccount(); } catch (err) { toast(err.message); return; }
    for (const id of ids) await purgeBand(id);
    setSpace(null);
    toast('Tu cuenta se borró.');
    rerender();
  }

  renderBands(cachedBands());
  refreshBands().then(renderBands).catch(() => {});
  paintStatus();

  root.append(header, h('div', { class: 'container account' },
    h('section', { class: 'panel' },
      h('div', { class: 'account-user' },
        memberAvatar(user, 'lg'),
        h('div', { class: 'account-user-text' },
          h('strong', {}, user.name || 'Sin nombre'),
          h('span', { class: 'muted' }, user.email)),
        h('button', { type: 'button', class: 'btn btn-ghost btn-sm', onclick: editName }, 'Cambiar nombre'),
        toolButton('logout', 'Salir', doLogout, { label: 'Salir de la cuenta' })),
      status),
    h('section', { class: 'panel' },
      h('div', { class: 'panel-head' },
        h('h2', { class: 'panel-title' }, 'Mis bandas'),
        h('div', { class: 'panel-actions' },
          h('button', { type: 'button', class: 'btn btn-ghost btn-sm', onclick: joinDialog }, 'Unirme con un código'),
          h('button', { type: 'button', class: 'btn btn-teal btn-sm', onclick: createBand }, icon('plus', 18), 'Nueva banda'))),
      bandsEl),
    h('section', { class: 'panel danger-zone' },
      h('a', { class: 'btn btn-ghost', href: 'privacidad.html', target: '_blank', rel: 'noopener' }, 'Privacidad'),
      h('button', { type: 'button', class: 'btn btn-ghost btn-danger-text', onclick: doDelete }, icon('trash', 18), 'Borrar mi cuenta'))));

  return {
    refreshOnRemote: true,
    cleanup: () => window.removeEventListener('mi-atril:sync-state', paintStatus),
  };
}

// ── #/banda/:id ──
export async function bandView(root, { bandId }) {
  if (!isLoggedIn()) { location.replace('#/cuenta'); return; }
  let band;
  try {
    ({ band } = await api(`bands/${bandId}`));
    cacheBand(band);
  } catch (err) {
    band = cachedBands().find((b) => b.id === bandId);
    if (!band || err.status === 404) { toast('Esa banda no existe o ya no sos parte.'); location.replace('#/cuenta'); return; }
    toast('Sin conexión: mostrando lo último que se sabe de la banda.');
  }
  const me = currentUser();
  const isAdmin = band.role === 'admin';
  const reload = () => rerender();

  const call = async (path, opts, done) => {
    try { const res = await api(path, opts); await done?.(res); } catch (err) { toast(err.message); }
  };
  const inviteLink = (code) => `${siteUrl()}#/unirse/${code}`;

  async function shareInvite() {
    const url = inviteLink(band.inviteCode);
    const text = `Sumate a ${band.name} en Mi Atril: ${url}`;
    if (navigator.share) {
      try { await navigator.share({ title: `Mi Atril · ${band.name}`, text, url }); return; } catch (err) { if (err?.name === 'AbortError') return; }
    }
    try { await navigator.clipboard.writeText(url); toast('Link copiado. Pegalo en el grupo de la banda.'); } catch { toast(url); }
  }
  async function rotate() {
    if (!(await confirmDialog('¿Generar un código nuevo? El anterior deja de servir (los que ya entraron siguen en la banda).', { ok: 'Generar' }))) return;
    call(`bands/${band.id}/invite/rotate`, { method: 'POST' }, reload);
  }
  async function rename() {
    const name = await nameDialog('Nombre de la banda', { value: band.name });
    if (name) call(`bands/${band.id}/rename`, { method: 'POST', body: { name } }, ({ band: b }) => { cacheBand(b); reload(); });
  }
  async function setRole(m, role) {
    const msg = role === 'admin' ? `¿Hacer admin a ${m.name || m.email}? Va a poder invitar y sacar músicos.` : `¿Sacarle el rol de admin a ${m.name || m.email}?`;
    if (await confirmDialog(msg, { ok: 'Confirmar' })) call(`bands/${band.id}/members/${m.id}/role`, { method: 'POST', body: { role } }, reload);
  }
  async function removeMember(m) {
    if (await confirmDialog(`¿Sacar a ${m.name || m.email} de la banda? Deja de ver sus temas.`, { ok: 'Sacar', danger: true })) {
      call(`bands/${band.id}/members/${m.id}`, { method: 'DELETE' }, reload);
    }
  }
  async function forget() {
    await purgeBand(band.id);
    uncacheBand(band.id);
    if (currentSpace() === band.id) setSpace(null);
    bandsChanged();
    location.hash = '#/cuenta';
  }
  async function leave() {
    if (!(await confirmDialog(`¿Salir de ${band.name}? Sus temas se borran de este dispositivo (para los demás siguen).`, { ok: 'Salir de la banda', danger: true }))) return;
    call(`bands/${band.id}/members/${me.id}`, { method: 'DELETE' }, async () => { toast(`Saliste de ${band.name}.`); await forget(); });
  }
  async function removeBand() {
    if (!(await confirmDialog(`¿Borrar ${band.name} para todos? Se borran sus temas, proyectos, marcas y audios del servidor. No se puede deshacer.`, { ok: 'Borrar banda', danger: true }))) return;
    call(`bands/${band.id}`, { method: 'DELETE' }, async () => { toast('Banda borrada.'); await forget(); });
  }

  async function changeLogo() {
    const file = await pickImage();
    if (!file) return;
    try {
      const blob = await squareJpeg(file);
      logoBtn.disabled = true;
      await uploadBandLogo(band.id, blob);
      toast('Logo cargado. Los demás músicos lo van a ver al sincronizar.');
      bandsChanged();
      reload();
    } catch (err) {
      toast(err.message || 'No se pudo cargar el logo.');
      logoBtn.disabled = false;
    }
  }
  async function dropLogo() {
    try {
      await removeBandLogo(band.id);
      toast('Logo quitado.');
      bandsChanged();
      reload();
    } catch (err) { toast(err.message); }
  }

  const logoBtn = isAdmin && h('button', { type: 'button', class: 'btn btn-ghost btn-sm', onclick: changeLogo }, icon('image', 18), band.logoAt ? 'Cambiar logo' : 'Cargar logo');
  const members = (band.members || []).slice().sort((a, b) => (b.role === 'admin') - (a.role === 'admin') || (a.name || a.email).localeCompare(b.name || b.email, 'es'));

  root.append(
    h('header', { class: 'topbar' },
      h('a', { class: 'icon-btn', href: '#/cuenta', 'aria-label': 'Volver', title: 'Volver' }, icon('back')),
      h('h1', { class: 'topbar-title' }, band.name),
      h('div', { class: 'topbar-actions' },
        isAdmin && h('button', { type: 'button', class: 'btn btn-ghost btn-sm', onclick: rename }, 'Renombrar'),
        h('button', { type: 'button', class: 'btn btn-teal btn-sm', onclick: () => { setSpace(band.id); location.hash = '#/'; } }, 'Ver sus temas'))),
    h('div', { class: 'container account' },
      h('section', { class: 'panel band-hero' },
        isAdmin
          ? h('button', { type: 'button', class: 'band-hero-logo', onclick: changeLogo, title: band.logoAt ? 'Cambiar logo' : 'Cargar logo', 'aria-label': band.logoAt ? 'Cambiar logo' : 'Cargar logo' },
            bandAvatar(band, { size: 96, fallback: 'image' }))
          : bandAvatar(band, { size: 96 }),
        h('div', { class: 'band-hero-text' },
          h('strong', {}, band.name),
          h('span', { class: 'muted' }, isAdmin
            ? (band.logoAt ? 'Este es el logo que ven todos en la banda.' : 'Cargale un logo: se ve arriba y en el menú de espacios de todos los músicos.')
            : `${members.length} músico${members.length === 1 ? '' : 's'}`),
          isAdmin && h('div', { class: 'panel-actions' },
            logoBtn,
            band.logoAt && h('button', { type: 'button', class: 'btn btn-ghost btn-sm', onclick: dropLogo }, icon('close', 18), 'Quitar logo')))),
      isAdmin && band.inviteCode && h('section', { class: 'panel invite' },
        h('div', { class: 'panel-head' },
          h('h2', { class: 'panel-title' }, 'Invitar músicos'),
          h('span', { class: 'muted' }, 'Mandales el link o el código')),
        h('div', { class: 'invite-row' },
          h('code', { class: 'invite-code' }, band.inviteCode),
          h('button', { type: 'button', class: 'btn btn-red', onclick: shareInvite }, icon('share', 18), 'Compartir link'),
          iconButton('refresh', 'Generar un código nuevo', rotate))),
      h('section', { class: 'panel' },
        h('div', { class: 'panel-head' },
          h('h2', { class: 'panel-title' }, 'Músicos'),
          h('span', { class: 'muted' }, `${members.length}`)),
        h('ul', { class: 'member-list' }, members.map((m) => h('li', { class: 'member-row' },
          memberAvatar(m, 'md'),
          h('div', { class: 'member-text' },
            h('strong', {}, (m.name || m.email) + (m.id === me.id ? ' (vos)' : '')),
            h('span', { class: 'muted' }, m.role === 'admin' ? 'Admin' : 'Músico')),
          isAdmin && m.id !== me.id && h('div', { class: 'member-actions' },
            h('button', { type: 'button', class: 'btn btn-ghost btn-sm', onclick: () => setRole(m, m.role === 'admin' ? 'member' : 'admin') }, m.role === 'admin' ? 'Quitar admin' : 'Hacer admin'),
            iconButton('close', `Sacar a ${m.name || m.email}`, () => removeMember(m), 'icon-btn-danger')))))),
      h('section', { class: 'panel danger-zone' },
        h('button', { type: 'button', class: 'btn btn-ghost', onclick: leave }, icon('logout', 18), 'Salir de la banda'),
        isAdmin && h('button', { type: 'button', class: 'btn btn-ghost btn-danger-text', onclick: removeBand }, icon('trash', 18), 'Borrar la banda'))),
  );
  syncNow();
  return { refreshOnRemote: true };
}

// ── #/unirse/:code ──
export async function joinView(root, { code }) {
  const clean = cleanCode(code);
  if (!CODE_RE.test(clean)) { toast('Ese link de invitación no es válido.'); location.replace('#/cuenta'); return; }
  if (!isLoggedIn()) {
    sessionStorage.setItem(PENDING_JOIN_KEY, clean);
    root.append(h('div', { class: 'container account' },
      h('section', { class: 'panel account-intro' },
        h('img', { src: 'assets/logo-360.webp', alt: '', width: 120, height: 120 }),
        h('h2', {}, 'Te invitaron a una banda'),
        h('p', {}, 'Entrá con tu mail para sumarte. Vas a ver los temas, proyectos y audios de la banda.'),
        h('button', {
          type: 'button', class: 'btn btn-red btn-lg',
          onclick: async () => { if (await loginDialog()) rerender(); },
        }, 'Entrar y unirme'))));
    return {};
  }
  sessionStorage.removeItem(PENDING_JOIN_KEY);
  const band = await joinBand(clean);
  location.replace(band ? '#/' : '#/cuenta');
}

const rerender = () => window.dispatchEvent(new CustomEvent('mi-atril:rerender'));
