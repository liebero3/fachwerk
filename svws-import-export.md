# Fachwerk: SVWS-Import über lokalen Extraktor und sichere Exportwege (B3)

**Status:** Konzeptspezifikation zu Roadmap-Schritt B3 (bereinigt nach unabhängigem Review vor B5), Stand 17. Dezember 2026.  
**Quellenlage:** Alle SVWS-Tabellen-, Spalten- und Endpunktnamen wurden am Quelltext des SVWS-Servers geprüft (lokaler Stand 2. November 2026, Commit `199f861f5`, ausschließlich Tabellendefinitionen und Schnittstellenklassen, keine Schuldaten; Einzelbelege in `recherche/datenquellen-svws-schema.md` und `recherche/asd-schluessel-lehrkraefte.md`). Nicht an einer laufenden SVWS- oder Untis-Installation getestet; offene Prüfstellen sind ausdrücklich markiert.

---

## 1. Sicherheitsgrundsatz: Zweistufiger rein lesender Import, niemals zurückspielen

Standard-Importweg für Fachwerk ist das **zweistufige, rein lesende** Auslesen einer aus dem SVWS-Server exportierten **SQLite-Sicherung** (`.sqlite` oder `.zip`, im SVWS regulär über `DataSQLite.exportSQLite` / `exportZip` mit Admin-Kompetenz `DATENBANK_SQLITE_EXPORT` erzeugt). Das funktioniert unabhängig von Citrix- oder Rechenzentrums-Kapselung ohne direkte Netzfreigabe zum SVWS-Server.

Dabei gelten drei strikte Regeln:

1. **Zweistufiger Import über lokalen Extraktor (Datensparsamkeit durch Technik):** Eine vollständige SVWS-SQLite-Sicherung enthält alle Schüler-, Leistungs- und Zeugnisdaten sowie die Tabellen `Credentials` und `Benutzer` (Passwort-Hashes), weil diese im SVWS mit `setImportExport(true)` markiert sind. Deshalb wird **nie die gesamte SQLite-Sicherung in Fachwerk hochgeladen** (die Upload-Oberfläche weist rohe `.sqlite`-/`SQLite format 3`-Dateien bereits im Browser per Magic-Bytes-Prüfung ab). Stattdessen läuft dort, wo die Sicherung entsteht, ein kleiner **lokaler Extraktor** (`read-only`) – architektonisch mit austauschbarem SQLite-Adapter, sodass er sowohl per **CLI (`node:sqlite`)** als auch **rein lokal im Browser (SQLite-WASM)** ohne Installation auf gehärteten Windows-/Citrix-Arbeitsplätzen laufen kann:
   - Er prüft die tatsächlich vorhandenen Tabellen und Spalten (Schema-Fähigkeitsprüfung statt starrer Revisions-Sperre) sowie `Schema_Status` und bricht bei fehlenden Pflichtspalten mit klarer Meldung ab.
   - Er liest `Credentials`, `Benutzer` und sensible Schüler-Einzeldaten **nie**.
   - Er ordnet die amtlichen Mehr-/Minderleistungs-Schlüssel (100–380) bereits **im Extraktor** den Summenfeldern zu, sodass keine Einzelgründe das Importpaket erreichen.
   - Er führt die Jahrgangs-Zählung und die Deduplizierung von `SchuelerLeistungsdaten` (Abschnitt 4) bereits lokal durch und gibt Schülerdaten ausschließlich als aggregierte Zahlen je Klasse, Kurs und Fach aus.
   - Er bietet zusätzlich einen **Diagnosemodus ohne Personenbezug** (nur Tabellen-, Revisions-, Summen- und Datenqualitäts-Zählung), um vor der rechtlichen Freigabe die Datenlage einer Schule gefahrlos zu prüfen.
   - Er erzeugt ein schmales, mit Prüfsumme versehenes **Importpaket (`fachwerk-import.v1.json`)** (nur die unten gelisteten aggregierten Felder); ausschließlich dieses Paket wird in Fachwerk hochgeladen.
2. **Keine stillschweigenden Überschreibungen:** Fachwerk prüft das Importpaket zuerst gegen den aktuellen Bestand (Prüfliste, Abschnitt 5), bevor Änderungen übernommen werden.
3. **Kein Rückspielen einer SQLite-Datei in den SVWS:** `DataSQLite.importSQLite` im SVWS überschreibt beim Import das **vollständige** Schul-Datenbankschema (Kommentar Z. 197–198: „geht der ursprüngliche Inhalt des Ziel-Schemas verloren“). Ein Zurückschreiben über SQLite ist deshalb zu gefährlich und **ausdrücklich ausgeschlossen**.

---

## 2. Prüfung der Importformate im SVWS-Server

Um die tatsächlichen Rückwege in die Schulverwaltung und Stundenplanung sauber zu trennen, wurden die Import- und Export-Endpunkte im SVWS-Quelltext (`svws-openapi`, `svws-db-utils/data/datenaustausch`, `svws-core/base`) gesichtet:

