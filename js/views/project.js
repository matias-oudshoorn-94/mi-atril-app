import { h, icon, iconButton, toast, showDialog, confirmDialog, avatar, normalizeSearch } from '../ui.js';
import { projects, songs, exportProject, moveProjectToBand, MUSICIAN_COLORS } from '../db.js';
import { bandName, pickBand } from '../space.js';
import { cachedBands } from '../api.js';
import { shareJson, fileName } from '../files.js';
import { byTitle } from './library.js';

const ROLES = ['Voz', 'Coros', 'Guitarra', 'Bajo', 'Batería', 'Teclados', 'Percusión', 'Vientos', 'Violín'];

/** Alta / edición de un músico. Devuelve el músico, 'delete' o null. */
async function musicianDialog(project, musician) {
  const used = new Set(project.musicians.filter((m) => m !== musician).map((m) => m.color));
  let color = musician?.color || MUSICIAN_COLORS.find((c) => !used.has(c)) || MUSICIAN_COLORS[0];
  const name = h('input', { class: 'field-input', value: musician?.name || '', placeholder: 'Ej: Juan', maxlength: 60, autocomplete: 'off', autofocus: true });
  const role = h('input', { class: 'field-input', value: musician?.role || '', placeholder: 'Ej: Guitarra y coros', maxlength: 60, autocomplete: 'off', list: 'roles' });
  const swatches = h('div', { class: 'swatches swatches-lg', role: 'radiogroup', 'aria-label': 'Color' });
  const renderSwatches = () => swatches.replaceChildren(...MUSICIAN_COLORS.map((c) => {
    const b = h('button', {
      type: 'button', class: 'swatch', role: 'radio', 'aria-checked': String(c === color), 'aria-label': `Color ${c}`,
      onclick: () => { color = c; renderSwatches(); },
    });
    b.style.backgroundColor = c;
    return b;
  }));
  renderSwatches();

  const result = await showDialog({
    title: musician ? 'Editar músico' : 'Agregar músico',
    body: [
      h('label', { class: 'field' }, h('span', { class: 'field-label' }, 'Nombre'), name),
      h('label', { class: 'field' }, h('span', { class: 'field-label' }, 'Qué toca'), role,
        h('datalist', { id: 'roles' }, ROLES.map((r) => h('option', { value: r })))),
      h('div', { class: 'field' }, h('span', { class: 'field-label' }, 'Color de sus marcas'), swatches),
    ],
    actions: [
      musician && { label: 'Quitar', value: 'delete', class: 'btn-ghost btn-danger-text', align: 'start' },
      { label: 'Cancelar', value: null },
      { label: musician ? 'Guardar' : 'Agregar', value: 'ok', class: 'btn-red', primary: true, validate: () => !!name.value.trim() || (name.focus(), false) },
    ].filter(Boolean),
  });
  if (result === 'delete') return 'delete';
  if (result !== 'ok') return null;
  return { id: musician?.id || crypto.randomUUID(), name: name.value.trim(), role: role.value.trim(), color };
}

/** Elegir temas de la biblioteca para sumar al proyecto. Devuelve ids. */
async function pickSongsDialog(allSongs, exclude) {
  const available = allSongs.filter((s) => !exclude.has(s.id));
  if (!available.length) {
    toast(allSongs.length ? 'Ya están todos tus temas en este proyecto.' : 'Primero agregá temas en la pestaña Temas.');
    return [];
  }
  const selected = new Set();
  const list = h('div', { class: 'pick-list' });
  const counter = h('span', { class: 'muted' });
  const renderList = (q = '') => {
    const nq = normalizeSearch(q.trim());
    list.replaceChildren(...available
      .filter((s) => !nq || normalizeSearch(`${s.title} ${s.artist}`).includes(nq))
      .map((s) => h('label', { class: 'pick-item' },
        h('input', {
          type: 'checkbox', checked: selected.has(s.id),
          onchange: (e) => { e.target.checked ? selected.add(s.id) : selected.delete(s.id); counter.textContent = `${selected.size} elegido${selected.size === 1 ? '' : 's'}`; },
        }),
        h('span', { class: 'pick-text' }, h('strong', {}, s.title), s.artist && h('span', { class: 'muted' }, ` · ${s.artist}`)))));
  };
  renderList();
  const search = h('input', { type: 'search', class: 'field-input', placeholder: 'Buscar…', autocomplete: 'off', oninput: (e) => renderList(e.target.value) });
  const ok = await showDialog({
    title: 'Agregar temas',
    className: 'dialog-wide',
    body: [search, list, counter],
    actions: [{ label: 'Cancelar', value: false }, { label: 'Agregar', value: true, class: 'btn-red', primary: true }],
  });
  // Mantener el orden alfabético de la biblioteca al agregarlos.
  return ok ? available.filter((s) => selected.has(s.id)).map((s) => s.id) : [];
}

