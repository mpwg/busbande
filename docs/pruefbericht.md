<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

# Prüfbericht für Busbande

**Stand 23. Dezember 2026** · Build `v-d6ab22816f458c` · Regelversion 1 · Speicherformat 1

Das statische Paket wurde lokal über HTTP und HTTPS geprüft. Zwei Builds auf demselben Rechner ergaben dieselbe Versionskennung. Das Paket enthält 30 Ressourcen und den Service Worker. Die öffentliche Auslieferung ist geprüft. Die Abnahme auf physischen Geräten steht aus.

## Automatisierte Ergebnisse

Die Prüfungen liefen auf macOS 27.3.1 mit Apple Silicon, Rust 1.100.1, Node 26.13.0 und Playwright 1.66.1. Die Browserprogramme liefen auf dem Mac mit mobilen Fenstergrößen und emulierten Touch-Eingaben.

| Prüfung | Ergebnis |
| --- | --- |
| `npm run check` | Rustfmt, Clippy für Host und Wasm sowie Prettier bestanden |
| `npm test` | 26 reguläre Rust-Tests und 14 Browser-Tests bestanden |
| Separate Release-Serie | 10.000 von 10.000 Rätseln per sicheren Tipps gewonnen. Keine Wiederholung innerhalb der 1.000 Seeds je Profil, kein vereinfachter Ersatz nötig |
| Fairness | Alle 15 Zweierkombinationen der sechs Mechaniken, 495 Vergleiche mit unabhängiger vollständiger Suche und beide Fälle mit vertauschten verdeckten Farben bestanden |
| Vergleich der Implementierungen | Pro Browser stimmten 87 Züge aus zehn nativen Vergleichsrunden einschließlich Ereignissen, Tipps, Zustand und öffentlicher Ansicht überein |
| Bedienung | WebKit absolvierte ein Rätsel mit allen sechs Mechaniken bei 360 × 690 CSS-Pixeln per Tastatur. Die verdeckten Personen blieben in der Liste und den zugänglichen Namen verborgen |
| Animationsablauf | Eine zusätzliche WebKit-Runde mit acht Touch-Eingaben, allen Einstiegen und Abfahrten führte bis zur Sieganzeige und zur nächsten Runde |
| Speicherung | Neustart, Unterbrechung einer Fahrt, schnelle Folgeeingabe, zweites Fenster, abgebrochene Transaktion, erneuter Speicherversuch und Wiederherstellung nach ungültiger Formatversion bestanden |
| Offlinebetrieb | Beide Browser spielten offline durch zwei Niederlagen, einen Tipp, einen Sieg und einen Rundenwechsel mit Überspringen |
| Updates | Chromium behielt bei falschem Dateiinhalt die alte Version, wechselte nach vollständigem Download beim Schließen und meldete nach abgebrochenem Erstdownload erst beim erfolgreichen Wiederholen Bereitschaft |
| Lokales HTTPS | Manifest, Icons, Cache-Header, Wasm-Typ und Kaltstart mit abgeschaltetem Testserver bestanden. Das temporäre Zertifikat galt nur für den Testbrowser |

### Messwerte der Wasm-Serie

| Browser | Grafik im Spieltest | Siege | Züge | Runden mit verdeckten Farben | Erzeugung p95 |
| --- | --- | ---: | ---: | ---: | ---: |
| Chromium 161.0.8219.4 | WebGL 2 | 108 | 1.208 | 56 | 1,2 ms |
| WebKit 27.2 | WebGPU | 108 | 1.208 | 56 | 1,0 ms |

Die Wasm-Serie führt den Generator direkt in den Browsern aus. Die Zeiten umfassen Erzeugung und Prüfung nach dem Laden des Moduls. Worker-Start, Darstellung und Eingabeverzögerung auf Mobilgeräten wurden damit nicht gemessen. Die Reihenfolge der Schwierigkeitsstufen folgt in diesem Test einem automatischen Spieler, der im ersten Versuch gewinnt. Spieltests mit Menschen müssen noch zeigen, wie sich die Progression anfühlt.

### Abhängigkeiten

Alle direkten, externen Projektabhängigkeiten wurden mit den aktuellen stabilen Registry-Versionen abgeglichen. Der zweite Lauf von `cargo update --dry-run` meldete null Änderungen. `npm outdated` meldete keine veralteten direkten Pakete. Die aktuelle Grafikbibliothek wgpu 31.0.1 und Naga 31.0.1 ziehen weiterhin ältere, kompatible Versionsreihen ein.

