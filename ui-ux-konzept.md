# Fachwerk: Usability- und UI/UX-Konzept (Seitenplan und Abläufe)

**Status:** Konzeptentwurf zu Roadmap-Schritt B2 (bereinigt nach A4, Review und Dreier-Diskussion vor Stufe 0), Stand 17. Dezember 2026. Grundlage sind der Hauptentwurf (`gesamtwerkzeug-hauptentwurf.md`) und der Umsetzungsplan (`umsetzungsplan.md`). Die frühen Wireframe-Skizzen in `ui-ux-mockups.html` zeigen den ersten B2-Stand (vor A4 und vor dieser Überarbeitung); sie werden bewusst nicht doppelt nachgezogen, sondern in Stufe 0 direkt durch die echte Anwendung abgelöst.

Das Konzept beschreibt Informationsarchitektur, mentale Modelle, Rollen-Einstiege, Arbeitsabläufe und Fehlervermeidung mit dem Ziel maximaler Alltagstauglichkeit (Usability). Visuelles Design, Farben und Komponentenbibliothek sind bewusst nachrangig.

---

## 1. Sechs Usability-Leitprinzipien

1. **Arbeitsräume nach Aufgaben, nicht nach Datenbanktabellen.**  
   Das Datenmodell hat 22 fachliche Tabellen, und Abschnitt 4 nennt 26 Fragen der Schulleitung. Fachwerk bündelt alle Sichten in **fünf klare Arbeitsräume** für die Schulleitung, **eine reduzierte Startseite** für Lehrkräfte und **zwei fokussierte Arbeitslisten** für das Sekretariat. Nicht eingeführte Bausteine (insbesondere Selbstauskunft und Vereinbarungen) bleiben über die Schuleinstellungen vollständig ausgeblendet, statt dauerhaft „keine Angabe“ zu zeigen.
2. **Dauerhafte, unübersehbare Zeit- und Planstand-Orientierung (in der URL).**  
   Die häufigste Fehlbedienung in Planungssoftware ist das Arbeiten im falschen Schuljahr, Halbjahr oder in einer vergessenen Variante. Eine feste Kontextzeile ganz oben trennt **zwei unabhängige Wähler** und verankert beide in der Seitenadresse (URL), sodass mehrere Browser-Tabs parallel sicher funktionieren und niemals stille Kontextwechsel passieren:
   - **Zeitraum-Wähler:** Schuljahr mit explizitem Halbjahres-Schalter **`[1. HJ]` / `[2. HJ]`** innerhalb des gekoppelten Jahrespaars und klarer Status-Kennzeichnung (**Planung** bearbeitbar · **Gültig**: nur SVWS-geführte Zeilen gesperrt, Werkzeug-Aufgaben bleiben bearbeitbar · **Abgeschlossen**: deutliche Archiv-Hinweiszeile, vollständig schreibgeschützt).
   - **Stand-Wähler:** `Hauptplan` oder benannte `Variante` (Varianten existieren nur für `Planung`, nie für `gültig`). Bei aktiver Variante erscheint eine durchgehende Aktionsleiste über alle Arbeitsräume (*„Arbeitsvariante – zählt noch nicht · [Mit Hauptplan vergleichen] [Änderungen übernehmen] [Verwerfen]“*); globale Stammdaten-Änderungen (Personen, Kataloge) sind in einer Variante gesperrt bzw. klar vom Hauptplan getrennt.
   - **Globale Schnellsuche (`Strg+K`)** über Kürzel, Namen, Fächer, Aufgaben und Lerngruppen.
3. **Ausnahmen zuerst, echte Einheiten statt leerer Matrizen.**  
   Bei 80 Lehrkräften und 20 Fächern erschlägt eine unsortierte Vollansicht ebenso wie eine zu 91 % leere 80×20-Kreuztabelle. Übersichten ordnen **Blocker, Lücken, fachfremde Stunden und ablaufende Fristen nach oben**, nutzen konfigurierbare Toleranzen und den Zustand **„geklärt, bleibt so“** gegen Alarm-Müdigkeit und arbeiten immer auf der fachlich richtigen Entscheidungseinheit (in der Unterrichtsverteilung ist das die **Lerngruppe**, nie eine isolierte Fachsumme).
4. **Zwei-Wege-Quervernetzung ohne Kontextverlust.**  
   Jede Person, jede Aufgabe, jedes Fach und jede Lerngruppe ist überall klickbar. Detailansichten öffnen sich zunächst in einer **Detail-Schublade am rechten Rand**, ohne die Arbeitstabelle wegzunavigieren; ein weiterer Klick wechselt bei Bedarf in die Vollansicht.
5. **Ehrliche Datenherkunft und Unsicherheit sichtbar machen.**  
   - **Quelle & Stand:** Importierte SVWS-Zeilen tragen ein dezentes Kennzeichen (`SVWS`), eigene Einträge sind als `Geplant` bzw. `Manuell` markiert. Im Lehrkräfte-Portal steht immer der exakte Datenstand und Übertragungsstatus.
   - **Sicherheit:** Rechnerische Abgänge sind klar von angekündigten/feststehenden getrennt; mehrjährige Oberstufen-Prognosen zeigen immer den **Ganzkurs-Korridor** neben dem proportionalen Rechenwert.
   - **Schutzklassen:** Klasse 2 (Selbstauskunft/Wünsche) und Klasse 3 (Vereinbarungen) stehen in klar abgesetzten Bereichen mit sichtbarer Angabe, wer sie lesen darf.
