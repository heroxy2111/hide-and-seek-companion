<?php
// Einziger Einstiegspunkt des Servers. Der übrige Code liegt neben dem Webordner in app/.
// Diese Datei muss auch altes PHP lesen können, sonst kann sie nicht sagen, was fehlt. Prüfseite: api.php?a=check
// Manche Webhostings sperren ini_set.
if (function_exists('ini_set')) {
    @ini_set('display_errors', '0');
}

function setup_app()
{
    foreach (array(__DIR__ . '/../app', __DIR__ . '/app') as $dir) {
        if (@is_file($dir . '/lib/api.php')) {
            return $dir;
        }
    }
    return null;
}

/** Was der Einrichtung noch fehlt, in der Reihenfolge, in der man es beheben sollte */
function setup_problems($app)
{
    $out = array();
    if (PHP_VERSION_ID < 80100) {
        $out[] = 'Auf dem Server läuft PHP ' . PHP_MAJOR_VERSION . '.' . PHP_MINOR_VERSION . '. Gebraucht wird PHP 8.1 oder neuer.';
    }
    if ($app === null) {
        if (ini_get('open_basedir')) {
            $out[] = 'PHP findet den Ordner „app“ nicht. Er gehört neben „public“, und das PHP-Stammverzeichnis (open_basedir) muss beide Ordner umfassen.';
        } else {
            $out[] = 'Der Ordner „app“ fehlt auf dem Server. Er gehört neben den Ordner „public“.';
        }
    }
    $need = array('pdo_sqlite', 'curl', 'mbstring');
    if ($app !== null && is_file($app . '/config.php')) {
        $config = array();
        try {
            $config = (array) require $app . '/config.php';
        } catch (Throwable $e) {
            error_log('HideAndSeek: ' . $e);
            $out[] = 'Die Datei app/config.php enthält einen Fehler.';
        }
        if (!empty($config['dsn']) && strpos($config['dsn'], 'mysql:') === 0) {
            $need[0] = 'pdo_mysql';
        }
    }
    foreach ($need as $name) {
        if (!extension_loaded($name)) {
            $out[] = 'Die PHP-Erweiterung „' . $name . '“ ist nicht eingeschaltet.';
        }
    }
    if ($app !== null && !glob($app . '/data-*', GLOB_ONLYDIR) && !is_writable($app)) {
        $out[] = 'PHP darf nicht in den Ordner „app“ schreiben.';
    }
    return $out;
}

function setup_fail($text)
{
    http_response_code(500);
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store');
    echo json_encode(array('error' => $text), JSON_UNESCAPED_UNICODE);
}

// Abbrüche, die sich nicht abfangen lassen, etwa zu wenig Speicher
register_shutdown_function(function () {
    $e = error_get_last();
    if ($e && in_array($e['type'], array(E_ERROR, E_PARSE, E_CORE_ERROR, E_COMPILE_ERROR), true) && !headers_sent()) {
        setup_fail('Auf dem Server ist etwas schiefgegangen. Versuch es gleich noch einmal.');
    }
});

$app = setup_app();
$problems = setup_problems($app);
if (isset($_GET['a']) && $_GET['a'] === 'check') {
    header('Content-Type: text/plain; charset=utf-8');
    header('Cache-Control: no-store');
    if (!$problems) {
        try {
            require $app . '/lib/api.php';
            $config = is_file($app . '/config.php') ? require $app . '/config.php' : array();
            new Store($app, $config);
        } catch (Throwable $e) {
            error_log('HideAndSeek: ' . $e);
            $problems[] = 'Die Datenbank lässt sich nicht öffnen. Näheres steht im Fehlerprotokoll des Webhostings.';
        }
    }
    echo $problems ? "Es fehlt noch etwas:\n\n- " . implode("\n- ", $problems) . "\n" : "Der Server ist bereit.\n";
    if (!setup_https()) {
        echo "\nDiese Seite wurde ohne HTTPS geöffnet. Ohne HTTPS geben Browser keinen Standort heraus. Schalte für die Subdomain ein Zertifikat ein.\n";
    }
    exit;
}
if ($problems) {
    setup_fail($problems[0]);
    exit;
}
require $app . '/lib/api.php';
(new Api($app))->run();

function setup_https()
{
    return (!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off') || (isset($_SERVER['HTTP_X_FORWARDED_PROTO']) && $_SERVER['HTTP_X_FORWARDED_PROTO'] === 'https');
}
