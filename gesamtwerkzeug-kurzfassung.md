# Fachwerk – Gesamtwerkzeug Personal: Kurzfassung

Stand 17. Dezember 2026. Die ausführliche Fassung mit Datenmodell, Rechnung und Fundstellen steht in `gesamtwerkzeug-hauptentwurf.md`.

## Die Idee

Fachwerk verfolgt zwei gleichrangige Hauptzwecke: **die jährliche Unterrichtsverteilung** zusammen mit den Fachschaften und **die mittel- und langfristige Personalplanung** über mehrere Jahre. Ausgangspunkt sind drei Werkzeuge der Personalplanung an Schulen – Personaltableau, Portfolio und Kompetenzmatrix –, die dieselbe Sache aus drei Richtungen beschreiben, nämlich das Verhältnis einer Person zu einer Aufgabe:

| Werkzeug | Aussage über Person und Aufgabe |
| --- | --- |
| Personaltableau | **darf** (Lehrbefähigung, Stundenumfang) |
| Portfolio | **tut** und **will** (Einsatz, Wunsch) |
| Kompetenzmatrix | **steht wie** (Kompetenz, Engagement) |

In allen dreien fehlt die Aufgabe als eigener Gegenstand und damit das Soll. Fachwerk stellt deshalb einen Aufgabenkatalog der Schule in die Mitte – Unterricht je Fach und Stufe (samt den einzelnen Lerngruppen für die Unterrichtsverteilung), Funktionen, Beauftragungen und Vorhaben aus dem Schulprogramm. An jeder Aufgabe hängen der Bedarf aus Stundentafel oder Schulprogramm und die Personen, die sie tragen, tragen dürfen oder tragen möchten. Tableau, Portfolio und Geschäftsverteilungsplan (in drei synchronen Ausgaben) werden daraus erzeugt und nicht mehr doppelt gepflegt. Stammdaten und Unterrichtseinsatz kommen zweistufig und rein lesend über einen lokalen Extraktor aus der SVWS-SQLite-Sicherung (ohne Schüler-Einzeldaten; perspektivisch über die REST-API). Der Kern läuft abgeschirmt im Verwaltungsnetz, während Lehrkräfte ihr Personenblatt und freiwillige Wünsche über einen ausgelagerten Eingabeteil mit OIDC erreichen. Fachwerk gibt der Schulleitung Übersicht und trifft keine Entscheidung.

## Ein Beispiel

Eine Chemielehrkraft geht in zwei Jahren in den Ruhestand. Das Tableau meldet drei Lehrkräfte mit Chemie und 76,5 Pflichtstunden bei 46 Stunden Bedarf, also reichlich. Das Gesamtwerkzeug zeigt mehr:

- Vier Stunden Chemie werden schon heute fachfremd erteilt. Ein Tausch von vier Stunden zwischen zwei Lehrkräften behebt das, ohne dass sich ein anderes Fach oder ein Stundensaldo ändert. Solche Tausche rechnet das Werkzeug vorab als Variante durch.
- Nach dem Abgang sind 20 Stunden unbesetzt, darunter beide Leistungskurse, und vier weitere werden fachfremd erteilt. Vier der 20 entstehen, weil zwei breitere Jahrgänge aufrücken.
- Die Gefahrstoffbeauftragung hängt an dieser einen Person. Niemand sonst hat die Fachkunde.
- Für die Wettbewerbsbetreuung gibt es zwei Interessierte im Haus.

Damit liegt auf dem Tisch, was eine Ausschreibung im Fach Chemie abdecken muss: annähernd eine volle Stelle im Fach, Oberstufe mit Leistungskurs und die Bereitschaft, die Fachkunde Gefahrstoffe zu erwerben. Die Wettbewerbsbetreuung muss nicht hinein, weil sie intern besetzbar ist. Das hält den Bewerberkreis im Mangelfach offen. Rechnet man weiter, zeigt sich auch, was der Wechsel von drei auf vier Eingangsklassen bedeutet: Bis die breiten Jahrgänge in der Oberstufe ankommen, braucht allein Chemie rund 15 Stunden mehr.

## Unterrichtsverteilung mit den Fachschaften

Die Schulleitung gibt je Fach eine strukturierte Vorlage mit den zu belegenden Lerngruppen aus (einzelne Gruppen können für Kontinuität bereits vorbelegt sein; ein Fachrahmen je Lehrkraft ist optional und im Standard leer). Jede Fachschaft einigt sich im Formular auf ihren Vorschlag; die Schulleitung liest die Formulare ein (die Fachschaften benötigen kein eigenes Schreibrecht). Das Werkzeug legt die Vorschläge aller Fächer übereinander und zeigt, wo sie nicht aufgehen: offene Lerngruppen, Lehrkräfte über oder unter ihrem Stundensoll, Unterricht ohne Lehrbefähigung, Schienen- oder Epochenkonflikte. Die Entscheidung bleibt bei der Schulleitung.

## Was bewusst nicht gespeichert wird

Die Einstufungen der Kompetenzmatrix kommen nicht in den Datenbestand. Eine Einschätzung gilt für einen Moment und für eine Aufgabe, und in einer Tabelle wird daraus ein Etikett an der Person. Gespeichert wird nur, was Schulleitung und Lehrkraft gemeinsam vereinbaren. Die Matrix bleibt das Raster für die Vorbereitung des Gesprächs.

## Chancen und Risiken

| Chancen | Risiken und Grenzen |
| --- | --- |
| Zeigt die tatsächliche Fachversorgung einschließlich fachfremdem Unterricht | Der Aufgabenkatalog muss erst aufgebaut werden (geschätzt zwei bis drei Arbeitstage) |
| Lücken der nächsten zwei bis fünf Jahre werden früh sichtbar | Nur so gut wie die Datenpflege in SchILD, besonders im zweiten Halbjahr |
| Aufgaben, die an einer einzigen Person hängen, fallen auf | Rechtlich offen: Die VO-DV II nennt weder Vereinbarungen noch Wünsche zu Sonderaufgaben, und Personalentwicklungsplanung ist dort ein Zweck der Schulaufsicht |
| Wünsche der Lehrkräfte treffen auf offenen Bedarf | Ohne Lehrerrat und Datenschutzbeauftragte nicht einführbar |
| Die Grundlagen für eine Ausschreibung liegen als Daten vor | Sorge vor Durchleuchtung und vor Neid wegen offen ausgewiesener Anrechnungsstunden |
| Umbesetzungen lassen sich vorab als Variante durchrechnen | Belastung, die nicht im Katalog steht, bleibt unsichtbar |
| Ein Bestand statt dreier Listen | Die Vorschau ist eine grobe Rechnung und kann genauer wirken, als sie ist |
| Fachschaften verteilen selbst, und Widersprüche zwischen den Fächern fallen sofort auf | Lehrkräfte erreichen eine Seite im Verwaltungsnetz nicht ohne Weiteres |

## Vor einer Einführung

1. Lehrerrat und Datenschutzbeauftragte an Feldern, Sichten und Löschfristen beteiligen, bevor echte Daten verwendet werden.
2. Das Werkzeug zuerst mit erfundenen Daten prüfen (fällt eine absichtlich entfernte Fachschaft auf?) und nach der Klärung an einem abgeschlossenen Schuljahr (stimmen die Summen?).
3. In Schritten einführen: erst der Unterricht, dann die Aufgaben außerhalb des Unterrichts, dann die freiwillige Selbstauskunft, zuletzt die Vereinbarungen.