6. **Übersicht statt Automatik, angstfreies Ändern.**  
   Es gibt keine „Auto-Verteilen“-Knöpfe und keine Eignungs-Rankings. Eine rechnende Suche gibt es nur beim Ausfall einer Lehrkraft (4.2a): Sie zeigt mehrere Rechenwege, auswählen und übernehmen muss die Schulleitung. Stattdessen zeigt jede erwogene Umbesetzung sofort eine **Zwei-Seiten-Live-Wirkung** (abgebende und aufnehmende Person, gelöste und neu entstehende offene Punkte). Änderungen speichern sofort mit **Rückgängig (`Strg+Z`)**, benannten Sicherungspunkten („vor Gespräch mit Fachschaft Mathematik“) und dem direkten Weg *„Ab hier als Variante testen“*.

---

## 2. Rollen-Einstiege (geteilte Netzarchitektur & Better Auth)

Netz-Erreichbarkeit und Anmeldung sind strikt getrennt: Der **Kern** (Schulleitung, Stellvertretung, Sekretariat) läuft abgeschirmt im **Verwaltungsnetz** (Anmeldung über Better Auth mit lokalem 2FA/TOTP oder – sofern erreichbar – OIDC). Für Lehrkräfte läuft ab Stufe 4 außerhalb ein **schlanker Eingabeteil** nach dem Muster des externen Notenmanagers mit erweiterbarer **OIDC-Anbindung** (z. B. Keycloak) und verschlüsseltem Paketaustausch. Vor Stufe 4 übernimmt das **Druck-Personenblatt** (Schutzklasse 1) die stille Kontrolle zu Schuljahresbeginn.

| Rolle | Einstieg nach Anmeldung | Sichtbare Bereiche | Schreibrechte |
| --- | --- | --- | --- |
| **Schulleitung / Stellvertretung** *(im Verwaltungsnetz)* | **Lagebild** | Alle 5 Arbeitsräume + Systembereich (SVWS-Importpaket, Stundentafel/Kataloge, Einstellungen) | Alles außer Klasse 2 (Wünsche/Selbstauskunft sind schreibgeschützt für die SL); Klasse 3 nur gemeinsam bestätigt |
| **Stundenplanung** *(optional, falls nicht Stellvertretung)* | **UV-Abgleich (lesend)** | Nur Lesezugriff auf Unterrichtsverteilung & Exportlisten (keine Wünsche, Vereinbarungen oder GVP-Entwürfe) | Nur Klärungsnotizen an betroffenen Lerngruppen (oder rein über Dateiaustausch) |
| **Sekretariat** *(im Verwaltungsnetz)* | **Sekretariat (2 Reiter)** | Genau **2 Arbeitslisten**: (1) *Nachweise & Fristen* (mit Handlung „neuen Nachweis eintragen“ statt „Verlängern“) und (2) *Im SVWS zu berichtigen* (druckbare Datenqualitäts-Liste aus dem Import) sowie optional Vertragsdaten externer Beschäftigter | Pflichtnachweise (`person_qualifikation` mit Bescheinigungsdatum), Abhaken von Berichtigungshinweisen, optional Vertragsdaten Personal anderer Träger |
| **Lehrkraft** *(ausgelagerter OIDC-Eingabeteil, ab Stufe 4)* | **Mein Personenblatt** (kein Schulleitungsmenü) | Genau 1 Arbeitsbereich mit sichtbarem **Datenstand** und 3 klaren Karten: *Daten prüfen* (inkl. 4-Stationen-Rückmeldung), *Meine Einsätze & Aufgaben*, *Meine Wünsche & Kenntnisse* | Eigene Wünsche (`wunsch` mit Radio-Auswahl für Sichtbarkeit, echte Löschung bei Rückzug), selbst gemeldete Kenntnisse, Bestätigung gemeinsamer Vereinbarungen, Meldung von Unstimmigkeiten |

Fachschaften benötigen im Standardbetrieb **keine eigene Rolle und kein Schreibrecht** in Fachwerk: Ihre Vorschläge werden über Vorlagen (Druck + Erfassungsraster bzw. Excel) eingeholt und von der Schulleitung erfasst bzw. eingelesen.

---

## 3. Seitenplan: Zuordnung aller 26 Sichten (Abschnitt 4) zu den 5 Arbeitsräumen

