<?php
// Spielt eine Partie gegen den echten Server durch: php tests/server.php
declare(strict_types=1);
require __DIR__ . '/../app/lib/clock.php';

$fails = 0;
$checks = 0;
function check(string $what, bool $ok, mixed $got = null): void
{
    global $fails, $checks;
    $checks++;
    if (!$ok) {
        $fails++;
        echo "FEHLER: $what " . json_encode($got, JSON_UNESCAPED_UNICODE) . "\n";
    }
}

$cases = json_decode(file_get_contents(__DIR__ . '/clock.json'), true);
foreach ($cases['active'] as $c) {
    check('Clock::active', Clock::active($c['from'], $c['to'], $c['pauses']) === $c['ms'], $c);
}
foreach ($cases['after'] as $c) {
    check('Clock::after', Clock::after($c['from'], $c['ms'], $c['pauses']) === $c['at'], $c);
}
$t = strtotime('2026-07-01 12:00 Europe/Berlin') * 1000;
$rests = Clock::rests(['from' => '22:00', 'to' => '07:00'], 'Europe/Berlin', $t, $t);
check('Ruhepause über Mitternacht', $rests[0] === [strtotime('2026-07-01 22:00 Europe/Berlin') * 1000, strtotime('2026-07-02 07:00 Europe/Berlin') * 1000], $rests[0]);

