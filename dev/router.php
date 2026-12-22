<?php
// Solo para desarrollo local:  php -S 127.0.0.1:8080 dev/router.php
// Imita el .htaccess de Hostinger: /api/* va a la API, el resto son archivos estáticos.
$path = parse_url($_SERVER['REQUEST_URI'], PHP_URL_PATH);
if (str_starts_with($path, '/api/') || $path === '/api') {
    require __DIR__ . '/../api/index.php';
    return true;
}
return false;