| Arbeitsraum | Unteransichten & enthaltene Sichten aus Abschnitt 4 | Hauptaufgabe & Ausbaustufe |
| --- | --- | --- |
| **1. Lagebild** *(Startseite)* | **Jahreslauf & begonnene Vorgänge** (z. B. pausierter Import-Entwurf, Erststart-Checkliste bei leerem Bestand), Offene Punkte, Wechsel im Halbjahr, Fachampel, kritische Aufgaben, UV-Fortschritt | Schneller Überblick bei jedem Login (*„Was steht an? Wo war ich stehen geblieben?“*) – ab Stufe 1a |
| **2. Unterrichtsverteilung** | Geführter **6-Schritte-Prozess**: (1) Ausgangslage des Planjahrs (inkl. Platzhalter-Stellen), (2) Lerngruppen & 📌-Vorbelegungen (optional Fachrahmen), (3) Vorlagen ausgeben, (4) Rückläufe erfassen/einlesen, (5) Abgleich mit **4 Sichten** (*Offene Punkte*, *Tafel Klassen × Fächer*, *Kursliste*, *Lehrkräfte mit Saldo*), (6) schrittweise festschreiben, `uv_fassung` & Export (Übergabeliste, Einsatzmitteilung, Klassenübersicht, optional `GPU002.txt`) | Jährliche Unterrichtsverteilung im Frühjahr/Frühsommer (Hauptzweck 1) – Stufe 2 |
| **3. Fächer & Vorschau** | **Schulweite Fächer-Übersicht** (links) + Fachdetails: Fachbilanz & Fachpotenzial, Mehrjahres-Vorschau (2–7 Jahre nach Abgangssicherheit + Prognoseszenarien + Ganzkurs-Korridor), **gemeinsame Grundlagen der Ausschreibung** (Fach + Aufgaben), Zugriff auf den kontextübergreifenden Variantenvergleich | Laufende Fachkontrolle und mittel-/langfristige Personalplanung (Hauptzweck 2) – Stufe 1a/1b |
| **4. Aufgaben & GVP** | **Hierarchischer GVP-Baum** (inkl. `NN`-Rückfallzuständigkeit), Aufgabenblatt (Reserve & Wünsche), Kompakttabelle Klassenleitungen, Ein-Personen-Aufgaben (4 Zustände), Anrechnungsbilanz je Topf, Schulprogramm-Deckung, Fristenliste, rechtliche Prüfliste, Fortbildungsbedarf, **GVP-Ausgabe (3 Profile) & `gvp_fassung`** | Übersicht, rechtliche Absicherung und direkter Geschäftsverteilungsplan – Stufe 3 |
| **5. Kollegium** | Genau **3 klare Unteransichten** statt versteckter Einzelsichten: (1) *Kollegiumsliste, Befristungen & Wechsel im Halbjahr* (erzeugtes Personaltableau + Personenblatt inkl. Druck + Abgangsvorschau), (2) *Belastungsbilanz & ungenutzte Qualifikationen*, (3) *Gesprächsanlässe & Wunsch-Bedarf-Abgleich* | Personalüberblick, Übergaben und Gesprächsvorbereitung – Basis (1) in Stufe 1a/1b, (2)–(3) in Stufe 3/4 |
| **System** *(dezent im Menüfuß)* | SVWS-Import-Assistent (Importpaket, Übergang `Planung → gültig`, Rückkontrolle), Stundentafel & Jahrgangsgerüst, Prognoseszenarien, Kataloge (`fach`, `qualifikation`), Schuleinstellungen (Datenschutz-Schalter, Toleranzen, Korrekturgruppen-Regel), Sicherungspunkte, OIDC-/Paket-Steuerung | 2–3× im Jahr beim Import, bei Einrichtung und für Sicherungspunkte |

---

## 4. Detail-Abläufe der wichtigsten Ansichten

### 4.1 Lagebild (Startseite der Schulleitung)

Verzichtet bewusst auf dekorative Kennzahlen-Kacheln ohne Handlungsbezug. Zeigt vier handlungsorientierte Blöcke:

1. **Jahreslauf & begonnene Vorgänge:** Zeigt den aktuellen Stand im Schuljahreskalender sowie unterbrochene Arbeiten (z. B. *„SVWS-Import 2026/27-2: 4 von 9 Prüfpunkten offen – fortsetzen“*). Solange der Bestand noch leer ist, führt hier die **Erststart-Checkliste** (Abschnitt 4.7) durch die Einrichtung.
2. **Nächste Entscheidungen & Fristen:** chronologisch sortierte Liste (ablaufende Nachweise, endende Wahlämter/Verträge, Wechsel im Halbjahr, fällige Vereinbarungen, angekündigte Abgänge, offene Rückmeldungen aus dem Kollegium) – jeder Eintrag springt direkt zur betroffenen Stelle.
3. **Aktiver UV-Fortschritt** *(während der Planungsphase)*: Fortschritt der Fachschafts-Rückläufe (z. B. *16 von 20 Fächern eingelesen*), Zähler offener Blocker und zu entscheidender Punkte, Direktlink *„Abgleich öffnen“*.
4. **Fachampel & kritische Aufgaben (Ausnahmen zuerst):** Fächer mit Unterdeckung, fachfremdem Unterricht oder absehbarer Lücke; ab Stufe 3 daneben Zähler-Chips für *Unbesetzt*, *Allein besetzt*, *Ohne Vertretung*, *Ohne 2. qualifizierte Person*.

### 4.2 Unterrichtsverteilung: 6-Schritte-Stepper und neues Abgleich-Modell

Die UV-Seite führt oben einen klaren **6-Schritte-Stepper**, zwischen dem jederzeit vor- und zurückgesprungen werden kann:

1. **Ausgangslage des Planjahrs:**  
   Bevor einzelne Lerngruppen verteilt werden, prüft die Schulleitung die Gesamtbilanz des Planjahrs: Wer steht in `1. HJ` und `2. HJ` zur Verfügung, welche Abgänge, Rückkehrer, Befristungen, Abordnungen und **Platzhalter-Lehrkräfte** (`ist_platzhalter = ja`, z. B. „N. N. Chemie/Mathe“) sind eingerechnet, und wie steht die verfügbare Gesamtstunden-Kapazität gegen den geschätzten Gesamtbedarf?
