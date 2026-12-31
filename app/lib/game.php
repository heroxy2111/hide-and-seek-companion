<?php
declare(strict_types=1);

final class Problem extends RuntimeException
{
    public function __construct(string $message, public int $status = 400)
    {
        parent::__construct($message);
    }
}

function now(): int
{
    return (int) floor(microtime(true) * 1000);
}

/** Spielregeln und Spielstand. Kennt weder Datenbank noch HTTP. */
final class Game
{
    private const COLOURS = ['#d8402f', '#1c64b4', '#2c8a43', '#dd7f1c', '#87409a', '#178ba3', '#c2185b', '#8a6d1f'];
    private const PLAN_MS = 600000;
    /** Größte erlaubte Zusatzdaten einer Frage, etwa eine gezeichnete Fläche */
    private const MAX_PARAMS = 400000;

    private static array $catalog = [];

    public static function catalog(): array
    {
        return self::$catalog ?: self::$catalog = json_decode(file_get_contents(__DIR__ . '/../catalog.json'), true);
    }

    public static function id(string $prefix): string
    {
        return $prefix . bin2hex(random_bytes(5));
    }

    public static function text(mixed $v, int $max, string $what, bool $empty = false): string
    {
        $s = is_string($v) ? trim(preg_replace('/[\x00-\x09\x0b-\x1f\x7f]/u', '', $v) ?? '') : '';
        if ($s === '' && !$empty) {
            throw new Problem("$what fehlt.");
        }
        return mb_substr($s, 0, $max);
    }

    public static function create(string $code, string $title, string $tz): array
    {
        $size = self::catalog()['sizes']['M'];
        return [
            'code' => $code, 'title' => $title, 'created' => now(), 'host' => '', 'status' => 'lobby',
            'settings' => [
                'mode' => 'base', 'expansion' => false, 'areaName' => '', 'km2' => 0, 'modes' => [],
                'size' => 'M', 'autoSize' => true, 'zone' => $size['zone'], 'hiding' => $size['hiding'], 'photo' => $size['photo'], 'move' => $size['move'],
                'plan' => false, 'rounds' => 1, 'startAt' => null, 'endAt' => null, 'rest' => null, 'tz' => $tz, 'levels' => [0, 0, 0, 0], 'start' => null,
            ],
            'areaV' => 0, 'dataV' => 0, 'teams' => [], 'members' => [], 'order' => [], 'rounds' => [], 'pauses' => [], 'questions' => [], 'log' => [],
        ];
    }

    // ---------------------------------------------------------------- Nachschlagen

    public static function &team(array &$doc, string $id): array
    {
        foreach ($doc['teams'] as &$t) {
            if ($t['id'] === $id) {
                return $t;
            }
        }
        throw new Problem('Dieses Team gibt es nicht mehr.');
    }

    private static function teamName(array $doc, string $id): string
    {
        return self::team($doc, $id)['name'];
    }

    private static function &round(array &$doc): array
    {
        if ($doc['status'] !== 'running' || !$doc['rounds']) {
            throw new Problem('Das Spiel läuft gerade nicht.');
        }
        return $doc['rounds'][count($doc['rounds']) - 1];
    }

    private static function log(array &$doc, string $type, string $text, ?string $team = null, ?int $at = null): void
    {
        $doc['log'][] = ['at' => $at ?? now(), 'type' => $type, 'text' => $text, 'team' => $team];
    }

    // ---------------------------------------------------------------- Zeit

    public static function pauses(array $doc, int $now): array
    {
        $own = array_map(fn($p) => [$p['from'], $p['to']], $doc['pauses']);
        $start = $doc['rounds'][0]['hidingStart'] ?? null;
        return $start ? array_merge($own, Clock::rests($doc['settings']['rest'], $doc['settings']['tz'], $start, $now)) : $own;
    }

    private static function paused(array $doc, int $now): bool
    {
        foreach (self::pauses($doc, $now) as [$a, $b]) {
            if ($a <= $now && ($b === null || $b > $now)) {
                return true;
            }
        }
        return false;
    }

    public static function hidingEnd(array $doc, array $round, int $now): ?int
    {
        return $round['hidingStart'] ? Clock::after($round['hidingStart'], $doc['settings']['hiding'] * 60000, self::pauses($doc, $now)) : null;
    }

    /** Wann das Bewegen endet, das zuletzt begonnen wurde */
    private static function movingUntil(array $doc, array $round, int $now): ?int
    {
        $m = $round['moves'] ? $round['moves'][count($round['moves']) - 1] : null;
        return $m ? Clock::after($m['from'], $m['min'] * 60000, self::pauses($doc, $now)) ?? PHP_INT_MAX : null;
    }

    private static function limit(array $doc, array $q): int
    {
        return ($q['cat'] === 'photo' ? $doc['settings']['photo'] : 5) * 60000;
    }

    /** Zeiträume, in denen die Versteckuhr steht: Pausen, Bewegen und verspätete Antworten */
    public static function stops(array $doc, int $n, int $now): array
    {
        $pauses = self::pauses($doc, $now);
        $out = $pauses;
        foreach ($doc['rounds'][$n]['moves'] as $m) {
            $out[] = [$m['from'], Clock::after($m['from'], $m['min'] * 60000, $pauses)];
        }
        foreach ($doc['questions'] as $q) {
            if ($q['round'] !== $n || !$q['readyAt']) {
                continue;
            }
            $deadline = Clock::after($q['readyAt'], self::limit($doc, $q), $pauses);
            if ($deadline !== null && $deadline < ($q['answeredAt'] ?? $now)) {
                $out[] = [$deadline, $q['answeredAt']];
            }
        }
        return $out;
    }

    /** Reine Versteckzeit einer Runde in Millisekunden, ohne Gutschriften */
    public static function hidden(array $doc, int $n, int $now): int
    {
        $r = $doc['rounds'][$n];
        $from = self::hidingEnd($doc, $r, $now);
        return $from === null ? 0 : Clock::active($from, $r['foundAt'] ?? $now, self::stops($doc, $n, $now));
    }

