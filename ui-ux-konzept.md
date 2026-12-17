# Fachwerk: Usability- und UI/UX-Konzept (Seitenplan und Abläufe)

**Status:** Konzeptentwurf zu Roadmap-Schritt B2 (bereinigt nach A4 und unabhängigem Review vor B5), Stand 17. Dezember 2026. Grundlage ist die vierte Fassung des Hauptentwurfs (`gesamtwerkzeug-hauptentwurf.md`). Die zugehörigen interaktiven Wireframe-Mockups in `ui-ux-mockups.html` zeigen den ersten B2-Stand (vor A4 und Review-Bereinigung) und werden zu Beginn von B5 nachgezogen; sie nutzen ausschließlich die erfundenen Beispieldaten aus Abschnitt 3.

Das Konzept beschreibt Informationsarchitektur, Rollen-Einstiege, Arbeitsabläufe und Bedienlogik mit dem Ziel maximaler Alltagstauglichkeit (Usability). Visuelles Design, Farben und technische Komponentenbibliothek sind bewusst nachrangig.

---

## 1. Sechs Usability-Leitprinzipien

1. **Arbeitsräume nach Aufgaben, nicht nach Datenbanktabellen.**  
   Das Datenmodell hat 22 Tabellen, und Abschnitt 4 nennt 26 Fragen der Schulleitung. Eine Oberfläche mit 22 Menüpunkten überfordert im Schulalltag. Fachwerk bündelt alle Sichten in **fünf klare Arbeitsräume** für die Schulleitung, **eine reduzierte Startseite** für Lehrkräfte und **eine fokussierte Arbeitsliste** für das Sekretariat.
2. **Dauerhafte, unübersehbare Zeit- und Planstand-Orientierung.**  
   Die häufigste Fehlbedienung in Planungssoftware ist das Arbeiten im falschen Schuljahr oder in der falschen Variante. Eine feste Kontextzeile ganz oben zeigt jederzeit:
   - das gewählte Halbjahr und den Planstand mit eindeutiger Status-Markierung (**Gültig** gesperrt · **Planung** bearbeitbar · **Variante** klar als Arbeitsstand markiert),
   - bei einer aktiven Variante eine durchgehende Aktionsleiste (*„Arbeitsvariante – zählt noch nicht · [Mit Hauptplan vergleichen] [Zum Hauptplan machen] [Verwerfen]“*),
   - eine **globale Schnellsuche (`Strg+K`)** über Kürzel, Namen, Fächer, Aufgaben und Lerngruppen.
3. **Ausnahmen zuerst, Details bei Bedarf (Progressive Disclosure).**  
   Bei 80 Lehrkräften und rund 100 Aufgaben erschlägt eine unsortierte Vollansicht sofort. Jede Übersicht sortiert **Konflikte, Lücken, fachfremde Stunden und ablaufende Fristen nach oben** und bietet Ein-Klick-Filter-Chips (etwa *„Nur Konflikte“*, *„Allein besetzt“*, *„Abgang < 2 Jahre“*). Unauffällige Zeilen bleiben ruhig im Hintergrund.
4. **Zwei-Wege-Quervernetzung ohne Kontextverlust.**  
   Jede Person, jede Aufgabe und jedes Fach ist überall klickbar. Detailansichten (etwa ein Personenblatt aus dem UV-Abgleich heraus oder eine Abgangsvorschau aus der Fachbilanz) öffnen sich zunächst in einer **Detail-Schublade am rechten Rand** statt die aktuelle Arbeitstabelle wegzunavigieren. Ein weiterer Klick wechselt bei Bedarf in die Vollansicht.