2. **Lerngruppen & Vorbelegungen:**  
   Tabellenansicht nach Fach im gekoppelten Jahrespaar (`gilt_in`: `beide`, `nur 1. HJ`, `nur 2. HJ`; Kooperationskurse markiert). Die Schulleitung setzt einzelne **📌-Vorbelegungen** direkt in der Zeile oder als **Sammelaktion** (*„Gewählte Zeilen mit bisheriger Lehrkraft vorbelegen“*, etwa für Kontinuität in Jahrgängen 6/7 oder Q2). **Verbindliche 📌-Regel:** Eine Vorbelegung ist von der Schulleitung gesetzt; die Fachschaft kann in der Bemerkung widersprechen, die Zelle aber nicht still überschreiben. Der optionale Tab *„Fachrahmen (optional)“* bleibt im Standard leer.
3. **Fachschafts-Vorlagen ausgeben:**  
   Statusliste je Fach (`Offen` · `Vorlage ausgegeben` · `Eingelesen` · `Entschieden`). Erzeugt je Fach zuerst ein **klares Druckblatt** (niedrigste Hürde für Fachkonferenzen) und ergänzend eine geschützte **Excel-Vorlage** (`exceljs`, mit freigegebenem Filtern/Sortieren). Stunden einer Person in anderen Fächern stehen bewusst *nicht* auf der Fachschaftsvorlage, weil sie während des Ausfüllens schon veraltet wären.
4. **Rückläufe erfassen & einlesen:**  
   Zwei gleichwertige Wege: zügiges **Erfassungsraster direkt am Bildschirm** (Kürzel tippen, Pfeiltasten weiter – ideal für abgegebene Papierblätter) oder Drag-&-Drop-Import der Excel-Vorlage über dieselbe **Vergleichsansicht („Quelle gegen Entscheidung“)**. Durch die Ebenen-Überlagerung (`Entscheidung > Vorbelegung > Vorschlag`) überschreibt ein korrigierter Fachschaftsrücklauf niemals bereits getroffene Schulleitungs-Entscheidungen; geänderte 📌-Zeilen erscheinen als Abweichung. Hat eine Fachschaft nichts geliefert, entscheidet die Schulleitung direkt im Raster.
5. **Fächerübergreifender Abgleich (Herzstück – 4 Sichten statt leerer Kreuztabelle):**  
   Alle vier Sichten arbeiten auf demselben Bestand; die 80×20-Kreuztabelle (`Lehrkräfte × Fächer`, zu ~91 % leer) entfällt als Arbeitsfläche und bleibt nur als optionaler Druck:
   - **Sicht 1 – Offene Punkte (3 Dringlichkeitsstufen mit Status):**
     - 🔴 **Blocker:** unbesetzte Lerngruppe, Zuteilung an eine im Zeitraum abwesende/ausgeschiedene Person, harte Deputatsüberschreitung über oberer Grenze, unmöglicher Zeitschnitt.
     - 🟠 **Bewusst zu entscheiden:** Saldo außerhalb der konfigurierten Toleranz (aber unter der harten Grenze; bei Epochenfächern ehrlich über `1. HJ`, `2. HJ` und Jahresdurchschnitt geprüft), fachfremde Zuteilung, Abweichung eines Fachschaftsvorschlags von einer 📌-Vorbelegung, Vorbereitungsdienst über selbstständigem Unterricht.
     - 🟡 **Hinweise:** Klassenleitung ohne Unterricht in der eigenen Klasse, viele Korrekturgruppen, Lehrkraftwechsel in fortgeführter Lerngruppe (besonders Q1 → Q2), doppelte Schiene (sofern gepflegt).
     - Jeder Punkt trägt einen Zustand: **`offen`**, **`in Klärung`** (kurze Notiz an der Lerngruppe/dem Punkt – nie an der Person; wird mit Abschluss des Planjahrs gelöscht) oder **`geklärt, bleibt so`** (mit Kurzbegründung, z. B. „Ausgleich im 2. HJ“).
   - **Sicht 2 – Tafel `Klassen × Fächer` (Sek I):** Kompakte Tafel (ca. 26 Klassen × 13 Fächer) mit Lehrkraft-Kürzel direkt in der Zelle und **Tastatureingabe** (Kürzel tippen, mit Pfeiltasten weiter).
   - **Sicht 3 – Kursliste:** Alle Kurse (Oberstufe, WP, Religion, 2. Fremdsprache, Kooperationen) filterbar nach Jahrgang, Fach, Status und Schiene, ebenfalls per Tastatur bearbeitbar.
   - **Sicht 4 – Lehrkräfte mit Saldo:** Kompakte Liste aller ~80 Personen mit Fächeraufteilung (`Ch 18 · M 5`), Unterrichtssoll, Saldo (sortierbar nach negativem Saldo = freie Stunden für offene Gruppen!), Teilzeit, Korrekturgruppen und neutralem `Rücksprache`-Hinweis.
   - **Die zwei Schubladen im Abgleich:**
     - **Schublade der Lerngruppe (Ort jeder Entscheidung):** Kopf (Fach, Klasse/Kurs, Stunden, Halbjahre, Vorgänger, Schülerzahl), darunter die drei Zeilen **Vorbelegung · Vorschlag · Entscheidung** (nur die dritte ist bearbeitbar). Zeigt sofort die **Zwei-Seiten-Live-Wirkung** auf abgebende und aufnehmende Person samt gelösten/neuen offenen Punkten, eine **neutrale Liste qualifizierter Lehrkräfte** (feste alphabetische Ordnung nach Kürzel mit Saldo, Fachstunden und Hinweis „unterrichtet die Klasse schon“ – keine Eignungs-Sortierung), einen direkten **1:1-Tauschdialog** zweier Lerngruppen, Teilung/Doppelbesetzung sowie **„ab Datum“** für einen Lehrkraftwechsel zum 1. Februar oder 1. November.
     - **Schublade der Person (Kontrolle):** Unterrichtssoll als sichtbare Rechnung in einer Zeile, alle Lerngruppen über alle Fächer je Halbjahr (Klick öffnet die Lerngruppen-Schublade mit Rückweg), stundenplanrelevante Eckdaten (Teilzeit, andere Schule, Oberstufenkurse, Korrekturgruppen), neutraler Hinweis `Rücksprache`.
   - **Rückgängig & Varianten:** Sofort-Speichern mit `Strg+Z` für die letzte Handlung, *„Zurück auf Vorschlag“* je Lerngruppe, benannter **Sicherungspunkt** („vor Gespräch mit Fachschaft Mathematik“) und *„Ab hier als Variante testen“*.
