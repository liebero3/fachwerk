# Roadmap

Stand 16. Dezember 2026. Reihenfolge nach Abhängigkeit.

## A. Dritte Fassung absichern

- [x] A1. Die neuen Teile gegenlesen: Abschnitt 2.4, Abfrage 5, Abschnitt 7.9 und alle Stellen, die deshalb geändert wurden (erledigt am 16.12.2026; Schema- und Textkonsistenz bereinigt).
- [x] A2. Unabhängige Kritik der neuen Teile durch ein anderes Modell (erledigt am 16.12.2026). Varianten-Kopie, Trennung von Planstand und Prognoseszenario sowie SVWS-SQLite-Sicherung als Standardweg eingearbeitet.
- [ ] A2b. Verbleibende Punkte aus A2 nach Freigabe einarbeiten: Praxisfälle im UV-Baustein 2.4 (Fachrahmen-Toleranz/Stufe, Klassenleitungen, Epochenunterricht, Kooperationskurse, Schienen-Hinweis, Fachvorsitz-Stellvertretung), verfeinerte Hochrechnung (additive externe EF-Zugänge, Kursauslastung/Korridor) und endgültige Abgrenzung zum SVWS-UV-Modul.
- [ ] A3. Die Annahmen in den Abschnitten 2.4, 7.3 und 7.9 an einer Schule prüfen: Größe des Kollegiums, Umfang des Geschäftsverteilungsplans, heutiger Weg der Einsatzwünsche, heutiger Aufwand der Unterrichtsverteilung, Vorgaben an die Fachschaften, Zugang der Lehrkräfte zum Verwaltungsnetz. In das Konzept kommen nur verallgemeinerte Ergebnisse.

- [ ] A4. Ziel 6 (Pflichten und Fristen im Blick behalten) an einem Geschäftsverteilungsplan prüfen: Was lässt sich abbilden, was müsste von Hand gepflegt werden, und lohnt das?

## B. Vom Datenmodell zur Website (weiterhin Konzept)

- [ ] B1. Zugang der Lehrkräfte klären und einen der drei Wege aus Abschnitt 7.9 festlegen.
- [ ] B2. Seitenplan: Welche Seiten hat die Website, welche Sicht aus Abschnitt 4 liegt auf welcher Seite, was sieht welche Rolle? Dazu einfache Skizzen der vier wichtigsten Seiten (Fachbilanz, Aufgabenblatt, Personenblatt, Vorschlag der Fachschaft).
- [ ] B3. Ablauf des Imports aus der SVWS-SQLite-Sicherung im Einzelnen: welche Tabellen, welche Reihenfolge, Deduplizierung von `SchuelerLeistungsdaten`, was die Prüfliste zeigt, und wie der Export der entschiedenen Unterrichtsverteilung (CSV / ggf. Untis-`GPU002`) abläuft; REST-API nur perspektivisch. Grundlage ist `recherche/datenquellen-svws-schema.md`.
- [ ] B4. Erfundener Datensatz einer ganzen Schule (etwa 80 Lehrkräfte, alle Fächer) für Lückenprobe und Vorführung. Das Beispiel im Entwurf hat nur wenige Personen und ein Fach.
- [ ] B5. Umsetzungsplan: Technik, Betrieb, Ausbaustufen nach Abschnitt 7.8. Erst danach Programmierung. Dann ist auch eine Lizenz für den Code festzulegen.

## C. Kurzfassung

- [ ] C1. Kurzfassung nach A3 noch einmal auf eine Seite kürzen. Sie hat rund 700 Wörter.

## D. Zurückgestellt

- Datenschutz und Beteiligung: Abschnitt 6.4 des Hauptentwurfs ist die Fragenliste für die Datenschutzbeauftragte und den Lehrerrat. Wieder aufnehmen vor dem ersten Einsatz mit echten Daten. Bis dahin bleiben im Konzept ausgeschaltet: die Vorbelegung des Abgangs aus dem Geburtsdatum und der Planungshinweis aus der Probezeit.
- Rückmeldung an das SVWS-Projekt mit den Erweiterungswünschen (Abschnitt 7.9).

## Bekannte Lücken in der Prüfung

- Die verbleibenden Ausarbeitungen aus A2 (UV-Praxisfälle, verfeinerte Zügigkeits-Hochrechnung, Abgrenzung SVWS-UV-Modul) stehen noch zur Einarbeitung aus (A2b).
- Das aktualisierte Datenmodell-Diagramm (`gesamtwerkzeug-datenmodell.html`) hat noch niemand im Browser gerendert gesehen.
- ASR A2.2 (Brandschutzhelfer): nur von einem Recherche-Agenten gelesen, eine Gegenprobe gelang nicht.
- §§ 69 und 70 StrlSchG: nur als Zitat in der RISU-NRW gelesen.
- Datenschutz-Grundverordnung und § 50 BeamtStG: ohne Nachlesen genannt.
- Ob Untis die Unterrichtsverteilung aus einer Datei einliest: nicht geprüft.
- Der externe Notenmanager des SVWS als Muster für eine vorgelagerte Eingabeseite: am Quelltext ist nur das Vorhandensein geprüft.
- Alle Aufwände in Abschnitt 7.3 sind geschätzt.
- Der SVWS wurde nur als Quelltext gelesen (Stand 2. November 2026), nicht an einer laufenden Installation.
