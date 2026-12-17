# Fachwerk: SVWS-Import aus SQLite-Sicherung und sichere Exportwege (B3)

**Status:** Konzeptspezifikation zu Roadmap-Schritt B3, Stand 17. Dezember 2026.  
**Quellenlage:** Alle SVWS-Tabellen-, Spalten- und Endpunktnamen wurden am Quelltext des SVWS-Servers geprüft (lokaler Stand 2. November 2026, Commit `199f861f5`, ausschließlich Tabellendefinitionen und Schnittstellenklassen, keine Schuldaten; Einzelbelege in `recherche/datenquellen-svws-schema.md`). Nicht an einer laufenden SVWS- oder Untis-Installation getestet; offene Prüfstellen sind ausdrücklich markiert.

---

## 1. Sicherheitsgrundsatz: Nur lesend aus der SQLite-Sicherung, niemals zurückspielen

Standard-Importweg für Fachwerk ist das Einlesen einer aus dem SVWS-Server exportierten **SQLite-Sicherung** (`.sqlite` oder `.zip`, im SVWS regulär über `DataSQLite.exportSQLite` / `exportZip` erzeugt). Das funktioniert unabhängig von Citrix- oder Rechenzentrums-Kapselung ohne direkte Netzfreigabe zum SVWS-Server.

Dabei gelten zwei strikte Regeln:

1. **Rein lesender Zugriff:** Fachwerk öffnet eine hochgeladene SQLite-Datei ausschließlich schreibgeschützt (`read-only`), liest nur die unten genannten Tabellen in die eigene Datenbank ein (nach Prüfung über die Prüfliste) und löscht die hochgeladene temporäre SQLite-Datei unmittelbar nach Abschluss des Imports.
2. **Kein Rückspielen einer SQLite-Datei in den SVWS:** `DataSQLite.importSQLite` im SVWS überschreibt beim Import das **vollständige** Schul-Datenbankschema (alle Schüler-, Noten-, Zeugnis- und Verwaltungsdaten gehen auf den Stand der Datei zurück). Ein Zurückschreiben über SQLite ist deshalb zu gefährlich und **ausdrücklich ausgeschlossen**.

---

## 2. Prüfung aller existierenden Importformate im SVWS-Server

Um einen sicheren Weg zurück in die Schulverwaltung oder Stundenplanung zu bestimmen, wurden sämtliche Import- und Export-Endpunkte im SVWS-Quelltext (`svws-openapi`, `svws-db-utils/data/datenaustausch`, `svws-core/base`) gesichtet:

| Format / Endpunkt im SVWS | Quelle im Quelltext | Was es importiert | Eignung für Fachwerk → SVWS |
| --- | --- | --- | --- |
| **SQLite-Sicherung** (`POST /import/sqlite`) | `APIDatabase.java`, `DataSQLite.java` | Überschreibt das gesamte SVWS-Schema. | **Ungeeignet / verboten** (Datenverlustgefahr). |
| **Untis Stundenplan `GPU001.txt`** (`POST /datenaustausch/untis/import/gpu001/...`) | `APIDatenaustausch.java`, `DataUntis.java` | Fertiger **Stundenplan** (Wochentag, Stunde, Raum, Klasse/Kurs, Fach, Lehrkraft). | **Indirekt ideal (über Untis):** Fachwerk exportiert `GPU002.txt` → Untis plant den Stundenplan → Untis exportiert `GPU001.txt` → regulärer Import in den SVWS. |
| **Untis Räume `GPU005.txt`** (`POST /datenaustausch/untis/import/gpu005`) | `APIDatenaustausch.java`, `DataUntis.java` | Nur Raumkatalog. | Nicht relevant für die UV. |
| **Kurs42-Blockung `.zip`** (`POST /datenaustausch/gost/kurs42/import/zip`) | `APIDatenaustausch.java`, `DataKurs42.java` | Nur Oberstufen-Kursblockungen aus Kurs42. | Zu eng (keine Sek I, keine allgemeine UV). |
| **LuPO `.mdb` / Laufbahnplanung JSON v2** | `APIDatenaustausch.java`, `APIGost.java` | Nur Schüler-Fachwahlen der Oberstufe. | Nicht relevant für die UV. |
| **ENM Noten JSON v1/v2** | `APIENM.java` | Nur Noten-/Leistungsdaten aus dem Externen Notenmanager. | Nicht relevant für die UV. |
| **SVWS-UV JSON v1** (`GET /unterrichtsverteilung/v1/export`) | `APIUnterrichtsverteilung.java`, `UVv1Export.java` | **Bisher nur Export** (kein `POST /v1/import` vorhanden). | **Noch nicht als Datei-Import nutzbar**; vielversprechend, falls SVWS künftig einen passenden Import ergänzt. |
| **SVWS-UV Einzel-Endpunkte (REST)** (`/unterrichtsverteilung/lerngruppen/...`) | `APIUnterrichtsverteilung.java` | Gezieltes Anlegen/Ändern einzelner Datensätze im UV-Modul über REST. | **Nur perspektivisch** (erfordert direkten API-Zugang ohne Citrix-Kapselung und produktives UV-Modul). |
| **SchILD-NRW 3 „Schnittstelle NRW“** (`.dat`-Textdateien, z. B. `Kurse.dat`) | *(Client-Funktion in SchILD-NRW 3, nicht im SVWS-Server-Quelltext geprüft)* | Klassischer Textimport im SchILD-Client. | **Optional zu prüfen** an einer realen SchILD-NRW-3-Installation (nur sinnvoll, wenn Kurse/Lehrkräfte gezielt ohne Überschreiben von Schülerdaten eingelesen werden können). |

