# Musterschul-Datensatz „Muster-Gymnasium Nordrhein“ (Roadmap B4)

Stand: 17. Dezember 2026

Dieser Ordner enthält einen vollständig **synthetischen, fiktiven Datensatz** eines vier- bis fünfzügigen NRW-Gymnasiums („Muster-Gymnasium Nordrhein“, fiktive Schulnummer `999001`, rund 1.070 Schülerinnen und Schüler, 78 Lehrkräfte, 6 nichtlehrende Beschäftigte) über alle **22 Tabellen** des Datenmodells aus [`gesamtwerkzeug-hauptentwurf.md`](../gesamtwerkzeug-hauptentwurf.md) (4. Fassung).

Alle Personen, Kürzel, Geburtsdaten, Zahlen, Aufgaben und Konstellationen sind künstlich erzeugt und bilden keine reale Schule ab.

## Zweck

- **Belastungsprobe des Datenmodells:** Prüfen, ob alle 22 Tabellen, Fremdschlüssel, Drei-Ebenen-Zuteilungen (`Vorbelegung der Schulleitung`, `Vorschlag der Fachschaft`, `Entscheidung der Schulleitung`), Epochen-Halbjahrespaare und GVP-Bereiche in realistischer Schulgröße widerspruchsfrei zusammenspielen.
- **Lückenprobe:** Nachweis, dass zentrale Warnsignale (Engpassfach mit Ruhestandsabgang, fachfremder Unterricht, Einzelabhängigkeit bei Rechtspflichten, offene `NN`-Aufgaben, Schulprogrammziele ohne Aufgabe, ablaufende Nachweise, Überplanung beim UV-Abgleich) maschinell auffindbar sind.
- **Vorführung und Prototyp-Grundlage:** Realistische Datengrundlage für künftige Ausbaustufen (Roadmap B5) ohne echte Schul- oder Personendaten.

## Dateien in diesem Ordner

| Datei | Inhalt |
| --- | --- |
| `musterschule.json` | Vollständiger Datensatz über alle 22 Tabellen (3.751 Datensätze, deterministisch aus Seed 42 erzeugt). |
| `erzeuge_musterschule.py` | Deterministischer Python-Generator (Standardbibliothek, ohne externe Pakete) inkl. eingebauter Integritäts-, Summen- und Lückenproben. |
| `README.md` | Diese Übersicht. |

## Kennzahlen der Musterschule (Planstand `2026/27-1`)

- **Schülerschaft & Struktur:** 1.072 Schülerinnen und Schüler (2027/28: 1.098), 26 Sek-I-Klassen (Jg. 5–6 fünfzügig, Jg. 7–10 vierzügig; 2027/28: 27 Klassen), Oberstufe mit 373 Schülerinnen und Schülern (EF: 128, Q1: 124, Q2: 121).
- **Personal (84 Personen):**
  - 78 Lehrkräfte (70 Lebenszeit, 4 Probezeit, 2 Vorbereitungsdienst/LAA, 1 Tarif unbefristet, 1 Tarif befristet; davon 37 in Teilzeit, 1 mit Teilabordnung an eine andere Schule, 1 mit Teilabordnung von einer anderen Schule, 1 im 1. Halbjahr in Elternzeit).
  - 6 nichtlehrende Beschäftigte (2 Schulsozialarbeit, 2 Sekretariat, 1 Hausmeisterei, 1 MPT; Arbeitszeit in `Zeitstunden`, ohne Geburtsdatum bei kommunalem Träger).
- **Stundenbilanz `2026/27-1` (77 verfügbare Lehrkräfte):**
  - Verfügbare Netto-Unterrichtskapazität nach Ermäßigungen, Abwesenheiten, Abordnungen und Anrechnungen/Leitungszeit: **1.456,5 Std.**
  - Zugewiesener Unterricht über 489 Lerngruppen (488 eigene + 1 Partnerschul-Kooperationskurs mit 0 eigenen Stunden, inkl. 1 Teamunterricht-Doppelbesetzung): **1.418,0 Std.**
  - Gesamtdifferenz: **−38,5 Std.** (Mittelwert **−0,50 Std.** je Lehrkraft, rund 2,6 % Reserve; alle Einzelbilanzen liegen im realistischen Korridor zwischen −4,5 und +4,5 Std.).
- **Anrechnungen & Leitungszeit `2026/27-1`:**
  - Anrechnungsstunden der Schule: **59,0 von 62,0 Std.** Kontingent genutzt.
  - Leitungszeit: **25,5 von 28,0 Std.** genutzt.
  - Zweckgebundene Zuweisungen (ABB, Digitalisierung): **5,0 Std.**
