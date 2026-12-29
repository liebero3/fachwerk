# Fachwerk – Gesamtwerkzeug Personal: Hauptentwurf „Aufgabenkarte“

**Status:** Hauptentwurf, vierte Fassung (nach Praxiseinarbeitung A3/A4, B1–B4 und unabhängigem Review vor B5), Stand 17. Dezember 2026. Er beruht auf dem Entwurf von Fable und nimmt Ergänzungen aus den Entwürfen von Carbon und Astra auf. Die Abschnitte 5 bis 7 beruhen zusätzlich auf Recherchen und auf dem Datenbankschema des SVWS-Servers. Die zweite Fassung schließt Lücken im Modell (Abordnung, Vorbereitungsdienst, nichtlehrendes Personal, Herkunft des künftigen Solls) und arbeitet eine unabhängige Kritik von Astra ein. Die dritte Fassung nimmt Rahmenvorgaben aus der Schulpraxis auf (Webanwendung, Unterrichtsverteilung mit Fachschaften, Offenheit für andere Schulformen, Übersicht der acht Ziele, Zügigkeits-Hochrechnung). Die vierte Fassung samt Review-Bereinigung (17. Dezember 2026) arbeitet die Kritiken von Neon und Opus sowie Entscheidungen aus der Schulpraxis ein: Trennung von Halbjahres-Planstand (gültig) und Schuljahres-Jahrespaar (Planung) sowie Mehrjahres-Prognoseszenarien, zweistufiger rein lesender SVWS-Import über lokalen Extraktor (ohne Schüler-Einzeldaten und ohne `Credentials`/`Benutzer`), getrennte Wege für SVWS-Übergabeliste (mit Rückkontroll-Import) und Untis-Stundenplanung (`GPU002.txt`), geteilte Netzarchitektur (Kern im Verwaltungsnetz + schlanker OIDC-Eingabeteil für Lehrkräfte nach dem Muster des externen Notenmanagers), direkte GVP-Erzeugung in drei synchronen Ausgaben nach BASS 21-02 Nr. 5/7, praxistaugliche Erweiterungen der Unterrichtsverteilung (Standard ohne Vorab-Fachrahmen, Vorbelegungen der Schulleitung, Formular-Import für Fachschaftsvorschläge) und eine verfeinerte Oberstufen-Hochrechnung mit additiven externen Zugängen und Ganzkurs-Korridor. Die rechtliche Klärung aus Abschnitt 6.4 ist für die Konzeptphase zurückgestellt. Was woher stammt und was nicht übernommen wurde, steht in Abschnitt 10. Die vier Ausgangsentwürfe und die Kritiken gehören nicht zu diesem Repository. Die Rechercheberichte liegen im Ordner `recherche/`, eine Kurzfassung auf einer Seite in `gesamtwerkzeug-kurzfassung.md`, das UI/UX-Konzept in `ui-ux-konzept.md`, die Import-/Exportspezifikation in `svws-import-export.md`, ein synthetischer Musterschul-Datensatz in `musterschule/` und der Umsetzungsplan in `umsetzungsplan.md`. Die nächsten Schritte und die bekannten Lücken in der Prüfung stehen in `ROADMAP.md`.

## Grundidee in Kürze

Ausgangspunkt sind drei Werkzeuge der Personalplanung an Schulen: das Personaltableau, eine Liste der Lehrkräfte mit Fächern, Stunden und Funktionen, das Portfolio, das Einsätze, Aufgaben und Wünsche einer Lehrkraft sammelt, und die Kompetenzmatrix, die Kompetenz und Engagement einer Person für eine bestimmte Aufgabe einschätzt. Die drei Werkzeuge beschreiben dieselbe Sache aus drei Richtungen, nämlich das Verhältnis einer Person zu einer Aufgabe: Das Tableau sagt, was jemand darf und wie viele Stunden er mitbringt, das Portfolio sagt, was jemand tut und tun möchte, und die Kompetenzmatrix sagt, wie jemand bei einer bestimmten Aufgabe steht. Der Entwurf stellt deshalb einen Aufgabenkatalog der Schule in die Mitte und hängt alles Übrige an das Paar „Person und Aufgabe“. Am Aufgabenkatalog hängt auch das Soll, sodass Stundentafel und Schulprogramm in derselben Struktur liegen wie das Ist. Darunter liegt die Ebene der Lerngruppen für die Unterrichtsverteilung mit den Fachschaften, sodass dasselbe Werkzeug beide Hauptzwecke trägt: die jährliche Unterrichtsverteilung und die mittel- und langfristige Personalplanung über mehrere Jahre. Gerechnet wird je Halbjahr und in Planständen, sodass sich eine Umbesetzung als Variante durchspielen lässt, bevor sie gilt; mehrjährige Annahmen zur Zügigkeit liegen getrennt in Prognoseszenarien. Die Einstufungen der Kompetenzmatrix werden bewusst nicht als Daten über Personen gespeichert. Gespeichert wird, was aus dem Gespräch folgt, also die gemeinsam getroffene Vereinbarung, und die Matrix bleibt ein Denkwerkzeug der Schulleitung für die Gesprächsvorbereitung.

## Wozu das Werkzeug dient

Das Werkzeug gibt der Schulleitung Übersicht und trifft keine Entscheidung. Es schlägt keine Besetzung vor, formuliert keine Ausschreibung und verteilt keine Aufgabe. Es zeigt, was ist, was fehlt und was eine erwogene Änderung an anderer Stelle auslöst. Diese Übersicht war der Anlass für den Entwurf: vor einer Ausschreibung oder einer Umbesetzung sehen zu können, was gebraucht wird und was sich im Haus lösen lässt.

| Ziel | Rang | Was das Werkzeug dazu zeigt | Stelle im Entwurf |
| --- | --- | --- | --- |
| 1. Unterrichtsverteilung erstellen | Hauptzweck | Einsatzwünsche, Stunden je Lehrkraft und Fach, Vorschläge der Fachschaften und die Stellen, an denen sie nicht aufgehen | 2.4, Abfrage 5 |
| 2. Fachversorgung prüfen | fester Bestandteil | Bedarf und Einsatz je Fach, fachfremder Unterricht, Lehrbefähigungen im Haus | Abfrage 1 |
| 3. Mittel- und langfristig planen | Hauptzweck | Lücken der nächsten Jahre aus Abgängen und aufrückenden Jahrgängen, Wirkung einer geänderten Zügigkeit bis in die Oberstufe, befristete Kapazität | Abfragen 2, 3 und 6, Abschnitt 5 |
| 4. Ausschreibungen und Umbesetzungen vorbereiten | fester Bestandteil, Anlass des Entwurfs | was gebraucht wird, was im Haus lösbar ist und was eine erwogene Umbesetzung anderswo auslöst | Abfragen 3 und 4 |
| 5. Aufgaben außerhalb des Unterrichts überblicken | fester Bestandteil | unbesetzte und allein besetzte Aufgaben, Verteilung der Aufgaben und der Entlastung, Anrechnungsbilanz | Abschnitt 4 |
| 6. Pflichten und Fristen im Blick behalten | erwünscht, soweit es sich abbilden lässt | besetzte und unbesetzte Pflichtfunktionen, ablaufende Nachweise, endende Wahlämter und Verträge | Abschnitte 4 und 7.7 |
| 7. Personal entwickeln | fester Bestandteil | Wünsche und offener Bedarf, ungenutzte Qualifikationen, Fortbildungsbedarf für eine Nachfolge, Vereinbarungen | Abschnitte 4, 7.5 und 7.6 |
| 8. Schulprogramm absichern | fester Bestandteil | welche Ziele mit Personen und Stunden hinterlegt sind | Abschnitt 5 |

Beim sechsten Ziel zeigt die Prüfung an einem vollständigen Geschäftsverteilungsplan eine klare Grenze: Gut abbildbar und lohnend (geringer Pflegeaufwand) sind die Besetzung rechtlicher Pflichtfunktionen und schriftlicher Bestellungen, ablaufende Personen-Nachweise (Erste Hilfe, Rettungsfähigkeit, Strahlenschutz), endende Wahlperioden, befristete Sonderfunktionen, Verträge externer Beschäftigter, Ausschreibungsdaten unbesetzter Funktionen (`NN`) sowie die jährliche Überprüfungspflicht des Geschäftsverteilungsplans. Nicht in das Werkzeug gehört dagegen das laufende operative Termin- und Prozesscontrolling des Schuljahrs (einzelne Konferenz-, Prüfungs-, Mängel- oder Veranstaltungstermine bleiben im Schulkalender). Die übrigen Ziele hängen von Ziel 6 nicht ab.

## 1. Was die drei Werkzeuge gemeinsam haben

Das Personaltableau wirkt wie eine reine Personenliste, enthält aber bereits Aussagen über Aufgaben. Die Spalten für Fächer, Funktion, Fachleitung und Arbeitsgemeinschaften sind keine Eigenschaften der Person wie das Geburtsdatum. Sie beschreiben, welche Aufgaben jemand übernehmen darf oder übernommen hat. Das Portfolio besteht fast vollständig aus solchen Aussagen: Unterrichtseinsatz, Klassenleitung, Sonderaufgaben, Funktionen. Die Kompetenzmatrix verlangt den Aufgabenbezug sogar ausdrücklich, weil eine Einstufung nur für einen konkreten Handlungsbereich gilt.

Alle drei Werkzeuge reden also über Paare aus Person und Aufgabe, und sie unterscheiden sich nur darin, welche Art von Aussage sie über das Paar machen:

| Aussage über das Paar Person und Aufgabe | Stammt aus | Art der Information |
| --- | --- | --- |
| **darf** (Lehrbefähigung, Zertifikat, Nachweis) | Tableau, Portfolio | Tatsache, belegbar |
| **tut** (Einsatz mit Stunden, Anrechnung, Rolle) | Portfolio, teils Tableau | Tatsache, aus der Unterrichts- und Aufgabenverteilung |
| **will** (übernehmen, abgeben, sich fortbilden) | Portfolio | Selbstauskunft der Lehrkraft |
| **steht wie** (Kompetenz und Engagement) | Kompetenzmatrix | Einschätzung der Schulleitung |

Auffällig ist, was in allen drei Werkzeugen fehlt. Die Aufgabe selbst kommt nirgends als eigener Gegenstand vor. Es gibt keine Stelle, an der steht, wie viele Stunden Chemie die Schule braucht, wer die Gefahrstoffbeauftragung vertreten könnte oder welches Schulprogrammziel an welcher Aufgabe hängt. Deshalb kann das Tableau die reale Unterrichtsversorgung nicht zeigen: Ihm fehlt die Gegenseite. Außerdem fehlt die Zeit. Alle drei Werkzeuge sind Momentaufnahmen und kennen weder das vorige noch das übernächste Schuljahr. Sie kennen auch kein „Was wäre, wenn“: Wer eine Umbesetzung erwägt, kann ihre Folgen in keinem der drei Werkzeuge ablesen.

Daraus folgt die Grundentscheidung. Das naheliegende Gesamtwerkzeug wäre eine erweiterte Personalkartei: eine Karte je Lehrkraft mit drei Reitern. Das wäre nur ein größeres Tableau und würde die genannten Lücken behalten. Der Entwurf baut stattdessen eine Karte der Aufgaben, auf der die Personen als Träger eingetragen sind. Das Portfolio ist dann die Zeile dieser Karte (alle Aufgaben einer Person), und neu hinzu kommt die Spalte (alle Personen zu einer Aufgabe), die in den Einzelwerkzeugen nicht existiert.

## 2. Das Datenmodell

### 2.1 Überblick

```mermaid
erDiagram
    PLANSTAND |o--o{ PLANSTAND : "ist Basisplan von"
    PLANSTAND |o--o| PLANSTAND : "ist Halbjahrespartner von"
    PLANSTAND ||--o{ KAPAZITAET : "enthaelt"
    PLANSTAND ||--o{ BEDARF : "enthaelt"
    PLANSTAND ||--o{ EINSATZ : "enthaelt"
    PLANSTAND ||--o{ JAHRGANGSGERUEST : "enthaelt"
    PLANSTAND ||--o{ LERNGRUPPE : "enthaelt"
    PLANSTAND ||--o{ FACHRAHMEN : "enthaelt"
    PLANSTAND ||--o{ FACHSCHAFTSSTATUS : "enthaelt"
    PROGNOSESZENARIO ||--o{ EINGANGSPROGNOSE : "enthaelt"
    PROGNOSESZENARIO ||--o{ UEBERGANGSANNAHME : "enthaelt"
    FACH |o--o{ QUALIFIKATION : "bezieht sich auf"
    FACH |o--o{ AUFGABE : "gehoert zu"
    FACH ||--o{ FACHRAHMEN : "hat Rahmen in"
    FACH ||--o{ FACHSCHAFTSSTATUS : "hat Status in"
    FACH |o--o{ WUNSCH : "ist gewuenscht in"
    PERSON ||--o{ KAPAZITAET : "hat je Planstand"
    PERSON ||--o{ PERSON_QUALIFIKATION : "besitzt"
    QUALIFIKATION ||--o{ PERSON_QUALIFIKATION : "wird nachgewiesen durch"
    AUFGABE |o--o{ AUFGABE : "ist uebergeordnet zu"
    AUFGABE ||--o{ VORAUSSETZUNG : "verlangt"
    QUALIFIKATION ||--o{ VORAUSSETZUNG : "ist gefordert in"
    SCHULPROGRAMMZIEL |o--o{ AUFGABE : "wird umgesetzt durch"
    AUFGABE ||--o{ BEDARF : "hat Soll je Planstand"
    AUFGABE ||--o{ STUNDENTAFEL : "hat Wochenstunden je Jahrgang"
    AUFGABE ||--o{ LERNGRUPPE : "gliedert sich in"
    PERSON ||--o{ EINSATZ : "tut"
    AUFGABE ||--o{ EINSATZ : "wird getragen von"
    PERSON ||--o{ FACHRAHMEN : "bringt je Fach ein"
    LERNGRUPPE |o--o{ LERNGRUPPE : "ist Vorgaenger von"
    LERNGRUPPE ||--o{ ZUTEILUNG : "wird unterrichtet von"
    PERSON ||--o{ ZUTEILUNG : "unterrichtet"
    PERSON ||--o{ WUNSCH : "will"
    AUFGABE |o--o{ WUNSCH : "ist gewuenscht von"
    LERNGRUPPE |o--o{ WUNSCH : "ist gewuenscht von"
    QUALIFIKATION |o--o{ WUNSCH : "ist Ziel von"
    PERSON ||--o{ VEREINBARUNG : "hat vereinbart"
    AUFGABE ||--o{ VEREINBARUNG : "ist Gegenstand von"
```

Die Struktur hat drei Bereiche und eine Zeitachse. Links stehen die Personen mit ihrer Kapazität und ihren Qualifikationen. Rechts stehen die Aufgaben mit ihren Voraussetzungen, ihrem Soll und ihrer Herkunft aus dem Schulprogramm. Dazwischen liegen drei Tabellen, die jeweils eine Person mit einer Aufgabe verbinden: Einsatz, Wunsch und Vereinbarung. Diese drei haben denselben Bezug, aber unterschiedliche Quellen und unterschiedliche Schutzbedürftigkeit. Das ist die eigentliche Verbindung der drei Werkzeuge.

Das „darf“ läuft nicht direkt von der Person zur Aufgabe, sondern über einen Qualifikationskatalog. Der Grund: Eine Lehrbefähigung Chemie berechtigt zu vielen Aufgaben, und eine Qualifikation besteht auch dann, wenn es an der Schule gerade keine passende Aufgabe gibt. Nur so werden ungenutzte Qualifikationen überhaupt sichtbar. Die gemeinsame Fächerliste (`fach`) klammert Qualifikationen, Unterrichtsaufgaben, Fachrahmen, Fachschaftsstatus und fachbezogene Wünsche einheitlich zusammen.

Unter den Unterrichtsaufgaben liegt eine feinere Ebene für die Unterrichtsverteilung: Lerngruppen, der Fachrahmen je Lehrkraft, der Bearbeitungsstatus je Fachschaft und die Zuteilung der Lerngruppen. Abschnitt 2.4 beschreibt sie.

Die Zeitachse ist der Planstand. Kapazität, Bedarf, Einsatz, Lerngruppen, Fachrahmen und die Zahl der Klassen je Jahrgang gelten nie „allgemein“, sondern immer für ein bestimmtes Halbjahr in einem bestimmten Planstand. Das Halbjahr ist die Zeiteinheit, weil Abgänge, Rückkehrer und Änderungen des Stundenumfangs häufig zum Halbjahreswechsel wirksam werden und eine Rechnung je Schuljahr sie verwischen würde. Mehrjährige Annahmen über künftige Eingangsklassen liegen getrennt in benannten Prognoseszenarien (`prognoseszenario` und `eingangsprognose`), damit sie beim Wechsel in das nächste Halbjahr erhalten bleiben und sich frei mit einem Ausgangs-Planstand kombinieren lassen.

Das Werkzeug ersetzt die Schulverwaltungssoftware nicht, es setzt auf ihr auf. Stammdaten, Stundenumfang, Lehrbefähigungen und Unterrichtseinsatz liegen im SVWS-Server, der Datenbank hinter SchILD-NRW 3 und dem SVWS-Webclient, und werden standardmäßig über einen zweistufigen, rein lesenden Import aus der SVWS-SQLite-Sicherung (lokaler Extraktor erzeugt ein schmales Importpaket ohne Schüler-Einzeldaten und ohne Benutzer-/Zugangstabellen; perspektivisch auch über die REST-Schnittstelle) übernommen. Eigene Daten führt das Werkzeug nur dort, wo der SVWS nichts hat: beim Soll und den Voraussetzungen der Aufgaben, beim Bezug zum Schulprogramm, bei Nachweisen mit Ablaufdatum, bei Wünschen, Fachschaftsvorschlägen und Vereinbarungen. Abschnitt 7 beschreibt die Zuordnung im Einzelnen.

### 2.2 Tabellen und Felder

„PK“ bezeichnet den Primärschlüssel, also die Felder, die eine Zeile eindeutig bestimmen. „FK“ ist ein Fremdschlüssel, also ein Verweis auf eine Zeile einer anderen Tabelle. Über die unten aufgeführten fachlichen Felder hinaus trägt jede Zeile jeder Tabelle einheitlich zwei technische Metadatenfelder: `erfasst_quelle` (Herkunft der letzten Änderung, zum Beispiel Import oder Benutzer) und `stand` (Zeitpunkt der letzten Aktualisierung). Sie werden in den Tabellen unten nicht einzeln wiederholt.

**Zeitachse und Prognoseszenarien**

| Tabelle | Schlüssel | Felder | Quelle |
| --- | --- | --- | --- |
| `planstand` | PK `plan_id` | `halbjahr` (zum Beispiel 2026/27-1), `gilt_ab` und `gilt_bis` (Datumsgrenzen des Halbjahrs), `art` (gültig, Planung, Variante, abgeschlossen), FK `basis_plan_id` (nur bei Varianten: der Plan, von dem die Variante abgeleitet ist), FK `partner_plan_id` (verknüpft 1. und 2. Halbjahr eines Schuljahrs als gekoppeltes Jahrespaar), `bezeichnung`, `anrechnungskontingent_std` (Anrechnungsstunden, die der Schule insgesamt zur Verfügung stehen), `leitungszeit_std` (eigener Topf der Schulleitung), `stellen_soll_std` (Stellenbedarf laut Schulaufsicht, nur zum Vergleich), `svws_planungsabschnitt_id` (leer, solange das Modul Unterrichtsverteilung nicht genutzt wird) | Schulleitung |
| `prognoseszenario` | PK `szenario_id` | `bezeichnung` (zum Beispiel „dauerhaft vierzügig“ oder „dreizügig ab 2027/28“), `beschreibung`, `ist_standard` (ja oder nein), `kurs_max_gk` (Richtgröße je Grundkurs für den Ganzkurs-Korridor, zum Beispiel 28), `kurs_max_lk` (Richtgröße je Leistungskurs, zum Beispiel 24) | Schulleitung |
| `eingangsprognose` | PK `szenario_id` + `schuljahr` | `zuege`, `schuelerzahl` (Annahme dieses Szenarios über den Eingangsjahrgang eines künftigen Schuljahrs), `grundlage` (Anmeldung, Schulentwicklungsplanung, Annahme) | Schulleitung; Zahlen des Schulträgers |
| `uebergangsannahme` | PK `szenario_id` + `ziel_jahrgang` | `verbleib_faktor` (Anteil der eigenen Schülerinnen und Schüler, die in diesen Jahrgang aufrücken; Vorbelegung 1,0), `zuzug_extern` (feste Zahl externer Zugänge, etwa Realschul-Übergänger in die Einführungsphase; Vorbelegung 0), `grundlage` (Mittelwert, Schätzung, Vorgabe) | Schulleitung; für die Einführungsphase aus dem Dreijahresmittel vorbelegt |

**Zeitachse und Lebenszyklus.** Gültig ist ein Plan je Halbjahr, geplant wird für das Schuljahr im gekoppelten Jahrespaar (`partner_plan_id`):

- Für jedes Halbjahr gibt es genau einen Hauptplan. Er durchläuft die Arten **Planung → gültig → abgeschlossen** (für vergangene Halbjahre zur Nachvollziehbarkeit der Einsatzgeschichte).
- Daneben kann es beliebig viele **Varianten** geben, die ausschließlich von einem Hauptplan der Art **Planung** abgeleitet werden (nicht voneinander und nicht von gültigen oder abgeschlossenen Plänen). Eine Variante wird technisch als **Änderungsliste (Delta)** auf dem gekoppelten Schuljahrespaar geführt (Tabelle `variante_aenderung` im Umsetzungsplan `umsetzungsplan.md`) statt als vollständige Tabellenkopie. Dadurch bleiben parallele Korrekturen am Hauptplan beim Übernehmen erhalten, Konflikte werden explizit gemeldet, und alle Lerngruppen-Schlüssel bleiben stabil; verworfene Varianten werden nach der Entscheidung gelöscht.
- Jede kurzfristige Auswertung rechnet innerhalb genau eines Planstands; mehrjährige Vorschauen kombinieren einen Ausgangs-Planstand mit einem gewählten `prognoseszenario`.

Jede Zeile in `kapazitaet`, `bedarf`, `einsatz`, `jahrgangsgeruest`, `lerngruppe` und `zuteilung` trägt eine `zeilenart`: „importiert“ oder „geplant“. Im gültigen Plan sind aus dem SVWS übernommene Zeilen als „importiert“ gesperrt; im Werkzeug geführte Aufgaben (führende Quelle „Werkzeug“) bleiben dort pflegbar. In einem Plan der Art „Planung“ und in jeder Variante sind alle Zeilen planbar („geplant“). Beim Übergang eines Planstands von „Planung“ zu „gültig“ über den ersten SVWS-Import werden geplante Zeilen, die dem Import inhaltlich entsprechen, automatisch als „importiert“ bestätigt; nur echte Abweichungen landen auf der Prüfliste. Ein späterer Import überschreibt geplante Zeilen nie stillschweigend.

**Bereich Person und Kataloge**

| Tabelle | Schlüssel | Felder | Quelle |
| --- | --- | --- | --- |
| `fach` | PK `fach_id` | `kuerzel` (amtliches ASD-Kürzel, zum Beispiel CH), `bezeichnung` (zum Beispiel Chemie), `faechergruppe`, `aktiv` | Katalog aus dem SVWS |
| `person` | PK `person_id` | `kuerzel`, `name`, `vorname`, `geburtsdatum`, `personalgruppe` (Lehrkraft, Sekretariat, Schulsozialarbeit, MPT, Ganztag, Hausmeister), `dienstherr` (Land, Schulträger, anderer Träger), `lehramt`, `status` (Vorbereitungsdienst, Probezeit, Lebenszeit, Tarif unbefristet, Tarif befristet), `amt`, `eintritt_schule`, `befristet_bis`, `abgang_voraussichtlich`, `abgang_art` (Ruhestand, Befristungsende, Ende der Ausbildung, Ende der Abordnung, Versetzung, sonstiges), `abgang_sicherheit` (rechnerisch, angekündigt, feststehend), `ist_platzhalter` (ja oder nein, Standard nein; markiert noch nicht eingestellte Planstellen wie „N. N. Chemie/Mathe“ für die Planung und Varianten) | Schulverwaltungssoftware. `befristet_bis`, `abgang_voraussichtlich` und Platzhalter-Stellen führt der SVWS nicht, sie werden von Hand eingetragen. `abgang_voraussichtlich` kann aus dem Geburtsdatum vorbelegt werden und trägt dann die Sicherheit „rechnerisch“. Ob das Geburtsdatum dafür verwendet werden darf, ist offen (Abschnitt 6.4) |
| `kapazitaet` | PK `person_id` + `plan_id` + `gilt_ab` | `gilt_bis`, `einheit` (Unterrichtsstunden bei Lehrkräften, Zeitstunden bei allen anderen), `umfang_std` (bei Lehrkräften die in diesem Halbjahr wirksame Pflichtstundenzahl, also nach Teilzeit und Rundung), `ermaessigung_std` (Summe personenbezogener Ermäßigungen), `abwesenheit_std` (Elternzeit, Beurlaubung, Freistellungsphase, in Stunden umgerechnet), `mehrleistung_std` (angeordnete regelmäßige Mehrarbeit, Ansparphase), `einsatzstatus` (nur hier tätig; Stammschule hier und auch anderswo tätig; Stammschule anderswo), `andere_schule_std` (Stunden, die an einer anderen Schule geleistet werden), `zeilenart` | Schulverwaltungssoftware; `andere_schule_std` vorerst von Hand |
| `qualifikation` | PK `qualifikation_id` | `bezeichnung`, `art` (Lehrbefähigung, Unterrichtserlaubnis, Unterrichtspraxis ohne formale Befähigung, Pflichtnachweis, Zertifikat, besondere Kenntnis), FK `fach_id` (leer, wenn nicht fachgebunden), `stufe` | Katalog, einmalig angelegt |
| `person_qualifikation` | PK `person_id` + `qualifikation_id` | `nachweis` (Zeugnis, Zertifikat, Selbstauskunft), `erworben_am`, `gueltig_bis` | Lehrbefähigungen aus der Schulverwaltungssoftware, alles andere aus Selbstauskunft |

Ein Facheintrag im SVWS belegt für sich noch keine Lehrbefähigung. Der SVWS führt zu jedem Eintrag die Art der Anerkennung: erworben durch Lehramtsprüfung, Unterrichtserlaubnis (zum Beispiel Zertifikatskurs) oder mehrjähriger Unterricht ohne Prüfung und Erlaubnis. Der Import bildet diese drei Fälle auf die ersten drei Werte von `qualifikation.art` ab. Die Fachbilanz zählt nur die ersten beiden als fachgerechten Einsatz und weist den dritten getrennt aus.

In `kapazitaet` steht bewusst nur die Summe der personenbezogenen Ermäßigungen und nicht ihr Grund. Für die Planung zählt die Stundenzahl. Ob sie auf Alter oder Schwerbehinderung zurückgeht, steht in der Personalverwaltung und gehört nicht in ein Planungswerkzeug.

