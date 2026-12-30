<?php
declare(strict_types=1);

require __DIR__ . '/game.php';
require __DIR__ . '/clock.php';
require __DIR__ . '/store.php';

final class Api
{
    private const AGENT = 'HideAndSeekCompanion/1.0 (private game helper)';
    private const MAX_UPLOAD = 40 * 1024 * 1024;
    private const BUSY = 'Das waren sehr viele Anfragen. Versuch es in einer Stunde noch einmal.';
    private Store $store;

    public function __construct(private string $app)
    {
    }

    public function run(): void
    {
        try {
            $config = is_file($this->app . '/config.php') ? require $this->app . '/config.php' : [];
            $this->store = new Store($this->app, $config);
            $out = $this->route((string) ($_GET['a'] ?? ''));
            if ($out !== null) {
                $this->send($out);
            }
        } catch (Problem $e) {
            $this->send(['error' => $e->getMessage()], $e->status);
        } catch (Throwable $e) {
            error_log('HideAndSeek: ' . $e);
            $this->send(['error' => 'Auf dem Server ist etwas schiefgegangen. Versuch es gleich noch einmal.'], 500);
        }
    }

    private function send(array $data, int $status = 200): void
    {
        http_response_code($status);
        header('Content-Type: application/json; charset=utf-8');
        header('Cache-Control: no-store');
        echo json_encode($data, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_INVALID_UTF8_SUBSTITUTE);
    }

    private function body(): array
    {
        $in = json_decode(file_get_contents('php://input', length: 2000000) ?: '{}', true);
        return is_array($in) ? $in : throw new Problem('Die Anfrage ist unlesbar.');
    }

    private function needPost(): void
    {
        // Fremde Seiten können diesen Header ohne Freigabe nicht setzen.
        if ($_SERVER['REQUEST_METHOD'] !== 'POST' || ($_SERVER['HTTP_X_GAME'] ?? '') !== '1') {
            throw new Problem('Ungültige Anfrage.', 405);
        }
    }

    private function code(): string
    {
        $code = strtoupper(preg_replace('/[^A-Za-z0-9]/', '', (string) ($_GET['code'] ?? '')));
        return preg_match('/^[A-Z0-9]{6}$/', $code) ? $code : throw new Problem('Der Raumcode hat sechs Zeichen.');
    }

    private function me(array $doc): array
    {
        $hash = hash('sha256', (string) ($_SERVER['HTTP_X_TOKEN'] ?? ''));
        foreach ($doc['members'] as $m) {
            if (hash_equals($m['token'], $hash)) {
                return $m;
            }
        }
        throw new Problem('Du bist nicht mehr in diesem Raum.', 401);
    }

    private function needHost(array $doc): array
    {
        $me = $this->me($doc);
        return $me['id'] === $doc['host'] ? $me : throw new Problem('Das darf nur, wer den Raum erstellt hat.', 403);
    }

    private function room(string $code): array
    {
        return $this->store->read($code) ?? throw new Problem('Diesen Raum gibt es nicht. Prüfe den Code.', 404);
    }

    private function route(string $a): ?array
    {
        switch ($a) {
            case 'create':
                return $this->create();
            case 'info':
                [, $doc] = $this->room($this->code());
                return ['title' => $doc['title'], 'status' => $doc['status'], 'teams' => array_map(fn($t) => [
                    'id' => $t['id'], 'name' => $t['name'], 'colour' => $t['colour'],
                    'members' => array_values(array_map(fn($m) => $m['name'], array_filter($doc['members'], fn($m) => $m['team'] === $t['id']))),
                ], $doc['teams'])];
            case 'join':
                $this->needPost();
                $in = $this->body();
                $joined = null;
                $code = $this->code();
                [, $doc] = $this->room($code);
                // Vier Ziffern wären schnell durchprobiert, und dann säße eine Suchende im Versteck-Team.
                $tries = $doc['status'] !== 'lobby' && is_string($in['team'] ?? null) && in_array($in['team'], array_column($doc['teams'], 'id'), true) ? "pin:$code:{$in['team']}" : null;
                if ($tries) {
                    $this->store->limit($tries, 10, 'Zu viele falsche PINs für dieses Team. Versuch es in einer Stunde noch einmal.');
                }
                $this->store->change($code, function (&$doc) use ($in, &$joined) {
                    $joined = Game::join($doc, $in['name'] ?? '', $in['team'] ?? null, $in['teamName'] ?? '', $in['pin'] ?? '');
                });
                if ($tries) {
                    $this->store->freeLimit($tries);
                }
                return ['token' => $joined[0], 'code' => $code];
            case 'sync':
                return $this->sync();
            case 'position':
                return $this->position();
            case 'area':
            case 'data':
                return $this->blob($a);
            case 'save':
                return $this->save();
            case 'load':
                return $this->load();
            case 'weather':
                $code = $this->code();
                [, $doc] = $this->room($code);
                $this->me($doc);
                return $this->weather($code);
            case 'search':
                $this->needPost();
                [, $doc] = $this->room($this->code());
                $this->needHost($doc);
                $in = $this->body();
                $this->store->limit('search:' . $this->code(), 150, self::BUSY);
                return $this->search((string) ($in['q'] ?? ''), ($in['lang'] ?? '') === 'en');
            case 'suggest':
            case 'place':
                $this->needPost();
                [, $doc] = $this->room($this->code());
                $this->needHost($doc);
                $in = $this->body();
                $this->store->limit("$a:" . $this->code(), $a === 'suggest' ? 900 : 150, self::BUSY);
                return $a === 'suggest' ? $this->suggest((string) ($in['q'] ?? ''), ($in['lang'] ?? '') === 'en') : $this->place((string) ($in['ref'] ?? ''));
            case 'act':
                return $this->act();
        }
        throw new Problem('Unbekannte Anfrage.', 404);
    }

