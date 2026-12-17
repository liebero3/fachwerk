# Fachwerk – Gesamtwerkzeug Personal: Kurzfassung

Stand 17. Dezember 2026. Ausführliche Fassung: `gesamtwerkzeug-hauptentwurf.md`.

## Die Idee

Fachwerk trägt zwei Hauptzwecke: **die jährliche Unterrichtsverteilung** mit den Fachschaften und **die mittel- und langfristige Personalplanung** über mehrere Jahre. Ausgangspunkt sind Personaltableau (**darf**), Portfolio (**tut** und **will**) und Kompetenzmatrix (**steht wie**). Allen dreien fehlt die Aufgabe als eigener Gegenstand und damit das Soll.

Fachwerk stellt deshalb einen **Aufgabenkatalog** in die Mitte – Unterricht je Fach und Stufe (samt Lerngruppen), Funktionen, Beauftragungen und Vorhaben aus dem Schulprogramm. An jeder Aufgabe hängen Bedarf und zuständige, qualifizierte oder interessierte Personen. Tableau, Portfolio und Geschäftsverteilungsplan (in drei synchronen Ausgaben) entstehen daraus ohne doppelte Pflege.

Stammdaten und Unterrichtseinsatz kommen **zweistufig und rein lesend** über einen kleinen lokalen Extraktor aus der SVWS-SQLite-Sicherung (ohne Schüler-Einzeldaten; kein Zurückspielen in den SVWS). Der Kern läuft abgeschirmt im Verwaltungsnetz; für das eigene Personenblatt und freiwillige Wünsche der Lehrkräfte ist ein schlanker ausgelagerter Eingabeteil mit offener OIDC-Anmeldung vorgesehen. Das Werkzeug gibt Übersicht und trifft keine Entscheidung.

## Ein Beispiel

Eine Chemielehrkraft geht in zwei Jahren in den Ruhestand. Das Tableau meldet drei Chemielehrkräfte mit 76,5 Pflichtstunden bei 46 Stunden Bedarf – scheinbar reichlich. Fachwerk zeigt das tatsächliche Bild:

- Vier Stunden Chemie werden schon heute fachfremd erteilt (ein vorab als Variante durchgerechneter Tausch schließt diese Lücke saldoneutral).
- Nach dem Abgang fehlen 20 Stunden – darunter beide Leistungskurse –, vier davon durch aufrückende breitere Jahrgänge.
- Die Gefahrstoffbeauftragung hängt an genau dieser Person; niemand sonst hat die Fachkunde.
- Für die Wettbewerbsbetreuung gibt es dagegen zwei Interessierte im Haus.

Damit steht klar auf dem Tisch, was die Ausschreibung abdecken muss (knapp eine Stelle Chemie, Sek II/LK, Fachkunde Gefahrstoffe) und was sich intern lösen lässt. Rechnet man einen Wechsel von drei auf vier Züge bis in die Oberstufe weiter, zeigt der Ganzkurs-Korridor für Chemie bis zu rund 15 Stunden Mehrbedarf.

## Unterrichtsverteilung und Grenzen

Für die Unterrichtsverteilung gibt die Schulleitung je Fach eine Vorlage mit den Lerngruppen aus (einzelne Gruppen für Kontinuität vorbelegbar; Fachrahmen optional und im Standard leer). Die Fachschaften reichen ihren Vorschlag per Formular ein (ohne eigenes Schreibrecht). Fachwerk legt alle Fächer übereinander und meldet offene Gruppen, Soll-Abweichungen, fachfremde Einsätze sowie Epochen- und Schienenkonflikte. Die Entscheidung bleibt bei der Schulleitung.

**Bewusst nicht gespeichert** werden die Einstufungen der Kompetenzmatrix. Festgehalten wird nur, was Schulleitung und Lehrkraft gemeinsam vereinbaren; die Matrix bleibt ein Denkwerkzeug für das Gespräch.

## Chancen und Risiken

| Chancen | Risiken und Grenzen |
| --- | --- |
| Zeigt reale Fachversorgung inkl. fachfremdem Unterricht und Engpässen über 2–7 Jahre | Einmaliger Aufbau des Aufgabenkatalogs (geschätzt 2–3 Arbeitstage); Qualität hängt an der SVWS-Pflege |
| Macht Ein-Personen-Aufgaben, Fristen und ungedeckte Schulprogrammziele früh sichtbar | Rechtlich offen (VO-DV II, Mitbestimmung): Einführung nur mit Lehrerrat und Datenschutzbeauftragter |
| Ersetzt doppelte Listen (Tableau, Portfolio, GVP) und prüft Umbesetzungen vorab als Variante | Nicht erfasste Belastung bleibt unsichtbar; Rückweg in SVWS-Verwaltungsdaten ohne API noch über Übergabeliste |

## Vor einer Einführung

1. Lehrerrat und Datenschutzbeauftragte an Feldern, Sichten und Löschfristen beteiligen, bevor echte Daten verarbeitet werden.
2. Zuerst an erfundenen Daten (`musterschule/`) und nach Klärung an einem abgeschlossenen Schuljahr prüfen (Lücken- und Summenprobe).
3. In Stufen einführen: zuerst Unterricht und Vorschau, dann Aufgaben/GVP und UV-Formulare, erst zuletzt Selbstauskunft und Vereinbarungen.
