# Fachwerk

Fachwerk ist der Plan für ein Werkzeug, mit dem die Leitung einer Schule in Nordrhein-Westfalen ihr Personal plant.

**Das Werkzeug selbst gibt es noch nicht.** Hier liegt bisher nur der Plan: was das Werkzeug können soll, mit welchen Daten es arbeitet und wo seine Grenzen liegen. Es gibt kein Programm, das man herunterladen oder ausprobieren könnte.

Der Name verbindet Fach und Werkzeug. Ein Fachwerk ist außerdem ein Tragwerk aus Balken, an dem man sieht, welcher Balken welche Last trägt und was geschieht, wenn einer fehlt.

## Worum es geht

Eine Schulleitung muss ständig Fragen beantworten wie diese:

- Wer trägt an unserer Schule welche Aufgabe, vom Unterricht bis zur Sammlungsleitung?
- In welchem Fach fehlen uns in zwei Jahren Stunden, wenn jemand in den Ruhestand geht?
- Welche Aufgabe hängt an einer einzigen Person?
- Wer möchte eine Aufgabe übernehmen oder abgeben?
- Was ändert sich, wenn zwei Lehrkräfte Lerngruppen tauschen?

Die Angaben dafür liegen heute meist in mehreren Listen, die nebeneinander gepflegt werden: eine Übersicht des Kollegiums mit Fächern und Stunden, Aufzeichnungen über Einsätze und Wünsche der einzelnen Lehrkräfte und der Geschäftsverteilungsplan. Keine dieser Listen sagt, wie viel von einer Aufgabe die Schule eigentlich braucht. Deshalb lässt sich an ihnen nicht ablesen, wo etwas fehlt.

## Die Idee

Fachwerk stellt die Aufgaben der Schule in die Mitte und nicht die Personen. In einem Aufgabenkatalog steht alles, was an der Schule zu tun ist: der Unterricht in jedem Fach und jeder Stufe, die Funktionen, die Beauftragungen, die Vorhaben aus dem Schulprogramm. Zu jeder Aufgabe gehört, wie viel davon gebraucht wird und wer sie trägt, tragen darf oder tragen möchte.

Daraus ergibt sich von selbst, wo Bedarf und Besetzung nicht zusammenpassen, heute und in den kommenden Jahren. Eine Umbesetzung lässt sich vorab als Variante durchrechnen, bevor sie gilt.

## Ein Beispiel

Eine Chemielehrkraft geht in zwei Jahren in den Ruhestand. Die Übersicht des Kollegiums zeigt drei Lehrkräfte mit dem Fach Chemie und zusammen deutlich mehr Stunden, als Chemie braucht. Das sieht nach reichlich aus. Der Blick von den Aufgaben her zeigt mehr:

- Schon heute werden vier Stunden Chemie von jemandem ohne Lehrbefähigung für das Fach erteilt.
- Nach dem Abgang sind 20 Stunden unbesetzt, darunter beide Leistungskurse.
- Die Gefahrstoffbeauftragung hängt an genau dieser Person. Niemand sonst hat die Fachkunde.
- Für die Betreuung eines Wettbewerbs gibt es dagegen zwei Interessierte im Haus.

Damit weiß die Schulleitung zwei Jahre vorher, was in einer Stellenausschreibung stehen muss und was sich im Haus lösen lässt. Das Beispiel ist erfunden und im Hauptentwurf vollständig durchgerechnet.

## Was es gibt und was nicht

| Das gibt es | Das gibt es noch nicht |
| --- | --- |
| Den Plan als Text, in einer kurzen und einer ausführlichen Fassung | Ein Programm oder eine Website |
| Eine Beschreibung, welche Angaben das Werkzeug braucht und wie sie zusammenhängen | Einen Probelauf mit den Daten einer Schule |
| Ein durchgerechnetes Beispiel mit erfundenen Personen | Eine Klärung von Datenschutz und Mitbestimmung |
| Recherchen zu Rechtsgrundlagen, Terminen im Schuljahr und zur Schulverwaltungssoftware | Gemessene Zahlen zum Aufwand, bisher ist alles geschätzt |

## Wie das Werkzeug einmal aussehen soll

Auch das ist Plan und nicht gebaut.

Fachwerk soll eine Website werden, die nur im Verwaltungsnetz der Schule erreichbar ist, also in dem abgeschirmten Netz, in dem auch die Schulverwaltungssoftware läuft. Aus dem Internet wäre sie nicht zu sehen.

Namen, Fächer, Stundenumfang und Unterrichtseinsatz sollen nicht doppelt gepflegt werden. Das Werkzeug soll sie aus dem SVWS-Server lesen, der Schulverwaltungssoftware des Landes Nordrhein-Westfalen, mit der auch SchILD-NRW 3 arbeitet. Von Hand kommt nur hinzu, was dort nicht steht, vor allem der Aufgabenkatalog und die Wünsche der Lehrkräfte.