| Format / Endpunkt im SVWS | Quelle im Quelltext | Was es importiert bzw. verändert | Eignung für Fachwerk → SVWS |
| --- | --- | --- | --- |
| **SQLite-Sicherung** (`POST /import/sqlite`) | `APIDatabase.java`, `DataSQLite.java` | Überschreibt das gesamte SVWS-Schema. | **Ungeeignet / verboten** (Datenverlustgefahr). |
| **Datenbank-Migrationen** (MDB, MariaDB, MySQL, MSSQL) | `APIDatabase.java` | Vollmigration eines kompletten Schemas. | **Ungeeignet** (kein laufender Rückweg). |
| **Untis Stundenplan `GPU001.txt`** (`POST /datenaustausch/untis/import/gpu001/...`) | `APIDatenaustausch.java`, `DataUntis.java` | Legt ausschließlich einen neuen, **inaktiven Stundenplan** (`Stundenplan_*`) an. **Ändert weder `Kurse` noch `KursLehrer`, `KlassenLehrer` oder `SchuelerLeistungsdaten.Fachlehrer_ID`!** Setzt vorhandene Klassen/Kurse/Lehrkräfte voraus. | **Kein Rückweg in SVWS-Verwaltungsdaten** (Noten/Zeugnisse/Statistik); liefert nur den Stundenplan. |
| **Untis Unterrichte `GPU002.txt`** | `DataUntis.java`, `UntisGPU002.java` | **Kein Import im SVWS vorhanden** (nur als Export aus der Blockung bzw. als Eingabe für andere Untis-Exporte). | **Nur Übergabe Fachwerk → Untis** (Stundenplanung). |
| **Untis Räume `GPU005.txt`** & **Kurs42 Räume** | `APIDatenaustausch.java`, `DataUntis.java`, `DataKurs42.java` | Nur Raumkatalog. | Nicht relevant für die UV. |
| **Kurs42-Blockung `.zip`** (`POST /datenaustausch/gost/kurs42/import/zip`) | `APIDatenaustausch.java`, `DataKurs42.java` | Nur Oberstufen-Kursblockungen aus Kurs42. | Zu eng (keine Sek I, keine allgemeine UV). |
| **LuPO `.mdb` / Laufbahnplanung JSON v2** | `APIDatenaustausch.java`, `APIGost.java` | Nur Schüler-Fachwahlen der Oberstufe. | Nicht relevant für die UV. |
| **ENM Noten JSON v1/v2** | `APIENM.java` | Nur Noten-/Leistungsdaten aus dem Externen Notenmanager. | Nicht relevant für die UV. |
| **SVWS-UV JSON v1** (`GET /unterrichtsverteilung/v1/export`) | `APIUnterrichtsverteilung.java`, `UVv1Export.java` | **Bisher nur Export** (kein `POST /v1/import` vorhanden). | **Noch nicht als Datei-Import nutzbar**. |
| **SVWS-REST-Einzelendpunkte (`PATCH`)** (`PATCH /kurse/{id}`, `PATCH /schueler/leistungsdaten/{id}`, `/unterrichtsverteilung/...`) | `APIKurse.java`, `APISchueler.java`, `APIUnterrichtsverteilung.java` | Gezieltes Ändern einzelner Kurse, Leistungsdaten und UV-Datensätze über REST. | **Einzige echte Schreibwege in die Verwaltungsdaten**, aber nur perspektivisch (erfordern direkten API-Zugang ohne Citrix-Kapselung). |
| **SchILD-NRW 3 „Schnittstelle NRW“** (`.dat`-Textdateien, z. B. `Kurse.dat`) | *(Client-Funktion in SchILD-NRW 3, nicht im SVWS-Server-Quelltext geprüft)* | Klassischer Textimport im SchILD-Client. | **Offener Prüfpunkt** an einer realen SchILD-NRW-3-Installation (nur sinnvoll, falls ohne Risiko für Schülerdaten nutzbar). |

**Folgerung:** Im SVWS-Server existiert (Stand 2. November 2026) **kein sicherer Datei-Import für die Unterrichtsverteilung in den Verwaltungsdaten**. Auch der Weg über Untis (`GPU002.txt` → Untis → `GPU001.txt`) füllt im SVWS nur die Stundenplantabellen und ändert keine Kurse, Kurs- oder Fachlehrkräfte. Der einzige sichere Rückweg in die SVWS-Verwaltungsdaten ohne direkten API-Zugang ist daher **Weg 1: strukturierte Übergabeliste + automatischer Rückkontroll-Import** (Abschnitt 6). *(Da die manuelle Übertragung unbefriedigend bleibt, ist das Thema Rückweg ausdrücklich für ein späteres Review vorgemerkt.)*

---

## 3. Ablauf des Extraktors und Imports (Vorprüfung und 8 Leseschritte)

Alle unten genutzten fachlichen Tabellen tragen im Quelltext `setImportExport(true)` und sind regulärer Bestandteil jeder SVWS-SQLite-Sicherung. Ausnahme ist `Schema_Status`: Sie ist mit `setImportExport(false)` markiert, wird aber beim SQLite-Export dennoch mitgeschrieben, sodass Schritt 0 zuverlässig greift.

### Schritt 0: Datei-, Spalten- und Abschnittsprüfung (im lokalen Extraktor)

1. Ist die Sicherung ein ZIP-Archiv (Magic Bytes `PK..`), wird die enthaltene `.sqlite`-Datei temporär entpackt (mit sicherem Aufräumen auch bei Abbruch) und strikt schreibgeschützt (`read-only` / `immutable=1`) geöffnet; in der Browser-WASM-Variante geschieht dies vollständig im Arbeitsspeicher ohne Hochladen der Rohdatei.
2. Aus `Schema_Status` werden `Revision` und `IsTainted` informativ gelesen; maßgeblich für die Kompatibilität ist die **Prüfung der tatsächlich benötigten Tabellen und Spalten** (`PRAGMA table_info`):
   - Fehlen neuere Lehramts-Tabellen (`LehrerPersonaldatenLehramt*`), wird nur nach Bestätigung auf die älteren Tabellen zurückgefallen.
   - **Profil-Erkennung:** Das optionale **UV-Profil** wird angeboten, sobald die benötigten `UV_*`-Tabellen vorhanden und tatsächlich gefüllt sind.
