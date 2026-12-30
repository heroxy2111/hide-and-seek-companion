<?php
declare(strict_types=1);

/** Ablage: je Raum eine Zeile mit dem Spielstand als JSON, große Kartendaten als Dateien. */
final class Store
{
    private PDO $db;
    private bool $mysql;
    private string $dir;

    public function __construct(string $app, private array $config)
    {
        $this->dir = self::dataDir($app);
        $dsn = $config['dsn'] ?? '';
        $this->mysql = str_starts_with($dsn, 'mysql:');
        $this->db = new PDO($dsn ?: 'sqlite:' . $this->dir . '/spiele.sqlite', $config['user'] ?? null, $config['password'] ?? null, [
            PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
            PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
        ]);
        if (!$this->mysql) {
            $this->db->exec('PRAGMA busy_timeout = 8000');
        }
        $text = $this->mysql ? 'LONGTEXT' : 'TEXT';
        $this->db->exec("CREATE TABLE IF NOT EXISTS rooms (code VARCHAR(12) PRIMARY KEY, version INTEGER NOT NULL, updated BIGINT NOT NULL, doc $text NOT NULL)");
        $this->db->exec('CREATE TABLE IF NOT EXISTS positions (member VARCHAR(24) PRIMARY KEY, code VARCHAR(12) NOT NULL, lat DOUBLE PRECISION NOT NULL, lon DOUBLE PRECISION NOT NULL, acc DOUBLE PRECISION NOT NULL, seen BIGINT NOT NULL)');
        $this->db->exec('CREATE TABLE IF NOT EXISTS limits (k VARCHAR(80) PRIMARY KEY, n INTEGER NOT NULL, since BIGINT NOT NULL)');
    }

    /** Der zufällige Ordnername schützt die Daten auch dann, wenn app/ versehentlich im Webordner liegt. */
    private static function dataDir(string $app): string
    {
        $found = glob($app . '/data-*', GLOB_ONLYDIR);
        if ($found) {
            return $found[0];
        }
        $dir = $app . '/data-' . bin2hex(random_bytes(12));
        if (!@mkdir($dir, 0700, true)) {
            throw new Problem('Der Ordner app/ ist nicht beschreibbar.', 500);
        }
        return $dir;
    }

    public function insert(string $code, array $doc, int $version = 1): bool
    {
        try {
            $this->db->prepare('INSERT INTO rooms (code, version, updated, doc) VALUES (?, ?, ?, ?)')->execute([$code, $version, now(), self::encode($doc)]);
            return true;
        } catch (PDOException $e) {
            if (str_starts_with((string) $e->getCode(), '23')) {
                return false;
            }
            throw $e;
        }
    }

    public function read(string $code): ?array
    {
        $q = $this->db->prepare('SELECT version, doc FROM rooms WHERE code = ?');
        $q->execute([$code]);
        $row = $q->fetch();
        return $row ? [(int) $row['version'], json_decode($row['doc'], true)] : null;
    }

    /** Ändert einen Raum unter Sperre. Gibt $change false zurück, bleibt alles wie es war. */
    public function change(string $code, callable $change): array
    {
        $this->db->exec($this->mysql ? 'START TRANSACTION' : 'BEGIN IMMEDIATE');
        try {
            $q = $this->db->prepare('SELECT version, doc FROM rooms WHERE code = ?' . ($this->mysql ? ' FOR UPDATE' : ''));
            $q->execute([$code]);
            $row = $q->fetch();
            $q->closeCursor();
            if (!$row) {
                throw new Problem('Diesen Raum gibt es nicht. Prüfe den Code.', 404);
            }
            $doc = json_decode($row['doc'], true);
            $version = (int) $row['version'];
            $result = $change($doc);
            if ($result !== false) {
                $version++;
                $this->db->prepare('UPDATE rooms SET version = ?, updated = ?, doc = ? WHERE code = ?')->execute([$version, now(), self::encode($doc), $code]);
            }
            $this->db->exec('COMMIT');
            return [$version, $doc, $result];
        } catch (Throwable $e) {
            $this->db->exec('ROLLBACK');
            throw $e;
        }
    }

    private static function encode(array $doc): string
    {
        return json_encode($doc, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_THROW_ON_ERROR | JSON_PRESERVE_ZERO_FRACTION);
    }

    private const HOUR = 3600000;

    /** Zählt einen Versuch und lehnt ab, wenn es in dieser Stunde schon zu viele waren. */
    public function limit(string $key, int $max, string $why): void
    {
        $now = now();
        $this->db->exec($this->mysql ? 'START TRANSACTION' : 'BEGIN IMMEDIATE');
        try {
            $this->db->prepare('DELETE FROM limits WHERE since < ?')->execute([$now - self::HOUR]);
            $q = $this->db->prepare('SELECT n, since FROM limits WHERE k = ?' . ($this->mysql ? ' FOR UPDATE' : ''));
            $q->execute([$key]);
            $row = $q->fetch() ?: ['n' => 0, 'since' => $now];
            $q->closeCursor();
            $n = (int) $row['n'] + 1;
            if ($n <= $max) {
                $this->db->prepare('REPLACE INTO limits (k, n, since) VALUES (?, ?, ?)')->execute([$key, $n, $row['since']]);
            }
            $this->db->exec('COMMIT');
        } catch (Throwable $e) {
            $this->db->exec('ROLLBACK');
            throw $e;
        }
        if ($n > $max) {
            throw new Problem($why, 429);
        }
    }

    public function freeLimit(string $key): void
    {
        $this->db->prepare('DELETE FROM limits WHERE k = ?')->execute([$key]);
    }

