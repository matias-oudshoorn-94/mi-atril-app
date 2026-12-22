import { h, icon, showDialog, avatar, toast } from '../ui.js';
import { projects } from '../db.js';
import { homeHeader } from './home.js';
import { currentSpace } from '../space.js';

const byRecent = (a, b) => b.updatedAt - a.updatedAt;

/** Pide un nombre y crea el proyecto. Devuelve el proyecto o null. */
export async function createProjectDialog() {
  const name = h('input', { class: 'field-input', placeholder: 'Ej: Show en La Trastienda', maxlength: 120, autocomplete: 'off', autofocus: true });
  const ok = await showDialog({
    title: 'Nuevo proyecto',
    body: [h('label', { class: 'field' }, h('span', { class: 'field-label' }, 'Nombre'), name)],
    actions: [
      { label: 'Cancelar', value: false },
      { label: 'Crear', value: true, class: 'btn-red', primary: true, validate: () => !!name.value.trim() || (name.focus(), false) },
    ],
  });
  return ok ? projects.put({ name: name.value, bandId: currentSpace() }) : null;
}

export default async function projectList(root) {
  const load = async () => (await projects.inSpace(currentSpace())).sort(byRecent);
  let all = await load();
  const list = h('div', { class: 'project-grid' });
  const count = h('span', { class: 'count' });

  async function create() {
    const project = await createProjectDialog();
    if (project) { toast('Proyecto creado.'); location.hash = `#/proyecto/${project.id}`; }
  }

  function card(p) {
    const n = p.songIds.length;
    return h('a', { class: 'project-card', href: `#/proyecto/${p.id}` },
      h('div', { class: 'project-card-top' },
        h('h3', { class: 'project-card-title' }, p.name),
        h('span', { class: 'project-card-count' }, `${n} tema${n === 1 ? '' : 's'}`)),
      h('div', { class: 'avatar-row' },
        p.musicians.length
          ? p.musicians.map((m) => avatar(m, 'sm'))
          : h('span', { class: 'muted' }, 'Sin músicos todavía')));
  }

  function render() {
    count.textContent = all.length ? `${all.length} proyecto${all.length === 1 ? '' : 's'}` : '';
    list.replaceChildren(...(all.length ? all.map(card) : [h('div', { class: 'empty' },
      h('div', { class: 'empty-icon' }, icon('users', 48)),
      h('h2', {}, 'Armá tu primer proyecto'),
      h('p', {}, 'Un proyecto es una lista de temas para un show o un ensayo, con los músicos que tocan. Cada uno marca su parte con su color.'),
      h('button', { type: 'button', class: 'btn btn-red btn-lg', onclick: create }, icon('plus'), 'Nuevo proyecto'))]));
  }

  root.append(
    homeHeader({
      active: 'projects',
      subtitle: count,
      action: h('button', { type: 'button', class: 'btn btn-red', onclick: create }, icon('plus'), h('span', { class: 'hide-sm' }, 'Nuevo proyecto')),
      onImported: async () => { all = await load(); render(); },
      onSpaceChange: () => window.dispatchEvent(new CustomEvent('mi-atril:rerender')),
    }),
    h('div', { class: 'container' }, list),
  );
  render();
  return { refreshOnRemote: true };
}