6. **Schrittweise festschreiben, Nachbesserung & Export:**  
   - **Je Fach** abschließbar (gesperrt, Rückmeldeblatt inkl. freiwilliger Kurzbegründung je Abweichung druckbar; *„wieder öffnen“* bleibt möglich).
   - **Benannte UV-Fassungen** (`uv_fassung`, z. B. *„Fassung 1 vom 20.06.“*): danach ist nichts starr gesperrt – spätere Änderungen durch Ausfälle oder Stundenplan-Rückkopplung (Freistunden, freie Teilzeittage; als Klärung an der Lerngruppe erfasst) erscheinen automatisch als **Änderungsliste seit der letzten Fassung**.
   - **Ausgaben:** **Einsatzmitteilung je Lehrkraft** und **Übersicht je Klasse** als Druck (sofortiger Nutzen schon vor Stufe 4), **Weg 1** als strukturierte **Übergabeliste** in SVWS-Pflegereihenfolge (vollständig oder als Delta seit letzter Fassung; Abnahme über den einheitlichen Rückkontroll-Import), sowie optional **Weg 2** als Untis-`GPU002.txt` (Extra 2b).

*Qualitätssicherung vor Baubeginn von Stufe 2:* Kurze Bedienprobe des Abgleichs an der vollständigen 78-Personen-Musterschule mit drei festen Aufgaben (HOF-Konflikt lösen, drei offene Lerngruppen besetzen, freie Kapazität in Mathematik finden).

### 4.2a Ausfall einer Lehrkraft durchrechnen (`/varianten/ausfall`)

Für längere Abwesenheiten (Elternzeit, Krankheit über Wochen, Abgang), nicht für den täglichen Vertretungsplan: Ein Stundenplan mit Uhrzeiten ist nicht vorhanden, die Seite weist darauf hin. Einstieg aus Personenblatt, Personen-Schublade, Unterrichtsverteilung und Varianten.

1. **Person und Zeitraum** wählen, vorbelegt ist das aktive Halbjahr.
2. **Betroffene Lerngruppen** ansehen und bei Bedarf abwählen. Je Lerngruppe stehen direkte Übernahmen, Ketten (B übernimmt und gibt dafür eine eigene Lerngruppe an C ab, höchstens drei Schritte) und die Gründe, warum andere Qualifizierte nicht direkt infrage kommen. Eine Übernahme lässt sich festlegen. Weitere Aufgaben der Person ohne eingetragene Vertretung erscheinen als Hinweis.
3. **Möglichkeiten für alle Lerngruppen zusammen** vergleichen, wahlweise sortiert nach offenen Stunden, zusätzlichen Wechseln oder Saldo-Abweichung. Gleichstand entscheidet das Kürzel. Die Reihenfolge ist keine Empfehlung, Punkte für Personen gibt es nicht, Wünsche gehen nicht ein.
4. **Folgen** ansehen (Saldo vorher und nachher, betroffene Klassen, offene Lerngruppen, neue und entfallende Prüfpunkte) und als Variante anlegen. Der Plan ändert sich erst mit der Übernahme der Variante. Im gültigen Halbjahr führt das SVWS, dort gibt es keine Variante. Stattdessen wird die **Umbesetzungsliste** gedruckt (Wechsel in der Reihenfolge der Ketten, offene Lerngruppen, Salden) und nach der Entscheidung von Hand ins SVWS eingetragen. In der Planung steht der Druck zusätzlich bereit.

Für Folgen und Variante prüft der Server die Auswahl noch einmal nach denselben Regeln wie die Suche. Harte Ausschlüsse sind Abwesenheit, Abgang oder Befristungsende im Zeitraum, fehlende Qualifikation, die Saldo-Obergrenze, die Grenze im Vorbereitungsdienst, bestehende Doppelbesetzung, eigener Unterricht in derselben Schiene, 📌-Vorbelegungen und entschiedene Fächer. Die Suche geht nach steigender Zahl zusätzlicher Wechsel vor und hat eine feste Zahl von Rechenschritten. Wird sie erreicht, steht auf der Seite, bis zu wie vielen Wechseln das Ergebnis gesichert ist.

