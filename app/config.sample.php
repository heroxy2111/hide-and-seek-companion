<?php
// Nur nötig, wenn du etwas ändern willst: als config.php speichern.
return [
    // Leer: SQLite-Datei in app/. Alternativ MySQL/MariaDB:
    // 'dsn' => 'mysql:host=localhost;dbname=DEINE_DB;charset=utf8mb4', 'user' => '…', 'password' => '…',
    'dsn' => '',
    // Spiele werden so viele Tage nach der letzten Änderung gelöscht.
    'keepDays' => 30,
];
