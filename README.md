<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

# Busbande

Ein Buspuzzle im Hochformat für Safari auf iOS 27 und aktuelles Chrome auf Android. Das Spiel läuft als installierbare PWA. Alle Rätsel, Tipps und Spielstände entstehen auf dem Gerät.

| Erste Runde | Beispiel mit Sondermechaniken |
| --- | --- |
| ![Erste Runde mit weißer Raute am Anfang der Schlange](docs/spiel.png) | ![Schranke, Kopplung, Ampel und Schlüssel in einem fortgeschrittenen Rätsel](docs/mechaniken.png) |

## Auf dem iPhone installieren

Öffne [games.gehri.xyz/busbande/](https://games.gehri.xyz/busbande/) in Safari oder scanne den QR-Code. Wähle **Teilen → Zum Home-Bildschirm → Als Web-App öffnen → Hinzufügen**. Starte die App über das neue Symbol. Warte vor dem ersten Offline-Spiel, bis die Einstellungen die Offline-Verfügbarkeit bestätigen.

![QR-Code zum öffentlichen Spiel](docs/iphone.png)

Cloudflare Workers Static Assets liefert die PWA unter dieser Adresse aus. Nach dem Domainwechsel beginnt dort ein neuer lokaler Spielstand. Versionierte Dateien bleiben cachebar. Startdokument und Service Worker werden bei erneuter Verwendung überprüft.

## Spielen

Die Schlange beginnt links am Haltestellenschild. Die Zahl rechts öffnet die vollständige Reihenfolge. Tippe auf einen Bus, dessen Pfeil bis zum Rand freie Bahn hat. Er belegt den nächsten freien Platz. Nur die erste Person darf einsteigen. Sind mehrere Busse passend, hat der zuerst angekommene Vorrang. Ein voller Bus fährt ab.

Die sechs Sonderregeln erscheinen schrittweise. Kurze und lange Busse haben drei und sechs Sitze. Ein markierter Bus öffnet die Schranke, ein Schlüsselbus das Schloss. Eine Kette verbindet zwei Busse, die gleichzeitig zwei freie Plätze brauchen. Das Fragezeichen verbirgt eine Farbe bis zum Erreichen der Spitze. Die Ampeln wechseln nach jedem gültigen Zug.

Das Zahnrad öffnet Einstellungen für Symbole, Klänge und Bewegung. Unter den Spielaktionen stehen die Version, die verlinkte kurze Commit-ID und der Link zum Repository. Im Zahnradmenü stehen auch die Version und der Quellcode-Link. Ein Fragezeichen öffnet die Spielregeln. Nach zwei Niederlagen gibt es kostenlose Tipps. Neustart stellt dasselbe Rätsel wieder her. Überspringen zählt weder als Sieg noch für die Anpassung der Schwierigkeit.

## Lokal starten

Das [offizielle Container-Image](https://github.com/mpwg/busbande/pkgs/container/busbande) steht für Linux auf AMD64 und ARM64 bereit. GitHub Actions veröffentlicht Releases unter ihrem Git-Tag, zum Beispiel `v1.0.0`, und Entwicklungsbuilds von `main` als `latest` sowie unter `sha-<vollständiger Commit>`.

```sh
docker run --rm -p 127.0.0.1:8080:8080 ghcr.io/mpwg/busbande:latest
```

Das Spiel ist dann unter [localhost:8080](http://localhost:8080/) erreichbar. Für den Zugriff von anderen Geräten die PWA über einen HTTPS-Reverse-Proxy bereitstellen.

### Aus dem Quellcode starten

Für den Entwicklungsrechner sind Bun 1.5.0, rustup und ein Systemlinker vorgesehen. Rustup verwendet die in `rust-toolchain.toml` festgelegte Toolchain samt WebAssembly-Ziel. Der erste Build installiert die passende wasm-bindgen-CLI lokal unter `target/tools/`. Dieser Schritt kann einige Minuten dauern.

```sh
bun install --frozen-lockfile
bun run build
bun run start
```

Der lokale Server liefert ausschließlich `dist/` unter [127.0.0.1:4173](http://127.0.0.1:4173/) aus. Nach Änderungen den Build wiederholen und das Spiel neu laden. Der Build übersetzt die Browsermodule und Worker von TypeScript in JavaScript. Ein neuer Build ersetzt den generierten Ordner `dist/`. Die Originalzeichnungen liegen unter `art/` und `web/`.

Für einen Gerätetest mit einem im Testnetz vertrauenswürdigen Zertifikat kann der Server an eine explizite Schnittstelle gebunden werden. Der Hostname muss zum Zertifikat passen. Schlüssel außerhalb von `dist/` aufbewahren.

```sh
BUSBANDE_HOST=spiel.test TLS_CERT_FILE=/pfad/cert.pem TLS_KEY_FILE=/pfad/key.pem bun run start
```

## Prüfen

Playwright benötigt Chromium und WebKit, der lokale HTTPS-Test benötigt OpenSSL. Die umfangreiche Generatorprüfung läuft separat.

```sh
bun --bun playwright install chromium webkit
bun run check
bun run test
cargo test --release --locked -p puzzles --test series -- --ignored --nocapture
```

Der [Prüfbericht](docs/pruefbericht.md) enthält Ergebnisse, Grenzen und die offene Geräteabnahme. Die Tests erzeugen eigene Ausgangslagen. In der ausgelieferten App gibt es keinen Schalter für vorgefertigte Rätsel.

## Spieltechnik

| Ort | Aufgabe |
| --- | --- |
| `crates/rules` | Rust-Regeln, Hindernisse, Platzvergabe, Einstieg, Ereignisse und sichtbare Ansicht |
| `crates/puzzles` | Konstruktion aus einer Fahrreihenfolge, Fairnessbeweis, Tipps, Vergleich der letzten Rätsel |
| `crates/worker`, `web/tasks.ts` | Eigenes Wasm-Modul im Web Worker für Erzeugung und Prüfung |
| `crates/web` | Rust-Sitzung, Einstellungen, Wertung und Prüfung des gespeicherten Zustands durch Wiederholung der Züge |
| `crates/render` | Eigener wgpu-Renderer mit WGSL, WebGPU und WebGL 2 als Ersatz |
| `web/board.ts` | Positionen, Animationen, HTML-Schaltflächen, sichtbare und vorlesbare Beschriftungen |
| `web/main.ts`, `web/storage.ts`, `web/sw.ts` | Spielfluss, IndexedDB und Offlinebetrieb |
| `scripts/` | Wasm-Build, Grafikatlas, Icons, versionierte Webdateien und lokaler Testserver |

**Fairness.** Der Prüfer rekonstruiert aus den freien Sitzen und der sichtbaren Schlange alle verbleibenden Farbmöglichkeiten. Solange sie gleich aussehen, muss derselbe Zug für jede Möglichkeit eine sichere Fortsetzung erlauben. Sobald sich die sichtbaren Ergebnisse unterscheiden, darf die Strategie verzweigen. Bei erschöpftem Suchbudget wird ein Entwurf verworfen. Auch der einfachere Ersatz durchläuft eine Prüfung. Ein Spieler kann weiterhin einen ungünstigen Zug machen und verlieren.

**Anpassung.** Die neun Schwierigkeitsstufen folgen dem Können. Eine Einführung pro neuer Regel und vereinfachte Ersatzrätsel bleiben ungewertet. Je fünf gewertete Rätsel bilden eine Gruppe. Vier oder fünf direkte Siege erhöhen die Stufe, null oder einer senken sie. Jeder Sieg zählt einmal. Ein Neustart nach einem Zug beendet den ersten Versuch. Die Rundennummer beeinflusst die Erzeugung nicht.

**Lokale Daten.** Eine IndexedDB-Transaktion speichert Ausgangsrätsel, Zugfolge, vollständige Stellung, Profil, Hilfen und Einstellungen. Eine Revisionsnummer schützt vor konkurrierenden Fenstern. Der vorherige lokale Stand bleibt für eine ausdrücklich gewählte Wiederherstellung erhalten. Safari und die installierte App können separate Daten haben. Bei gelöschten Websitedaten gibt es keine externe Kopie.

## Auslieferung und Updates

Die Spielversion folgt Semantic Versioning. Bei jeder Änderung wird die Version in `package.json` im selben Commit erhöht. Für ein Release den geprüften Commit mit einem passenden annotierten Tag versehen, zum Beispiel `git tag -a v1.2.0 -m "Busbande 1.2.0"`. Beim Push des Tags startet GitHub Actions die Veröffentlichung der Website und des Release-Images.

Der [Cloudflare-Workflow](.github/workflows/cloudflare.yml) baut und prüft das Release, übernimmt die versionierten Dateien der zuvor ausgelieferten Version und veröffentlicht das Paket auf `games.gehri.xyz/busbande/`. Anschließend vergleicht er alle neuen Dateien über HTTPS mit dem Build und prüft Cache-Header sowie die MIME-Typen für Wasm und das Manifest. Der Workflow nutzt das GitHub-Secret `CLOUDFLARE_API_TOKEN` und die Repository-Variable `CLOUDFLARE_ACCOUNT_ID`.

Ein Build am passenden Tag zeigt im Spiel und im Zahnradmenü die Release-Version, zum Beispiel `1.0.0`. Entwicklungsbuilds zeigen `-dev`. Bei lokalen Änderungen kommt `.dirty` hinzu. Bei Builds mit bekannter Revision führt die kurze Commit-ID im Spiel zum vollständigen Git-Commit. Das Verzeichnis `v-…/` wird weiterhin aus dem Build-Inhalt berechnet und dient der Offline-Aktualisierung.

Busbande prüft beim Öffnen, Neuladen und Zurückkehren in den Vordergrund auf Updates. Nach vollständigem Download und erfolgreicher Prüfung aktiviert sich die neue Version auch bei weiteren offenen Fenstern. Beim Start und beim Zurückkehren wechselt das Spiel automatisch zum neuen Build, solange du noch nicht weiterspielst und der Spielstand gespeichert ist. Offene Runden können ihre bisherigen Dateien weiter offline verwenden.

1. Den Inhalt von `dist/` unter einer festen HTTPS-Adresse ausliefern. Für das Spiel ist kein Anwendungsserver nötig. Die App enthält keine Konten, Analyse- oder Synchronisierungsdienste.
2. Auf dem Host das versionierte Verzeichnis `v-…/` vollständig bereitstellen. Wasm als `application/wasm`, ES-Module als `text/javascript` und das Manifest als `application/manifest+json` ausliefern. Die Dateien in diesem Verzeichnis können langfristig unveränderlich gecacht werden.
3. `index.html` und `sw.js` gemeinsam umschalten und mit `Cache-Control: no-cache` ausliefern. Die Dateien bytegenau erhalten. Der Service Worker prüft die SHA-256-Werte beim Download. Ältere Versionsordner während der Übergangszeit erreichbar halten.
4. Eine Runde spielen und in den Einstellungen die Offline-Bereitschaft prüfen. Alle Fenster schließen und im Flugmodus erneut öffnen. Auf dem iPhone vor der ersten eigentlichen Runde in Safari über „Teilen“ zum Home-Bildschirm hinzufügen. Unter Android die Installationsoption in Chrome verwenden.
5. Für einen Rücksprung das zuvor archivierte Paket unter derselben Adresse aktivieren. Vorher die Kompatibilität der Regel- und Speicherformate prüfen. Format 1 unterstützt Regelversion 1. Bei einer inkompatiblen Version bleibt der bestehende Stand erhalten. Änderungen am Format brauchen einen getesteten Migrationspfad.

Für einen Rücksprung der öffentlichen Website steht die vorige Bereitstellung im Cloudflare-Worker `busbande` zur Verfügung. Vor dem Rücksprung die Kompatibilität der Regel- und Speicherformate prüfen.

Die Schriftarten Lilita One und Nunito werden lokal ausgeliefert. Ihre Lizenztexte liegen bei den Webdateien. Ein Build übernimmt keine Dateien aus `inspiration/`.

## Lizenz

Busbande steht unter der [GNU Affero General Public License, Version 3 oder später](LICENSE.md) (`AGPL-3.0-or-later`). In den Spieleinstellungen führt der Quellcode-Link bei veröffentlichten Images zum Commit des laufenden Builds.
