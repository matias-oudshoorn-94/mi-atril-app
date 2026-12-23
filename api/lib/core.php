<?php
// Núcleo de la API: configuración, base de datos, respuestas JSON y utilidades.
declare(strict_types=1);

const SCHEMA_VERSION = 3;
const MAX_JSON_BYTES = 8 * 1024 * 1024;

final class HttpError extends Exception
{
    public function __construct(public int $status, string $message)
    {
        parent::__construct($message);
    }
}

function config(): array
{
    static $config = null;
    if ($config !== null) return $config;
    // 1) variable de entorno, 2) una carpeta arriba de public_html, 3) dos carpetas arriba.
    $candidates = array_filter([
        getenv('MIATRIL_CONFIG') ?: null,
        dirname(__DIR__, 3) . '/mi-atril-config.php',
        dirname(__DIR__, 4) . '/mi-atril-config.php',
    ]);
    foreach ($candidates as $file) {
        if (is_file($file)) {
            $config = require $file;
            $config['_dir'] = dirname($file);
            return $config;
        }
    }
    throw new HttpError(500, 'Falta la configuración del servidor (mi-atril-config.php).');
}

function storage_dir(): string
{
    $c = config();
    $dir = $c['storage_dir'] ?: $c['_dir'] . '/mi-atril-storage';
    if (!is_dir($dir) && !mkdir($dir, 0750, true) && !is_dir($dir)) {
        throw new HttpError(500, 'No se pudo crear la carpeta de almacenamiento.');
    }
    return $dir;
}

function db(): PDO
{
    static $pdo = null;
    if ($pdo) return $pdo;
    $c = config();
    $pdo = new PDO(
        "mysql:host={$c['db_host']};port=" . (int) ($c['db_port'] ?? 3306) . ";dbname={$c['db_name']};charset=utf8mb4",
        $c['db_user'],
        $c['db_pass'],
        [
            PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
            PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
            PDO::ATTR_EMULATE_PREPARES => false,
        ],
    );
    migrate($pdo);
    return $pdo;
}

/** Crea las tablas la primera vez (o al subir de versión). Marca hecha en storage_dir. */
function migrate(PDO $pdo): void
{
    $flag = storage_dir() . '/.schema-v' . SCHEMA_VERSION;
    if (is_file($flag)) return;
    $sql = preg_replace('/^\s*--.*$/m', '', file_get_contents(__DIR__ . '/../schema.sql'));
    foreach (array_filter(array_map('trim', explode(';', $sql))) as $statement) {
        $pdo->exec($statement);
    }
    // Columnas agregadas después (las bases creadas antes no las tienen).
    $columns = [
        'personal' => 'ALTER TABLE bands ADD COLUMN personal TINYINT NOT NULL DEFAULT 0 AFTER rev',   // v2: Personal en la cuenta
        'logo_at' => 'ALTER TABLE bands ADD COLUMN logo_at BIGINT NOT NULL DEFAULT 0 AFTER personal', // v3: logo de la banda
    ];
    foreach ($columns as $column => $alter) {
        $has = $pdo->prepare("SELECT COUNT(*) FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'bands' AND column_name = ?");
        $has->execute([$column]);
        if ((int) $has->fetchColumn() === 0) $pdo->exec($alter);
    }
    file_put_contents($flag, (string) time());
}

function now_ms(): int
{
    return (int) floor(microtime(true) * 1000);
}

function uuid(): string
{
    $b = random_bytes(16);
    $b[6] = chr((ord($b[6]) & 0x0f) | 0x40);
    $b[8] = chr((ord($b[8]) & 0x3f) | 0x80);
    return vsprintf('%s%s-%s-%s-%s-%s%s%s', str_split(bin2hex($b), 4));
}

function is_uuid(mixed $v): bool
{
    return is_string($v) && preg_match('/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/', $v) === 1;
}

function json_out(mixed $data, int $status = 200): never
{
    http_response_code($status);
    header('Content-Type: application/json; charset=utf-8');
    echo json_encode($data, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    exit;
}

function body(): array
{
    $raw = file_get_contents('php://input', false, null, 0, MAX_JSON_BYTES + 1);
    if ($raw === false || strlen($raw) > MAX_JSON_BYTES) throw new HttpError(413, 'Pedido demasiado grande.');
    if ($raw === '') return [];
    $data = json_decode($raw, true);
    if (!is_array($data)) throw new HttpError(400, 'JSON inválido.');
    return $data;
}

function str_field(array $data, string $key, int $max, bool $required = false): string
{
    $v = $data[$key] ?? '';
    if (!is_string($v)) $v = '';
    $v = trim(text_cut($v, $max));
    if ($required && $v === '') throw new HttpError(422, "Falta el campo \"$key\".");
    return $v;
}

/** Recorta a $max caracteres respetando UTF-8 (sin depender de mbstring). */
function text_cut(string $v, int $max): string
{
    if (preg_match('/^.{0,' . $max . '}/us', $v, $m) !== 1) return ''; // UTF-8 inválido → vacío
    return $m[0];
}

function client_ip(): string
{
    return substr((string) ($_SERVER['REMOTE_ADDR'] ?? ''), 0, 45);
}

/** Límite de intentos por ventana de tiempo. Lanza 429 si se supera. */
function rate_limit(string $key, int $max, int $windowSeconds): void
{
    $pdo = db();
    $now = time();
    $k = substr(hash('sha256', $key), 0, 64);
    $row = $pdo->prepare('SELECT count, window_start FROM rate_limits WHERE k = ?');
    $row->execute([$k]);
    $r = $row->fetch();
    if (!$r || $r['window_start'] + $windowSeconds < $now) {
        $pdo->prepare('REPLACE INTO rate_limits (k, count, window_start) VALUES (?, 1, ?)')->execute([$k, $now]);
        return;
    }
    if ((int) $r['count'] >= $max) throw new HttpError(429, 'Demasiados intentos. Probá de nuevo en un rato.');
    $pdo->prepare('UPDATE rate_limits SET count = count + 1 WHERE k = ?')->execute([$k]);
}