| Im Wasm-Build aufgelöste indirekte Crates | Grund |
| --- | --- |
| `parking_lot 0.12.5`, `parking_lot_core 0.9.12`, `lock_api 0.4.14` | Versionsvorgaben von wgpu-sync und dessen Abhängigkeiten |
| `rustc-hash 1.1.0` | Vorgaben von Naga und des wgpu-Stacks |
| `syn 2.0.119` neben `syn 3.0.10` | zerocopy-derive benötigt die ältere Hauptversion |

Im plattformübergreifenden Cargo-Lockfile sind auch Abhängigkeiten für fremde Ziele wie Windows und native Android-Bindings enthalten. Diese Pakete werden für die PWA nicht ausgeliefert. Die tatsächlichen Pfade zeigt `cargo tree --workspace --target wasm32-unknown-unknown --locked`.

## Öffentliche Auslieferung

Die HTML-Seite unter [games.gehri.stream/busbande/](https://games.gehri.stream/busbande/) und alle übrigen Dateien wurden über die öffentliche Cloudflare-Adresse per HTTPS geprüft. Alle 31 Antworten stimmten bytegenau mit dem Build überein. Das Manifest verwendet die aufgelöste Startadresse als Kennung. Der Unterpfadtest prüft die Installierbarkeit und den Geltungsbereich von Manifest und Service Worker. Die Wurzel der Domain und benachbarte Pfade liefern 404.

Chromium und WebKit haben die öffentlich ausgelieferte App mit gültiger TLS-Prüfung gestartet, einen Zug gespeichert und nach Schließen des Fensters offline denselben Spielstand geladen. Die Generierung eines weiteren Rätsels funktionierte ohne Netz. Für die DNS-Auflösung wurde beim Test eine öffentliche DNS-Antwort verwendet, da der lokale Resolver die frühere negative Antwort noch zwischengespeichert hatte.

## Offene Abnahme

| Ziel | Browser | Vom Home-Bildschirm | Bedienungshilfe |
| --- | --- | --- | --- |
| iPhone mit iOS 27 | Safari offen | offen | VoiceOver offen |
| Modernes Android | stabiles Chrome offen | offen | TalkBack offen |

Es waren keine Mobilgeräte angeschlossen. Die folgenden Punkte in jeder der vier Umgebungen protokollieren, jeweils mit Gerät, Betriebssystem, Browserstand und Buildkennung.

- [ ] Installation vor der ersten Runde prüfen. Browser und installierte App getrennt starten und die Hinweise auf den lokalen Speicher kontrollieren.
- [ ] Offline-Bereitschaft abwarten, Flugmodus aktivieren, die App beenden und kalt öffnen. Rätsel, Tipps und Überspringen testen.
- [ ] Während einer Abfahrt und beim letzten Zug schließen. Die Stellung muss vollständig sein und ein Sieg darf genau einmal zählen.
- [ ] Mitten in einem Rätsel aktualisieren, ein fehlerhaftes Update simulieren und nach dem Schließen aller Fenster offline fortsetzen.
- [ ] Orientierung wechseln sowie mit sichtbaren Browserleisten und Displayausschnitten spielen. In Graustufen und mit erhöhter Kontrasteinstellung alle sechs Gruppen vergleichen. Mit betroffenen Spielern die Zuordnung auch bei Farbsehschwächen testen.
- [ ] Eine Runde mit VoiceOver bzw. TalkBack lösen. Reihenfolge, Fahrtrichtung, Blockaden, Fokus, neutrale Fragezeichen und einzelne Zugansagen prüfen. Reduzierte Bewegung und stumme Rückmeldung kontrollieren.
- [ ] Bei 100 Eingaben die Zeit bis zur sichtbaren Rückmeldung messen. Ziel sind mindestens 95 unter 100 ms. Bei 60 Hz die Bildzeiten während voller Haltestelle prüfen. Für 95 von 100 normalen Rätseln weniger als zwei Sekunden einschließlich Worker-Auftrag anstreben.

Die letzten Messziele sind Vorschläge für die Geräteabnahme. Die automatisierten Mac-Läufe decken diese Abnahme nur teilweise ab.