Der an dieser Schule verfügbare Umfang ist `umfang_std` abzüglich Ermäßigung, Abwesenheit und der Stunden an einer anderen Schule, zuzüglich der Mehrleistung. Mit dieser Zahl rechnen alle Sichten. Der SVWS führt diese Positionen in zwei Katalogen: **Mehrleistungen** (`LehrerMehrleistung`, Schlüssel 100 bis 170) und **Minderleistungen** (`LehrerEntlastung`, Schlüssel 200 bis 380). Der Import ordnet jeden amtlichen Schlüssel eindeutig genau einem Zielfeld zu, damit nichts doppelt gerechnet wird, und übernimmt den einzelnen Grund nicht: Ermäßigungen (z. B. Alter, Schwerbehinderung) gehen in `ermaessigung_std`, Abwesenheiten (z. B. Beurlaubung, Beschäftigungsverbot, Freistellungsphase, langfristige Erkrankung) in `abwesenheit_std`, die **Aufrundung** (Mehrleistungsschlüssel **150**) und **Abrundung** (Minderleistungsschlüssel **350**) der Pflichtstunden in `umfang_std` und sonstige Mehrleistungen in `mehrleistung_std`. Beim Fortschreiben in ein künftiges Halbjahr werden dauerhafte oder mehrjährige Schlüssel (**100** Ansparphase im Blockmodell bis Enddatum, **150** Aufrundung, **350** Abrundung) mitgenommen; befristete oder angeordnete Mehrarbeit (**110**, **170**) wird nur bei neuer Einplanung übernommen. Die Epochen-Ausgleichsschlüssel **160** (Überschreitung) und **360** (Unterschreitung) werden nicht zusätzlich zum Jahresausgleich aus `lerngruppe.gilt_in` angerechnet, damit kein doppelter Ausgleich entsteht. Die vollständige Zuordnungstabelle aller Schlüssel 100 bis 380 steht in `svws-import-export.md`.

In der Regel hat eine Person je Planstand eine Zeile. Ändert sich die Kapazität mitten im Halbjahr, etwa bei einer Rückkehr aus der Elternzeit zum 1. November oder beim Ende eines Vertretungsvertrags, gibt es mehrere Zeilen mit `gilt_ab` und `gilt_bis`. Die Sichten rechnen zum Halbjahresbeginn und führen die Wechsel im Halbjahr in einer eigenen Liste, damit ein Durchschnittswert nicht verdeckt, wer im September fehlt. Das Rückkehrdatum einer abwesenden Person ist das `gilt_bis` ihrer Zeile.

Drei Gruppen brauchen eine eigene Regel:

- **Lehrkräfte an mehreren Schulen.** Ist diese Schule die Stammschule, steht der volle Umfang in `umfang_std` und der abgeordnete Teil in `andere_schule_std`. Liegt die Stammschule woanders, steht in `umfang_std` nur der Anteil, der hierher abgeordnet ist. Ermäßigungsstunden gewährt die Stammschule (Verwaltungsvorschrift 2.2.2 zu § 2 der VO zu § 93 Abs. 2 SchulG). Über eine Teilabordnung entscheidet die Schulaufsicht (§ 24 LBG NRW, § 12 Abs. 5 ADO), die Schule kann sie also nicht planen, nur einrechnen. Das Ende einer Abordnung hierher steht als Abgang in `person`. Das Ende einer Abordnung von hier weg steht als `gilt_bis` in der Kapazitätszeile.
- **Lehramtsanwärterinnen und -anwärter.** Sie tragen den Status „Vorbereitungsdienst“. In `umfang_std` steht nur der selbstständige Unterricht des jeweiligen Halbjahrs, denn Unterricht unter Anleitung deckt keinen Bedarf. Das sind durchschnittlich neun Wochenstunden in zwei Halbjahren bei 18 Monaten Vorbereitungsdienst (§ 13 Abs. 6, § 7 Abs. 1 OVP). Für die schulinterne Einsatz- und Fachbilanz zählen diese neun tatsächlich unterrichteten Stunden je Halbjahr; die landesseitige Stellenbedarfsrechnung rechnet davon 16 von 18 Stunden an (§ 11 der VO zu § 93 Abs. 2 SchulG, Abschnitt 7.4). Das Ende der Ausbildung steht als feststehender Abgang in `person`, sodass ihre Stunden in der Vorschau von selbst entfallen. Die Betreuung durch Ausbildungslehrkräfte ist eine Aufgabe im Katalog, und die zwei Anrechnungsstunden, die die Schule je Lehramtsanwärterin oder Lehramtsanwärter für Ausbildungszwecke erhält (§ 13 Abs. 7 OVP), sind eine zweckgebundene Zuweisung.
- **Nichtlehrendes Personal.** Seine Kapazität wird in Zeitstunden geführt. Unterrichtsstunden und Zeitstunden werden nie addiert oder ineinander umgerechnet. Fachbilanz, Fachpotenzial und Unterrichtssoll rechnen nur mit Lehrkräften. Die übrigen Beschäftigten erscheinen in den Sichten, die Personen zählen: Aufgabenblatt, Ein-Personen-Aufgaben, Abgangsvorschau und Fristenliste. Ihre Einsätze tragen keine Stunden. Das Feld `dienstherr` hält fest, wer Arbeitgeber ist. Für Beschäftigte des Schulträgers oder eines anderen Trägers führt das Werkzeug nur Name, Personalgruppe, Aufgaben, Stundenumfang und Vertragsende, also weder Geburtsdatum noch einen errechneten Abgang.

Das Feld `abgang_sicherheit` verhindert eine Scheingenauigkeit. Ein aus dem Geburtsdatum errechnetes Datum sagt nur, wann jemand frühestens regulär ausscheiden könnte, und viele gehen früher oder später. Die Vorschau weist deshalb rechnerische Abgänge getrennt von angekündigten und feststehenden aus.

**Bereich Aufgabe**

| Tabelle | Schlüssel | Felder | Quelle |
| --- | --- | --- | --- |
| `schulprogrammziel` | PK `ziel_id` | `bezeichnung`, `beschlossen_am`, `gueltig_bis` | Schulprogramm, Beschlüsse der Schulkonferenz |
| `aufgabe` | PK `aufgabe_id` | `bezeichnung`, `art` (Unterricht, Klassenleitung, Funktion, pädagogische Sonderaufgabe, organisatorische Sonderaufgabe, AG, Beauftragung mit Rechtspflicht), `funktionsart` (Schulleitungsmitglied, Funktionsstelle mit genehmigtem Aufgabenkatalog, Beförderungsamt, dauerhaft übertragen, schriftlich bestellt, Wahlamt, extern/Träger; bewusst ohne Besoldungsgruppen; bei Unterricht leer), `gvp_bereich` (optionale Gliederung für den erzeugten Geschäftsverteilungsplan, am Gymnasium vorbelegt nach BASS 21-02 Nr. 7 mit 1.1 Schulleitung, 1.2 Fachbereichskoordination, 1.3 Stufenkoordination, 1.4 Büchereien/Sammlungen, 1.5 Fächerübergreifende Schwerpunkte und 2 Schulspezifische Schwerpunkte, ergänzt um eine eigene Gliederung des Werkzeugs „Weitere: Gremien und Wahlämter“ außerhalb von Nr. 7; bei Unterrichtsaufgaben leer), `gvp_sortierung` (optionale Ordnungszahl für die Reihenfolge innerhalb des GVP-Bereichs), `aufgabenbeschreibung` (optionale knappe, sachliche Aufgabenbeschreibung, insbesondere für genehmigungspflichtige Funktionsstellen nach BASS 21-02 Nr. 5 und Nr. 7), FK `uebergeordnete_aufgabe_id` (optional: übergeordneter Geschäftsbereich als organisatorische Anbindung und Rückfallzuständigkeit bei unbesetzter `NN`-Funktion), FK `fach_id` (leer, wenn nicht fachgebunden), `stufe`, FK `ziel_id` (leer, wenn kein Bezug zum Schulprogramm), `fundstelle` (Norm oder Beschluss, auf dem die Aufgabe beruht), `besetzung_durch` (Schulleitung, Wahl durch Lehrerkonferenz, Wahl durch Fachkonferenz, Wahl durch Schülerrat, Schulaufsicht, Schulträger), `asd_anrechnungsgrund` (amtlicher Schlüssel, leer wenn keiner passt), `fuehrende_quelle` (SVWS oder Werkzeug), `svws_funktion_id` (nur bei führender Quelle SVWS), `aktiv` | Katalog; aus dem SVWS übernommen oder von Hand angelegt |
| `voraussetzung` | PK `aufgabe_id` + `qualifikation_id` | `pflicht` (ja oder nein; nein bedeutet „erwünscht“) | Katalog |
| `bedarf` | PK `aufgabe_id` + `plan_id` | `soll_stunden` (Unterrichtsstunden pro Woche), `soll_personen` (Trägerinnen und Träger oder Leitung), `soll_vertretung` (Zahl der Stellvertretungen), `anrechnung_vorgesehen`, `anrechnung_aus` (wie in `einsatz`), `herkunft` (Stundentafel, Schulprogramm, Rechtspflicht, Organisation, Gremium), `sicherheit` (feststehend, berechnet, geschätzt, geplant), `berechnung` (Text, zum Beispiel „Jahrgänge 7 bis 10, je 3 Züge × 2 Std.“), `zeilenart` *(Der Grundstatus „besetzt“/„offen_nn“ wird dynamisch aus Ist gegen Soll abgeleitet; laufende Verfahren wie „in_ausschreibung“ und „uebergabe_laeuft“ liegen getrennt in `besetzungsvorgang` gemäß `umsetzungsplan.md`)* | Unterrichtsplanung im Frühjahr, Schulprogramm; für Unterricht im Klassenverband aus `stundentafel` und `jahrgangsgeruest` gerechnet |
| `stundentafel` | PK `aufgabe_id` + `jahrgang` + `gueltig_ab` | `wochenstunden` (je Klasse), `halbjahre` (beide, nur das erste, nur das zweite) | schuleigene Stundentafel; einmal von Hand, später ggf. aus dem Modul Unterrichtsverteilung des SVWS |
| `jahrgangsgeruest` | PK `plan_id` + `jahrgang` | `schuelerzahl`, `zuege` (Zahl der Klassen, in der Oberstufe leer), `grundlage` (Ist, Fortschreibung, Anmeldung, Prognose), `zeilenart` | SVWS für das laufende Halbjahr; für künftige Halbjahre Fortschreibung, Anmeldezahlen und Schulentwicklungsplanung des Schulträgers |

Unterrichtsaufgaben werden auf der Ebene „Fach und Stufe“ angelegt, zum Beispiel „Unterricht Chemie Sek II“. Die Lehrbefähigung unterscheidet nach genau dieser Ebene, und für die Frage der Fachversorgung genügt sie. Die einzelnen Lerngruppen liegen eine Ebene darunter und tragen die Unterrichtsverteilung (Abschnitt 2.4). Räume und Zeiten bleiben im Stundenplanprogramm.

Für Unterricht im Klassenverband wird das Soll gerechnet und nicht eingetragen: Zahl der Züge je Jahrgang aus `jahrgangsgeruest` mal Wochenstunden aus `stundentafel`. Für künftige Halbjahre rückt das Jahrgangsgerüst mit jedem Schuljahr um einen Jahrgang weiter, sodass die Vorschau breitere oder schmalere Jahrgänge mitrechnet. Für Unterricht in Kursen (Wahlpflichtbereich, Religion, zweite Fremdsprache, die gesamte Oberstufe) trägt die Schulleitung die Zahl der Kurse ein. Für entferntere Schuljahre rechnet das Werkzeug einen Schätzwert aus der Schülerzahl hoch, und neue Eingangsjahrgänge kommen aus `eingangsprognose` des gewählten `prognoseszenario`. Das Feld `sicherheit` hält fest, wie belastbar ein Soll ist, so wie `abgang_sicherheit` es für Abgänge tut. Abschnitt 5 beschreibt, woher die Zahlen kommen.

Jede Aufgabe hat genau eine führende Quelle, und das Feld `fuehrende_quelle` hält sie fest. Bei der führenden Quelle „SVWS“ kommen Aufgabe und Einsatz aus dem Import und lassen sich im gültigen Plan nicht ändern. Das gilt für Unterricht, Klassenleitungen und für Funktionen, die eine Schule bereits in SchILD führt. Bei der führenden Quelle „Werkzeug“ legt die Schulleitung die Aufgabe von Hand an und pflegt auch den Einsatz hier. Das ist der Normalfall für alles, was SchILD nicht kennt: eine neue Aufgabe aus dem Schulprogramm, ein befristetes Projekt, eine Stellvertretung, eine Beauftragung ohne Anrechnungsstunde. Ergänzende Angaben wie Soll, Voraussetzungen, Fundstelle und Besetzungsweg werden bei beiden Quellen im Werkzeug gepflegt, weil der SVWS dafür keine Felder hat. Abschnitt 7.7 beschreibt, wie der Katalog entsteht.

Das Feld `besetzung_durch` trennt die Aufgaben, die die Schulleitung vergibt, von den Wahlämtern. Den Lehrerrat wählt die Lehrerkonferenz, den Vorsitz einer Fachkonferenz die Fachkonferenz und die Verbindungslehrkräfte der Schülerrat. Diese Ämter kann die Schulleitung nicht planen, sie muss sie aber sehen, weil sie Zeit binden und weil eine Wahlperiode endet (`einsatz.endet_am`). Wahlen gelten für ein Schuljahr (§ 64 Abs. 2 SchulG), der Lehrerrat wird für vier Schuljahre gewählt.

Das Soll einer Aufgabe außerhalb des Unterrichts wird nach Rollen geführt: `soll_personen` für die Leitung oder die Träger, `soll_vertretung` für Stellvertretungen. Eine Person kann in derselben Aufgabe zwei Rollen haben. Die Sicht der Ein-Personen-Aufgaben unterscheidet deshalb vier Zustände: unbesetzt, allein besetzt, ohne benannte Vertretung und ohne weitere qualifizierte Person.

**Bereich Person und Aufgabe**

| Tabelle | Schlüssel | Felder | Quelle | Schutzklasse |
| --- | --- | --- | --- | --- |
| `einsatz` | PK `einsatz_id`; FK `person_id`, FK `aufgabe_id`, FK `plan_id` (fachlich eindeutig je `person_id` + `aufgabe_id` + `plan_id` + `rolle` + `detail`, wobei `detail` technisch nicht `NULL` ist, sondern leerer Text `''`) | `unterrichtsstunden`, `doppelbesetzung_std` (Stunden als zweite Lehrkraft in einer Lerngruppe), `anrechnungsstunden`, `anrechnung_aus` (Anrechnungsstunden der Schule, Leitungszeit, zweckgebundene Zuweisung), `rolle` (Leitung, Stellvertretung, Mitarbeit), `detail` (zum Beispiel die Klasse bei einer Klassenleitung oder der Abiturjahrgang bei der Oberstufenberatung, sonst `''`), `beginnt_am` und `endet_am` (Wahlperiode, Befristung oder Wechsel im Halbjahr, sonst leer), `zeilenart` | Geschäftsverteilungsplan und SVWS; für `art = Unterricht` im Betrieb als berechnete Sicht aus `zuteilung` abgeleitet statt doppelt gespeichert | 1 Verwaltungsdaten |
| `wunsch` | PK `wunsch_id`; FK `person_id`, genau eines von FK `fach_id`, FK `aufgabe_id`, FK `lerngruppe_id` oder FK `qualifikation_id` | `richtung` (übernehmen, weiterführen, abgeben, fortbilden), `stufe` (optional, z. B. Sek I oder Sek II), `jahrgang` (leer oder ein Jahrgang der Stufe), `stunden_von` und `stunden_bis` (gewünschter Umfang im Fach, sonst leer), `ab_halbjahr`, `text` (kurz), `erfasst_am`, `verfaellt_am`, `sichtbar_fuer` (nur Schulleitung, auch Aufgabenplanung, auch die eigene Fachschaft) | ausschließlich die Lehrkraft selbst | 2 Selbstauskunft |
| `vereinbarung` | PK `vereinbarung_id`; FK `person_id`, FK `aufgabe_id` | `ziel` (Text), `unterstuetzung` (Einarbeitung im Tandem, Fortbildung, Entlastung, erweiterte Verantwortung, Klärung), `termin`, `status` (offen, erreicht, beendet), `gespraech_am`, `von_beiden_bestaetigt`, `ruecksprache_bis` (Datum, leer oder gemeinsam gesetzt) | Gespräch zwischen Schulleitung und Lehrkraft | 3 Vereinbarung |

Die Erfahrung einer Person mit einer Aufgabe steht in keinem Feld. Sie ergibt sich aus der Geschichte der Tabelle `einsatz` in den gültigen Planständen: Wer eine Aufgabe seit acht Halbjahren trägt, hat vier Jahre Erfahrung. Dafür muss niemand etwas einschätzen oder eintragen. Die Geschichte reicht nur so weit zurück, wie sie aufbewahrt wird (Abschnitt 6.2), und sie kennt keine Einsätze an früheren Schulen. Das Werkzeug zeigt deshalb belegte Zeiträume und lässt die Vorgeschichte offen.

Die Fachbilanz vergleicht Stundensummen je Fach und Stufe. Sie prüft nicht, ob jede einzelne Lerngruppe eine Lehrkraft hat. Damit Teamunterricht die Summe nicht schönt, stehen die Stunden einer zweiten Lehrkraft in derselben Lerngruppe in `doppelbesetzung_std` und zählen nicht zur Deckung des Solls. Braucht die Schule Doppelbesetzung, etwa für die sonderpädagogische Förderung im Gemeinsamen Lernen, ist das eine eigene Aufgabe mit eigenem Bedarf. Ob jede Lerngruppe versorgt ist, sagt die Unterrichtsverteilung auf der Lerngruppenebene (Abschnitt 2.4).

Die beiden technischen Metadatenfelder `erfasst_quelle` und `stand` gelten einheitlich für jede Zeile jeder Tabelle.

Felder, an deren genauem Wert die Rechenregeln hängen (zum Beispiel `planstand.art`, `zeilenart`, `zuteilung.ebene`, `lerngruppe.gilt_in` und die Statusfelder), haben eine geschlossene Werteliste, die auch die Datenbank prüft. Ebenso weist sie Zeiträume ab, deren Beginn nach dem Ende liegt. Beschreibende Listen wie `aufgabe.art`, `funktionsart`, `rolle` oder `kursart` bleiben offen, damit Schulen und Schulformen eigene Bezeichnungen führen können.

Das Feld `ruecksprache_bis` ist die einzige Stelle, an der eine Vereinbarung auf die Planung zurückwirkt. Ist es gesetzt, sieht die Aufgabenplanung bei dieser Person bis zum genannten Datum den neutralen Hinweis „vor zusätzlichen Aufgaben Rücksprache mit der Schulleitung“. Inhalt und Anlass der Vereinbarung sieht sie nicht. Das Feld wird nur gemeinsam mit der Lehrkraft gesetzt, die damit weiß, dass dieser Hinweis sichtbar ist. Denselben Hinweis kann das Werkzeug für Lehrkräfte in der Probezeit von selbst erzeugen. Ob der Status dafür verwendet werden darf, ist offen (Abschnitt 6.4), und bis zur Klärung bleibt das ausgeschaltet.

**Außerhalb der Datenbank: das Gesprächsblatt**

Die Kompetenzmatrix bekommt keine Tabelle in dieser Datenbank. Wenn die Schulleitung ein Gespräch vorbereitet, kann sie ein Gesprächsblatt nutzen, das denselben Schlüssel trägt (Person, Aufgabe, bei Bedarf ein Handlungsfeld innerhalb der Aufgabe) und die beiden Achsen Kompetenz und Engagement jeweils als Selbsteinschätzung und Fremdeinschätzung mit konkreten Beobachtungen aufnimmt. Dieses Blatt liegt getrennt, es wird im Gespräch offen verwendet und danach nicht dauerhaft aufbewahrt. In die Datenbank wandert nur die Vereinbarung. Die Begründung steht in Abschnitt 6.

### 2.3 Wo die drei Werkzeuge im Modell wiederzufinden sind

Das **Personaltableau** ist eine Abfrage über `person`, `kapazitaet` und `person_qualifikation`. Es wird nicht mehr gepflegt, es wird erzeugt.

Das **Portfolio** ist das Personenblatt: alle Zeilen aus `einsatz` (aktuell und früher), `person_qualifikation`, `wunsch` und `vereinbarung` zu einer Person. Der Tatsachenteil ist vorausgefüllt. Die Lehrkraft prüft ihn und ergänzt ihre Wünsche und die Kenntnisse, die in keiner Akte stehen. Die Reflexionsfunktion des Portfolios bleibt erhalten, weil die Lehrkraft das Blatt vor einem Gespräch selbst in der Hand hat.

Die **Kompetenzmatrix** liefert dem Modell den Schlüssel und der Schulleitung die Denkfigur, aber keine gespeicherten Daten.

Neu ist das **Aufgabenblatt**: zu einer Aufgabe das Soll, die aktuellen Träger mit Stunden, Anrechnung und Erfahrung, alle weiteren qualifizierten Personen, die freigegebenen Wünsche und das Abgangsdatum der Träger.

### 2.4 Unterrichtsverteilung: Lerngruppen, Fachrahmen und Vorschlag der Fachschaft

Für Fachbilanz und mehrjährige Vorschau genügt die Ebene „Fach und Stufe“. Für den zweiten Hauptzweck des Werkzeugs, die Unterrichtsverteilung, braucht es die Ebene darunter, denn eine Unterrichtsverteilung ordnet Lehrkräfte einzelnen Lerngruppen zu. Der Baustein bildet ein Verfahren ab, das die Fachschaften beteiligt: Die Schulleitung gibt vor, welche Stunden in einem Fach zu belegen sind, und die Fachschaft teilt sie unter ihren Mitgliedern selbst auf. Mit „Fachschaft“ sind die Lehrkräfte eines Fachs gemeint, ihr Gremium ist die Fachkonferenz.

| Tabelle | Schlüssel | Felder | Quelle | Schutzklasse |
| --- | --- | --- | --- | --- |
| `lerngruppe` | PK `lerngruppe_id`; FK `plan_id`, FK `aufgabe_id` | `jahrgang`, `bezeichnung` (zum Beispiel „8b“ oder „Q1 LK“), `kursart` (Klassenverband, Grundkurs, Leistungskurs, Wahlpflichtkurs und weitere nach Schulform), `wochenstunden`, `schuelerzahl` (für Auslastung und Ganzkurs-Korridor, leer wenn nicht bekannt), `gilt_in` (beide Halbjahre, nur 1. HJ, nur 2. HJ – im Planungs-Jahrespaar hängt jede Lerngruppe einmalig am führenden Planstand des 1. Halbjahrs, statt unverbunden verdoppelt zu werden), `kooperation` (nein, eigener Kurs mit Externen, Kurs an Partnerschule), `kooperationsschule` (optional), `schiene` (optional: unverbindliche Kopplungskennung, perspektivisch ggf. aus dem SVWS), FK `vorgaenger_id` (dieselbe Lerngruppe im vorigen Schuljahr), `zeilenart`, `svws_lerngruppe_id` | laufendes Halbjahr aus dem SVWS; für die Planung aus `stundentafel` und `jahrgangsgeruest` erzeugt, Kurse nach den Wahlen von Hand oder aus der Kursplanung | 1 Verwaltungsdaten |
| `fachrahmen` | PK `person_id` + `plan_id` + `fach_id` + `stufe` | `stufe` (alle, Sek I, Sek II; Vorbelegung „alle“), `stunden_soll` (Unterrichtsstunden, die die Person in diesem Planstand in das Fach einbringt), `toleranz_std` (zulässige Abweichung ohne Konflikt, Vorbelegung 1,0) | Schulleitung; vorbelegt mit dem Einsatz des laufenden Schuljahrs | 1 Verwaltungsdaten |
| `fachschaftsstatus` | PK `plan_id` + `fach_id` | `status` (offen, vorlage_ausgegeben, vorschlag_eingereicht bzw. eingelesen, entschieden), `eingereicht_am`, `quelle_formular` (Beleg oder Dateiname des eingelesenen Vorschlagsformulars) | Schulleitung beim Ausgeben und Einlesen des Formulars sowie bei Entscheidung | 1 Verwaltungsdaten |
| `zuteilung` | PK `lerngruppe_id` + `person_id` + `ebene` + `gilt_ab` | `ebene` (Vorbelegung der Schulleitung, Vorschlag der Fachschaft, Entscheidung der Schulleitung), `gilt_ab` und `gilt_bis` (Zeitraum der Zuteilung innerhalb des Schuljahrs; Standard sind die Grenzen gemäß `lerngruppe.gilt_in`; ermöglicht eindeutige Lehrkraftwechsel zum 1. Februar oder 1. November), `wochenstunden` (unterrichtet), `deputat_stunden` (deputatswirksam; Vorbelegung gleich `wochenstunden`, nur bei Abweichung wie 67,5-Minuten-Takt oder Teilung gepflegt), `doppelbesetzung` (ja oder nein), `zeilenart` (importiert oder geplant) | Schulleitung für Vorbelegungen und Entscheidung; Formular-Import für den Fachschaftsvorschlag; SVWS-Import im gültigen Plan | 1 Verwaltungsdaten |

Das Verfahren hat sechs Schritte.