    /** Bremst, wer massenhaft Räume anlegt. Eine Runde am selben WLAN stößt nie daran. */
    private function limitRooms(): void
    {
        $this->store->limit('room:' . $this->store->visitor((string) ($_SERVER['REMOTE_ADDR'] ?? '')), 30, self::BUSY);
    }

    private static function newCode(): string
    {
        $letters = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
        $code = '';
        for ($i = 0; $i < 6; $i++) {
            $code .= $letters[random_int(0, strlen($letters) - 1)];
        }
        return $code;
    }

    /** Hält das Spiel an und gibt es als verschlüsselte Datei heraus. */
    private function save(): ?array
    {
        $this->needPost();
        $code = $this->code();
        [$version, $doc] = $this->store->change($code, function (&$doc) {
            $me = $this->me($doc);
            Game::tick($doc, now());
            Game::hold($doc, $me);
        });
        $bytes = $this->store->seal($code, $version, $doc);
        header('Content-Type: application/octet-stream');
        header('Cache-Control: no-store');
        header('Content-Length: ' . strlen($bytes));
        echo $bytes;
        return null;
    }

    /**
     * Holt ein gesichertes Spiel zurück. Gibt es den Raum noch, entscheidet, wer ihn erstellt hat, ob der alte Stand gilt:
     * Sonst könnten Suchende das Versteck aufdecken und die Zeit danach zurückdrehen.
     */
    private function load(): array
    {
        $this->needPost();
        $this->limitRooms();
        $bytes = file_get_contents('php://input', length: self::MAX_UPLOAD + 1);
        if (strlen($bytes) > self::MAX_UPLOAD) {
            throw new Problem('Die Daten sind zu groß oder beschädigt.', 413);
        }
        $save = $this->store->unseal($bytes);
        $this->store->cleanUp();
        $doc = $save['doc'];
        $was = $code = $doc['code'];
        $out = ['was' => $was, 'title' => $doc['title']];
        $room = $this->store->read($code);
        if ($room && $room[1]['created'] === $doc['created']) {
            if (($_GET['over'] ?? '') !== '1') {
                $hash = hash('sha256', (string) ($_SERVER['HTTP_X_TOKEN'] ?? ''));
                $host = array_filter($room[1]['members'], fn($m) => $m['id'] === $room[1]['host'] && hash_equals($m['token'], $hash));
                return $out + ['code' => $code, 'state' => $room[0] === $save['v'] ? 'same' : 'newer', 'host' => (bool) $host];
            }
            $this->store->change($code, function (&$d) use ($doc) {
                $this->needHost($d);
                $d = Game::restore($d, $doc);
            });
        } else {
            $doc = Game::loaded($doc);
            for ($try = 0; !$this->store->insert($code, $doc, $save['v'] + 1); $try++) {
                if ($try > 20) {
                    throw new Problem('Gerade war kein Raumcode frei. Versuch es noch einmal.', 503);
                }
                $code = $doc['code'] = self::newCode();
            }
        }
        foreach (['area', 'data'] as $kind) {
            if ($save[$kind] !== '') {
                $this->store->write($code, "$kind.json.gz", $save[$kind]);
            }
        }
        return $out + ['code' => $code, 'state' => 'loaded', 'host' => false];
    }

