<?php
// Cuentas sin contraseña: se pide un código de 6 dígitos por mail y se canjea por un token.
declare(strict_types=1);

const CODE_TTL_MS = 10 * 60 * 1000;
const SESSION_TTL_MS = 180 * 24 * 3600 * 1000;

function code_hash(string $email, string $code): string
{
    return hash_hmac('sha256', strtolower($email) . '|' . $code, config()['secret']);
}

function normalize_email(array $data): string
{
    $email = strtolower(str_field($data, 'email', 190, true));
    if (!filter_var($email, FILTER_VALIDATE_EMAIL)) throw new HttpError(422, 'Ese mail no parece válido.');
    return $email;
}

function auth_request(): never
{
    $email = normalize_email(body());
    rate_limit('req-email:' . $email, 5, 3600);
    rate_limit('req-ip:' . client_ip(), 30, 3600);

    // Cuenta para la revisión de Apple: código fijo, sin mail (solo si está en la config).
    $c = config();
    $review = !empty($c['review_email']) && strtolower((string) $c['review_email']) === $email
        && preg_match('/^\d{6}$/', (string) ($c['review_code'] ?? ''));
    $code = $review ? (string) $c['review_code'] : str_pad((string) random_int(0, 999999), 6, '0', STR_PAD_LEFT);
    $pdo = db();
    $pdo->prepare('UPDATE login_codes SET used = 1 WHERE email = ? AND used = 0')->execute([$email]);
    $pdo->prepare('INSERT INTO login_codes (email, code_hash, expires_at, created_at) VALUES (?, ?, ?, ?)')
        ->execute([$email, code_hash($email, $code), now_ms() + CODE_TTL_MS, now_ms()]);
    // Limpieza ocasional de códigos viejos.
    if (random_int(1, 20) === 1) $pdo->prepare('DELETE FROM login_codes WHERE expires_at < ?')->execute([now_ms() - 86400000]);

    $text = "Tu código para entrar a Mi Atril es: $code\n\nVence en 10 minutos. Si no lo pediste, ignorá este mail.";
    $html = '<div style="font-family:Georgia,serif;background:#1b150f;color:#efdcb0;padding:32px;border-radius:16px;max-width:480px">'
        . '<h1 style="font-family:cursive;margin:0 0 16px">Mi Atril</h1>'
        . '<p>Tu código para entrar es:</p>'
        . '<p style="font-size:36px;letter-spacing:8px;font-weight:bold;background:#0f5c55;padding:12px 20px;border-radius:12px;display:inline-block">' . $code . '</p>'
        . '<p style="color:#b9a47c">Vence en 10 minutos. Si no lo pediste, ignorá este mail.</p></div>';
    if (!$review) send_mail($email, "Tu código de Mi Atril: $code", $text, $html);
    json_out(['ok' => true]);
}

function auth_verify(): never
{
    $data = body();
    $email = normalize_email($data);
    $code = preg_replace('/\D/', '', (string) ($data['code'] ?? ''));
    rate_limit('verify-ip:' . client_ip(), 40, 3600);
    if (strlen($code) !== 6) throw new HttpError(422, 'El código tiene 6 números.');

    $pdo = db();
    $q = $pdo->prepare('SELECT * FROM login_codes WHERE email = ? AND used = 0 ORDER BY id DESC LIMIT 1');
    $q->execute([$email]);
    $row = $q->fetch();
    if (!$row || $row['expires_at'] < now_ms() || $row['attempts'] >= 5) {
        throw new HttpError(401, 'El código venció o ya no es válido. Pedí uno nuevo.');
    }
    if (!hash_equals($row['code_hash'], code_hash($email, $code))) {
        $pdo->prepare('UPDATE login_codes SET attempts = attempts + 1 WHERE id = ?')->execute([$row['id']]);
        throw new HttpError(401, 'Código incorrecto.');
    }
    $pdo->prepare('UPDATE login_codes SET used = 1 WHERE id = ?')->execute([$row['id']]);

    $q = $pdo->prepare('SELECT * FROM users WHERE email = ?');
    $q->execute([$email]);
    $user = $q->fetch();
    if (!$user) {
        $user = ['id' => uuid(), 'email' => $email, 'name' => text_cut(ucfirst(strstr($email, '@', true)), 80), 'created_at' => now_ms()];
        $pdo->prepare('INSERT INTO users (id, email, name, created_at) VALUES (?, ?, ?, ?)')
            ->execute([$user['id'], $user['email'], $user['name'], $user['created_at']]);
    }

    $token = bin2hex(random_bytes(32));
    $pdo->prepare('INSERT INTO sessions (token_hash, user_id, device, created_at, last_used_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)')
        ->execute([hash('sha256', $token), $user['id'], str_field($data, 'device', 120), now_ms(), now_ms(), now_ms() + SESSION_TTL_MS]);
    json_out(['token' => $token, 'user' => public_user($user)]);
}