**Folgerung:** Im SVWS-Server existiert (Stand 2. November 2026) **kein sicheres Datei-Importformat für eine reine Unterrichtsverteilung**. Der sichere Weg zurück in den Schulbetrieb verläuft daher über **saubere Exporte aus Fachwerk** (Abschnitt 6), insbesondere die Übergabeliste und die Untis-Unterrichtsdatei `GPU002.txt` (mit regulärem `GPU001.txt`-Stundenplanimport nach Untis).

---

## 3. Ablauf des SQLite-Imports in Fachwerk (Vorprüfung und 8 Leseschritte)

Alle unten aufgeführten SVWS-Tabellen tragen im Quelltext `setImportExport(true)` und sind damit regulärer Bestandteil jeder SVWS-SQLite-Sicherung.

### Schritt 0: Datei- und Schemaprüfung

1. Ist die hochgeladene Datei ein ZIP-Archiv (Magic Bytes `PK..`), wird die enthaltene `.sqlite`-Datei in ein temporäres Arbeitsverzeichnis entpackt und schreibgeschützt geöffnet.
2. Aus `Schema_Status` werden `Revision` und `IsTainted` gelesen:
   - Bei `Revision < 45`: Warnung (veraltete Lehramts-Tabellen; Fallback auf `LehrerLehramt*` nur nach Bestätigung).
   - Automatische **Profil-Erkennung**: Sind `UV_Planungsabschnitte` und `UV_Lerngruppen` gefüllt, bietet der Assistent neben dem **klassischen Profil** optional das **UV-Profil** an.
3. Aus `Schuljahresabschnitte` (`ID`, `Jahr`, `Abschnitt`) wählt die Schulleitung den zu importierenden Abschnitt (Vorbelegung: neuester Abschnitt mit Lehrereinsatz) und ordnet ihn dem Ziel-`planstand` (`halbjahr`) in Fachwerk zu.

### Schritte 1 bis 8: Lesereihenfolge nach Fremdschlüssel-Abhängigkeiten