- **Aufgabenkatalog (105 Aufgaben):**
  - 39 Unterrichtsaufgaben (20 Fächer in Sek I/Sek II; Pädagogik nur Sek II).
  - 66 GVP-Aufgaben, gegliedert nach BASS 21-02 Nr. 7 (`1.1 Schulleitung`: 7, `1.2 Fachbereichskoordination`: 3, `1.3 Stufenkoordination`: 6, `1.4 Büchereien/Sammlungen`: 6, `1.5 Fächerübergreifende Schwerpunkte`: 11, `2 Schulspezifische Schwerpunkte`: 10, `3 Gremien/Wahlämter`: 23 inkl. 20 Fachkonferenzvorsitze).
  - Besetzungsstatus `2026/27-1`: 61 `besetzt`, 3 `offen_nn`, 1 `uebergabe_laeuft`, 1 `in_ausschreibung`.

## Übersicht aller 22 Tabellen in `musterschule.json`

| Nr. | Tabelle | Datensätze | Inhalt im Musterschul-Datensatz |
| --- | --- | ---: | --- |
| 1 | `planstand` | 3 | Ist-Stand `2026/27-1` sowie Planungs-Halbjahrespaar `2027/28-1` ↔ `2027/28-2` |
| 2 | `prognoseszenario` | 2 | `sz_5z` (dauerhaft fünfzügig, Standard) und `sz_4z_2027` (Rückkehr zu vierzügig) |
| 3 | `eingangsprognose` | 14 | 7 Schuljahre (`2027/28`–`2033/34`) je Szenario |
| 4 | `uebergangsannahme` | 16 | Jahrgangsübergänge inkl. externem Seiteneinstieg in die EF (+22) je Szenario |
| 5 | `fach` | 20 | Typischer NRW-Gymnasialfächerkatalog (AF I, II, III und Sport) |
| 6 | `person` | 84 | 78 Lehrkräfte + 6 nichtlehrende Beschäftigte |
| 7 | `kapazitaet` | 240 | Halbjahreskapazitäten über alle 3 Planstände (inkl. Abgänge/Rückkehr) |
| 8 | `qualifikation` | 49 | 39 Lehrbefähigungen, 1 Unterrichtserlaubnis (`IF` Sek I), 9 Pflichtnachweise/Zertifikate |
| 9 | `person_qualifikation` | 326 | Zuordnungen inkl. 10 befristeter Nachweise (`Q_STRAHL`, `Q_ERSTE`, `Q_RETTUNG`) |
| 10 | `schulprogrammziel` | 5 | 4 aktive Ziele mit Aufgaben + 1 Ziel ohne Aufgabe (`Z_NACHH`) |
| 11 | `aufgabe` | 105 | 39 Unterrichtsaufgaben + 66 GVP-Aufgaben mit Hierarchie (`uebergeordnete_aufgabe_id`) |
| 12 | `voraussetzung` | 48 | Pflichtqualifikationen für Unterrichts- und ausgewählte GVP-Aufgaben |
| 13 | `bedarf` | 249 | Unterrichts-Bedarfe (alle 3 Planstände) und GVP-Bedarfe (`2026/27-1`, `2027/28-1`) |
| 14 | `stundentafel` | 55 | Sek-I-Stundentafel Jg. 5–10 inkl. Epochenfächern (`nur 1. HJ` / `nur 2. HJ`) |
| 15 | `jahrgangsgeruest` | 27 | 9 Jahrgänge (5–10, EF, Q1, Q2) über alle 3 Planstände |
| 16 | `einsatz` | 471 | Unterrichts-, GVP-, Fachkonferenz- und 26×2 Klassenleitungs-Einsätze |
| 17 | `wunsch` | 9 | Freiwillige Selbstauskünfte (Klasse 2) mit Verfallsdatum und Sichtbarkeitsstufe |
| 18 | `vereinbarung` | 3 | Gemeinsam bestätigte Vereinbarungen (Klasse 3), davon 1 mit `ruecksprache_bis` |
| 19 | `lerngruppe` | 1.488 | 489 in `2026/27-1`, 499 in `2027/28-1`, 500 in `2027/28-2` (inkl. WP II, Förder-, Vertiefungs-, Projekt- und Kooperationskursen) |
| 20 | `fachrahmen` | 3 | Optionaler Fachrahmen nur für das Engpassfach Chemie (alle anderen Fächer ohne Vorab-Rahmen) |
| 21 | `fachschaftsstatus` | 20 | Rücklaufstatus der 20 Fachschaften für die UV `2027/28-1` |
| 22 | `zuteilung` | 514 | Vollständige SL-Entscheidung `2026/27-1` + 3-Ebenen-Beispiel `2027/28-1` |