    private function create(): array
    {
        $this->needPost();
        $in = $this->body();
        $this->limitRooms();
        $this->store->cleanUp();
        for ($try = 0; $try < 20; $try++) {
            $code = self::newCode();
            $doc = Game::create($code, Game::text($in['title'] ?? '', 60, 'Der Name des Spiels'), Game::text($in['tz'] ?? '', 60, 'Zeitzone', true) ?: 'Europe/Berlin');
            [$token] = Game::join($doc, $in['name'] ?? '', null, $in['teamName'] ?? '', '');
            if ($this->store->insert($code, $doc)) {
                return ['token' => $token, 'code' => $code];
            }
        }
        throw new Problem('Gerade war kein Raumcode frei. Versuch es noch einmal.', 503);
    }

    private function sync(): array
    {
        $code = $this->code();
        [$version, $doc] = $this->room($code);
        $me = $this->me($doc);
        $now = now();
        $probe = $doc;
        if (Game::tick($probe, $now)) {
            [$version, $doc] = $this->store->change($code, fn(&$d) => Game::tick($d, $now));
            if ($doc['status'] === 'finished') {
                $this->store->dropPositions($code);
            }
        }
        $out = ['v' => $version, 'now' => $now, 'positions' => Game::visible($doc, $me, $this->store->positions($code))];
        if ((int) ($_GET['since'] ?? 0) !== $version) {
            $out['room'] = Game::view($doc, $me, $now);
        }
        return $out;
    }

    private function act(): array
    {
        $this->needPost();
        $in = $this->body();
        $what = (string) ($in['do'] ?? '');
        $code = $this->code();
        // Das Wetter kommt aus dem Netz und wird deshalb vor der Sperre geholt.
        $snap = null;
        if (in_array($what, ['ask', 'detail'], true) && !empty($in['weather'])) {
            $this->me($this->room($code)[1]);
            $snap = $this->weather($code);
        }
        [$version, $doc, $result] = $this->store->change($code, function (&$doc) use ($in, $what, $snap) {
            $me = $this->me($doc);
            Game::tick($doc, now());
            switch ($what) {
                case 'settings':
                    $this->needHost($doc);
                    Game::settings($doc, $in);
                    return true;
                case 'removeArea':
                    $this->needHost($doc);
                    Game::removeArea($doc);
                    return true;
                case 'start':
                    $this->needHost($doc);
                    Game::start($doc);
                    return true;
                case 'remove':
                    Game::removeMember($doc, $me, (string) ($in['member'] ?? ''));
                    return true;
            }
            $result = Game::act($doc, $me, $what, $in);
            if (is_array($result) && $result['weather']) {
                $q = &$doc['questions'][count($doc['questions']) - 1];
                $values = $snap['vars'][$q['tool']['v']] ?? null;
                if (!$values || in_array(null, $values, true)) {
                    throw new Problem('Dafür gibt es gerade keine Wetterdaten. Versuch es gleich noch einmal.', 502);
                }
                $q['snap'] = ['box' => $snap['box'], 'n' => $snap['n'], 'at' => $snap['at'], 'v' => $values];
            }
            return $result;
        });
        if ($what === 'remove') {
            $this->store->dropPosition((string) $in['member']);
            $still = array_filter($doc['members'], fn($m) => hash_equals($m['token'], hash('sha256', (string) ($_SERVER['HTTP_X_TOKEN'] ?? ''))));
            if (!$still) {
                return ['v' => $version, 'now' => now(), 'left' => true];
            }
        }
        if ($doc['status'] === 'finished') {
            $this->store->dropPositions($code);
        }
        $me = $this->me($doc);
        return ['v' => $version, 'now' => now(), 'room' => Game::view($doc, $me, now()), 'positions' => Game::visible($doc, $me, $this->store->positions($code))];
    }

    private function position(): array
    {
        $this->needPost();
        $code = $this->code();
        [, $doc] = $this->room($code);
        $me = $this->me($doc);
        $in = $this->body();
        if (!isset($in['lat']) || $doc['status'] === 'finished') {
            $this->store->dropPosition($me['id']);
        } elseif (is_numeric($in['lat']) && is_numeric($in['lon'] ?? null) && abs($in['lat']) <= 90 && abs($in['lon']) <= 180) {
            $this->store->savePosition($code, $me['id'], (float) $in['lat'], (float) $in['lon'], min(100000, max(0, (float) ($in['acc'] ?? 0))));
        }
        return ['ok' => true];
    }