### 4.3 Fächer & Vorschau (Fachbilanz, Mehrjahres-Korridor, Ausschreibungen)

Geteilt in die **schulweite Fachliste links** (mit Ampel, Ist/Soll, fachfremdem Anteil) und die **Detailfläche rechts** mit drei Reitern:

- **Reiter 1 – Aktuelle Fachbilanz & Fachpotenzial:** Soll vs. Ist je Stufe (getrennt nach Lehrbefähigung / Unterrichtserlaubnis / Unterrichtspraxis / fachfremd), Fachpotenzial mit explizitem Hinweis auf gebundene Zweitfächer, sowie die Liste aller im Fach eingesetzten und zusätzlich qualifizierten Personen.
- **Reiter 2 – Mehrjahres-Vorschau & Zügigkeit (2–7 Jahre):** Oben Szenario-Umschalter (*Standardszenario* vs. *Vergleichsszenario*). Zeigt Sek-I-Bedarf exakt + Sek-II-Bedarf als **Ganzkurs-Korridor** (Untergrenze bei Richtgröße bis Obergrenze bei konstanter Kursgröße, neben proportionalem Trend und Auslastung) gegen nach Sicherheit gestapelte Kapazität (*bleibender Bestand · angekündigte Abgänge · rechnerische Abgänge*). Klick auf eine abgängige Person öffnet direkt ihre Abgangsvorschau in der Schublade.
- **Reiter 3 – Grundlagen der Ausschreibung (Fach + Aufgaben):** Führt für ein Fach die Mehrjahres-Lücke und die betroffenen Sonderaufgaben aus den Abgangsvorschauen auf einer Seite zusammen, damit die Schulleitung sachlich trennt, was in die Ausschreibung muss und was intern besetzbar ist.

Der **Variantenvergleich** (Hauptplan vs. Delta-Variante über alle betroffenen Fächer und Salden hinweg) ist kontextübergreifend direkt über die Varianten-Leiste am oberen Rand erreichbar.

### 4.4 Aufgaben & Geschäftsverteilung (GVP)

Ersetzt nach Einführung in Stufe 3 die separate Word-/PDF-Datei des Geschäftsverteilungsplans vollständig: Der GVP ergibt sich direkt aus `aufgabe` (`gvp_bereich`, `gvp_sortierung`, `funktionsart`, `aufgabenbeschreibung`, `uebergeordnete_aufgabe_id`) und den gültigen Einsätzen.

- **Oben:** kompakte Filter-Chips (*Alle*, *Unbesetzt*, *Allein besetzt*, *Ohne Vertretung*, *Ohne 2. qualifizierte Person*, *Rechtspflicht*, *Schulprogramm*), Reiter für **Klassenleitungen (Kompakttabelle)**, **Anrechnungsbilanz je Topf**, **Schulprogramm-Deckung** und **Fristenliste** sowie der primäre Knopf **„GVP prüfen & ausgeben“**.
- **Links (Hierarchischer GVP-Baum):** nach `gvp_bereich` und `gvp_sortierung` gegliedert (Reihenfolge bearbeitbar), mit sichtbarer organisatorischer Anbindung (`uebergeordnete_aufgabe_id` als `NN`-Rückfallzuständigkeit), Zustands-Symbol, Soll/Ist-Köpfen und Anrechnungsstunden.
- **Rechts (Aufgabenblatt):** GVP-Bereich, `funktionsart`, sachliche `aufgabenbeschreibung`, Herkunft/Fundstelle/Besetzungsweg (klar getrennt: *Schulleitung* vs. *Wahlamt* – bei Wahlämtern wird nur das Ergebnis eingetragen, nichts geplant), aktuelle Träger (Rolle, Erfahrung aus Einsatzgeschichte, Abgangswarnung; unterjähriger Wechsel „ab 2. HJ“ als einzelne Handlung), darunter **weitere qualifizierte Personen im Haus** (Reserve) und – sofern freigeschaltet – **freigegebene Wünsche** (inkl. neutralem `ruecksprache_bis`-Hinweis).
- **Vorab-Prüfung, `gvp_fassung` & drei GVP-Ausgaben mit Verwechslungsschutz:**
  - Vor der Ausgabe erscheint eine kurze **Prüfliste** (Aufgaben ohne Bereich, Funktionsstellen ohne Beschreibung, unbesetzte Pflichtfunktionen, Leitungsrollen mit baldigem Abgang) mit Direkt-Sprüngen – als Hinweis, nicht als Sperre.
  - **Fassung festhalten (`gvp_fassung`):** Nummer, Stand und später die Daten zu Prüfung (BASS 21-02 Nr. 7), Benehmen und Genehmigung; erzeugt automatisch die **Änderungsliste gegenüber der Vorfassung** und hält die drei Dateien unveränderlich aufbewahrt. Entsteht der GVP aus einem `Planung`-Stand, trägt jede Seite das Wasserzeichen „Entwurf“.
  - **Drei klare, unverwechselbare Ausgaben** (mit Ausgabe-Name, Fassung und Datum in jeder Fußzeile):
    1. **„Aufgabenstruktur (ohne Namen)“:** funktionsbezogener GVP nach BASS 21-02 Nr. 7 (1.1–1.5, 2 + eigene Werkzeuggruppe Gremien/Wahlämter) ohne Personennamen.
    2. **„Zuständigkeiten (Kollegium)“:** Zuständige (Leitung/Stellvertretung) ohne Abgangsdaten und ohne Wünsche; der Schalter **„Anrechnungsstunden anzeigen“** steht standardmäßig auf **aus**.
    3. **„Vollfassung (Schulleitung und Schulaufsicht)“:** mit deutlicher Fußzeile **„nicht zur Veröffentlichung“** – vollständig inkl. Anrechnungstöpfen, Befristungen, Fundstellen und `NN`-Ausschreibungsdaten.