5. **Ehrliche Datenherkunft und Unsicherheit sichtbar machen.**  
   - **Quelle:** Importierte SVWS-Zeilen tragen ein dezentes Kennzeichen (`SVWS`, im gültigen Plan gesperrt), eigene Einträge sind als `Geplant` bzw. `Manuell` markiert.
   - **Sicherheit:** Rechnerische Abgänge sind visuell klar von angekündigten/feststehenden getrennt; mehrjährige Oberstufen-Prognosen zeigen immer den **Ganzkurs-Korridor** neben dem proportionalen Rechenwert.
   - **Schutzklassen:** Klasse 2 (Selbstauskunft/Wünsche) und Klasse 3 (Vereinbarungen) stehen in optisch abgesetzten Bereichen mit sichtbarer Angabe, wer sie lesen darf.
6. **Übersicht statt Automatik.**  
   Es gibt keine „Auto-Verteilen“-Knöpfe und keine Eignungs-Rankings. Stattdessen reagiert die Oberfläche bei jeder erwogenen Änderung sofort mit einer **Live-Nebenwirkungsanzeige** (*„Wenn NOW +4 Std. Chemie übernimmt: Chemie 0 fachfremd, Englisch −4 Std., Saldo NOW unverändert“*).

---

## 2. Rollen-Einstiege (geteilte Netzarchitektur & offenes OIDC)

Netz-Erreichbarkeit und Anmeldung sind bewusst getrennt: Der **Kern** (Schulleitung, Stellvertretung, Sekretariat) läuft abgeschirmt im **Verwaltungsnetz**. Für Lehrkräfte läuft außerhalb ein **schlanker Eingabeteil** nach dem Muster des externen Notenmanagers (Austausch über schmale, verschlüsselte Pakete). Die Anmeldung erfolgt über eine erweiterbare OpenID-Connect-Schnittstelle (OIDC, zum Beispiel Keycloak als erster Provider). Die Rolle steuert nicht nur Zugriffsrechte, sondern auch die **Navigationskomplexität** – niemand sieht Menüpunkte, die er nicht braucht:

| Rolle | Einstieg nach Anmeldung | Sichtbare Bereiche | Schreibrechte |
| --- | --- | --- | --- |
| **Schulleitung / Stellvertretung** *(im Verwaltungsnetz)* | **Lagebild** | Alle 5 Arbeitsräume + Systembereich (SVWS-Importpaket, Stundentafel/Kataloge, Einstellungen) | Alles außer Klasse 2 (Wünsche/Selbstauskunft sind schreibgeschützt für die SL); Klasse 3 nur gemeinsam bestätigt |
| **Lehrkraft** *(ausgelagerter OIDC-Eingabeteil)* | **Mein Personenblatt** (kein Schulleitungsmenü) | Genau 1 Arbeitsbereich mit 3 klaren Karten: *Daten prüfen*, *Meine Einsätze & Aufgaben*, *Meine Wünsche & Kenntnisse* | Eigene Wünsche (`wunsch` inkl. Sichtbarkeits-Schalter je Eintrag), eigene selbst gemeldete Kenntnisse, Bestätigung gemeinsamer Vereinbarungen, Korrekturhinweis bei fehlerhaften Stammdaten |
| **Sekretariat** *(im Verwaltungsnetz)* | **Nachweise & Fristen** | Fokussierte Arbeitsliste für Zertifikate/Pflichtnachweise und – sofern von der Schulleitung delegiert (Abschnitt 7.3) – Vertragsdaten externer Beschäftigter (kein Zugriff auf Wünsche, Vereinbarungen oder Varianten) | Pflichtnachweise (`person_qualifikation` mit Ablaufdatum), optional Vertragsdaten von Personal anderer Träger |

Fachschaften benötigen im Standardbetrieb **keine eigene Rolle und kein Schreibrecht** in Fachwerk: Ihre Vorschläge werden über strukturierte Vorlagen/Formulare eingeholt und von der Schulleitung importiert.

---

## 3. Seitenplan: Zuordnung aller 26 Sichten (Abschnitt 4) zu den 5 Arbeitsräumen