    /** Spielgebiet und Kartendaten. Sie sind groß und ändern sich nach dem Start nicht mehr. */
    private function blob(string $kind): ?array
    {
        $code = $this->code();
        [, $doc] = $this->room($code);
        if ($_SERVER['REQUEST_METHOD'] === 'GET') {
            $this->me($doc);
            $path = $this->store->file($code, "$kind.json.gz");
            if (!$doc[$kind . 'V'] || !is_file($path)) {
                throw new Problem('Diese Daten sind noch nicht geladen.', 404);
            }
            header('Content-Type: application/octet-stream');
            header('Cache-Control: private, max-age=604800');
            header('Content-Length: ' . filesize($path));
            readfile($path);
            return null;
        }
        $this->needPost();
        $this->needHost($doc);
        if ($doc['status'] !== 'lobby') {
            throw new Problem('Das Spiel hat schon begonnen.');
        }
        $bytes = file_get_contents('php://input', length: self::MAX_UPLOAD + 1);
        if (strlen($bytes) > self::MAX_UPLOAD || !str_starts_with($bytes, "\x1f\x8b")) {
            throw new Problem('Die Daten sind zu groß oder beschädigt.', 413);
        }
        $this->store->write($code, "$kind.json.gz", $bytes);
        $this->store->change($code, function (&$d) use ($kind) {
            if ($d['status'] !== 'lobby') {
                throw new Problem('Das Spiel hat schon begonnen.');
            }
            if ($kind === 'area') {
                Game::areaChanged($d, Game::text($_GET['name'] ?? '', 120, 'Der Name des Gebiets'), max(0, (float) ($_GET['km2'] ?? 0)));
                foreach (['w', 's', 'e', 'n'] as $i => $k) {
                    $d['box'][$i] = max(-180, min(180, (float) ($_GET[$k] ?? 0)));
                }
            } else {
                $d['dataV'] = now();
            }
        });
        return ['ok' => true];
    }

    // ---------------------------------------------------------------- Fremde Dienste

    private function fetch(array $urls, string $lang = 'de'): array
    {
        $multi = curl_multi_init();
        $all = [];
        foreach ($urls as $k => $url) {
            $c = curl_init($url);
            curl_setopt_array($c, [CURLOPT_RETURNTRANSFER => true, CURLOPT_TIMEOUT => 20, CURLOPT_CONNECTTIMEOUT => 8, CURLOPT_USERAGENT => self::AGENT, CURLOPT_HTTPHEADER => ['Accept-Language: ' . $lang]]);
            curl_multi_add_handle($multi, $c);
            $all[$k] = $c;
        }
        do {
            curl_multi_exec($multi, $running);
            $running && curl_multi_select($multi, 0.5);
        } while ($running);
        return array_map(fn($c) => curl_getinfo($c, CURLINFO_RESPONSE_CODE) === 200 ? json_decode((string) curl_multi_getcontent($c), true) : null, $all);
    }

    private function search(string $text, bool $english): array
    {
        $text = Game::text($text, 120, 'Der Suchbegriff');
        $url = (getenv('HNS_NOMINATIM') ?: 'https://nominatim.openstreetmap.org') . '/search?' . http_build_query(['q' => $text, 'format' => 'jsonv2', 'polygon_geojson' => 1, 'polygon_threshold' => 0.00005, 'limit' => 6]);
        [$hits] = $this->fetch([$url], $english ? 'en' : 'de');
        if ($hits === null) {
            throw new Problem('Die Ortssuche antwortet gerade nicht. Versuch es gleich noch einmal.', 502);
        }
        return ['places' => array_map(fn($h) => [
            'name' => $h['name'] ?: explode(',', $h['display_name'])[0], 'detail' => $h['display_name'], 'lat' => (float) $h['lat'], 'lon' => (float) $h['lon'],
            'geometry' => in_array($h['geojson']['type'] ?? '', ['Polygon', 'MultiPolygon'], true) ? $h['geojson'] : null,
        ], $hits)];
    }

