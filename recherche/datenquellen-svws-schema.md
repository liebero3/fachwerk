# Datenquellen im SVWS-Server: Auswertung des Datenbankschemas

Quelle: Quelltext des SVWS-Servers in einer lokalen Kopie (Modul `svws-db`, Tabellendefinitionen), lokaler Stand vom 2. November 2026. Gelesen wurden nur Tabellen- und Spaltennamen, keine Schuldaten. SchILD-NRW 3 und der SVWS-Webclient greifen laut Ministerium auf denselben Datenbestand zu. Ob eine Schule die Tabellen tatsächlich füllt, zeigt erst ein Blick in ihr eigenes System.

## Was unser Modell aus dem SVWS beziehen kann

| Tabelle im Hauptentwurf | Tabelle im SVWS | Spalten (Auswahl) | Anmerkung |
| --- | --- | --- | --- |
| `person` | `K_Lehrer` | `Kuerzel`, `Nachname`, `Vorname`, `PersonTyp`, `Geburtsdatum`, `Amtsbezeichnung`, `DatumZugang`, `GrundZugang`, `DatumAbgang`, `GrundAbgang` | `PersonTyp` umfasst auch Sekretariat und sonstiges Personal. Ein voraussichtliches Abgangsdatum gibt es nicht, nur das tatsächliche. |
| `kapazitaet` | `LehrerAbschnittsdaten` | `Schuljahresabschnitts_ID`, `Rechtsverhaeltnis`, `Beschaeftigungsart`, `Einsatzstatus`, `StammschulNr`, `PflichtstdSoll`, `UnterrichtsStd`, `MehrleistungStd`, `EntlastungStd`, `AnrechnungStd`, `RestStd` | Wird je Schuljahresabschnitt geführt, also je Halbjahr. |
| `kapazitaet.ermaessigung_std` | `LehrerEntlastung` | `Abschnitt_ID`, `EntlastungsgrundKrz`, `EntlastungStd` | Der Grund (Alter, Schwerbehinderung, Erkrankung) steht hier. Unser Modell übernimmt bewusst nur die Summe. |
| `kapazitaet` (Mehrarbeit, Blockmodell) | `LehrerMehrleistung` | `Abschnitt_ID`, `MehrleistungsgrundKrz`, `MehrleistungStd` | |
| `einsatz.anrechnungsstunden` | `LehrerAnrechnung` | `Abschnitt_ID`, `AnrechnungsgrundKrz`, `AnrechnungStd` | Grund nach amtlichem Schlüssel, siehe `asd-schluessel-lehrkraefte.md`. Ein Grund kann mehrere Aufgaben bündeln. |
| `person_qualifikation` (formal) | `LehrerLehramt`, `LehrerLehramtLehrbef`, `LehrerLehramtFachr` | `LehramtKrz`, `LehrbefKrz`, `FachrKrz`, jeweils mit Anerkennung | Keine Zertifikate, keine Ablaufdaten. Berichtigung vom 16. Dezember 2026: Diese drei Tabellen sind im Schema als veraltet markiert. Aktuell sind `LehrerPersonaldatenLehramt` und `LehrerPersonaldatenLehramtLehrbefaehigung`, jeweils mit der Art der Anerkennung (1 Lehramtsprüfung, 2 Unterrichtserlaubnis, 3 mehrjähriger Unterricht ohne Prüfung und Erlaubnis, 9 Sonstige). |
| `aufgabe` (Funktionen) | `K_Schulfunktionen` | `Bezeichnung`, `Sortierung`, `Sichtbar` | Frei definierbarer schulinterner Katalog, nur mit Bezeichnung. Herkunft, Voraussetzung und Soll fehlen. |
| `einsatz` (Funktionen) | `LehrerFunktionen` | `Lehrer_ID`, `Abschnitt_ID`, `Funktion_ID` | Zuordnung je Lehrkraft und Halbjahr, ohne Rolle und ohne Stunden. |
| `einsatz` (Klassenleitung) | `KlassenLehrer` | `Klassen_ID`, `Lehrer_ID`, `Reihenfolge` | |
| `einsatz` (Oberstufenberatung) | `Gost_Jahrgang_Beratungslehrer` | | |
| `einsatz` (Unterricht) | `Kurse`, `KursLehrer`, `SchuelerLeistungsdaten` | `Fach_ID`, `Jahrgang_ID`, `WochenStd`, `Lehrer_ID`, `Fachlehrer_ID`, `Wochenstunden` | Liegt je Lerngruppe vor und muss auf Fach und Stufe summiert werden. |