| Arbeitsraum | Enthaltene Sichten aus Abschnitt 4 | Hauptaufgabe im Schuljahr |
| --- | --- | --- |
| **1. Lagebild** *(Startseite)* | Offene Punkte, Wechsel im Halbjahr, komprimierte Ampel-Einstiege in Fachversorgung, kritische Aufgaben, Fristen und UV-Fortschritt | Schneller Überblick bei jedem Login („Was steht bis zum nächsten Termin an?“) |
| **2. Unterrichtsverteilung** | Lerngruppen & 📌-Vorbelegungen, optionaler Fachrahmen / Fachangebot, Fachschaftsstatus (Formulare & Import), fächerübergreifender Abgleich (Konflikte + Gesamtmatrix inkl. Epochen, Klassenleitungen, Schienen), Wunschbilanz & Vergleich Vorbelegung / Vorschlag / Entscheidung, Export | Geführter 5-Schritte-Prozess im Frühjahr/Frühsommer (Hauptzweck 1) |
| **3. Fächer & Vorschau** | Fachbilanz je Planstand, Fachpotenzial, Variantenvergleich (Umbesetzungen), Vorschau (2–5 Jahre nach Abgangssicherheit + aufrückende Jahrgänge), Mehrjahres-Zügigkeitsvorschau nach Prognoseszenario mit Ganzkurs-Korridor, Grundlagen der Ausschreibung (Fach-Teil) | Laufende Fachkontrolle und mittel-/langfristige Personalplanung (Hauptzweck 2) |
| **4. Aufgaben & GVP** | Aufgabenkatalog & Geschäftsverteilungsplan, Aufgabenblatt (mit Reserve & Wünschen), Ein-Personen-Aufgaben (4 Zustände), Anrechnungsbilanz je Topf, Schulprogramm-Deckung, Fristenliste (Pflichtnachweise, Wahlämter, Verträge), Abgleich rechtliche Prüfliste, Fortbildungsbedarf | Übersicht und Absicherung aller Aufgaben außerhalb des Unterrichts |
| **5. Kollegium** | Kollegiumsliste (erzeugtes Personaltableau), Personenblatt (erzeugtes Portfolio inkl. Einsatzgeschichte, Wünsche, Vereinbarungen, Planungshinweis), Abgangsvorschau je Person, Liste befristeter Kapazität, Belastungsbilanz, ungenutzte Qualifikationen, Wunsch-Bedarf-Abgleich, Liste der Gesprächsanlässe | Personalüberblick, Übergaben und Gesprächsvorbereitung |
| **System** *(dezent im Menüfuß)* | SVWS-Import (schmales Paket des lokalen Extraktors mit Diff-Prüfliste und Summenprobe), Stundentafel & Jahrgangsgerüst, Prognoseszenarien, Kataloge (`fach`, `qualifikation`), OIDC-/Paket-Einstellungen | 2–3× im Jahr beim Import und bei Stundentafel-Änderungen |

---

## 4. Detail-Abläufe der wichtigsten Ansichten

### 4.1 Lagebild (Startseite der Schulleitung)

Verzichtet bewusst auf dekorative Kennzahlen-Kacheln ohne Handlungsbezug. Zeigt vier handlungsorientierte Blöcke:

1. **Nächste Entscheidungen & Fristen:** chronologisch sortierte Liste (ablaufende Nachweise, endende Wahlämter/Verträge, Wechsel im Halbjahr, fällige Vereinbarungen, angekündigte Abgänge) – jeder Eintrag springt direkt zur betroffenen Aufgabe oder Person.
2. **Aktiver UV-Fortschritt** *(sichtbar während der Planungsphase)*: Fortschrittsbalken der Fachschafts-Rückläufe (z. B. *16 von 20 Fächern eingelesen*), Anzahl offener roter Konflikte, Direktlink *„Abgleich öffnen“*.
3. **Fachampel (Ausnahmen zuerst):** Fächer mit Unterdeckung, fachfremdem Unterricht oder absehbarer Lücke im nächsten Planstand; Klick öffnet das Fach in *Fächer & Vorschau*.
4. **Kritische Aufgaben außerhalb des Unterrichts:** Zähler-Chips für *Unbesetzt*, *Allein besetzt*, *Ohne Vertretung*, *Ohne zweite qualifizierte Person* mit den obersten 3–4 Fällen als Direktlinks.

