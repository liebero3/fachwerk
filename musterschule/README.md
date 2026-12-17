# Musterschul-Datensatz „Muster-Gymnasium Weststadt“ (Roadmap B4)

Stand: 17. Dezember 2026 (nach Review und Dreier-Diskussion vor Stufe 0 bereinigt und erweitert)

Dieser Ordner enthält einen vollständig **synthetischen, frei erfundenen Datensatz** eines vier- bis fünfzügigen NRW-Gymnasiums („Muster-Gymnasium Weststadt“, fiktive Schulnummer `999001`, rund 1.070 Schülerinnen und Schüler, 78 Lehrkräfte, 6 nichtlehrende Beschäftigte, 1 Platzhalter-Planstelle) über alle **22 fachlichen Tabellen** des Datenmodells aus [`gesamtwerkzeug-hauptentwurf.md`](../gesamtwerkzeug-hauptentwurf.md) sowie die beiden Umsetzungstabellen `besetzungsvorgang` und `variante_aenderung` aus [`umsetzungsplan.md`](../umsetzungsplan.md).

Alle Personen, Kürzel, Geburtsdaten, Zahlen, Aufgaben und Organisationsstrukturen sind frei erfunden und bilden keine reale Schule ab.

## Zweck

- **Belastungsprobe des Datenmodells:** Prüfen, ob alle 22 fachlichen Tabellen (einschließlich aller 4 Selbstbezüge), das Planungs-Jahrespaar (`gilt_in`), unterjährige Zuteilungswechsel (`zuteilung.gilt_ab`/`gilt_bis`), Platzhalter-Lehrkräfte (`ist_platzhalter`), Delta-Varianten (`variante_aenderung`), Drei-Ebenen-Zuteilungen als Überlagerung (`Entscheidung > Vorbelegung > Vorschlag`) und die GVP-Gliederung nach BASS 21-02 Nr. 7 (`gvp_sortierung`, `besetzungsvorgang`) in realistischer Schulgröße widerspruchsfrei zusammenspielen.
- **Lückenprobe:** Nachweis, dass zentrale Warnsignale (Engpassfach mit Ruhestandsabgang, fachfremder Unterricht, Einzelabhängigkeit bei Rechtspflichten, offene `NN`-Aufgaben, Schulprogrammziele ohne Aufgabe, ablaufende Nachweise, Überplanung beim UV-Abgleich, Halbjahreswechsel zum 1. Februar und qualifizierte Konfliktlösung per Delta-Variante) maschinell auffindbar sind.
- **Vorführung und Prototyp-Grundlage:** Realistische Datengrundlage für künftige Ausbaustufen (`umsetzungsplan.md`) ohne echte Schul- oder Personendaten. *(Hinweis zu Abschnitt 6.4: Geburtsdaten und rechnerische Abgänge sind im Testdatensatz zur Prüfung von Abfrage 2 enthalten, bleiben im Produktivbetrieb bis zur datenschutzrechtlichen Klärung jedoch ausgeschaltet.)*

## Dateien in diesem Ordner

| Datei | Inhalt |
| --- | --- |
| `musterschule.json` | Vollständiger Datensatz über 24 Tabellen (22 fachliche Tabellen + `besetzungsvorgang` + `variante_aenderung`, zusammen 3.363 Datensätze, deterministisch aus Seed 42 erzeugt). |
| `erzeuge_musterschule.py` | Deterministischer Python-Generator (Standardbibliothek, ohne externe Pakete) inkl. generischer Primär-/Fremdschlüssel-, Wertebereichs-, Status-, Summen-, Halbjahreswechsel- und Lückenproben sowie SQLite-Export mit echter DDL (`PRIMARY KEY`, `FOREIGN KEY`, `UNIQUE` auf `einsatz` mit `detail NOT NULL DEFAULT ''`, `PRAGMA foreign_key_check`) und abgeleiteter Sicht `v_einsatz_unterricht` über beide Halbjahre im Jahrespaar. |
| `README.md` | Diese Übersicht. |

## Kennzahlen der Musterschule (Planstand `2026/27-1`)