## Das Modul Unterrichtsverteilung im SVWS (im Aufbau)

Die Tabellen mit dem Präfix `UV_` bilden eine eigene Unterrichtsverteilung ab. Laut Versionsgeschichte entstand die erste Oberfläche im September 2026 und ist als unfertig markiert.

| Tabelle | Inhalt | Entsprechung im Hauptentwurf |
| --- | --- | --- |
| `UV_Planungsabschnitte` | `Schuljahr`, `Aktiv`, `GueltigVon`, `GueltigBis`, `Beschreibung` | `planstand` einschließlich Varianten |
| `UV_Stundentafeln`, `UV_Stundentafeln_Faecher` | Wochenstunden je Jahrgang und Fach | `bedarf` für Pflichtunterricht |
| `UV_Lerngruppen` | `Wochenstunden`, `WochenstundenUnterrichtet` je Klasse oder Kurs und Fach | Soll und Ist je Lerngruppe |
| `UV_Lerngruppen_Lehrer` | `Wochenstunden`, `WochenstundenAngerechnet` | `einsatz` für Unterricht |
| `UV_LehrerPflichtstundensoll`, `UV_LehrerAnrechnungsstunden` | mit Gültigkeitszeitraum | `kapazitaet` |
| `UV_LehrerUnterrichtsfaecher` | `Fach_ID`, `IstSek1`, `IstSek2` | Lehrbefähigung je Stufe |

Folgerung: Den Unterrichtsteil (Stundentafel, Lerngruppen, Planungsabschnitte) sollte unser Werkzeug nicht nachbauen. Es bezieht ihn, auf Fach und Stufe summiert, aus dem SVWS, sobald das Modul nutzbar ist, und bis dahin aus `Kurse` und `KursLehrer`.

## Was im SVWS fehlt und von Hand gepflegt werden muss

- Soll je Funktion (Zahl der Personen, Vertretung), Voraussetzungen und Herkunft einer Aufgabe
- Bezug einer Aufgabe zum Schulprogramm
- Zertifikate und Pflichtnachweise mit Ablaufdatum (Rettungsfähigkeit, Erste Hilfe, Fachkunden)
- voraussichtliches Abgangsdatum und dessen Sicherheit
- Wünsche und Vereinbarungen
- Stunden, die eine Lehrkraft an einer anderen Schule leistet (es gibt nur Einsatzstatus und Stammschulnummer)
- schuleigene Stundentafel und Zahl der Züge künftiger Jahrgänge, solange das Modul Unterrichtsverteilung nicht nutzbar ist

## Nachtrag vom 16. Dezember 2026: Randfälle der Kapazität und künftiges Soll

| Frage | Fundstelle im SVWS | Befund |
| --- | --- | --- |
| Lehrkräfte an mehreren Schulen | `LehrerAbschnittsdaten.Einsatzstatus`, `StammschulNr`; Schlüssel `LehrerEinsatzstatus.json` | Drei Werte: „Stammschule, nur hier tätig“, „Stammschule, ganz oder teilweise auch an anderen Schulen tätig“ (A), „nicht Stammschule, aber auch hier tätig“ (B). Kein Feld für die Stunden an der anderen Schule. |
| Vorbereitungsdienst | `Rechtsverhaeltnis` „W = Beamte auf Widerruf (LAA)“, `Beschaeftigungsart` „WT“ und „WV“ | Je Halbjahr in `LehrerAbschnittsdaten` geführt. |
| Nichtlehrendes Personal | `K_Lehrer.PersonTyp`, Katalog `PersonalTyp` | Werte: Lehrkraft, Sekretär/Sekretärin, angestelltes Personal ohne Identnummer, externe Lehrkraft (abgeordnet oder Kooperation), sonstiges Personal. |
| Klassen je Jahrgang | `Klassen` (`Schuljahresabschnitts_ID`, `Jahrgang_ID`) | Züge und Schülerzahl des laufenden Halbjahrs lassen sich auszählen. |
| Künftige Jahrgänge | `UV_Planungsabschnitte_Schueler` (`Planungsabschnitt_ID`, `Schueler_ID`, `Jahrgang_ID`, `Klasse_ID`), `UV_Klassen` | Erst mit dem Modul Unterrichtsverteilung. |
| Stundentafel | `UV_Stundentafeln` (je Jahrgang, mit Gültigkeit), `UV_Stundentafeln_Faecher` (`Abschnitt`, `Fach_ID`, `Wochenstunden`, `DavonErgaenzungsstunden`) | Entspricht der Tabelle `stundentafel` des Hauptentwurfs. |
| Kurse der Oberstufe | `Gost_Schueler_Fachwahlen`, `Gost_Jahrgang_Fachwahlen`, `Gost_Blockung_Kurse` | Fachwahlen und Kursplanung je Abiturjahrgang. |
| Schnittstelle | Modul `svws-openapi`; Benutzerkompetenz „Lehrerdaten ansehen“ | Lesender Zugriff auf Lehrerdaten über die REST-Schnittstelle ist vorgesehen. Für die Unterrichtsverteilung gibt es eigene Endpunkte; welches Recht sie verlangen, wurde nicht geprüft. Lizenz des Quelltexts: BSD 3-Clause. |