### 4.2 Unterrichtsverteilung: 5-Schritte-Stepper mit Formular-Workflow

Die UV-Seite führt oben einen klaren **5-Schritte-Stepper**, zwischen dem jederzeit vor- und zurückgesprungen werden kann:

1. **Lerngruppen & Vorbelegungen:**  
   Tabellenansicht nach Fach (Klassenverband automatisch aus Stundentafel/Gerüst erzeugt, Kurse ergänzt, gekoppeltes Jahrespaar `HJ1`/`HJ2` für Epochenfächer, Kooperationskurse markiert). Direkt in der Zeile setzt die Schulleitung per 📌-Schalter einzelne **Vorbelegungen** (etwa Hauptfach-Kontinuität 5–7 oder mangels Alternative). Optionaler Tab *„Fachrahmen (optional)“* bleibt im Standard leer und wird nur bei Bedarf für Engpassfächer geöffnet.
2. **Fachschafts-Vorlagen ausgeben:**  
   Übersicht aller Fächer mit Status (`Offen` · `Vorlage ausgegeben` · `Eingelesen` · `Entschieden`). Ein Klick erzeugt je Fach (oder als ZIP-Gesamtpaket) das strukturierte **Fachschafts-Formular** (enthält die zu belegenden Lerngruppen, markierte 📌-Vorbelegungen, Vorgänger-Lehrkraft, geplante Klassenleitung, Epochen-Halbjahr, optional Schiene und freigegebene Wünsche).
3. **Rückläufe einlesen (Import-Prüfung):**  
   Drag-&-Drop-Zone für zurückgesendete Fachschafts-Formulare. Vor dem Speichern zeigt eine kompakte **Vorschau**: erkannte Zuordnungen, fehlende/unbekannte Kürzel, noch offene Lerngruppen und geänderte Vorbelegungen. Ein Klick übernimmt den Stand in `zuteilung` (Ebene *Vorschlag der Fachschaft*).
4. **Fächerübergreifender Abgleich (Herzstück):**  
   Zwei umschaltbare Ansichten auf denselben Datenbestand:
   - **Konfliktliste (Standardansicht):** Bündelt ausschließlich Abweichungen nach Schweregrad:
     - 🔴 *Stundensoll verletzt* (z. B. `HOF`: Chemie 18 + Mathe 5 = 23 vs. Soll 21,5 → `+1,5`; bei Epochenfächern mit `HJ1 / HJ2 / Ø`),
     - 🔴 *Offene Lerngruppen* ohne Lehrkraft,
     - 🟠 *Fachfremde Zuteilung* (fehlende Lehrbefähigung für Fach oder Stufe),
     - 🟡 *Hinweise* (doppelte Schiene, geplante Klassenleitung ohne Unterricht in ihrer Klasse, hohe Zahl an Korrekturgruppen als neutraler Zählhinweis, Abweichung über Toleranz eines optionalen Fachrahmens).
   - **Gesamtmatrix (Lehrkräfte × Fächer):** Kreuztabelle mit Spalten für jedes Fach, Gesamtstunden, Unterrichtssoll, Saldo und Anzahl Lerngruppen. Ein Klick auf einen Konflikt oder eine Zelle öffnet rechts die **Entscheidungs-Schublade**: Dort ändert die Schulleitung Zuteilungen in der Ebene *Entscheidung* – Vorbelegung (📌) und Fachschaftsvorschlag bleiben als dezente Referenz daneben sichtbar, und der Saldo aktualisiert sich sofort live.
