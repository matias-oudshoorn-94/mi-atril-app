// Sincronizador de bandas. Cada dispositivo trabaja con su copia local; acá se
// suben los cambios pendientes (outbox) y se bajan los de los demás.
// Corre al abrir la app, al volver a ella, al recuperar conexión, unos segundos
// después de cada cambio local y cada 15 s mientras la app está a la vista.
import { api, ApiError, isLoggedIn, cachedBands, cacheBand, uncacheBand, refreshBands, personalBandId } from './api.js';
import { outbox, meta, serializeForSync, applyRemote, clips, clipsMissingBlob, purgeBand, PERSONAL } from './db.js';
import { toast } from './ui.js';

const INTERVAL_MS = 15_000;
let running = false;
let again = false;
let timer = 0;
let debounce = 0;
let lastBandsRefresh = 0;

export const syncState = { status: 'idle', lastSync: 0, pending: 0 }; // idle | syncing | offline | error

function setStatus(status) {
  syncState.status = status;
  window.dispatchEvent(new CustomEvent('mi-atril:sync-state', { detail: { ...syncState } }));
}

const fetchClip = (bandId) => (clipId) => api(`bands/${bandId}/files/${clipId}`);

/**
 * Sincroniza una banda. Con `personal`, `bandId` es el espacio Personal de la cuenta:
 * se sube lo Personal de este dispositivo y lo que baja queda como Personal.
 */
async function syncBand(bandId, { personal = false } = {}) {
  // 1) Subir los archivos de audio nuevos antes que sus datos.
  const pending = await outbox.forBand(personal ? PERSONAL : bandId);
  for (const e of pending) {
    if (e.kind !== 'clip' || e.deleted) continue;
    const clip = await clips.get(e.id);
    if (clip?.blob && !clip.uploaded) {
      await api(`bands/${bandId}/files/${clip.id}`, { method: 'POST', raw: clip.blob, type: clip.blob.type || clip.mime });
      await clips.markUploaded(clip);
    }
  }
  // 2) Armar la lista de cambios.
  const changes = [];
  for (const e of pending) {
    const data = e.deleted ? null : await serializeForSync(e.kind, e.id);
    changes.push(data
      ? { kind: e.kind, id: e.id, updatedAt: data.updatedAt ?? e.at, data }
      : { kind: e.kind, id: e.id, updatedAt: e.at, deleted: true });
  }
  const sent = new Map(changes.map((c) => [`${c.kind}:${c.id}`, c.updatedAt]));
  // 3) Subir y bajar (en páginas si hay mucho para bajar).
  let since = await meta.get(`rev:${bandId}`, 0);
  let first = true;
  const changed = new Set();
  for (;;) {
    const res = await api(`bands/${bandId}/sync`, { method: 'POST', body: { since, changes: first ? changes : [] } });
    if (first) { await outbox.done(pending); first = false; }
    for (const ch of res.changes) {
      const key = `${ch.kind}:${ch.id}`;
      // Lo que acabo de subir vuelve en la bajada: no es un cambio nuevo para este dispositivo.
      const echo = !ch.deleted && sent.get(key) === ch.updatedAt;
      const before = echo && ch.kind === 'annotation' ? JSON.stringify(await serializeForSync('annotation', ch.id)) : null;
      if (!(await applyRemote(bandId, ch, { fetchClip: fetchClip(bandId), personal }))) continue;
      if (!echo) changed.add(key);
      else if (before !== null && before !== JSON.stringify(await serializeForSync('annotation', ch.id))) changed.add(key);
    }
    since = res.rev;
    await meta.set(`rev:${bandId}`, since);
    if (!personal) cacheBand(res.band);
    if (!res.more) break;
  }
  // 4) Reintentar audios que no se pudieron bajar antes.
  for (const c of await clipsMissingBlob(personal ? null : bandId)) {
    try {
      await clips.markUploaded({ ...c, blob: await fetchClip(bandId)(c.id) });
      changed.add(`clip:${c.id}`);
    } catch { /* se reintenta en la próxima */ }
  }
  return changed;
}

/** Sincroniza todas las bandas. Seguro de llamar muchas veces (se encolan). */
export async function syncNow() {
  if (!isLoggedIn()) return;
  if (running) { again = true; return; }
  running = true;
  setStatus('syncing');
  const changed = new Set();
  try {
    if (Date.now() - lastBandsRefresh > 60_000) {
      const names = new Map(cachedBands().map((b) => [b.id, b.name]));
      const before = new Set(names.keys());
      const bands = await refreshBands();
      lastBandsRefresh = Date.now();
      // Bandas de las que me sacaron (o que se borraron): limpiar este dispositivo.
      for (const id of before) {
        if (bands.some((b) => b.id === id)) continue;
        await purgeBand(id);
        changed.add('band:' + id);
        toast(`Ya no sos parte de la banda “${names.get(id) ?? ''}”.`);
      }
    }
    // Lo Personal, guardado en la cuenta. La primera vez se sube todo lo que ya había acá.
    const personalId = personalBandId();
    if (personalId) {
      if (!(await meta.get(`seeded:${personalId}`, false))) {
        await outbox.seedPersonal();
        await meta.set(`seeded:${personalId}`, true);
      }
      for (const key of await syncBand(personalId, { personal: true })) changed.add(key);
    }
    for (const band of cachedBands()) {
      try {
        for (const key of await syncBand(band.id)) changed.add(key);
      } catch (err) {
        if (err instanceof ApiError && err.status === 404) {
          await purgeBand(band.id);
          uncacheBand(band.id);
          changed.add('band:' + band.id);
          toast(`Ya no sos parte de la banda “${band.name}”.`);
        } else throw err;
      }
    }
    syncState.lastSync = Date.now();
    syncState.pending = await outbox.count();
    setStatus('idle');
  } catch (err) {
    syncState.pending = await outbox.count().catch(() => syncState.pending);
    setStatus(err instanceof ApiError && err.status === 0 ? 'offline' : 'error');
    if (!(err instanceof ApiError)) console.error(err);
  } finally {
    running = false;
    if (changed.size) window.dispatchEvent(new CustomEvent('mi-atril:remote', { detail: { changed } }));
    if (again) { again = false; syncNow(); }
  }
}

/** Arranca la sincronización automática. */
export function startSync() {
  const schedule = () => { clearTimeout(debounce); debounce = setTimeout(syncNow, 1500); };
  window.addEventListener('mi-atril:dirty', schedule);
  window.addEventListener('online', syncNow);
  window.addEventListener('mi-atril:session', () => { lastBandsRefresh = 0; syncNow(); });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') syncNow(); });
  clearInterval(timer);
  timer = setInterval(() => { if (document.visibilityState === 'visible') syncNow(); }, INTERVAL_MS);
  syncNow();
}

/** Fuerza a releer la lista de bandas en la próxima sincronización. */
export function bandsChanged() {
  lastBandsRefresh = 0;
  syncNow();
}