1. **Ausgangslage des Planjahrs prüfen.** Bevor einzelne Lerngruppen verteilt werden, prüft die Schulleitung die Gesamtbilanz des Planjahrs: Wer ist in beiden Halbjahren da, welche Abgänge, Rückkehrer, Befristungen, Teilzeitänderungen, Abordnungen und Platzhalter-Stellen (`ist_platzhalter = ja`) stehen an, und geht der verfügbare Gesamtstundenumfang rechnerisch gegen den geschätzten Gesamtbedarf auf?
2. **Lerngruppen im Jahrespaar anlegen und bei Bedarf vorbelegen.** Für das nächste Schuljahr legt das Werkzeug beide Halbjahre als gekoppeltes Jahrespaar an (`partner_plan_id`). Jede geplante Lerngruppe wird genau einmal am führenden Planstand des 1. Halbjahrs angelegt und trägt über `gilt_in` (`beide`, `nur 1. HJ`, `nur 2. HJ`), in welchen Halbjahren sie stattfindet; dadurch existieren Ganzjahresgruppen nicht doppelt und ohne Verbindung. Bei einem Lehrkraftwechsel mitten im Schuljahr (etwa zum 1. Februar oder 1. November) erhält `zuteilung` getrennte Zeitabschnitte über `gilt_ab` und `gilt_bis`. Kurse trägt die Schulleitung nach den Wahlen ein oder übernimmt sie aus der Kursplanung. Kurse mit `kooperation` „Kurs an Partnerschule“ erscheinen zur Übersicht, zählen aber mit null Stunden in `bedarf.soll_stunden` und benötigen keine eigene Lehrkraft. Für alle übrigen Lerngruppen ist `bedarf.soll_stunden` die Summe ihrer Wochenstunden im jeweiligen Halbjahr. Einzelne Lerngruppen kann die Schulleitung bereits vorab besetzen (`ebene`: „Vorbelegung der Schulleitung“), auch als Sammelaktion für fortgeführte Kontinuitätsgruppen (z. B. Hauptfächer Jahrgänge 6/7 oder Q2).
3. **Wünsche (optional getrennt) einholen.** Soweit die Schule die freiwillige Selbstauskunft (Abschnitt 7.5) nutzt, nennt jede Lehrkraft über ihr Personenblatt, welche Stunden, Aufgaben oder Fortbildungen sie übernehmen oder abgeben möchte (`wunsch`), und legt fest, wer das sieht. Solange die Selbstauskunft nicht freigeschaltet ist, bleiben die zugehörigen Felder und Spalten unsichtbar.
4. **Fachrahmen (optional, standardmäßig leer).** Am Gymnasium hat fast jede Lehrkraft zwei Fächer. Im Regelfall bleibt der Fachrahmen leer: Die Fachschaften erhalten nur die zu belegenden Lerngruppen (samt etwaiger Vorbelegungen der Schulleitung), und weil jede Lehrkraft an den Absprachen all ihrer Fächer teilnimmt, pendelt sich die Aufteilung zwischen ihren Fächern über die Fachschaftsvorschläge von selbst ein. Erst der Abgleich zeigt, wo eine Person in der Summe ihrer Fächer über oder unter ihrem Unterrichtssoll liegt. Wo ein Fach besonders eng ist oder die Schulleitung gezielt vorsteuern will, kann sie vorab einen Fachrahmen setzen – bei Bedarf mit einer weichen Toleranz (`toleranz_std`, standardmäßig ±1 Stunde) und eingegrenzt auf eine Stufe (`stufe`).
5. **Vorschlag der Fachschaft (Vorlage und Erfassung/Import).** Die Fachschaften benötigen im Standardbetrieb **kein eigenes Schreibrecht** in Fachwerk. Das Werkzeug erzeugt je Fach eine strukturierte Vorlage (zuerst als klares Druckblatt mit zügiger Erfassung im Raster, ergänzend als Excel-Vorlage; Status `vorlage_ausgegeben`) mit den zu belegenden Lerngruppen (samt verbindlicher Vorbelegungen der Schulleitung, Vorgänger-Lehrkraft, `gilt_in`, gegebenenfalls geplanter Klassenleitung aus `einsatz` und optionalem Schienen-Hinweis) sowie – sofern gesetzt oder freigegeben – Fachrahmen und Wünschen. Die Fachschaft einigt sich auf ihren Vorschlag (ausdrücklich ein Wunsch, über den die Schulleitung anders entscheiden kann), und die Schulleitung erfasst bzw. liest den Rücklauf in Fachwerk ein (Ebene „Vorschlag der Fachschaft“, Status `vorschlag_eingereicht` in `fachschaftsstatus`). So bleiben Rollen- und Rechteverwaltung einfach.
6. **Abgleich und Entscheidung.** Das Werkzeug legt die Vorschläge aller Fachschaften übereinander und prüft automatisch in drei Dringlichkeitsstufen (Blocker, bewusst zu entscheiden, Hinweis) mit konfigurierbaren Toleranzen und dem Zustand „geklärt, bleibt so“: Lerngruppen ohne Lehrkraft, Zuteilungen an im Zeitraum abwesende oder ausgeschiedene Personen, Überschreitungen eines gesetzten Fachrahmens über `toleranz_std` hinaus, Personen über oder unter ihrem Unterrichtssoll (bei Epochenfächern über beide Halbjahre und den Jahresdurchschnitt zusammen), Zuteilungen ohne Lehrbefähigung, doppelte Belegungen derselben `schiene` (sofern gepflegt) sowie weiche Hinweise (z. B. Klassenleitung ohne Unterricht in der eigenen Klasse, viele Korrekturgruppen, Lehrkraftwechsel in fortgeführten Lerngruppen). Die drei Ebenen wirken als **Überlagerung (`Entscheidung > Vorbelegung > Vorschlag`)**: Ohne ausdrückliche Abweichung der Schulleitung gilt die Vorbelegung bzw. der Fachschaftsvorschlag; erst eine geänderte Zuteilung schreibt eine eigene Zeile auf der Ebene „Entscheidung“. So bleiben Abweichungen unmittelbar sichtbar, und ein korrigierter Fachschaftsrücklauf überschreibt keine bereits getroffene Schulleitungs-Entscheidung. Die Schulleitung steuert Ausfälle, Belastung (etwa Zahl der Korrekturgruppen) und die Rückkopplung mit der Stundenplanbarkeit nach, schließt Fächer schrittweise ab und hält benannte Fassungen (mit Änderungslisten gegenüber der Vorfassung) fest.

Der Einsatz für Unterricht in `einsatz` ist keine doppelt gepflegte Tabelle, sondern wird als **berechnete Sicht** je Halbjahr aus der jeweils wirksamen `zuteilung` (`Entscheidung > Vorbelegung > Vorschlag`, gerechnet mit `deputat_stunden`, gefiltert nach `lerngruppe.gilt_in` und zeitlicher Überschneidung von `zuteilung.gilt_ab`/`gilt_bis` mit dem Zielhalbjahr) abgeleitet, getrennt nach `unterrichtsstunden` und `doppelbesetzung_std`. Alle Sichten aus Abschnitt 4 rechnen unverändert weiter, und Abweichungen zwischen Zuteilung und Einsatz sind konstruktiv ausgeschlossen. Durch die Kopplung beider Halbjahre (`partner_plan_id`) sind Epochenwechsel von Beginn an im Jahresausgleich sichtbar.

**Fachpotenzial und Fachangebot.** Das Fachpotenzial (Abschnitt 3, Abfrage 1) zählt alle Stunden aller Lehrkräfte mit Lehrbefähigung und ist deshalb nur eine Obergrenze. Der Baustein stellt zwei genauere Zahlen daneben. Die Wunschspanne ist die Summe der Umfänge, die die Lehrkräfte in dem Fach geben möchten. Das Fachangebot ist die Summe der gesetzten Rahmen. Liegt der Bedarf innerhalb der Wunschspanne, lässt sich das Fach besetzen, ohne einen Wunsch zu übergehen. Liegt er darüber, reichen die Lehrbefähigungen vielleicht aus, die Bereitschaft aber nicht, und darüber ist zu sprechen, bevor die Fachschaft verteilt. Die Fachschaft äußert ihren Willen durch den Vorschlag selbst. Grundsätze, die sie sich gibt, etwa zum Wechsel bei Leistungskursen, stehen in ihrem Protokoll und nicht im Werkzeug.

**Verhältnis zum SVWS (eigenes schlankes UV-Modell mit austauschbarem Adapter).** Der SVWS-Server baut ein eigenes Modul Unterrichtsverteilung (`UV_*`) auf, das Lerngruppen, Lehrkräfte (`Wochenstunden` und `WochenstundenAngerechnet`), Kooperationskurse, Klassenleitungen (`UV_Klassen_Lehrer`) und Schienen umfasst. Es kennt jedoch weder Einsatzwünsche noch Fachrahmen noch Fachschaftsvorschläge, seine Tabellen befinden sich noch im Umbau (mehrere Schema-Revisionen zwischen Revision 48 und 66), und bei gekapseltem Citrix- oder Rechenzentrumsbetrieb fehlt Schulen der direkte API-Zugriff für ein Zurückschreiben (ein SQLite-Reimport im SVWS überschreibt das gesamte Schema). Fachwerk führt deshalb ein **eigenes, stabiles, aber SVWS-kompatibel geschnittenes UV-Modell** (`deputat_stunden`, `kooperation`, `svws_lerngruppe_id`) und kapselt den Austausch in einem austauschbaren Import-/Export-Adapter: Aus derselben SVWS-SQLite-Sicherung liest der Adapter heute die klassischen Tabellen (`Kurse`, `KursLehrer`, `SchuelerLeistungsdaten`, `KlassenLehrer`, `Gost_*`) und – sobald eine Schule das SVWS-Modul nutzt – zusätzlich die `UV_*`-Tabellen (einschließlich Stundentafel und gegebenenfalls Schienen). Der Ausgang läuft im Standardbetrieb über einen strukturierten Export (Übergabeliste/CSV sowie – nach Prüfung an Untis – `GPU002.txt`), perspektivisch auch über einen optionalen API-Adapter. Räume und Zeiten bleiben in jedem Fall im SVWS oder im Stundenplanprogramm.

## 3. Durchgerechnetes Beispiel

Alle Namen und Zahlen sind erfunden und vereinfacht, auch die Stundentafelwerte und die Altersermäßigung. Die Schule ist ein Gymnasium mit 25,5 Pflichtstunden, betrachtet wird das erste Halbjahr 2026/27 (Planstand `2026/27-1`, Art „gültig“) und das Fach Chemie.

**Personen und Kapazität im Planstand 2026/27-1**

| Kürzel | Name | Status | Qualifikationen | Pflichtstunden | Ermäßigung | Abgang (Sicherheit) |
| --- | --- | --- | --- | --- | --- | --- |
| HOF | Hoffmann | Lebenszeit, Vollzeit | Chemie Sek I und II, Mathematik Sek I und II, Fachkunde Gefahrstoffe | 25,5 | 3 | Ruhestand zum 31.07.2028 (angekündigt) |
| DEM | Demir | Lebenszeit, Vollzeit | Chemie Sek I und II, Biologie Sek I und II | 25,5 | 0 | nicht vor 2035 (rechnerisch) |
| NOW | Nowak | Probezeit, Vollzeit | Chemie Sek I und II, Englisch Sek I und II | 25,5 | 0 | nicht vor 2035 (rechnerisch) |
| YIL | Yilmaz | Lebenszeit, Teilzeit | Physik Sek I und II, Mathematik Sek I und II | 18 | 0 | nicht vor 2035 (rechnerisch) |

**Aufgaben und Bedarf im Planstand 2026/27-1 (Ausschnitt)**

| Aufgabe | Pflichtvoraussetzung | Soll | Herkunft | Berechnung | Quelle; Besetzung durch |
| --- | --- | --- | --- | --- | --- |
| Unterricht Chemie Sek I | Lehrbefähigung Chemie Sek I | 24 Std. | Stundentafel | Jahrgänge 7 bis 10, je 3 Züge × 2 Std. | SVWS; Schulleitung |
| Unterricht Chemie Sek II | Lehrbefähigung Chemie Sek II | 22 Std. | Stundentafel | EF: 2 GK × 3; Q1 und Q2: je 1 GK × 3 + 1 LK × 5 | SVWS; Schulleitung |
| Sammlungsleitung Chemie | Lehrbefähigung Chemie | 1 Leitung, 1 Stellvertretung, 1 Anrechnungsstunde | Organisation | | SVWS (Funktionskatalog der Schule); Schulleitung |
| Gefahrstoffbeauftragung | Fachkunde Gefahrstoffe | 1 Person | Pflicht der Schulleitung, auf eine Lehrkraft übertragen (RISU-NRW) | | Werkzeug; Schulleitung, mit Zustimmung der Lehrkraft |
| Vorsitz der Fachkonferenz Chemie | keine | 1 Person | Rechtspflicht (§ 70 Abs. 1 SchulG) | | Werkzeug; Wahl durch die Fachkonferenz für ein Schuljahr |
| Betreuung „Jugend forscht“ | keine | 2 Personen | Schulprogramm, Ziel „Forschendes Lernen in den Naturwissenschaften“ | | Werkzeug; Schulleitung |

Drei der sechs Aufgaben kennt der SVWS nicht. Die Schulleitung hat sie von Hand angelegt, jeweils mit Herkunft und Besetzungsweg. Der Vorsitz der Fachkonferenz ist ein Wahlamt. Er steht im Katalog, damit er sichtbar ist, die Schulleitung besetzt ihn aber nicht.

**Jahrgangsgerüst im Planstand 2026/27-1 (Sekundarstufe I)**

| Jahrgang | 5 | 6 | 7 | 8 | 9 | 10 |
| --- | --- | --- | --- | --- | --- | --- |
| Züge | 4 | 4 | 3 | 3 | 3 | 3 |

Chemie steht in den Jahrgängen 7 bis 10 mit je zwei Wochenstunden in der Stundentafel. Daraus errechnet sich das Soll der Sekundarstufe I: 4 Jahrgänge × 3 Züge × 2 Stunden = 24.

**Einsatz im Planstand 2026/27-1**

| Person | Chemie Sek I | Chemie Sek II | andere Fächer | Summe Unterricht | Unterrichtssoll | Saldo | Aufgaben außerhalb des Unterrichts |
| --- | --- | --- | --- | --- | --- | --- | --- |
| HOF | 0 | 16 (beide LK, zwei GK) | Mathematik 5 | 21 | 25,5 − 3 − 1 = 21,5 | −0,5 | Sammlungsleitung (1 Anrechnungsstunde), Gefahrstoffbeauftragung, Vorsitz der Fachkonferenz Chemie (Wahlamt), Jugend forscht |
| DEM | 12 | 6 | Biologie 8 | 26 | 25,5 | +0,5 | Stellvertretung Sammlung, Lehrerrat (Wahlamt, endet am 31.07.2028) |
| NOW | 8 | 0 | Englisch 17 | 25 | 25,5 | −0,5 | keine |
| YIL | 4 | 0 | Physik 8, Mathematik 6 | 18 | 18 | 0 | keine |

Das Unterrichtssoll ist der an dieser Schule verfügbare Umfang aus `kapazitaet`, hier also die Pflichtstundenzahl abzüglich der personenbezogenen Ermäßigung, vermindert um die aufgabenbezogene Anrechnung aus `einsatz`. Die Trennung der beiden Abzüge ergibt sich aus dem Modell von selbst.

**Wünsche (Selbstauskunft)**

| Person | Bezug | Richtung |
| --- | --- | --- |
| NOW | Betreuung „Jugend forscht“ | übernehmen, ab 2027/28-1 |
| YIL | Betreuung „Jugend forscht“ | übernehmen |
| HOF | Sammlungsleitung Chemie | abgeben, ab 2027/28-1 |

### Abfrage 1: Fachbilanz Chemie 2026/27-1

Das Tableau würde melden: drei Lehrkräfte mit Chemie und zusammen 76,5 Pflichtstunden bei 46 Stunden Bedarf, also reichlich. Die Fachbilanz vergleicht stattdessen `bedarf` mit `einsatz` und prüft bei jeder Einsatzzeile, ob die Person die Pflichtvoraussetzung der Aufgabe besitzt.

| Aufgabe | Soll | Ist | davon mit Lehrbefähigung | fachfremd |
| --- | --- | --- | --- | --- |
| Chemie Sek I | 24 | 24 | 20 | 4 (17 %) |
| Chemie Sek II | 22 | 22 | 22 | 0 |
| Summe | 46 | 46 | 42 | 4 (9 %) |

Die Schule ist rechnerisch versorgt, aber vier Stunden in der Sekundarstufe I werden ohne Lehrbefähigung erteilt, und 16 der 22 Oberstufenstunden liegen bei einer einzigen Person.

Neben Soll und Ist stellt die Fachbilanz das **Fachpotenzial**: die Summe des Unterrichtssolls aller Lehrkräfte, die die Pflichtvoraussetzung besitzen, gleichgültig, wo sie gerade eingesetzt sind. Für Chemie sind das Hoffmann (21,5), Demir (25,5) und Nowak (25,5), zusammen 72,5 Stunden bei 46 Stunden Bedarf. Das Potenzial ist eine Obergrenze. Dieselben Stunden zählen auch im Zweitfach mit, und die Potenziale mehrerer Fächer lassen sich deshalb nicht addieren. Die Zahl erlaubt eine erste Unterscheidung:

| Befund | Bedeutung |
| --- | --- |
| Potenzial unter dem Soll | Mit dem vorhandenen Stundenumfang ist das Fach nicht fachgerecht zu decken. Es helfen nur Einstellung, Abordnung, Qualifizierung oder eine Aufstockung. |
| Potenzial über dem Soll | Eine Lösung im Haus ist möglich, aber nicht sicher, denn dieselben Stunden werden auch in den anderen Fächern dieser Lehrkräfte gebraucht. Ob sie aufgeht, zeigt erst eine Variante mit den Fachbilanzen der abgebenden Fächer. |

Hier liegt das Potenzial weit über dem Soll. Die vier fachfremden Stunden könnten also eine Frage der Verteilung sein, und Abfrage 4 rechnet zwei Wege durch. Wie viele Stunden die drei Lehrkräfte in Chemie geben möchten, sagt das Potenzial nicht. Das zeigen erst die Wunschspanne und der Fachrahmen in Abfrage 5.

### Abfrage 2: Vorschau 2028/29-1

Die Vorschau rechnet beide Seiten für ein künftiges Halbjahr neu. Auf der Ist-Seite schreibt sie den aktuellen Einsatz fort, wendet die Kapazität des Zielhalbjahrs an und nimmt alle Personen heraus, deren `abgang_voraussichtlich` vor dem betrachteten Halbjahr liegt. Sie zeigt dabei an, wie sicher jeder Abgang ist. Hier ist es nur der angekündigte Ruhestand von Hoffmann, rechnerische Abgänge gibt es bis dahin nicht. Auf der Soll-Seite rückt sie das Jahrgangsgerüst zwei Jahre weiter. Die heute vierzügigen Jahrgänge 5 und 6 stehen 2028/29 in den Jahrgängen 7 und 8. Chemie braucht in der Sekundarstufe I dann (4 + 4 + 3 + 3) × 2 = 28 Stunden statt 24. Der Bedarf der Oberstufe ist geschätzt und unverändert übernommen, weil die breiteren Jahrgänge die Oberstufe bis dahin nicht erreichen (Abfrage 6).

| | Sek I | Sek II | zusammen | Sicherheit |
| --- | --- | --- | --- | --- |
| Bedarf | 28 | 22 | 50 | Sek I berechnet aus dem fortgeschriebenen Jahrgangsgerüst, Sek II geschätzt |
| Fortgeschriebener Einsatz | 24 (DEM 12, NOW 8, YIL 4) | 6 (DEM) | 30 | Abgang von HOF angekündigt |
| davon mit Lehrbefähigung | 20 | 6 | 26 | |
| unbesetzt | 4 | 16 | 20 | |
| nicht fachgerecht gedeckt (unbesetzt oder fachfremd) | 8 | 16 | 24 | |

Die Vorschau weist zwei Zahlen aus, die man nicht verwechseln darf. Zwanzig Stunden sind unbesetzt, das sind etwa 0,8 Stellen. Vier weitere sind besetzt, aber fachfremd, sodass 24 Stunden oder gut 0,9 Stellen nicht fachgerecht gedeckt sind. Die 16 Stunden der Oberstufe sind die beiden Leistungskurse und zwei Grundkurse von Hoffmann. Vier der unbesetzten Stunden kommen aus den breiteren Jahrgängen und wären bei bloßer Fortschreibung des heutigen Bedarfs nicht aufgefallen.

Das Fachpotenzial liegt nach dem Abgang bei 51 Stunden (Demir und Nowak je 25,5) und damit eine Stunde über dem Bedarf von 50. Nach der Tabelle aus Abfrage 1 ist eine Lösung im Haus also rechnerisch möglich. Sie hätte einen hohen Preis: Deckten Demir und Nowak die 50 Stunden allein, bliebe von ihren heutigen 25 Stunden Biologie und Englisch eine übrig, und 24 Stunden wären dort neu zu besetzen. Ob das Kollegium das auffangen kann, zeigen erst die Fachbilanzen von Biologie und Englisch und eine durchgerechnete Variante. Aus der Chemierechnung allein folgt deshalb kein Einstellungsbedarf, wohl aber die Frage, die vor einer Ausschreibung zu klären ist. Die Einsatzwünsche beantworten einen Teil davon. Nach den Wünschen für 2027/28 (Abfrage 5) möchten Demir und Nowak zusammen 26 bis 34 Stunden Chemie geben. Bleibt es dabei, fehlen 2028/29 auch am oberen Rand der Wünsche 16 Stunden. Das Werkzeug rechnet keine optimale Verteilung aus, das bleibt Aufgabe der Unterrichtsverteilung.

Weil der Abgang nur angekündigt ist, zeigt die Vorschau auch den anderen Verlauf: Bleibt Hoffmann, fehlen 2028/29 nur die vier Stunden aus den breiteren Jahrgängen.

### Abfrage 3: Abgangsvorschau Hoffmann

Diese Sicht verbindet das Abgangsdatum (Tableau) mit den getragenen Aufgaben (Portfolio), den Qualifikationen der anderen und den Wünschen.

| Aufgabe von HOF | Herkunft | weitere Träger | qualifiziert, aber nicht eingesetzt | Wunsch „übernehmen“ | Befund |
| --- | --- | --- | --- | --- | --- |
| Chemie Sek II, 16 Std. | Stundentafel | DEM (6 Std., nur Grundkurse) | NOW (laut Einsatzgeschichte bisher keine Oberstufenstunde in Chemie) | keiner | DEM könnte 2027/28 erstmals einen Leistungskurs und NOW einen Grundkurs übernehmen, solange HOF noch beraten kann |
| Mathematik, 5 Std. | Stundentafel | YIL (6 Std.) und die übrige Fachschaft | laut Fachbilanz Mathematik | keiner | in der Fachbilanz Mathematik zu prüfen |
| Sammlungsleitung | Organisation | DEM als Stellvertretung | NOW | keiner; HOF möchte abgeben | Leitung wird frei; die Übergabe an DEM liegt nahe, eine Zusage fehlt noch |
| Gefahrstoffbeauftragung | Pflicht der Schulleitung, übertragen | niemand | niemand | keiner | kritisch: einzige Person mit der Fachkunde. Ohne Nachfolge fällt die Aufgabe an die Schulleitung zurück. Rechtzeitig eine zweite Person fachkundig machen und ihre Zustimmung einholen |
| Vorsitz der Fachkonferenz Chemie | Rechtspflicht, Wahlamt | niemand | alle Mitglieder der Fachkonferenz | keiner | Neuwahl durch die Fachkonferenz; die Schulleitung kann nur rechtzeitig daran erinnern |
| Jugend forscht | Schulprogramm | niemand (Soll 2, Ist 1) | keine Voraussetzung | NOW, YIL | zwei Wünsche, noch keine Zusagen, treffen auf einen Bedarf, der schon heute nicht gedeckt ist |

Aus dieser Sicht und der Vorschau ergeben sich die sachlichen Bausteine für eine Ausschreibung im Fach Chemie: annähernd eine volle Stelle im Fach, Einsatz in der Oberstufe einschließlich Leistungskurs, dazu die Bereitschaft, die Fachkunde Gefahrstoffe zu erwerben. Die Wettbewerbsbetreuung muss nicht in die Ausschreibung, weil sie voraussichtlich im Haus besetzbar ist. Das ist eine brauchbare Auskunft, denn in einem Mangelfach verengt jede Zusatzanforderung den Bewerberkreis. Zusatzanforderungen aus dem Schulprogramm liefert das Werkzeug nicht von selbst. Es zeigt über die Sicht „Schulprogramm-Deckung“ nur, welche Ziele noch nicht mit Personen hinterlegt sind. Ob ausgeschrieben wird und mit welchem Text, entscheidet die Schulleitung.

### Abfrage 4: Zwei Umbesetzungen als Varianten vergleichen

Die Schulleitung will die vier fachfremden Chemiestunden zum zweiten Halbjahr beseitigen. Der Hauptplan `2026/27-2` (Art „Planung“) ist zunächst eine Fortschreibung des ersten Halbjahrs. Sie legt zwei Varianten an. In V1 übernimmt Nowak die vier Stunden Chemie Sek I von Yilmaz und gibt dafür vier Stunden Englisch ab, das sind drei geänderte Einsatzzeilen. In V2 übernimmt Hoffmann die vier Stunden und gibt dafür vier der fünf Mathematikstunden an Yilmaz ab. Beide haben die Lehrbefähigung Mathematik für beide Stufen.

| | Hauptplan 2026/27-2 | Variante V1 | Variante V2 |
| --- | --- | --- | --- |
| Einsatz HOF | Chemie Sek II 16, Mathematik 5, Summe 21 | unverändert | Chemie Sek I 4, Chemie Sek II 16, Mathematik 1, Summe 21 |
| Einsatz NOW | Chemie Sek I 8, Englisch 17, Summe 25 | Chemie Sek I 12, Englisch 13, Summe 25 | unverändert |
| Einsatz YIL | Chemie Sek I 4, Physik 8, Mathematik 6, Summe 18 | Physik 8, Mathematik 6, Summe 14 | Physik 8, Mathematik 10, Summe 18 |
| Chemie Sek I fachfremd | 4 von 24 Std. | 0 von 24 Std. | 0 von 24 Std. |
| Englisch | wie bisher besetzt | 4 Std. weniger besetzt | wie bisher besetzt |
| Mathematik (HOF und YIL) | 11 | 11 | 11 |
| Saldo YIL | 0 | −4 | 0 |
| Chemiestunden bei HOF (Abgang 2028) | 16 von 46 | 16 von 46 | 20 von 46 |
| Chemiestunden bei NOW | 8 | 12 | 8 |

V1 schließt die Lücke in Chemie und öffnet zwei neue Fragen: Wer übernimmt die vier Stunden Englisch, und wo werden die vier freien Stunden von Yilmaz gebraucht? V2 schließt dieselbe Lücke, ohne dass sich ein Saldo oder die Besetzung eines anderen Fachs ändert. Für dieses Halbjahr ist V2 die bessere Lösung. Sie legt aber vier weitere Chemiestunden auf die Person, die in anderthalb Jahren geht, während V1 Nowak im Fach aufbaut. Diese Abwägung nimmt das Werkzeug der Schulleitung nicht ab. Es legt sie offen. Die Rechnung gilt auf der Ebene der Stundensummen. Ob sich die Mathematikkurse so teilen lassen und ob der Tausch im Stundenplan aufgeht, prüft weiterhin das Stundenplanprogramm.

### Abfrage 5: Unterrichtsverteilung 2027/28 mit der Fachschaft Chemie

Im Frühjahr 2027 entsteht die Unterrichtsverteilung für `2027/28-1` (Hauptplan, Art „Planung“). Hoffmann ist in diesem Schuljahr noch da. Der Jahrgang 7 ist dann vierzügig, Chemie hat in der Sekundarstufe I also 13 Klassen mit je zwei Stunden, zusammen 26. Die Oberstufe bleibt nach den Kurswahlen bei sechs Kursen mit 22 Stunden. Der Bedarf beträgt 48 Stunden in 19 Lerngruppen.

**Schritt 1: Einsatzwünsche aus der Selbstauskunft**

| Person | gewünschter Umfang in Chemie | weiterer Wunsch | für die Fachschaft sichtbar |
| --- | --- | --- | --- |
| HOF | 16 bis 20 Std. | den laufenden Leistungskurs in die Q2 weiterführen | ja |
| DEM | 14 bis 18 Std. | einen Leistungskurs übernehmen | ja |
| NOW | 12 bis 16 Std. | in der Oberstufe unterrichten | ja |
| YIL | 0 | Chemie abgeben | ja |

**Schritt 2: Wunschspanne und Fachrahmen**

| Größe | Chemie 2027/28-1 | Bedeutung |
| --- | --- | --- |
| Bedarf | 48 | Summe der Lerngruppen |
| Fachpotenzial | 72,5 | alle Stunden aller Lehrkräfte mit Lehrbefähigung, eine Obergrenze |
| Wunschspanne | 42 bis 54 | Summe der gewünschten Umfänge |
| Fachangebot | 48 (HOF 18, DEM 16, NOW 14) | Summe der Rahmen, die die Schulleitung setzt |