### 4.5 Personenblatt (Schulleitung & Lehrkraft-Selbstauskunft)

Dieselbe klare Drei-Zonen-Struktur für beide Rollen – in Stufen 1–3 bereits als **Druck-Personenblatt** (Tatsachenteil Kl. 1) nutzbar, ab Stufe 4 zusätzlich interaktiv im ausgelagerten OIDC-Eingabeteil:

1. **Kopf (Schutzklasse 1 – SVWS):** Stammdaten, Status, **sichtbare Kopfrechnung** des Unterrichtssolls (`Pflichtstunden − Ermäßigung − Abwesenheit − andere Schule + Mehrleistung − Anrechnung = Unterrichtssoll`), aktueller Saldo, Befristung/Wechsel im Halbjahr. Im Portal steht ganz oben unübersehbar der **Datenstand** (*„Stand der Daten: 3. Februar“*) und nach dem Speichern eines Wunschs der Übertragungsstatus (*„gespeichert, wird beim nächsten Abgleich übertragen“*).
2. **„Unstimmigkeit melden“ als 4-Stationen-Ablauf:** (1) Lehrkraft wählt die betroffene Angabe und schreibt einen kurzen Satz (mit ausdrücklichem Hinweis, dort keine Gründe für Ermäßigungen oder Abwesenheiten einzutragen); (2) Meldung erscheint im Lagebild der Schulleitung; (3) Schulleitung antwortet mit einem von drei Status (*wird im SVWS berichtigt* → wandert auf die Sekretariatsliste · *im Werkzeug berichtigt* · *Angabe stimmt*, mit kurzer Antwort); (4) Lehrkraft sieht den aktuellen Status ihrer Meldung.
3. **Einsätze & Geschichte (Schutzklasse 1):** Aktueller Unterricht (Stunden + Lerngruppen), Aufgaben außerhalb des Unterrichts (Rolle, Anrechnungstopf, Wahlende) und einklappbare Einsatzgeschichte. Für die Schulleitung zusätzlich der Direktknopf **„Abgangsvorschau simulieren“**.
4. **Qualifikationen, Wünsche & Vereinbarungen (Klassen 2 und 3, erst sichtbar wenn aktiviert):**
   - Formale Qualifikationen (`SVWS`) und selbst gemeldete Kenntnisse (`Selbstauskunft`).
   - **Wünsche (Klasse 2):** ausschließlich durch die Lehrkraft bearbeitbar. Sichtbarkeit über explizite **Radio-Auswahl** (*🔒 Nur Schulleitung* [Standard / Privacy by Default] · *👥 Auch Aufgabenplanung* · *📘 Auch eigene Fachschaft*) statt fehleranfälligem Klick-Zyklus; sichtbares Ablaufdatum; zurückgezogene Wünsche werden im Kern **echt gelöscht** (nicht nur ausgeblendet). Keine Warnung bei leerer Wunschliste.
   - **Vereinbarungen (Klasse 3):** nur für Schulleitung und betroffene Lehrkraft sichtbar; **Zwei-Seiten-Bestätigung** mit automatischem Reset der Bestätigung bei inhaltlicher Änderung sowie gemeinsam gesetztem `ruecksprache_bis`-Schalter.

### 4.6 SVWS-Import-Assistent (zweistufig, unterbrechbar, ohne Scheinfragen)

1. **Paket prüfen & Modus wählen (vor dem Hochladen):** Die Upload-Fläche **weist rohe `.sqlite`-Dateien bereits im Browser per Magic-Bytes-Prüfung ab** (mit Verweis auf den lokalen CLI-/Browser-WASM-Extraktor). Bei einem gültigen `fachwerk-import.v1.json` zeigt die Seite schon vor dem Hochladen Kopfdaten, Zählung und Diagnose sowie **drei explizite Modi**: *(a) Laufenden Stand aktualisieren*, *(b) Übergang `Planung → gültig` inkl. Rückkontrolle* oder *(c) rein lesender Rückkontroll-Abgleich*. Pakete einer anderen Schule oder unbekannten Hauptversion werden abgewiesen, ältere Stände mit Warnung markiert, unveränderte Pakete als „keine Änderungen“ erkannt.
2. **Prüfliste in drei Handlungsarten (Diff vor Übernahme):** Vor dem Schreiben legt Fachwerk automatisch einen Sicherungspunkt (`VACUUM INTO`) an. Statt Scheinfragen für SVWS-geführte Felder gliedert sich die Prüfliste in:
   - **Zur Kenntnis:** neue Personen/Fächer, geänderte Kapazität, neue Lehrbefähigungen, vollzogene Abgänge – gesammelt bestätigen (beim Erstimport kompakte Zusammenfassung mit Stichproben).
   - **Zu entscheiden:** echte Abweichungen von geplanten Zeilen (inkl. manueller Zuordnung geplanter zu eingelesenen Lerngruppen in derselben Vergleichsansicht wie beim Fachschaftsrücklauf), Aufteilung gebündelter `LehrerAnrechnung`-Zeilen (Split-Widget), unklare Klassenleitungen, `EpochU`, Kooperationen. **Jede Antwort wird gemerkt** und beim nächsten Import als „wie beim letzten Mal“ vorbelegt.
   - **Im SVWS zu berichtigen:** uneinheitliche/fehlende Wochenstunden, Lerngruppen ohne Lehrkraft, unbestätigter Kopplungsverdacht, doppelte Kürzel – wandert direkt als druckbare Arbeitsliste in den Arbeitsraum *Sekretariat* und hakt sich beim Folgeimport automatisch ab.
   - **Unterbrechbar:** Der Import-Entwurf lässt sich jederzeit parken (erscheint im Lagebild) oder bis zum letzten Schritt verwerfen.