    /** Kürzel für eine Internetadresse. Die Adresse selbst wird nirgends gespeichert. */
    public function visitor(string $ip): string
    {
        $raw = @inet_pton($ip);
        // Bei IPv6 gehört einem Anschluss ein ganzes Netz.
        return substr(hash_hmac('sha256', $raw === false ? $ip : (strlen($raw) === 16 ? substr($raw, 0, 8) : $raw), $this->key()), 0, 24);
    }

    /** Ältere Standorte sieht ohnehin niemand mehr. */
    private function dropOldPositions(): void
    {
        $this->db->prepare('DELETE FROM positions WHERE seen < ?')->execute([now() - 6 * self::HOUR]);
    }

    public function savePosition(string $code, string $member, float $lat, float $lon, float $acc): void
    {
        $this->dropOldPositions();
        $this->db->prepare('REPLACE INTO positions (member, code, lat, lon, acc, seen) VALUES (?, ?, ?, ?, ?, ?)')->execute([$member, $code, $lat, $lon, $acc, now()]);
    }

    public function dropPosition(string $member): void
    {
        $this->db->prepare('DELETE FROM positions WHERE member = ?')->execute([$member]);
    }

    public function dropPositions(string $code): void
    {
        $this->db->prepare('DELETE FROM positions WHERE code = ?')->execute([$code]);
    }

    public function positions(string $code): array
    {
        $q = $this->db->prepare('SELECT member, lat, lon, acc, seen FROM positions WHERE code = ? AND seen > ?');
        $q->execute([$code, now() - 6 * self::HOUR]);
        return $q->fetchAll();
    }

    public function file(string $code, string $name): string
    {
        return $this->dir . '/' . $code . '-' . $name;
    }

    public function write(string $code, string $name, string $bytes): void
    {
        $path = $this->file($code, $name);
        $part = $path . '.' . bin2hex(random_bytes(4));
        if (file_put_contents($part, $bytes) !== strlen($bytes) || !rename($part, $path)) {
            @unlink($part);
            throw new Problem('Die Daten konnten nicht gespeichert werden. Ist der Speicherplatz voll?', 500);
        }
    }

    // ---------------------------------------------------------------- Spielstände zum Mitnehmen

    private const SAVE = 'HNS1';

    /** Ein Spielstand enthält das Versteck. Deshalb kann ihn nur der Server lesen, der ihn geschrieben hat. */
    private function key(): string
    {
        $path = $this->dir . '/schluessel';
        // „x“ legt nur an, was es noch nicht gibt. Bei zwei gleichzeitigen Anfragen gewinnt der erste Schlüssel.
        if (!is_file($path) && ($f = @fopen($path, 'x'))) {
            fwrite($f, bin2hex(random_bytes(32)));
            fclose($f);
        }
        for ($try = 0; strlen($key = (string) @file_get_contents($path)) !== 64 && $try < 20; $try++) {
            usleep(20000);
        }
        return strlen($key) === 64 ? hex2bin($key) : throw new Problem('Die Daten konnten nicht gespeichert werden. Ist der Speicherplatz voll?', 500);
    }

    private static function needCrypto(): void
    {
        if (!function_exists('openssl_encrypt')) {
            throw new Problem('Die PHP-Erweiterung „openssl“ ist nicht eingeschaltet.', 500);
        }
    }

    public function seal(string $code, int $version, array $doc): string
    {
        self::needCrypto();
        $parts = [gzencode(self::encode(['v' => $version, 'at' => now(), 'doc' => $doc]))];
        foreach (['area', 'data'] as $kind) {
            $path = $this->file($code, "$kind.json.gz");
            $parts[] = $doc[$kind . 'V'] && is_file($path) ? file_get_contents($path) : '';
        }
        $iv = random_bytes(12);
        $box = openssl_encrypt(implode('', array_map(fn($p) => pack('N', strlen($p)) . $p, $parts)), 'aes-256-gcm', $this->key(), OPENSSL_RAW_DATA, $iv, $tag, self::SAVE);
        return self::SAVE . $iv . $tag . $box;
    }

    /** @return array{v: int, at: int, doc: array, area: string, data: string} */
    public function unseal(string $bytes): array
    {
        self::needCrypto();
        $plain = str_starts_with($bytes, self::SAVE) && strlen($bytes) > 32
            ? openssl_decrypt(substr($bytes, 32), 'aes-256-gcm', $this->key(), OPENSSL_RAW_DATA, substr($bytes, 4, 12), substr($bytes, 16, 16), self::SAVE) : false;
        if ($plain === false) {
            throw new Problem('Diese Datei ist kein Spielstand von diesem Server, oder sie ist beschädigt.');
        }
        $parts = [];
        for ($i = 0; $i < strlen($plain); $i += 4 + $n) {
            $n = unpack('N', $plain, $i)[1];
            $parts[] = substr($plain, $i + 4, $n);
        }
        return json_decode(gzdecode($parts[0]), true, 512, JSON_THROW_ON_ERROR) + ['area' => $parts[1], 'data' => $parts[2]];
    }

    public function cleanUp(): void
    {
        $this->dropOldPositions();
        $old = now() - max(1, (int) ($this->config['keepDays'] ?? 30)) * 86400000;
        $q = $this->db->prepare('SELECT code FROM rooms WHERE updated < ?');
        $q->execute([$old]);
        foreach ($q->fetchAll(PDO::FETCH_COLUMN) as $code) {
            $this->db->prepare('DELETE FROM rooms WHERE code = ?')->execute([$code]);
            $this->dropPositions($code);
            array_map('unlink', glob($this->file($code, '*')) ?: []);
        }
    }
}