Der Bedarf liegt innerhalb der Wunschspanne. Die Schulleitung kann den Rahmen also setzen, ohne einen Wunsch zu übergehen. Der Rahmen eines Fachs wirkt in den anderen Fächern derselben Lehrkräfte:

| Person | Unterrichtssoll | Chemie | übrige Fächer | Saldo | gegenüber 2026/27 |
| --- | --- | --- | --- | --- | --- |
| HOF | 21,5 | 18 | Mathematik 3 | −0,5 | Chemie +2, Mathematik −2 |
| DEM | 25,5 | 16 | Biologie 10 | +0,5 | Chemie −2, Biologie +2 |
| NOW | 25,5 | 14 | Englisch 11 | −0,5 | Chemie +6, Englisch −6 |
| YIL | 18 | 0 | Physik 10, Mathematik 8 | 0 | Chemie −4, Physik +2, Mathematik +2 |

Englisch gibt sechs Stunden ab, Biologie und Physik bekommen je zwei, Mathematik bleibt gleich. Die Schulleitung setzt den Rahmen erst, wenn die Fachbilanzen dieser Fächer das tragen. An dieser Tabelle zeigt sich, warum der Rahmen bei ihr liegt und nicht bei den Fachschaften.

**Schritt 3: Vorschlag der Fachschaft**

| Person | Sekundarstufe II | Sekundarstufe I | Summe | Rahmen |
| --- | --- | --- | --- | --- |
| HOF | Leistungskurs Q2 (5, weitergeführt), Grundkurs Q1 (3) | 5 Klassen (10) | 18 | 18 |
| DEM | Leistungskurs Q1 (5, zum ersten Mal), Grundkurs Q2 (3, weitergeführt) | 4 Klassen (8) | 16 | 16 |
| NOW | beide Grundkurse der EF (6, zum ersten Mal in der Oberstufe) | 4 Klassen (8), darunter die beiden bisher fachfremd unterrichteten | 14 | 14 |
| zusammen | 22 | 13 Klassen (26) | 48 | 48 |

Alle 19 Lerngruppen sind besetzt, keine Stunde wird fachfremd erteilt, und die Wünsche sind erfüllt. Die Fachschaft hat dabei etwas geregelt, was die Schulleitung ohne Kenntnis der Kurse nicht hätte vorgeben können: Hoffmann führt den laufenden Leistungskurs zu Ende und überlässt den neuen Demir. Der Kurs, der 2028/29 in die Q2 geht, liegt damit schon bei der Lehrkraft, die bleibt.

**Schritt 4: Abgleich und Entscheidung**

Der Abgleich legt die Vorschläge aller Fachschaften übereinander. Für Chemie meldet er nichts. Die Fachschaft Mathematik hat Hoffmann wie bisher mit fünf Stunden eingeplant, der Rahmen liegt bei drei:

| Person | Chemie | Mathematik | Summe der Vorschläge | Unterrichtssoll | Befund |
| --- | --- | --- | --- | --- | --- |
| HOF | 18 | 5 | 23 | 21,5 | 1,5 Stunden über dem Unterrichtssoll; Rahmen in Mathematik um 2 überschritten |

Die Schulleitung klärt das mit der Fachschaft Mathematik, die die beiden Stunden anders vergibt, und übernimmt danach die Vorschläge als Entscheidung.

Gegenüber dem laufenden Jahr sind die vier fachfremden Stunden beseitigt, und von den 22 Oberstufenstunden liegen noch 8 statt 16 bei Hoffmann. Rechnet man die Vorschau auf 2028/29 von diesem Stand aus neu, bleiben 20 Stunden unbesetzt (davon nur noch 8 statt 16 in der Sekundarstufe II und 12 in der Sekundarstufe I), keine Stunde wird mehr fachfremd erteilt, und der Leistungskurs der Q2 ist versorgt.

### Abfrage 6: Wechsel der Zügigkeit bis in die Oberstufe

Die Schule nimmt seit 2025/26 vier statt drei Klassen auf. Die Jahrgänge 5 und 6 sind deshalb vierzügig, die Jahrgänge 7 bis 10 dreizügig. Die Vorschau aus Abfrage 2 reicht bis 2028/29 und lässt die Oberstufe unverändert, weil die breiten Jahrgänge sie bis dahin nicht erreichen. Die Frage ist, was der Wechsel für Chemie bedeutet, bis diese Jahrgänge durch die Schule gegangen sind.

Das Werkzeug rechnet dafür denselben Ausgangs-Planstand mit zwei Prognoseszenarien (`prognoseszenario`). Das Standardszenario enthält keine Zeile in `eingangsprognose` und nimmt deshalb an, dass es bei vier Eingangsklassen bleibt. Das Szenario „dreizügig ab 2027/28“ enthält für jedes Schuljahr ab 2027/28 eine Zeile mit drei Klassen und 81 Schülerinnen und Schülern. Chemie wird in den Jahrgängen 7 bis 10 mit je zwei Stunden unterrichtet. In der Oberstufe rechnet das Werkzeug den heutigen Bedarf je Jahrgangsstufe (EF 6 Stunden, Q1 und Q2 je 8) mit der Schülerzahl hoch. Ein vierzügiger Jahrgang hat 108 statt 81 Schülerinnen und Schüler, der Faktor ist also 4/3. Der Übergang in die Oberstufe ist für alle Jahrgänge gleich angesetzt.

| Schuljahr | Klassen in den Jahrgängen 7 bis 10 | Sek I | Sek II, hochgerechnet | zusammen | zusammen im Szenario „dreizügig ab 2027/28“ |
| --- | --- | --- | --- | --- | --- |
| 2026/27 | 12 | 24 | 22 | 46 | 46 |
| 2027/28 | 13 | 26 | 22 | 48 | 48 |
| 2028/29 | 14 | 28 | 22 | 50 | 50 |
| 2029/30 | 15 | 30 | 22 | 52 | 50 |
| 2030/31 | 16 | 32 | 22 | 54 | 50 |
| 2031/32 | 16 | 32 | 24 | 56 | 50 |
| 2032/33 | 16 | 32 | 26,7 | 58,7 | 50,7 |
| 2033/34 | 16 | 32 | 29,3 | 61,3 | 51,3 |

Die Spalten zwei bis fünf gelten für das Standardszenario. Bleibt die Schule vierzügig, wächst der Chemiebedarf bis 2033/34 von 46 auf rund 61 Stunden. Das sind 15 Stunden oder knapp 0,6 Stellen mehr als heute und gut 11 Stunden mehr, als die Vorschau auf 2028/29 zeigt. Der erste breite Jahrgang erreicht die Einführungsphase 2031/32. Kehrt die Schule zu drei Eingangsklassen zurück, steigt der Bedarf auf etwa 50 Stunden, bleibt einige Jahre dort und fällt bis 2035/36 auf 46 zurück, wenn die beiden breiten Jahrgänge die Schule verlassen haben. Für die Entscheidung über eine Stelle ist das ein Unterschied: Im ersten Fall bleibt der Mehrbedarf, im zweiten besteht er nur einige Jahre.

Die Werte der Oberstufe in der Tabelle sind proportionale Rechenwerte. Weil es Kurse nur ganz gibt und bestehende Kurse oft nicht voll ausgelastet sind, stellt das Werkzeug neben den Rechenwert einen **Ganzkurs-Korridor** aus den aktuellen Kurs-Schülerzahlen (`lerngruppe.schuelerzahl`) und den Richtgrößen (`kurs_max_gk` = 28, `kurs_max_lk` = 24):

- **Wahlfach Chemie (Beispiel 2026/27: 2 GK EF mit zusammen 40 SuS; Q1 und Q2 je 1 LK à 14 und 1 GK à 18 SuS → mittlere Auslastung 65 %):** Bei +33 % Schülerzahl (2033/34) wachsen die Gruppen rechnerisch auf 53 SuS in der EF sowie je 19 im LK und 24 im GK der Qualifikationsphase. **Untergrenze (Auffüllen bis Richtgröße `kurs_max_gk` = 28, `kurs_max_lk` = 24):** Alle drei Jahrgänge bleiben unter der Richtgröße, es reichen weiterhin **22 Stunden** (2 GK EF, je 1 LK + 1 GK in Q1/Q2 → Sek I +8, Sek II +0 = **54 Stunden**). **Obergrenze (konstante mittlere Kursgröße, Aufrundung auf ganze Kurse):** Bei konstanter GK-Größe ohne LK-Teilung entstehen bis zu 3 zusätzliche Grundkurse (+9 Std. → **63 Stunden**); würden auch Leistungskurse oberhalb ihrer bisherigen Größe geteilt (`19 / 14 = 1,36 → 2 LK` je Q-Jahrgang), ergäben sich bis zu +19 Std. (**73 Stunden**). Der genaue Rundungsalgorithmus (Behandlung von Leistungskursen und Mindestkursgrößen) wird im Umsetzungsplan (Roadmap B5) festgelegt.
- **Gegenprobe Pflichtfach Mathematik (EF: heute 3 GK à 27 SuS = 81 SuS):** Bei 108 SuS sprengen drei Grundkurse die Richtgröße 28 sofort (108 / 28 = 3,86 → zwingend 4 GK). Hier fallen Unter- und Obergrenze zusammen (**+3 Stunden sicher**).
- **Externe Zugänge (`zuzug_extern`):** Nimmt die Schule in der Einführungsphase regelmäßig externe Schülerinnen und Schüler auf (etwa 23 Übergänger aus Realschulen bei einem internen Verbleib von 0,95), rechnet `uebergangsannahme` additiv: `81 × 0,95 + 23 = 100` bei drei Zügen gegenüber `108 × 0,95 + 23 = 126` bei vier Zügen (+26 % statt +33 %), sodass der externe Zugang nicht fälschlich mit der eigenen Zügigkeit mitskaliert.

Das Werkzeug weist diese Zeilen als geschätzt aus und zeigt die Rechnung im Feld `berechnung`. Trägt die Schulleitung eine Kurszahl ein, gilt diese. Dieselbe Rechnung läuft für jedes Fach, sodass eine Übersicht aller Fächer zeigt, wo der Wechsel der Zügigkeit sicher Mehrbedarf auslöst und wo bestehende Kurse einen Teil auffangen.

### Drei Randfälle der Kapazität

Drei weitere Beschäftigte derselben Schule zeigen, wie das Modell mit Kapazität umgeht, die nur teilweise oder nur auf Zeit zur Verfügung steht. In die Chemierechnung gehen sie nicht ein.

| Person | Fall | `umfang_std` | Abzug | verfügbar hier | Was die Sichten daraus machen |
| --- | --- | --- | --- | --- | --- |
| BRA (Brandt), Physik und Sport | Stammschule hier, bis 31.07.2027 mit 10 Stunden an eine andere Schule abgeordnet | 25,5 Unterrichtsstunden | `andere_schule_std` 10 | 15,5 | Das Fachpotenzial Physik zählt 15,5 Stunden. Im Planstand 2027/28-1 sind es wieder 25,5, solange keine Verlängerung eingetragen ist. |
| KRA (Kramer), Biologie und Sport | Vorbereitungsdienst seit 1. Mai 2026, Ende der Ausbildung nach 18 Monaten am 31.10.2027 (feststehend) | 9 Unterrichtsstunden selbstständiger Unterricht in beiden Halbjahren 2026/27, danach 0 | keiner | 9 | Die neun Stunden decken Bedarf in Biologie und Sport. Im Planstand 2027/28-1 ist der Umfang null, die Vorschau schreibt diesen Einsatz also nicht fort, und die Liste befristeter Kapazität zeigt, dass die Stunden zu ersetzen sind. |
| SOM (Sommer), Schulsozialarbeit | beschäftigt bei der Stadt, Vertrag bis 31.12.2027 | 30 Zeitstunden | keiner | 30 Zeitstunden | Sie zählt in keiner Stundenbilanz. Die Aufgabe „Schulsozialarbeit“ erscheint als allein besetzt, und die Fristenliste zeigt das Vertragsende, das mitten im Halbjahr liegt. |

### Die Kompetenzmatrix im Beispiel

Die Schulleitung bereitet ein Gespräch mit Nowak über die Betreuung von „Jugend forscht“ vor. Aus dem Werkzeug kennt sie zwei Tatsachen: den Wunsch, die Aufgabe zu übernehmen, und dass an dieser Schule kein Einsatz in der Aufgabe belegt ist. Eine Einstufung folgt daraus nicht. Ein Wunsch ist noch kein Engagement, und fehlende Einträge können daran liegen, dass die Erfahrung an einer anderen Schule entstanden ist. Die Tatsachen sagen nur, worüber zu sprechen ist.

Auf dem Gesprächsblatt stehen zwei Handlungsfelder der Aufgabe. Zu jedem legt zuerst Nowak die eigene Sicht dar, dann nennt die Schulleitung ihre Beobachtung.

| Handlungsfeld | Selbsteinschätzung | Beobachtung der Schulleitung | Gemeinsames Ergebnis |
| --- | --- | --- | --- |
| Fachliche Begleitung einer Projektgruppe | sicher; hat im Vorbereitungsdienst zwei Projektarbeiten betreut | hat in einer neunten Klasse ein Experimentierprojekt selbstständig geplant und mit hohem Einsatz durchgeführt | hohe Kompetenz, hohes Engagement: kann selbstständig übernehmen |
| Organisation des Wettbewerbs (Anmeldung, Fristen, Sicherheitsprüfung der Versuche) | kennt die Abläufe nicht, möchte sie lernen | hat sich bei Hoffmann nach dem Ablauf der letzten Runde erkundigt | hohes Engagement, Routine im Aufbau: braucht Anleitung und Zeit |

Die Matrix zeigt hier ihren Wert: Dieselbe Person steht in zwei Feldern derselben Aufgabe verschieden, und daraus folgt verschiedenes Führungshandeln. Wo eine Beobachtung fehlt, bleibt das Feld offen und wird nicht geschätzt. Das passende Format ist ein Beratungs- und Entwicklungsgespräch mit Zielvereinbarung. Weil Nowak in der Probezeit ist, muss vorab klar sein, dass es nicht Teil der dienstlichen Beurteilung ist. Das Blatt mit den Einstufungen wird nach dem Gespräch vernichtet. Gespeichert wird diese Zeile in `vereinbarung`:

| Person | Aufgabe | Ziel | Unterstützung | Gespräch am | Termin | Status |
| --- | --- | --- | --- | --- | --- | --- |
| NOW | Betreuung „Jugend forscht“ | Betreuung einer eigenen Projektgruppe im Wettbewerb 2027/28, Organisation gemeinsam mit HOF | Einarbeitung im Tandem mit HOF, Zusage liegt vor | 12.01.2027, von beiden bestätigt | Rückblick im Februar 2028 | offen |

Die Matrix hat die Entscheidung geformt, steht aber nirgends als Etikett an der Person. Beim Rückblick prüfen beide, ob die Unterstützung gewirkt hat. Für den Wunsch von Hoffmann, die Sammlungsleitung abzugeben, gilt dasselbe: Er ist ein Anlass für ein Übergabegespräch. Ob dahinter nachlassende Bereitschaft steht oder schlicht der nahe Ruhestand, klärt das Gespräch und nicht die Tabelle.

## 4. Fragen, die erst das Gesamtwerkzeug beantwortet

| Frage der Schulleitung | Sicht | Verknüpfte Tabellen |
| --- | --- | --- |
| Was ist bis zum nächsten Termin zu entscheiden, und was geschieht, wenn es liegen bleibt? | Offene Punkte: unbesetzte Aufgaben, auslaufende Fristen und Wahlämter, angekündigte Abgänge, fällige Vereinbarungen, jeweils mit Datum | `bedarf`, `einsatz`, `person`, `person_qualifikation`, `vereinbarung` |
| Sind wir in jedem Fach rechnerisch versorgt, und wie viel wird fachfremd erteilt? | Fachbilanz je Planstand | `bedarf`, `einsatz`, `voraussetzung`, `person_qualifikation` |
| Ist eine Lücke mit den Lehrbefähigungen im Haus überhaupt zu schließen? | Fachpotenzial in der Fachbilanz | wie oben, dazu `kapazitaet` |
| Wo reißt in zwei, drei oder fünf Jahren eine Lücke auf? | Vorschau, getrennt nach Sicherheit des Abgangs | wie oben, dazu `person.abgang_voraussichtlich` und `abgang_sicherheit` |
| Wie verändert sich der Bedarf, wenn die heutigen Jahrgänge aufrücken? | Vorschau mit fortgeschriebenem Jahrgangsgerüst | `jahrgangsgeruest`, `stundentafel`, `bedarf` |
| Was bedeutet ein Wechsel der Zügigkeit für jedes Fach, bis der Jahrgang in der Oberstufe ankommt? | Vorschau über mehrere Jahre mit Ganzkurs-Korridor, je Annahme als Prognoseszenario | `prognoseszenario`, `eingangsprognose`, `uebergangsannahme`, `jahrgangsgeruest`, `stundentafel`, `bedarf`, `lerngruppe` |
| Welche Kapazität ist nur auf Zeit da (Vorbereitungsdienst, Abordnung, Befristung)? | Liste befristeter Kapazität | `person.status`, `person.befristet_bis`, `kapazitaet.einsatzstatus`, `kapazitaet.gilt_bis` |
| Wer kommt oder geht mitten im Halbjahr? | Wechsel im Halbjahr | `kapazitaet.gilt_ab` und `gilt_bis`, `einsatz.beginnt_am` und `endet_am` |
| Welche Lücke schließt eine Umbesetzung, und welche reißt sie anderswo auf? | Variantenvergleich | zwei Planstände mit `einsatz`, `bedarf`, `kapazitaet` |
| Wie viele Stunden wollen und sollen die Lehrkräfte in jedes ihrer Fächer einbringen, und reicht das je Fach? | Fachangebot: Bedarf, Potenzial, Wunschspanne und Rahmen nebeneinander | `lerngruppe`, `wunsch`, `fachrahmen`, `kapazitaet` |
| Wo gehen die Vorschläge der Fachschaften nicht auf? | Abgleich: offene Lerngruppen, überschrittene Rahmen, Personen über oder unter ihrem Unterrichtssoll, Zuteilung ohne Lehrbefähigung | `zuteilung`, `lerngruppe`, `fachrahmen`, `kapazitaet`, `person_qualifikation` |
| Welche Einsatzwünsche sind erfüllt, und wo weicht die Entscheidung vom Vorschlag der Fachschaft ab? | Wunschbilanz und Vergleich der beiden Ebenen | `wunsch`, `zuteilung` |
| Was verlieren wir, wenn eine bestimmte Person geht, und wer kann oder will übernehmen? | Abgangsvorschau | `einsatz`, `bedarf`, `voraussetzung`, `person`, `person_qualifikation`, `wunsch` |
| Welche Aufgaben sind unbesetzt, allein besetzt, ohne Vertretung oder ohne zweite qualifizierte Person? | Liste der Ein-Personen-Aufgaben, ausgehend vom Bedarf | `bedarf`, `einsatz`, `voraussetzung`, `person_qualifikation` |
| Wer trägt welche Aufgaben außerhalb des Unterrichts, in welcher Rolle und mit welcher Entlastung? | Belastungsbilanz und erzeugter Geschäftsverteilungsplan in drei synchronen Ausgaben (funktionsbezogen ohne Namen; Zuständigkeiten für das Kollegium mit wählbarer Anzeige der Anrechnungsstunden; vollständige Fassung für Schulleitung und Schulaufsicht) | `aufgabe`, `einsatz`, `kapazitaet` |
| Reichen unsere Anrechnungsstunden für das, was wir vorgesehen und vergeben haben? | Anrechnungsbilanz je Topf | `planstand.anrechnungskontingent_std` und `leitungszeit_std`, `bedarf.anrechnung_vorgesehen`, `einsatz.anrechnungsstunden`, jeweils mit `anrechnung_aus` |
| Planen wir jemanden für eine Zusatzaufgabe ein, obwohl Rücksprache vereinbart ist? | Planungshinweis | `vereinbarung.ruecksprache_bis`, `person.status` |
| Welche Qualifikationen im Haus nutzen wir nicht? | Liste ungenutzter Qualifikationen | `person_qualifikation` ohne passende Zeile in `einsatz` |
| Welcher Wunsch trifft auf welchen offenen oder bald offenen Bedarf? | Wunsch-Bedarf-Abgleich | `wunsch`, `bedarf`, `einsatz`, Abgangsdaten |
| Ist jedes Ziel des Schulprogramms mit Personen und Stunden hinterlegt? | Schulprogramm-Deckung | `schulprogrammziel`, `aufgabe`, `bedarf`, `einsatz` |
| Was muss eine Ausschreibung abdecken, und was lässt sich intern lösen? | Grundlagen der Ausschreibung | Vorschau und Abgangsvorschau zusammen |
| Welche Pflichtnachweise laufen ab (Rettungsfähigkeit, Ersthelfer, Strahlenschutz)? | Fristenliste | `person_qualifikation.gueltig_bis`, `voraussetzung` |
| Welche Wahlämter, befristeten Aufgaben und Verträge laufen aus? | Fristenliste | `einsatz.endet_am`, `aufgabe.besetzung_durch`, `person.befristet_bis` |
| Ist jede rechtlich vorgesehene Funktion besetzt? | Durchsicht gegen die rechtliche Checkliste aus Abschnitt 7.7 (Liste ohne eigene Datenbanktabelle) | `aufgabe.fundstelle`, `bedarf`, `einsatz` |
| Welche Fortbildung brauchen wir, damit eine Nachfolge möglich wird? | Fortbildungsbedarf | `voraussetzung` gegen `person_qualifikation`; mit Selbstauskunft eingegrenzt auf die Interessierten |
| Was liegt für das Gespräch mit einer Lehrkraft vor? | Personenblatt | alle Zeilen einer Person einschließlich offener Vereinbarungen |

Die Einzelwerkzeuge beantworten diese Fragen nicht oder nur für die einzelne Person, weil fast jede mindestens zwei Arten von Aussagen verbindet oder das Soll braucht. Die Belastungsbilanz zeigt im Beispiel, dass vier Aufgaben außerhalb des Unterrichts bei Hoffmann liegen und nur eine davon angerechnet wird. Das Portfolio zeigt das für Hoffmann auch, aber erst das Gesamtwerkzeug stellt es neben die Aufgaben aller anderen. Die Belastungsbilanz zählt dabei Aufgaben und keine Arbeit: Eine Klassenleitung und eine kleine Arbeitsgemeinschaft sind je ein Eintrag. Sie gibt Anlass zur Nachfrage und ist kein Nachweis einer gerechten Verteilung.

Wünsche und selbst gemeldete Kenntnisse stehen erst zur Verfügung, wenn die Selbstauskunft eingeführt ist (Abschnitt 7.8). Solange dieser Baustein in den Schuleinstellungen ausgeschaltet ist, bleiben die betroffenen Spalten und Bereiche vollständig ausgeblendet, statt dauerhaft „keine Angabe“ zu zeigen.

## 5. Die Soll-Seite

Das Soll hängt an der Aufgabe und nicht an der Person. Jede Aufgabe kann in jedem Planstand eine Zeile in `bedarf` haben, und das Feld `herkunft` hält fest, woher die Forderung stammt. Damit liegen die beiden Summanden der Personalbedarfsplanung in derselben Tabelle:

- **Pflichtunterricht.** Für Unterricht im Klassenverband errechnet sich `soll_stunden` aus den Wochenstunden der Stundentafel mal der Zahl der Züge. Für Unterricht in Kursen trägt die Schulleitung die Zahl der Kurse ein. Das gilt auch für die Fachleistungsdifferenzierung an Gesamtschulen, bei der Kurse auf zwei Niveaus an die Stelle des Klassenverbands treten. Die Rechnung wird im Feld `berechnung` mitgeführt, damit sie nachprüfbar bleibt. Künftige Halbjahre stehen in einem Planstand der Art „Planung“. Der SVWS-Server erhält ein eigenes Modul für die Unterrichtsverteilung mit Stundentafeln je Jahrgang und Lerngruppen. Sobald es nutzbar ist, kommen Stundentafel und Soll von dort (Abschnitt 7.2).
- **Schulprogramm.** Jedes Ziel des Schulprogramms wird in eine oder mehrere Aufgaben übersetzt, die über `ziel_id` auf das Ziel verweisen. Der Bedarf dieser Aufgaben wird in Personen und vorgesehenen Anrechnungsstunden angegeben. Diese Übersetzung ist die eigentliche Arbeit. Ein Ziel, zu dem sich keine Aufgabe formulieren lässt, ist bis dahin eine Absichtserklärung, und die Sicht „Schulprogramm-Deckung“ zeigt das an.

**Woher das künftige Soll kommt.** Je weiter ein Halbjahr entfernt ist, desto mehr beruht sein Soll auf Annahmen. Das Feld `sicherheit` macht das sichtbar, und die Vorschau weist geschätzte Teile getrennt aus.

| Zeitraum | Was bekannt ist | Quelle | Sicherheit |
| --- | --- | --- | --- |
| laufendes Halbjahr | Klassen und Kurse sind gebildet. | SVWS | feststehend |
| nächstes Schuljahr, Unterricht im Klassenverband | Die Züge der aufrückenden Jahrgänge stehen fest. Der Eingangsjahrgang ist bis zum Anmeldeverfahren eine Prognose, danach eine Zahl. | Jahrgangsgerüst, Anmeldezahlen | berechnet |
| nächstes Schuljahr, Oberstufe und Kurse der Sekundarstufe I | Vor den Wahlen schätzt die Schule die Zahl der Kurse aus der Jahrgangsstärke und dem bisherigen Wahlverhalten. Nach den Wahlen steht sie weitgehend fest. Einen landesweiten Termin für die Wahlen gibt es nach dem Stand der Recherche nicht, die Schule legt ihn fest. | Fachwahlen und Kursplanung der Oberstufe, die der SVWS führt | erst geschätzt, dann berechnet |
| zwei bis fünf Jahre | Die Jahrgänge, die schon im Haus sind, rücken auf. Neue Eingangsjahrgänge kommen aus `eingangsprognose`, gestützt auf die Schulentwicklungsplanung des Schulträgers. | Jahrgangsgerüst, Eingangsprognose, Schulträger | berechnet für vorhandene Jahrgänge, geschätzt für neue und für die Oberstufe |
| über fünf Jahre hinaus | Nur die Wirkung der Zügigkeit: Die Eingangsjahrgänge rücken auf, bis sie die Oberstufe erreichen. Abgänge von Lehrkräften sind in dieser Entfernung meist nur rechnerisch bekannt. | Eingangsprognose, hochgerechnete Kurse | geschätzt |
| Aufgaben aus dem Schulprogramm | Beschlossene Vorhaben haben eine Laufzeit. | Beschlüsse der Schulkonferenz | feststehend nach dem Beschluss, davor geschätzt |

Die Fortschreibung des Jahrgangsgerüsts ist eine einfache Rechnung. Sie kennt keine Wiederholungen, keine Schulformwechsel und keine Zuzüge, und sie teilt oder vereinigt keine Klassen, wenn eine Jahrgangsstärke die Grenzen der Klassenbildung überschreitet. An Realschule, Gymnasium und Gesamtschule liegt der Richtwert in der Sekundarstufe I bei 27 und die Bandbreite bei 25 bis 29 (§ 6 Abs. 5 der VO zu § 93 Abs. 2 SchulG, Fassung für 2026/27). Das Feld `schuelerzahl` dient genau dieser Kontrolle: Liegt die Schülerzahl je Zug außerhalb der Bandbreite, weist das Werkzeug darauf hin. Die Schulleitung korrigiert das Gerüst von Hand, wo sie es besser weiß, und die Zeile trägt dann die Grundlage „Prognose“. Ändert sich die Stundentafel, wird sie mit einem neuen `gueltig_ab` eingetragen, und die Vorschau rechnet ab diesem Halbjahr mit den neuen Werten.