5. **Entscheidung & Export:**  
   Zusammenfassung aller Abweichungen zwischen Fachschaftsvorschlag und Entscheidung (als Gesprächsgrundlage für Rückmeldungen an die Fachschaften), Schaltfläche *„Entscheidung festschreiben“* sowie zwei klar getrennte **Exporte**: **Weg 1** als strukturierte **Übergabeliste** in SVWS-Pflegereihenfolge (mit anschließendem Rückkontroll-Import als Abnahme für die Verwaltungsdaten) und **Weg 2** optional als **Untis-`GPU002.txt`** (nur für die Stundenplanung). Änderungen aus der Stundenplan-Rückkopplung (etwa Freistunden oder rechtlich gesicherte freie Tage bei Teilzeit) können gezielt nachgezogen werden.

### 4.3 Fächer & Vorschau (Fachbilanz, Mehrjahres-Korridor, Varianten)

Geteilt in eine schmale **Fachliste links** (mit Ampel, Ist/Soll, fachfremdem Anteil) und die **Detailfläche rechts** mit drei Reitern:

- **Reiter 1 – Aktuelle Fachbilanz & Fachpotenzial:** Soll vs. Ist je Stufe (getrennt nach Lehrbefähigung / Unterrichtserlaubnis / fachfremd), Fachpotenzial mit explizitem Hinweis auf gebundene Zweitfächer, sowie die Liste aller im Fach eingesetzten und zusätzlich qualifizierten Personen.
- **Reiter 2 – Mehrjahres-Vorschau & Zügigkeit (2–7 Jahre):** Oben Szenario-Umschalter (*Standardszenario „Dauerhaft 4-zügig“* vs. Vergleichsszenario *„Dreizügig ab 2027/28“*). Darunter eine übersichtliche Zeittafel/Grafik:
  - **Bedarfslinie:** Sek I exakt berechnet + Sek II als **Ganzkurs-Korridor** (Untergrenze bei voller Kursauslastung bis Obergrenze bei konstanter Kursgröße, neben dem proportionalen Trend und der aktuellen Auslastungsquote).
  - **Kapazitätsbalken:** gestapelt nach Sicherheit (*bleibender Bestand* · *angekündigte Abgänge* · *rechnerische Abgänge*).
  - Klick auf eine abgängige Person öffnet direkt ihre **Abgangsvorschau** in der Schublade.
- **Reiter 3 – Umbesetzung als Variante testen:** Schnelle Gegenüberstellung *Hauptplan vs. Variante V1 vs. Variante V2* in einer kompakten Vergleichstabelle über **alle betroffenen Fächer gleichzeitig** (damit sofort sichtbar wird, ob ein Tausch im Nachbarfach eine Lücke aufreißt).

### 4.4 Aufgaben & Geschäftsverteilung (GVP)

Nach der Einführung ersetzt dieser Arbeitsraum die separate Word- oder PDF-Datei des Geschäftsverteilungsplans vollständig: Der GVP ergibt sich unmittelbar aus `aufgabe` (`gvp_bereich`, `aufgabenbeschreibung`) und dem gültigen Planstand (`einsatz`).

