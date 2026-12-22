<?php
// API de Mi Atril. Todas las rutas pasan por acá (ver .htaccess).
declare(strict_types=1);

require __DIR__ . '/lib/core.php';
require __DIR__ . '/lib/mail.php';
require __DIR__ . '/lib/auth.php';
require __DIR__ . '/lib/bands.php';
require __DIR__ . '/lib/sync.php';

header('X-Content-Type-Options: nosniff');
header('Referrer-Policy: no-referrer');
header('Cache-Control: no-store');

$method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
// Ruta relativa a /api/ — funciona con .htaccess (/api/bands/…) o sin él (/api/index.php?r=bands/…).
$path = $_GET['r'] ?? (string) parse_url($_SERVER['REQUEST_URI'] ?? '/', PHP_URL_PATH);
$path = trim(preg_replace('#^.*?/api/(index\.php/?)?#', '', $path), '/');

$U = '([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})';
$routes = [
    ['GET', 'health', fn () => json_out(['ok' => true, 'time' => now_ms()])],
    ['POST', 'auth/request', 'auth_request'],
    ['POST', 'auth/verify', 'auth_verify'],
    ['POST', 'auth/logout', 'auth_logout'],
    ['GET', 'me', 'me_get'],
    ['POST', 'me', 'me_update'],
    ['GET', 'bands', 'bands_list'],
    ['POST', 'bands', 'bands_create'],
    ['POST', 'bands/join', 'bands_join'],
    ['GET', "bands/$U", 'bands_get'],
    ['POST', "bands/$U/rename", 'bands_rename'],
    ['POST', "bands/$U/invite/rotate", 'bands_rotate_invite'],
    ['POST', "bands/$U/members/$U/role", 'bands_set_role'],
    ['DELETE', "bands/$U/members/$U", 'bands_remove_member'],
    ['DELETE', "bands/$U", 'bands_delete'],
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