    public static function total(array $doc, int $n, int $now): int
    {
        $r = $doc['rounds'][$n];
        $hidden = self::hidden($doc, $n, $now);
        $extra = array_sum(array_column($r['credits'], 'minutes')) + $r['bonus']['minutes'];
        return max(0, (int) round($hidden + $extra * 60000 + $hidden * $r['bonus']['percent'] / 100));
    }

    /** Holt nach, was seit dem letzten Aufruf von selbst passiert wäre. */
    public static function tick(array &$doc, int $now): bool
    {
        if ($doc['status'] !== 'running') {
            return false;
        }
        $changed = false;
        $n = count($doc['rounds']) - 1;
        $end = $doc['settings']['endAt'];
        if ($doc['rounds'][$n]['hidingStart'] === null) {
            $at = Clock::after($doc['rounds'][$n]['planFrom'], self::PLAN_MS, self::pauses($doc, $now));
            if ($at !== null && $at <= $now && (!$end || $at < $end)) {
                self::go($doc, $at);
                $changed = true;
            }
        }
        if ($end && $now >= $end) {
            self::finish($doc, $end, 'Die Spielzeit ist abgelaufen.');
            $changed = true;
        }
        return $changed;
    }

    // ---------------------------------------------------------------- Lobby

    public static function join(array &$doc, mixed $name, ?string $teamId, mixed $teamName, mixed $pin): array
    {
        if (count($doc['members']) >= 60) {
            throw new Problem('Der Raum ist voll.');
        }
        $name = self::text($name, 30, 'Dein Name');
        if ($teamId) {
            $team = self::team($doc, $teamId);
            if ($doc['status'] !== 'lobby' && !hash_equals($team['pin'], is_string($pin) ? trim($pin) : '')) {
                throw new Problem('Das Spiel läuft schon. Frag dein Team nach der Team-PIN, sie steht unter „Infos“.', 403);
            }
        } else {
            $team = self::addTeam($doc, $teamName);
        }
        $token = bin2hex(random_bytes(20));
        $member = ['id' => self::id('m'), 'name' => $name, 'team' => $team['id'], 'token' => hash('sha256', $token)];
        $doc['members'][] = $member;
        if ($doc['host'] === '') {
            $doc['host'] = $member['id'];
        }
        return [$token, $member];
    }

    private static function addTeam(array &$doc, mixed $name): array
    {
        if ($doc['status'] !== 'lobby') {
            throw new Problem('Nach dem Start können keine Teams mehr dazukommen.', 403);
        }
        if (count($doc['teams']) >= 8) {
            throw new Problem('Mehr als acht Teams gehen nicht.');
        }
        $name = self::text($name, 30, 'Der Teamname');
        foreach ($doc['teams'] as $t) {
            if (mb_strtolower($t['name']) === mb_strtolower($name)) {
                throw new Problem('So heißt schon ein Team. Tritt ihm bei oder nimm einen anderen Namen.');
            }
        }
        $free = array_values(array_diff(self::COLOURS, array_column($doc['teams'], 'colour')));
        $team = [
            'id' => self::id('t'), 'name' => $name, 'colour' => $free[0], 'pin' => (string) random_int(1000, 9999),
            'private' => ['stops' => [], 'pois' => [], 'marks' => []],
        ];
        return $doc['teams'][] = $team;
    }

    public static function settings(array &$doc, array $in): void
    {
        self::needLobby($doc);
        $s = &$doc['settings'];
        // Welche Daten geladen werden, hängt von Spielart und Größe ab.
        if ((isset($in['mode']) && $in['mode'] !== $s['mode']) || (isset($in['size']) && $in['size'] !== $s['size'])) {
            $doc['dataV'] = 0;
        }
        $sizes = self::catalog()['sizes'];
        $int = function (string $key, int $min, int $max) use (&$s, $in) {
            if (array_key_exists($key, $in)) {
                if (!is_numeric($in[$key]) || $in[$key] < $min || $in[$key] > $max) {
                    throw new Problem("Der Wert muss zwischen $min und $max liegen.");
                }
                $s[$key] = (int) round((float) $in[$key]);
            }
        };
        if (isset($in['size'])) {
            if (!isset($sizes[$in['size']])) {
                throw new Problem('Unbekannte Spielgröße.');
            }
            // Eine neue Größe setzt die Werte aus dem Regelwerk. Danach darf alles überschrieben werden.
            $s['size'] = $in['size'];
            foreach (['hiding', 'zone', 'photo', 'move'] as $k) {
                $s[$k] = $sizes[$in['size']][$k];
            }
        }
        if (isset($in['mode']) && in_array($in['mode'], ['base', 'expert'], true)) {
            $s['mode'] = $in['mode'];
        }
        foreach (['expansion', 'autoSize'] as $k) {
            if (isset($in[$k])) {
                $s[$k] = (bool) $in[$k];
            }
        }
        if (isset($in['title'])) {
            $doc['title'] = self::text($in['title'], 60, 'Der Name des Spiels');
        }
        if (isset($in['modes']) && is_array($in['modes'])) {
            $known = ['fernverkehr', 'regional', 'nahverkehr', 'tram', 'metro', 'bus', 'fernbus', 'faehre'];
            $modes = array_values(array_intersect($known, $in['modes']));
            // Ohne ein bisheriges Verkehrsmittel hält am Startpunkt vielleicht nichts mehr.
            if (array_diff($s['modes'], $modes)) {
                $s['start'] = null;
            }
            $s['modes'] = $modes;
            $doc['dataV'] = 0;
        }
        if (isset($in['levels']) && is_array($in['levels']) && count($in['levels']) === 4) {
            $s['levels'] = array_map(fn($v) => max(0, min(11, (int) $v)), array_values($in['levels']));
            $doc['dataV'] = 0;
        }
        if (isset($in['plan'])) {
            $s['plan'] = (bool) $in['plan'];
            if (!$s['plan']) {
                $s['startAt'] = $s['endAt'] = $s['rest'] = null;
                $s['rounds'] = 1;
            }
        }
        $int('zone', 50, 10000);
        $int('hiding', 1, 1440);
        $int('photo', 1, 120);
        $int('move', 1, 1440);
        $int('rounds', 1, 10);
        foreach (['startAt', 'endAt'] as $k) {
            if (array_key_exists($k, $in)) {
                $s[$k] = is_numeric($in[$k]) ? (int) $in[$k] : null;
            }
        }
        if (array_key_exists('start', $in)) {
            $p = $in['start'];
            $s['start'] = is_array($p) ? ['id' => self::text($p['id'] ?? '', 40, 'Die Haltestelle'), 'n' => self::text($p['n'] ?? '', 120, 'Die Haltestelle'), ...self::at($p)] : null;
        }
        if (array_key_exists('rest', $in)) {
            $r = $in['rest'];
            $ok = fn($t) => is_string($t) && preg_match('/^([01]\d|2[0-3]):[0-5]\d$/', $t);
            $s['rest'] = is_array($r) && $ok($r['from'] ?? null) && $ok($r['to'] ?? null) ? ['from' => $r['from'], 'to' => $r['to']] : null;
        }
        $s['plan'] = self::planned($s);
    }