3. **Automatische Summenprobe *vor* der Übernahme:** Vergleicht noch vor dem Schreiben je Lehrkraft gegen die **Detailtabellen aus dem Importpaket** (Kurse/Leistungsdaten, `LehrerAnrechnung`, `LehrerEntlastung`/`LehrerMehrleistung`). Jede Abweichung (`> 0,01 Std.`) stoppt zur Klärung.

### 4.7 Erststart und leere Zustände

Ein leeres Werkzeug zeigt im Lagebild eine klare, fünfstufige **Einrichtungs-Checkliste**:

1. Leitungs-Konto (mit 2FA/TOTP) anlegen und Schulform wählen (setzt Stufen, Kursarten und mitgelieferte Kataloge).
2. Erster SVWS-Import über das Paket des lokalen Extraktors (liefert sofort Personen, Fächer, Kapazität, Lerngruppen und Fachbilanz Ist).
3. **Stundentafel aus dem Ist ableiten:** Häufigste Wochenstunden je Fach und Jahrgang aus dem Klassenverband werden als Vorschlag berechnet und von der Schulleitung bestätigt oder berichtigt (spart das Abtippen von 50–120 Werten und bringt das Soll am ersten Tag).
4. Bekannte Abgänge eintragen (ca. 15 Minuten → Vorschau rechnet sofort).
5. Ab Stufe 3 Aufgabenkatalog aufbauen: Vorschläge aus Funktionskatalog/Anrechnungen, **rechtliche Prüfliste als Vorlage zum Ankreuzen** und **Tabellen-Einfügen** (Bezeichnung, Bereich, Kürzel, Rolle, Anrechnung) für den vorhandenen GVP.

**Regeln für leere Zustände:** Jede leere Sicht benennt kurz, was fehlt, und bietet genau den nächsten Schritt an. Übungsdaten tragen auf jeder Seite ein unübersehbares Kennzeichen.

---

## 5. Typische Usability-Stolpersteine und Schutzmechanismen

| Risiko im Schulalltag | Schutzmechanismus in der Oberfläche |
| --- | --- |
| Planen im falschen Schuljahr, Halbjahr oder in einer vergessenen Variante | Zwei getrennte Wähler (Zeitraum `[1. HJ]/[2. HJ]` + Stand) in der URL; kein stiller Wechsel; durchgehende Varianten-Leiste; Stammdaten-Sperre in Varianten; keine Varianten auf gültigen Plänen. |
| Alarm-Müdigkeit in der UV-Konfliktliste (fast niemand trifft exakt `0,0`) | 3 Dringlichkeitsstufen mit konfigurierbaren Saldo-Schwellen und Zustand **„geklärt, bleibt so“** (mit Kurzbegründung). |
| Leere 80×20-Kreuztabelle oder unrealistisches Ändern von Fachsummen | Arbeiten auf der **Lerngruppe** (Tafel Klassen × Fächer, Kursliste, Lehrkräfteliste) + Lerngruppen-Schublade mit Zwei-Seiten-Live-Wirkung und 1:1-Tauschdialog. |
| Versehentlicher Upload einer rohen SVWS-SQLite-Sicherung | Clientseitige Magic-Bytes-Prüfung weist `.sqlite`-Dateien bereits im Browser ab; Verweis auf CLI-/Browser-WASM-Extraktor. |
| Verwechslung der drei GVP-Ausgaben (Vollfassung landet im Lehrerzimmer) | Kurze, eindeutige Titel, Ausgabe- und Fassungs-Fußzeile auf jeder Seite, Warnhinweis „nicht zur Veröffentlichung“ auf der Vollfassung, Anrechnungs-Schalter im Kollegiums-GVP standardmäßig `aus`. |
| Unklare Datenaktualität oder verlorene Wünsche im ausgelagerten Portal | Sichtbarer Datenstand und Sync-Status ganz oben; Radio-Auswahl (*Privacy by Default*); echte Löschung bei Rückzug; 4-Stationen-Rückmeldung; Quittungs-Sync im Hintergrund. |
| Veraltete oder dauerhaft leere „keine Angabe“-Felder | Nicht eingeführte Bausteine (Selbstauskunft, Vereinbarungen) bleiben über Schuleinstellungen vollständig unsichtbar. |