Das Werkzeug soll auch die Unterrichtsverteilung unterstützen: Die Lehrkräfte geben ihre Einsatzwünsche an, die Fachschaften schlagen vor, wer welche Lerngruppe übernimmt, und das Werkzeug zeigt, wo die Vorschläge der Fächer nicht zusammenpassen. Es rechnet keine Verteilung aus und schlägt niemanden vor. Die Entscheidung bleibt bei der Schulleitung. Offen ist noch, auf welchem Weg Lehrkräfte ihre Angaben eingeben, denn das Verwaltungsnetz erreichen sie nicht von jedem Arbeitsplatz aus.

Bewusst nicht gespeichert werden Einschätzungen über Personen, etwa zu Kompetenz oder Engagement. Gespeichert wird nur, was Schulleitung und Lehrkraft gemeinsam vereinbaren.

## Die nächsten Schritte

1. Den Plan gegenlesen und von unabhängiger Seite kritisieren lassen.
2. Die Annahmen an einer Schule prüfen, zum Beispiel wie groß der Aufwand für den Aufgabenkatalog wirklich ist.
3. Festlegen, welche Seiten die Website hat und wer was sieht, mit einfachen Skizzen.
4. Den Datensatz einer erfundenen Schule anlegen, an dem sich das Werkzeug vorführen und prüfen lässt.
5. Erst danach: einen Plan für die Umsetzung schreiben und programmieren.

Die ausführliche Liste steht in `ROADMAP.md`, zusammen mit den Stellen des Plans, die noch nicht ausreichend geprüft sind.

## Wo man anfängt zu lesen

| Wer | Datei |
| --- | --- |
| Wer in fünf Minuten wissen will, worum es geht | `gesamtwerkzeug-kurzfassung.md` |
| Wer die Idee prüfen oder an der eigenen Schule besprechen will | `gesamtwerkzeug-hauptentwurf.md`, Abschnitte 1, 3, 4 und 6 |
| Wer wissen will, wie die Daten aufgebaut sind und woher sie kommen | `gesamtwerkzeug-hauptentwurf.md`, Abschnitte 2 und 7, dazu `gesamtwerkzeug-datenmodell.html` als Schaubild |
| Wer eine Rechtsaussage nachprüfen will | `recherche/` mit acht Berichten samt Fundstellen |

Die Dateien mit der Endung `.md` sind einfache Textdateien. Diese Seite zeigt sie beim Anklicken fertig formatiert an.

## Was man wissen sollte

- Plan und Recherchen sind mit KI-Modellen entstanden. Die Rechercheberichte sind Berichte einzelner KI-Agenten und in der Ich-Form geschrieben.
- Der Plan ist keine Rechtsberatung. Bei jeder Rechtsaussage steht, ob sie am Wortlaut der Vorschrift gelesen wurde, nur auf einer anderen Quelle beruht oder ungeprüft ist. Vor einer Verwendung gehört sie an der amtlichen Quelle nachgelesen.
- Datenschutz und Mitbestimmung sind nicht geklärt. Abschnitt 6.4 des Hauptentwurfs sammelt die offenen Fragen. Bevor ein solches Werkzeug mit echten Daten arbeitet, sind Lehrerrat und Datenschutzbeauftragte zu beteiligen.
- Alle Personen, Kürzel und Zahlen im Beispiel sind erfunden.
- Ausgangspunkt ist ein Gymnasium, das den SVWS-Server pflegt. Der Plan soll für andere Schulformen offen bleiben.
- Das Projekt steht in keiner Verbindung zum Schulministerium oder zum SVWS-Projekt.

## Wer den Plan an der eigenen Schule verwenden will

Angaben über eine bestimmte Schule und ihr Kollegium gehören nicht hierher, denn diese Seite ist öffentlich. Wer mit dem Plan an einer Schule arbeitet, legt die eigenen Notizen und Daten getrennt und nicht öffentlich ab. Technisch geht das mit einem zweiten, privaten Repository, das dieses hier als Git-Submodul einbindet. Allgemeine Verbesserungen sind hier willkommen, alles Schulbezogene bleibt dort.

## Lizenz

Die Texte dürfen frei verwendet, weitergegeben und verändert werden, auch von anderen Schulen, solange die Quelle genannt wird. Rechtlich ist das die Lizenz [Creative Commons Namensnennung 4.0 International](https://creativecommons.org/licenses/by/4.0/deed.de) (CC BY 4.0), der vollständige Text liegt in `LICENSE`. Als Quelle genügt „Fachwerk, liebero3“ mit einem Verweis auf diese Seite. Zitate aus Gesetzen, Verordnungen und Erlassen sind amtliche Texte und von der Lizenz nicht erfasst.