| Schritt | Ziel in Fachwerk | SVWS-Tabellen & genutzte Spalten | Transformationsregel & Hinweise |
| --- | --- | --- | --- |
| **1. Kataloge** | `fach`, Jahrgangszuordnung | `EigeneSchule_Faecher` (`ID`, `FachKrz`, `Bezeichnung`, `StatistikKrz`, `Fachgruppe_ID`, `Sichtbar`); `EigeneSchule_Jahrgaenge` (`ID`, `InternKrz`, `ASDJahrgang`, `SekStufe`) | Abgleich über `FachKrz` / `StatistikKrz`. Stufen (`Sek I`, `Sek II`) werden aus `SekStufe` abgeleitet. |
| **2. Personen** | `person` | `K_Lehrer` (`ID`, `Kuerzel`, `Nachname`, `Vorname`, `PersonTyp`, `Amtsbezeichnung`, `DatumZugang`, `DatumAbgang`, `GrundAbgang`, `Sichtbar`; `Geburtsdatum` nur sofern nach 6.4 freigegeben) | Abgleich primär über SVWS-`ID` (oder `GU_ID`), sekundär über `Kuerzel`. Für Personal anderer Träger (`PersonTyp` ≠ Lehrkraft/Land) wird `Geburtsdatum` nie übernommen. `abgang_voraussichtlich` und `befristet_bis` bleiben unberührt (Pflege im Werkzeug). |
| **3. Kapazität** | `kapazitaet` | `LehrerAbschnittsdaten` (`ID`, `Lehrer_ID`, `Schuljahresabschnitts_ID`, `Rechtsverhaeltnis`, `Beschaeftigungsart`, `Einsatzstatus`, `StammschulNr`, `PflichtstdSoll`, `UnterrichtsStd`, `MehrleistungStd`, `EntlastungStd`, `AnrechnungStd`); `LehrerEntlastung` (`Abschnitt_ID`, `EntlastungsgrundKrz`, `EntlastungStd`); `LehrerMehrleistung` (`Abschnitt_ID`, `MehrleistungsgrundKrz`, `MehrleistungStd`) | **Keine Gründe speichern!** Jede Zeile aus `LehrerEntlastung` wird anhand des ASD-Schlüssels genau **einem** Ziel zugeordnet (Alter/Schwerbehinderung → `ermaessigung_std`; Beurlaubung/Beschäftigungsverbot/Freistellung → `abwesenheit_std`; Auf-/Abrundung → `umfang_std`), damit nichts doppelt abgezogen wird. `andere_schule_std` bleibt von Hand gepflegt. `zeilenart` = `importiert`. |
| **4. Formale Qualifikationen** | `qualifikation`, `person_qualifikation` | `LehrerPersonaldatenLehramt` (`ID`, `Lehrer_ID`, `Lehramt_Katalog_ID`); `LehrerPersonaldatenLehramtLehrbefaehigung` (`Lehreramt_ID`, `Lehrbefaehigung_Katalog_ID`, `LehrbefaehigungAnerkennung_Katalog_ID`) | Abbildung der Anerkennung auf `qualifikation.art`: `1` → Lehrbefähigung, `2` → Unterrichtserlaubnis, `3` → Unterrichtspraxis ohne formale Befähigung. Selbst gemeldete Kenntnisse und Pflichtnachweise mit Ablaufdatum (`gueltig_bis`) werden nie überschrieben. |
| **5. Jahrgangsgerüst** | `jahrgangsgeruest` | `Klassen` (`ID`, `Schuljahresabschnitts_ID`, `Jahrgang_ID`, `Klasse`, `ASDKlasse`, `VKlasse`, `Sichtbar`); `SchuelerLernabschnittsdaten` (`Schueler_ID`, `Schuljahresabschnitts_ID`, `WechselNr`, `Klassen_ID`); `Schueler` (`ID`, `Status`, `Geloescht`) | Züge = Anzahl aktiver Klassen je `Jahrgang_ID` (in Sek II leer). Schülerzahl = `COUNT(DISTINCT Schueler_ID)` mit `WechselNr = 0`, `Schueler.Status = 2` (Aktiv) und `Geloescht <> '+'`. `grundlage` = `Ist`, `zeilenart` = `importiert`. |
| **6. Klassenleitung & Beratung** | `einsatz` | `KlassenLehrer` (`Klassen_ID`, `Lehrer_ID`, `Reihenfolge`); `Gost_Jahrgang_Beratungslehrer` (`Abi_Jahrgang`, `Lehrer_ID`) | `Reihenfolge = 1` → Rolle `Leitung`, `>= 2` → Rolle `Stellvertretung`; `detail` = Klassenbezeichnung bzw. Abiturjahrgang. |
| **7. Unterricht (Lerngruppen, Zuteilung, Einsatz)** | `lerngruppe`, `zuteilung`, `einsatz` | **Kurse:** `Kurse` (`ID`, `KurzBez`, `Fach_ID`, `Jahrgang_ID`, `ASDJahrgang`, `KursartAllg`, `WochenStd`, `WochenstdKL`, `Lehrer_ID`, `Schienen`, `EpochU`, `SchulNr`) + `KursLehrer` (`Kurs_ID`, `Lehrer_ID`, `Anteil`).<br>**Klassenverband:** `SchuelerLeistungsdaten` (Deduplizierung siehe Abschnitt 4).<br>**Folgejahr-Kurse (optional):** aktive `Gost_Blockung` + `Gost_Blockung_Kurse` + `Gost_Blockung_Kurslehrer` + aktives `Gost_Blockung_Zwischenergebnisse`. | Im gültigen Planstand entstehen `lerngruppe` (`zeilenart = importiert`), `zuteilung` (`ebene = Entscheidung der Schulleitung`) und summiert `einsatz` (`unterrichtsstunden` und getrennt `doppelbesetzung_std`). Kurs-Schülerzahlen werden für den Ganzkurs-Korridor in `lerngruppe.schuelerzahl` gespeichert. Ist `Kurse.SchulNr` fremd gesetzt, wird `kooperation` markiert. |
| **8. Funktionen & Anrechnungen** | `aufgabe`, `einsatz` | `K_Schulfunktionen` (`ID`, `Bezeichnung`, `Sichtbar`); `LehrerFunktionen` (`Lehrer_ID`, `Abschnitt_ID`, `Funktion_ID`); `LehrerAnrechnung` (`Abschnitt_ID`, `AnrechnungsgrundKrz`, `AnrechnungStd`) | Funktionen mit `fuehrende_quelle = SVWS` werden verknüpft; Aufgaben mit `fuehrende_quelle = Werkzeug` bleiben unberührt. ASD-Schlüssel `945` (nicht verplante Wochenstunden) erzeugt **keine** Aufgabe. Gebündelte Anrechnungsgründe landen immer in der Prüfliste zur manuellen Zuordnung. |

