<?php
// ─────────────────────────────────────────────────────────────────────────────
// Plantilla de configuración de la API de Mi Atril.
//
// NO completes este archivo con claves reales ni lo subas al repo con ellas.
// En el servidor, copialo FUERA de public_html, por ejemplo:
//   /home/uXXXX/domains/appmiatril.com.ar/mi-atril-config.php
// (una carpeta arriba de public_html). La API lo busca ahí automáticamente.
// ─────────────────────────────────────────────────────────────────────────────
return [
    // Base de datos MySQL / MariaDB (hPanel → Bases de datos)
    'db_host' => 'localhost',
    'db_port' => 3306,
    'db_name' => 'uXXXX_miatril',
    'db_user' => 'uXXXX_miatril',
    'db_pass' => 'CAMBIAR',

    // Clave secreta larga y aleatoria (para firmar los códigos de acceso).
    // Generala con: php -r "echo bin2hex(random_bytes(32));"
    'secret' => 'CAMBIAR-POR-64-CARACTERES-ALEATORIOS',

    // Correo que envía los códigos de acceso (hPanel → Emails).
    'mail_from' => 'no-reply@appmiatril.com.ar',
    'mail_from_name' => 'Mi Atril',
    'smtp_host' => 'smtp.hostinger.com',
    'smtp_port' => 465,              // 465 = SSL
    'smtp_user' => 'no-reply@appmiatril.com.ar',
    'smtp_pass' => 'CAMBIAR',

    // Carpeta privada para los audios (fuera de public_html). Se crea sola.
    // Si se deja vacío, usa "mi-atril-storage" al lado de este archivo.
    'storage_dir' => '',

    // Solo para desarrollo: en vez de mandar el mail, escribe el código en
    // storage_dir/mail.log. Dejalo en false en el servidor.
    'mail_debug_log' => false,

    // Opcional: cuenta para que Apple revise la app (no recibe mail; usa este código fijo).
    // Ej: 'review_email' => 'revision@appmiatril.com.ar', 'review_code' => '6 números al azar'.
    'review_email' => '',
    'review_code' => '',
];
