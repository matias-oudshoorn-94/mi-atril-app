<?php
// Sincronización de una banda.
//
// El cliente manda sus cambios pendientes y la última "rev" que conoce; recibe
// todo lo que cambió después. Reglas de conflicto:
//  - temas, proyectos y audios: gana la edición más nueva (updatedAt).
//  - anotaciones: se FUSIONAN (trazos y partes de todos), con "lápidas" para lo borrado,
//    así dos músicos marcando el mismo tema a la vez no se pisan.
declare(strict_types=1);

const SYNC_KINDS = ['song', 'project', 'annotation', 'clip'];
const MAX_RECORD_BYTES = 2 * 1024 * 1024;
const PULL_LIMIT = 500;

function next_rev(string $bandId): int
{
    $pdo = db();
    $pdo->prepare('UPDATE bands SET rev = LAST_INSERT_ID(rev + 1) WHERE id = ?')->execute([$bandId]);
    return (int) $pdo->query('SELECT LAST_INSERT_ID()')->fetchColumn();
}

function by_id(array $list): array
{
    $out = [];
    foreach ($list as $item) {
        if (is_array($item) && isset($item['id']) && is_string($item['id'])) $out[$item['id']] = $item;
    }
    return $out;
}

/** Fusión de dos versiones de un registro de anotaciones (misma lógica que js/merge.js). */
function merge_annotation(array $a, array $b): array
{
    $deletedStrokes = array_values(array_unique(array_merge($a['deletedStrokes'] ?? [], $b['deletedStrokes'] ?? [])));
    $deletedParts = array_values(array_unique(array_merge($a['deletedParts'] ?? [], $b['deletedParts'] ?? [])));
    $strokes = by_id($a['strokes'] ?? []) + by_id($b['strokes'] ?? []);
    $parts = by_id($a['parts'] ?? []);
    foreach (by_id($b['parts'] ?? []) as $id => $p) {
        if (!isset($parts[$id]) || ($p['updatedAt'] ?? 0) > ($parts[$id]['updatedAt'] ?? 0)) $parts[$id] = $p;
    }
    $strokes = array_values(array_diff_key($strokes, array_flip(array_filter($deletedStrokes, 'is_string'))));
    $parts = array_values(array_diff_key($parts, array_flip(array_filter($deletedParts, 'is_string'))));
    $newer = ($b['updatedAt'] ?? 0) >= ($a['updatedAt'] ?? 0) ? $b : $a;
    return array_merge($newer, [
        'strokes' => $strokes,
        'parts' => $parts,
        'deletedStrokes' => array_slice($deletedStrokes, -5000),
        'deletedParts' => array_slice($deletedParts, -1000),
        'updatedAt' => max($a['updatedAt'] ?? 0, $b['updatedAt'] ?? 0),
    ]);
}