    /** Vorschläge beim Tippen. Nominatim erlaubt das nicht, Photon ist dafür gemacht. */
    private function suggest(string $text, bool $english): array
    {
        $text = Game::text($text, 120, 'Der Suchbegriff');
        $layers = implode('', array_map(fn($l) => "&layer=$l", ['city', 'county', 'state', 'country', 'district', 'locality']));
        $url = (getenv('HNS_PHOTON') ?: 'https://photon.komoot.io') . '/api/?' . http_build_query(['q' => $text, 'limit' => 8, 'lang' => $english ? 'en' : 'de']) . $layers;
        [$found] = $this->fetch([$url]);
        $out = [];
        foreach ($found['features'] ?? [] as $f) {
            $p = $f['properties'] ?? [];
            $at = $f['geometry']['coordinates'] ?? null;
            if (!isset($p['name'], $p['osm_type'], $p['osm_id'], $at[0], $at[1])) {
                continue;
            }
            $detail = implode(', ', array_diff(array_unique(array_filter([$p['city'] ?? '', $p['county'] ?? '', $p['state'] ?? '', $p['country'] ?? ''])), [$p['name']]));
            $out[$p['name'] . '|' . $detail] ??= ['name' => $p['name'], 'detail' => $detail, 'lat' => (float) $at[1], 'lon' => (float) $at[0], 'geometry' => null, 'ref' => $p['osm_type'] . $p['osm_id']];
        }
        return ['places' => array_slice(array_values($out), 0, 6)];
    }

    /** Umriss eines vorgeschlagenen Orts */
    private function place(string $ref): array
    {
        if (!preg_match('/^[NWR]\d{1,15}$/', $ref)) {
            throw new Problem('Ungültige Anfrage.');
        }
        $url = (getenv('HNS_NOMINATIM') ?: 'https://nominatim.openstreetmap.org') . '/lookup?' . http_build_query(['osm_ids' => $ref, 'format' => 'jsonv2', 'polygon_geojson' => 1, 'polygon_threshold' => 0.00005]);
        [$hits] = $this->fetch([$url]);
        if ($hits === null) {
            throw new Problem('Die Ortssuche antwortet gerade nicht. Versuch es gleich noch einmal.', 502);
        }
        $g = $hits[0]['geojson'] ?? null;
        return ['geometry' => in_array($g['type'] ?? '', ['Polygon', 'MultiPolygon'], true) ? $g : null];
    }

    /** Wetter auf einem Raster über dem Spielgebiet, höchstens alle 15 Minuten neu. Alle Teams bekommen dieselben Werte. */
    private function weather(string $code): array
    {
        $path = $this->store->file($code, 'weather.json');
        $old = is_file($path) ? json_decode((string) file_get_contents($path), true) : null;
        [, $doc] = $this->room($code);
        $box = $doc['box'] ?? throw new Problem('Es gibt noch kein Spielgebiet.');
        if ($old && $old['box'] == $box && $old['at'] > now() - 900000) {
            return $old;
        }
        $n = 7;
        $lat = $lon = [];
        for ($y = 0; $y < $n; $y++) {
            for ($x = 0; $x < $n; $x++) {
                $lat[] = round($box[1] + ($box[3] - $box[1]) * $y / ($n - 1), 4);
                $lon[] = round($box[0] + ($box[2] - $box[0]) * $x / ($n - 1), 4);
            }
        }
        $where = 'latitude=' . implode(',', $lat) . '&longitude=' . implode(',', $lon) . '&timezone=auto';
        [$w, $a] = $this->fetch([
            (getenv('HNS_WEATHER') ?: 'https://api.open-meteo.com') . "/v1/forecast?$where&current=temperature_2m,wind_speed_10m,relative_humidity_2m&daily=precipitation_probability_max&forecast_days=1",
            (getenv('HNS_AIR') ?: 'https://air-quality-api.open-meteo.com') . "/v1/air-quality?$where&current=european_aqi",
        ]);
        if (!is_array($w) || count($w) !== $n * $n) {
            // Ältere Werte sind besser als gar keine, solange sie alle teilen.
            return $old && $old['box'] == $box && $old['at'] > now() - 7200000 ? $old : throw new Problem('Der Wetterdienst antwortet gerade nicht. Versuch es gleich noch einmal.', 502);
        }
        $pick = fn($list, $get) => is_array($list) && count($list) === $n * $n ? array_map($get, $list) : null;
        $out = ['box' => $box, 'n' => $n, 'at' => now(), 'vars' => [
            'temp' => $pick($w, fn($p) => $p['current']['temperature_2m'] ?? null),
            'wind' => $pick($w, fn($p) => $p['current']['wind_speed_10m'] ?? null),
            'hum' => $pick($w, fn($p) => $p['current']['relative_humidity_2m'] ?? null),
            'rain' => $pick($w, fn($p) => $p['daily']['precipitation_probability_max'][0] ?? null),
            'aqi' => $pick($a, fn($p) => $p['current']['european_aqi'] ?? null),
        ]];
        $this->store->write($code, 'weather.json', json_encode($out));
        return $out;
    }
}
