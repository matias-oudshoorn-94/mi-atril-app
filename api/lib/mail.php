<?php
// Envío de mails por SMTP con SSL (Hostinger: smtp.hostinger.com:465), sin dependencias.
declare(strict_types=1);

function send_mail(string $to, string $subject, string $text, string $html): void
{
    $c = config();
    if (!empty($c['mail_debug_log'])) {
        file_put_contents(storage_dir() . '/mail.log', date('c') . " → $to\n$subject\n$text\n\n", FILE_APPEND);
        return;
    }
    $from = $c['mail_from'];
    $boundary = 'b' . bin2hex(random_bytes(8));
    $encodedSubject = '=?UTF-8?B?' . base64_encode($subject) . '?=';
    $fromName = '=?UTF-8?B?' . base64_encode($c['mail_from_name'] ?? 'Mi Atril') . '?=';
    $headers = [
        "From: $fromName <$from>",
        "To: <$to>",
        "Subject: $encodedSubject",
        'Date: ' . date('r'),
        'Message-ID: <' . bin2hex(random_bytes(12)) . '@' . substr(strrchr($from, '@'), 1) . '>',
        'MIME-Version: 1.0',
        "Content-Type: multipart/alternative; boundary=\"$boundary\"",
    ];
    $body = "--$boundary\r\nContent-Type: text/plain; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n"
        . chunk_split(base64_encode($text))
        . "--$boundary\r\nContent-Type: text/html; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n"
        . chunk_split(base64_encode($html))
        . "--$boundary--\r\n";
    $message = implode("\r\n", $headers) . "\r\n\r\n" . $body;

    $port = (int) ($c['smtp_port'] ?? 465);
    $host = ($port === 465 ? 'ssl://' : '') . $c['smtp_host'];
    $fp = @stream_socket_client("$host:$port", $errno, $errstr, 15);
    if (!$fp) throw new HttpError(502, 'No se pudo conectar al servidor de correo.');
    stream_set_timeout($fp, 15);

    $read = function () use ($fp): string {
        $out = '';
        while (($line = fgets($fp, 1024)) !== false) {
            $out .= $line;
            if (strlen($line) < 4 || $line[3] === ' ') break;
        }
        return $out;
    };
    $cmd = function (string $command, array $expect) use ($fp, $read): string {
        if ($command !== '') fwrite($fp, $command . "\r\n");
        $reply = $read();
        if (!in_array((int) substr($reply, 0, 3), $expect, true)) {
            throw new HttpError(502, 'El servidor de correo rechazó el envío.');
        }
        return $reply;
    };

    $cmd('', [220]);
    $cmd('EHLO appmiatril', [250]);
    if ($port === 587) {
        $cmd('STARTTLS', [220]);
        stream_socket_enable_crypto($fp, true, STREAM_CRYPTO_METHOD_TLS_CLIENT);
        $cmd('EHLO appmiatril', [250]);
    }
    $cmd('AUTH LOGIN', [334]);
    $cmd(base64_encode($c['smtp_user']), [334]);
    $cmd(base64_encode($c['smtp_pass']), [235]);
    $cmd("MAIL FROM:<$from>", [250]);
    $cmd("RCPT TO:<$to>", [250, 251]);
    $cmd('DATA', [354]);
    // Escapar líneas que empiezan con punto (RFC 5321).
    $cmd(preg_replace('/^\./m', '..', $message) . "\r\n.", [250]);
    $cmd('QUIT', [221]);
    fclose($fp);
}
