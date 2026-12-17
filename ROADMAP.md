# Roadmap

Stand 17. Dezember 2026. Reihenfolge nach Abhängigkeit.

## A. Konzeptgrundlage absichern

- [x] A1. Die neuen Teile gegenlesen: Abschnitt 2.4, Abfrage 5, Abschnitt 7.9 und alle Stellen, die deshalb geändert wurden (erledigt am 16.12.2026; Schema- und Textkonsistenz bereinigt).
- [x] A2. Unabhängige Kritik der neuen Teile durch ein anderes Modell (erledigt am 16.12.2026). Varianten-Kopie, Trennung von Planstand und Prognoseszenario sowie SVWS-SQLite-Sicherung als Standardweg eingearbeitet.
- [x] A2b. Verbleibende Punkte aus A2 eingearbeitet (4. Fassung, 16.12.2026): Praxisfälle im UV-Baustein 2.4 (Fachrahmen-Toleranz/Stufe, Klassenleitungen im Abgleich, Epochen-Jahrespaar, Kooperationskurse, optionaler Schienen-Hinweis, Formular-Import für Fachschaftsvorschläge ohne eigenes Schreibrecht), verfeinerte Hochrechnung (`uebergangsannahme`, Ganzkurs-Korridor) und eigenes SVWS-kompatibles UV-Modell mit austauschbarem Adapter.
- [x] A3. Die Annahmen in den Abschnitten 2.4, 7.3, 7.5 und 7.9 an der Schulpraxis geprüft und verallgemeinert eingearbeitet (17.12.2026: beliebige Schulgröße, Standard ohne Vorab-Fachrahmen, vorbelegte Lerngruppen für Kontinuität, Trennung von Fachschaftsvorlage und Selbstauskunft, UV-Aufwand samt Stundenplan-Rückkopplung, Keycloak-Zugangsweg). Der konkrete Umfang des Geschäftsverteilungsplans wird noch mit A4 geprüft.

- [x] A4. Ziel 6 (Pflichten und Fristen im Blick behalten) an einem vollständigen Geschäftsverteilungsplan sowie am Wortlaut von BASS 21-02 Nr. 5 und Nr. 7 geprüft (17.12.2026): Pflichtfunktionen, schriftliche Bestellungen, ablaufende Personen-Nachweise, Wahlperioden, Befristungen, `NN`-Ausschreibungsdaten und jährliche GVP-Prüfung lohnen sich klar; laufendes operatives Termin- und Prozesscontrolling bleibt im Schulkalender. Verallgemeinert in Hauptentwurf (2.2, 7.1, 7.7) und `ui-ux-konzept.md` eingearbeitet.

## B. Vom Datenmodell zur Website (weiterhin Konzept)

- [x] B1. Zugang der Lehrkräfte und Netzarchitektur geklärt (17.12.2026, im Review vor B5 geschärft): **Geteilte Architektur** (Kern abgeschirmt im Verwaltungsnetz, schlanker Eingabeteil für Lehrkräfte außerhalb nach dem Muster des externen Notenmanagers mit verschlüsseltem Paketaustausch) kombiniert mit einer erweiterbaren **OpenID-Connect-Anbindung (OIDC)** (z. B. Keycloak als erster Provider). Fachschaftsvorschläge laufen über Formulare und Import. Betreiber/Hosting werden in B5 geklärt, Datenschutz bleibt Teil von D.
- [x] B2. Seitenplan und Usability-Konzept erstellt (17.12.2026): `ui-ux-konzept.md` (5 Arbeitsräume für die Schulleitung, reduzierter Einstieg für Lehrkräfte und Sekretariat, Zuordnung aller 26 Sichten) samt interaktiven Wireframe-Mockups in `ui-ux-mockups.html` *(Mockups noch Stand vor A4/Review, Angleichung zu Beginn von B5)*.
- [x] B3. Ablauf des SVWS-SQLite-Imports und sichere Exportwege im Einzelnen ausgearbeitet und im Review vor B5 berichtigt (17.12.2026): `svws-import-export.md` (**zweistufiger Import über lokalen Extraktor** ohne Schüler-Einzeldaten und ohne `Credentials`/`Benutzer`, 8-Schritt-Lesereihenfolge, vollständige Zuordnungstabelle der Mehr-/Minderleistungen 100–380, Deduplizierung von `SchuelerLeistungsdaten`, Prüfliste, Summenprobe gegen Detailtabellen, Verbot des SQLite-Rückspielens; getrennte Ausgaben: **Weg 1** strukturierte Übergabeliste + Rückkontroll-Import als einziger sicherer Rückweg in SVWS-Verwaltungsdaten ohne API, **Weg 2** Untis `GPU002.txt` rein als Übergabe an die Stundenplanung).
- [x] B4. Erfundener Datensatz einer ganzen Schule erstellt, im Review vor B5 bereinigt und geprüft (17.12.2026): `musterschule/` (4–5-zügiges fiktives Gymnasium, 78 Lehrkräfte + 6 nichtlehrende Beschäftigte, 20 Fächer, alle 22 Tabellen, inkl. Variante, Vorjahresbezug, Halbjahres-Paarung, strengerer Integritäts-, Summen- und Lückenproben sowie optionalem SQLite-Export mit DDL).
- [x] B5. Umsetzungsplan erstellt und technische Rahmenbedingungen festgelegt (17.12.2026): `umsetzungsplan.md` (3-Bausteine-Architektur mit Kern im Verwaltungsnetz, lokalem SVWS-Extraktor und ausgelagertem OIDC-Eingabeteil; **Next.js + React + TypeScript + Tailwind CSS + Drizzle ORM + SQLite + Auth.js (OIDC) + Zod + Vitest**, Ziel-Betriebsmodell **H2 schulnaher Eigenbetrieb**, Code-Lizenz **EUPL-1.2** + BSD-3-Kataloge, maschinenlesbare Schemabeschreibung inkl. externer Schlüssel und Ziel-6-Tabellen, verbindlicher Algorithmus Ganzkurs-Korridor, Ausbaustufen 0–4 nach Abschnitt 7.8, Querschnittsthemen). Programmierung von Stufe 0 beginnt erst auf ausdrücklichen Auftrag.

## C. Kurzfassung

- [x] C1. Kurzfassung wieder straff auf eine Seite gekürzt und auf den aktuellen Stand gebracht (17.12.2026; rund 500 Wörter, alle Hauptpunkte inkl. GVP, lokalem Extraktor und geteilter Architektur enthalten).

## D. Zurückgestellt und für späteres Review vorgemerkt

- **Rückweg in die SVWS-Verwaltungsdaten (für späteres Review vorgemerkt):** Die manuelle Übertragung über die Übergabeliste (Weg 1) samt Rückkontroll-Import ist zwar sicher, aber im Komfort noch nicht zufriedenstellend. Sobald Zugang zu realen Installationen besteht oder SVWS/SchILD neue Importwege anbieten, erneut prüfen (z. B. SchILD-NRW-3 `Kurse.dat`, direkter REST-`PATCH`-Adapter, künftiger SVWS-UV-JSON-Import).
- **Betreiber und Hosting** für Kern (Verwaltungsnetz) und ausgelagerten OIDC-Eingabeteil (Schule vs. Schulträger).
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
