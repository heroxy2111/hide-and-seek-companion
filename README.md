# Hide and Seek

Begleitplattform für das Brettspiel „Hide + Seek“ von Jet Lag: The Game. Ein Team versteckt sich irgendwo im Netz von Bus und Bahn, die anderen suchen es mit Fragen. Die Plattform übernimmt Fragen, Karte, Uhren, Log und Rangliste, und zwar für das Grundspiel, die Erweiterung und den Expert Mode.

Sie läuft im Browser am Handy und am Computer, auf Deutsch und Englisch. Zum Spielen braucht ihr weiterhin das Originalspiel: Karten zieht und spielt ihr mit eurem eigenen Kartensatz, und das Regelwerk ist hier nicht enthalten.

> Inoffizielles Hilfsmittel von Fans, ohne Verbindung zu Jet Lag: The Game und den Machern des Spiels.

![Spielansicht: links die Fragen, in der Mitte die Karte von Köln mit den noch möglichen Haltestellen, rechts das Log](docs/spielansicht.png)

**In English:** An unofficial companion web app for the Jet Lag: The Game board game “Hide + Seek”, including the expansion and Expert Mode. It handles questions, the shrinking map, timers, the log and the standings. You still need the original game and its cards. The interface is available in German and English. It runs on ordinary web hosting with PHP 8.1 or newer; this guide is in German.

## Was sie kann

- **Räume:** Eine Person legt ein Spiel an und teilt den sechsstelligen Code. Bis zu acht Teams spielen mit, jedes mit eigener Sicht.
- **Spielgebiet:** Orte suchen, einen Kreis ziehen, selbst zeichnen oder eine GeoJSON- oder KML-Datei laden. Mehrere Gebiete lassen sich verschmelzen. Die Plattform schlägt Spielgröße und Startpunkt vor, ihr könnt beides ändern.
- **Fragen:** Das Versteck-Team bekommt zu den meisten Fragen einen Antwortvorschlag und gibt ihn selbst frei. Danach verkleinert sich die Karte für die Suchenden. Fotos verschickt ihr über euren eigenen Messenger, hochladen kann man sie hier nicht.
- **Karte:** Haltestellen, Linien, Versteckzonen, Orte, Wetter und Höhen lassen sich einblenden, einzelne Haltestellen und Orte von Hand ausschließen.
- **Zeitplan:** „Jetzt spielen“ startet sofort, und jedes Team versteckt sich einmal. „Spiel planen“ legt Beginn, Ende, Runden und Ruhezeiten fest.
- **Uhren:** Versteckzeit, Antwortzeit und Pausen mit Begründung laufen für alle gleich. Daraus entsteht die Rangliste.
- **Spielstand:** Ein Spiel lässt sich als verschlüsselte Datei sichern und später auf demselben Server fortsetzen.

<img src="docs/handy.png" width="280" alt="Ansicht des Versteck-Teams am Handy: Eine Frage wartet auf Antwort, „Ja“ ist vorgeschlagen">

## Datenschutz

