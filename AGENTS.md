<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

# Zusammenarbeit

Regelmäßig lokale Git-Commits erstellen. Jeden abgeschlossenen Schritt prüfen und die zugehörigen Änderungen zusammen committen.

Bei jeder Änderung die Spielversion im selben Commit in `package.json` nach SemVer erhöhen. Patch für abwärtskompatible Korrekturen und Wartungsänderungen, Minor für abwärtskompatible Funktionen und Major für inkompatible Änderungen. Releases nach erfolgreicher Prüfung mit einem passenden annotierten Git-Tag `vMAJOR.MINOR.PATCH` versehen.