**Optionales UV-Leseprofil (aus derselben SQLite-Sicherung):** Nutzt eine Schule das SVWS-Modul Unterrichtsverteilung, können aus derselben Datei zusätzlich `UV_Stundentafeln` / `UV_Stundentafeln_Faecher`, `UV_Lerngruppen`, `UV_Lerngruppen_Lehrer` (`Wochenstunden` und `WochenstundenAngerechnet` → `deputat_stunden`) und `UV_Klassen_Lehrer` gelesen werden, ohne das Fachwerk-Datenmodell zu verändern.

---

## 4. Deduplizierung von `SchuelerLeistungsdaten` (Klassenverband)

Unterricht im Klassenverband (ohne Kurs) steht in SchILD/SVWS nicht in `Kurse`, sondern als Einzelzeile bei jedem Schüler in `SchuelerLeistungsdaten` (`Kurs_ID IS NULL`). Eine naive Summierung würde eine zweistündige Klasse mit 28 Schülerinnen und Schülern als 56 Stunden zählen. Deshalb gelten feste Deduplizierungsregeln:

1. **Grundmenge filtern:** Join `SchuelerLeistungsdaten` über `Abschnitt_ID` auf `SchuelerLernabschnittsdaten` (`Schuljahresabschnitts_ID` = Zielabschnitt, `WechselNr = 0`) und `Schueler` (`Status = 2` [Aktiv], `Geloescht <> '+'`), eingeschränkt auf `Kurs_ID IS NULL`.
2. **Gruppenschlüssel (Lerngruppe im Klassenverband):** Gruppierung nach **`(Klassen_ID, Fach_ID, KursartAllg, Fachlehrer_ID)`**.
   - `schuelerzahl` = `COUNT(DISTINCT Schueler_ID)`.
   - `wochenstunden` = häufigster Wert (Modus) von `SchuelerLeistungsdaten.Wochenstunden` in der Gruppe. Gibt es innerhalb derselben Gruppe abweichende Wochenstundenzahlen (z. B. Pflegefehler bei einzelnen Schülern), erzeugt der Import eine **Datenqualitäts-Warnung** in der Prüfliste.
   - `fachlehrer_ID IS NULL`: Gruppe wird als unbesetzte Lerngruppe importiert und in der Prüfliste markiert.