Klassische **Master-Detail-Ansicht** mit direkter GVP-Ausgabe:
- **Oben:** kompakte Filter-Chips (*Alle*, *Unbesetzt*, *Allein besetzt*, *Ohne Vertretung*, *Ohne 2. qualifizierte Person*, *Rechtspflicht*, *Schulprogramm*), Reiter für **Anrechnungsbilanz je Topf** (Schulkontingent vs. Leitungszeit vs. zweckgebundene Zuweisungen), **Schulprogramm-Deckung** und **Fristenliste** sowie der primäre Knopf **„GVP erzeugen (Druck/PDF)“**.
- **Links:** Aufgabenliste mit GVP-Bereich, Zustands-Symbol, Soll/Ist-Köpfen und Anrechnungsstunden.
- **Rechts (Aufgabenblatt):** GVP-Bereich, sachliche `aufgabenbeschreibung` (insbesondere für genehmigungspflichtige Funktionsstellen nach BASS 21-02 Nr. 5/7), Herkunft/Fundstelle/Besetzungsweg (klar getrennt: *Schulleitung* vs. *Wahlamt*), aktuelle Träger (Rolle, Erfahrung aus Einsatzgeschichte, Abgangswarnung), darunter **weitere qualifizierte Personen im Haus** (Reserve) und **freigegebene Wünsche** (mit neutralem Hinweis, falls bei einer Person `ruecksprache_bis` gesetzt ist).
- **GVP-Ausgabe in drei synchronen Profilen (auf Knopfdruck):**
  - **Funktionsbezogener GVP (ohne Namen):** nach `gvp_bereich` (am Gymnasium vorbelegt nach BASS 21-02 Nr. 7 mit 1.1–1.5 und 2, ergänzt um eine eigene Werkzeuggruppe „Weitere: Gremien und Wahlämter“ außerhalb von Nr. 7) gegliederte Aufgabenstruktur mit `funktionsart` (ohne Besoldungsgruppen), `aufgabenbeschreibung`, organisatorischer Anbindung (`uebergeordnete_aufgabe_id`) und offenen `NN`-Funktionen – für dauerhafte Veröffentlichung ohne Personenbezug.
  - **Zuständigkeiten für das Kollegium:** erste Anlaufstellen und Zuständige (Leitung/Stellvertretung) – *ohne* Abgangsdaten, *ohne* Wünsche/Vereinbarungen und mit einem **Schalter „Anrechnungsstunden anzeigen / ausblenden“** (je nach Klärung mit Lehrerrat/Datenschutz).
  - **Vollständige Fassung für Schulleitung und Schulaufsicht:** vollständig mit namentlicher Besetzung, Vertretung, `funktionsart`, Anrechnungsstunden je Topf, Befristungen/Übergabeterminen, Fundstellen, Wahlperioden und Ausschreibungsdaten offener `NN`-Funktionen (direkt nutzbar für die jährliche Überprüfung nach BASS 21-02 Nr. 7).

### 4.5 Personenblatt (Schulleitung & Lehrkraft-Selbstauskunft)

Dieselbe klare Drei-Zonen-Struktur für beide Rollen – bei der Lehrkraft ohne Schulleitungsnavigation und ohne fremde Daten:

1. **Kopf (Schutzklasse 1 – SVWS):** Stammdaten, Status, wirksame Kapazität (`umfang_std` minus Ermäßigung/Abwesenheit/andere Schule plus Mehrleistung), Unterrichtssoll, aktueller Saldo, ggf. Befristung/Wechsel im Halbjahr. Bei der Lehrkraft ein unauffälliger Knopf *„Unstimmigkeit melden“*.
2. **Einsätze & Geschichte (Schutzklasse 1):** Aktueller Unterricht (Stunden + Lerngruppen), Aufgaben außerhalb des Unterrichts (mit Rolle, Anrechnungstopf, Wahlende) und einklappbare Einsatzgeschichte der letzten Jahre. Für die Schulleitung zusätzlich ein Direktknopf **„Abgangsvorschau simulieren“** (zeigt auf einen Klick alle Fächer und Aufgaben, die beim Ausscheiden dieser Person betroffen wären, inkl. interner Reserve).
3. **Qualifikationen, Wünsche & Vereinbarungen (Klassen 2 und 3, optisch getrennt):**
   - Formale Qualifikationen (`SVWS`) und selbst gemeldete Kenntnisse (`Selbstauskunft`).
   - **Wünsche (Klasse 2):** ausschließlich durch die Lehrkraft bearbeitbar. Jeder Wunsch hat einen klaren, selbsterklärenden **Sichtbarkeits-Schalter** (*🔒 Nur Schulleitung* · *👥 Auch Aufgabenplanung* · *📘 Auch eigene Fachschaft*) und zeigt sein Ablaufdatum an. Eine leere Wunschliste hat keinerlei Warnung oder Mahnung (Freiwilligkeit!).
   - **Vereinbarungen (Klasse 3):** nur für Schulleitung und betroffene Lehrkraft sichtbar, mit Bestätigungsstatus von beiden, Rückblick-Termin und gemeinsam gesetztem `ruecksprache_bis`-Schalter.