    /** Räume von früher haben die Angabe noch nicht. */
    private static function planned(array $s): bool
    {
        return ($s['plan'] ?? false) || $s['startAt'] || $s['endAt'] || $s['rest'] || $s['rounds'] > 1;
    }

    private static function needLobby(array $doc): void
    {
        if ($doc['status'] !== 'lobby') {
            throw new Problem('Das Spiel hat schon begonnen.');
        }
    }

    public static function areaChanged(array &$doc, string $name, float $km2): void
    {
        self::needLobby($doc);
        $doc['settings']['areaName'] = $name;
        $doc['settings']['start'] = null;
        $doc['settings']['km2'] = round($km2, 3);
        // Die Nummer darf sich nie wiederholen, denn Browser merken sich das Gebiet unter ihr.
        $doc['areaN'] = ($doc['areaN'] ?? $doc['areaV']) + 1;
        $doc['areaV'] = $doc['areaN'];
        $doc['dataV'] = 0;
    }

    public static function removeArea(array &$doc): void
    {
        self::needLobby($doc);
        $doc['areaN'] = $doc['areaN'] ?? $doc['areaV'];
        $doc['areaV'] = $doc['dataV'] = 0;
        $doc['settings']['areaName'] = '';
        $doc['settings']['start'] = null;
        $doc['settings']['km2'] = 0;
        unset($doc['box']);
    }

    public static function removeMember(array &$doc, array $me, string $id): void
    {
        $who = null;
        foreach ($doc['members'] as $m) {
            $who = $m['id'] === $id ? $m : $who;
        }
        if (!$who || ($id !== $me['id'] && $me['id'] !== $doc['host'])) {
            throw new Problem('Das darf nur, wer den Raum erstellt hat.', 403);
        }
        if ($id === $doc['host']) {
            $others = array_values(array_filter($doc['members'], fn($m) => $m['id'] !== $id));
            if (!$others) {
                throw new Problem('Du bist allein im Raum. Er wird nach einiger Zeit von selbst gelöscht.');
            }
            $doc['host'] = $others[0]['id'];
        }
        $doc['members'] = array_values(array_filter($doc['members'], fn($m) => $m['id'] !== $id));
        if ($doc['status'] === 'lobby') {
            $used = array_column($doc['members'], 'team');
            $doc['teams'] = array_values(array_filter($doc['teams'], fn($t) => in_array($t['id'], $used, true)));
        }
    }

    // ---------------------------------------------------------------- Ablauf

    public static function start(array &$doc): void
    {
        self::needLobby($doc);
        if (count($doc['teams']) < 2) {
            throw new Problem('Es braucht mindestens zwei Teams: eins versteckt sich, eins sucht.');
        }
        if (!$doc['settings']['modes']) {
            throw new Problem('Wähle mindestens ein Verkehrsmittel.');
        }
        if (!$doc['areaV'] || !$doc['dataV']) {
            throw new Problem('Es fehlen noch Spielgebiet oder Kartendaten.');
        }
        $order = array_column($doc['teams'], 'id');
        for ($i = count($order) - 1; $i > 0; $i--) {
            $j = random_int(0, $i);
            [$order[$i], $order[$j]] = [$order[$j], $order[$i]];
        }
        $now = now();
        $at = max($now, $doc['settings']['startAt'] ?? 0);
        if ($doc['settings']['endAt'] && $doc['settings']['endAt'] <= $at) {
            throw new Problem('Das Spielende liegt vor dem Start.');
        }
        $doc['order'] = $order;
        $doc['status'] = 'running';
        self::log($doc, 'draw', 'Ausgelost: ' . implode(', dann ', array_map(fn($t) => self::teamName($doc, $t), $order)));
        self::addRound($doc, $now);
        self::go($doc, $at);
    }

    private static function addRound(array &$doc, int $now): void
    {
        $n = count($doc['rounds']);
        $doc['rounds'][] = [
            'n' => $n, 'team' => $doc['order'][$n % count($doc['order'])], 'planFrom' => $now, 'hidingStart' => null, 'foundAt' => null, 'ended' => null,
            'station' => null, 'pin' => null, 'epoch' => 0, 'moves' => [], 'traps' => [], 'credits' => [], 'bonus' => ['minutes' => 0, 'percent' => 0, 'set' => false],
        ];
    }

