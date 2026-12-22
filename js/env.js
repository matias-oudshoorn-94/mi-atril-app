// Dónde corre la app. En la web, la API está en el mismo dominio (/api).
// En la app de iPad (Capacitor) la página es local (capacitor://localhost) y
// la API está en el servidor de Hostinger.
export const SERVER = 'https://appmiatril.com.ar/';

export const isNative = () => !!window.Capacitor?.isNativePlatform?.();

/** Dirección pública de la app (para los links de invitación). */
export const siteUrl = () => (isNative() ? SERVER : new URL('./', document.baseURI).href.replace(/#.*$/, ''));

/** Base de la API. */
export const apiBase = () => (isNative() ? SERVER + 'api/' : new URL('api/', document.baseURI).href);