3. Aus `Schuljahresabschnitte` (`ID`, `Jahr`, `Abschnitt`) wird der Zielabschnitt gewählt (Vorbelegung: neuester Abschnitt mit Lehrereinsatz) und dem Ziel-`planstand` (`halbjahr`) in Fachwerk zugeordnet.
4. **Abweisungs- und Idempotenzregeln beim Upload in Fachwerk:** Ein Paket einer anderen Schulnummer oder einer unbekannten Hauptversion wird abgewiesen; bei einem Paket mit älterem Stand als dem zuletzt eingelesenen erscheint eine Warnung; ein unverändertes Paket meldet „keine Änderungen“. Vor dem Hochladen zeigt die Seite die Kopfdaten (Zählung und Diagnose) des Pakets.

### Schritte 1 bis 8: Lesereihenfolge nach Fremdschlüssel-Abhängigkeiten

Wichtiger Hinweis zur Spalte `Abschnitt_ID` im SVWS: In `LehrerEntlastung`, `LehrerMehrleistung`, `LehrerAnrechnung` und `LehrerFunktionen` verweist `Abschnitt_ID` auf **`LehrerAbschnittsdaten.ID`**; in `SchuelerLeistungsdaten` dagegen auf **`SchuelerLernabschnittsdaten.ID`**.