**Zügigkeit und Oberstufe.** Ändert eine Schule die Zahl ihrer Eingangsklassen, wirkt das über viele Jahre und in jedem Fach zu einem anderen Zeitpunkt. Das Werkzeug rechnet diese Wirkung mit, ohne dass jemand sie Jahr für Jahr einträgt. Dafür gelten vier Regeln.

1. **Eingangsjahrgang.** Für jedes künftige Schuljahr kann ein `prognoseszenario` in `eingangsprognose` festhalten, mit wie vielen Klassen und wie vielen Schülerinnen und Schülern der neue Jahrgang beginnt. Fehlt die Zeile, nimmt die Vorschau den letzten bekannten Eingangsjahrgang an und weist das als Annahme aus.
2. **Aufrücken und externe Zugänge.** Ein Jahrgang nimmt seine Züge mit. Die künftige Schülerzahl des Zieljahrgangs errechnet sich über `uebergangsannahme` des gewählten Szenarios: `Schülerzahl(Ziel) = Schülerzahl(Vorjahrgang) × verbleib_faktor + zuzug_extern`. In der Sekundarstufe I ist `verbleib_faktor` mit 1,0 und `zuzug_extern` mit 0 vorbelegt. Für die Einführungsphase trennt die Formel den Verbleib eigener Schülerinnen und Schüler vom festen externen Zugang (etwa Realschul-Übergänger), damit dieser bei wachsender Zügigkeit nicht fälschlich mitskaliert.
3. **Sekundarstufe I: Klassenverband und Kurse getrennt.** Unterricht im Klassenverband wird exakt aus Zügen und Stundentafel gerechnet. Wahlpflicht- und Differenzierungskurse in der Sekundarstufe I werden über ihre `kursart` vom Klassenverband getrennt und nach Regel 4 wie Kurse fortgeschrieben.
4. **Kurse und Ganzkurs-Korridor.** Für Unterricht in Kursen rechnet das Werkzeug je Jahrgangsstufe zunächst den proportionalen Trend (`heutiges Soll × künftige Schülerzahl / heutige Schülerzahl`). Liegen aktuelle Kurs-Schülerzahlen (`lerngruppe.schuelerzahl`) vor, stellt es daneben einen **Ganzkurs-Korridor** anhand der Richtgrößen `kurs_max_gk` und `kurs_max_lk`: Die Untergrenze zeigt, wie viele ganze Kurse reichen, wenn bestehende Kurse bis zur Richtgröße ausgelastet werden; die Obergrenze zeigt die Kurszahl bei unveränderter mittlerer Kursgröße. Fehlen Kurs-Schülerzahlen, erscheint nur der gerundete proportionale Wert. Jedes Ergebnis trägt die Sicherheit „geschätzt“ und gilt nur, bis die Schulleitung eine Kurszahl einträgt.

Zwei Annahmen über die Zügigkeit lassen sich als Prognoseszenarien gegeneinander stellen, Abfrage 6 zeigt das am Beispiel. Die Hochrechnung setzt voraus, dass die Schülerinnen und Schüler ähnlich wählen wie bisher, und sie bildet in der Sekundarstufe I keine Klassen neu. Sie macht sichtbar, in welchen Fächern sicher Mehrbedarf entsteht und wo bestehende Kurse einen Teil auffangen; eine Kursplanung ersetzt sie nicht.

Der Soll-Ist-Abgleich läuft dann auf drei Ebenen. Erstens Stunden je Aufgabe: `bedarf.soll_stunden` gegen die Summe aus `einsatz.unterrichtsstunden`, getrennt nach Einsatz mit und ohne Pflichtvoraussetzung. Zweitens Personen je Aufgabe: `soll_personen` gegen die Zahl der Träger, wichtig für Aufgaben mit Rechtspflicht und für Vertretungen. Drittens die Vorschau, die beides für künftige Halbjahre mit den bekannten Abgängen und Rückkehrern rechnet. Dazu kommt die Anrechnungsbilanz: Das Anrechnungskontingent der Schule aus `planstand` steht den vorgesehenen Anrechnungsstunden aus `bedarf` und den vergebenen aus `einsatz` gegenüber. Sie zeigt, ob die Schule mehr Entlastung vorgesehen hat, als sie vergeben kann. Das Kontingent ergibt sich aus § 2 Abs. 5 der VO zu § 93 Abs. 2 SchulG als Anrechnungsstunden je Stelle, in der Fassung für 2026/27 an Gymnasium und Gesamtschule 0,5 in der Sekundarstufe I und 1,2 in der Sekundarstufe II. Über die Grundsätze der Verteilung beschließt die Lehrerkonferenz auf Vorschlag der Schulleitung. Die Leitungszeit ist ein eigener Topf (§ 5 derselben Verordnung), aus dem zum Beispiel die Entlastung für die Gefahrstoffbeauftragung kommt. Zweckgebundene Zuweisungen wie die Stunden für die Ausbildung im Vorbereitungsdienst stehen daneben. Die Bilanz rechnet deshalb getrennt für die Anrechnungsstunden der Schule und für die Leitungszeit, und das Feld `anrechnung_aus` sagt, aus welchem Topf eine Stunde stammt. Zweckgebundene Zuweisungen listet sie nur auf, weil das Werkzeug dafür kein Budget führt. Der amtliche Anrechnungsgrund für nicht verplante Wochenstunden bekommt keine Aufgabe. Er zeigt freie Zeit an.

Eine dritte Soll-Größe bleibt außerhalb: der Stellenbedarf der Schule, den die Schulaufsicht aus Schülerzahlen und Relationen berechnet. Sein Kern ist die Schülerzahl geteilt durch die Relation „Schüler je Stelle“ der Schulform (§ 7 der VO zu § 93 Abs. 2 SchulG), hinzu kommen Zuschläge. Die Verordnung nennt das Ergebnis selbst einen „reinen Berechnungswert“. Zugewiesene und besetzte Stellen können davon abweichen, und über einzelne Fächer sagt er nichts. Im Werkzeug steht er nur als eine Zahl je Planstand (`stellen_soll_std`) zum Vergleich mit der Summe aus `kapazitaet`, gerechnet nur über Lehrkräfte und nur mit dem an dieser Schule verfügbaren Umfang.

## 6. Grenzen: Einschätzungen, Zugriff, Beteiligung, Datenschutz

### 6.1 Die Kompetenzmatrix gehört nicht als Datenbestand in das Werkzeug

An dieser Stelle wäre die Zusammenführung falsch, und zwar aus vier Gründen.

1. **Die Einschätzung altert anders als eine Tatsache.** Eine Lehrbefähigung gilt, bis sie widerlegt ist. Eine Einschätzung des Engagements gilt für den Moment, in dem sie entstand. In einer Datenbank sieht beides gleich verbindlich aus, und eine zwei Jahre alte Einstufung wirkt weiter, obwohl niemand mehr hinter ihr steht.
2. **Gespeicherte Einstufungen werden addiert.** Sobald Einstufungen in einer Tabelle stehen, entsteht die Sicht „alle Lehrkräfte nach Einstufung“. Damit ist aus der aufgabenbezogenen Einschätzung das Pauschalurteil über Personen geworden, das der Aufgabenbezug der Matrix gerade verhindern soll.
3. **Die Einheiten passen nicht immer.** In einem Gespräch während der Probezeit werden etwa Unterrichtsplanung, Klassenführung und Konferenzmitwirkung eingeschätzt. Das sind überwiegend Handlungsfelder innerhalb einer Aufgabe und keine Aufgaben im Sinne des Katalogs. Für Probezeit und dienstliche Beurteilung gibt es ein eigenes Verfahren mit eigenen Regeln, und ein Planungswerkzeug sollte nicht daneben eine zweite Dokumentation aufbauen.
4. **Der Planungsnutzen entsteht auch ohne sie.** Was die Schulleitung für die Planung aus der Matrix braucht, lässt sich weitgehend aus Tatsachen und Selbstauskunft lesen: Erfahrung aus der Einsatzgeschichte, Bereitschaft aus dem Wunsch. Das ersetzt die Matrix nicht, denn ein geäußerter Wunsch ist nicht dasselbe wie Engagement. Es reicht aber, um Gesprächsanlässe zu finden.

Der Verzicht hat einen Preis. Bei einem Wechsel in der Schulleitung und bei einem Folgegespräch fehlt die frühere Einschätzung, und eine Vereinbarung zeigt nicht, worin die Beteiligten zunächst uneins waren. Der Entwurf nimmt das in Kauf.

Die Matrix behält ihren Platz dort, wo sie ihre Stärke hat: als Raster für die Vorbereitung eines Gesprächs, das mit der Selbsteinschätzung der Lehrkraft beginnt. Das Gesprächsblatt folgt drei Regeln. Es entsteht nur aus einem Anlass (Gespräch, Delegation, Probezeit). Die Lehrkraft sieht es. Es wird nach dem Gespräch nicht in der Datenbank abgelegt, und was bleiben soll, wird als Vereinbarung formuliert und von beiden bestätigt.

### 6.2 Vier Schutzklassen

| Klasse | Inhalt | Wer schreibt | Wer liest | Aufbewahrung (Vorschlag, keine Rechtsauskunft) |
| --- | --- | --- | --- | --- |
| 1 Verwaltungsdaten | `person`, `kapazitaet`, formale Qualifikationen, `einsatz`, `lerngruppe`, `fachrahmen`, `fachschaftsstatus`, `zuteilung` | Import, Schulleitung; das Sekretariat für vorgelegte Nachweise (Fachschaftsvorschläge kommen über strukturierte Formulare und werden von der Schulleitung eingelesen) | Schulleitung; die Lehrkraft ihre eigenen Daten; die Fachschaft Lerngruppen, Rahmen und Vorschlag des eigenen Fachs (über das bereitgestellte Formular bzw. lesend); die Zuordnung von Personen zu Aufgaben auch das Kollegium, soweit das zulässig ist (Abschnitt 6.4) | Stammdaten bis zum Ausscheiden, Einsatzgeschichte etwa fünf Schuljahre; die Fristen der Verordnung sind je Bestand zu klären (Abschnitt 6.4) |
| 2 Selbstauskunft | `wunsch`, selbst gemeldete Qualifikationen | nur die Lehrkraft | Schulleitung; weitere Planende nur nach Freigabe durch die Lehrkraft, für Wünsche wie für Kenntnisse | bis zum Widerruf; Wünsche verfallen nach zwei Jahren, wenn sie nicht bestätigt werden |
| 3 Vereinbarung | `vereinbarung` | Schulleitung und Lehrkraft gemeinsam | Schulleitung und die betroffene Lehrkraft; die Aufgabenplanung sieht nur den Hinweis aus `ruecksprache_bis` | bis zur Erledigung und ein weiteres Schuljahr |
| 4 Einschätzung | Gesprächsblatt | Schulleitung, Lehrkraft für die Selbsteinschätzung | Schulleitung und die betroffene Lehrkraft | nur bis zum Gespräch, außerhalb der Datenbank |

Varianten sind Arbeitsstände der Schulleitung. Sie enthalten nur Daten der Klasse 1 und werden nach der Entscheidung gelöscht.

Drei Grundsätze gelten über alle Klassen hinweg:

- **Keine verdeckten Daten.** Jede Lehrkraft kann ihr vollständiges Personenblatt jederzeit sehen. Es gibt kein Feld, das die betroffene Person nicht lesen darf. Das diszipliniert auch die Formulierungen.
- **Jede Zeile trägt Quelle und Stand.** Die Sichten zeigen das Alter der Daten an, damit niemand veraltete Angaben für aktuell hält.
- **Keine Rangfolgen.** Das Werkzeug listet zu einer Aufgabe qualifizierte und interessierte Personen auf. Es bewertet und sortiert sie nicht nach Eignung.

Die Sorge, das Werkzeug durchleuchte die Lehrkräfte, lässt sich teilweise umkehren. Der Aufgabenkatalog mit Trägern und Anrechnungsstunden ist im Kern ein Geschäftsverteilungsplan und könnte dem Kollegium offenstehen. Ob das über den ohnehin bekannten Geschäftsverteilungsplan hinaus zulässig ist, ist nach Abschnitt 6.4 offen. Wer sieht, wie die Aufgaben der Schule verteilt sind, erlebt das Werkzeug eher als Offenlegung der Organisation. Über die Sichtbarkeit der Anrechnungsstunden sollte die Schulleitung allerdings zuerst mit dem Lehrerrat sprechen, denn offen ausgewiesene Entlastung kann Neid wecken.

### 6.3 Beteiligung

Die Selbstauskunft ist nur dann etwas wert, wenn sie freiwillig ist. In einem Dienstverhältnis ist Freiwilligkeit immer zweifelhaft, weil die fragende Person die Vorgesetzte ist. Deshalb muss das Werkzeug ohne die Klasse 2 vollständig funktionieren, und ein leeres Wunschfeld darf keine Folgen haben. Wünsche trägt nur die Lehrkraft ein. Die Schulleitung schreibt nichts in ihrem Namen.

Der Lehrerrat sollte vor dem ersten Schritt beteiligt werden, also auch vor einem Probelauf mit echten Daten, und zwar an der Struktur: welche Felder, welche Sichten, wer liest, wann gelöscht wird. Das Ergebnis gehört schriftlich festgehalten und der Lehrerkonferenz vorgestellt. Einzubeziehen sind außerdem die behördliche Datenschutzbeauftragte und die Ansprechpartnerin für Gleichstellungsfragen. Letztere, weil die Belastungsbilanz einen ersten Hinweis gibt, ob Teilzeitkräfte anteilig oder überproportional zu Aufgaben außerhalb des Unterrichts herangezogen werden. Mehr als ein Hinweis ist es nicht, weil die Bilanz Aufgaben zählt und nicht ihren Umfang.

### 6.4 Rechtliche Einordnung für NRW

