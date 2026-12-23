import { h, icon, addIcon, showDialog, avatar, toast } from '../ui.js';
import { projects, songs } from '../db.js';
import { formatTime } from '../audio.js';
import { homeHeader } from './home.js';
import { currentSpace } from '../space.js';

const byRecent = (a, b) => b.updatedAt - a.updatedAt;
const PROJECT_COLORS = ['#0f5c55', '#a8261a', '#b8862a', '#35587f', '#6a4a86', '#3d6b3a'];
const hashOf = (str) => [...String(str)].reduce((n, c) => (n * 31 + c.codePointAt(0)) >>> 0, 7);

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
  // Temas del espacio, para mostrar la lista y la duración del show en cada cajita.
  let songById = new Map((await songs.inSpace(currentSpace())).map((s) => [s.id, s]));
  const list = h('div', { class: 'project-grid' });
  const count = h('span', { class: 'count' });

  async function create() {
    const project = await createProjectDialog();
    if (project) { toast('Proyecto creado.'); location.hash = `#/proyecto/${project.id}`; }
  }

  function card(p) {
    const list = p.songIds.map((id) => songById.get(id)).filter(Boolean);
    const n = list.length;
    const total = list.reduce((sum, s) => sum + (s.duration || 0), 0);
    const timed = list.filter((s) => s.duration > 0).length;
    const accent = PROJECT_COLORS[hashOf(p.id) % PROJECT_COLORS.length];
    const ticket = h('a', { class: 'project-card', href: `#/proyecto/${p.id}` },
      h('div', { class: 'project-card-main' },
        h('div', { class: 'project-card-head' },
          h('span', { class: 'project-card-badge', 'aria-hidden': 'true' }, icon('setlist', 20)),
          h('h3', { class: 'project-card-title' }, p.name)),
        n
          ? h('ol', { class: 'project-card-setlist' },
            list.slice(0, 3).map((s) => h('li', {}, h('span', { class: 'pc-song' }, s.title), s.key && h('span', { class: 'pc-key' }, s.key))),
            n > 3 && h('li', { class: 'pc-more' }, `y ${n - 3} más…`))
          : h('p', { class: 'project-card-empty' }, 'Todavía sin temas. Entrá y agregalos.'),
        h('div', { class: 'project-card-foot' },
          h('div', { class: 'avatar-row' },
            p.musicians.length
              ? p.musicians.slice(0, 6).map((m) => avatar(m, 'sm'))
              : h('span', { class: 'project-card-nomus' }, icon('users', 15), 'Sin músicos')))),
      h('div', { class: 'project-card-stub' },
        h('strong', {}, String(n)),
        h('span', {}, n === 1 ? 'tema' : 'temas'),
        total > 0 && h('span', { class: 'pc-time', title: timed < n ? `Duración de ${timed} de ${n} temas` : 'Duración total' }, icon('clock', 13), `${timed < n ? '~' : ''}${formatTime(total)}`)));
    ticket.style.setProperty('--accent', accent);
    return ticket;
  }

  function render() {
    count.textContent = all.length ? `${all.length} proyecto${all.length === 1 ? '' : 's'}` : '';
    list.replaceChildren(...(all.length ? all.map(card) : [h('div', { class: 'empty' },
      h('div', { class: 'empty-icon' }, icon('users', 48)),
      h('h2', {}, 'Armá tu primer proyecto'),
      h('p', {}, 'Un proyecto es una lista de temas para un show o un ensayo, con los músicos que tocan. Cada uno marca su parte con su color.'),
      h('button', { type: 'button', class: 'btn btn-red btn-lg', onclick: create }, addIcon('setlist'), 'Nuevo proyecto'))]));
  }

  root.append(
    homeHeader({
      active: 'projects',
      subtitle: count,
      action: h('button', { type: 'button', class: 'btn btn-red', onclick: create, title: 'Nuevo proyecto' }, addIcon('setlist'), h('span', { class: 'hide-sm' }, 'Nuevo proyecto')),
      onSpaceChange: () => window.dispatchEvent(new CustomEvent('mi-atril:rerender')),
    }),
    h('div', { class: 'container' }, list),
  );
  render();
  return { refreshOnRemote: true };
}
