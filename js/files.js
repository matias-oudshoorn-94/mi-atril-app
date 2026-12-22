// Compartir y descargar archivos. En iPad/iPhone abre la hoja de compartir
// del sistema (AirDrop, WhatsApp, Mail, Archivos); si no se puede, descarga.
import { h } from './ui.js';

const slug = (s) => String(s).normalize('NFD').replace(/\p{Diacritic}/gu, '')
  .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'mi-atril';

export const fileName = (base) => `${slug(base)}-${new Date().toISOString().slice(0, 10)}.json`;

function download(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = h('a', { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** Devuelve 'shared', 'downloaded' o 'cancelled'. */
export async function shareJson(data, name, title) {
  const json = JSON.stringify(data);
  const file = new File([json], name, { type: 'application/json' });
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title });
      return 'shared';
    } catch (err) {
      if (err?.name === 'AbortError') return 'cancelled';
      // Si compartir falla por otra razón, seguimos con la descarga.
    }
  }
  download(file, name);
  return 'downloaded';
}

/** Abre el selector de archivos y devuelve el JSON elegido (o null). */
export function pickJson() {
  return new Promise((resolve, reject) => {
    const input = h('input', { type: 'file', accept: 'application/json,.json', hidden: true });
    input.addEventListener('change', async () => {
      const file = input.files[0];
      input.remove();
      if (!file) return resolve(null);
      try { resolve(JSON.parse(await file.text())); }
      catch { reject(new Error('El archivo no es un JSON válido.')); }
    });
    // Safari necesita que el input esté en el documento.
    document.body.append(input);
    input.click();
  });
}