    private static function go(array &$doc, int $at): void
    {
        $r = &self::round($doc);
        $r['hidingStart'] = $at;
        self::log($doc, 'hide', 'Runde ' . ($r['n'] + 1) . ' beginnt. Gesucht: ' . self::teamName($doc, $r['team']), $r['team'], $at);
    }

    /** Hält ein laufendes Spiel an, bevor es gesichert wird. So zählt die Zeit bis zum Fortsetzen nirgends mit. */
    public static function hold(array &$doc, array $me): void
    {
        if ($doc['status'] !== 'running') {
            return;
        }
        $n = count($doc['pauses']) - 1;
        if ($n < 0 || $doc['pauses'][$n]['to'] !== null) {
            self::act($doc, $me, 'pause', ['reason' => 'Spielstand gesichert']);
        }
        if ($doc['settings']['endAt']) {
            $doc['held'] = ['at' => now(), 'endAt' => $doc['settings']['endAt']];
            $doc['settings']['endAt'] = null;
        }
    }

    /** Ersetzt einen Raum durch einen gesicherten Stand. Wer jetzt im Raum ist, bleibt darin. */
    public static function restore(array $now, array $saved): array
    {
        $teams = array_column($saved['teams'], 'id');
        $stay = array_values(array_filter($now['members'], fn($m) => in_array($m['team'], $teams, true)));
        if (!in_array($now['host'], array_column($stay, 'id'), true)) {
            throw new Problem('Dein Team gab es in diesem Spielstand noch nicht.');
        }
        $saved['members'] = $stay;
        $saved['host'] = $now['host'];
        $saved['areaN'] = max($now['areaN'] ?? $now['areaV'], $saved['areaN'] ?? $saved['areaV']);
        return self::loaded($saved);
    }

    public static function loaded(array $doc): array
    {
        if ($doc['status'] !== 'lobby') {
            self::log($doc, 'load', 'Gesicherter Spielstand geladen.');
        }
        return $doc;
    }

    /** Eine Pause vor dem vereinbarten Beginn verschiebt ihn um ihre Dauer. */
    private static function delayStart(array &$doc, array &$round, int $from, int $to): void
    {
        $old = $round['hidingStart'];
        if ($old === null || $old <= $from) {
            return;
        }
        $round['hidingStart'] = $old + $to - $from;
        foreach ($doc['log'] as &$l) {
            if ($l['type'] === 'hide' && $l['at'] === $old) {
                $l['at'] = $round['hidingStart'];
            }
        }
    }

    private static function finish(array &$doc, int $at, string $why): void
    {
        $n = count($doc['rounds']) - 1;
        $r = &$doc['rounds'][$n];
        if ($r['hidingStart'] === null || $r['hidingStart'] >= $at) {
            array_pop($doc['rounds']);
        } elseif ($r['foundAt'] === null) {
            $r['foundAt'] = $at;
            $r['ended'] = 'time';
            self::closeQuestion($doc, $at);
        }
        foreach ($doc['pauses'] as &$p) {
            $p['to'] ??= $at;
        }
        $doc['status'] = 'finished';
        self::log($doc, 'end', $why, null, $at);
    }

    private static function closeQuestion(array &$doc, int $at): void
    {
        $i = self::openIndex($doc);
        if ($i !== null) {
            $doc['questions'][$i]['state'] = 'dropped';
            $doc['questions'][$i]['answeredAt'] = $at;
        }
    }

    private static function openIndex(array $doc): ?int
    {
        $i = count($doc['questions']) - 1;
        return $i >= 0 && in_array($doc['questions'][$i]['state'], ['thermo', 'open', 'detail'], true) ? $i : null;
    }