| Schritt | Ziel in Fachwerk | SVWS-Tabellen & genutzte Spalten | Transformationsregel & Hinweise |
| --- | --- | --- | --- |
| **1. Kataloge** | `fach`, Jahrgangszuordnung | `EigeneSchule_Faecher` (`ID`, `FachKrz`, `Bezeichnung`, `StatistikKrz`, `Sichtbar` – ohne veraltete `Fachgruppe_ID`); `EigeneSchule_Jahrgaenge` (`ID`, `InternKrz`, `ASDJahrgang`, `SekStufe`) | Fächergruppen und ASD-Kataloge werden aus dem SVWS-Projekt mitgeliefert (BSD-3-Lizenzhinweis beachten). Mehrere `FachKrz` (z. B. `F6`, `F0`) ordnen sich n:1 über `StatistikKrz` einem Fachwerk-Fach zu; die Zuordnungstabelle (`fach_extern`) bleibt für Exporte erhalten. Stufen (`Sek I`, `Sek II`) folgen aus `SekStufe`. |
| **2. Personen** | `person` | `K_Lehrer` (`ID`, `GU_ID`, `Kuerzel`, `Nachname`, `Vorname`, `PersonTyp`, `Amtsbezeichnung`, `DatumZugang`, `DatumAbgang`, `GrundAbgang`, `Sichtbar`; `Geburtsdatum` nur für `PersonTyp = 'LEHRKRAFT'` und sofern nach 6.4 freigegeben) | Abgleich primär über SVWS-`ID` / `GU_ID` (externe Zuordnungstabelle), sekundär über `Kuerzel`. Gültige `PersonTyp`-Werte im SVWS sind `LEHRKRAFT`, `SEKRETARIAT`, `PERSONAL`, `EXTERN`, `SONSTIGE` (einen Wert „Land“ gibt es nicht). Für `SEKRETARIAT`, `PERSONAL`, `EXTERN` und `SONSTIGE` wird `Geburtsdatum` nie übernommen. `abgang_voraussichtlich` und `befristet_bis` bleiben unberührt. |
| **3. Kapazität** | `kapazitaet` | `LehrerAbschnittsdaten` (`ID`, `Lehrer_ID`, `Schuljahresabschnitts_ID`, `Rechtsverhaeltnis`, `Beschaeftigungsart`, `Einsatzstatus`, `StammschulNr`, `PflichtstdSoll`); `LehrerEntlastung` (`Abschnitt_ID` → `LehrerAbschnittsdaten.ID`, `EntlastungsgrundKrz`, `EntlastungStd`); `LehrerMehrleistung` (`Abschnitt_ID` → `LehrerAbschnittsdaten.ID`, `MehrleistungsgrundKrz`, `MehrleistungStd`) | **Keine Gründe speichern!** Zuordnung aller Schlüssel 100–380 nach der verbindlichen Tabelle unten. `Einsatzstatus`-Abbildung (ASD): `*` → „nur hier tätig“, `A` → „Stammschule hier und auch anderswo tätig“, `B` → „Stammschule anderswo“. `andere_schule_std` bleibt von Hand gepflegt. `zeilenart = importiert`. |
| **4. Formale Qualifikationen** | `qualifikation`, `person_qualifikation` | `LehrerPersonaldatenLehramt` (`ID`, `Lehrer_ID`, `Lehramt_Katalog_ID`); `LehrerPersonaldatenLehramtLehrbefaehigung` (`Lehreramt_ID`, `Lehrbefaehigung_Katalog_ID`, `LehrbefaehigungAnerkennung_Katalog_ID`); optional ab REV_59 `LehrerUnterrichtsfaecher` | Katalog-IDs werden über den mitgelieferten ASD-Katalog (BSD-3) aufgelöst. Abbildung der Anerkennung: `1` → Lehrbefähigung, `2` → Unterrichtserlaubnis, `3` → Unterrichtspraxis ohne formale Befähigung, `4` („Sonstige“) → Unterrichtspraxis + Hinweis in der Prüfliste. Selbst gemeldete Kenntnisse und Pflichtnachweise mit `gueltig_bis` werden nie überschrieben. |
| **5. Jahrgangsgerüst** | `jahrgangsgeruest` | `Klassen` (`ID`, `Schuljahresabschnitts_ID`, `Jahrgang_ID`, `Klasse`, `ASDKlasse`, `VKlasse` – ohne veraltete `Sichtbar`-Spalte ab REV_39); `SchuelerLernabschnittsdaten` (`ID`, `Schueler_ID`, `Schuljahresabschnitts_ID`, `WechselNr`, `Klassen_ID`); `Schueler` (`ID`, `Status`, `Geloescht`) | Züge = Anzahl der Klassen des Abschnitts je `Jahrgang_ID` mit mindestens einer aktiven Lernabschnittszeile (in Sek II leer); `Klassen.Klasse` wird als externer Schlüssel gespeichert. Schülerzahl = `COUNT(DISTINCT Schueler_ID)` mit `WechselNr = 0`, `COALESCE(Schueler.Geloescht, '-') <> '+'`; beim aktuellen Abschnitt eingeschränkt auf aktive Statuswerte (`2`, `3`, `6`), bei vergangenen Abschnitten zählt die Existenz der nicht gelöschten Lernabschnittszeile (`Schueler.Status` beschreibt nur den *heutigen* Stand!). `grundlage = Ist`, `zeilenart = importiert`. |
| **6. Klassenleitung & Beratung** | `einsatz` | `KlassenLehrer` (`Klassen_ID`, `Lehrer_ID`, `Reihenfolge`); `Gost_Jahrgang_Beratungslehrer` (`Abi_Jahrgang`, `Lehrer_ID`) | Da `KlassenLehrer.Reihenfolge` nur eine Konvention ohne eindeutigen Index ist: `Reihenfolge = 1` → Rolle `Leitung` (bei mehreren Zeilen mit `1`: alle als `Leitung` + Prüflisten-Hinweis), `>= 2` → Rolle `Stellvertretung`; fehlt `1`, wird die kleinste Zahl als `Leitung` vorgeschlagen und in der Prüfliste markiert. `detail` = `Klassen.Klasse` bzw. Abiturjahrgang. Eigener Primärschlüssel `einsatz_id` verhindert Kollisionen bei Doppelklassenleitung oder Beratung zweier Jahrgänge. |
| **7. Unterricht (Lerngruppen, Zuteilung, Bedarf)** | `lerngruppe`, `zuteilung`, `bedarf` (`einsatz` für Unterricht als Sicht abgeleitet) | **Kurse:** `Kurse` (`ID`, `Schuljahresabschnitts_ID`, `KurzBez`, `Fach_ID`, `Jahrgang_ID`, `Jahrgaenge` [kommagetrennt], `ASDJahrgang`, `KursartAllg`, `WochenStd`, `WochenstdKL`, `Lehrer_ID`, `Schienen` [kommagetrennt], `EpochU`, `SchulNr`) + `KursLehrer` (`Kurs_ID`, `Lehrer_ID`, `Anteil`) + `Kurs_Schueler` (`Kurs_ID`, `Schueler_ID`, `LernabschnittWechselNr = 0`).<br>**Klassenverband:** `SchuelerLeistungsdaten` (lokale Deduplizierung im Extraktor, siehe Abschnitt 4).<br>**Folgejahr-Kurse (optional):** aktive `Gost_Blockung` + `Gost_Blockung_Kurse` + `Gost_Blockung_Kurslehrer` → Ziel-Planstand `Planung`, `zeilenart = geplant`. | Kurse werden strikt auf `Kurse.Schuljahresabschnitts_ID` gefiltert; `Kurse.KurzBez` dient als externer Schlüssel. `schuelerzahl` kommt aus `Kurs_Schueler` (`LernabschnittWechselNr = 0`). `EpochU` (`'+'`/`'-'`) nennt kein Halbjahr → bei `'+'` wird das importierte Halbjahr in `gilt_in` vorbelegt und in der Prüfliste markiert. Ist `Kurse.SchulNr` fremd gesetzt, markiert der Import `kooperation` als Prüffall (ob eigene Schule Gastgeber oder Gast ist). Im gültigen Plan entstehen `lerngruppe`, `zuteilung` (`ebene = Entscheidung der Schulleitung`) und `bedarf` jeweils mit `zeilenart = importiert`; `einsatz` für Unterricht wird als Sicht daraus berechnet. |
| **8. Funktionen & Anrechnungen** | `aufgabe`, `einsatz` | `K_Schulfunktionen` (`ID`, `Bezeichnung`, `Sichtbar`); `LehrerFunktionen` (`Abschnitt_ID` → `LehrerAbschnittsdaten.ID`, `Funktion_ID` – **ohne** veraltete Spalte `Lehrer_ID` ab REV_1); `LehrerAnrechnung` (`Abschnitt_ID` → `LehrerAbschnittsdaten.ID`, `AnrechnungsgrundKrz`, `AnrechnungStd`) | Die Lehrkraft zu `LehrerFunktionen` ergibt sich ausschließlich über `Abschnitt_ID` → `LehrerAbschnittsdaten.Lehrer_ID`. Aufgaben mit `fuehrende_quelle = Werkzeug` bleiben unberührt. ASD-Schlüssel `945` (nicht verplante Wochenstunden) erzeugt **keine** Aufgabe. Der Topf `anrechnung_aus` wird aus dem ASD-Schlüssel vorbelegt (z. B. Leitungszeit vs. zweckgebundene Zuweisungen vs. Anrechnungsstunden der Schule); gebündelte oder nicht eindeutige Anrechnungsgründe landen immer in der Prüfliste. |