- Es gibt keine Konten. Gespeichert werden der Spielstand und die Namen, die ihr eingebt.
- Euren laufenden Standort teilt ihr nur, wenn ihr es einschaltet. Der Server löscht ihn am Spielende, spätestens nach sechs Stunden.
- Der Ort, von dem aus eine Frage gestellt wird, gehört zur Frage und bleibt gespeichert, bis der Raum gelöscht wird.
- Den Standort des Verstecks schickt der Server nie an die Suchenden. Die Haltestelle erfahren sie erst durch „Move“, mit Beginn der nächsten Runde oder am Spielende.
- Räume werden 30 Tage nach der letzten Änderung gelöscht.
- Kartenbilder, Spieldaten und Höhen lädt der Browser direkt bei den Diensten unter [Quellen](#quellen). Diese sehen dabei eure IP-Adresse. Ortssuche und Wetter fragt der Server ab.

## Selbst hosten

Normales Webhosting reicht. Gebraucht werden:

- PHP ab 8.1 mit `pdo_sqlite` (oder `pdo_mysql`), `curl` und `mbstring`, zum Sichern von Spielständen auch `openssl`
- HTTPS, denn sonst gibt der Browser keinen Standort heraus

Node.js braucht nur, wer selbst baut. Ein Dauerprozess läuft nicht.

### Installieren

Die Schritte sind bei Netcup erprobt. Bei anderen Anbietern heißen die Einstellungen teils anders.

1. Baue die Plattform, siehe [Entwickeln](#entwickeln). Fertig gebaut gibt es sie auch unter „Actions“ beim letzten erfolgreichen Lauf als Artefakt „hideandseek“. Dafür musst du bei GitHub angemeldet sein, und GitHub löscht Artefakte nach einiger Zeit.
2. Lege eine Subdomain an und aktiviere dafür ein Zertifikat.
3. Lade die Ordner `public/` und `app/` nebeneinander in einen neuen Ordner auf dem Server, zum Beispiel `hideandseek/`.
4. Stell das Dokumentenstammverzeichnis der Subdomain auf `hideandseek/public`. So ist `app/` von außen nicht erreichbar.
5. Wähle für die Subdomain PHP 8.1 oder neuer. Das PHP-Stammverzeichnis (`open_basedir`) muss den ganzen Ordner `hideandseek` umfassen, nicht nur `public/`, sonst findet PHP `app/` nicht.
6. Schalte die Weiterleitung von HTTP auf HTTPS ein.
7. Öffne `https://deine-subdomain/api.php?a=check`. Dort steht „Der Server ist bereit.“ oder was noch fehlt. Die Datenbank legt sich selbst an.

Steht dort, dass PHP nicht in `app/` schreiben darf, braucht der Ordner Schreibrechte (755, Besitzer ist der Webhosting-Benutzer).

**Aktualisieren:** `public/` und `app/` überschreiben. Der Ordner `app/data-…` enthält die laufenden Spiele und muss bleiben.

**MySQL statt SQLite:** `app/config.sample.php` als `app/config.php` speichern und ausfüllen.

## So funktioniert es

- Der Raum gehört dem Gerät, das ihn erstellt. Nach dem Start braucht man zum Beitreten zusätzlich die PIN des Teams. Zehn falsche PINs sperren ein Team für neue Geräte bis zu einer Stunde. Auch neue Räume und Ortssuchen sind pro Stunde begrenzt.
- Beim Start lädt der Browser des Gastgebers Haltestellen, Linien, Orte, Grenzen und Gewässer aus OpenStreetMap und legt sie für alle auf dem Server ab. Nur Wetter, Höhen und die Straßenfrage werden während des Spiels abgefragt.
- Die Seite gleicht sich alle drei Sekunden mit dem Server ab.
- Eine Haltestelle bleibt auf der Karte, solange ihre Versteckzone zu jeder Antwort passt. Nach „Move“ beginnt die Karte von vorn.
- Jedes Gerät wählt seine Sprache selbst, gespeichert wird immer auf Deutsch.

### Festlegungen, wo das Regelwerk Spielraum lässt

| Thema | Festlegung |
| --- | --- |
| Verwaltungsebenen | In Deutschland Land, Kreis, Gemeinde, Stadtbezirk. Im Expert Mode ist die erste die größte, die das Gebiet teilt. In der Lobby änderbar. |
| Terrestrische Ökoregion | Die Suchenden zeichnen ihre Region ein. |
| Meeresgebiete | Vereinfachte Grenzen. Bei knappen Fällen lieber selbst einzeichnen. |
| Wetter | Raster aus 7 × 7 Punkten über dem Gebiet, dazwischen wird gemittelt. Alle Teams nutzen dieselben Werte. |
| Fragenzahl im Expert Mode | Es gelten die Listen des Regelwerks. In großen Spielen ergeben sie 57 Fragen, die dort genannte Summe von 53 passt zu keiner Spielgröße. |
| Wertung | Es zählt die beste einzelne Runde. |
| Spielstand sichern | Unter „Infos“ gibt es das Spiel als verschlüsselte Datei. Öffnen kann sie nur der Server, der sie geschrieben hat, denn der Schlüssel liegt in `app/data-…`. |
| Pause zwischen Runden | Zehn Minuten zum Planen, danach beginnt die Versteckphase von selbst. |

## Entwickeln

Gebraucht werden Node.js (die automatische Prüfung nutzt Version 24) und PHP ab 8.1.

```sh
cd web
npm ci
npm test                 # Geometrie, Antworten, Uhren, Übersetzung
npm run build            # baut nach ../public
php ../tests/server.php  # spielt Partien gegen den Server
php -S localhost:8099 -t ../public
```

Danach läuft die Plattform unter `http://localhost:8099`.

| Ort | Inhalt |
| --- | --- |
| `web/src/catalog.ts` | Fragenbuch. Der Build schreibt daraus `app/catalog.json` für den Server. |
| `web/src/facts.ts` | Beantwortet Fragen und verkleinert mit denselben Regeln die Karte. |
| `web/src/en.ts` | Englische Texte. Ein Test meldet fehlende. |
| `web/vite.config.ts` | Legt fest, welche fremden Server der Browser ansprechen darf (Content Security Policy). Ein neuer Dienst muss dort eingetragen werden. |
| `app/lib/` | Server: Räume, Spielregeln, Uhren, Speicher |

## Quellen

- Spieldaten und Untergrund: © [OpenStreetMap-Mitwirkende](https://www.openstreetmap.org/copyright) (ODbL), abgefragt über Overpass, Karten von [OpenFreeMap](https://openfreemap.org/) und OpenMapTiles
- Ortssuche: [Photon](https://photon.komoot.io/) (komoot) für Vorschläge, [Nominatim](https://nominatim.org/) für Umrisse
- Wetter und Luftqualität: [Open-Meteo](https://open-meteo.com/) (CC BY 4.0, kostenlos für nicht kommerzielle Nutzung)
- Höhen: Mapzen Terrain Tiles mit Copernicus EU-DEM, SRTM, GMTED und ETOPO1
- Ländergrenzen: Natural Earth. Meeresgebiete: Datensatz oceans-seas (MIT)
- Schrift: Quicksand (OFL)

Die öffentlichen Dienste haben eigene Nutzungsregeln. Wer die Plattform für viele Leute anbietet, sollte sie vorher lesen.

## Lizenz

Der Code steht unter der [MIT-Lizenz](LICENSE). Die Daten und die Schrift unter [Quellen](#quellen) stehen unter ihren eigenen Lizenzen. „Hide + Seek“ und „Jet Lag: The Game“ gehören ihren jeweiligen Inhabern.