3. **Doppelbesetzung / Zusatzkraft:** Ist in der Gruppe `Zusatzkraft_ID` gesetzt, wird für diese Person eine eigene Zeile in `zuteilung` mit `doppelbesetzung = ja` und `wochenstunden = Modus(WochenstdZusatzkraft)` angelegt. Sie zählt in `einsatz.doppelbesetzung_std`, nicht zur Soll-Deckung des Fachs.
4. **Teilungs- und Kopplungsschutz:** Unterrichten zwei verschiedene `Fachlehrer_ID` dasselbe Fach in derselben Klasse bei **disjunkten** Schülergruppen (z. B. geteilter Religions- oder Förderunterricht ohne Kursanlage), ergeben sie über den Gruppenschlüssel zwei getrennte Lerngruppen. Überlappen sich die Schülermengen derselben `(Klassen_ID, Fach_ID)`, meldet die Prüfliste einen Hinweis auf möglichen Teamunterricht oder Datenfehler.
5. **Stabiler Verweis auf das Vorjahr (`vorgaenger_id`):** Da `SchuelerLeistungsdaten` keine dauerhafte Lerngruppen-ID führen, verknüpft Fachwerk beim Übergang ins neue Schuljahr Klassen-Lerngruppen über `(Klassen.VKlasse → Vorgängerklasse, Fach_ID, KursartAllg)` und fortgeführte Kurse über `(KurzBez/Kursart, Fach_ID)`.

---

## 5. Prüfliste (Diff vor Übernahme) und automatische Summenprobe

Ein Import schreibt niemals stillschweigend in den Produktivbestand. Zuerst rechnet Fachwerk einen vollständigen **Vergleich (Diff)** gegen den aktuellen Stand und zeigt eine strukturierte **Prüfliste** in fünf Kategorien:

1. **Neue Einträge:** neue Personen (z. B. Neueinstellungen, LAA), neue Fächer, neue Funktionen aus `K_Schulfunktionen`, neue Lerngruppen.
2. **Geänderte Verwaltungsdaten:** geänderte Pflichtstunden/Ermäßigungen/Abwesenheiten, neue Lehrbefähigungen, geänderte Einsatzstatus (Abordnung), weggefallene Personen (`DatumAbgang` gesetzt).
3. **Konflikte mit geplanten Zeilen:** Wenn ein Planstand der Art „Planung“ bereits Zeilen mit `zeilenart = geplant` enthält, werden diese **nie** überschrieben – die Prüfliste legt beide Werte nebeneinander zur Entscheidung vor.
4. **Manuell zuzuordnende Anrechnungen:** jede Zeile aus `LehrerAnrechnung`, deren amtlicher Schlüssel mehrere Aufgaben bündelt oder sich im Betrag geändert hat.
5. **Datenqualitäts-Warnungen:** uneinheitliche Wochenstunden innerhalb einer deduplizierten Klasse, `Fachlehrer_ID IS NULL`, veraltete SVWS-Revision (`< 45`), doppelte Kürzel.

**Automatische Summenprobe nach Übernahme:**  
Unmittelbar nach dem Import vergleicht Fachwerk für jede Lehrkraft:
- Summe der importierten `zuteilung.deputat_stunden` (inkl. Doppelbesetzung) gegen `LehrerAbschnittsdaten.UnterrichtsStd`,
- Summe der zugeordneten `einsatz.anrechnungsstunden` gegen `LehrerAbschnittsdaten.AnrechnungStd`,
- verfügbare Kapazität gegen `PflichtstdSoll − EntlastungStd + MehrleistungStd`.

Jede Abweichung (`> 0,01 Std.`) wird sofort als eigener Prüfpunkt angezeigt. Das fängt doppelt gezählten Teamunterricht, vergessene Klassen oder fehlerhaft gebündelte Anrechnungen zuverlässig ab.

---

## 6. Sichere Exportwege aus Fachwerk (entschiedene Unterrichtsverteilung)

Da kein Zurückspielen per SQLite stattfindet und im SVWS-Server kein direktes UV-Datei-Importformat existiert, bietet Fachwerk **zwei sofort einsetzbare sichere Exporte** plus klar abgegrenzte Perspektiven:

### Weg 1 (Standard für jede Schule): Strukturierte Übergabeliste (Excel / CSV / PDF)