**Optionales UV-Leseprofil (aus derselben SQLite-Sicherung):** Nutzt eine Schule das SVWS-Modul Unterrichtsverteilung und ist die Schema-Revision ausreichend (`REV_48`/`50`/`66`), können zusätzlich `UV_Stundentafeln` / `UV_Stundentafeln_Faecher`, `UV_Lerngruppen`, `UV_Lerngruppen_Lehrer` (`Wochenstunden` und `WochenstundenAngerechnet` → `deputat_stunden`) und `UV_Klassen_Lehrer` gelesen werden. Da `UV_Lerngruppen_Lehrer` auf `UV_Lehrer` verweist und `UV_Lehrer.K_Lehrer_ID` dort `NULL` sein darf, landen nicht zugeordnete UV-Lehrkräfte als Hinweis auf der Prüfliste.

### Verbindliche Zuordnungstabelle der Mehr- und Minderleistungen (ASD-Schlüssel 100 bis 380)

Quelle der amtlichen Schlüssel: `recherche/asd-schluessel-lehrkraefte.md`. Jeder Schlüssel geht in genau ein Zielfeld ein, der Einzelgrund wird nicht gespeichert. Nicht gelistete oder neue Schlüssel landen auf der Prüfliste.

| Katalog im SVWS | Schlüssel | Amtliche Bedeutung (gekürzt) | Zielfeld in `kapazitaet` | Fortschreibung ins Folgehalbjahr | Besonderheit / Epochen-Regel |
| --- | ---: | --- | --- | --- | --- |
| `LehrerMehrleistung` | **100** | Ansparphase Teilzeit im Blockmodell (§ 65 LBG) | `mehrleistung_std` | **ja (bis Enddatum)** | Läuft über mehrere Jahre bis Beginn der Freistellungsphase. |
| `LehrerMehrleistung` | **110** | Mehrarbeit (angeordnet und regelmäßig) | `mehrleistung_std` | **nein** | Nur bei erneuter Einplanung übernehmen. |
| `LehrerMehrleistung` | **150** | Aufrundung Pflichtstundenzahl (§ 2 Abs. 1 AVO-RL) | `umfang_std` *(addiert)* | **ja (dauerhaft)** | Gehört zu den Mehrleistungen, nicht zu den Minderleistungen! |
| `LehrerMehrleistung` | **160** | Überschreitung aus org. Gründen (z. B. Epochenunterricht) | **Prüfliste / kein automatischer Aufschlag** | **nein** | **Nicht** zusätzlich zum Jahresausgleich aus `lerngruppe.gilt_in` rechnen (Doppelausgleich vermeiden). |
| `LehrerMehrleistung` | **165** | Überschreitung wegen COVID-19 *(ausgelaufen 2022)* | Prüfliste | nein | Historischer Schlüssel; bei Auftreten melden. |
| `LehrerMehrleistung` | **170** | Überschreitung Pflichtstunden-Bandbreite | `mehrleistung_std` | **nein** | Jährlich neu planen/prüfen. |
| `LehrerEntlastung` | **200** | Altersermäßigung | `ermaessigung_std` | **ja** | Einzelgrund wird nicht gespeichert. |
| `LehrerEntlastung` | **210** | Schwerbehinderung (Regelanrechnung) | `ermaessigung_std` | **ja** | Einzelgrund wird nicht gespeichert. |
| `LehrerEntlastung` | **220** | Schwerbehinderung (Erhöhung auf Antrag) | `ermaessigung_std` | **ja** | Einzelgrund wird nicht gespeichert. |
| `LehrerEntlastung` | **230** | Beurlaubung / Elternzeit (Rückkehr im Schuljahr) | `abwesenheit_std` | **bis `gilt_bis`** | Rückkehrdatum in `kapazitaet.gilt_bis` pflegen. |
| `LehrerEntlastung` | **240** | Langfristige Erkrankung | `abwesenheit_std` | **nein (Prüfliste)** | Kein Grund speichern; beim Folgehalbjahr prüfen. |
| `LehrerEntlastung` | **250** | Beschäftigungsverbot § 3 MuSchG | `abwesenheit_std` | **bis `gilt_bis`** | Kein Grund speichern. |
| `LehrerEntlastung` | **255** | Teilbeschäftigungsverbot § 3 MuSchG | `abwesenheit_std` | **bis `gilt_bis`** | Kein Grund speichern. |
| `LehrerEntlastung` | **260** | Wiedereingliederungsmaßnahme | `abwesenheit_std` | **nein (Prüfliste)** | Befristet; beim Folgehalbjahr prüfen. |
| `LehrerEntlastung` | **270** | Rückgabe vorgeleisteter Stunden (Altersteilzeit) | `ermaessigung_std` | **bis `gilt_bis` (Prüfliste)** | Befristete Rückgabe. |
| `LehrerEntlastung` | **275** | Rückgabe Vorgriffsstunden | `ermaessigung_std` | **bis `gilt_bis` (Prüfliste)** | Befristete Rückgabe. |
| `LehrerEntlastung` | **280** | Seiteneinsteigerentlastung *(ausgelaufen 2009)* | Prüfliste | nein | Historischer Schlüssel; bei Auftreten melden. |
| `LehrerEntlastung` | **290** | Freistellungsphase Teilzeit im Blockmodell (§ 65 LBG) | `abwesenheit_std` | **bis `gilt_bis`** | Endet mit Ablauf der Freistellungsphase. |
| `LehrerEntlastung` | **300** | Sonstige Ermäßigungen aus pers. Gründen | `ermaessigung_std` | **nein (Prüfliste)** | Kein Grund speichern; beim Folgehalbjahr prüfen. |
| `LehrerEntlastung` | **350** | Abrundung Pflichtstundenzahl (§ 2 Abs. 1 AVO-RL) | `umfang_std` *(abgezogen)* | **ja (dauerhaft)** | Wirksame Pflichtstundenzahl nach Rundung. |
| `LehrerEntlastung` | **360** | Unterschreitung aus org. Gründen (z. B. Epochenunterricht) | **Prüfliste / kein automatischer Abzug** | **nein** | **Nicht** zusätzlich zum Jahresausgleich aus `lerngruppe.gilt_in` rechnen (Doppelausgleich vermeiden). |
| `LehrerEntlastung` | **365** | Unterschreitung wegen COVID-19 *(ausgelaufen 2022)* | Prüfliste | nein | Historischer Schlüssel; bei Auftreten melden. |
| `LehrerEntlastung` | **370** | Unterschreitung Pflichtstunden-Bandbreite | `ermaessigung_std` *(Prüfliste)* | **nein** | Jährlich neu prüfen. |
| `LehrerEntlastung` | **380** | Fortbildung sonderpäd. Lehramt | `ermaessigung_std` | **bis `gilt_bis` (Prüfliste)** | Befristete Qualifizierungsentlastung. |

