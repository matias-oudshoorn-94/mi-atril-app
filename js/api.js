// Cliente de la API de Mi Atril (mismo dominio, carpeta /api) y sesión del usuario.

import { apiBase } from './env.js';

const API = apiBase();
const SESSION_KEY = 'mi-atril:session';
const BANDS_KEY = 'mi-atril:bands';
const PERSONAL_KEY = 'mi-atril:personal-band';

export class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

// ── Sesión ──
let session = null;
try { session = JSON.parse(localStorage.getItem(SESSION_KEY)); } catch { session = null; }
if (!session?.token || !/^[0-9a-f]{64}$/.test(session.token)) session = null;

export const currentUser = () => session?.user ?? null;
export const isLoggedIn = () => !!session;

function setSession(value) {
  session = value;
  if (value) localStorage.setItem(SESSION_KEY, JSON.stringify(value));
  else localStorage.removeItem(SESSION_KEY);
  window.dispatchEvent(new CustomEvent('mi-atril:session'));
}

/** Bandas del usuario (cacheadas para poder usarlas sin conexión). */
export function cachedBands() {
  try { return JSON.parse(localStorage.getItem(BANDS_KEY)) || []; } catch { return []; }
}
/** Id del espacio Personal de la cuenta en el servidor (oculto: no es una banda de verdad). */
export const personalBandId = () => (session ? localStorage.getItem(PERSONAL_KEY) : null);

export function cacheBands(list) {
  localStorage.setItem(BANDS_KEY, JSON.stringify(list));
  window.dispatchEvent(new CustomEvent('mi-atril:bands'));
}
export function cacheBand(band) {
  const list = cachedBands().filter((b) => b.id !== band.id);
  cacheBands([...list, band].sort((a, b) => a.name.localeCompare(b.name, 'es')));
}
export function uncacheBand(bandId) {
  cacheBands(cachedBands().filter((b) => b.id !== bandId));
}

// ── Pedidos ──
export async function api(path, { method = 'GET', body, raw, type, signal } = {}) {
  const headers = {};
  if (session) headers['X-Auth-Token'] = session.token;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (type) headers['Content-Type'] = type;
  let res;
  try {
    res = await fetch(API + path, { method, headers, body: raw ?? (body !== undefined ? JSON.stringify(body) : undefined), signal, cache: 'no-store' });
  } catch {
    throw new ApiError(0, 'Sin conexión con el servidor.');
  }
  if (res.status === 401 && session) setSession(null); // sesión vencida
  const isJson = (res.headers.get('content-type') || '').includes('application/json');
  if (!res.ok) {
    const msg = isJson ? (await res.json().catch(() => ({}))).error : null;
    throw new ApiError(res.status, msg || `Error del servidor (${res.status}).`);
  }
  return isJson ? res.json() : res.blob();
}

// ── Cuenta ──
export const requestCode = (email) => api('auth/request', { method: 'POST', body: { email } });

export async function verifyCode(email, code) {
  const device = /iPad/.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && /Mac/.test(navigator.platform)) ? 'iPad'
    : /iPhone/.test(navigator.userAgent) ? 'iPhone' : 'Navegador';
  const { token, user } = await api('auth/verify', { method: 'POST', body: { email, code, device } });
  setSession({ token, user });
  await refreshBands().catch(() => {});
  return user;
}

export async function logout() {
  await api('auth/logout', { method: 'POST' }).catch(() => {});
  setSession(null);
  localStorage.removeItem(PERSONAL_KEY);
  cacheBands([]);
}

/** Borra la cuenta en el servidor (y sus bandas donde no queda nadie). */
export async function deleteAccount() {
  await api('me', { method: 'DELETE' });
  setSession(null);
  localStorage.removeItem(PERSONAL_KEY);
  cacheBands([]);
}

export async function updateName(name) {
  const { user } = await api('me', { method: 'POST', body: { name } });
  setSession({ ...session, user });
  return user;
}

export async function refreshBands() {
  const { bands, personalBandId: personal } = await api('bands');
  if (personal) localStorage.setItem(PERSONAL_KEY, personal);
  cacheBands(bands);
  return bands;
}