export default async function projectView(root, { projectId }) {
  let project = await projects.get(projectId);
  if (!project) { toast('Ese proyecto no existe.'); location.replace('#/proyectos'); return; }
  // Un proyecto de banda solo puede tener temas de esa banda; uno personal, temas personales.
  let allSongs = (await songs.inSpace(project.bandId)).sort(byTitle);
  let songById = new Map(allSongs.map((s) => [s.id, s]));

  const save = async (changes) => { project = await projects.put({ ...project, ...changes }); render(); };

  const nameInput = h('input', {
    class: 'project-name-input', value: project.name, maxlength: 120, 'aria-label': 'Nombre del proyecto', autocomplete: 'off',
    onchange: () => { if (nameInput.value.trim()) save({ name: nameInput.value }); else nameInput.value = project.name; },
    onkeydown: (e) => { if (e.key === 'Enter') nameInput.blur(); },
  });

  const musiciansEl = h('div', { class: 'musician-list' });
  const setlistEl = h('ol', { class: 'setlist' });
  const playBtn = h('a', { class: 'btn btn-red' }, icon('play', 18), 'Tocar');

  async function addMusician() {
    const m = await musicianDialog(project);
    if (m && m !== 'delete') await save({ musicians: [...project.musicians, m] });
  }
  async function editMusician(musician) {
    const m = await musicianDialog(project, musician);
    if (m === 'delete') {
      if (await confirmDialog(`¿Quitar a ${musician.name} del proyecto? Sus marcas quedan como generales.`, { ok: 'Quitar', danger: true })) {
        await save({ musicians: project.musicians.filter((x) => x.id !== musician.id) });
      }
    } else if (m) {
      await save({ musicians: project.musicians.map((x) => (x.id === m.id ? m : x)) });
    }
  }
  async function addSongs() {
    const ids = await pickSongsDialog(allSongs, new Set(project.songIds));
    if (ids.length) { await save({ songIds: [...project.songIds, ...ids] }); toast(`Se agregaron ${ids.length} tema${ids.length === 1 ? '' : 's'}.`); }
  }
  function move(index, delta) {
    const ids = project.songIds.slice();
    const j = index + delta;
    if (j < 0 || j >= ids.length) return;
    [ids[index], ids[j]] = [ids[j], ids[index]];
    save({ songIds: ids });
  }
  async function removeSong(id) {
    const s = songById.get(id);
    if (await confirmDialog(`¿Sacar “${s?.title ?? 'este tema'}” de la lista? El tema sigue en tu biblioteca.`, { ok: 'Sacar', danger: true })) {
      save({ songIds: project.songIds.filter((x) => x !== id) });
    }
  }
  async function share() {
    try {
      const result = await shareJson(await exportProject(project.id), fileName(project.name), `Proyecto ${project.name}`);
      if (result === 'downloaded') toast('Archivo del proyecto descargado. Mandáselo a tus músicos para que lo importen.');
    } catch (err) {
      toast(err.message);
    }
  }
  async function moveToBand() {
    const bandId = await pickBand('El proyecto, con sus temas, audios y marcas,');
    if (!bandId) return;
    project = await moveProjectToBand(project.id, bandId);
    allSongs = (await songs.inSpace(project.bandId)).sort(byTitle);
    songById = new Map(allSongs.map((s) => [s.id, s]));
    toast(`“${project.name}” ahora es de ${bandName(bandId)}.`);
    window.dispatchEvent(new CustomEvent('mi-atril:rerender'));
  }
  async function remove() {
    const msg = project.bandId
      ? `¿Borrar el proyecto “${project.name}” y sus anotaciones para toda la banda ${bandName(project.bandId)}? Los temas siguen en la banda.`
      : `¿Borrar el proyecto “${project.name}” y sus anotaciones? Los temas siguen en tu biblioteca.`;
    if (!(await confirmDialog(msg, { ok: 'Borrar proyecto', danger: true }))) return;
    await projects.delete(project.id);
    toast('Proyecto borrado.');
    location.hash = '#/proyectos';
  }

  function render() {
    musiciansEl.replaceChildren(
      ...project.musicians.map((m) => h('button', { type: 'button', class: 'musician-chip', onclick: () => editMusician(m) },
        avatar(m),
        h('span', { class: 'musician-text' }, h('strong', {}, m.name), m.role && h('span', { class: 'muted' }, m.role)))),
      h('button', { type: 'button', class: 'musician-chip musician-add', onclick: addMusician }, icon('plus'), 'Agregar músico'));

    // Ignoramos temas que se borraron de la biblioteca.
    const ids = project.songIds.filter((id) => songById.has(id));
    setlistEl.replaceChildren(...(ids.length ? ids.map((id, i) => {
      const s = songById.get(id);
      return h('li', { class: 'setlist-item' },
        h('span', { class: 'setlist-num' }, String(i + 1)),
        h('a', { class: 'setlist-link', href: `#/proyecto/${project.id}/tema/${id}` },
          h('strong', {}, s.title),
          h('span', { class: 'muted' }, [s.artist, s.key && `Tono ${s.key}`].filter(Boolean).join(' · '))),
        h('div', { class: 'setlist-actions' },
          iconButton('up', 'Subir', () => move(project.songIds.indexOf(id), -1)),
          iconButton('down', 'Bajar', () => move(project.songIds.indexOf(id), 1)),
          iconButton('close', 'Sacar de la lista', () => removeSong(id))));
    }) : [h('li', { class: 'setlist-empty' }, 'La lista está vacía. Agregá temas de tu biblioteca.')]));

    playBtn.href = ids.length ? `#/proyecto/${project.id}/tema/${ids[0]}` : '#';
    playBtn.classList.toggle('is-disabled', !ids.length);
    playBtn.setAttribute('aria-disabled', String(!ids.length));
  }

  playBtn.addEventListener('click', (e) => { if (playBtn.classList.contains('is-disabled')) { e.preventDefault(); toast('Agregá temas para empezar.'); } });

  root.append(
    h('header', { class: 'topbar' },
      h('a', { class: 'icon-btn', href: '#/proyectos', 'aria-label': 'Volver a proyectos', title: 'Volver' }, icon('back')),
      nameInput,
      h('div', { class: 'topbar-actions' },
        project.bandId
          ? h('span', { class: 'space-badge is-band hide-sm' }, icon('users', 16), bandName(project.bandId))
          : cachedBands().length > 0 && h('button', { type: 'button', class: 'btn btn-ghost btn-sm hide-sm', onclick: moveToBand }, icon('users', 16), 'Pasar a banda'),
        iconButton('trash', 'Borrar proyecto', remove, 'icon-btn-danger'),
        iconButton('share', 'Compartir proyecto con los músicos', share),
        playBtn)),
    h('div', { class: 'container project' },
      h('section', { class: 'panel' },
        h('div', { class: 'panel-head' },
          h('h2', { class: 'panel-title' }, 'Músicos'),
          h('span', { class: 'muted' }, 'Cada uno marca su parte con su color')),
        musiciansEl),
      h('section', { class: 'panel' },
        h('div', { class: 'panel-head' },
          h('h2', { class: 'panel-title' }, 'Lista de temas'),
          h('button', { type: 'button', class: 'btn btn-teal btn-sm', onclick: addSongs }, icon('plus', 18), 'Agregar temas')),
        setlistEl)),
  );
  render();
  return { refreshOnRemote: true };
}
