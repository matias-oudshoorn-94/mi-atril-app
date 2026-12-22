// Página de inicio de la web: botón del App Store e invitaciones a bandas.
const btn = document.getElementById('store-btn');
const url = btn.dataset.storeUrl;
if (url) {
  btn.href = url;
  btn.removeAttribute('aria-disabled');
  document.getElementById('store-small').textContent = 'Descargalo en el';
} else {
  btn.addEventListener('click', (e) => e.preventDefault());
}

// Los links de invitación (…/#/unirse/CODIGO) llegan acá: mostrar el código para usarlo en la app.
const m = location.hash.match(/^#\/unirse\/([A-Za-z0-9-]{4,20})$/);
if (m) {
  document.getElementById('invite-code').textContent = m[1].toUpperCase();
  document.getElementById('invite').hidden = false;
}

// Quien usó la versión web vieja tenía un service worker: sacarlo.
navigator.serviceWorker?.getRegistrations().then((regs) => regs.forEach((r) => r.unregister())).catch(() => {});