    public static function act(array &$doc, array $me, string $what, array $in): mixed
    {
        $now = now();
        $host = $me['id'] === $doc['host'];
        if ($what === 'bonus') {
            return self::bonus($doc, $me, $host, $in);
        }
        if ($what === 'private') {
            return self::privateData($doc, $me, $in);
        }
        if ($what === 'renameTeam') {
            self::team($doc, $me['team'])['name'] = self::text($in['name'] ?? '', 30, 'Der Teamname');
            return true;
        }
        if ($what === 'unfound' && $doc['status'] === 'finished') {
            $n = count($doc['rounds']) - 1;
            if ($n < 0 || $doc['rounds'][$n]['ended'] !== 'found') {
                throw new Problem('Das lässt sich nicht zurücknehmen.');
            }
            $doc['status'] = 'running';
            return self::reopen($doc, $n);
        }
        $r = &self::round($doc);
        $hider = $me['team'] === $r['team'];
        $hidingEnd = self::hidingEnd($doc, $r, $now);
        $seeking = $hidingEnd !== null && $hidingEnd <= $now && $r['foundAt'] === null;
        $needHider = fn() => $hider ?: throw new Problem('Das kann nur das Versteck-Team.', 403);
        $needSeeker = fn() => $hider ? throw new Problem('Das können nur die Suchenden.', 403) : true;
        $needSeeking = fn() => $seeking ?: throw new Problem('Das geht erst, wenn die Versteckphase vorbei ist.');

        switch ($what) {
            case 'pause':
                if ($doc['pauses'] && $doc['pauses'][count($doc['pauses']) - 1]['to'] === null) {
                    throw new Problem('Das Spiel ist schon pausiert.');
                }
                $why = self::text($in['reason'] ?? '', 200, 'Die Begründung');
                $doc['pauses'][] = ['from' => $now, 'to' => null, 'reason' => $why, 'team' => $me['team'], 'by' => $me['name']];
                self::log($doc, 'pause', "Pause: $why", $me['team']);
                return true;
            case 'resume':
                $n = count($doc['pauses']) - 1;
                if ($n < 0 || $doc['pauses'][$n]['to'] !== null) {
                    throw new Problem('Das Spiel ist gerade nicht pausiert.');
                }
                $doc['pauses'][$n]['to'] = $now;
                self::delayStart($doc, $r, $doc['pauses'][$n]['from'], $now);
                // Beim Sichern wurde das Spielende aufgehoben. Jetzt gilt es wieder, um die Zwischenzeit verschoben.
                if (isset($doc['held'])) {
                    $doc['settings']['endAt'] = $doc['held']['endAt'] + $now - $doc['held']['at'];
                    unset($doc['held']);
                }
                self::log($doc, 'resume', 'Weiter geht’s.', $me['team']);
                return true;
            case 'go':
                $needHider();
                if ($r['hidingStart'] !== null) {
                    throw new Problem('Die Versteckphase läuft schon.');
                }
                if (self::paused($doc, $now)) {
                    throw new Problem('Das Spiel ist pausiert.');
                }
                self::go($doc, $now);
                return true;
            case 'finish':
                $host ?: throw new Problem('Das darf nur, wer den Raum erstellt hat.', 403);
                self::finish($doc, $now, 'Das Spiel wurde beendet.');
                return true;
            case 'station':
                $needHider();
                if ($r['hidingStart'] === null || $r['foundAt'] !== null) {
                    throw new Problem('Deine Versteckphase läuft noch nicht.');
                }
                $s = $in['station'] ?? null;
                $r['station'] = $s === null ? null : ['id' => self::text($s['id'] ?? '', 40, 'Die Haltestelle'), 'n' => self::text($s['n'] ?? '', 120, 'Name', true), ...self::at($s)];
                return true;
            case 'pin':
                $needHider();
                $r['pin'] = isset($in['at']) ? self::at($in['at']) : null;
                return true;
            case 'move':
                $needHider();
                $needSeeking();
                if (self::openIndex($doc) !== null) {
                    throw new Problem('Beantworte zuerst die offene Frage.');
                }
                if ((self::movingUntil($doc, $r, $now) ?? 0) > $now) {
                    throw new Problem('Ihr bewegt euch schon.');
                }
                $old = $r['station'] ?? throw new Problem('Lege zuerst deine bisherige Haltestelle fest. Die Suchenden erfahren sie durch Move.');
                $r['moves'][] = ['from' => $now, 'min' => $doc['settings']['move'], 'station' => $old];
                $r['station'] = $r['pin'] = null;
                $r['epoch']++;
                self::log($doc, 'move', "Move gespielt. Die bisherige Haltestelle war {$old['n']}. Die Suchenden bleiben stehen, bis die Zeit um ist.", $me['team']);
                return true;
            case 'trap':
                $needHider();
                if ($r['hidingStart'] === null || $r['foundAt'] !== null) {
                    throw new Problem('Deine Runde läuft noch nicht.');
                }
                if (isset($in['hit'])) {
                    foreach ($r['traps'] as &$t) {
                        if ($t['id'] === $in['hit'] && !$t['hit']) {
                            $t['hit'] = $now;
                            $r['credits'][] = ['id' => self::id('c'), 'at' => $now, 'minutes' => $t['minutes'], 'reason' => "Time Trap {$t['n']}", 'team' => $me['team']];
                            self::log($doc, 'credit', "Time Trap an {$t['n']} ausgelöst: {$t['minutes']} Minuten mehr Versteckzeit.", $me['team']);
                            return true;
                        }
                    }
                    throw new Problem('Dieser Time Trap ist schon ausgelöst.');
                }
                $r['traps'][] = [
                    'id' => self::id('z'), 'n' => self::text($in['n'] ?? '', 120, 'Die Haltestelle'), ...self::at($in),
                    'minutes' => self::number($in['minutes'] ?? 0, 1, 600), 'open' => (bool) ($in['open'] ?? false), 'hit' => null,
                ];
                return true;
            case 'credit':
                $r['hidingStart'] !== null ?: throw new Problem('Die Runde läuft noch nicht.');
                $minutes = self::number($in['minutes'] ?? 0, -600, 600);
                $reason = self::text($in['reason'] ?? '', 120, 'Der Grund');
                if (!$minutes) {
                    throw new Problem('Gib die Minuten an.');
                }
                $r['credits'][] = ['id' => self::id('c'), 'at' => $now, 'minutes' => $minutes, 'reason' => $reason, 'team' => $me['team']];
                self::log($doc, 'credit', ($minutes > 0 ? "$minutes Minuten mehr" : abs($minutes) . ' Minuten weniger') . " Versteckzeit: $reason", $me['team']);
                return true;
            case 'found':
                $needSeeking();
                if (self::paused($doc, $now)) {
                    throw new Problem('Das Spiel ist pausiert.');
                }
                $r['foundAt'] = $now;
                $r['ended'] = 'found';
                self::closeQuestion($doc, $now);
                self::log($doc, 'found', 'Gefunden: ' . self::teamName($doc, $r['team']), $me['team']);
                if (count($doc['rounds']) >= count($doc['order']) * $doc['settings']['rounds']) {
                    self::finish($doc, $now, 'Alle Runden sind gespielt.');
                } else {
                    self::addRound($doc, $now);
                }
                return true;
            case 'unfound':
                $n = count($doc['rounds']) - 1;
                if ($n < 1 || $r['hidingStart'] !== null) {
                    throw new Problem('Die nächste Runde läuft schon.');
                }
                array_pop($doc['rounds']);
                return self::reopen($doc, $n - 1);
        }

        // Ab hier geht es um Fragen.
        $open = self::openIndex($doc);
        if (in_array($what, ['ask', 'detail', 'thermoEnd', 'thermoStop'], true)) {
            $needSeeker();
            $needSeeking();
            if (self::paused($doc, $now)) {
                throw new Problem('Das Spiel ist pausiert.');
            }
        }
        if ($what === 'ask') {
            if ($open !== null) {
                throw new Problem('Es ist noch eine Frage offen.');
            }
            if ((self::movingUntil($doc, $r, $now) ?? 0) > $now) {
                throw new Problem('Das Versteck-Team bewegt sich gerade. Bis dahin sind keine Fragen erlaubt.');
            }
            $q = self::newQuestion($doc, $me, (string) ($in['q'] ?? ''), $now);
            $q = self::fill($q, $in['params'] ?? [], $now);
            $doc['questions'][] = $q;
            return ['weather' => $q['cat'] === 'weather', 'id' => $q['id']];
        }
        if ($open === null || ($in['id'] ?? null) !== $doc['questions'][$open]['id']) {
            throw new Problem('Diese Frage ist nicht mehr offen.');
        }
        $q = &$doc['questions'][$open];
        switch ($what) {
            case 'detail':
                $q['state'] === 'detail' ?: throw new Problem('Diese Frage braucht keine Angaben mehr.');
                $q = self::fill($q, $in['params'] ?? [], $now);
                return ['weather' => $q['cat'] === 'weather', 'id' => $q['id']];
            case 'thermoEnd':
                $q['state'] === 'thermo' ?: throw new Problem('Es läuft kein Thermometer.');
                $to = self::at($in['at'] ?? null);
                $gone = self::metres($q['params']['from'], $to);
                if ($gone < $q['tool']['m'] - 20) {
                    throw new Problem('Noch nicht weit genug: ' . self::far($gone) . ' von ' . self::far($q['tool']['m']) . ' Luftlinie.');
                }
                $q['params']['at'] = $to;
                $q['state'] = 'open';
                $q['readyAt'] = $now;
                return true;
            case 'thermoStop':
                $q['state'] === 'thermo' ?: throw new Problem('Es läuft kein Thermometer.');
                $q['state'] = 'cancelled';
                $q['answeredAt'] = $now;
                $q['reward'] = self::reward($doc, $q, 'null');
                return true;
        }
        $needHider();
        switch ($what) {
            case 'answer':
                $q['state'] === 'open' ?: throw new Problem('Diese Frage lässt sich noch nicht beantworten.');
                $value = $in['value'] ?? '';
                if (!in_array($value, $q['cat'] === 'tentacle' ? ['target', 'no', 'null'] : ['yes', 'no', 'null'], true)) {
                    throw new Problem('Diese Antwort gibt es hier nicht.');
                }
                $q['answer'] = ['value' => $value, 'note' => self::text($in['note'] ?? '', 300, 'Notiz', true)];
                if ($value === 'target') {
                    $q['answer'] += ['target' => self::text($in['target'] ?? '', 200, 'Der Ort'), 'name' => self::text($in['name'] ?? '', 120, 'Der Ort')];
                }
                $deadline = Clock::after($q['readyAt'], self::limit($doc, $q), self::pauses($doc, $now));
                $q['late'] = $deadline !== null && $deadline < $now;
                $q['reward'] = $q['late'] ? null : self::reward($doc, $q, $value);
                $q['answeredAt'] = $now;
                $q['state'] = 'answered';
                return true;
            case 'veto':
                $q['state'] = 'veto';
                $q['answeredAt'] = $now;
                return true;
            case 'random':
                if ($q['swapped']) {
                    throw new Problem('Diese Frage kam schon durch Randomize.');
                }
                $pool = array_values(array_filter(self::askable($doc, $q['cat']), fn($id) => $id !== $q['q'] && $id !== 'radar-frei'));
                if (!$pool) {
                    throw new Problem('In dieser Kategorie ist keine andere Frage mehr übrig.');
                }
                $new = $pool[random_int(0, count($pool) - 1)];
                $c = self::catalog()['questions'][$new];
                $from = $q['params']['from'] ?? null;
                $q = ['q' => $new, 'tool' => $c['tool'], 'times' => self::times($doc, $new) + 1, 'swapped' => $q['q'], 'readyAt' => null, 'state' => 'detail', 'params' => []] + $q;
                if ($q['cat'] === 'photo') {
                    $q = self::fill($q, [], $now);
                } elseif ($q['cat'] === 'thermometer') {
                    $q['params'] = ['from' => $from];
                    $q['state'] = 'thermo';
                }
                return true;
        }
        throw new Problem('Unbekannte Aktion.', 404);
    }

