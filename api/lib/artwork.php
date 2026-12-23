<?php
// Tapas de los temas: se buscan en iTunes (Search API de Apple, gratis y sin clave)
// por artista + título, se descargan UNA vez y quedan guardadas en la carpeta privada.
// La app las pide acá (nunca directo a Apple): así la seguridad de la app sigue
// permitiendo solo imágenes propias y cada tapa se baja de Apple una sola vez.
declare(strict_types=1);

const ARTWORK_RETRY_MISS = 7 * 24 * 3600; // si no se encontró, se vuelve a buscar a la semana
const ARTWORK_MAX_BYTES = 600 * 1024;

/** "Lomas de Santa María" → "lomas de santa maria" (para comparar y para la clave del archivo). */
function artwork_norm(string $s): string
{
    // Sin extensiones (mbstring/intl): se pasan a mano los acentos del español y vecinos.
    static $map = null;
    $map ??= array_combine(
        preg_split('//u', 'ÁÉÍÓÚÜÑÀÈÌÒÙÂÊÎÔÛÃÕÇáéíóúüñàèìòùâêîôûãõç', -1, PREG_SPLIT_NO_EMPTY),
        str_split('AEIOUUNAEIOUAEIOUAOCaeiouunaeiouaeiouaoc'),
    );
    $s = strtolower(strtr(trim($s), $map));
    return trim(preg_replace('/[^a-z0-9]+/', ' ', $s) ?? '');
}

function artwork_dir(): string
{
    $dir = storage_dir() . '/artwork';
    if (!is_dir($dir) && !mkdir($dir, 0750, true) && !is_dir($dir)) {
        throw new HttpError(500, 'No se pudo crear la carpeta de tapas.');
    }
    return $dir;
}

/** GET de una URL externa (iTunes). Devuelve el cuerpo o null. */
function artwork_http_get(string $url, int $maxBytes): ?string
{
    if (function_exists('curl_init')) {
        $ch = curl_init($url);
        curl_setopt_array($ch, [
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_FOLLOWLOCATION => false,
            CURLOPT_CONNECTTIMEOUT => 5,
            CURLOPT_TIMEOUT => 8,
            CURLOPT_USERAGENT => 'MiAtril/1.0',
            CURLOPT_PROTOCOLS => CURLPROTO_HTTPS,
        ]);
        $body = curl_exec($ch);
        $status = (int) curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
        curl_close($ch);
        return is_string($body) && $status === 200 && strlen($body) <= $maxBytes ? $body : null;
    }
    $ctx = stream_context_create(['http' => ['timeout' => 8, 'follow_location' => 0, 'user_agent' => 'MiAtril/1.0']]);
    $body = @file_get_contents($url, false, $ctx, 0, $maxBytes + 1);
    return is_string($body) && strlen($body) <= $maxBytes ? $body : null;
}

/** Busca el tema en iTunes y devuelve la URL de su tapa (300×300) o null. */
function artwork_lookup(string $artist, string $title): ?string
{
    $term = trim("$artist $title");
    $wantArtist = artwork_norm($artist);
    $wantTitle = artwork_norm($title);
    // Primero el catálogo de Argentina (más música latina); si no aparece, el de EE. UU.
    foreach (['AR', 'US'] as $country) {
        $query = http_build_query(['term' => $term, 'media' => 'music', 'entity' => 'song', 'limit' => 10, 'country' => $country]);
        $json = artwork_http_get("https://itunes.apple.com/search?$query", 512 * 1024);
        $results = $json ? (json_decode($json, true)['results'] ?? []) : [];
        $best = null;
        $bestScore = 0;
        foreach ($results as $r) {
            if (!is_array($r) || empty($r['artworkUrl100'])) continue;
            $a = artwork_norm((string) ($r['artistName'] ?? ''));
            $t = artwork_norm((string) ($r['trackName'] ?? ''));
            $score = 0;
            if ($wantArtist !== '' && ($a === $wantArtist || str_contains($a, $wantArtist) || str_contains($wantArtist, $a))) $score += 2;
            if ($wantTitle !== '' && ($t === $wantTitle || str_contains($t, $wantTitle) || str_contains($wantTitle, $t))) $score += 1;
            // Con artista cargado, tiene que coincidir el artista (si no, mejor sin tapa que con una equivocada).
            if ($wantArtist !== '' && $score < 2) continue;
            if ($score > $bestScore) { $best = $r; $bestScore = $score; }
        }
        if ($best) {
            $url = str_replace('100x100bb', '300x300bb', (string) $best['artworkUrl100']);
            $host = (string) parse_url($url, PHP_URL_HOST);
            if (str_starts_with($url, 'https://') && preg_match('/(^|\.)mzstatic\.com$/', $host)) return $url;
        }
    }
    // Plan B: el tema no está en iTunes, pero la banda sí → la tapa de un disco suyo.
    if ($wantArtist !== '') {
        foreach (['AR', 'US'] as $country) {
            $query = http_build_query(['term' => $artist, 'media' => 'music', 'entity' => 'album', 'attribute' => 'artistTerm', 'limit' => 10, 'country' => $country]);
            $json = artwork_http_get("https://itunes.apple.com/search?$query", 512 * 1024);
            foreach (($json ? (json_decode($json, true)['results'] ?? []) : []) as $r) {
                if (!is_array($r) || empty($r['artworkUrl100']) || artwork_norm((string) ($r['artistName'] ?? '')) !== $wantArtist) continue;
                $url = str_replace('100x100bb', '300x300bb', (string) $r['artworkUrl100']);
                $host = (string) parse_url($url, PHP_URL_HOST);
                if (str_starts_with($url, 'https://') && preg_match('/(^|\.)mzstatic\.com$/', $host)) return $url;
            }
        }
    }
    return null;
}

/** GET /api/artwork?artist=…&title=… → la imagen (JPEG) o 404 si no hay tapa. */
function artwork_get(): never
{
    $artist = text_cut(trim((string) ($_GET['artist'] ?? '')), 120);
    $title = text_cut(trim((string) ($_GET['title'] ?? '')), 120);
    if (artwork_norm($artist) === '' && artwork_norm($title) === '') throw new HttpError(400, 'Falta el artista o el título.');
    // Sin artista, el título solo suele traer cualquier cosa: se busca solo si hay artista.
    if (artwork_norm($artist) === '') throw new HttpError(404, 'Sin tapa.');

    $key = sha1(artwork_norm($artist) . '|' . artwork_norm($title));
    $dir = artwork_dir();
    $file = "$dir/$key.jpg";
    $miss = "$dir/$key.none";

    if (!is_file($file)) {
        if (is_file($miss) && filemtime($miss) + ARTWORK_RETRY_MISS > time()) throw new HttpError(404, 'Sin tapa.');
        // Solo las búsquedas nuevas en Apple cuentan para el límite (lo guardado sale gratis).
        rate_limit('artwork:' . client_ip(), 300, 3600);
        $url = artwork_lookup($artist, $title);
        $img = $url ? artwork_http_get($url, ARTWORK_MAX_BYTES) : null;
        $info = $img ? @getimagesizefromstring($img) : false;
        if (!$img || !$info || ($info[2] ?? 0) !== IMAGETYPE_JPEG) {
            @touch($miss);
            throw new HttpError(404, 'Sin tapa.');
        }
        file_put_contents("$file.tmp", $img);
        rename("$file.tmp", $file);
        @unlink($miss);
    }

    header('Content-Type: image/jpeg');
    header('Content-Length: ' . filesize($file));
    header('Cache-Control: public, max-age=2592000');
    readfile($file);
    exit;
}
