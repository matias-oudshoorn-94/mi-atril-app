// Cabecera de las pantallas principales: marca, pestañas y respaldo.
import { h, iconButton, toast, importSummary } from '../ui.js';
import { exportBackup, importBackup } from '../db.js';
import { shareJson, pickJson, fileName } from '../files.js';

export function homeHeader({ active, subtitle, action, onImported }) {
  async function backup() {
    const result = await shareJson(await exportBackup(), fileName('mi-atril-respaldo'), 'Respaldo de Mi Atril');
    if (result === 'downloaded') toast('Respaldo descargado.');
  }
  async function restore() {
    try {
      const data = await pickJson();
      if (!data) return;
      const result = await importBackup(data);
      toast(importSummary(result));
      onImported?.();
    } catch (err) {
      toast(err.message);
    }
  }
  const tab = (id, label, href) => h('a', { class: 'home-tab', href, 'aria-current': id === active ? 'page' : null }, label);

  return h('header', { class: 'topbar topbar-home' },
    h('div', { class: 'brand' },
      h('img', { src: 'assets/logo-360.webp', alt: '', class: 'brand-logo', width: 56, height: 56 }),
      h('div', {},
        h('h1', { class: 'brand-name' }, 'Mi Atril'),
        subtitle)),
    h('nav', { class: 'home-tabs', 'aria-label': 'Secciones' },
      tab('songs', 'Temas', '#/'),
      tab('projects', 'Proyectos', '#/proyectos')),
    h('div', { class: 'topbar-actions' },
      iconButton('upload', 'Importar respaldo o proyecto compartido', restore),
      iconButton('download', 'Guardar respaldo de todo', backup),
      action));
}