    private static function reopen(array &$doc, int $n): bool
    {
        $doc['rounds'][$n]['foundAt'] = null;
        $doc['rounds'][$n]['ended'] = null;
        self::log($doc, 'found', 'Doch nicht gefunden, die Runde läuft weiter.');
        return true;
    }

    // ---------------------------------------------------------------- Fragen

    private static function times(array $doc, string $id): int
    {
        $n = count($doc['rounds']) - 1;
        return count(array_filter($doc['questions'], fn($q) => $q['round'] === $n && $q['q'] === $id && $q['state'] !== 'dropped'));
    }

    /** Noch nicht gestellte Fragen einer Kategorie. */
    private static function askable(array $doc, string $cat): array
    {
        $s = $doc['settings'];
        $fits = fn($q) => $q['cat'] === $cat && str_contains($q[$s['mode']], $s['size']);
        return array_values(array_filter(array_keys(array_filter(self::catalog()['questions'], $fits)), fn($id) => self::times($doc, $id) === 0));
    }

    private static function newQuestion(array $doc, array $me, string $id, int $now): array
    {
        $s = $doc['settings'];
        $c = self::catalog()['questions'][$id] ?? null;
        if (!$c || !str_contains($c[$s['mode']], $s['size'])) {
            throw new Problem('Diese Frage gibt es in eurem Spiel nicht.');
        }
        $times = self::times($doc, $id);
        if ($times && $s['mode'] === 'expert') {
            // Laut Regeln beginnt das Buch von vorn, sobald jede Frage weg ist.
            foreach (array_unique(array_column(self::catalog()['questions'], 'cat')) as $cat) {
                if (self::askable($doc, $cat)) {
                    throw new Problem('Im Expert Mode darf jede Frage nur einmal gestellt werden.');
                }
            }
        }
        $n = count($doc['rounds']) - 1;
        return [
            'id' => self::id('q'), 'round' => $n, 'epoch' => $doc['rounds'][$n]['epoch'], 'q' => $id, 'cat' => $c['cat'], 'tool' => $c['tool'],
            'team' => $me['team'], 'by' => $me['name'], 'askedAt' => $now, 'readyAt' => null, 'answeredAt' => null, 'state' => 'open',
            'params' => [], 'answer' => null, 'reward' => null, 'late' => false, 'times' => $times + 1, 'swapped' => null,
        ];
    }

