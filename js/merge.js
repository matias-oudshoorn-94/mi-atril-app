// Fusión de dos versiones de las anotaciones de un tema (misma lógica que api/lib/sync.php).
// Trazos: unión por id. Partes: unión por id, gana la edición más nueva.
// Lo borrado deja una "lápida" (su id) para que no reaparezca desde otro iPad.

const byId = (list) => new Map((Array.isArray(list) ? list : []).filter((x) => x && typeof x.id === 'string').map((x) => [x.id, x]));

export function mergeAnnotations(a = {}, b = {}) {
  const deletedStrokes = [...new Set([...(a.deletedStrokes || []), ...(b.deletedStrokes || [])])];
  const deletedParts = [...new Set([...(a.deletedParts || []), ...(b.deletedParts || [])])];
  const goneStrokes = new Set(deletedStrokes);
  const goneParts = new Set(deletedParts);

  const strokes = byId(a.strokes);
  for (const [id, s] of byId(b.strokes)) if (!strokes.has(id)) strokes.set(id, s);

  const parts = byId(a.parts);
  for (const [id, p] of byId(b.parts)) {
    if (!parts.has(id) || (p.updatedAt || 0) > (parts.get(id).updatedAt || 0)) parts.set(id, p);
  }

  const newer = (b.updatedAt || 0) >= (a.updatedAt || 0) ? b : a;
  return {
    ...newer,
    strokes: [...strokes.values()].filter((s) => !goneStrokes.has(s.id)),
    parts: [...parts.values()].filter((p) => !goneParts.has(p.id)),
    deletedStrokes: deletedStrokes.slice(-5000),
    deletedParts: deletedParts.slice(-1000),
    updatedAt: Math.max(a.updatedAt || 0, b.updatedAt || 0),
  };
}
