<?php
// Bandas: espacios de trabajo compartidos. Roles: admin (invita, saca, renombra) y member.
declare(strict_types=1);

function invite_code(): string
{
    // Sin letras confusas (0/O, 1/I/L).
    $alphabet = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
    $code = '';
    for ($i = 0; $i < 8; $i++) $code .= $alphabet[random_int(0, strlen($alphabet) - 1)];
    return $code;
}

/** Devuelve el rol del usuario en la banda o lanza 403/404. */
function require_member(string $bandId, bool $admin = false): array
{
    if (!is_uuid($bandId)) throw new HttpError(404, 'Esa banda no existe.');
    $user = current_user();
    $q = db()->prepare('SELECT b.*, m.role FROM bands b JOIN band_members m ON m.band_id = b.id AND m.user_id = ? WHERE b.id = ?');
    $q->execute([$user['id'], $bandId]);
    $band = $q->fetch();
    if (!$band) throw new HttpError(404, 'Esa banda no existe o no sos miembro.');
    if ($admin && $band['role'] !== 'admin') throw new HttpError(403, 'Solo un administrador de la banda puede hacer esto.');
    return $band;
}

/** Como require_member, pero solo para bandas de verdad (no el espacio Personal de la cuenta). */
function require_shared(string $bandId, bool $admin = false): array
{
    $band = require_member($bandId, $admin);
    if ((int) $band['personal'] === 1) throw new HttpError(404, 'Esa banda no existe o no sos miembro.');
    return $band;
}

/**
 * Espacio "Personal" del usuario en el servidor: una banda privada de un solo integrante,
 * oculta y sin invitación. Se sincroniza igual que una banda. Se crea la primera vez.
 */
function personal_band_id(array $user): string
{
    $pdo = db();
    $q = $pdo->prepare('SELECT id FROM bands WHERE personal = 1 AND created_by = ? LIMIT 1');
    $q->execute([$user['id']]);
    $id = $q->fetchColumn();
    if ($id) return (string) $id;
    $id = uuid();
    $pdo->beginTransaction();
    // El código es largo y nunca se muestra; además unirse por código ignora los espacios personales.
    $pdo->prepare('INSERT INTO bands (id, name, invite_code, personal, created_by, created_at) VALUES (?, ?, ?, 1, ?, ?)')
        ->execute([$id, 'Personal', 'P' . substr(bin2hex(random_bytes(8)), 0, 15), $user['id'], now_ms()]);
    $pdo->prepare('INSERT INTO band_members (band_id, user_id, role, joined_at) VALUES (?, ?, ?, ?)')
        ->execute([$id, $user['id'], 'admin', now_ms()]);
    $pdo->commit();
    return $id;
}

function band_payload(array $band): array
{
    $q = db()->prepare('SELECT u.id, u.name, u.email, m.role, m.joined_at FROM band_members m JOIN users u ON u.id = m.user_id WHERE m.band_id = ? ORDER BY m.joined_at');
    $q->execute([$band['id']]);
    $members = array_map(fn ($m) => [
        'id' => $m['id'], 'name' => $m['name'], 'email' => $m['email'], 'role' => $m['role'], 'joinedAt' => (int) $m['joined_at'],
    ], $q->fetchAll());
    $out = ['id' => $band['id'], 'name' => $band['name'], 'role' => $band['role'], 'members' => $members, 'logoAt' => (int) ($band['logo_at'] ?? 0)];
    // El código de invitación solo lo ven los administradores.
    if ($band['role'] === 'admin') $out['inviteCode'] = $band['invite_code'];
    return $out;
}

function bands_list(): never
{
    $user = current_user();
    $q = db()->prepare('SELECT b.*, m.role FROM bands b JOIN band_members m ON m.band_id = b.id WHERE m.user_id = ? AND b.personal = 0 ORDER BY b.name');
    $q->execute([$user['id']]);
    json_out(['bands' => array_map('band_payload', $q->fetchAll()), 'personalBandId' => personal_band_id($user)]);
}

function bands_create(): never
{
    $user = current_user();
    $name = str_field(body(), 'name', 120, true);
    rate_limit('band-create:' . $user['id'], 20, 86400);
    $pdo = db();
    $id = uuid();
    $pdo->beginTransaction();
    $pdo->prepare('INSERT INTO bands (id, name, invite_code, created_by, created_at) VALUES (?, ?, ?, ?, ?)')
        ->execute([$id, $name, invite_code(), $user['id'], now_ms()]);
    $pdo->prepare('INSERT INTO band_members (band_id, user_id, role, joined_at) VALUES (?, ?, ?, ?)')
        ->execute([$id, $user['id'], 'admin', now_ms()]);
    $pdo->commit();
    json_out(['band' => band_payload(require_member($id))], 201);
}

function bands_get(string $id): never
{
    json_out(['band' => band_payload(require_shared($id))]);
}

function bands_join(): never
{
    $user = current_user();
    rate_limit('join:' . $user['id'], 20, 3600);
    $code = strtoupper(preg_replace('/[^A-Za-z0-9]/', '', (string) (body()['code'] ?? '')));
    $q = db()->prepare('SELECT * FROM bands WHERE invite_code = ? AND personal = 0');
    $q->execute([$code]);
    $band = $q->fetch();
    if (!$band) throw new HttpError(404, 'Ese código de invitación no es válido.');
    db()->prepare('INSERT IGNORE INTO band_members (band_id, user_id, role, joined_at) VALUES (?, ?, ?, ?)')
        ->execute([$band['id'], $user['id'], 'member', now_ms()]);
    json_out(['band' => band_payload(require_member($band['id']))]);
}