- **Inhalt:** Alle entschiedenen Lerngruppen (`ebene = Entscheidung der Schulleitung`) mit Fach, Jahrgang, Klasse/Kurs, Kursart, Wochenstunden, Deputatsstunden, Epochen-Halbjahr, Kooperation, Lehrkraft (Haupt- und Zusatzkraft), geplanter Klassenleitung sowie einer **Änderungsliste** (Abweichungen gegenüber dem Fachschaftsvorschlag und gegenüber dem Vorjahr).
- **Nutzen:** 100 % sicher, sofort nutzbar für die gezielte Pflege in SchILD/SVWS oder jedem Stundenplanprogramm sowie als Rückmeldeblatt für die Fachschaften.

### Weg 2 (Königsweg für Untis-Schulen, ohne direktes Schreiben in den SVWS): Untis `GPU002.txt`

Der sichere Gesamtfluss ohne API-Zugriff lautet:  
**SVWS (SQLite-Sicherung, nur lesend) → Fachwerk (UV & Abgleich) → `GPU002.txt` → Untis (Stundenplanung, Freistunden, Teilzeit-Tage) → `GPU001.txt` (regulärer SVWS-Stundenplanimport) → SVWS.**

Das Spaltenformat der `GPU002.txt` ist im SVWS-Quelltext (`svws-core/.../untis/UntisGPU002.java`) als CSV mit Semikolon-/Anführungszeichen-Konvention dokumentiert. Wesentliche Zuordnung aus Fachwerk:

| Feld in `UntisGPU002` | Herkunft aus Fachwerk | Hinweis |
| --- | --- | --- |
| `idUnterricht` | fortlaufende oder stabile `lerngruppe_id` | Eindeutige Unterrichtsnummer je Lerngruppe (bzw. je Zuteilung bei Kopplung) |
| `wochenstunden` / `wochenstundenKlasse` | `lerngruppe.wochenstunden` | Vorgesehene Wochenstunden der Lerngruppe |
| `wochenstundenLehrer` | `zuteilung.wochenstunden` (bzw. `deputat_stunden`) | Bei Doppelbesetzung getrennte Kopplungszeile mit identischer `idUnterricht` |
| `klasseKuerzel` | Klasse aus `lerngruppe.bezeichnung` (bzw. Jahrgang bei Oberstufenkursen) | Muss exakt dem `Klassen.Klasse`-Kürzel aus dem SVWS-Import entsprechen |
| `lehrerKuerzel` | `person.kuerzel` | Exaktes SVWS-Kürzel |
| `fachKuerzel` | `fach.kuerzel` | Exaktes SVWS-Fachkürzel |
| `studentenZahl` | `lerngruppe.schuelerzahl` | Optional |
| `datumVon` / `datumBis` | abgeleitet aus `lerngruppe.epoche_halbjahr` | Für Epochenunterricht (1. HJ oder 2. HJ) |
| `text` / `beschreibung` | `lerngruppe.kursart` / `lerngruppe.schiene` | Optional zur Orientierung in Untis |

*Offene Praxisprüfung (vor Umsetzung):* An einer realen Untis-Installation prüfen, welche Spalten der `GPU002.txt` beim Einlesen zwingend gefüllt sein müssen und wie Kopplungen/Kurse der Sek II (Schienen, `GPU015`/`GPU019`) am saubersten mit der eigenen Untis-Konfiguration zusammenspielen.

### Weg 3 (Perspektivisch / nach lokaler Prüfung)

- **SchILD-NRW 3 Schnittstelle NRW (`Kurse.dat`):** Falls eine Schule ohne Untis arbeitet, vor Umsetzung an einer realen SchILD-NRW-3-Installation prüfen, ob der klassische Textimport für Kurse/Lehrkräfte gezielt und ohne Überschreiben von Schülerleistungsdaten nutzbar ist.
- **SVWS-UV JSON v1:** Sobald das SVWS-Projekt neben `GET /unterrichtsverteilung/v1/export` ein passendes Datei-Importformat anbietet, lässt sich dafür ein kleiner Export-Adapter in Fachwerk ergänzen.
- **Direkte SVWS-REST-API:** Bleibt als späterer, optionaler Adapter für Schulen mit direktem Netzzugriff auf den SVWS-Server offen (ohne Änderung am Fachwerk-Kernmodell).