    /** Übernimmt die Angaben der Suchenden und macht die Frage bereit. */
    private static function fill(array $q, mixed $in, int $now): array
    {
        if (!is_array($in) || strlen(json_encode($in)) > self::MAX_PARAMS) {
            throw new Problem('Die Angaben zur Frage sind zu groß.');
        }
        $tool = $q['tool']['t'];
        if ($tool !== 'photo') {
            $in = ['at' => self::at($in['at'] ?? null)] + self::details($in);
        } else {
            $in = [];
            if ($q['q'] === 'photo-zufall') {
                $in['dice'] = ['dir' => random_int(1, 8), 'look' => random_int(1, 8), 'part' => random_int(0, 1000000) / 1000000];
            }
        }
        if ($tool === 'radar') {
            $in['m'] = $q['tool']['m'] ?? self::number($in['m'] ?? 0, 10, 2000000);
        }
        if ($tool === 'thermometer') {
            $in = ['from' => $in['at']];
            $q['state'] = 'thermo';
        } else {
            $q['state'] = 'open';
            $q['readyAt'] = $now;
        }
        $q['params'] = $in;
        return $q;
    }

    /** Lässt nur durch, was die Geräte der anderen Teams auch lesen können. */
    private static function details(array $in): array
    {
        $out = [];
        foreach (['m', 'length', 'value'] as $k) {
            if (isset($in[$k])) {
                $out[$k] = is_int($in[$k]) || is_float($in[$k]) ? $in[$k] : throw new Problem('Die Angaben zur Frage sind unlesbar.');
            }
        }
        foreach (['without', 'stops'] as $k) {
            if (isset($in[$k])) {
                $out[$k] = is_array($in[$k]) ? array_values(array_filter($in[$k], 'is_string')) : throw new Problem('Die Angaben zur Frage sind unlesbar.');
            }
        }
        if (isset($in['line'])) {
            $out['line'] = self::text($in['line'], 200, 'Die Linie');
        }
        if (isset($in['area'])) {
            $g = $in['area']['geometry'] ?? null;
            $depth = ['Polygon' => 2, 'MultiPolygon' => 3][is_string($g['type'] ?? null) ? $g['type'] : ''] ?? null;
            if ($depth === null || !self::nested($g['coordinates'] ?? null, $depth)) {
                throw new Problem('Die Angaben zur Frage sind unlesbar.');
            }
            $out['area'] = ['name' => self::text($in['area']['name'] ?? '', 120, 'Der Name des Gebiets'), 'geometry' => ['type' => $g['type'], 'coordinates' => $g['coordinates']]];
        }
        return $out;
    }

    /** Listen in der erwarteten Tiefe, innen Punkte aus zwei Zahlen */
    private static function nested(mixed $v, int $depth): bool
    {
        if (!is_array($v) || !array_is_list($v)) {
            return false;
        }
        if ($depth === 0) {
            return count($v) >= 2 && (is_int($v[0]) || is_float($v[0])) && (is_int($v[1]) || is_float($v[1]));
        }
        foreach ($v as $x) {
            if (!self::nested($x, $depth - 1)) {
                return false;
            }
        }
        return true;
    }

    /** Wie viele Karten das Versteck-Team zieht und behält */
    public static function reward(array $doc, array $q, string $value): array
    {
        $expert = $doc['settings']['mode'] === 'expert';
        [$draw, $keep] = match ($q['cat']) {
            'photo' => [1, 1],
            'tentacle' => [4, 2],
            'measuring' => [3, 1],
            'matching' => $expert ? ($value === 'no' ? [4, 2] : [2, 1]) : [3, 1],
            'radar', 'thermometer' => $expert && $value === 'no' ? [4, 2] : [2, 1],
            'weather' => [2, 1],
        };
        return ['draw' => $draw, 'keep' => $keep, 'times' => $expert ? 1 : $q['times']];
    }

    private static function at(mixed $p): array
    {
        $lat = $p['lat'] ?? null;
        $lon = $p['lon'] ?? null;
        if (!is_numeric($lat) || !is_numeric($lon) || abs($lat) > 90 || abs($lon) > 180) {
            throw new Problem('Der Standort fehlt.');
        }
        return ['lat' => round((float) $lat, 6), 'lon' => round((float) $lon, 6)];
    }

    private static function number(mixed $v, float $min, float $max): float
    {
        if (!is_numeric($v) || $v < $min || $v > $max) {
            throw new Problem("Die Zahl muss zwischen $min und $max liegen.");
        }
        return (float) $v;
    }

    public static function metres(array $a, array $b): float
    {
        $f = fn($v) => deg2rad($v);
        $s = sin($f($b['lat'] - $a['lat']) / 2) ** 2 + cos($f($a['lat'])) * cos($f($b['lat'])) * sin($f($b['lon'] - $a['lon']) / 2) ** 2;
        return 2 * 6371008.8 * asin(sqrt($s));
    }

    private static function far(float $m): string
    {
        return $m < 1000 ? round($m) . ' m' : number_format($m / 1000, 1, ',', '.') . ' km';
    }

    // ---------------------------------------------------------------- Eigenes je Team