- **Schülerschaft & Struktur:** 1.072 Schülerinnen und Schüler (2027/28: 1.098), 26 Sek-I-Klassen (Jg. 5–6 fünfzügig, Jg. 7–10 vierzügig; 2027/28: 27 Klassen), Oberstufe mit 373 Schülerinnen und Schülern (EF: 128, Q1: 124, Q2: 121).
- **Personal (85 Einträge):**
  - 78 Lehrkräfte (70 Lebenszeit, 4 Probezeit, 2 Vorbereitungsdienst/LAA, 1 Tarif unbefristet, 1 Tarif befristet; davon 37 in Teilzeit, 1 mit Teilabordnung an eine andere Schule, 1 mit Teilabordnung von einer anderen Schule, 1 im 1. Halbjahr in Elternzeit).
  - 1 Platzhalter-Planstelle (`P_085` / `NN-CH`, `ist_platzhalter = true`, 25,5 Std. Chemie/Mathematik ab `2027/28-1`).
  - 6 nichtlehrende Beschäftigte (2 Schulsozialarbeit, 2 Sekretariat, 1 Hausmeisterei, 1 MPT; Arbeitszeit in `Zeitstunden`, ohne Geburtsdatum bei kommunalem Träger).
- **Stundenbilanz `2026/27-1` (77 verfügbare Lehrkräfte):**
  - Verfügbare Netto-Unterrichtskapazität nach Ermäßigungen, Abwesenheiten, Abordnungen und Anrechnungen/Leitungszeit: **1.456,5 Std.**
  - Zugewiesener Unterricht über 489 Lerngruppen (488 eigene + 1 Partnerschul-Kooperationskurs mit 0 eigenen Stunden, inkl. 1 Teamunterricht-Doppelbesetzung; Unterrichts-`einsatz` wird als Sicht `v_einsatz_unterricht` abgeleitet): **1.418,0 Std.**
  - Gesamtdifferenz: **−38,5 Std.** (Mittelwert **−0,50 Std.** je Lehrkraft, rund 2,6 % Reserve; alle Einzelbilanzen liegen innerhalb von ±4,5 Std.).
- **Anrechnungen & Leitungszeit `2026/27-1`:**
  - Anrechnungsstunden der Schule: **59,0 von 62,0 Std.** Kontingent genutzt.
  - Leitungszeit: **25,5 von 28,0 Std.** genutzt.
  - Zweckgebundene Zuweisungen (ABB, Digitalisierung): **5,0 Std.**
- **Aufgabenkatalog (105 Aufgaben):**
  - 39 Unterrichtsaufgaben (20 Fächer in Sek I/Sek II; Pädagogik nur Sek II).
  - 66 GVP-Aufgaben (davon 9 mit `fuehrende_quelle = SVWS` inkl. `svws_funktion_id` und `asd_anrechnungsgrund`, 57 mit `fuehrende_quelle = Werkzeug`), gegliedert nach BASS 21-02 Nr. 7 (`1.1 Schulleitung`, `1.2 Fachbereichskoordination` als Teilbereiche für größere Gymnasien, `1.3 Stufenkoordination`, `1.4 Büchereien/Sammlungen`, `1.5 Fächerübergreifende Schwerpunkte`, `2 Schulspezifische Schwerpunkte`) ergänzt um die eigene Werkzeuggruppe `Weitere: Gremien und Wahlämter` (außerhalb von Nr. 7). `funktionsart` verzichtet bewusst auf Besoldungsgruppen.

## Übersicht aller 24 Tabellen in `musterschule.json`