## Nachtrag vom 16. Dezember 2026 (zweiter): Modul Unterrichtsverteilung, Untis, Notenmanager

Gelesen am Quelltext des SVWS-Servers, Stand 2. November 2026 (Commit `199f861f5`). Nur Schema und Schnittstelle, keine laufende Installation.

| Frage | Fundstelle im SVWS | Befund |
| --- | --- | --- |
| Lerngruppen | `UV_Lerngruppen` | Je Planungsabschnitt: Klasse, Fach, Kurs, vorgesehene Wochenstunden, tatsächlich unterrichtete Wochenstunden, Kooperationsschule. |
| Zuordnung der Lehrkräfte | `UV_Lerngruppen_Lehrer` | Lerngruppe, Lehrkraft, Reihenfolge (Hauptlehrkraft 1, Zusatzkraft 2), Wochenstunden und deputatswirksame Wochenstunden. |
| Weitere Tabellen des Moduls | `UV_Planungsabschnitte`, `UV_Klassen`, `UV_Kurse`, `UV_Faecher`, `UV_Lehrer`, `UV_LehrerPflichtstundensoll`, `UV_LehrerAnrechnungsstunden`, `UV_LehrerUnterrichtsfaecher`, `UV_Schienen`, `UV_Schuelergruppen`, `UV_Stundentafeln`, `UV_Unterrichte`, `UV_Zeitraster`, `UV_StundenplanErgebnisse` und weitere | Das Modul reicht von der Stundentafel über Lerngruppen und Schienen bis zum Stundenplanergebnis. |
| Was dem Modul fehlt | Durchsicht aller `UV_`-Tabellen | Keine Tabelle für Einsatzwünsche, keinen Rahmen je Lehrkraft und Fach, keinen Vorschlag einer Fachschaft. Die Tabelle `Fachgruppen` ist ein amtlicher Katalog von Fächergruppen und hat mit Fachschaften nichts zu tun. |
| Schnittstelle | `svws-openapi`, `APIUnterrichtsverteilung.java`, Basispfad `/db/{schema}/unterrichtsverteilung` | 4 lesende, 50 anlegende, 37 ändernde und 47 löschende Endpunkte, darunter `/lerngruppen/create`, `/lerngruppen/create/from/klassen`, `/lerngruppen/lehrer/create/multiple`, `/lerngruppen/lehrer/patch/multiple`. |
| Rechte | `BenutzerKompetenz` Nr. 105 bis 108 | „Unterrichtsverteilung ansehen“, „Planung der Unterrichtsverteilung ansehen“, „Unterrichtsverteilung ändern (allgemein)“ und „(funktionsbezogen)“. Das funktionsbezogene Recht ist für Abteilungs-, Stufen- oder Klassenleitungen beschrieben. |
| Untis | `DataUntis.java`, `svws-core/.../untis/` | Einlesen: Stundenplan (GPU001), GPU005, Räume. Ausgeben: GPU003, GPU004, GPU006, GPU010, GPU015, GPU017, GPU019 und Blockungsergebnisse. Die Unterrichtsdatei GPU002 wird nur als Eingabe für drei dieser Exporte gelesen. Einen Export der Unterrichtsverteilung (GPU002) enthält `DataUntis.java` nicht. Andere Stellen des Quelltexts wurden dafür nicht durchsucht. |
| Notenmanager | `svws-webclient/enmserver`, `APIENM.java` | Ein eigener kleiner Server für die Noteneingabe. Die README lautet „Doku folgt…“. Dass er außerhalb des Verwaltungsnetzes steht und nur die nötigen Daten erhält, ist Vorwissen und am Quelltext nicht geprüft. |

