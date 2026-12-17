# Roadmap

Stand 17. Dezember 2026. Reihenfolge nach Abhängigkeit.

## A. Dritte Fassung absichern

- [x] A1. Die neuen Teile gegenlesen: Abschnitt 2.4, Abfrage 5, Abschnitt 7.9 und alle Stellen, die deshalb geändert wurden (erledigt am 16.12.2026; Schema- und Textkonsistenz bereinigt).
- [x] A2. Unabhängige Kritik der neuen Teile durch ein anderes Modell (erledigt am 16.12.2026). Varianten-Kopie, Trennung von Planstand und Prognoseszenario sowie SVWS-SQLite-Sicherung als Standardweg eingearbeitet.
- [x] A2b. Verbleibende Punkte aus A2 eingearbeitet (4. Fassung, 16.12.2026): Praxisfälle im UV-Baustein 2.4 (Fachrahmen-Toleranz/Stufe, Klassenleitungen im Abgleich, Epochen-Jahrespaar, Kooperationskurse, optionaler Schienen-Hinweis, Formular-Import für Fachschaftsvorschläge ohne eigenes Schreibrecht), verfeinerte Hochrechnung (`uebergangsannahme`, Ganzkurs-Korridor) und eigenes SVWS-kompatibles UV-Modell mit austauschbarem Adapter.
- [x] A3. Die Annahmen in den Abschnitten 2.4, 7.3, 7.5 und 7.9 an der Schulpraxis geprüft und verallgemeinert eingearbeitet (17.12.2026: beliebige Schulgröße, Standard ohne Vorab-Fachrahmen, vorbelegte Lerngruppen für Kontinuität, Trennung von Fachschaftsvorlage und Selbstauskunft, UV-Aufwand samt Stundenplan-Rückkopplung, Keycloak-Zugangsweg). Der konkrete Umfang des Geschäftsverteilungsplans wird noch mit A4 geprüft.

- [x] A4. Ziel 6 (Pflichten und Fristen im Blick behalten) an einem vollständigen Geschäftsverteilungsplan sowie am Wortlaut von BASS 21-02 Nr. 5 und Nr. 7 geprüft (17.12.2026): Pflichtfunktionen, schriftliche Bestellungen, ablaufende Personen-Nachweise, Wahlperioden, Befristungen, `NN`-Ausschreibungsdaten und jährliche GVP-Prüfung lohnen sich klar; laufendes operatives Termin- und Prozesscontrolling bleibt im Schulkalender. Verallgemeinert in Hauptentwurf (2.2, 7.1, 7.7) und `ui-ux-konzept.md` eingearbeitet.

## B. Vom Datenmodell zur Website (weiterhin Konzept)

- [x] B1. Zugang der Lehrkräfte geklärt (17.12.2026): Standardweg ist eine erweiterbare OpenID-Connect-Anbindung (OIDC, z. B. Keycloak als erster Provider, offen für weitere Provider) für eigenes Personenblatt und freiwillige Selbstauskunft (mit besonders geschütztem Zugriff für Schulleitungssichten), während Fachschaftsvorschläge über Formulare und Import laufen. Datenschutz-Prüfung dazu bleibt Teil von D.
- [x] B2. Seitenplan und Usability-Konzept erstellt (17.12.2026): `ui-ux-konzept.md` (5 Arbeitsräume für die Schulleitung, reduzierter Einstieg für Lehrkräfte und Sekretariat, Zuordnung aller 26 Sichten) samt interaktiven Wireframe-Mockups in `ui-ux-mockups.html`.
- [x] B3. Ablauf des SVWS-SQLite-Imports und sichere Exportwege im Einzelnen ausgearbeitet (17.12.2026): `svws-import-export.md` (8-Schritt-Lesereihenfolge, Deduplizierung von `SchuelerLeistungsdaten`, Prüfliste, Summenprobe, Prüfung aller SVWS-Importformate, Verbot des SQLite-Rückspielens, sichere Exporte als Übergabeliste und Untis `GPU002.txt` → `GPU001.txt`).
- [x] B4. Erfundener Datensatz einer ganzen Schule erstellt und geprüft (17.12.2026): `musterschule/` („Muster-Gymnasium Nordrhein“, 4–5-zügig, 78 Lehrkräfte + 6 nichtlehrende Beschäftigte, 20 Fächer, 105 Aufgaben inkl. 66 GVP-Aufgaben nach BASS 21-02 Nr. 7, 3.751 Datensätze über alle 22 Tabellen, eingebaute Integritäts-, Summen- und Lückenproben, optionaler SQLite-Export).
- [ ] B5. Umsetzungsplan: Technik, Betrieb, Ausbaustufen nach Abschnitt 7.8. Erst danach Programmierung. Dann ist auch eine Lizenz für den Code festzulegen.

## C. Kurzfassung

- [ ] C1. Kurzfassung nach A3 noch einmal auf eine Seite kürzen. Sie hat rund 700 Wörter.

## D. Zurückgestellt

- Datenschutz und Beteiligung: Abschnitt 6.4 des Hauptentwurfs ist die Fragenliste für die Datenschutzbeauftragte und den Lehrerrat. Wieder aufnehmen vor dem ersten Einsatz mit echten Daten. Bis dahin bleiben im Konzept ausgeschaltet: die Vorbelegung des Abgangs aus dem Geburtsdatum und der Planungshinweis aus der Probezeit.
- Rückmeldung an das SVWS-Projekt mit den Erweiterungswünschen (Abschnitt 7.9).

## Bekannte Lücken in der Prüfung

- Das aktualisierte Datenmodell-Diagramm (`gesamtwerkzeug-datenmodell.html`) hat noch niemand im Browser gerendert gesehen.
- ASR A2.2 (Brandschutzhelfer): nur von einem Recherche-Agenten gelesen, eine Gegenprobe gelang nicht.
- §§ 69 und 70 StrlSchG: nur als Zitat in der RISU-NRW gelesen.
- Datenschutz-Grundverordnung und § 50 BeamtStG: ohne Nachlesen genannt.
- Ob Untis eine direkt aus Fachwerk erzeugte `GPU002.txt` ohne Nacharbeit einliest und welche Spalten dort Pflicht sind: an einer realen Untis-Installation zu prüfen (das CSV-Format selbst ist in `UntisGPU002.java` belegt).
- Ob der SchILD-NRW-3-Client über die Schnittstelle NRW (`Kurse.dat`) gezielt ohne Überschreiben von Schülerdaten importieren kann: nicht geprüft.
- Der externe Notenmanager des SVWS als Muster für eine vorgelagerte Eingabeseite: am Quelltext ist nur das Vorhandensein geprüft.
- Alle Aufwände in Abschnitt 7.3 sind geschätzt.
- Der SVWS wurde nur als Quelltext gelesen (Stand 2. November 2026), nicht an einer laufenden Installation.