    private static function bonus(array &$doc, array $me, bool $host, array $in): bool
    {
        $n = $in['round'] ?? -1;
        if (!is_int($n) || !isset($doc['rounds'][$n]) || $doc['rounds'][$n]['foundAt'] === null) {
            throw new Problem('Time Bonus zählt erst, wenn die Runde vorbei ist.');
        }
        $r = &$doc['rounds'][$n];
        if ($r['team'] !== $me['team'] && !$host) {
            throw new Problem('Das kann nur das Team, das sich versteckt hat.', 403);
        }
        $r['bonus'] = ['minutes' => self::number($in['minutes'] ?? 0, 0, 3000), 'percent' => self::number($in['percent'] ?? 0, 0, 500), 'set' => true];
        $parts = array_filter([$r['bonus']['minutes'] ? "{$r['bonus']['minutes']} Minuten" : '', $r['bonus']['percent'] ? "{$r['bonus']['percent']} %" : '']);
        self::log($doc, 'credit', 'Time Bonus in Runde ' . ($n + 1) . ': ' . ($parts ? implode(' und ', $parts) : 'keine'), $r['team']);
        return true;
    }

    private static function privateData(array &$doc, array $me, array $in): bool
    {
        $p = &self::team($doc, $me['team'])['private'];
        foreach (['stops', 'pois'] as $k) {
            if (isset($in[$k]) && is_array($in[$k])) {
                $p[$k] = array_slice(array_values(array_unique(array_filter($in[$k], fn($v) => is_string($v) && strlen($v) <= 40))), 0, 5000);
            }
        }
        if (isset($in['marks']) && is_array($in['marks'])) {
            if (count($in['marks']) > 100 || strlen(json_encode($in['marks'])) > self::MAX_PARAMS) {
                throw new Problem('Das sind zu viele eigene Flächen.');
            }
            $p['marks'] = array_values($in['marks']);
        }
        return true;
    }

    // ---------------------------------------------------------------- Sicht

    /**
     * Ob alle das Versteck einer Runde erfahren dürfen. „Gefunden“ lässt sich zurücknehmen, bis die nächste Runde läuft.
     * So lange bleibt es verdeckt, sonst würde ein Fehlgriff es verraten.
     */
    private static function revealed(array $doc, int $n): bool
    {
        return $doc['rounds'][$n]['foundAt'] !== null && ($doc['status'] === 'finished' || ($doc['rounds'][$n + 1]['hidingStart'] ?? null) !== null);
    }

    /** Der Spielstand, wie ihn ein Mitglied sehen darf. */
    public static function view(array $doc, array $me, int $now): array
    {
        $rounds = [];
        foreach ($doc['rounds'] as $i => $r) {
            if ($r['team'] !== $me['team'] && !self::revealed($doc, $i)) {
                $r['station'] = $r['pin'] = null;
                $r['traps'] = array_values(array_filter($r['traps'], fn($t) => $t['open'] || $t['hit']));
            }
            if ($r['team'] !== $me['team']) {
                $r['pin'] = null;
            }
            $r['hidingEnd'] = self::hidingEnd($doc, $r, $now);
            $r['stops'] = self::stops($doc, $i, $now);
            $rounds[] = $r;
        }
        $questions = array_map(function ($q) use ($doc, $me) {
            // Das ausgewürfelte Ziel verrät, wo das Foto entsteht. Das erfahren die Suchenden erst mit dem Foto.
            if (isset($q['params']['dice']) && $doc['rounds'][$q['round']]['team'] !== $me['team'] && !self::revealed($doc, $q['round'])) {
                $q['params'] = [];
            }
            $q['params'] = (object) $q['params'];
            return $q;
        }, $doc['questions']);
        $pub = fn($t) => ['id' => $t['id'], 'name' => $t['name'], 'colour' => $t['colour']];
        $mine = self::team($doc, $me['team']);
        return [
            'code' => $doc['code'], 'title' => $doc['title'], 'status' => $doc['status'], 'settings' => ['plan' => self::planned($doc['settings'])] + $doc['settings'],
            'areaV' => $doc['areaV'], 'dataV' => $doc['dataV'], 'host' => $doc['host'],
            'me' => ['id' => $me['id'], 'name' => $me['name'], 'team' => $me['team']],
            'teams' => array_map($pub, $doc['teams']), 'pin' => $mine['pin'], 'private' => $mine['private'],
            'members' => array_map(fn($m) => ['id' => $m['id'], 'name' => $m['name'], 'team' => $m['team']], $doc['members']),
            'order' => $doc['order'], 'rounds' => $rounds, 'questions' => $questions, 'log' => $doc['log'],
            'pauses' => $doc['pauses'], 'allPauses' => self::pauses($doc, $now),
        ];
    }

    /** Welche Standorte ein Mitglied sehen darf: das eigene Team und als Versteck-Team alle Suchenden. */
    public static function visible(array $doc, array $me, array $positions): array
    {
        $n = count($doc['rounds']) - 1;
        $hider = $doc['status'] === 'running' && $n >= 0 ? $doc['rounds'][$n]['team'] : null;
        // Bis die nächste Runde läuft, könnte die alte weitergehen. Ihr Versteck-Team bleibt deshalb verborgen.
        $before = $hider !== null && $n > 0 && $doc['rounds'][$n]['hidingStart'] === null ? $doc['rounds'][$n - 1]['team'] : null;
        $teams = array_column($doc['members'], 'team', 'id');
        $out = [];
        foreach ($positions as $p) {
            $team = $teams[$p['member']] ?? null;
            if ($team === null) {
                continue;
            }
            if ($team === $me['team'] || ($hider !== null && $team !== $hider && $team !== $before)) {
                $out[] = ['m' => $p['member'], 'team' => $team, 'lat' => (float) $p['lat'], 'lon' => (float) $p['lon'], 'acc' => (float) $p['acc'], 'seen' => (int) $p['seen']];
            }
        }
        return $out;
    }
}