| Nr. | Tabelle | Datensätze | Inhalt im Musterschul-Datensatz |
| --- | --- | ---: | --- |
| 1 | `planstand` | 4 | Ist-Stand `2026/27-1`, Planungs-Jahrespaar `2027/28-1` ↔ `2027/28-2` sowie Delta-Variante `2027/28-1-V1` |
| 2 | `prognoseszenario` | 2 | `sz_5z` (dauerhaft fünfzügig, Standard) und `sz_4z_2027` (Rückkehr zu vierzügig) |
| 3 | `eingangsprognose` | 14 | 7 Schuljahre (`2027/28`–`2033/34`) je Szenario |
| 4 | `uebergangsannahme` | 16 | Jahrgangsübergänge inkl. externem Seiteneinstieg in die EF (+22) je Szenario |
| 5 | `fach` | 20 | Typischer NRW-Gymnasialfächerkatalog (AF I, II, III und Sport) |
| 6 | `person` | 85 | 78 Lehrkräfte + 6 nichtlehrende Beschäftigte + 1 Platzhalter-Planstelle (`P_085`) |
| 7 | `kapazitaet` | 247 | Halbjahreskapazitäten über alle 3 Halbjahre (inkl. Abgänge/Rückkehr, Platzhalter ab `2027/28` und Auslaufen von `P_079` zum 31.12.2027) |
| 8 | `qualifikation` | 49 | 39 Lehrbefähigungen, 1 Unterrichtserlaubnis (`IF` Sek I), 9 Pflichtnachweise/Zertifikate |
| 9 | `person_qualifikation` | 330 | Zuordnungen inkl. Platzhalter-Lehrbefähigungen und 10 befristeter Nachweise (`Q_STRAHL`, `Q_ERSTE`, `Q_RETTUNG`) |
| 10 | `schulprogrammziel` | 5 | 4 aktive Ziele mit Aufgaben + 1 Ziel ohne Aufgabe (`Z_NACHH`) |
| 11 | `aufgabe` | 105 | 39 Unterrichtsaufgaben + 66 GVP-Aufgaben mit Hierarchie (`uebergeordnete_aufgabe_id`) und `gvp_sortierung` |
| 12 | `voraussetzung` | 48 | Pflichtqualifikationen für Unterrichts- und ausgewählte GVP-Aufgaben |
| 13 | `bedarf` | 315 | Unterrichts- und GVP-Bedarfe über alle drei Halbjahre (`2026/27-1`, `2027/28-1`, `2027/28-2`) ohne redundantes `besetzungsstatus` |
| 14 | `stundentafel` | 55 | Sek-I-Stundentafel Jg. 5–10 inkl. Epochenfächern (`beide`, `nur das erste`, `nur das zweite`) |
| 15 | `jahrgangsgeruest` | 27 | 9 Jahrgänge (5–10, EF, Q1, Q2) über alle drei Halbjahre |
| 16 | `einsatz` | 426 | GVP-, Fachkonferenz- und Klassenleitungs-Einsätze mit eigenem PK `einsatz_id` und `detail NOT NULL DEFAULT ''` (Unterricht als Sicht `v_einsatz_unterricht`) |
| 17 | `wunsch` | 9 | Freiwillige Selbstauskünfte (Klasse 2) inkl. `stufe`, `lerngruppe_id` (`W_001`), Verfallsdatum und Sichtbarkeit |
| 18 | `vereinbarung` | 3 | Gemeinsam bestätigte Vereinbarungen (Klasse 3), davon 1 mit `ruecksprache_bis` |
| 19 | `lerngruppe` | 1.008 | 489 in `2026/27-1`, 519 einmalig im Planungs-Jahrespaar `2027/28-1` (mit `gilt_in` und 187 `vorgaenger_id`-Bezügen; keine duplizierten Varianten-Kopien) |
| 20 | `fachrahmen` | 3 | Optionaler Fachrahmen nur für das Engpassfach Chemie (alle anderen Fächer ohne Vorab-Rahmen) |
| 21 | `fachschaftsstatus` | 20 | Rücklaufstatus der 20 Fachschaften in `2027/28-1` (`CH` und `M` vollständig eingereicht, 6 Vorlage ausgegeben, 12 offen – 100 % gedeckt in `zuteilung`) |
| 22 | `zuteilung` | 564 | Vollständige SL-Entscheidung `2026/27-1` (`importiert`), vollständige Fachschaftsvorschläge `CH` + `M` inkl. Vorbelegung und Halbjahreswechsel zum `2028-02-01` (`gilt_ab`/`gilt_bis`) |
| 23 | `besetzungsvorgang` | 7 | Laufende Übergaben (`A_GVP_SAM_CH`) und Ausschreibungen (`A_GVP_DIGI`, `A_GVP_SOZ` in `2027/28-2`) getrennt vom abgeleiteten Grundstatus |
| 24 | `variante_aenderung` | 1 | Delta-Änderung in Variante `2027/28-1-V1` (Umbesetzung Mathe Q1 LK von `P_001` an qualifizierte Lehrkraft `P_055`) |

## Eingebaute Prüf- und Vorführfälle

Alle Fälle werden bei jedem Lauf durch nicht-zirkuläre Prüfungen in `validate_and_report()` (sowie im SQLite-Modus zusätzlich durch `PRAGMA foreign_key_check` und direkte Abfragen gegen `v_einsatz_unterricht` für alle drei Halbjahre) validiert:

1. **Engpassfach Chemie & Ruhestandsabgang (`P_001` / `HOF`):**
   - `2026/27-1`: 54 Std. Chemie-Bedarf (32 Sek I, 22 Sek II), davon 4 Std. fachfremd durch `P_004` (`YIL`, Teilzeit 18 Std.).
   - `HOF` hat ein exaktes Unterrichtssoll von **20,0 Std.** (`25,5` Pflicht − `3,0` Altersermäßigung − `2,5` Anrechnung aus Sammlungsleitung, Gefahrstoffe und Jugend forscht), geht zum `2028-07-31` angekündigt in den Ruhestand, hält beide Chemie-LKs und ist die **einzige Person** mit `Q_GEFAHR` (Gefahrstoffbeauftragung nach RISU-NRW).
   - Die Übergabe der Sammlungsleitung (`A_GVP_SAM_CH`, `besetzungsvorgang = uebergabe_laeuft`) an `P_002` (`DEM`) ist über Wunsch `W_002`, Fortbildungswunsch `W_009` und Vereinbarung `V_003` dokumentiert.