## Eingebaute Prüf- und Vorführfälle

Die folgenden Szenarien sind gezielt angelegt und werden bei jedem Lauf durch `validate_and_report()` geprüft:

1. **Engpassfach Chemie & Ruhestandsabgang (`P_001` / `HOF`):**
   - `2026/27-1`: 54 Std. Chemie-Bedarf (32 Sek I, 22 Sek II), davon 4 Std. fachfremd durch `P_004` (`YIL`, Teilzeit 18 Std.).
   - `HOF` geht zum `2028-07-31` angekündigt in den Ruhestand, hält beide Chemie-LKs und ist die **einzige Person** mit `Q_GEFAHR` (Gefahrstoffbeauftragung nach RISU-NRW).
   - Die Übergabe der Sammlungsleitung (`A_GVP_SAM_CH`, Status `uebergabe_laeuft`) an `P_002` (`DEM`) ist über Wunsch `W_002`, Fortbildungswunsch `W_009` und Vereinbarung `V_003` dokumentiert.
2. **Drei-Ebenen-UV & Überplanungs-Konflikt `2027/28-1`:**
   - Vorbelegung der Schulleitung für den durchlaufenden Chemie-LK Q2 bei `HOF` (5 Std.).
   - Fachschaftsvorschlag Chemie (56 Std.) bezieht die aus der Elternzeit zurückkehrende Lehrkraft `P_007` (8 Std. Chemie, Vereinbarung `V_002` mit `ruecksprache_bis = 2028-07-31`) ein und entlastet `YIL` vom fachfremden Unterricht.
   - Die Fachschaft Mathematik schlägt `HOF` parallel für einen Q1-LK (5 Std.) vor → **Gesamtvorschlag 23,0 Std. vs. Soll 21,5 Std.** (sichtbarer Konflikt im schulweiten Abgleich).
3. **Offene `NN`-GVP-Aufgaben und Schulprogramm-Lücke:**
   - 3 Aufgaben mit `besetzungsstatus = "offen_nn"` (`A_GVP_KAL`, `A_GVP_MKO_NN`, `A_GVP_GTA_NN`), jeweils über `uebergeordnete_aufgabe_id` einer Leitung zugeordnet.
   - 1 laufendes Ausschreibungsverfahren (`A_GVP_DIGI`, Status `in_ausschreibung`).
   - 1 Schulprogrammziel ohne zugeordnete Aufgabe (`Z_NACHH`).
   - 1 ungenutzte Qualifikation im Katalog (`Q_THEATER`).
4. **Fristen, Personalwechsel und Sonderfälle:**
   - 10 befristete Nachweise mit Ablaufdatum (`Q_STRAHL` bei `P_004` bis `2027-03-31`, `Q_ERSTE` bei `P_002` bis `2027-03-20`, `Q_RETTUNG` bei `P_005` bis `2027-07-01` u. a.).
   - 12 dokumentierte Abgänge bis 2030 (angekündigte und rechnerische Ruhestände, 2 LAA-Ausbildungsenden `2027-10-31`, 1 Abordnungsende `2027-07-31`, 2 Befristungsenden inkl. Schulsozialarbeit `P_079` mitten im Schuljahr zum `2027-12-31`).
   - Rückkehr aus Teilabordnung (`P_005` / `BRA`: 10 Std. `andere_schule_std` entfallen ab `2027-08-01`).
   - Epochenfächer im Halbjahrespaar `2027/28-1` (19 Gruppen `nur 1. HJ`) ↔ `2027/28-2` (20 Gruppen `nur 2. HJ`).
   - Kooperationskurse in Sek II (`PH Q2 LK1`: `Kurs an Partnerschule` → 0 eigene Stunden; `L Q1 GK1`: `eigener Kurs mit Externen`) sowie 1 Teamunterricht-Doppelbesetzung (`M 5a`, 2 Std.).

## Datensatz neu erzeugen oder als lokale SQLite-Datei exportieren

Voraussetzung ist Python 3 (nur Standardbibliothek, keine externen Abhängigkeiten):

```sh
# JSON-Datei deterministisch neu erzeugen und alle Prüfungen ausführen
python3 musterschule/erzeuge_musterschule.py

# Zusätzlich eine lokale SQLite-Datei (musterschule.sqlite, von Git ignoriert) erzeugen
python3 musterschule/erzeuge_musterschule.py --sqlite
```

Hinweis: `erzeuge_musterschule.py` ist ein reines Hilfsskript zur Erzeugung von Konzept- und Testdaten im Rahmen von Roadmap B4, noch kein Produktivcode des Werkzeugs. Eine eigene Code-Lizenz wird erst im Umsetzungsplan (Roadmap B5) festgelegt.
