// Logo de la banda: lo carga un administrador (recortado cuadrado y chico) y lo ven todos
// los músicos. Se guarda en el dispositivo, así se ve sin internet.
import { api, cacheBand } from './api.js';
import { artworkStore } from './db.js';
import { h, icon } from './ui.js';

const SIZE = 256;
const urls = new Map();    // bandId → { at, url }
const pending = new Map(); // `${bandId}:${at}` → promesa

const storeKey = (bandId) => `band-logo:${bandId}`;

/** URL del logo de la banda (para un <img>), o null si no tiene o no se pudo bajar. */
export function bandLogoUrl(band) {
  const at = band?.logoAt || 0;
  if (!band?.id || !at) return Promise.resolve(null);
  const known = urls.get(band.id);
  if (known?.at === at) return Promise.resolve(known.url);
  const key = `${band.id}:${at}`;
  if (!pending.has(key)) pending.set(key, load(band.id, at).finally(() => pending.delete(key)));
  return pending.get(key);
}

/** La URL ya cargada en esta sesión (sin esperar), para dibujar sin parpadeo. */
export function bandLogoNow(band) {
  const known = band?.id && urls.get(band.id);
  return known && known.at === (band.logoAt || 0) ? known.url : null;
}

async function load(bandId, at) {
  const saved = await artworkStore.get(storeKey(bandId)).catch(() => null);
  if (saved?.blob && saved.at === at) return remember(bandId, at, saved.blob);
  try {
    const blob = await api(`bands/${bandId}/logo?v=${at}`);
    if (!(blob instanceof Blob) || !blob.size) throw new Error('sin imagen');
    await artworkStore.put({ key: storeKey(bandId), blob, at }).catch(() => {});
    return remember(bandId, at, blob);
  } catch {
    // Sin conexión: mejor el logo anterior que nada (no se recuerda, así se reintenta).
    return saved?.blob ? URL.createObjectURL(saved.blob) : null;
  }
}

function remember(bandId, at, blob) {
  const old = urls.get(bandId);
  if (old?.url) URL.revokeObjectURL(old.url);
  const url = URL.createObjectURL(blob);
  urls.set(bandId, { at, url });
  return url;
}

const initials = (name = '') => name.trim().split(/\s+/).slice(0, 2).map((w) => w[0] || '').join('').toUpperCase() || '?';

/**
 * Cuadradito con el logo de la banda; mientras carga (o si no tiene) muestra las iniciales
 * o el ícono indicado.
 */
export function bandAvatar(band, { size = 40, fallback = 'initials', className = '' } = {}) {
  const box = h('span', { class: `band-logo ${className}`.trim(), 'aria-hidden': 'true' });
  box.style.setProperty('--logo-size', `${size}px`);
  const placeholder = () => (fallback === 'initials' ? h('span', { class: 'band-logo-initials' }, initials(band?.name)) : icon(fallback, Math.round(size * 0.6)));
  const show = (url) => {
    box.classList.toggle('has-logo', !!url);
    box.replaceChildren(url ? h('img', { src: url, alt: '' }) : placeholder());
  };
  show(bandLogoNow(band));
  if (band?.logoAt && !bandLogoNow(band)) bandLogoUrl(band).then((url) => url && show(url));
  return box;
}

/** Deja elegir una imagen (fototeca, cámara o archivo). Devuelve el File o null. */
export function pickImage() {
  return new Promise((resolve) => {
    const input = h('input', { type: 'file', accept: 'image/*', class: 'visually-hidden', tabindex: '-1' });
    let done = false;
    const finish = (file) => { if (done) return; done = true; input.remove(); resolve(file || null); };
    input.addEventListener('change', () => finish(input.files?.[0]));
    input.addEventListener('cancel', () => finish(null));
    document.body.append(input);
    input.click();
  });
}

/** Recorta al centro, cuadrado, y achica a 256×256 en JPEG. */
export async function squareJpeg(file) {
  const img = await decode(file);
  const w = img.width || img.naturalWidth;
  const hgt = img.height || img.naturalHeight;
  if (!w || !hgt) throw new Error('No se pudo leer la imagen.');
  const side = Math.min(w, hgt);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = SIZE;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff'; // los PNG transparentes quedan sobre blanco
  ctx.fillRect(0, 0, SIZE, SIZE);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, (w - side) / 2, (hgt - side) / 2, side, side, 0, 0, SIZE, SIZE);
  img.close?.();
  const blob = await new Promise((res) => canvas.toBlob(res, 'image/jpeg', 0.86));
  if (!blob) throw new Error('No se pudo preparar la imagen.');
  return blob;
}

async function decode(file) {
  if (!/^image\//.test(file.type || 'image/')) throw new Error('Eso no es una imagen.');
  if (window.createImageBitmap) {
    try { return await createImageBitmap(file, { imageOrientation: 'from-image' }); } catch { /* sigue con <img> */ }
  }
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return img;
  } catch {
    throw new Error('No se pudo abrir la imagen (probá con JPG o PNG).');
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Sube el logo (ya recortado) y actualiza la banda guardada. */
export async function uploadBandLogo(bandId, blob) {
  const res = await api(`bands/${bandId}/logo`, { method: 'POST', raw: blob, type: 'image/jpeg' });
  await artworkStore.put({ key: storeKey(bandId), blob, at: res.band.logoAt }).catch(() => {});
  remember(bandId, res.band.logoAt, blob);
  cacheBand(res.band);
  return res.band;
}

export async function removeBandLogo(bandId) {
  const res = await api(`bands/${bandId}/logo`, { method: 'DELETE' });
  const old = urls.get(bandId);
  if (old?.url) URL.revokeObjectURL(old.url);
  urls.delete(bandId);
  cacheBand(res.band);
  return res.band;
}