---

## 4. Lokale Deduplizierung von `SchuelerLeistungsdaten` (Klassenverband)

Unterricht im Klassenverband (ohne Kurs) steht in SchILD/SVWS nicht in `Kurse`, sondern als Einzelzeile bei jedem Schüler in `SchuelerLeistungsdaten` (`Kurs_ID IS NULL`). Die Deduplizierung läuft bereits im **lokalen Extraktor**, sodass keine Schüler-Einzelzeilen nach Fachwerk übertragen werden:

1. **Grundmenge filtern:** Join `SchuelerLeistungsdaten` über `Abschnitt_ID` auf **`SchuelerLernabschnittsdaten.ID`** (`Schuljahresabschnitts_ID` = Zielabschnitt, `WechselNr = 0`) und `Schueler` (`COALESCE(Geloescht, '-') <> '+'`; beim laufenden Abschnitt zusätzlich aktive Statuswerte `Status IN (2, 3, 6)`), eingeschränkt auf:
   - `Kurs_ID IS NULL`
   - Ausschluss von Nicht-Unterrichtszeilen: `AbschlussJahrgang IS NULL`, `VorherAbgeschl IS NULL` (bzw. `'-'`) und `SchulNr IS NULL`.
2. **Gruppenschlüssel (Lerngruppe im Klassenverband):** Gruppierung nach **`(Klassen_ID, Fach_ID, KursartAllg, Fachlehrer_ID)`**.
   - `schuelerzahl` = `COUNT(DISTINCT Schueler_ID)` (nur die Anzahl geht ins Importpaket).
   - `wochenstunden` = häufigster Wert (Modus) von `SchuelerLeistungsdaten.Wochenstunden` in der Gruppe. Bei abweichenden Wochenstunden innerhalb der Gruppe entsteht eine **Datenqualitäts-Warnung**; ist der Wert `0` oder `NULL`, greift als Ersatzwert die schuleigene `stundentafel` samt Warnung in der Prüfliste.
   - `Fachlehrer_ID IS NULL`: Gruppe wird als unbesetzte Lerngruppe übernommen und in der Prüfliste markiert.
3. **Doppelbesetzung / Zusatzkraft:** Ist in der Gruppe `Zusatzkraft_ID` gesetzt, entsteht für diese Person eine eigene Zeile in `zuteilung` mit `doppelbesetzung = ja` und `wochenstunden = Modus(WochenstdZusatzkraft)` (zählt in der Unterrichts-Sicht unter `doppelbesetzung_std`, nicht zur Soll-Deckung).
4. **Teilungs- und Kopplungsschutz:**
   - Unterrichten zwei verschiedene `Fachlehrer_ID` dasselbe Fach in derselben Klasse bei **disjunkten** Schülergruppen, ergeben sie zwei getrennte Lerngruppen. Überlappen sich die Schülermengen derselben `(Klassen_ID, Fach_ID)`, meldet die Prüfliste möglichen Teamunterricht oder einen Pflegefehler.
   - **Pseudonymer Teilgruppen-Bloom-Filter mit schulspezifischem HMAC-Salt (`hmac-v1`):** Damit Teilgruppen derselben Klasse und desselben Fachs beim Folgeimport auch nach einem Lehrkraftwechsel ohne Übertragung von Schüler-IDs stabil wiedererkannt werden, erzeugt der Extraktor einen 128-Bit-Bloom-Filter (`teilgruppen_bf`, 32 Hex-Zeichen). Empfohlen ist ein schulspezifischer Salt von mindestens 16 Zeichen (`--salt-file <pfad>`, `FACHWERK_BF_SALT`, `--salt <wert>` oder lokal im Offline-Browser-Extraktor erzeugbar): Pro Schüler-ID werden 4 unabhängige Bit-Positionen aus `HMAC-SHA256(Salt, "fachwerk-tg-v1|<Klassen_ID>|<Fach_ID>|<Schueler_ID>")` gesetzt (`teilgruppen_bf_version = "hmac-v1"`). Der Klartext-Salt verlässt den Extraktor niemals – das Importpaket und die interne Speicherung enthalten ausschließlich einen 16-stelligen SHA-256-Fingerabdruck (`teilgruppen_bf_salt_fingerprint`). Ohne Salt bleibt das ältere FNV-1a-Verfahren (`v0`) samt Empfehlungshinweis abwärtskompatibel nutzbar; weichen Verfahren oder Salt-Fingerabdruck beim Folgeimport vom Bestand ab, setzt der Import das Schülermengen-Matching aus, fällt sauber auf das Lehrkraft-Matching zurück und meldet `TEILGRUPPEN_SALT_GEWECHSELT` zur Kenntnis.
   - **Kopplungsverdacht (klassenübergreifend ohne Kursanlage):** Unterrichten dieselbe `Fachlehrer_ID` und dasselbe `Fach_ID` im selben Jahrgang mehrere Klassen und übersteigt die Gesamtsumme der Person dabei ihre verfügbare Kapazität (z. B. klassenübergreifende 2. Fremdsprache ohne Kursanlage in SchILD), erzeugt der Import einen eigenen Prüfpunkt „Kopplungsverdacht“ zum Zusammenfassen.