### 4.6 SVWS-Import-Assistent (zweistufig über lokalen Extraktor)

Da der Import nur zwei- bis dreimal im Schuljahr läuft, muss er **selbsterklärend und angstfrei** sein:
1. **Schmales Importpaket ablegen:** Der lokale Extraktor erzeugt aus der SVWS-SQLite-Sicherung (`.sqlite`/`.zip`) vor Ort ein minimales, prüfsummengesichertes Paket (ohne Schüler-Einzeldaten, ohne `Credentials`/`Benutzer`). Nur dieses Paket wird in Fachwerk hochgeladen; der Assistent zeigt Schema-Revision und Profil (klassisch oder zusätzlich `UV_*`).
2. **Prüfliste (Diff vor Übernahme):** Gruppiert nach *Neue Personen*, *Geänderte Kapazität*, *Abgleich mit geplanten Zeilen* (übereinstimmende Zeilen werden beim Wechsel auf „gültig“ bestätigt, echte Abweichungen vorgelegt; geplante Zeilen werden nie stillschweigend überschrieben) und *Datenqualitäts-Warnungen*.
3. **Automatische Summenprobe & Rückkontrolle:** Nach dem Import prüft das System sofort je Lehrkraft gegen die Detailtabellen des Pakets (Kurse/Leistungsdaten, `LehrerAnrechnung`, `LehrerEntlastung`/`LehrerMehrleistung`) und zeigt bei einer Rückkontrolle zusätzlich jede Abweichung gegenüber dem entschiedenen UV-Plan.

---

## 5. Typische Usability-Stolpersteine und Schutzmechanismen

| Risiko im Schulalltag | Schutzmechanismus in der Oberfläche |
| --- | --- |
| Planen im falschen Halbjahr oder in einer vergessenen Variante | Fixierte Kopfzeile mit Farbkodierung; Varianten-Banner immer sichtbar; nach Übernahme einer Variante direktes Aufräum-Angebot für verworfene Varianten. |
| Fachschaften fühlen sich durch „starren Rahmen“ bevormundet | Fachrahmen bleibt im Standard ausgeblendet/leer; Formulare enthalten nur Lerngruppen + klar markierte 📌-Vorbelegungen. |
| Medienbruch beim Einlesen der Fachschafts-Formulare | Strukturierte Vorlagen mit stabilen Lerngruppen-IDs, Drag-&-Drop-Import mit sofortiger Fehler- und Konfliktvorschau vor dem Speichern. |
| Überforderung von Lehrkräften bei der Selbstauskunft | Eigener, menüfreier Einstieg über OIDC; 3 klare Karten statt Fachjargon; kein Pflichtfeld, keine rote Warnung bei leeren Wünschen. |
| Scheingenauigkeit bei 5–7-Jahres-Prognosen | Gestrichelte Darstellung rechnerischer Abgänge; Ganzkurs-Korridor statt isolierter Kommazahl; Auslastungs-Hinweis sichtbar neben dem Trend. |
| Verwechslung von Schutzklassen | Klasse 2 (Wünsche) für Schulleitung strikt schreibgeschützt; Sichtbarkeits-Badge an jedem Wunsch; `ruecksprache_bis` zeigt in der Aufgabenplanung ausschließlich den neutralen Hinweis ohne Inhalt. |