// ------------------------------------------------------------------ Server mit eigenem Datenordner
$dir = sys_get_temp_dir() . '/hns' . bin2hex(random_bytes(4));
mkdir("$dir/public", 0777, true);
exec('cp -r ' . escapeshellarg(__DIR__ . '/../app') . ' ' . escapeshellarg("$dir/app") . ' && rm -rf ' . escapeshellarg($dir) . '/app/data-* ' . escapeshellarg("$dir/app/config.php"));
copy(__DIR__ . '/../public/api.php', "$dir/public/api.php");
// Die Uhr lässt sich über eine Datei vorstellen, damit der Test nicht eine Stunde wartet.
$game = file_get_contents("$dir/app/lib/game.php");
file_put_contents("$dir/app/lib/game.php", str_replace('return (int) floor(microtime(true) * 1000);', "return (int) floor(microtime(true) * 1000) + (int) @file_get_contents('$dir/shift');", $game));
file_put_contents("$dir/public/mock.php", '<?php
if (str_contains($_SERVER["REQUEST_URI"], "/api/")) {
    $f = fn($n, $t, $id) => ["geometry" => ["coordinates" => [6.96, 50.94]], "properties" => ["name" => $n, "osm_type" => $t, "osm_id" => $id, "state" => "Nordrhein-Westfalen", "country" => "Deutschland"]];
    exit(json_encode(["features" => [$f("Köln", "R", 62578), $f("Köln", "N", 1), $f("Kölleda", "R", 2)]]));
}
if (str_contains($_SERVER["REQUEST_URI"], "/lookup")) {
    exit(json_encode([["geojson" => ["type" => "Polygon", "coordinates" => [[[6, 50], [7, 50], [7, 51], [6, 50]]]]]]));
}
$n = count(explode(",", $_GET["latitude"] ?? "0"));
$one = fn($i) => ["current" => ["temperature_2m" => 10 + $i / 10, "wind_speed_10m" => 5, "relative_humidity_2m" => 60, "european_aqi" => 20 + $i], "daily" => ["precipitation_probability_max" => [30]]];
echo json_encode(array_map($one, range(0, $n - 1)));');
$port = 20000 + random_int(0, 9999);
$base = "http://127.0.0.1:$port";
$env = ['HNS_WEATHER' => "$base/mock.php", 'HNS_AIR' => "$base/mock.php", 'HNS_PHOTON' => "$base/mock.php", 'HNS_NOMINATIM' => "$base/mock.php", 'PATH' => getenv('PATH'), 'PHP_CLI_SERVER_WORKERS' => '4'];
$server = proc_open([PHP_BINARY, '-S', "127.0.0.1:$port", '-t', "$dir/public"], [1 => ['file', "$dir/log", 'w'], 2 => ['file', "$dir/log", 'a']], $pipes, null, $env);
register_shutdown_function(function () use ($server, $dir) {
    proc_terminate($server);
    exec('rm -rf ' . escapeshellarg($dir));
});
for ($i = 0; $i < 50 && !@fsockopen('127.0.0.1', $port); $i++) {
    usleep(100000);
}

$shift = 0;
function skip(float $minutes): void
{
    global $shift, $dir;
    $shift += (int) ($minutes * 60000);
    file_put_contents("$dir/shift", (string) $shift);
}
function call(string $a, ?string $token, mixed $body = null, string $query = '', bool $raw = false): array
{
    global $base;
    $c = curl_init("$base/api.php?a=$a$query");
    curl_setopt_array($c, [CURLOPT_RETURNTRANSFER => true, CURLOPT_PROXY => '', CURLOPT_HTTPHEADER => ["X-Token: $token", 'X-Game: 1']]);
    if ($body !== null) {
        curl_setopt_array($c, [CURLOPT_POST => true, CURLOPT_POSTFIELDS => $raw ? $body : json_encode($body)]);
    }
    $text = curl_exec($c);
    return [curl_getinfo($c, CURLINFO_RESPONSE_CODE), json_decode((string) $text, true) ?? ['raw' => $text]];
}

[$s, $r] = call('create', null, ['title' => 'Testrunde', 'name' => 'Ada', 'teamName' => 'Rot', 'tz' => 'Europe/Berlin']);
check('Raum anlegen', $s === 200 && strlen($r['code']) === 6, $r);
$code = '&code=' . $r['code'];
$ada = $r['token'];
$act = function (string $token, string $do, array $in = [], bool $ok = true) use ($code) {
    [$s, $r] = call('act', $token, ['do' => $do] + $in, $code);
    check("$do " . json_encode($in), ($s === 200) === $ok, [$s, $r['error'] ?? null]);
    return $r['room'] ?? $r;
};
$sync = fn(string $token) => call('sync', $token, null, "$code&since=0")[1];

[, $r] = call('join', null, ['name' => 'Bo', 'teamName' => 'Blau'], $code);
$bo = $r['token'];
[$s] = call('join', null, ['name' => 'Cy', 'teamName' => 'blau'], $code);
check('Doppelter Teamname', $s === 400, $s);
$blue = $sync($bo)['room']['me']['team'];
[$s, $r] = call('join', null, ['name' => 'Cy', 'team' => $blue], $code);
check('Team beitreten', $s === 200, $r);
[$s] = call('sync', 'falsch', null, $code);
check('Ohne Schlüssel kein Zugriff', $s === 401, $s);

$act($bo, 'settings', ['size' => 'L'], false);
$room = $act($ada, 'settings', ['size' => 'S', 'autoSize' => false, 'expansion' => true]);
check('Größe setzt Werte aus dem Regelwerk', $room['settings']['hiding'] === 30 && $room['settings']['zone'] === 500, $room['settings']);
$room = $act($ada, 'settings', ['zone' => 800]);
check('Zone überschreiben', $room['settings']['zone'] === 800 && $room['settings']['size'] === 'S', $room['settings']);
$act($ada, 'settings', ['zone' => 5], false);
$room = $act($ada, 'settings', ['plan' => true]);
check('Spiel planen', $room['settings']['plan'] === true, $room['settings']);
$act($ada, 'settings', ['rounds' => 3, 'endAt' => 4000000000000, 'rest' => ['from' => '22:00', 'to' => '08:00']]);
$room = $act($ada, 'settings', ['plan' => false]);
check('Jetzt spielen setzt den Zeitplan zurück', [$room['settings']['plan'], $room['settings']['rounds'], $room['settings']['endAt'], $room['settings']['rest']] === [false, 1, null, null], $room['settings']);
$act($ada, 'start', [], false);
$gz = gzencode('{"x":1}');
[$s, $r] = call('area', $ada, $gz, "$code&name=K%C3%B6ln&km2=405&w=6.77&s=50.83&e=7.16&n=51.08", true);
check('Gebiet hochladen', $s === 200, $r);
[$s] = call('area', $bo, $gz, "$code&name=X", true);
check('Gebiet nur durch den Host', $s === 403, $s);
[$s] = call('data', $ada, $gz, $code, true);
check('Daten hochladen', $s === 200, $s);
[, $r] = call('data', $bo, null, $code);
check('Daten laden', gzdecode($r['raw']) === '{"x":1}');

$room = $act($bo, 'removeArea', [], false);
$room = $act($ada, 'removeArea');
check('Gebiet entfernen', $room['areaV'] === 0 && $room['dataV'] === 0 && $room['settings']['areaName'] === '', $room['settings']);
call('area', $ada, $gz, "$code&name=K%C3%B6ln&km2=405&w=6.77&s=50.83&e=7.16&n=51.08", true);
call('data', $ada, $gz, $code, true);
check('Neues Gebiet bekommt eine neue Nummer', $sync($ada)['room']['areaV'] === 2, $sync($ada)['room']['areaV']);
check('Keine Verkehrsmittel vorausgewählt', $room['settings']['modes'] === [], $room['settings']);
$act($ada, 'start', [], false);
$act($ada, 'settings', ['modes' => ['tram', 'metro', 'bus']]);
$room = $act($ada, 'settings', ['start' => ['id' => 'neumarkt', 'n' => 'Neumarkt', 'lat' => 50.936, 'lon' => 6.948]]);
check('Startpunkt gespeichert', ($room['settings']['start']['n'] ?? '') === 'Neumarkt', $room['settings']);
$act($ada, 'settings', ['start' => ['id' => 'x', 'n' => 'X']], false);
$room = $act($ada, 'settings', ['modes' => ['tram', 'metro']]);
check('Weniger Verkehrsmittel löschen den Startpunkt', $room['settings']['start'] === null, $room['settings']);
call('data', $ada, $gz, $code, true);
[, $r] = call('suggest', $ada, ['q' => 'Köl'], $code);
check('Ortsvorschläge ohne Doppelte', array_column($r['places'] ?? [], 'ref') === ['R62578', 'R2'], $r);
[, $r] = call('place', $ada, ['ref' => 'R62578'], $code);
check('Umriss zum Vorschlag', ($r['geometry']['type'] ?? '') === 'Polygon', $r);
[$s] = call('suggest', $bo, ['q' => 'Köl'], $code);
check('Vorschläge nur für den Host', $s === 403, $s);
$room = $act($ada, 'start');
$hider = $room['rounds'][0]['team'] === $blue ? $bo : $ada;
$seeker = $hider === $bo ? $ada : $bo;
$at = ['lat' => 50.94, 'lon' => 6.96];
$station = ['id' => 'dom', 'n' => 'Dom/Hbf', 'lat' => 50.942, 'lon' => 6.957];
$act($seeker, 'ask', ['q' => 'radar-1000', 'params' => ['at' => $at]], false);
$act($seeker, 'station', ['station' => $station], false);
$room = $act($hider, 'station', ['station' => $station]);
check('Versteck-Team sieht seine Haltestelle', $room['rounds'][0]['station']['n'] === 'Dom/Hbf');
check('Suchende sehen sie nicht', $sync($seeker)['room']['rounds'][0]['station'] === null);
$act($hider, 'trap', ['n' => 'Ebertplatz', 'lat' => 50.95, 'lon' => 6.96, 'minutes' => 15, 'open' => false]);
check('Verdeckte Zeitfalle bleibt geheim', $sync($seeker)['room']['rounds'][0]['traps'] === []);

skip(31);
$room = $act($seeker, 'ask', ['q' => 'radar-1000', 'params' => ['at' => $at]]);
$q = $room['questions'][0];
check('Radarfrage offen', $q['state'] === 'open' && $q['params']['m'] === 1000, $q);
$act($seeker, 'ask', ['q' => 'radar-2000', 'params' => ['at' => $at]], false);
$act($seeker, 'answer', ['id' => $q['id'], 'value' => 'yes'], false);
$room = $act($hider, 'answer', ['id' => $q['id'], 'value' => 'yes']);
check('Belohnung Radar', $room['questions'][0]['reward'] === ['draw' => 2, 'keep' => 1, 'times' => 1], $room['questions'][0]);
$room = $act($seeker, 'ask', ['q' => 'radar-1000', 'params' => ['at' => $at]]);
check('Wiederholung kostet doppelt', $room['questions'][1]['times'] === 2, $room['questions'][1]);

// Verspätete Antwort: Die Versteckuhr steht, und es gibt keine Karten.
skip(8);
$room = $act($hider, 'answer', ['id' => $room['questions'][1]['id'], 'value' => 'no']);
check('Zu spät geantwortet', $room['questions'][1]['late'] && $room['questions'][1]['reward'] === null, $room['questions'][1]);
$stop = end($room['rounds'][0]['stops']);
check('Uhr stand drei Minuten', abs($stop[1] - $stop[0] - 180000) < 3000, $stop);

// Thermometer
$room = $act($seeker, 'ask', ['q' => 'thermometer-1000', 'params' => ['at' => $at]]);
$id = end($room['questions'])['id'];
$act($seeker, 'thermoEnd', ['id' => $id, 'at' => ['lat' => 50.945, 'lon' => 6.96]], false);
$act($hider, 'answer', ['id' => $id, 'value' => 'yes'], false);
$act($seeker, 'thermoEnd', ['id' => $id, 'at' => ['lat' => 50.95, 'lon' => 6.96]]);
$act($hider, 'answer', ['id' => $id, 'value' => 'no']);

// Zufallsfrage und Veto
$room = $act($seeker, 'ask', ['q' => 'matching-park', 'params' => ['at' => $at]]);
$id = end($room['questions'])['id'];
$room = $act($hider, 'random', ['id' => $id]);
$q = end($room['questions']);
check('Zufallsfrage wartet auf Angaben', $q['state'] === 'detail' && $q['q'] !== 'matching-park', $q);
$act($seeker, 'detail', ['id' => $id, 'params' => ['at' => $at]]);
$act($hider, 'veto', ['id' => $id]);
$room = $act($seeker, 'ask', ['q' => 'photo-baum']);
$act($hider, 'answer', ['id' => end($room['questions'])['id'], 'value' => 'yes']);

// Pause
$act($seeker, 'pause', ['reason' => ''], false);
$before = $sync($ada)['room'];
$room = $act($seeker, 'pause', ['reason' => 'Bahn steht']);
check('Begründung sichtbar', $sync($hider)['room']['pauses'][0]['reason'] === 'Bahn steht');
$act($seeker, 'ask', ['q' => 'radar-500', 'params' => ['at' => $at]], false);
skip(20);
$act($hider, 'resume');

// Bewegen
$room = $act($hider, 'move');
check('Alte Haltestelle ist bekannt', $sync($seeker)['room']['rounds'][0]['moves'][0]['station']['n'] === 'Dom/Hbf');
$act($seeker, 'ask', ['q' => 'radar-500', 'params' => ['at' => $at]], false);
skip(11);
$act($hider, 'station', ['station' => $station]);
$act($hider, 'trap', ['hit' => $room['rounds'][0]['traps'][0]['id']]);
$act($hider, 'credit', ['minutes' => -5, 'reason' => 'Fluch']);

// Standorte
call('position', $seeker, $at, $code);
call('position', $hider, $at, $code);
check('Versteck-Team sieht die Suchenden', count($sync($hider)['positions']) === 2);
check('Suchende sehen das Versteck nicht', count($sync($seeker)['positions']) === 1);

skip(5);
$room = $act($seeker, 'found');
check('Nächste Runde wartet', count($room['rounds']) === 2 && $room['rounds'][1]['hidingStart'] === null, $room['rounds']);
// „Gefunden“ lässt sich zurücknehmen. Bis die nächste Runde läuft, darf es deshalb nichts verraten.
check('Versteck bleibt zuerst verdeckt', $sync($seeker)['room']['rounds'][0]['station'] === null && $sync($hider)['room']['rounds'][0]['station'] !== null);
call('position', $hider, $at, $code);
check('Standort des Verstecks bleibt verdeckt', count($sync($seeker)['positions']) === 1, $sync($seeker)['positions']);
$act($hider, 'bonus', ['round' => 0, 'minutes' => 10, 'percent' => 10]);
$act($seeker, 'bonus', ['round' => 0, 'minutes' => 10], $seeker === $ada);
$act($seeker, 'unfound');
$act($seeker, 'found');
skip(11);
$room = $sync($ada)['room'];
check('Zweite Runde beginnt nach zehn Minuten', $room['rounds'][1]['hidingStart'] !== null);
check('Versteck ist danach bekannt', $sync($seeker)['room']['rounds'][0]['station']['n'] === 'Dom/Hbf');
skip(40);
$act($hider, 'ask', ['q' => 'radar-500', 'params' => ['at' => $at]]);
$room = $act($hider, 'found');
check('Spiel zu Ende', $room['status'] === 'finished', $room['status']);
call('position', $seeker, $at, $code);
check('Nach dem Ende bleiben keine Standorte', $sync($seeker)['positions'] === [], $sync($seeker)['positions']);

// Team-PINs lassen sich nicht durchprobieren
$teams = array_column($room['teams'], 'id');
$other = $teams[0] === $room['me']['team'] ? $teams[1] : $teams[0];
$codes = [];
for ($i = 0; $i < 12; $i++) {
    $codes[] = call('join', null, ['name' => 'Eve', 'team' => $other, 'pin' => 'nein'], $code)[0];
}
check('Nach zehn falschen PINs ist Schluss', $codes === [...array_fill(0, 10, 403), 429, 429], $codes);
[$s] = call('join', null, ['name' => 'Eve', 'team' => $room['me']['team'], 'pin' => $room['pin']], $code);
check('Das andere Team bleibt offen', $s === 200, $s);
skip(61);
[$s] = call('join', null, ['name' => 'Eve', 'team' => $other, 'pin' => 'nein'], $code);
check('Nach einer Stunde geht es wieder', $s === 403, $s);

// Expert Mode mit Wetter, zweites Spiel
[, $r] = call('create', null, ['title' => 'Expert', 'name' => 'Ada', 'teamName' => 'Rot']);
$ada = $r['token'];
$code2 = $code;
$code = '&code=' . $r['code'];
$act = function (string $token, string $do, array $in = [], bool $ok = true) use ($code) {
    [$s, $r] = call('act', $token, ['do' => $do] + $in, $code);
    check("Expert $do " . json_encode($in), ($s === 200) === $ok, [$s, $r['error'] ?? null]);
    return $r['room'] ?? $r;
};
[, $r] = call('join', null, ['name' => 'Bo', 'teamName' => 'Blau'], $code);
$bo = $r['token'];
$act($ada, 'settings', ['mode' => 'expert', 'size' => 'M', 'modes' => ['tram']]);
call('area', $ada, $gz, "$code&name=K&km2=405&w=6.77&s=50.83&e=7.16&n=51.08", true);
call('data', $ada, $gz, $code, true);
$room = $act($ada, 'start');
$hider = $room['rounds'][0]['team'] === $room['me']['team'] ? $ada : $bo;
$seeker = $hider === $ada ? $bo : $ada;
skip(61);
$room = $act($seeker, 'ask', ['q' => 'weather-temperatur', 'params' => ['at' => $at], 'weather' => true]);
$q = end($room['questions']);
check('Wetterwerte hängen an der Frage', count($q['snap']['v'] ?? []) === $q['snap']['n'] ** 2, $q);
$act($hider, 'answer', ['id' => $q['id'], 'value' => 'yes']);
$act($seeker, 'ask', ['q' => 'weather-temperatur', 'params' => ['at' => $at], 'weather' => true], false);
[$s] = call('act', 'falsch', ['do' => 'ask', 'q' => 'weather-wind', 'weather' => true], $code);
check('Ohne Schlüssel keine Frage', $s === 401, $s);
// Unlesbare Angaben dürfen nicht bis zu den Geräten der anderen kommen.
foreach ([['stops' => 'x'], ['value' => []], ['area' => ['name' => 'A', 'geometry' => ['type' => 'Polygon', 'coordinates' => 5]]], ['area' => 'x']] as $bad) {
    $act($seeker, 'ask', ['q' => 'matching-landmasse', 'params' => ['at' => $at] + $bad], false);
}
$ring = [[6.9, 50.9], [7, 50.9], [7, 51], [6.9, 50.9]];
$room = $act($seeker, 'ask', ['q' => 'matching-landmasse', 'params' => ['at' => $at, 'fremd' => 1, 'area' => ['name' => 'A', 'geometry' => ['type' => 'MultiPolygon', 'coordinates' => [[$ring]]]]]]);
$q = end($room['questions']);
check('Nur bekannte Angaben werden gespeichert', !isset($q['params']['fremd']) && $q['params']['area']['geometry']['coordinates'][0][0][1] == [7, 50.9], $q['params']);
$act($hider, 'answer', ['id' => $q['id'], 'value' => 'yes']);
$room = $act($seeker, 'ask', ['q' => 'photo-zufall']);
$q = end($room['questions']);
check('Würfel bleiben den Suchenden verborgen', empty($q['params']['dice']), $q);
$room = $act($hider, 'random', ['id' => $q['id']]);
check('Zufallsfoto ist sofort bereit', end($room['questions'])['state'] === 'open', end($room['questions']));
$act($hider, 'answer', ['id' => $q['id'], 'value' => 'null']);
$act($ada, 'finish');

// Pause vor dem vereinbarten Beginn
[, $r] = call('create', null, ['title' => 'Später', 'name' => 'Ada', 'teamName' => 'Rot', 'tz' => 'Europe/Berlin']);
$code = '&code=' . $r['code'];
$ada = $r['token'];
$act = function (string $token, string $do, array $in = []) use ($code) {
    [$s, $r] = call('act', $token, ['do' => $do] + $in, $code);
    check("$do " . json_encode($in), $s === 200, $r['error'] ?? null);
    return $r['room'] ?? $r;
};
call('join', null, ['name' => 'Bo', 'teamName' => 'Blau'], $code);
$start = (int) floor(microtime(true) * 1000) + $shift + 30 * 60000;
$act($ada, 'settings', ['modes' => ['tram'], 'startAt' => $start]);
call('area', $ada, $gz, "$code&name=K&km2=405&w=6.77&s=50.83&e=7.16&n=51.08", true);
call('data', $ada, $gz, $code, true);
$act($ada, 'start');
$act($ada, 'pause', ['reason' => 'Bahn fällt aus']);
skip(45);
$room = $act($ada, 'resume');
$moved = $room['rounds'][0]['hidingStart'] - $start;
check('Pause verschiebt den Beginn', $moved >= 45 * 60000 && $moved < 46 * 60000, $moved);
check('Log zeigt den neuen Beginn', in_array($room['rounds'][0]['hidingStart'], array_column($room['log'], 'at'), true), $room['log']);

// Spielstand sichern und fortsetzen
[, $r] = call('create', null, ['title' => 'Lang', 'name' => 'Ada', 'teamName' => 'Rot', 'tz' => 'Europe/Berlin']);
$plain = $r['code'];
$code = '&code=' . $plain;
$ada = $r['token'];
$act = function (string $token, string $do, array $in = [], bool $ok = true) use ($code) {
    [$s, $r] = call('act', $token, ['do' => $do] + $in, $code);
    check("$do " . json_encode($in), ($s === 200) === $ok, $r['error'] ?? null);
    return $r['room'] ?? $r;
};
$bo = call('join', null, ['name' => 'Bo', 'teamName' => 'Blau'], $code)[1]['token'];
$end = (int) floor(microtime(true) * 1000) + $shift + 5 * 3600000;
$act($ada, 'settings', ['modes' => ['tram'], 'endAt' => $end]);
call('area', $ada, $gz, "$code&name=K&km2=405&w=6.77&s=50.83&e=7.16&n=51.08", true);
call('data', $ada, $gz, $code, true);
$room = $act($ada, 'start');
[$hider, $seeker] = $room['rounds'][0]['team'] === $room['me']['team'] ? [$ada, $bo] : [$bo, $ada];
$act($hider, 'station', ['station' => ['id' => 'geheim', 'n' => 'Geheimversteck', 'lat' => 50.9, 'lon' => 6.9]]);
$sync = fn(string $token) => call('sync', $token, null, "$code&since=0")[1];
$left = $sync($ada)['room']['rounds'][0]['hidingEnd'] - $sync($ada)['now'];
[$s] = call('save', 'falsch', [], $code);
check('Sichern nur im Raum', $s === 401, $s);
[$s, $r] = call('save', $seeker, [], $code);
$file = $r['raw'] ?? '';
check('Sichern', $s === 200 && str_starts_with($file, 'HNS1'), [$s, strlen($file)]);
check('Versteck steht nicht lesbar in der Datei', !str_contains($file, 'Geheim') && !str_contains($file, "\x1f\x8b\x08\x00"));
$room = $sync($ada)['room'];
check('Sichern pausiert', end($room['pauses'])['to'] === null && end($room['pauses'])['reason'] === 'Spielstand gesichert', $room['pauses']);
[$s, $r] = call('load', null, $file, '', true);
check('Raum noch da und unverändert', $s === 200 && $r['state'] === 'same' && $r['code'] === $plain, $r);
[$s] = call('load', null, substr($file, 0, -1) . chr(ord($file[strlen($file) - 1]) ^ 1), '', true);
check('Beschädigte Datei', $s === 400, $s);
[$s] = call('load', null, 'HNS1', '', true);
check('Fremde Datei', $s === 400, $s);
// Weitergespielt: Nur wer den Raum erstellt hat, darf zurück.
$act($ada, 'resume');
$act($ada, 'pause', ['reason' => 'Später']);
[, $r] = call('load', $bo, $file, '', true);
check('Neuerer Stand', $r['state'] === 'newer' && $r['host'] === false, $r);
[$s] = call('load', $bo, $file, '&over=1', true);
check('Zurücksetzen nicht für alle', $s === 403, $s);
[, $r] = call('load', $ada, $file, '', true);
check('Host erkannt', $r['host'] === true, $r);
$cy = call('join', null, ['name' => 'Cy', 'team' => $room['teams'][0]['id'], 'pin' => $room['pin']], $code)[1]['token'];
[$s, $r] = call('load', $ada, $file, '&over=1', true);
check('Host setzt zurück', $s === 200 && $r['state'] === 'loaded', $r);
$room = $sync($cy)['room'];
check('Wer später kam, bleibt', count($room['members']) === 3 && count($room['pauses']) === 1, $room['pauses']);
// Der Raum ist nach 60 Tagen gelöscht, die Datei bringt ihn zurück.
skip(60 * 1440);
call('create', null, ['title' => 'Neu', 'name' => 'X', 'teamName' => 'Y', 'tz' => 'Europe/Berlin']);
[$s] = call('sync', $ada, null, "$code&since=0");
check('Raum gelöscht', $s === 404, $s);
[$s, $r] = call('load', null, $file, '', true);
check('Laden nach dem Löschen', $s === 200 && $r['state'] === 'loaded' && $r['code'] === $plain, $r);
$room = $sync($hider)['room'];
check('Alte Schlüssel gelten, Spiel läuft noch', $room['status'] === 'running' && $room['rounds'][0]['station']['n'] === 'Geheimversteck', $room);
check('Suchende sehen das Versteck nicht', $sync($seeker)['room']['rounds'][0]['station'] === null);
[, $r] = call('data', $ada, null, $code);
check('Kartendaten sind wieder da', gzdecode($r['raw']) === '{"x":1}');
$room = $act($ada, 'resume');
$now = $sync($ada)['now'];
check('Versteckzeit wie beim Sichern', abs($room['rounds'][0]['hidingEnd'] - $now - $left) < 5000, [$room['rounds'][0]['hidingEnd'] - $now, $left]);
check('Spielende verschoben', abs($room['settings']['endAt'] - $now - 5 * 3600000) < 20000, $room['settings']['endAt'] - $now);

// Massenhaft Räume anlegen
$codes = [];
for ($i = 0; $i < 31; $i++) {
    $codes[] = call('create', null, ['title' => 'Viele', 'name' => 'X', 'teamName' => 'Y'])[0];
}
check('Räume je Anschluss begrenzt', end($codes) === 429 && $codes[0] === 200, $codes);

echo $fails ? "$fails von $checks Prüfungen fehlgeschlagen.\n" . file_get_contents("$dir/log") : "Alle $checks Prüfungen bestanden.\n";
exit($fails ? 1 : 0);
