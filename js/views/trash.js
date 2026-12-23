// Papelera: los temas borrados quedan 30 días antes de borrarse del todo.
// En una banda la papelera es de la banda: la ven y la usan todos los músicos.
import { h, icon, toast, undoToast, confirmDialog } from '../ui.js';
import { songs, TRASH_DAYS } from '../db.js';
import { currentSpace, bandName } from '../space.js';

const DAY = 24 * 60 * 60 * 1000;

/**
 * Manda el tema a la papelera sin preguntar: el aviso ofrece "Deshacer" unos segundos
 * (y después se puede recuperar desde la papelera durante 30 días).
 */
export async function trashWithUndo(song) {
  await songs.trash(song.id);
  const where = song.bandId ? ` de ${bandName(song.bandId)}` : '';
  undoToast(`“${song.title}” se fue a la papelera${where}.`, async () => {
    await songs.restore(song.id);
    toast(`“${song.title}” volvió.`);
    // Si se está viendo el listado o la papelera, se redibuja con el tema de vuelta.
    if (/^#?\/?(papelera)?$/.test(location.hash)) window.dispatchEvent(new CustomEvent('mi-atril:rerender'));
  });
}

export const daysLeft = (song, now = Date.now()) => Math.max(0, Math.ceil((song.deletedAt + TRASH_DAYS * DAY - now) / DAY));

export default async function trashView(root) {
  const space = currentSpace();
  await songs.purgeTrash();
  let all = await songs.trashed(space);
  const list = h('div', { class: 'trash-list' });
  const emptyBtn = h('button', { type: 'button', class: 'btn btn-ghost btn-sm btn-danger-text', onclick: emptyTrash }, icon('trash', 16), 'Vaciar');

  const reload = async () => { all = await songs.trashed(space); render(); };

  async function restore(song) {
    await songs.restore(song.id);
    toast(`“${song.title}” volvió a tus temas.`);
    reload();
  }
  async function destroy(song) {
    const msg = song.bandId
      ? `¿Borrar “${song.title}” para siempre? Se borra para todos los músicos de ${bandName(song.bandId)}, con sus marcas y audios. No se puede deshacer.`
      : `¿Borrar “${song.title}” para siempre, con sus marcas y audios? No se puede deshacer.`;
    if (!(await confirmDialog(msg, { ok: 'Borrar para siempre', danger: true }))) return;
    await songs.delete(song.id);
    toast('Tema borrado.');
    reload();
  }
  async function emptyTrash() {
    const n = all.length;
    const msg = `¿Borrar para siempre ${n === 1 ? 'el tema' : `los ${n} temas`} de la papelera${space ? ` de ${bandName(space)} (para todos los músicos)` : ''}? No se puede deshacer.`;
    if (!(await confirmDialog(msg, { ok: 'Vaciar papelera', danger: true }))) return;
    for (const s of all) await songs.delete(s.id);
    toast('Papelera vacía.');
    reload();
  }

  function row(song) {
    const left = daysLeft(song);
    return h('div', { class: 'trash-row' },
      h('div', { class: 'trash-info' },
        h('h3', { class: 'trash-title' }, song.title),
        h('p', { class: 'trash-meta' },
          `${song.artist || 'Artista desconocido'} · `,
          left <= 1 ? 'se borra hoy' : `se borra en ${left} días`)),
      h('div', { class: 'trash-actions' },
        h('button', { type: 'button', class: 'btn btn-teal btn-sm', onclick: () => restore(song) }, icon('undo', 16), 'Restaurar'),
        h('button', { type: 'button', class: 'icon-btn icon-btn-danger', 'aria-label': `Borrar “${song.title}” para siempre`, title: 'Borrar para siempre', onclick: () => destroy(song) }, icon('trash', 18))));
  }

  function render() {
    emptyBtn.hidden = !all.length;
    list.replaceChildren(...(all.length ? all.map(row) : [
      h('div', { class: 'empty' },
        h('div', { class: 'empty-icon' }, icon('trash', 44)),
        h('h2', {}, 'La papelera está vacía'),
        h('p', {}, `Los temas que borres quedan acá ${TRASH_DAYS} días, por si te arrepentís.`)),
    ]));
  }

  root.append(
    h('header', { class: 'topbar' },
      h('a', { class: 'icon-btn', href: '#/', 'aria-label': 'Volver', title: 'Volver' }, icon('back')),
      h('h1', { class: 'topbar-title' }, space ? `Papelera · ${bandName(space)}` : 'Papelera'),
      h('div', { class: 'topbar-actions' }, emptyBtn)),
    h('div', { class: 'container' },
      h('p', { class: 'trash-hint muted' }, `Los temas se borran del todo a los ${TRASH_DAYS} días.`),
      list));
  render();
  return { refreshOnRemote: true };
}