function bands_rename(string $id): never
{
    require_shared($id, true);
    $name = str_field(body(), 'name', 120, true);
    db()->prepare('UPDATE bands SET name = ? WHERE id = ?')->execute([$name, $id]);
    json_out(['band' => band_payload(require_member($id))]);
}

function bands_rotate_invite(string $id): never
{
    require_shared($id, true);
    db()->prepare('UPDATE bands SET invite_code = ? WHERE id = ?')->execute([invite_code(), $id]);
    json_out(['band' => band_payload(require_member($id))]);
}

function bands_set_role(string $id, string $userId): never
{
    require_shared($id, true);
    $role = (body()['role'] ?? '') === 'admin' ? 'admin' : 'member';
    if ($role === 'member') ensure_other_admin($id, $userId);
    db()->prepare('UPDATE band_members SET role = ? WHERE band_id = ? AND user_id = ?')->execute([$role, $id, $userId]);
    json_out(['band' => band_payload(require_member($id))]);
}

/** Una banda no puede quedarse sin administradores. */
function ensure_other_admin(string $bandId, string $userId): void
{
    $q = db()->prepare("SELECT COUNT(*) FROM band_members WHERE band_id = ? AND role = 'admin' AND user_id <> ?");
    $q->execute([$bandId, $userId]);
    if ((int) $q->fetchColumn() === 0) throw new HttpError(409, 'La banda necesita al menos otro administrador.');
}

function bands_remove_member(string $id, string $userId): never
{
    $user = current_user();
    $band = require_shared($id, $userId !== $user['id']); // salir uno mismo no requiere ser admin
    $q = db()->prepare('SELECT COUNT(*) FROM band_members WHERE band_id = ?');
    $q->execute([$id]);
    $count = (int) $q->fetchColumn();
    if ($count > 1) {
        $q = db()->prepare('SELECT role FROM band_members WHERE band_id = ? AND user_id = ?');
        $q->execute([$id, $userId]);
        if ($q->fetchColumn() === 'admin') ensure_other_admin($id, $userId);
    }
    db()->prepare('DELETE FROM band_members WHERE band_id = ? AND user_id = ?')->execute([$id, $userId]);
    if ($count <= 1) delete_band_data($id); // era el último: se borra la banda
    json_out(['ok' => true, 'deleted' => $count <= 1]);
}

function bands_delete(string $id): never
{
    require_shared($id, true);
    delete_band_data($id);
    json_out(['ok' => true]);
}

function delete_band_data(string $id): void
{
    $pdo = db();
    foreach (['records', 'band_members'] as $table) $pdo->prepare("DELETE FROM $table WHERE band_id = ?")->execute([$id]);
    $pdo->prepare('DELETE FROM bands WHERE id = ?')->execute([$id]);
    $dir = storage_dir() . '/bands/' . $id;
    if (is_dir($dir)) {
        foreach (glob($dir . '/*') ?: [] as $file) @unlink($file);
        @rmdir($dir);
    }
}

// ── Logo de la banda (lo carga un admin; lo ven todos los músicos) ──
const MAX_LOGO_BYTES = 400 * 1024;

function band_logo_path(string $bandId): string
{
    return storage_dir() . "/bands/$bandId/logo.jpg";
}

/** POST /bands/:id/logo con la imagen JPEG en el cuerpo (la app ya la manda recortada y chica). */
function band_logo_upload(string $id): never
{
    require_shared($id, true);
    if (!preg_match('#^image/jpeg$#', (string) ($_SERVER['CONTENT_TYPE'] ?? ''))) throw new HttpError(415, 'El logo tiene que ser una imagen JPEG.');
    $raw = file_get_contents('php://input', false, null, 0, MAX_LOGO_BYTES + 1);
    if ($raw === false || $raw === '') throw new HttpError(400, 'La imagen llegó vacía.');
    if (strlen($raw) > MAX_LOGO_BYTES) throw new HttpError(413, 'La imagen es demasiado grande.');
    $info = @getimagesizefromstring($raw);
    if (!$info || ($info[2] ?? 0) !== IMAGETYPE_JPEG || $info[0] > 2048 || $info[1] > 2048) throw new HttpError(415, 'No es una imagen válida.');
    $path = band_logo_path($id);
    if (!is_dir(dirname($path))) mkdir(dirname($path), 0750, true);
    file_put_contents($path, $raw, LOCK_EX);
    db()->prepare('UPDATE bands SET logo_at = ? WHERE id = ?')->execute([now_ms(), $id]);
    json_out(['band' => band_payload(require_member($id))]);
}

function band_logo_get(string $id): never
{
    require_shared($id);
    $path = band_logo_path($id);
    if (!is_file($path)) throw new HttpError(404, 'La banda no tiene logo.');
    header('Content-Type: image/jpeg');
    header('Content-Length: ' . filesize($path));
    header('Cache-Control: private, max-age=31536000, immutable'); // la app lo pide con ?v=<versión>
    readfile($path);
    exit;
}

function band_logo_delete(string $id): never
{
    require_shared($id, true);
    @unlink(band_logo_path($id));
    db()->prepare('UPDATE bands SET logo_at = 0 WHERE id = ?')->execute([$id]);
    json_out(['band' => band_payload(require_member($id))]);
}
