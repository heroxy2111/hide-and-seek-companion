<?php
declare(strict_types=1);

/**
 * Rechnet mit Spielzeit statt Uhrzeit. Pausen sind Paare [von, bis] in Millisekunden, bis = null heißt „läuft noch“.
 * Dieselbe Rechnung steht in web/src/clock.ts. Beide werden mit tests/clock.json geprüft.
 */
final class Clock
{
    /** Sortiert Pausen und legt überlappende zusammen. */
    public static function merge(array $pauses): array
    {
        $list = array_map(fn($p) => [$p[0], $p[1] ?? PHP_INT_MAX], $pauses);
        $list = array_values(array_filter($list, fn($p) => $p[1] > $p[0]));
        usort($list, fn($a, $b) => $a[0] <=> $b[0]);
        $out = [];
        foreach ($list as $p) {
            $n = count($out);
            if ($n && $p[0] <= $out[$n - 1][1]) {
                $out[$n - 1][1] = max($out[$n - 1][1], $p[1]);
            } else {
                $out[] = $p;
            }
        }
        return $out;
    }

    /** Vergangene Spielzeit zwischen zwei Zeitpunkten */
    public static function active(int $from, int $to, array $pauses): int
    {
        $sum = max(0, $to - $from);
        foreach (self::merge($pauses) as [$a, $b]) {
            $sum -= max(0, min($b, $to) - max($a, $from));
        }
        return $sum;
    }

    /** Zeitpunkt, an dem $ms Spielzeit vergangen sind. null, solange eine Pause das verhindert. */
    public static function after(int $from, int $ms, array $pauses): ?int
    {
        $at = $from;
        foreach (self::merge($pauses) as [$a, $b]) {
            if ($b <= $at) {
                continue;
            }
            if ($a >= $at + $ms) {
                break;
            }
            $ms -= max(0, $a - $at);
            if ($b === PHP_INT_MAX) {
                return null;
            }
            $at = $b;
        }
        return $at + $ms;
    }

    /** Tägliche Ruhepausen als Zeiträume, von $from bis eine Woche nach $now */
    public static function rests(?array $rest, string $tz, int $from, int $now): array
    {
        if (!$rest || $rest['from'] === $rest['to']) {
            return [];
        }
        try {
            $zone = new DateTimeZone($tz);
        } catch (Throwable) {
            $zone = new DateTimeZone('Europe/Berlin');
        }
        $day = (new DateTimeImmutable('@' . intdiv($from, 1000)))->setTimezone($zone)->modify('-1 day')->setTime(0, 0);
        $out = [];
        for ($i = 0; $i < 400 && $day->getTimestamp() * 1000 < $now + 7 * 86400000; $i++) {
            [$h1, $m1] = array_map('intval', explode(':', $rest['from']));
            [$h2, $m2] = array_map('intval', explode(':', $rest['to']));
            $a = $day->setTime($h1, $m1);
            $b = $day->setTime($h2, $m2);
            if ($b <= $a) {
                $b = $b->modify('+1 day');
            }
            if ($b->getTimestamp() * 1000 > $from) {
                $out[] = [$a->getTimestamp() * 1000, $b->getTimestamp() * 1000];
            }
            $day = $day->modify('+1 day');
        }
        return $out;
    }
}