Dieser Abschnitt ist keine Rechtsauskunft. Die Klärung der offenen Fragen ist für die Konzeptphase zurückgestellt. Der Abschnitt bleibt als Fragenliste stehen und ist vor dem ersten Einsatz mit echten Daten wieder aufzunehmen. Die Fundstellen der ersten Tabelle wurden am 16. Dezember 2026 am Wortlaut der amtlichen Seiten nachgelesen ([Schulgesetz](https://bass.schule.nrw/6043.htm), [VO-DV II](https://bass.schule.nrw/1393.htm), [BASS 10-41 Nr. 6](https://bass.schule.nrw/100.htm), [LPVG in der Fassung vom 4. August 2026](https://recht.nrw.de/lrgv/gesetz/04082026-personalvertretungsgesetz-fuer-das-land-nordrhein-westfalen)). Die beiden Zeilen zum nichtlehrenden Personal stammen aus `recherche/randfaelle-kapazitaet-und-soll.md`. Die Zweckspalten der Anlage 1 und die Zeile zur Anlage 3 wurden nach einem Hinweis aus der Kritik aus der Tabelle der amtlichen Seite ausgelesen. Was daraus für das Werkzeug folgt, ist eine Deutung und steht getrennt in der zweiten Tabelle.

**Am Wortlaut nachgelesen**

| Fundstelle | Was dort steht |
| --- | --- |
| § 121 Abs. 1 SchulG | Daten der Lehrkräfte dürfen verarbeitet werden, soweit es unter anderem für die „Planung und Ermittlung des Unterrichtsbedarfs“, die Durchführung des Unterrichts, die Schulmitwirkung und dienstrechtliche Angelegenheiten erforderlich ist. Die Wörter „Personalplanung“ und „Personalentwicklung“ kommen in dem Absatz nicht vor. |
| § 121 Abs. 1 Satz 7 bis 9 SchulG | Die Daten dürfen nur Personen zugänglich gemacht werden, die sie für ihre Aufgaben benötigen. Einwilligungen müssen freiwillig sein, und wer sie nicht erteilt, darf keine Nachteile haben. |
| § 59 Abs. 3 SchulG | Personalführung und Personalentwicklung gehören zu den Leitungsaufgaben der Schulleitung. |
| § 68 Abs. 3 Nr. 1 und 2 SchulG | Die Lehrerkonferenz entscheidet über Grundsätze der Unterrichtsverteilung und über Grundsätze für die Verteilung der Sonderaufgaben, Letzteres auf Vorschlag der Schulleitung. Anrechnungsstunden nennt § 68 nicht. |
| § 69 Abs. 2 bis 4 SchulG | Die Schulleitung muss den Lehrerrat „zeitnah und umfassend“ unterrichten und anhören. Soweit ihr Aufgaben des Dienstvorgesetzten übertragen sind, tritt der Lehrerrat an die Stelle des Personalrats, und die §§ 62 bis 77 LPVG gelten entsprechend. |
| § 5 VO-DV II | Die Verordnung trennt den Datenbestand der Schule (Anlage 1) von der Akte der Schulleitung (Anlage 2). In die Akte dürfen nur die Daten nach Anlage 2 aufgenommen werden. |
| Anlage 1 VO-DV II | Genannt sind unter anderem Lehramt und Lehrbefähigung (Nr. 4.1), besondere Erfahrung, Fähigkeit, Kenntnis (Nr. 4.4), „Funktion, Tätigkeit“ (Nr. 5.5), Beschäftigungsumfang (Nr. 6.2), Anrechnungs- und Ermäßigungsstunden (Nr. 6.3), Unterrichtseinsatz (Nr. 7.6), der freiwillige Wunsch zum Unterrichtseinsatz (Nr. 7.8) sowie Fort- und Weiterbildung mit „Bedarf, Wunsch“ (Nr. 2.1). Unter Nr. 7.8 stehen Wünsche zur Gestaltung des Stundenplans, zum Beispiel zu Springstunden, dazu „Fachfolgewunsch, Raumwunsch“. |
| Anlage 1 VO-DV II, Zweckspalten | Die Anlage ordnet jedes Datum einzelnen Zwecken zu. Zweck 1a umfasst unter anderem „Unterrichtsorganisation; Unterrichtsverteilung“, Zweck 1b Stunden- und Vertretungspläne und Übersichten der Beschäftigten. Für beide markiert sind die Nummern 4.1, 4.4, 6.2, 6.3, 7.6 und 7.8. Nicht für 1a und 1b markiert sind Geburtsdatum (Nr. 1.5), Rechtsverhältnis (Nr. 5.2), Beschäftigungsart und -status (Nr. 5.3), „Funktion, Tätigkeit“ (Nr. 5.5) und Fort- und Weiterbildung (Nr. 2.1). Sie stehen bei den laufenden schulischen Angelegenheiten (Zwecke 2a bis 2d), der Statistik oder der Lehrerfortbildung. |
| Anlage 3 VO-DV II | Der Zweck „Personaleinsatz; Personalbedarfsermittlung; Personalbedarfs-, Personalentwicklungs- und Personalgewinnungsplanung“ steht beim Datenbestand der Schulaufsichtsbehörden. In der Anlage 1 für die Schule gibt es keinen so benannten Zweck. |
| Anlage 2 VO-DV II | Genannt sind unter anderem Pflichtstundensoll (Nr. III.4), besondere Funktionen und Sonderaufgaben (Nr. III.8), dienstliche Beurteilungen (Nr. IV.4) sowie besondere Kenntnisse und Erfahrungen (Nr. II.4) mit dem Vermerk „Angabe ist freiwillig und kann widerrufen werden“. |
| Anlagen 1 bis 8 VO-DV II | Entwicklungswünsche, Zielvereinbarungen aus Mitarbeitergesprächen und Einschätzungen von Kompetenz oder Engagement sind nirgends genannt. |
| § 1 Abs. 1 Nr. 3 VO-DV II | Die Verordnung erfasst auch die „sonstigen an Schulen … tätigen Personen“, aber nur mit den Daten und Zwecken der Anlagen. |
| § 59 Abs. 2 SchulG, § 21 Abs. 6 ADO | Die Schulleitung kann allen an der Schule tätigen Personen Weisungen erteilen. Gegenüber Personal des Schulträgers gilt das nur im Rahmen von dessen allgemeinen Anordnungen. |
| § 2 Abs. 2 VO-DV II | Über die automatisierte Verarbeitung personenbezogener Daten in der Schule entscheidet die Schulleiterin oder der Schulleiter „im Rahmen der geltenden Vorschriften“ und erstellt auch das Verzeichnis der Verarbeitungstätigkeiten nach Art. 30 der Datenschutz-Grundverordnung. |
| § 4 Abs. 2 VO-DV II | Die Lehrkraft hat ein Recht auf Auskunft und Berichtigung. |
| § 9 Abs. 1, 3 und 4 VO-DV II | Daten nach § 5 sind fünf Jahre aufzubewahren. Die Frist beginnt mit Ablauf des Kalenderjahres. Danach sind sie dem Archiv anzubieten und sonst zu vernichten oder zu löschen. |
| BASS 10-41 Nr. 6, Ziffer 6 | Notizen, die nicht Bestandteil eines Vorgangs werden sollen, sind nicht in die Akte aufzunehmen, sondern unverzüglich zu vernichten. Die Akte der Schulleitung ist fünf Jahre nach dem Ausscheiden der Lehrkraft aus der Schule zu vernichten. |
| § 72 Abs. 3 Nr. 1 LPVG | Mitbestimmung bei Einführung, Anwendung, wesentlicher Änderung oder Erweiterung automatisierter Verarbeitung personenbezogener Daten der Beschäftigten, soweit keine gesetzliche oder tarifliche Regelung besteht. |
| § 72 Abs. 3 Nr. 2 LPVG | Mitbestimmung bei Einführung, Anwendung und Erweiterung technischer Einrichtungen, es sei denn, ihre Eignung zur Überwachung von Verhalten oder Leistung ist ausgeschlossen. |
| § 72 Abs. 4 Nr. 17 LPVG | Der Inhalt von Personalfragebogen ist mitbestimmungspflichtig. |
| § 88 Abs. 1 LPVG | Für die im Landesdienst beschäftigten Lehrkräfte sind die Schulen „nicht Dienststellen im Sinne dieses Gesetzes“. |

Nicht nachgelesen wurden die Datenschutz-Grundverordnung (Zweckbindung, Datenminimierung und Speicherbegrenzung in Art. 5, Auskunft in Art. 15, Verzeichnis der Verarbeitungstätigkeiten in Art. 30) und das Personalaktenrecht der Beamtinnen und Beamten (§ 50 BeamtStG, ergänzt durch das Landesbeamtengesetz). Beides ist hier aus dem Gedächtnis genannt.

**Was daraus für das Werkzeug folgt (Deutung, zu prüfen)**

| Teil des Werkzeugs | Einschätzung |
| --- | --- |
| Der Zweck des Werkzeugs | Die Verordnung nennt die Personalbedarfs- und Personalentwicklungsplanung als Zweck der Schulaufsicht. Die Schulleitung hat nach § 59 Abs. 3 SchulG die Aufgabe der Personalentwicklung, in Anlage 1 aber keinen so benannten Zweck. Das ist die Grundfrage hinter den Einzelfragen: Auf welchen Zweck stützt eine Schule eine mehrjährige Personalvorschau? |
| Klasse 1: Lehrbefähigungen, Stundenumfang, Anrechnung, Ermäßigung, Unterrichtseinsatz | Diese Daten sind für den Zweck der Unterrichtsverteilung markiert. Fachbilanz, Variantenvergleich und die Vorschau des Bedarfs stehen damit auf dem festesten Boden. |
| Klasse 1: Geburtsdatum, Rechtsverhältnis, Status | Sie sind dem Zweck der Unterrichtsverteilung nicht zugeordnet. Der aus dem Geburtsdatum errechnete Abgang und der Planungshinweis aus der Probezeit brauchen deshalb eine andere Grundlage oder entfallen. Aus einem fehlenden Kreuz folgt umgekehrt kein Verbot, weil andere Rechtsgrundlagen in Betracht kommen. Bis zur Klärung trägt die Schulleitung nur Abgänge ein, die ihr dienstlich bekannt sind, und die Vorbelegung aus dem Geburtsdatum bleibt ausgeschaltet. |
| Zuordnung von Sonderaufgaben und Funktionen zu Personen | „Funktion, Tätigkeit“ steht in Anlage 1, ist dort aber nicht für die Unterrichtsverteilung und nicht für Übersichten markiert. „Besondere Funktionen und Sonderaufgaben“ stehen in Anlage 2, also bei der Akte der Schulleitung. Beides spricht gegen die Idee aus Abschnitt 6.2, den Aufgabenkatalog mit Trägern dem Kollegium offenzulegen, soweit er über den ohnehin bekannten Geschäftsverteilungsplan hinausgeht. Offene Frage an die Datenschutzbeauftragte. |
| Nichtlehrendes Personal | Die Verordnung erfasst es dem Grundsatz nach. Ob die Anlagen für Beschäftigte des Schulträgers oder eines freien Trägers passen, ist nicht belegt. Der Entwurf führt für sie deshalb nur Name, Aufgabe, Umfang und Vertragsende. Offene Frage an die Datenschutzbeauftragte und an den Schulträger. |
| Selbst gemeldete Kenntnisse | Sie sind in Anlage 2 als freiwillige, widerrufbare Angabe vorgesehen und in Anlage 1 (Nr. 4.4) für alle Zwecke markiert. Das passt zur Klasse 2. |
| Wünsche | Nr. 7.8 meint Wünsche zur Gestaltung des Stundenplans. Der Wunsch, ein Fach, eine Stufe oder eine Sonderaufgabe zu übernehmen oder abzugeben, ist davon nicht erkennbar erfasst. Der Fortbildungswunsch ist nur für die Lehrerfortbildung markiert. Für alles Übrige bleibt die Einwilligung, deren Freiwilligkeit im Dienstverhältnis zweifelhaft ist (Abschnitt 6.3). Offen. |
| Vereinbarungen | Sie sind in keiner Anlage genannt. Das ist die rechtlich schwächste Stelle des Entwurfs und die erste Frage an die Datenschutzbeauftragte. Denkbar ist, dass sie nur als Vorgang in der Akte der Schulleitung geführt werden dürfen und nicht in einer Planungsdatenbank. |
| Gesprächsblatt zur Kompetenzmatrix | Einschätzungen sind nirgends als zulässiges Datum genannt, und Notizen außerhalb eines Vorgangs sind unverzüglich zu vernichten. Beides stützt die Entscheidung aus Abschnitt 6.1, die Einstufungen nicht zu speichern. |
| Jährliche Selbstauskunft | Sie könnte als Personalfragebogen gelten und wäre dann schon ihrem Inhalt nach mitbestimmungspflichtig. |
| Das Werkzeug insgesamt | Es verarbeitet Beschäftigtendaten automatisiert. Über die Einführung entscheidet die Schulleitung, und das Werkzeug gehört dann in das Verzeichnis der Verarbeitungstätigkeiten der Schule. Die Einführung dürfte mitbestimmungspflichtig sein. Die Belastungsbilanz wertet Aufgaben je Person aus, eine Eignung zur Überwachung lässt sich also kaum ausschließen. |
| Zuständige Vertretung | Nach § 69 SchulG liegt der Lehrerrat nahe. Er tritt aber nur an die Stelle des Personalrats, soweit der Schulleitung Aufgaben des Dienstvorgesetzten übertragen sind, und die Schule ist für Landeslehrkräfte keine Dienststelle im Sinne des LPVG. Zu trennen sind seine Unterrichtung und Anhörung nach § 69 Abs. 2 und eine förmliche Mitbestimmung. Letztere hängt davon ab, wer über die Maßnahme entscheidet. Ob für ein schuleigenes Verfahren zusätzlich der Personalrat bei der Bezirksregierung zu beteiligen ist, bleibt offen. |
| Aufbewahrung | § 9 nennt fünf Jahre für Daten nach § 5, und die Akte der Schulleitung ist fünf Jahre nach dem Ausscheiden zu vernichten. Ein rollendes Fenster von fünf Schuljahren für die Einsatzgeschichte, wie es Abschnitt 6.2 vorschlägt, folgt daraus nicht. Aktive Nutzung, Aufbewahrung und Löschung sind je Bestand zu klären. Die zwei Jahre für Wünsche sind eine Planungsentscheidung des Entwurfs. Für Vereinbarungen wurde keine eigene Frist gefunden. |
| Probelauf | Auch eine Probe mit den echten Daten eines abgeschlossenen Schuljahrs ist eine Verarbeitung und setzt dieselbe Klärung voraus. Die erste Probe läuft deshalb mit erfundenen Daten (Abschnitt 7.8). |
| Datenschutz-Folgenabschätzung (Art. 35 DSGVO) | Ob sie nötig ist, bleibt offen. |

Die Reihenfolge für die Einführung in Abschnitt 7.8 trägt dem Rechnung: Der Unterrichtsteil der Klasse 1 steht auf dem festesten Boden, die Vereinbarungen auf dem unsichersten.

Unabhängig von der Rechtslage gilt praktisch: Das Werkzeug gehört ins Verwaltungsnetz der Schule und nicht auf private Geräte oder in eine private Cloud.

## 7. Datenquellen, Pflege und Turnus

Die Leitregel lautet: Jedes Feld hat genau eine führende Quelle und einen Zeitpunkt, zu dem es ohnehin anfällt. Ein Feld, das nur durch gesonderte Handarbeit aktuell bliebe, kommt nicht ins Modell.

### 7.1 Was die Aktualität sichert

- **Eine führende Quelle je Feld.** Was der SVWS führt, wird übernommen und im gültigen Plan nicht geändert. Was das Werkzeug führt, steht nirgends sonst. Doppelte Pflege gibt es nicht.
- **Das Werkzeug ist das Arbeitsdokument.** Der Geschäftsverteilungsplan wird direkt aus dem Aufgabenkatalog (`aufgabe.gvp_bereich`, `aufgabe.funktionsart`, `aufgabe.aufgabenbeschreibung`, `aufgabe.uebergeordnete_aufgabe_id`) und den gültigen Einsätzen erzeugt – in drei synchronen Ausgaben: erstens einem **funktionsbezogenen GVP ohne Personennamen** (für Veröffentlichung, Mitwirkung und dauerhafte Aufgabenstruktur), zweitens **Zuständigkeiten für das Kollegium** (mit wählbarer Anzeige der Anrechnungsstunden, ohne Abgangsdaten oder Wünsche) und drittens der **vollständigen Fassung für Schulleitung und Schulaufsicht** (mit Namen, Vertretungen, Status, Befristungen, `NN`-Markierungen, Anrechnungstöpfen und Fundstellen). Dadurch laufen Funktionsbezeichnungen und personelle Besetzung nie auseinander, und eine separate GVP-Datei entfällt. Die Planung für das nächste Schuljahr läuft über Planstände und Varianten. Ein Bestand, mit dem gearbeitet wird, veraltet nicht. Für Gymnasien verlangt der Erlass zu Geschäftsverteilungsplänen ohnehin, die Geschäftsverteilung „zumindest jährlich“ auf ihre Zweckmäßigkeit zu überprüfen (BASS 21-02 Nr. 7, am Wortlaut geprüft).
- **Feste Termine statt ständiger Pflege.** Die Aktualisierung hängt an Zeitpunkten, an denen die Information im Schuljahr ohnehin entsteht (Abschnitt 7.4).
- **Das Alter der Daten ist sichtbar.** Jede Zeile trägt Quelle und Stand. Wünsche verfallen, wenn sie nicht bestätigt werden. Ein leeres Feld ist ehrlicher als ein veraltetes.
- **Der Import zeigt Abweichungen.** Er überschreibt nicht stillschweigend, er legt eine Prüfliste vor: neue Personen, geänderter Stundenumfang, weggefallene Funktionen, Einsätze ohne passende Aufgabe.
- **Die Betroffenen prüfen mit.** Jede Lehrkraft sieht ihr Personenblatt und hat ein eigenes Interesse daran, dass Aufgaben und Qualifikationen stimmen.

### 7.2 Was aus dem SVWS kommt

Die folgende Zuordnung beruht auf dem Datenbankschema im Quelltext des SVWS-Servers (Stand 2. November 2026). Die Einzelheiten stehen in `recherche/datenquellen-svws-schema.md`, der vollständige Ablauf von Import, Deduplizierung, Prüfliste, Summenprobe und Export in `svws-import-export.md`. Standard-Importweg ist ein **zweistufiger, rein lesender Import** aus einer **SVWS-SQLite-Sicherung**: Ein kleiner **lokaler Extraktor** läuft dort, wo die Sicherung entsteht, liest `Credentials` und `Benutzer` nie, aggregiert Schülerdaten sofort auf Gruppen- und Jahrgangszahlen und erzeugt ein schmales Importpaket – nur dieses Paket wird in Fachwerk hochgeladen. Das funktioniert auch dann, wenn SchILD/SVWS hinter Citrix oder in einem kommunalen Rechenzentrum gekapselt läuft und ein direkter Netzwerkzugriff nicht möglich ist. **Ein Zurückspielen einer geänderten SQLite-Datei in den SVWS ist ausdrücklich ausgeschlossen**, da `DataSQLite.importSQLite` das gesamte Schulschema überschreibt. Der direkte Abruf über die REST-Schnittstelle bleibt als perspektivische Option vorgesehen. Das Schema ändert sich, und einige ältere Tabellen sind dort als veraltet markiert. Vor einer Umsetzung ist die Zuordnung an der dann aktuellen Fassung zu prüfen. Ob eine Schule diese Tabellen tatsächlich füllt, zeigt erst der Blick in ihr eigenes System.

| Tabelle im Werkzeug | Quelle im SVWS | Hinweis |
| --- | --- | --- |
| `person` | `K_Lehrer` | Stammdaten, Zu- und Abgang mit Grund. Das Abgangsdatum dort ist der vollzogene Abgang. Ein voraussichtliches Abgangsdatum und ein künftiges Vertragsende gibt es nicht. Der Personaltyp unterscheidet Lehrkraft, Sekretariat, angestelltes Personal ohne Identnummer, externe Lehrkraft (abgeordnet oder aus einer Kooperation) und sonstiges Personal. Nichtlehrendes Personal lässt sich dort also führen. Ob eine Schule das tut, ist offen. |
| `kapazitaet` | `LehrerAbschnittsdaten`, `LehrerEntlastung`, `LehrerMehrleistung` | Liegt je Halbjahr vor: Pflichtstundensoll, Unterrichts-, Mehrleistungs-, Entlastungs- und Anrechnungsstunden, dazu Rechtsverhältnis, Beschäftigungsart, Einsatzstatus und die Nummer der Stammschule. Aus `LehrerEntlastung` und `LehrerMehrleistung` wird je Feld nur die Summe übernommen, nicht der Grund (Zuordnung der Arten in Abschnitt 2.2). Der Vorbereitungsdienst ist am Rechtsverhältnis „Beamte auf Widerruf (LAA)“ zu erkennen. Der Einsatzstatus kennt genau die drei Fälle des Felds `einsatzstatus`. Ein Feld für die Stunden an der anderen Schule gibt es nicht. |
| `person_qualifikation` (Lehrbefähigungen) | `LehrerPersonaldatenLehramt`, `LehrerPersonaldatenLehramtLehrbefaehigung` | Lehrämter und Lehrbefähigungen, jeweils mit der Art der Anerkennung. Die älteren Tabellen `LehrerLehramt` und `LehrerLehramtLehrbef` sind als veraltet markiert. Daneben führt `LehrerUnterrichtsfaecher` je Stufe die Fächer, die eine Lehrkraft an der Schule unterrichtet. Keine Zertifikate und keine Ablaufdaten. |
| `jahrgangsgeruest` für das laufende Halbjahr | `Klassen`, Schülerdaten | Zahl der Klassen und Schülerzahl je Jahrgang lassen sich auszählen. Für künftige Halbjahre führt erst das Modul Unterrichtsverteilung Schülerinnen und Schüler je Planungsabschnitt. |
| `bedarf` für die Oberstufe | `Gost_Schueler_Fachwahlen`, `Gost_Blockung_Kurse` | Fachwahlen und Kursplanung je Abiturjahrgang. Daraus ergibt sich die Zahl der Kurse, sobald gewählt ist. Kurse gehören zu einer bestimmten Blockung, auszuwerten ist nur die aktive. |
| `einsatz` für Unterricht | `Kurse`, `KursLehrer`, `SchuelerLeistungsdaten` (als berechnete Sicht aus `zuteilung`) | `Kurse` führt die Wochenstunden des Kurses und getrennt die der Kurslehrkraft, `KursLehrer` die zusätzlichen Lehrkräfte mit eigenen Wochenstunden. Daraus ergibt sich die Trennung in `unterrichtsstunden` und `doppelbesetzung_std`. Unterricht im Klassenverband ohne Kurs steht in den Leistungsdaten der Schülerinnen und Schüler und darf nicht je Schülerin oder Schüler gezählt werden. Dieser Teil des Imports ist der heikelste, und die Summenprobe (`svws-import-export.md`, Abschnitt 5, und Abschnitt 7.8) prüft ihn gegen die Detailtabellen. |
| `einsatz` für Klassenleitung und Oberstufenberatung | `KlassenLehrer`, `Gost_Jahrgang_Beratungslehrer` | |
| `lerngruppe` und `zuteilung` | für das laufende Halbjahr `Kurse`, `KursLehrer`, `SchuelerLeistungsdaten`; für die Planung ggf. `UV_Lerngruppen` und `UV_Lerngruppen_Lehrer`, sobald das Modul genutzt wird | Dieselben Quellen wie beim Einsatz für Unterricht, nur nicht auf Fach und Stufe summiert. Für den Rückweg in die SVWS-Verwaltungsdaten erzeugt Fachwerk die strukturierte Übergabeliste samt Rückkontroll-Import; `GPU002.txt` dient ausschließlich der Übergabe an die Stundenplanung (Untis). Perspektivisch kommt direktes Schreiben über die REST-API hinzu (Abschnitt 7.9). |
| `einsatz.anrechnungsstunden` | `LehrerAnrechnung` | Mit amtlichem Grund. Ein Grund kann mehrere Aufgaben bündeln, zum Beispiel „SV-Verbindungslehrer/-in, Beratungslehrer/-in“. Die Zuordnung zur einzelnen Aufgabe muss deshalb von Hand geprüft werden, und zwar erneut, wenn sich ein gebündelter Betrag ändert. |
| `aufgabe` und `einsatz` für Funktionen | `K_Schulfunktionen`, `LehrerFunktionen` | Ein frei definierbarer schulinterner Katalog. Die Zuordnung hängt an den Abschnittsdaten der Lehrkraft, also am Halbjahr. Er enthält nur die Bezeichnung, keine Rolle und keine Stunden. Rolle und Stellvertretung werden im Werkzeug ergänzt. Nutzbar, wenn die Schule ihn pflegt. |

Die amtlichen Schlüssel für Anrechnungsgründe, Mehr- und Minderleistung, Rechtsverhältnis und Beschäftigungsart stehen in `recherche/asd-schluessel-lehrkraefte.md`.

**Verlässlichkeit.** Die amtlichen Schuldaten beziehen sich auf die Kalenderwoche, in die der 15. Oktober fällt, und umfassen Lehrer- und Unterrichtsdaten (BASS 10-41 Nr. 7, am Wortlaut geprüft). Für diesen Termin werden die Daten gepflegt und auf Plausibilität geprüft. Eine zweite Erhebung im Februar gibt es nur für Berufs- und Weiterbildungskollegs. Der Stand des zweiten Halbjahrs ist an anderen Schulformen also nur so gut, wie die Schule ihn von sich aus pflegt. Ab dem Erhebungsjahr 2027 wird die Statistik laut Ministerium direkt im SVWS-Webclient erstellt.

**Das Modul Unterrichtsverteilung im SVWS und die Adapter-Architektur.** Der SVWS-Server baut ein eigenes Modul für die Unterrichtsverteilung (`UV_*`) auf, mit Stundentafeln, Lerngruppen, Klassenleitungen (`UV_Klassen_Lehrer`), Kooperationskursen, Schienen und Planungsabschnitten. Das Modul ist im Aufbau (erste Oberfläche September 2026, mehrere Schema-Umbauten bis Revision 66), kennt keine Wünsche, keinen Fachrahmen und keine Fachschaftsvorschläge, und im verbreiteten Citrix-/Rechenzentrumsbetrieb fehlt Schulen der direkte API-Zugriff zum Zurückschreiben. Fachwerk führt daher ein **eigenes, stabiles und SVWS-kompatibel geschnittenes UV-Modell** und bindet den SVWS über einen austauschbaren Adapter an: Über das schmale Importpaket des lokalen Extraktors liest der Adapter standardmäßig das klassische Profil (`Kurse`, `KursLehrer`, `SchuelerLeistungsdaten`, `KlassenLehrer`, `Gost_*`) und – sobald eine Schule das SVWS-Modul nutzt – zusätzlich das UV-Profil (`UV_Stundentafeln*`, `UV_Lerngruppen*`, ggf. Schienen). Für den Ausgang erzeugt Fachwerk die strukturierte Übergabeliste für die Pflege im SVWS (mit anschließendem Rückkontroll-Import) sowie optional `GPU002.txt` für die Stundenplanung in Untis; ein direkter API-Sync (`PATCH`) kann perspektivisch als eigener Adapter hinzukommen.

**Stundenplanprogramm.** Schulen, die ihre Unterrichtsverteilung in Untis führen, tauschen laut SVWS-Dokumentation Daten über Textdateien aus. Ob die Unterrichtsverteilung dabei vollständig mit Wochenstunden im SVWS ankommt, ist nicht belegt und am eigenen System zu prüfen.

### 7.3 Was von Hand gepflegt wird

Die Aufwände in der letzten Spalte sind geschätzt und an keiner Schule gemessen. Die Aufwandsprobe in Abschnitt 7.8 prüft sie.

| Daten | Wer | Wann | Aufwand (Schätzung) |
| --- | --- | --- | --- |
| Aufgabenkatalog: Soll, Voraussetzungen, Fundstelle, Besetzungsweg, Bezug zum Schulprogramm | Schulleitung | einmaliger Aufbau, danach Durchsicht im Frühjahr | einmalig zwei bis drei Arbeitstage, dann ein Nachmittag im Jahr |
| Einsatz in Aufgaben mit der Quelle „Werkzeug“, dazu Rolle und Vertretung | Schulleitung oder Stellvertretung | zu Schuljahresbeginn, Nachträge bei Wechsel | ein bis zwei Stunden |
| `bedarf` für Unterricht in Kursen | fällt bei der Planung der Unterrichtsverteilung an | jährlich, zum Halbjahr fortgeschrieben | gering; entfällt mit dem Modul Unterrichtsverteilung |
| `stundentafel` | Schulleitung oder Stellvertretung | einmalig, danach bei Änderung der Stundentafel | ein bis zwei Stunden, wenn die Stundentafel der Schule als Vorlage vorliegt; entfällt mit dem Modul Unterrichtsverteilung |
| `jahrgangsgeruest` für künftige Halbjahre | Schulleitung | nach dem Anmeldeverfahren und nach den Kurswahlen; Korrekturen der Fortschreibung bei Bedarf | Minuten |
| `eingangsprognose`, `uebergangsannahme` und `prognoseszenario` | Schulleitung | einmal im Jahr nach dem Anmeldeverfahren und bei neuen Zahlen des Schulträgers | Minuten |
| `lerngruppe` für das nächste Schuljahr | Schulleitung oder Stellvertretung; der Klassenverband wird erzeugt | nach den Kurswahlen | ein bis zwei Stunden für die Kurse |
| `fachrahmen` | Schulleitung (optional, standardmäßig leer) | im Frühjahr, nur bei Engpassfächern | entfällt im Standardbetrieb; sonst 1 bis 3 Stunden für gezielte Fächer |
| `zuteilung`, Vorbelegung | Schulleitung | vor Ausgabe der Fachschaftsvorlagen | Minuten bis eine Stunde (Kontinuitätsgruppen und gesetzte Zuweisungen) |
| `zuteilung`, Vorschlag | Fachschaft füllt Vorlage/Formular aus; Schulleitung liest ein | im Frühjahr | je Fach eine halbe Stunde für das Formular (die Absprache findet heute schon statt) plus Minuten für den Import |
| `zuteilung`, Entscheidung | Schulleitung | nach dem Abgleich | hängt von der Zahl der Widersprüche ab |
| Prüfliste nach jedem Import | Schulleitung oder Stellvertretung | August, Oktober, Februar | ein bis zwei Stunden je Import |
| `andere_schule_std` bei Abordnungen | Schulleitung | wenn eine Abordnung verfügt, verlängert oder beendet wird | Minuten |
| Beschäftigte, die der SVWS nicht führt (Schulträger, andere Träger) | Schulleitung oder Sekretariat | bei Zu- und Abgang | Minuten; es sind wenige Personen |
| `bedarf` für das Schulprogramm, `schulprogrammziel` | Schulleitung und Steuergruppe | jährlich nach Beschlüssen | eine Sitzung |
| Zertifikate und Pflichtnachweise mit Ablaufdatum | Sekretariat bei Vorlage der Bescheinigung | anlassbezogen | Minuten |
| `befristet_bis`, `abgang_voraussichtlich` und `abgang_sicherheit` | Schulleitung. Der Abgang kann aus dem Geburtsdatum vorbelegt werden, soweit das zulässig ist (Abschnitt 6.4). | bei Vertragsschluss und wenn ein Antrag oder eine Mitteilung eingeht | Minuten |
| `wunsch`, selbst gemeldete Kenntnisse | nur die Lehrkraft | jährlich im Februar oder März | etwa zehn Minuten je Lehrkraft, bei 80 Lehrkräften zusammen rund 13 Stunden Arbeitszeit des Kollegiums |
| `vereinbarung` | Schulleitung und Lehrkraft im Gespräch | anlassbezogen | fünf Minuten je Gespräch |
| `planstand` und Varianten | Schulleitung; ein neuer Planstand entsteht als Kopie des vorigen | je Halbjahr, Varianten bei Bedarf | Minuten für die Kopie; die Arbeit steckt in den geänderten Zeilen |

**Annahmen hinter den Schätzungen.** Das Werkzeug ist für beliebige Schulgrößen ausgelegt; die folgenden Orientierungswerte beziehen sich auf eine mittelgroße Schule mit etwa 80 Lehrkräften. Der Katalog hat 60 bis 120 Einträge. Etwa 40 Unterrichtsaufgaben entstehen von selbst, die übrigen 40 bis 80 werden von Hand angelegt, je 10 bis 15 Minuten. Zu Schuljahresbeginn ändern sich 20 bis 30 Zuordnungen außerhalb des Unterrichts. Ein Import bringt 5 bis 15 Abweichungen. Die Stundentafel hat etwa 20 Fächer in sechs Jahrgängen. Wird ohne Vorab-Fachrahmen geplant, entfällt dessen Pflege; im Übrigen ergeben sich für die Schulleitung einmalig drei bis vier Arbeitstage und danach etwa 8 bis 16 Stunden im Jahr für die reine Datenpflege im Werkzeug. Nicht enthalten sind der inhaltliche Abgleich der Fachschaftsvorschläge (in der Praxis kostet die gesamte Unterrichtsverteilung eine Schulleitung typischerweise rund 25 bis 40 Stunden, vor allem wegen Ausfallkompensation, Belastungssteuerung wie der Zahl der Korrekturgruppen und der Rückkopplung mit der Stundenplanbarkeit einschließlich Freistunden und freier Tage bei Teilzeit), der Betrieb der Webanwendung und die Gespräche selbst. Bei einem Angebot alle zwei Jahre (Abschnitt 7.6) wären das 40 Gespräche im Jahr, mit Vorbereitung etwa eine Stunde je Gespräch. Gemessene Zahlen aus dem laufenden Betrieb stehen noch aus.

### 7.4 Jahreskalender

Die Termine und Fristen stammen aus `recherche/termine-personaljahr-nrw.md`. Dort steht je Angabe, ob sie am Wortlaut geprüft ist.

| Zeitpunkt | Was im Schuljahr ohnehin geschieht | Was im Werkzeug geschieht |
| --- | --- | --- |
| Schuljahresbeginn (August, September) | Neuer Personalstand zum 1. August, Geschäftsverteilung steht | Import für das erste Halbjahr. Damit wird der Plan gültig, zunächst als erste Fassung. Prüfliste abarbeiten, Geschäftsverteilungsplan erzeugen und im Kollegium bekannt geben, soweit Inhalt und Empfängerkreis geklärt sind (Abschnitt 6.4). Jede Lehrkraft erhält ihr Personenblatt zur Durchsicht |
| Woche um den 15. Oktober | Amtliche Schuldaten | Import wiederholen. Der gültige Plan bleibt derselbe, seine importierten Zeilen werden auf den geprüften Stand gebracht. Das ist der am besten geprüfte Stand des Jahres. Fristenliste der Pflichtnachweise durchsehen |
| Dezember, Januar | Anträge auf Versetzung und Teilzeit für das nächste Schuljahr liegen vor, Ruhestände zum 31. Januar | Abgänge und geänderte Stundenumfänge eintragen, Planstand für das nächste Schuljahr anlegen |
| Halbjahreswechsel (1. Februar) | Zugänge, Rückkehrer, neue Kurse | Import für das zweite Halbjahr, Prüfliste abarbeiten |
| Februar, März | Abfrage der Einsatzwünsche; Anmeldeverfahren für die Klasse 5 in den sechs Wochen nach den Halbjahreszeugnissen der Grundschule | Selbstauskunft der Lehrkräfte mit den Einsatzwünschen (Abschnitt 7.5); Eingangsjahrgang im Jahrgangsgerüst von „Prognose“ auf „Anmeldung“ stellen |
| März bis Mai | Stellenausschreibungen für den Schuljahresbeginn; Kurswahlen der Oberstufe nach dem Zeitplan der Schule; Einstellung der Lehramtsanwärterinnen und -anwärter zum 1. Mai | Aufgabenkatalog durchsehen, Soll der Kurse nach den Wahlen berichtigen, Vorschau und Abgangsvorschau auswerten, Varianten rechnen, Grundlagen der Ausschreibung zusammenstellen. Lerngruppen für das nächste Schuljahr anlegen, bei Bedarf einzelne Lerngruppen vorbelegen (und nur bei Engpassfächern optional Fachrahmen setzen), die Fachschaften legen ihren Vorschlag vor (Abschnitt 2.4) |
| Mai bis Juli | Unterrichtsverteilung, Beschlüsse der Lehrerkonferenz | Abgleich der Vorschläge, Entscheidung, Übertragung in die führende Unterrichtsverteilung. Die gewählte Variante wird Hauptplan, die übrigen werden gelöscht |
| laufend | Gespräche, neue Bescheinigungen, Wechsel in einer Aufgabe | Vereinbarung eintragen, Nachweis ergänzen, Einsatz nachtragen |

Zur Einordnung der Fristen: Lehrkräfte treten zum Ende eines Schulhalbjahres in den Ruhestand (§ 31 LBG NRW, am Wortlaut geprüft). Anträge auf Teilzeit im Blockmodell und auf Altersteilzeit sollen sechs Monate vor Beginn vorliegen, also um den 31. Januar für den 1. August (am Wortlaut geprüft). Für die übrige Teilzeit und für Versetzungsanträge (30. November) liegen nur Angaben eines Verbandsmerkblatts vor. Einstellungstermine sind der 1. Februar, der 1. Mai, der Unterrichtsbeginn nach den Sommerferien und der 1. November. Die genauen Daten setzt jedes Jahr der Einstellungserlass. Lehramtsanwärterinnen und -anwärter werden nach der Ordnung des Vorbereitungsdienstes vom 7. Januar 2026 zum 1. Mai eingestellt, weitere Termine gibt es nur bei besonderem Bedarf (§ 5 Abs. 1 OVP). Von ihren insgesamt 18 Wochenstunden selbstständigen Unterrichts (je neun je Halbjahr für den schulinternen Einsatzplan, Abschnitt 2.2) werden 16 auf den landesseitigen Unterrichtsbedarf der Schule angerechnet (§ 11 der VO zu § 93 Abs. 2 SchulG). Die Belege zu diesem Absatz und zu Abschnitt 5 stehen in `recherche/randfaelle-kapazitaet-und-soll.md`.

### 7.5 Selbstauskunft der Lehrkräfte

Die Selbstauskunft kommt einmal im Jahr, im Februar oder März, oder getrennt von der Fachschaftsverteilung über das eigene Personenblatt. Für das Frühjahr sprechen drei Gründe: Die Kapazität des nächsten Schuljahres steht dann weitgehend fest, weil die Anträge auf Teilzeit und Versetzung vorliegen; die Ergebnisse werden unmittelbar danach gebraucht, für Ausschreibungen und Unterrichtsverteilung; und viele Schulen erheben um diese Zeit Einsatzwünsche. Wo die Unterrichtsverteilung schlank über Fachschaftsvorlagen läuft und andere Wünsche in diesem Schritt nicht abgefragt werden, bleibt die Selbstauskunft ein getrennter, freiwilliger Kanal im Personenblatt. Die Verordnung nennt Einsatzwünsche als freiwillige Angabe (Anlage 1 Nr. 7.8 VO-DV II), meint nach ihren Beispielen aber Wünsche zum Stundenplan. Ob Wünsche zu Aufgaben und zur eigenen Entwicklung darunter fallen, ist offen (Abschnitt 6.4).

Die Lehrkraft erhält ihr vorausgefülltes Personenblatt und beantwortet drei Fragen: Stimmen Aufgaben und Qualifikationen? Welche Kenntnisse möchte ich ergänzen? Was möchte ich im nächsten Schuljahr übernehmen, abgeben oder lernen? Zur dritten Frage gehören die Einsatzwünsche für die Unterrichtsverteilung: der gewünschte Umfang je Fach und die Lerngruppen, die die Lehrkraft weiterführen oder abgeben möchte (Abschnitt 2.4). Einsatzwünsche gelten für ein Schuljahr. Alle anderen Wünsche gelten zwei Jahre und verfallen dann, wenn sie nicht bestätigt werden.

Zu Schuljahresbeginn kommt eine stille Kontrolle hinzu. Die Lehrkraft bekommt ihr Blatt zur Durchsicht, muss aber nichts ausfüllen. Daneben kann sie jederzeit von sich aus einen Wunsch eintragen oder zurückziehen. Häufiger als einmal im Jahr sollte die Schule nicht fragen, weil sich eine Abfrage abnutzt.

Die Selbstauskunft bleibt freiwillig, und das Werkzeug muss ohne sie vollständig funktionieren (Abschnitt 6.3). Als Fragebogen ist sie voraussichtlich mitbestimmungspflichtig (Abschnitt 6.4).

### 7.6 Gespräche zwischen Schulleitung und Lehrkraft

Der Abgleich der Daten und das Gespräch mit der einzelnen Lehrkraft sind zwei verschiedene Dinge. Der Datenabgleich folgt dem Jahreskalender. Für Gespräche gibt es in NRW nach dem Stand der Recherche keine Pflicht zu einem festen Turnus. Ein Lehrerverband schreibt, Mitarbeitergespräche mit Zielvereinbarung gebe es in der Schule nicht und ihre Einführung sei mitbestimmungspflichtig. Das ist eine Sekundärquelle, eine amtliche Regelung wurde nicht gefunden. Der Entwurf sieht deshalb keinen Pflichtturnus vor.

- **Anlässe aus dem Werkzeug.** Ein Gespräch liegt nahe, wenn ein Abgang in den nächsten drei Jahren ansteht, wenn ein Wunsch auf einen Bedarf trifft, wenn eine Aufgabe an einer einzigen Person hängt, wenn jemand aus Elternzeit oder Beurlaubung zurückkehrt, wenn jemand eine Aufgabe abgeben möchte oder wenn der Termin einer Vereinbarung erreicht ist. Das Werkzeug stellt diese Anlässe zu einer Liste zusammen.
- **Ein Angebot alle zwei Jahre.** Jede Lehrkraft bekommt mindestens alle zwei Jahre ein Gespräch angeboten. Bei 80 Lehrkräften sind das 40 Gespräche im Jahr, also etwa eines je Schulwoche. Ein jährlicher Turnus mit 80 Gesprächen ist für eine Schulleitung allein kaum leistbar. Der Turnus ist mit dem Lehrerrat zu vereinbaren.
- **Probezeit und Beurteilung laufen getrennt.** Dauert die Probezeit länger als zwölf Monate, wird die erste Beurteilung nach einem Drittel der Probezeit erstellt, spätestens zwölf Monate nach der Einstellung, und die abschließende soll in der Regel drei Monate vor Ablauf vorliegen (Beurteilungsrichtlinien vom 5. Mai 2026, Nr. 11.2, am Wortlaut geprüft). Das Werkzeug kennt Beginn und Dauer der Probezeit nicht und erinnert deshalb nicht an diese Termine. Die Schulleitung führt sie in ihrem eigenen Kalender, und die Inhalte gehören ohnehin nicht in das Werkzeug (Abschnitt 8).

Jede Vereinbarung trägt ihren eigenen Termin. Er bestimmt, wann die beiden wieder miteinander sprechen.

### 7.7 Wie der Aufgabenkatalog entsteht

Der Katalog ist der Engpass des Werkzeugs. Wird er zu fein, pflegt ihn niemand, und wird er zu grob, zeigt er nichts. Als Faustregel gilt: Eine Aufgabe gehört in den Katalog, wenn beim Ausscheiden der Trägerin oder des Trägers jemand gesucht werden müsste. Für eine mittelgroße Schule sind 60 bis 120 Einträge zu erwarten, die Unterrichtsaufgaben eingerechnet. Die Klassenleitung ist dabei eine einzige Aufgabe, und die Klasse steht im Feld `detail` des Einsatzes.

Der Katalog muss nicht vollständig sein, um zu nützen. Die erste Fassung enthält neben dem Unterricht nur die rechtlich vorgesehenen Funktionen, die Aufgaben, deren Übergabe in den nächsten zwei Jahren ansteht, und die beschlossenen Vorhaben aus dem Schulprogramm. Der Rest kommt hinzu, wenn diese Einträge gepflegt sind.

Die Aufgaben kommen aus drei Quellen, die in dieser Reihenfolge durchgegangen werden:

1. **Bestand.** Ausgangspunkt sind der heutige Geschäftsverteilungsplan, der Funktionskatalog in SchILD, soweit die Schule ihn pflegt, und die tatsächlich vergebenen Anrechnungsstunden. Jede Anrechnungsstunde muss sich einer Aufgabe zuordnen lassen. Ausgenommen ist der amtliche Schlüssel 945 für Wochenstunden, die nicht verplant sind. Er steht im SVWS bei den Anrechnungsgründen, ist aber keine Entlastung für eine Aufgabe. Die Unterrichtsaufgaben entstehen von selbst aus den Fächern und Stufen der Schule.
2. **Rechtliche Prüfliste.** Der Bestand wird gegen die Liste der rechtlich vorgesehenen Funktionen gelegt (unten). Was fehlt, wird angelegt.
3. **Schulprogramm.** Jedes Ziel wird in mindestens eine Aufgabe übersetzt. Ein Ziel ohne Aufgabe bleibt eine Absichtserklärung.

**Aufgaben von Hand anlegen.** Die Schulleitung kann jederzeit eine Aufgabe von Hand hinzufügen. Sie erhält die Quelle „Werkzeug“, und ihr Einsatz wird im Werkzeug gepflegt. Anzugeben sind Bezeichnung, Art, die Herkunft mit Fundstelle oder Schulprogrammziel, der Besetzungsweg, die Voraussetzungen und das Soll (Zahl der Personen einschließlich Vertretung, vorgesehene Anrechnung) ab einem bestimmten Halbjahr. Das Feld `besetzung_durch` nennt nur, wer besetzt. Wer zu beteiligen ist (Einvernehmen, Benehmen, Anhörung), steht in der Prüfliste unten und gehört zur Fundstelle. Drei Regeln halten den Katalog sauber:

- Keine Aufgabe ohne Herkunft. Wer nicht sagen kann, worauf eine Aufgabe beruht, hat einen Anlass, über sie zu sprechen.
- Aufgaben werden nicht gelöscht, sondern auf „nicht aktiv“ gesetzt. So bleibt die Einsatzgeschichte erhalten.
- Befristete Vorhaben bekommen nur für die betroffenen Halbjahre einen Bedarf.

Führt eine Schule eine Funktion später auch in SchILD, wird die Aufgabe auf die Quelle „SVWS“ umgestellt und mit der dortigen Funktion verknüpft. Sie wird nicht doppelt geführt.

**Jährliche Durchsicht und Abgrenzung von Ziel 6 (Pflichten und Fristen).** Im Frühjahr geht die Schulleitung den Katalog durch: Welche Aufgaben haben keinen Träger (`offen_nn`), welche keinen Bedarf mehr, welche sind neu hinzugekommen? Für Gymnasien bildet der Katalog die Bereiche nach BASS 21-02 Nr. 7 ab (am Wortlaut geprüft): 1.1 Schulleitung, 1.2 Fachbereichskoordination (an kleinen Gymnasien zumindest in den drei Aufgabenfeldern; an größeren Gymnasien ist der Bezug auf Teilbereiche sinnvoll), 1.3 Stufenkoordination (zumindest Erprobungsstufe, Klassen 7 bis Ende Sekundarstufe I und gymnasiale Oberstufe), 1.4 Büchereien/Sammlungen (mit Beispielen), 1.5 fächerübergreifende Schwerpunkte (mit Beispielen) sowie 2 schulspezifische Schwerpunkte (einschließlich der Vorgabe, bei Ausschreibungen einen gemäß Geschäftsverteilung nicht besetzten Aufgabenbereich zu benennen). Gremien und Wahlämter stehen im Werkzeug als eigene zusätzliche Gliederung außerhalb von Nr. 7. Aufgabenkataloge von Funktionsstellen bedürfen der Genehmigung durch die obere Schulaufsicht (BASS 21-02 Nr. 5 Ziffer 4; Besoldungsgruppen nennen die Erlasse nicht). Über die Grundsätze für die Verteilung der Sonderaufgaben entscheidet die Lehrerkonferenz auf Vorschlag der Schulleitung (§ 68 Abs. 3 Nr. 2 SchulG). Bei Ziel 6 (Pflichten und Fristen) zieht das Werkzeug eine klare Grenze: Pflichtfunktionen, schriftliche Bestellungen, ablaufende Personen-Nachweise, endende Wahlperioden, Befristungen, Übergabetermine und die jährliche GVP-Überprüfung gehören in Fachwerk; das laufende operative Termin- und Prozesscontrolling des Schuljahrs (einzelne Konferenz-, Prüfungs-, Mängel- oder Veranstaltungstermine) sowie ausführliche Prozess- und Eskalationsregeln im Fließtext bleiben im Schulkalender bzw. in ergänzenden Prozessdokumenten.

**Rechtliche Prüfliste.** Aus dem Schulgesetz selbst ergeben sich nur wenige Funktionen. Die meisten kommen aus der Dienstordnung (ADO), aus Erlassen und aus dem Arbeitsschutz. Die erste Tabelle gilt für weiterführende Schulen, die zweite nennt, was an einzelnen Schulformen hinzukommt oder abweicht. Alle Zeilen wurden am 16. Dezember 2026 am Wortlaut der amtlichen Fassungen geprüft, zwei davon zusätzlich in einer Stichprobe gegengelesen. Ausnahmen stehen in der Spalte „Hinweis“. Fundstellen mit Links und Zitaten stehen in `recherche/funktionen-wortlautpruefung-schulformen.md`, die frühere Fassung der Recherche in `recherche/funktionen-rechtsgrundlagen-nrw.md`.

| Funktion | Grundlage | Besetzung | Qualifikation, Entlastung, Frist | Hinweis |
| --- | --- | --- | --- | --- |
| Schulleitung, ständige Vertretung | §§ 59, 60 SchulG | Schulaufsicht | | |
| Klassenleitung | § 18 ADO, § 71 SchulG | Schulleitung | | |
| Vorsitz der Fachkonferenz | § 70 Abs. 1 SchulG | Wahl durch die Fachkonferenz für ein Schuljahr (§ 64 Abs. 2 SchulG) | | |
| Lehrerrat | § 69 SchulG | Wahl durch die Lehrerkonferenz für vier Schuljahre | angemessene Entlastung vorgesehen | |
| Verbindungslehrkräfte der Schülervertretung, bis zu drei | § 74 Abs. 7 SchulG | Wahl durch den Schülerrat | | |
| Vertretung der Lehrkräfte in der Schulkonferenz | § 68 Abs. 4, § 66 Abs. 1 und 3 SchulG | Wahl durch die Lehrerkonferenz | Zahl nach der Größe der Schulkonferenz | |
| Stufenleitung in der Sekundarstufe II | § 71 Abs. 4 SchulG, § 19 ADO | von der Norm vorausgesetzt | | |
| Beratung in der gymnasialen Oberstufe | § 5 Abs. 2 APO-GOSt | keine Bestellung; zuständig sind Schulleitung, Oberstufenkoordination und die für die Jahrgangsstufe zuständige Lehrkraft nach dem Geschäftsverteilungsplan | | Ab der Einführungsphase 2027/28 heißt die dritte Rolle „Jahrgangsstufenleitung“. |
| Ansprechpartnerin für Gleichstellungsfragen mit mindestens einer Stellvertreterin | § 15a Abs. 1 LGG, § 59 Abs. 5 SchulG | Schulleitung nach Anhörung der Lehrerkonferenz | Entlastung im erforderlichen Umfang im Rahmen der verfügbaren Stellen; Fortbildung | § 21 Abs. 7 ADO nennt noch einen überholten Weg über einen Beschluss der weiblichen Mitglieder der Lehrerkonferenz. |
| Sicherheitsbeauftragte | § 22 SGB VII, BASS 18-21 Nr. 1 | Schulleitung; Lehrerrat und Schülervertretung sind zu beteiligen | Ausbildung durch den Unfallversicherungsträger; keine feste Zahl; Freistellung nur als Sollvorschrift | |
| Ersthelferinnen und Ersthelfer in ausreichender Zahl | BASS 18-24 Nr. 1.1 | Über die Teilnahme an der Ausbildung entscheidet die Schulleitung im Einvernehmen mit der Lehrerkonferenz; der Lehrerrat ist zu beteiligen | Fortbildung alle zwei Jahre | Die oft genannten 20 Prozent der Lehrkräfte sind keine Pflichtquote. Es ist der Umfang, für den die Unfallkasse die Ausbildung trägt. |
| Ausbildungsbeauftragte | § 15 OVP | Schulleitung im Benehmen mit der Lehrerkonferenz | Die Schule erhält je Lehramtsanwärterin oder Lehramtsanwärter zwei Anrechnungsstunden für Ausbildungszwecke insgesamt (§ 13 Abs. 7 OVP). | Die Stunden sind nicht der Ausbildungsbeauftragten vorbehalten. |
| Digitalisierungsbeauftragte | BASS 12-21 Nr. 20 | Schulleitung, möglichst im Einvernehmen mit der Lehrkraft; der Lehrerrat wird beteiligt | verpflichtende Qualifizierung; eine Wochenstunde | |
| Koordination der Beruflichen Orientierung | BASS 12-21 Nr. 1 in der Fassung vom 21. April 2020 | Schulleitung benennt; Übertragung auf eine Lehrkraft oder ein Team im Benehmen mit der Lehrerkonferenz | Entlastungsstunden ohne feste Zahl | Gilt für allgemeinbildende Schulen ab Jahrgangsstufe 8. |
| Beratungslehrkraft | § 9 Abs. 4 ADO, BASS 12-21 Nr. 4 | Schulleitung im Einvernehmen mit der Lehrerkonferenz | Beratungskompetenz, in der Regel durch Fortbildung; je angefangene 200 Schülerinnen und Schüler kann eine Anrechnungsstunde gewährt werden, höchstens fünf je Lehrkraft | Nur wenn die Schulkonferenz einen Bedarf feststellt. Die Anrechnung ist kein Anspruch. |
| Team für Beratung, Gewaltprävention und Krisenintervention | BASS 12-21 Nr. 4 | | | Empfohlen, keine Pflicht. |
| Beauftragung für Gefahrstoffe | RISU-NRW (BASS 18-29 Nr. 5), Einführungserlass Nr. 2 und Abschnitt I – 3.2 | Schulleitung, schriftlich, an nur eine Lehrkraft und mit deren Zustimmung | zuverlässige und fachkundige Lehrkraft; Entlastung aus der Leitungszeit, ohne feste Stundenzahl | Die Übertragung ist eine Kann-Regelung. Die Aufsichts- und Organisationsverantwortung bleibt bei der Schulleitung. |
| Strahlenschutzbeauftragte, wenn die Schule radioaktive Stoffe oder eine Schulröntgeneinrichtung nutzt | §§ 69, 70 StrlSchG, RISU-NRW | schriftliche Bestellung durch den Schulträger als Verantwortlichen, in der Praxis durch die Schulleitung als Bevollmächtigte | Fachkunde im Strahlenschutz; Aktualisierung nach spätestens fünf Jahren | Die Frist steht in § 48 Abs. 1 der Strahlenschutzverordnung: Aktualisierung „mindestens alle fünf Jahre“ durch einen anerkannten Kurs oder eine anerkannte Fortbildung. Die §§ 69 und 70 StrlSchG sind nur als Zitat in der RISU-NRW gelesen. |
| Rettungsfähigkeit für den Schwimmunterricht | BASS 20-22 Nr. 66 | Nachweis gegenüber der Schulleitung | erneuter Nachweis spätestens nach vier Jahren | Gilt auch für Hilfskräfte und Begleitpersonen. |
| Datenschutzbeauftragte | § 1 Abs. 6 VO-DV II | behördlich: Das Schulamt wählt aus, die Bezirksregierung benennt | | Die Schule kann stattdessen eine schuleigene Person benennen. Nur dann ist es eine Aufgabe im Katalog. |
| Koordination von Erprobungsstufe, Mittelstufe und Oberstufe sowie der Fachbereiche (Gymnasium) | § 35 ADO, BASS 21-02 Nr. 5 und Nr. 7 | Schulleitung im Benehmen mit den Betroffenen im Geschäftsverteilungsplan | Funktionsstellen | Die Schulaufsicht prüft den Plan. Den Aufgabenkatalog einer Funktionsstelle genehmigt die obere Schulaufsicht. |
| Bereiche der Geschäftsverteilung (Gymnasium): Büchereien, Sammlungen, Lernmittel, Berufsorientierung, Verkehrserziehung, Gesundheitserziehung, Unfallverhütung, Gefahrstoffe | BASS 21-02 Nr. 7 | Schulleitung im Geschäftsverteilungsplan | Überprüfung „zumindest jährlich“ | Die Bereiche sind auszuweisen, die einzelnen Aufgaben sind Beispiele. |

**Andere Schulformen**

| Schulform | Was hinzukommt oder abweicht |
| --- | --- |
| Gesamtschule, Sekundarschule | Didaktische Leitung und Abteilungsleitungen gehören zur Schulleitung (§ 36 ADO, BASS 21-02 Nr. 3 und Nr. 9). Die Gesamtschule hat in der Sekundarstufe I zwei bis drei Abteilungen und eine für die Sekundarstufe II, die Sekundarschule höchstens zwei. Über die Gliederung entscheidet die Schulaufsicht auf Vorschlag der Schule. Auch einzelne Koordinationsaufgaben weist die Schulaufsicht zu, auf Vorschlag der Schulleitung. Im Feld `besetzung_durch` steht dort also „Schulaufsicht“. |
| Realschule, Hauptschule | Eine zweite Konrektorin oder ein zweiter Konrektor gehört, soweit bestellt, zur Schulleitung und koordiniert klassen- und jahrgangsübergreifende pädagogische Aufgaben (§ 60 Abs. 1 SchulG, § 34 ADO). Angelegenheiten der Erprobungsstufe können dazukommen. Ein eigener Erlass zur Geschäftsverteilung wurde nicht gefunden. |
| Grundschule | Zweite Konrektorin oder zweiter Konrektor wie oben. Die Schulkonferenz kann auf Fachkonferenzen verzichten, dann entfällt deren Vorsitz (§ 70 Abs. 5 SchulG). In der Schulkonferenz sitzen keine Schülerinnen und Schüler. Der Erlass zu Beratungslehrkräften nennt Grundschulen nicht. |
| Berufskolleg | Zur erweiterten Schulleitung gehören Fachleiterinnen und Fachleiter und Lehrkräfte mit Koordinationsaufgaben für Abteilungen, berufliche Bereiche oder Bildungsgänge. Die Schulleitung dokumentiert die Aufgabenverteilung schriftlich (§ 37 ADO). Statt Fachkonferenzen sind Bildungsgangkonferenzen möglich (§ 70 Abs. 2 SchulG). Das Berufliche Gymnasium kennt Bildungsgangleitungen (Anlage D § 3b APO-BK). Für Gefahrstoffe gilt die RISU-BK-NRW (BASS 18-29 Nr. 7, Runderlass vom 27. Juni 2017), denn die RISU-NRW nimmt die Berufskollegs aus. Die Beauftragung ist dort wie an den anderen Schulformen geregelt, verlangt wird eine „fachlich geeignete“ Lehrkraft. Die RISU-BK nennt außerdem die Bestellung von Brandschutzhelfern mit der Zahl nach der ASR A2.2. |
| Förderschule | Die Schulkonferenz kann auf Fachkonferenzen verzichten (§ 70 Abs. 5 SchulG). Der Erlass zu Beratungslehrkräften gilt. |
| Schulen mit Gemeinsamem Lernen | Es gelten die Regeln der jeweiligen Schulform. Der Verzicht auf Fachkonferenzen nach § 70 Abs. 5 SchulG ist auf Grund- und Förderschulen beschränkt. Eine Funktion „Koordination Inklusion“ ist in den untersuchten Quellen nicht geregelt. Wo es sie gibt, ist sie eine Aufgabe aus der Geschäftsverteilung oder dem Schulprogramm. |

Zwei Pflichten erzeugen keine Funktion, aber Arbeit, für die jemand zuständig sein muss: das Schutzkonzept gegen Gewalt und sexuellen Missbrauch (§ 42 Abs. 6 SchulG) und die verbindliche Fortbildungsplanung je Schuljahr (§ 59 Abs. 6 SchulG). Die Verantwortung für Unfallverhütung, Erste Hilfe und Arbeitsschutz liegt bei der Schulleitung selbst (§ 59 Abs. 8 SchulG).

Einige Bezeichnungen sind an Schulen üblich, ohne dass eine Vorschrift die Funktion anordnet. Fortbildungsbeauftragte erwähnt der Fortbildungserlass nur als Rolle, ohne Bestellung und ohne Entlastung. Medienbeauftragte sind in den Digitalisierungsbeauftragten aufgegangen. Lernmittelbeauftragte und eine Ansprechperson für das Schutzkonzept sieht keine Vorschrift vor. Solche Aufgaben stehen im Katalog mit der Herkunft „Organisation“ oder „Schulprogramm“. Die Schwerbehindertenvertretung ist keine Funktion der einzelnen Schule. Für Brandschutzhelfer nennt die Technische Regel für Arbeitsstätten ASR A2.2 in Abschnitt 7.3 einen Anteil von 5 Prozent der Beschäftigten als „in der Regel ausreichend“. Maßgeblich ist die Gefährdungsbeurteilung, und eine feste Frist für die Wiederholung gibt es nicht. Einen Erlass, der das für allgemeinbildende Schulen in NRW in eine Zahl oder eine Zuständigkeit übersetzt, fand die Recherche nicht, und die RISU-NRW verwendet das Wort nicht. Offen ist auch, ob sich der Anteil an einer Schule auf alle Beschäftigten oder nur auf die Lehrkräfte bezieht. Die Belege stehen in `recherche/nachpruefung-brandschutz-risu-strahlenschutz.md`.

Eine amtliche Gesamtübersicht aller Beauftragten an Schulen wurde nicht gefunden. Die Prüfliste ist deshalb ein Anfang und kein Nachweis der Vollständigkeit.

### 7.8 Einführung in Schritten

Am Anfang stehen zwei Klärungen. Die erste betrifft das eigene System. Der Entwurf geht von einer Schule aus, die den SVWS pflegt, die Daten kommen also an. Beim ersten Import bleibt zu prüfen, ob dort auch Funktionen und Anrechnungsstunden gepflegt sind und wie vollständig der Stand des zweiten Halbjahrs ist. Die zweite ist das Gespräch mit dem Lehrerrat und mit der oder dem Datenschutzbeauftragten über die offenen Fragen aus Abschnitt 6.4. Sie ist für die Konzeptphase zurückgestellt. Bis sie nachgeholt ist, läuft das Werkzeug nur mit erfundenen Daten.

Danach folgen vier Schritte, geordnet nach Rechtsgrundlage (Abschnitt 6.4) und praktischem Nutzen im Schuljahreskalender. Die rechtliche Klärung teilt sich dabei in **D1** (Verwaltungsdaten der Klasse 1 – gibt Stufen 1 bis 3 frei) und **D2** (freiwillige Selbstauskunft und Vereinbarungen – gibt Stufe 4 frei): Zuerst kommt **Stufe 1** mit dem Unterrichtsteil der Klasse 1, Fachbilanz, Basis-Kollegium (inkl. Druck-Personenblatt für die stille Kontrolle zu Schuljahresbeginn), Vorschau mit dienstlich bekannten Abgängen und Varianten. Als **Stufe 2** folgt die **Unterrichtsverteilung** (Abschnitt 2.4), da sie Hauptzweck 1 ist, ohne Selbstauskunft auskommt und im Frühjahr ein festes Jahresfenster hat. Danach folgen in **Stufe 3** die Aufgaben außerhalb des Unterrichts samt Geschäftsverteilungsplan, Abgangsvorschau, Ein-Personen-Aufgaben, Fristenliste und Belastungsbilanz. Zuletzt folgen in **Stufe 4** (nach D2 und Abstimmung mit dem Lehrerrat) der ausgelagerte Eingabeteil mit Selbstauskunft sowie die Vereinbarungen.

**Erfolgsprobe.** Bevor die Schulleitung mit dem Werkzeug plant, prüft sie es. Die Lückenprobe gelingt mit erfundenen Daten und kann sofort stattfinden. Die drei anderen Proben brauchen die echten Daten eines abgeschlossenen Schuljahrs, dessen Ergebnis die Schulleitung kennt, und stehen deshalb erst nach der Klärung an. Alle vier kommen mit Daten der Klasse 1 aus.

1. **Summenprobe.** Stimmen Unterrichtsstunden, Anrechnung und Saldo je Lehrkraft mit der abgeschlossenen Unterrichtsverteilung überein? Abweichungen zeigen Fehler im Import, etwa eine doppelt abgezogene Anrechnung.
2. **Lückenprobe.** In einer Variante wird eine Fachschaft oder eine Person mit mehreren Aufgaben entfernt. Fachbilanz, Liste der Ein-Personen-Aufgaben und Abgangsvorschau müssen die Lücke an der richtigen Stelle zeigen.
3. **Rückschau.** Mit dem Datenstand von vor zwei Jahren wird die Vorschau auf das laufende Schuljahr gerechnet. Welche der Lücken, die tatsächlich entstanden sind, hätte sie gezeigt, welche nicht, und welche hätte sie gemeldet, die nie eingetreten sind? Die Probe gelingt nur näherungsweise. Das Werkzeug versioniert die Angaben zur Person nicht, und was die Schule vor zwei Jahren über einen Abgang wusste, muss die Schulleitung aus der Erinnerung einsetzen.
4. **Aufwandsprobe.** Die Zeit für den Aufbau und für den zweiten Import wird gemessen und mit den Schätzungen aus Abschnitt 7.3 verglichen. Gezählt werden auch die Rückfragen und die Fälle, in denen der zweite Import einer geplanten Zeile widerspricht. Muss beim zweiten Durchlauf von Hand nachgetragen werden, was der Import liefern sollte, wird zuerst der Datenaustausch geklärt und der Umfang bis dahin klein gehalten.

Nach dem ersten Jahr folgt die Nutzenfrage: Welche Entscheidung über eine Ausschreibung, eine Übergabe oder eine Fortbildung ist wegen einer Sicht des Werkzeugs anders oder früher gefallen? Findet sich keine, rechtfertigt das Werkzeug seinen Aufwand nicht.

### 7.9 Technische Form

Der Entwurf legt ein Datenmodell fest und kein Programm. Die Form steht dagegen fest: Das Werkzeug wird von Beginn an eine Webanwendung im Verwaltungsnetz der Schule. Eine Tabellenkalkulation als Vorstufe, wie sie die zweite Fassung vorsah, entfällt. Sie hätte weder Zugriffsrechte nach Schutzklassen noch ein Personenblatt noch eine Eingabe für die Fachschaften, und ihre Kopien ließen sich nicht kontrollieren. Auch die Erfolgsprobe aus Abschnitt 7.8 läuft in der Webanwendung.

| Baustein | Festlegung |
| --- | --- |
| Ort und Netzarchitektur | **Geteilte Architektur** (nach dem Muster des externen Notenmanagers des SVWS): Die **Kernanwendung** läuft abgeschirmt im **Verwaltungsnetz** der Schule (Schulleitung, Stellvertretung, Sekretariat). Ein **schlanker Eingabeteil für Lehrkräfte** (eigenes Personenblatt und freiwillige Selbstauskunft) läuft außerhalb des Verwaltungsnetzes und tauscht mit dem Kern ausschließlich schmale, verschlüsselte Pakete aus. Bedient wird beides im Browser, an den Arbeitsplätzen wird nichts installiert. |
| Daten | Eine eigene Datenbank für die Tabellen aus Abschnitt 2 im Verwaltungsnetz. Der SVWS bleibt führend für alles, was er führt. |
| Lesen aus dem SVWS | **Zweistufiger Standardweg (rein lesend):** Ein kleiner **lokaler Extraktor** läuft dort, wo die SVWS-SQLite-Sicherung (`.sqlite` oder `.zip`) entsteht – wahlweise als lokales Kommandozeilenprogramm oder rein lokal im Browser (SQLite-WASM, Datei verlässt den Arbeitsplatz nicht) –, liest `Credentials` und `Benutzer` nie, behält amtliche Ermäßigungs-/Abwesenheitsgründe im Extraktor, aggregiert Schülerdaten sofort auf Gruppen- und Jahrgangszahlen und erzeugt ein schmales Importpaket; nur dieses Paket wird in Fachwerk eingelesen (Einzelheiten in `svws-import-export.md`). Das funktioniert auch hinter Citrix oder in einem kommunalen Rechenzentrum. Zwei bis drei Importe pro Schuljahr genügen. **Perspektivisch:** Direkter Lesezugriff über die dokumentierte REST-Schnittstelle mit einem eigenen Benutzer („Lehrerdaten ansehen“ und „Unterrichtsverteilung ansehen“), wo die Infrastruktur dies zulässt. |
| Ausgabe / Rückweg in den SVWS und Untis | **Ausdrücklich ausgeschlossen:** Rückspielen einer geänderten SQLite-Sicherung in den SVWS (würde das gesamte Schulschema überschreiben). **Weg 1 – einziger sicherer Rückweg in die SVWS-Verwaltungsdaten (ohne API):** Strukturierte Übergabeliste in SVWS-Pflegereihenfolge (Klassenleitungen → Kurse/Kurslehrkräfte → Klassenverband-Fächer) kombiniert mit einem automatischen **Rückkontroll-Import** gegen den entschiedenen Plan *(offener Prüf- und Verbesserungspunkt für ein späteres Review)*. **Weg 2 – Übergabe an die Stundenplanung (Untis):** Export als `GPU002.txt` spart Abtippen in Untis; der spätere `GPU001.txt`-Import im SVWS legt jedoch nur einen inaktiven **Stundenplan** an und ändert weder Kurse noch Kurs- oder Fachlehrkräfte. **Perspektivisch:** Gezieltes Schreiben über die SVWS-REST-API (`PATCH /kurse/{id}`, `PATCH /schueler/leistungsdaten/{id}`) oder – nach Prüfung – SchILD-3-Schnittstelle (`Kurse.dat`). |
| Stundenplanprogramm | Der SVWS tauscht mit Untis Textdateien aus (u. a. `GPU003`/`GPU004` exportieren, `GPU001` als Stundenplan importieren), kann aber `GPU002.txt` selbst nur exportieren, nicht importieren. Ob Untis eine direkt aus Fachwerk erzeugte `GPU002.txt` ohne Nacharbeit einliest, ist am eigenen System zu prüfen. |
| Anmeldung und Rollen | **Anmeldung (getrennt von der Netz-Erreichbarkeit):** Über eine **offene OpenID-Connect-Schnittstelle (OIDC)** (z. B. Keycloak, erweiterbar um Logineo NRW, IServ, Entra ID) sowie im Kern zusätzlich über eine **lokale Anmeldung mit 2FA (TOTP)** für Schulen ohne eigenen OIDC-Server im Verwaltungsnetz (umgesetzt über Better Auth mit Drizzle-/SQLite-Anbindung). Schulleitung und Stellvertretung arbeiten im Kern (Verwaltungsnetz), das Sekretariat trägt dort Nachweise ein. Jede Lehrkraft meldet sich per OIDC am ausgelagerten Eingabeteil an, sieht dort ihr Personenblatt und pflegt ihre Wünsche. Fachschaften benötigen im Standardbetrieb kein eigenes Schreibrecht, da ihre Vorschläge über Vorlagen eingeholt und von der Schulleitung erfasst bzw. eingelesen werden. Die fachlichen Rollen ergeben sich aus `person` und `einsatz` und werden nicht doppelt gepflegt. |
| Schulform | Ausgangspunkt ist ein Gymnasium. Was von der Schulform abhängt, steht in Katalogen und Einstellungen und nicht im Programm: die Stufen, die Stundentafel, die Kursarten, die Werte der Klassenbildung, die Sätze der Anrechnungsstunden, die Prüfliste der Funktionen und die Bezeichnung der Konferenz (Fachkonferenz oder Bildungsgangkonferenz). Die Pflichtstundenzahl kommt je Person aus dem SVWS. |
| Betrieb | Offen ist, wer Kern (Verwaltungsnetz) und ausgelagerten Eingabeteil betreibt, sichert und aktualisiert (Schulträger oder Schule). Beim Standardweg über den lokalen SQLite-Extraktor ist keine Netzfreigabe zum SVWS-Server erforderlich. |

**Zugang der Lehrkräfte (Netzarchitektur und Anmeldung getrennt gedacht).** Lehrkräfte erreichen das abgeschirmte Verwaltungsnetz im Schulalltag in der Regel nicht direkt – daran ändert auch OIDC allein nichts, denn OIDC regelt nur *wer* sich anmeldet, nicht *wie* die Anwendung im Netz erreichbar ist. Da Fachschaftsvorschläge über strukturierte Formulare eingeholt und von der Schulleitung eingelesen werden, betrifft der Online-Zugang für Lehrkräfte ausschließlich das eigene Personenblatt und die freiwillige Selbstauskunft (Wünsche). **Festgelegte Architektur:** Der **Kern** mit allen Planungs- und Verwaltungsdaten bleibt abgeschirmt im **Verwaltungsnetz**; für Lehrkräfte läuft außerhalb ein **schlanker Eingabeteil** nach dem Muster des externen Notenmanagers des SVWS, an dem sich Lehrkräfte per **erweiterbarer OIDC-Anbindung** (z. B. Keycloak, offen für weitere Provider) anmelden. Der Abgleich zwischen Kern und Eingabeteil läuft über schmale, verschlüsselte Datenpakete, die nur die für Personenblatt und Selbstauskunft nötigen Felder enthalten. Für Schulen ohne externen Eingabeteil bleibt alternativ der Zugriff an Arbeitsplätzen im Verwaltungsnetz; Papierzettel für individuelle Wünsche sind dagegen nur ein Notbehelf, weil sie die Schutzregeln der Klasse 2 (ausschließliche Eingabe und eigene Sichtbarkeitswahl durch die Lehrkraft) aufheben.

**Verhältnis zum SVWS.** Die Erweiterung des SVWS selbst bleibt als späterer Weg offen. Der Quelltext ist offen, aber eine eigene Abspaltung müsste jede neue Version nachziehen, und über die Aufnahme in das offizielle Programm entscheidet das Ministerium. Eine Rückmeldung an das SVWS-Projekt lohnt unabhängig davon: Soll je Aufgabe, Vorschau, Abgangsvorschau und die Beteiligung der Fachschaften wären naheliegende Erweiterungen des Moduls Unterrichtsverteilung und kämen dann allen Schulen zugute.

## 8. Was bewusst fehlt

- **Gespeicherte Einstufungen der Kompetenzmatrix und jede kollegiumsweite Kompetenzübersicht.** Begründung in Abschnitt 6.1.
- **Inhalte aus Probezeit und dienstlicher Beurteilung.** Unterrichtsbesuche, Beurteilungsentwürfe und Leistungsberichte haben ein eigenes Verfahren. Das Personenblatt kann der Lehrkraft und der Schulleitung als Tatsachengrundlage dienen (prägende Aufgaben, Fortbildungen), mehr nicht.
- **Gründe für Ermäßigungen und Abwesenheiten, Krankheitstage, familiäre Umstände.** Für die Planung genügen die Stundenzahl und das Datum, bis zu dem sie gilt (`gilt_bis`).
- **Stundenplandetails.** Räume, Zeiten und die eigentliche Blockung bleiben im Stundenplanprogramm oder im SVWS. Lerngruppen führt das Werkzeug für die Unterrichtsverteilung (Abschnitt 2.4), bei Bedarf mit einem unverbindlichen Schienen-Hinweis zur Doppelbelegungsprüfung. Auf der Summenebene (Fachbilanz) zeigt es eine Lücke in einer einzelnen Lerngruppe nicht, solange das Fach in der Stufe insgesamt versorgt ist – das übernimmt erst die Lerngruppenebene.
- **Belastungspunkte je Aufgabe.** Eine Gewichtung wie „gering, mittel, hoch“ sähe nach einer Messung aus, wäre aber eine Setzung, über die das Kollegium streiten würde. Die Belastungsbilanz zählt Aufgaben und Anrechnungsstunden und gibt damit einen Anlass zum Nachfragen.
- **Rückmeldung, ob Unterricht tatsächlich stattfand.** Vertretung und Ausfall stehen im Vertretungsplan. Das Werkzeug sagt nur, ob eine Aufgabe planmäßig besetzt ist.
- **Kontaktdaten, Besoldungs- und Bankdaten.** Sie haben mit der Planung nichts zu tun und bleiben in der Schulverwaltungssoftware.
- **Lange Freitextfelder über Personen.** In Personen-Freitext sammeln sich Wertungen und veraltete Bemerkungen. „Besondere Kenntnisse“ werden als Einträge im Qualifikationskatalog mit dem Nachweis „Selbstauskunft“ geführt. Das Feld `aufgabe.aufgabenbeschreibung` beschreibt ausschließlich sachliche Stellen- und Funktionsinhalte (insbesondere für Funktionsstellen nach BASS 21-02 Nr. 5 und Nr. 7) und niemals Personen.
- **Etiketten für Berufsphasen.** Die Jahre an der Schule und das Abgangsdatum lassen sich berechnen. Eine wertende Markierung an einer Person, etwa „stagniert“, wäre dieselbe Etikettierung wie eine gespeicherte Einstufung.
- **Automatische Vorschläge für die Besetzung.** Die Auswahl bleibt eine Führungsentscheidung, die im Gespräch fällt. Auch die Unterrichtsverteilung rechnet das Werkzeug nicht aus. Es sammelt Wünsche und Vorschläge und zeigt, wo sie nicht aufgehen. Dasselbe gilt für Ausschreibungen und für die Verteilung der Aufgaben außerhalb des Unterrichts: Das Werkzeug liefert die Übersicht, die Entscheidung trifft die Schulleitung.
- **Wünsche und Vereinbarungen für nichtlehrendes Personal.** Diese Beschäftigten werden mit Aufgaben und Verfügbarkeit aufgenommen, damit das Gesamtsystem sichtbar wird. Für viele von ihnen ist aber der Schulträger oder ein freier Träger Arbeitgeber. Die Schulleitung hat ihnen gegenüber ein eingeschränktes Weisungsrecht (Abschnitt 6.4), und Personalentwicklung ist dort nicht ihre Sache.

## 9. Schwächen dieses Entwurfs

Das Werkzeug sieht nur, was im Katalog steht. Belastung durch schwierige Lerngruppen, viele Korrekturen oder stille Beziehungsarbeit erscheint nicht, und die Belastungsbilanz darf deshalb nicht als Wahrheit über die Belastung gelesen werden. Die Vorschau schreibt den heutigen Einsatz fort und rückt das Jahrgangsgerüst schematisch weiter. Sie ist damit eine grobe Rechnung, und für die Oberstufe und für neue Eingangsjahrgänge beruht sie auf Schätzungen. Umschichtungen zwischen Fächern findet sie nicht selbst, die Schulleitung muss sie als Variante anlegen und prüfen. Varianten verlangen außerdem Disziplin: Wer sie nach der Entscheidung nicht löscht, hat bald mehrere Stände und weiß nicht mehr, welcher gilt. Über die Qualität des Unterrichts sagt das Werkzeug nichts aus, und das soll es auch nicht. Schließlich verschiebt der Verzicht auf gespeicherte Einschätzungen Arbeit in das Gespräch und in das Gedächtnis der Schulleitung. Das ist gewollt, es macht das Werkzeug aber an einer Stelle bewusst unvollständig. Die Entlastung durch den Import hängt davon ab, wie sorgfältig die Schule ihre Daten im SVWS pflegt, besonders im zweiten Halbjahr, für das es keine amtliche Erhebung gibt. Das Modul Unterrichtsverteilung des SVWS ist noch nicht fertig, und solange müssen die Stundentafel und das Soll für Kurse von Hand eingetragen werden. Auch die Stunden an einer anderen Schule und die Beschäftigten anderer Arbeitgeber kommen von Hand. Für nichtlehrendes Personal zeigt das Werkzeug nur, wer welche Aufgabe trägt und wann ein Vertrag endet. Eine Arbeitszeitplanung für diese Gruppen ist es nicht. Auf der reinen Summenebene (Fachbilanz) zeigt das Werkzeug nicht, ob jede einzelne Lerngruppe eine Lehrkraft hat; das leistet erst die Lerngruppenebene der Unterrichtsverteilung. Diese Ebene wiederum macht das Werkzeug größer und verlangt im Standardbetrieb über SQLite-Sicherungen einen Export bzw. eine Übertragung der entschiedenen Verteilung in die führende Schulverwaltung oder das Stundenplanprogramm. Der Fachrahmen bleibt optional, um die Selbstständigkeit der Fachschaften nicht unnötig einzuschränken; umgekehrt verlagert der Verzicht auf einen Vorab-Rahmen einen Teil des Abgleichs in die Entscheidungsphase der Schulleitung. Fachwerk prüft zwar Stundensummen, Lehrbefähigungen, Epochen und optionale Schienen, ersetzt aber keine Stundenplanprüfung: Manche rechnerisch aufgehenden Verteilungen scheitern in der Praxis an ungünstigen Freistunden, an rechtlich gesicherten freien Tagen bei Teilzeit oder an einer zu hohen Zahl von Korrekturgruppen und verlangen Rückkopplung mit dem Stundenplanprogramm. Das Fachpotenzial belegt einen Einstellungsbedarf, wenn es unter dem Soll liegt. Liegt es darüber, kann die Verteilung trotzdem an Teilzeit, am Stundenplan oder am Bedarf der anderen Fächer scheitern. Die Aufwände in Abschnitt 7.3 sind geschätzt und nicht gemessen. Offen ist schließlich die rechtliche Zulässigkeit einzelner Felder und Verknüpfungen (Abschnitt 6.4). Sie ist vor jedem Einsatz mit echten Daten zu klären. Die Hochrechnung bei geänderter Zügigkeit bleibt trotz additiver externer Zugänge und Ganzkurs-Korridor die gröbste Rechnung des Entwurfs: Sie überträgt das bisherige Wahlverhalten auf künftige Jahrgänge und bildet in der Sekundarstufe I keine Klassen neu.

## 10. Herkunft dieses Entwurfs

Vier Agenten haben die Frage, wie sich die drei Werkzeuge zu einem Gesamtwerkzeug verbinden lassen, unabhängig voneinander bearbeitet (Gemini 4 Neon, Gemini 4 Carbon, Claude Fable 5.2, GPT-6.3 Astra). Alle vier stellen die Aufgabe in die Mitte, hängen das Soll an die Aufgabe, erzeugen Tableau und Portfolio als Sichten und speichern die Einstufungen der Kompetenzmatrix nicht dauerhaft. Dieser Hauptentwurf übernimmt das Schema von Fable und ergänzt es.

| Ergänzung | Stammt aus | Stelle im Entwurf |
| --- | --- | --- |
| Planstände und Varianten, um Umbesetzungen durchzuspielen | Astra | 2.2, Abfrage 4 |
| Halbjahr statt Schuljahr als Zeiteinheit | Carbon, Astra | 2.1, 2.2 |
| Fachpotenzial, um Verteilungsproblem und Einstellungsbedarf zu trennen | Carbon | Abfrage 1 und 2 |
| Neutraler Planungshinweis aus Vereinbarung und Probezeit | Carbon | 2.2, 6.2 |
| Sicherheit des Abgangsdatums (rechnerisch, angekündigt, feststehend) | angeregt durch Astra | 2.2, Abfrage 2 |
| Anrechnungskontingent der Schule und Anrechnungsbilanz | Carbon | 2.2, 5 |
| Fundstellen zur Rechtslage in NRW | Astra; am Wortlaut nachgelesen und an einzelnen Stellen berichtigt | 6.4 |
| Anbindung an den SVWS, führende Quelle je Aufgabe, Aufgaben von Hand | Datenbankschema des SVWS-Servers | 2.2, 7.2, 7.7 |
| Jahreskalender, Turnus von Selbstauskunft und Gesprächen | Recherche vom 16. Dezember 2026 | 7.4 bis 7.6 |
| Besetzungsweg und Fundstelle je Aufgabe, rechtliche Prüfliste der Funktionen | Recherche vom 16. Dezember 2026 | 2.2, 7.7 |
| Erfolgsprobe an einem abgeschlossenen Schuljahr | Astra, um Rückschau und Nutzenfrage erweitert | 7.8 |
| Kapazität bei Abordnung, im Vorbereitungsdienst und für nichtlehrendes Personal | Durchsicht des Entwurfs, Schlüsselkataloge des SVWS | 2.2, Randfälle in Abschnitt 3 |
| Jahrgangsgerüst und Stundentafel, Sicherheit des künftigen Solls | Durchsicht des Entwurfs | 2.2, Abfrage 2, 5 |
| Webanwendung im Verwaltungsnetz als feste Form, Offenheit für andere Schulformen | Rahmenvorgabe; Schnittstellen am Quelltext des SVWS-Servers geprüft | 7.9 |
| Lerngruppen, Einsatzwünsche, Fachrahmen, Vorschlag der Fachschaft, Abgleich | Rahmenvorgabe aus der Schulpraxis. Die Ebene der Lerngruppe hatte Astra vorgeschlagen, sie war zunächst nicht übernommen worden. | 2.4, Abfrage 5 |
| Trennung von unbesetzten und fachfremden Stunden, zweite Variante im Beispiel, Fachpotenzial nur als erste Unterscheidung | unabhängige Kritik von Astra am fertigen Entwurf, nachgerechnet | Abfragen 1, 2 und 4 |
| Kapazität mit Zeitraum, Mehrleistung, importierte und geplante Zeilen, Soll je Rolle, Doppelbesetzung, Art der Anerkennung einer Lehrbefähigung | Kritik von Astra, am Quelltext des SVWS-Servers nachgeprüft | 2.2, 7.2 |
| Sichten „Offene Punkte“ und „Wechsel im Halbjahr“, Gesprächsblatt mit zwei Handlungsfeldern | Kritik von Astra | 3, 4 |
| Zweckspalten der Anlage 1 VO-DV II, Zweck der Schulaufsicht in Anlage 3, Zuständigkeit der Vertretung | Kritik von Astra, an den amtlichen Seiten nachgelesen | 6.4 |
| Klärung mit Lehrerrat und Datenschutzbeauftragten vor dem ersten Schritt, erste Probe mit erfundenen Daten, Aufwände als ungemessen gekennzeichnet | Kritik von Astra | 7.3, 7.8 |
| Übersicht der acht Ziele mit Rang; das Werkzeug gibt Übersicht und entscheidet nicht | Rahmenvorgabe | „Wozu das Werkzeug dient“, 4, 8 |
| Eingangsprognose, Übergangsfaktor und Hochrechnung der Kurse bei geänderter Zügigkeit | Rahmenvorgabe; die Ausgestaltung ist nachgerechnet | 2.2, 5, Abfrage 6 |
| Trennung von Halbjahres-Planstand und Mehrjahres-Prognoseszenario, vollständige Varianten-Kopie, SVWS-SQLite-Sicherung als Standard-Importweg, Katalog `fach`, `fachschaftsstatus`, `wunsch.fach_id` und Schema-Bereinigung | Gegenlesen und unabhängige Kritik der dritten Fassung (Gemini 4 Neon) sowie Rahmenvorgabe zur SVWS-Anbindung | 2.1, 2.2, 2.4, 5, 7.2, 7.9 |
| Praxisfälle der Unterrichtsverteilung (Fachrahmen-Toleranz/Stufe, Klassenleitungen im Abgleich, Epochen-Jahrespaar, Kooperationskurse, optionaler Schienen-Hinweis, Formular-Import ohne Fachschafts-Schreibrecht), verfeinerte Zügigkeits-Hochrechnung (`uebergangsannahme`, Ganzkurs-Korridor) und eigenes SVWS-kompatibles UV-Modell mit austauschbarem Adapter | Kritik der dritten Fassung (Gemini 4 Neon) und Entscheidungen des Auftraggebers (4. Fassung) | 2.1, 2.2, 2.4, Abfrage 6, 4, 5, 6.2, 7.2, 7.3, 7.9 |
| Standardbetrieb ohne Vorab-Fachrahmen, vorbelegte Lerngruppen (`Vorbelegung der Schulleitung`), getrennte Selbstauskunft, Keycloak-Zugangsweg (B1) sowie Einordnung von UV-Aufwand, Korrekturgruppen und Stundenplan-Rückkopplung (Teilzeit/Freistunden) | Praxisabgleich (A3) und Entscheidungen des Auftraggebers | 2.4, 7.3, 7.5, 7.9, 9 |
| Direkte GVP-Erzeugung aus dem Aufgabenkatalog (`gvp_bereich`, `aufgabenbeschreibung`, zwei Ausgabeprofile Kollegium vs. Schulleitung/Schulaufsicht) | Entscheidung des Auftraggebers | 2.2, 4, 7.1, 8, `ui-ux-konzept.md` |
| GVP-Praxisprüfung (A4) und Wortlautprüfung BASS 21-02 Nr. 5 und Nr. 7: `funktionsart`, `uebergeordnete_aufgabe_id`, `bedarf.besetzungsstatus`, drei synchrone GVP-Ausgaben sowie Abgrenzung von Ziel 6 gegen operatives Termincontrolling | Prüfung am Wortlaut (BASS 21-02 Nr. 5/7) und verallgemeinerte GVP-Praxiserkenntnisse | „Wozu das Werkzeug dient“, 2.2, 7.1, 7.7, `ui-ux-konzept.md` |
| Bereinigung vor B5: geteilte Netzarchitektur (Kern im Verwaltungsnetz + OIDC-Eingabeteil), zweistufiger SVWS-Import über lokalen Extraktor, korrigierter SVWS-Rückweg (Übergabeliste + Rückkontroll-Import vs. Untis-Stundenplanung), Schuljahres-Zeitachse (`lerngruppe.gilt_in`, Unterrichts-`einsatz` als Sicht, `zeilenart` in `zuteilung`/`bedarf`, `einsatz_id`), vollständige Minder-/Mehrleistungs-Regeln, BASS-Präzisierung (ohne Ziffer 3 und ohne Besoldungsgruppen) und Selbstbezüge im Diagramm | Unabhängiges Gesamt-Review vor B5 (Claude Opus 5.5) und Entscheidungen des Auftraggebers | 2.1, 2.2, 2.4, Abfrage 6, 4, 7.1, 7.2, 7.7, 7.9, `svws-import-export.md`, `ui-ux-konzept.md`, `musterschule/` |
| Umsetzungsplan (B5): 3-Bausteine-Architektur, Technik-Stack-Empfehlung, maschinenlesbare Schemabeschreibung inkl. externer Schlüssel und Ziel-6-Tabellen, verbindlicher Algorithmus Ganzkurs-Korridor, Ausbaustufen 0–4, Querschnittsthemen, Hosting-Optionen und Code-Lizenzvorschlag | Ausarbeitung Roadmap B5 (Gemini 4 Neon) | `umsetzungsplan.md`, `ROADMAP.md`, `README.md` |
| Schärfung vor Stufe 0 (Dreier-Diskussion): `zuteilung` mit `gilt_ab`/`gilt_bis`, Platzhalter-Lehrkräfte (`ist_platzhalter`), Delta-Varianten am Schuljahr, UV-Ebenen als Überlagerung, 6 UV-Schritte inkl. „Ausgangslage“, `aufgabe.gvp_sortierung`, UV vor Aufgaben/GVP samt Teilung D1/D2, dünner Durchstich in Stufe 0, browserfähiger SQLite-WASM-Extraktor, Better Auth statt Auth.js, überarbeitetes UV-Bedienmodell (Lerngruppen-Schublade, Klassen × Fächer + Kursliste + Lehrkräfteliste) und bereinigte Musterschule | Dreier-Diskussion vor Stufe 0 (Claude Fable 5.2, GPT-6.3 Astra, Gemini 4 Neon) und Entscheidungen des Auftraggebers | 2.1, 2.2, 2.4, 4, 7.8, 7.9, `umsetzungsplan.md`, `ui-ux-konzept.md`, `svws-import-export.md`, `musterschule/` |

Nicht übernommen wurden:

- **Rückmeldung über tatsächlich erteilten Unterricht (Astra).** Der Pflegeaufwand ist hoch, und die Daten liegen im Vertretungsplan.
- **Eine eigene, befristete Tabelle für die Einstufungen der Kompetenzmatrix (Neon, Carbon als Alternative).** Begründung in Abschnitt 6.1.
- **Aufgabentyp „Handlungsfeld“ für Probezeit- und Beurteilungsgespräche (Neon, Carbon).** Diese Gespräche haben ein eigenes Verfahren.
- **Belastungsgewicht je Aufgabe (Neon, Carbon).** Begründung in Abschnitt 8.

Aus der Kritik von Astra wurden nicht übernommen:

- **Bedarfsanteile je Jahrgang und Unterrichtsform als eigene Zeilen.** Das Feld `berechnung` hält die Rechnung als Text fest. Eine strukturierte Fassung lohnt erst, wenn das Modul Unterrichtsverteilung die Lerngruppen liefert.
- **Eine eigene Zuordnungstabelle, damit eine Aufgabe mehreren Zielen des Schulprogramms dienen kann.** Eine Aufgabe verweist auf höchstens ein Ziel. Für die Sicht „Schulprogramm-Deckung“ genügt das.
- **Gremium, Mandat, Ersatzmitglied, Zustimmung und Bestellung als eigene Felder.** Der Entwurf führt den Besetzungsweg, Beginn und Ende. Alles Weitere steht in der Fundstelle und im Protokoll des Gremiums.
- **Die Prüfliste als Datenstruktur mit Geltungsbereich, Auslöser und Mitwirkung je Zeile.** Sie bleibt eine Liste, die einmal im Jahr von Hand durchgegangen wird.
- **Ein benannter Zweck je Feld und getrennte Daten für Import, Gültigkeit und letzte Bestätigung.** Jede Zeile trägt Quelle und Stand. Die Zuordnung der Felder zu Zwecken gehört in das Verzeichnis der Verarbeitungstätigkeiten, das vor einer Einführung ohnehin zu schreiben ist.
- **Die Stundenplantabellen des SVWS als Quelle für Teamunterricht.** Ob sie dafür taugen, ließ auch die Kritik offen.
- **Zwei schulprogrammbezogene Zusatzanforderungen für die Ausschreibung.** Sie sind eine inhaltliche Entscheidung der Schule und gehören nicht zum Datenmodell.