2. **Drei-Ebenen-UV (Überlagerung), Halbjahreswechsel, Konflikt & Lösung per Delta-Variante (`2027/28-1` → `2027/28-1-V1`):**
   - Vorbelegung der Schulleitung für den durchlaufenden Chemie-LK Q2 bei `HOF` (5 Std., mit `vorgaenger_id` auf Q1 LK 2026/27 und Wunsch `W_001` direkt an dieser Lerngruppe).
   - Vollständiger Fachschaftsvorschlag Chemie (56 Std.) bezieht die aus der Elternzeit zurückkehrende Lehrkraft `P_007` (8 Std. im 1. HJ, **10 Std. im 2. HJ** durch Lehrkraftwechsel zum `2028-02-01` via `zuteilung.gilt_ab`/`gilt_bis`; Vereinbarung `V_002` mit `ruecksprache_bis = 2028-07-31`) ein und entlastet `YIL` vom fachfremden Unterricht.
   - Vollständiger Fachschaftsvorschlag Mathematik (alle Mathe-Lerngruppen besetzt) plant `HOF` parallel für einen Q1-LK (5 Std.) ein → **Gesamtvorschlag 23,0 Std. im 1. HJ (21,0 Std. im 2. HJ) vs. Soll 20,0 Std.** (sichtbarer Konflikt `+3,0 Std.`).
   - Die Delta-Variante **`2027/28-1-V1`** (`variante_aenderung`) löst den Konflikt ohne Lerngruppen-Kopien durch Zuweisung des Mathe-Q1-LK an die nachweislich qualifizierte Mathematiklehrkraft `P_055` (`Q_LB_M_S2` geprüft; `HOF` sinkt im 1. HJ auf **18,0 Std.**).
3. **Offene `NN`-GVP-Aufgaben, Besetzungsvorgänge und Schulprogramm-Lücke:**
   - 3 Aufgaben ohne Einsatz (abgeleitet `offen_nn`: `A_GVP_TERMIN_NN`, `A_GVP_STUFE710_NN`, `A_GVP_NACHMITTAG_NN`), jeweils über `uebergeordnete_aufgabe_id` angebunden.
   - 7 `besetzungsvorgang`-Zeilen (Übergabe `A_GVP_SAM_CH`, laufende Ausschreibungen `A_GVP_DIGI` und in `2027/28-2` `A_GVP_SOZ` nach Vertragsende von `P_079` zum `2027-12-31`).
   - 1 Schulprogrammziel ohne zugeordnete Aufgabe (`Z_NACHH`) und 1 ungenutzte Qualifikation im Katalog (`Q_THEATER`).
4. **Fristen, Personalwechsel und Sonderfälle:**
   - 10 befristete Nachweise mit Ablaufdatum (`Q_STRAHL`, `Q_ERSTE`, `Q_RETTUNG`).
   - 12 dokumentierte Abgänge bis 2030, Rückkehr aus Teilabordnung (`P_005` / `BRA`), 1 Platzhalter-Planstelle (`P_085` / `NN-CH`), 187 `vorgaenger_id`-Verknüpfungen ins Folgejahr, Epochenfächer über `gilt_in` (19 Gruppen `nur 1. HJ`, 20 Gruppen `nur 2. HJ`), Kooperationskurse (`PH Q2 LK1` an Partnerschule → 0 eigene Std.; `L Q1 GK1` mit Externen) sowie 1 Teamunterricht-Doppelbesetzung (`M 5a`, 2 Std.).

## Datensatz neu erzeugen oder als lokale SQLite-Datei exportieren

Voraussetzung ist Python 3 (nur Standardbibliothek, keine externen Abhängigkeiten):

```sh
# JSON-Datei deterministisch neu erzeugen und alle Prüfungen ausführen
python3 musterschule/erzeuge_musterschule.py

# Zusätzlich eine lokale SQLite-Datei (musterschule.sqlite, von Git ignoriert)
# inkl. Primär-/Fremdschlüsseln, PRAGMA foreign_key_check und Sicht v_einsatz_unterricht erzeugen
python3 musterschule/erzeuge_musterschule.py --sqlite
```

Hinweis: `erzeuge_musterschule.py` ist ein reines Hilfsskript zur Erzeugung von Konzept- und Testdaten im Rahmen von Roadmap B4 (Code-Lizenz ab Stufe 0: EUPL-1.2 gemäß `umsetzungsplan.md`).
