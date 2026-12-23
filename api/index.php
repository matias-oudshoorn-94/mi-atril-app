<?php
// API de Mi Atril. Todas las rutas pasan por acá (ver .htaccess).
declare(strict_types=1);

require __DIR__ . '/lib/core.php';
require __DIR__ . '/lib/mail.php';
require __DIR__ . '/lib/auth.php';
require __DIR__ . '/lib/bands.php';
require __DIR__ . '/lib/sync.php';
require __DIR__ . '/lib/artwork.php';

header('X-Content-Type-Options: nosniff');
header('Referrer-Policy: no-referrer');
header('Cache-Control: no-store');

$method = $_SERVER['REQUEST_METHOD'] ?? 'GET';

// La app de iPad (Capacitor) corre en capacitor://localhost: solo ese origen extra puede
// usar la API. La sesión va en el header X-Auth-Token (sin cookies), así que no hay CSRF.
$origin = $_SERVER['HTTP_ORIGIN'] ?? '';
if ($origin === 'capacitor://localhost') {
    header('Access-Control-Allow-Origin: ' . $origin);
    header('Access-Control-Allow-Headers: Content-Type, X-Auth-Token');
    header('Access-Control-Allow-Methods: GET, POST, DELETE');
    header('Access-Control-Max-Age: 86400');
    header('Vary: Origin');
}
if ($method === 'OPTIONS') { http_response_code(204); exit; }
// Ruta relativa a /api/ — funciona con .htaccess (/api/bands/…) o sin él (/api/index.php?r=bands/…).
$path = $_GET['r'] ?? (string) parse_url($_SERVER['REQUEST_URI'] ?? '/', PHP_URL_PATH);
$path = trim(preg_replace('#^.*?/api/(index\.php/?)?#', '', $path), '/');

$U = '([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})';
$routes = [
    ['GET', 'health', 'health'],
    ['GET', 'artwork', 'artwork_get'],
    ['POST', 'auth/request', 'auth_request'],
    ['POST', 'auth/verify', 'auth_verify'],
    ['POST', 'auth/logout', 'auth_logout'],
    ['GET', 'me', 'me_get'],
    ['POST', 'me', 'me_update'],
    ['DELETE', 'me', 'me_delete'],
    ['GET', 'bands', 'bands_list'],
    ['POST', 'bands', 'bands_create'],
    ['POST', 'bands/join', 'bands_join'],
    ['GET', "bands/$U", 'bands_get'],
    ['POST', "bands/$U/rename", 'bands_rename'],
    ['POST', "bands/$U/invite/rotate", 'bands_rotate_invite'],
    ['POST', "bands/$U/members/$U/role", 'bands_set_role'],
    ['DELETE', "bands/$U/members/$U", 'bands_remove_member'],
    ['DELETE', "bands/$U", 'bands_delete'],
    ['POST', "bands/$U/logo", 'band_logo_upload'],
    ['GET', "bands/$U/logo", 'band_logo_get'],
    ['DELETE', "bands/$U/logo", 'band_logo_delete'],
    ['POST', "bands/$U/sync", 'sync_band'],
    ['POST', "bands/$U/files/$U", 'file_upload'],
    ['GET', "bands/$U/files/$U", 'file_download'],
];

try {
    foreach ($routes as [$m, $pattern, $handler]) {
        if ($m === $method && preg_match("#^$pattern$#", $path, $match)) {
            $handler(...array_slice($match, 1));
        }
    }
    throw new HttpError(404, 'Ruta inexistente.');
} catch (HttpError $e) {
    if (db_in_transaction()) db()->rollBack();
    json_out(['error' => $e->getMessage()], $e->status);
} catch (Throwable $e) {
    if (db_in_transaction()) db()->rollBack();
    error_log('[mi-atril] ' . $e);
    json_out(['error' => 'Error interno del servidor.'], 500);
}

function db_in_transaction(): bool
{
    try { return db()->inTransaction(); } catch (Throwable) { return false; }
}

/** Diagnóstico sin datos sensibles: ¿se encontró la config?, ¿conecta la base?, ¿están las tablas? */
function health(): never
{
    $out = ['ok' => false, 'config' => false, 'db' => false, 'tables' => false, 'mail' => false, 'storage' => false, 'time' => now_ms()];
    try { config(); $out['config'] = true; } catch (Throwable) { json_out($out, 503); }
    $c = config();
    $out['mail'] = !empty($c['smtp_pass']) && $c['smtp_pass'] !== 'CAMBIAR' && !empty($c['mail_from']);
    try {
        $out['storage'] = is_writable(storage_dir());
        $pdo = db(); // crea las tablas la primera vez
        $out['db'] = true;
        $n = (int) $pdo->query("SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name IN ('users','login_codes','sessions','bands','band_members','records','rate_limits')")->fetchColumn();
        $out['tables'] = $n === 7;
    } catch (Throwable $e) {
        error_log('[mi-atril] health: ' . $e->getMessage());
    }
    $out['ok'] = $out['config'] && $out['db'] && $out['tables'] && $out['mail'] && $out['storage'];
    json_out($out, $out['ok'] ? 200 : 503);
}