function sync_band(string $bandId): never
{
    $band = require_member($bandId);
    $user = current_user();
    $data = body();
    $since = max(0, (int) ($data['since'] ?? 0));
    $changes = is_array($data['changes'] ?? null) ? array_slice($data['changes'], 0, 1000) : [];
    $pdo = db();
    $applied = [];

    $pdo->beginTransaction();
    $find = $pdo->prepare('SELECT data, updated_at, deleted FROM records WHERE band_id = ? AND kind = ? AND id = ? FOR UPDATE');
    $save = $pdo->prepare('REPLACE INTO records (band_id, kind, id, data, updated_at, rev, deleted, updated_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
    foreach ($changes as $ch) {
        $kind = $ch['kind'] ?? '';
        $id = $ch['id'] ?? '';
        if (!in_array($kind, SYNC_KINDS, true) || !is_string($id) || !preg_match('/^[\w:-]{1,120}$/', $id)) continue;
        $updatedAt = (int) ($ch['updatedAt'] ?? 0);
        $deleted = !empty($ch['deleted']);
        $record = $deleted ? null : ($ch['data'] ?? null);
        if (!$deleted && !is_array($record)) continue;

        $find->execute([$bandId, $kind, $id]);
        $existing = $find->fetch();

        if ($kind === 'annotation' && !$deleted && $existing && !$existing['deleted']) {
            $record = merge_annotation(json_decode($existing['data'], true) ?: [], $record);
            $updatedAt = max($updatedAt, (int) $existing['updated_at']);
        } elseif ($existing && (int) $existing['updated_at'] > $updatedAt) {
            continue; // el servidor tiene una versión más nueva: gana esa
        }

        $json = $record === null ? null : json_encode($record, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
        if ($json !== null && strlen($json) > MAX_RECORD_BYTES) continue;
        $save->execute([$bandId, $kind, $id, $json, $updatedAt, next_rev($bandId), $deleted ? 1 : 0, $user['id']]);
        if ($deleted && $kind === 'clip') delete_clip_file($bandId, $id);
        $applied[] = "$kind:$id";
    }
    $pdo->commit();

    $q = $pdo->prepare('SELECT kind, id, data, updated_at, rev, deleted FROM records WHERE band_id = ? AND rev > ? ORDER BY rev LIMIT ' . PULL_LIMIT);
    $q->execute([$bandId, $since]);
    $rows = $q->fetchAll();
    $out = array_map(fn ($r) => [
        'kind' => $r['kind'],
        'id' => $r['id'],
        'updatedAt' => (int) $r['updated_at'],
        'deleted' => (bool) $r['deleted'],
        'data' => $r['deleted'] ? null : json_decode((string) $r['data'], true),
        'rev' => (int) $r['rev'],
    ], $rows);
    $q = $pdo->prepare('SELECT rev FROM bands WHERE id = ?');
    $q->execute([$bandId]);
    $rev = (int) $q->fetchColumn();
    $last = $out ? end($out)['rev'] : $rev;
    json_out([
        'rev' => count($out) === PULL_LIMIT ? $last : $rev,
        'more' => count($out) === PULL_LIMIT,
        'changes' => $out,
        'applied' => $applied,
        'band' => band_payload($band),
    ]);
}

// ── Archivos de audio ──
const MAX_AUDIO_BYTES = 20 * 1024 * 1024;

function clip_path(string $bandId, string $clipId): string
{
    if (!is_uuid($clipId)) throw new HttpError(404, 'Ese audio no existe.');
    return storage_dir() . "/bands/$bandId/$clipId.audio";
}

function delete_clip_file(string $bandId, string $clipId): void
{
    if (is_uuid($clipId)) @unlink(clip_path($bandId, $clipId));
}

function file_upload(string $bandId, string $clipId): never
{
    require_member($bandId);
    $path = clip_path($bandId, $clipId);
    $type = (string) ($_SERVER['CONTENT_TYPE'] ?? '');
    if (!preg_match('#^audio/[\w.+-]+(;[\w=.,\s+-]*)?$#', $type)) throw new HttpError(415, 'Solo se aceptan archivos de audio.');
    $raw = file_get_contents('php://input', false, null, 0, MAX_AUDIO_BYTES + 1);
    if ($raw === false || $raw === '') throw new HttpError(400, 'El audio llegó vacío.');
    if (strlen($raw) > MAX_AUDIO_BYTES) throw new HttpError(413, 'El audio es demasiado grande (máximo 20 MB).');
    $dir = dirname($path);
    if (!is_dir($dir)) mkdir($dir, 0750, true);
    file_put_contents($path, $raw, LOCK_EX);
    file_put_contents($path . '.type', $type, LOCK_EX);
    json_out(['ok' => true, 'size' => strlen($raw)]);
}

function file_download(string $bandId, string $clipId): never
{
    require_member($bandId);
    $path = clip_path($bandId, $clipId);
    if (!is_file($path)) throw new HttpError(404, 'Ese audio todavía no se subió.');
    $type = is_file($path . '.type') ? trim((string) file_get_contents($path . '.type')) : 'audio/mp4';
    header('Content-Type: ' . (preg_match('#^audio/[\w.+-]+(;[\w=.,\s+-]*)?$#', $type) ? $type : 'application/octet-stream'));
    header('Content-Length: ' . filesize($path));
    header('Cache-Control: private, max-age=31536000, immutable');
    readfile($path);
    exit;
}