## Nachtrag vom 17. Dezember 2026: Alle Import- und Exportformate im SVWS (für B3)

Gelesen am Quelltext des SVWS-Servers (Stand 2. November 2026, Commit `199f861f5`). Nur Endpunkt-, DTO- und Tabellendefinitionen, keine Schuldaten.

| Thema | Fundstelle im SVWS | Befund |
| --- | --- | --- |
| SQLite-Export und -Import | `APIDatabase.java` (`/export/sqlite`, `/import/sqlite`), `DataSQLite.java` | `exportSQLite`/`exportZip` exportiert das vollständige Schema aller Tabellen mit `setImportExport(true)` (einschließlich klassischer Tabellen, `UV_*` sowie `Credentials` und `Benutzer`; `Schema_Status` steht trotz `setImportExport(false)` ebenfalls in der Datei). `importSQLite` überschreibt beim Einlesen das **gesamte** Zielschema (Kommentar Z. 197–198: „geht der ursprüngliche Inhalt des Ziel-Schemas verloren“). Ein Rückspielen über SQLite scheidet damit als zu gefährlich aus. |
| Schema-Revision | `Tabelle_Schema_Status.java` (`Revision`, `IsTainted`) | Ermöglicht beim SQLite-Import die automatische Prüfung auf Mindest-Revision (ab Rev. 45 für `LehrerPersonaldatenLehramt*`). |
| Schülerstatus „Aktiv“ | `Tabelle_Schueler.java` (`Status`, `Geloescht`), `SchuelerStatus.json` | Schlüssel `2` = „Aktiv“ (der SVWS zählt `2`, `3` und `6` als aktiv); `Schueler.Status` bildet den **heutigen** Stand ab, nicht den eines vergangenen Abschnitts. `Geloescht` kann `NULL` sein (`COALESCE(Geloescht, '-') <> '+'`). |
| Alle Datei-Importe im SVWS-Server | `APIDatenaustausch.java`, `APIENM.java`, `APIGost.java`, `APIUnterrichtsverteilung.java`, `APIDatabase.java` | Vorhandene Datei-Importe: Untis Stundenplan `GPU001` (`/untis/import/gpu001/...` – legt nur einen neuen, inaktiven Stundenplan in `Stundenplan_*` an, ändert weder `Kurse` noch `KursLehrer` oder `SchuelerLeistungsdaten`), Untis Räume `GPU005`, Kurs42-Räume, Kurs42-Blockung `.zip`, LuPO `.mdb`, Gost-Laufbahnplanung JSON v2, ENM Noten JSON v1/v2 sowie komplette Datenbank-Migrationen (MDB/MariaDB/MySQL/MSSQL). **Kein Datei-Import für eine reine Unterrichtsverteilung in den Verwaltungsdaten vorhanden.** |
| UV-Export v1 | `APIUnterrichtsverteilung.java` (`GET /v1/export`), `UVv1Export.java` | Versionierter JSON-Export der UV (`uvExportRevision = 1`, `grunddaten`, `planungsabschnitte`). Ein Gegenstück `POST /v1/import` existiert im gelesenen Stand nicht. |
| Untis `GPU002` (Korrektur) | `APIDatenaustausch.java` (`/untis/export/blockung/...`), `UntisGPU002.java` | `UntisGPU002.java` dokumentiert das vollständige CSV-Spaltenformat der Untis-Unterrichtsdatei `GPU002.txt` (u. a. `idUnterricht`, ganzzahlige `long`-Stundenfelder `wochenstunden`, `klasseKuerzel`, `lehrerKuerzel`, `fachKuerzel`, `datumVon`/`datumBis` als `JJJJMMTT`). Ein Blockungsexport (`exportUntisBlockungsergebnisse`) existiert im SVWS für die Oberstufe; ein `GPU002`-Import in den SVWS existiert nicht. |
| SchILD-CSV / Schnittstelle NRW | `APISchild.java` (`/export/csv`) | Liefert nur den SchILD-3-Konfigurationskatalog für CSV-Exporte, keinen `.dat`-Import. Die klassische Schnittstelle NRW (`Kurse.dat` usw.) ist eine Client-Funktion in SchILD-NRW 3 und wurde nicht am SchILD-Client-Quelltext geprüft. |