5. **Stabiler Verweis auf das Vorjahr (`vorgaenger_id`):** Klassen-Lerngruppen werden über `(Klassen.VKlasse → Vorgängerklasse, Fach_ID, KursartAllg)` verknüpft, fortgeführte Kurse über `(KurzBez, Fach_ID)`.

---

## 5. Prüfliste (Diff vor Übernahme) und Summenprobe gegen Detailtabellen

Ein Import schreibt niemals stillschweigend in den Bestand. Zuerst legt Fachwerk einen automatischen Sicherungspunkt (`VACUUM INTO`) vor der Übernahme an, rechnet einen vollständigen **Vergleich (Diff)** und gliedert die **Prüfliste** ohne Scheinfragen in **drei Handlungsarten**:

| Handlungsart | Inhalt | Bedienung |
| --- | --- | --- |
| **1. Zur Kenntnis** | Neue Personen, Fächer und SVWS-Funktionen, geänderte Pflichtstunden/Ermäßigungen/Abwesenheiten, neue Lehrbefähigungen, vollzogene Abgänge | Lesen und gesammelt bestätigen (der SVWS ist führend – kein irreführender „Übernehmen“-Knopf je Einzelzeile). Beim Erstimport erscheint statt hunderter Zeilen eine kompakte Zusammenfassung mit Stichproben. |
| **2. Zu entscheiden** | Echte Abweichungen gegenüber geplanten Zeilen (beim Übergang `Planung` → `gültig` und bei der Rückkontrolle), Zuordnung gebündelter `LehrerAnrechnung`-Zeilen auf Aufgaben, Schlüssel mit Prüflisten-Markierung (160/360/240/260/300/370), unklare `KlassenLehrer.Reihenfolge`, fremde `Kurse.SchulNr`, `EpochU = '+'`, nicht automatisch zugeordnete Lerngruppen | Je Eintrag eine gezielte Antwort (inkl. manueller Zuordnung geplanter zu eingelesenen Lerngruppen). **Entscheidungen werden gemerkt** (z. B. Anrechnungs-Aufteilung, erlaubter Kopplungsverdacht) und beim nächsten Import als „wie beim letzten Mal“ vorbelegt. |
| **3. Im SVWS zu berichtigen** | Uneinheitliche oder fehlende (`0`/`NULL`) Wochenstunden, `Fachlehrer_ID IS NULL`, unbestätigter Kopplungsverdacht, doppelte Kürzel | Druckbare Berichtigungsliste für das Sekretariat; der nächste Import hakt behobene Punkte automatisch ab. |

**Zwischenstand und Rückkontrolle als ein Vorgang:** Ein Import-Entwurf lässt sich jederzeit unterbrechen (erscheint im Lagebild als begonnener Vorgang) und bis zur endgültigen Übernahme verwerfen. Der erste Import des neuen Schuljahrs (`Planung` → `gültig`) und die **Rückkontrolle** gegen die festgeschriebene Unterrichtsverteilung nutzen **dieselbe Vergleichsoberfläche** (inkl. optionalem nicht-schreibendem Rückkontroll-Modus): Inhaltlich deckungsgleiche Zeilen werden automatisch bestätigt; die festgeschriebene UV-Entscheidung bleibt als unveränderter Vergleichsstand erhalten, während das eingelesene SVWS-Ist die gültigen Zeilen speist.

**Automatische Summenprobe *vor* der Übernahme (gegen Detailtabellen):**  
Im SVWS-Quelltext wird `LehrerAbschnittsdaten.UnterrichtsStd` nicht fortgeschrieben, und auch `AnrechnungStd`, `EntlastungStd` und `MehrleistungStd` sind Altfelder aus SchILD 2 ohne Gewähr auf Aktualität. Die verbindliche Summenprobe läuft daher **vor** dem Schreiben gegen die **Detailtabellen aus dem Importpaket**:

- Summe der übernommenen `zuteilung.deputat_stunden` (inkl. Doppelbesetzung) gegen die Summe aus `Kurse.WochenstdKL` + `KursLehrer.Anteil` + deduplizierten `SchuelerLeistungsdaten`,
- Summe der zugeordneten `einsatz.anrechnungsstunden` gegen `Σ LehrerAnrechnung.AnrechnungStd` (abzüglich Schlüssel 945),
- berechnete Kapazität (`umfang_std − ermaessigung_std − abwesenheit_std + mehrleistung_std`) gegen `PflichtstdSoll` abzüglich `Σ LehrerEntlastung` zuzüglich `Σ LehrerMehrleistung` (gemäß der Schlüssel-Tabelle oben).

Jede Abweichung (`> 0,01 Std.`) erscheint sofort als Prüfpunkt. Die Summenfelder in `LehrerAbschnittsdaten` können höchstens zusätzlich als unverbindlicher Hinweis eingeblendet werden, steuern aber keine Fehlermeldung.

---

## 6. Sichere Exportwege aus Fachwerk (entschiedene Unterrichtsverteilung)

Da das Zurückspielen per SQLite verboten ist und der SVWS keinen Datei-Import für die Unterrichtsverteilung in den Verwaltungsdaten kennt, trennt Fachwerk sauber zwischen dem **Rückweg in die SVWS-Verwaltungsdaten** und der **Übergabe an die Stundenplanung**:

### Weg 1 – Einziger sicherer Rückweg in die SVWS-Verwaltungsdaten (ohne API): Übergabeliste + Rückkontroll-Import

- **Struktur genau nach SVWS-Pflegereihenfolge (Excel / CSV / PDF):**
  1. **Klassenleitungen** (`Klassen` / `KlassenLehrer`, mit exaktem `Klassen.Klasse`-Kürzel),
  2. **Kurse & Kurslehrkräfte** (`Kurse` / `KursLehrer`, mit exaktem `Kurse.KurzBez` – in SchILD/SVWS wird die Lehrkraft je Kurs einmalig gesetzt, nicht je Kind),
  3. **Fachlehrkräfte im Klassenverband** (gruppiert nach Klasse und Fach für den Gruppenprozess in SchILD-NRW 3 / SVWS-Client),
  4. **Änderungsliste** (Abweichungen gegenüber dem Fachschaftsvorschlag und gegenüber dem Vorjahr) sowie Rückmeldeblätter je Fachschaft.
- **Rückkontroll-Import als Abnahme:** Nach der Pflege in SchILD/SVWS liest Fachwerk über den lokalen Extraktor den neuen SVWS-Stand ein und gleicht ihn **Zeile für Zeile gegen den entschiedenen UV-Plan** ab. Jede vergessene oder abweichende Klasse/Kurs-Zuteilung erscheint unmittelbar auf der Prüfliste.
- **Vormerkung für späteres Review:** *Dieser manuelle Übertragungsschritt ist zwar 100 % sicher, aber im Komfort noch nicht zufriedenstellend und deshalb ausdrücklich für ein späteres Review (Prüfung weiterer sicherer Rückwege) vorgemerkt.*

### Weg 2 – Übergabe an die Stundenplanung (Untis): `GPU002.txt`

- **Zweck:** Spart das Abtippen der entschiedenen Unterrichtsverteilung in **Untis** (dort erfolgen Raum-, Zeit-, Freistunden- und Teilzeit-Tage-Planung).
- **Wichtige Klarstellung:** Der anschließende reguläre `GPU001.txt`-Import aus Untis in den SVWS erzeugt dort **ausschließlich einen neuen, inaktiven Stundenplan** (`Stundenplan_*`) und ersetzt **nicht** Weg 1 für die Verwaltungsdaten (Zeugnisse, Notenmanager, Statistik).
- **Spaltenzuordnung nach `UntisGPU002.java` (CSV mit Semikolon/Anführungszeichen):**

| Feld in `UntisGPU002` | Herkunft aus Fachwerk | Hinweis / bekannte Grenzen |
| --- | --- | --- |
| `idUnterricht` | fortlaufende oder stabile Unterrichtsnummer | Ob Untis Doppelbesetzungen/Kopplungen über identische `idUnterricht` erwartet, ist an einer realen Untis-Installation zu prüfen (nicht aus `UntisGPU002.java` belegt). |
| `wochenstunden` / `wochenstundenKlasse` / `wochenstundenLehrer` | `lerngruppe.wochenstunden` bzw. `zuteilung.wochenstunden` | **Achtung:** Die Stundenfelder in `UntisGPU002.java` sind **ganzzahlig (`long`)** – halbe Deputatsstunden (z. B. 0,5) lassen sich über `GPU002.txt` nicht darstellen und erscheinen in der Übergabeliste (Weg 1). |
| `klasseKuerzel` | externer Schlüssel `Klassen.Klasse` (bei Kursen Jahrgang) | Muss exakt dem SVWS-Klassenkürzel entsprechen. |
| `lehrerKuerzel` | `person.kuerzel` | Exaktes SVWS-Kürzel. |
| `fachKuerzel` | bei Klassenverband `fach_extern.FachKrz`, **bei Kursen `Kurse.KurzBez`** | Wichtig für die Zuordnung in Untis und beim späteren `GPU001`-Stundenplanimport. |
| `studentenZahl` | `lerngruppe.schuelerzahl` | Optional. |
| `datumVon` / `datumBis` | aus `lerngruppe.gilt_in` und Halbjahresgrenzen | Format **`JJJJMMTT`** (für Epochenunterricht 1. HJ oder 2. HJ). |
| `text` / `beschreibung` | `lerngruppe.kursart` / `lerngruppe.schiene` | Optional zur Orientierung in Untis. |

*Offene Praxisprüfung (vor produktivem Einsatz mit Untis):* Der Export `GPU002.txt` (Stufe 2b) ist in Fachwerk umgesetzt; vor dem produktiven Einsatz ist an einer realen Untis-Installation zu prüfen, welche Spalten Pflicht sind und wie Kopplungen/Oberstufenkurse (`GPU015`/`GPU019`) zusammenspielen.

### Weg 3 – Perspektivische Schreibwege (für späteres Review)

- **Direkte SVWS-REST-API (`PATCH`):** Sobald direkter API-Zugang besteht, sind `PATCH /kurse/{id}`, `PATCH /schueler/leistungsdaten/{id}` und die UV-Einzelendpunkte die einzigen sauberen programmatischen Schreibwege in die SVWS-Verwaltungsdaten.
- **SchILD-NRW 3 Schnittstelle NRW (`Kurse.dat`):** An einer realen SchILD-NRW-3-Installation prüfen, ob Kurse und Kurslehrkräfte damit gezielt und ohne Risiko für Schülerdaten aktualisiert werden können.
- **SVWS-UV JSON v1:** Falls das SVWS-Projekt künftig ein Gegenstück (`POST /v1/import`) zum bestehenden Export ergänzt, lässt sich ein entsprechender Adapter anschließen.