function public_user(array $u): array
{
    return ['id' => $u['id'], 'email' => $u['email'], 'name' => $u['name']];
}

/** Usuario de la sesión actual (header X-Auth-Token). Lanza 401 si no hay sesión válida. */
function current_user(): array
{
    static $user = null;
    if ($user) return $user;
    $token = $_SERVER['HTTP_X_AUTH_TOKEN'] ?? '';
    if (!preg_match('/^[0-9a-f]{64}$/', $token)) throw new HttpError(401, 'Tenés que iniciar sesión.');
    $pdo = db();
    $q = $pdo->prepare('SELECT u.*, s.last_used_at, s.token_hash FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires_at > ?');
    $q->execute([hash('sha256', $token), now_ms()]);
    $row = $q->fetch();
    if (!$row) throw new HttpError(401, 'La sesión venció. Volvé a entrar.');
    // Renovar la sesión como mucho una vez por hora.
    if ($row['last_used_at'] < now_ms() - 3600000) {
        $pdo->prepare('UPDATE sessions SET last_used_at = ?, expires_at = ? WHERE token_hash = ?')
            ->execute([now_ms(), now_ms() + SESSION_TTL_MS, $row['token_hash']]);
    }
    return $user = $row;
}

function auth_logout(): never
{
    $user = current_user();
    db()->prepare('DELETE FROM sessions WHERE token_hash = ?')->execute([$user['token_hash']]);
    json_out(['ok' => true]);
}

function me_get(): never
{
    json_out(['user' => public_user(current_user())]);
}

function me_update(): never
{
    $user = current_user();
    $name = str_field(body(), 'name', 80, true);
    db()->prepare('UPDATE users SET name = ? WHERE id = ?')->execute([$name, $user['id']]);
    json_out(['user' => public_user(['id' => $user['id'], 'email' => $user['email'], 'name' => $name])]);
}

/**
 * Borra la cuenta (Apple lo exige dentro de la app). Las bandas donde quedaba solo
 * se borran; en las demás, si era el único admin, pasa a serlo el músico más antiguo.
 */
function me_delete(): never
{
    $user = current_user();
    $pdo = db();
    $q = $pdo->prepare('SELECT band_id, role FROM band_members WHERE user_id = ?');
    $q->execute([$user['id']]);
    foreach ($q->fetchAll() as $m) {
        $others = $pdo->prepare('SELECT user_id, role FROM band_members WHERE band_id = ? AND user_id <> ? ORDER BY joined_at');
        $others->execute([$m['band_id'], $user['id']]);
        $rest = $others->fetchAll();
        if (!$rest) { delete_band_data($m['band_id']); continue; }
        if ($m['role'] === 'admin' && !array_filter($rest, fn ($r) => $r['role'] === 'admin')) {
            $pdo->prepare("UPDATE band_members SET role = 'admin' WHERE band_id = ? AND user_id = ?")->execute([$m['band_id'], $rest[0]['user_id']]);
        }
        $pdo->prepare('DELETE FROM band_members WHERE band_id = ? AND user_id = ?')->execute([$m['band_id'], $user['id']]);
    }
    $pdo->prepare('DELETE FROM sessions WHERE user_id = ?')->execute([$user['id']]);
    $pdo->prepare('DELETE FROM login_codes WHERE email = ?')->execute([$user['email']]);
    $pdo->prepare('DELETE FROM users WHERE id = ?')->execute([$user['id']]);
    json_out(['ok' => true]);
}
