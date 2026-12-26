// Modo show: se arranca desde un proyecto y dura mientras se va de tema en tema.
// Muestra lo que sigue, cuánto falta y un botón grande de ▶/⏸ (vive en esta pestaña).
const KEY = 'mi-atril:show';

export function startShow(projectId) {
  sessionStorage.setItem(KEY, JSON.stringify({ projectId, at: Date.now() }));
}
export function showFor(projectId) {
  try {
    const s = JSON.parse(sessionStorage.getItem(KEY));
    return s && s.projectId === projectId ? s : null;
  } catch {
    return null;
  }
}
export function endShow() {
  sessionStorage.removeItem(KEY);
}

/** "faltan ~24 min" sumando la duración de los temas que quedan (incluido el actual). */
export function remainingText(songsLeft) {
  const total = songsLeft.reduce((sum, s) => sum + (s.duration || 0), 0);
  const missing = songsLeft.some((s) => !s.duration);
  if (!total) return '';
  return `faltan ${missing ? '~' : ''}${Math.max(1, Math.round(total / 60))} min`;
}
