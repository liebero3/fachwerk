# Fachwerk

Wer unterrichtet in zwei Jahren die Leistungskurse in Chemie? Wer übernimmt die Sammlung, wenn die Fachvorsitzende in den Ruhestand geht? Und an wem hängt eigentlich die Gefahrstoffbeauftragung?

Fachwerk ist der Plan für ein Werkzeug, das Schulleitungen in Nordrhein-Westfalen bei solchen Fragen hilft. Es soll vor allem zwei Dinge leisten:

- **Die Unterrichtsverteilung erstellen**, zusammen mit den Fachschaften und mit den Einsatzwünschen der Lehrkräfte.
- **Das Personal mittel- und langfristig planen**: sehen, wo in zwei, drei oder fünf Jahren Stunden fehlen oder eine Aufgabe verwaist, solange noch Zeit zum Handeln ist.

**Stand der Umsetzung:** Die Konzeptphase ist abgeschlossen, und **Stufe 0 (dünner Durchstich & Fundament)** läuft auf reinen Test- und Musterschuldaten: lokaler SVWS-Extraktor (CLI + Browser-WASM + anonymer Diagnosemodus), Drizzle-/SQLite-Datenbank, Better Auth mit lokalem TOTP, Import-Assistent mit Prüfliste und Summenprobe sowie die ersten beiden echten Sichten (*Kollegiumsliste* und *Fachbilanz Ist*) inklusive Offline-Container (`--network none`). Ein Produktiveinsatz mit echten Schuldaten setzt weiterhin die datenschutz- und mitbestimmungsrechtliche Klärung (`ROADMAP.md`, Block D1/D2) voraus.

## Warum „Fachwerk“?

An einem Fachwerkhaus sieht man von außen, welcher Balken was trägt. Das soll dieses Werkzeug für eine Schule leisten: zeigen, wer was trägt, und wo es eng wird, wenn jemand geht. Dass im Namen auch das Fach steckt, passt zu einer Schule ohnehin.

## Worum es geht

Wer eine Schule leitet oder an der Unterrichtsverteilung mitarbeitet, kennt diese Fragen:

- Wer trägt bei uns welche Aufgabe, vom Unterricht bis zur Sammlungsleitung?
- In welchem Fach fehlen uns in zwei Jahren Stunden, wenn jemand in den Ruhestand geht?
- Welche Aufgabe hängt an einer einzigen Person?
- Wer möchte eine Aufgabe übernehmen, wer möchte eine abgeben?
- Was ändert sich, wenn zwei Lehrkräfte Lerngruppen tauschen?
- Was bedeutet es für jedes Fach, wenn wir von drei auf vier Eingangsklassen wechseln, bis hinauf in die Oberstufe?

Die Antworten stecken heute meist in mehreren Listen, die nebeneinander gepflegt werden: in der Übersicht des Kollegiums mit Fächern und Stunden, in den Unterlagen zu Einsätzen und Wünschen der einzelnen Lehrkräfte, im Geschäftsverteilungsplan. Diese Listen sagen, wer da ist und wer was macht. Sie sagen nicht, wie viel von einer Aufgabe die Schule eigentlich braucht. Deshalb sieht man an ihnen nicht, wo etwas fehlt, jedenfalls nicht rechtzeitig.

## Die Idee

Fachwerk geht von den Aufgaben aus und nicht von den Personen. In einem Aufgabenkatalog steht alles, was an der Schule zu tun ist: der Unterricht in jedem Fach und jeder Stufe, die Funktionen, die Beauftragungen, die Vorhaben aus dem Schulprogramm. Bei jeder Aufgabe steht, wie viel davon gebraucht wird und wer sie trägt, tragen darf oder tragen möchte.

So fällt auf, wo Bedarf und Besetzung nicht zusammenpassen, heute und in den kommenden Jahren. Und wer eine Umbesetzung erwägt, kann sie vorab durchrechnen und sehen, was sie an anderer Stelle auslöst.

Das Werkzeug gibt dabei Übersicht und trifft keine Entscheidung. Es schlägt niemanden für eine Aufgabe vor und formuliert keine Ausschreibung. Es zeigt, was ist, was fehlt und was eine Änderung nach sich zieht, damit die Schulleitung entscheiden kann.

## Ein Beispiel

Eine Chemielehrkraft geht in zwei Jahren in den Ruhestand. Auf dem Papier ist das kein Problem: Drei Lehrkräfte haben das Fach, und zusammen bringen sie deutlich mehr Stunden mit, als Chemie braucht. Von den Aufgaben her betrachtet sieht es anders aus:

- Schon heute werden vier Stunden Chemie von jemandem ohne Lehrbefähigung für das Fach erteilt.
- Nach dem Abgang sind 20 Stunden unbesetzt, darunter beide Leistungskurse.
- Die Gefahrstoffbeauftragung hängt an genau dieser Person. Niemand sonst hat die Fachkunde.
- Für die Betreuung eines Wettbewerbs gibt es dagegen zwei Interessierte im Haus.

Die Schulleitung weiß damit zwei Jahre vorher, was in der Stellenausschreibung stehen muss und was sich im Haus lösen lässt. Das Beispiel ist erfunden. Im Hauptentwurf ist es Schritt für Schritt durchgerechnet.

## Was schon da ist und was nicht

| Das gibt es | Das gibt es noch nicht |
| --- | --- |
| Den Plan als Text, in einer kurzen und einer ausführlichen Fassung | Einen Probelauf mit echten Daten einer Schule |
| **Stufe 0 (Durchstich unter EUPL-1.2):** Monorepo (`packages/{schema,fach,svws}`, `apps/{kern,extraktor}`), Better Auth + TOTP, lokaler SVWS-Extraktor (CLI & Browser-WASM), Import-Assistent, *Kollegiumsliste*, *Fachbilanz Ist*, Offline-Container (`compose.yaml`) | Stufen 1–4 (Mehrjahresvorschau-UI, Unterrichtsverteilung-UI, Aufgaben/GVP-UI, ausgelagerter OIDC-Eingabeteil) |
| Seitenplan, UI/UX-Konzept (`ui-ux-konzept.md`) und frühe Skizzen (`ui-ux-mockups.html`) | Eine Klärung von Datenschutz und Mitbestimmung (D1/D2) |
| Spezifikation für den rein lesenden SVWS-Import und sichere Exportwege (`svws-import-export.md`) | Gemessene Zahlen zum Aufwand. Bisher ist alles geschätzt |
| Synthetischer Musterschul-Datensatz (`musterschule/`) und offline-fähiges Datenmodell-SVG (`gesamtwerkzeug-datenmodell.html`) | Praxisprüfung von `GPU002.txt` an einer realen Untis-Installation |
| Umsetzungsplan für Architektur, Technik, Betrieb und Ausbaustufen (`umsetzungsplan.md`) | |
| Recherchen zu Rechtsgrundlagen, Terminen im Schuljahr und zur Schulverwaltungssoftware | |

## Wie das Werkzeug einmal aussehen soll

Auch das ist Plan und noch nicht gebaut.

Fachwerk soll eine **geteilte Webanwendung** werden (nach dem Muster des externen Notenmanagers des SVWS): Der **Kern** mit allen Planungs- und Verwaltungsdaten läuft abgeschirmt im **Verwaltungsnetz** der Schule (Schulleitung, Stellvertretung, Sekretariat) und ist aus dem Internet nicht erreichbar. Für das eigene Personenblatt und freiwillige Selbstauskünfte der Lehrkräfte läuft außerhalb ein **schlanker Eingabeteil** mit offener OpenID-Connect-Anmeldung (OIDC, z. B. Keycloak – erweiterbar für weitere Schul-Anmeldungen), der mit dem Kern nur schmale, verschlüsselte Pakete austauscht.

Namen, Fächer, Stundenumfang und Unterrichtseinsatz soll niemand doppelt pflegen müssen. Das Werkzeug liest sie standardmäßig **zweistufig und rein lesend** über einen kleinen lokalen Extraktor aus einer SVWS-SQLite-Sicherung ein (ohne Schüler-Einzeldaten und ohne Benutzer-/Zugangstabellen; perspektivisch auch direkt über die SVWS-REST-Schnittstelle). Ein Zurückspielen einer SQLite-Datei in den SVWS ist ausgeschlossen; für den Rückweg in die SVWS-Verwaltungsdaten erzeugt Fachwerk eine strukturierte Übergabeliste mit anschließendem Rückkontroll-Import, und für die Stundenplanung optional eine Untis-`GPU002.txt`. Von Hand kommt nur hinzu, was im SVWS nicht steht, vor allem der Aufgabenkatalog (aus dem sich auch der Geschäftsverteilungsplan direkt ergibt) und die Wünsche der Lehrkräfte.

Für die Unterrichtsverteilung ist dieser Ablauf vorgesehen: Die Schulleitung gibt je Fach die zu belegenden Lerngruppen aus (bei Bedarf mit einzelnen Vorbelegungen für Kontinuität), die Fachschaften reichen über strukturierte Formulare ihren Vorschlag ein (ohne eigenes Schreibrecht in Fachwerk), und das Werkzeug zeigt beim Abgleich über alle Fächer, wo die Vorschläge nicht zusammenpassen. Es rechnet keine Verteilung aus und schlägt niemanden für eine Aufgabe vor. Die Entscheidung bleibt bei der Schulleitung.

Einschätzungen über Personen, etwa zu Kompetenz oder Engagement, speichert das Werkzeug bewusst nicht. Festgehalten wird nur, was Schulleitung und Lehrkraft gemeinsam vereinbaren.

## Wie es weitergeht

Erledigt sind die gesamte Konzeptphase, der Umsetzungsplan (`umsetzungsplan.md`) sowie **Stufe 0 (dünner Durchstich & Fundament)**. Als Nächstes folgen:

1. Parallel: Klärung **D1** (Datenschutz/Mitbestimmung für Verwaltungsdaten Klasse 1) für Stufen 1–3; später **D2** vor dem Lehrkräfte-Eingabeteil (Stufe 4).
2. Auf Auftrag: **Stufe 1** (Lagebild, Erststart-Stundentafel aus Ist, Mehrjahresvorschau inkl. Ganzkurs-Korridor & Delta-Varianten) und danach **Stufe 2** (Unterrichtsverteilung mit Fachschaften).

### Schnellstart (Stufe 0 – reine Testdaten)

Voraussetzung: Node.js 22+ (oder Docker für den Offline-Container `compose.yaml`).

```sh
npm install
npm test                # prüft Schema, VACUUM INTO Backup/Restore, 6 Abfragen & SVWS-Extraktor (CLI + WASM)
npm run dev             # startet den Fachwerk-Kern auf http://localhost:3000 (Musterschule im Import laden)
npm run extraktor -- diagnose pfad/zur/svws-sicherung.sqlite
```

Die ausführliche Liste steht in `ROADMAP.md`. Dort steht auch, welche Stellen des Plans noch nicht ausreichend geprüft sind.

## Wo Sie am besten anfangen

| Wenn Sie … | lesen Sie |
| --- | --- |
| in fünf Minuten wissen wollen, worum es geht | `gesamtwerkzeug-kurzfassung.md` |
| die Idee prüfen oder an Ihrer Schule besprechen wollen | `gesamtwerkzeug-hauptentwurf.md`, Abschnitte 1, 3, 4 und 6 |
| wissen wollen, wie die Daten aufgebaut sind und woher sie kommen | `gesamtwerkzeug-hauptentwurf.md`, Abschnitte 2 und 7. Das Schaubild steht dort in Abschnitt 2.1 |
| wissen wollen, wie die Oberfläche aufgebaut ist und bedient wird | `ui-ux-konzept.md` und die interaktiven Wireframe-Mockups in `ui-ux-mockups.html` (im Browser öffnen) |
| wissen wollen, wie der SVWS-Import und sichere Exporte ablaufen | `svws-import-export.md` |
| einen vollständigen, erfundenen Schuldatensatz (alle 22 Tabellen, 78 Lehrkräfte, GVP & UV) prüfen möchten | `musterschule/README.md` (`musterschule.json` und Generator `erzeuge_musterschule.py`) |
| wissen wollen, wie Fachwerk technisch umgesetzt, betrieben und in Stufen eingeführt wird | `umsetzungsplan.md` |
| eine Rechtsaussage nachprüfen wollen | die acht Berichte in `recherche/`, jeweils mit Fundstellen |

Die Dateien mit der Endung `.md` sind einfache Textdateien. Ein Klick darauf genügt, die Seite zeigt sie fertig formatiert an. Die Datei `gesamtwerkzeug-datenmodell.html` enthält dasselbe Schaubild für den Browser, wenn man die Dateien heruntergeladen hat.

## Was Sie wissen sollten

- Plan und Recherchen sind mit KI-Modellen entstanden. Die Rechercheberichte stammen von einzelnen KI-Agenten und sind in der Ich-Form geschrieben.
- Der Plan ist keine Rechtsberatung. Bei jeder Rechtsaussage steht, ob sie am Wortlaut der Vorschrift gelesen wurde, nur auf einer anderen Quelle beruht oder ungeprüft ist. Bitte lesen Sie an der amtlichen Quelle nach, bevor Sie sich darauf stützen.
- Datenschutz und Mitbestimmung sind nicht geklärt. Abschnitt 6.4 des Hauptentwurfs sammelt die offenen Fragen. Bevor ein solches Werkzeug mit echten Daten arbeitet, gehören Lehrerrat und Datenschutzbeauftragte an den Tisch.
- Alle Personen, Kürzel und Zahlen im Beispiel sind erfunden.
- Ausgangspunkt ist ein Gymnasium, das den SVWS-Server pflegt. Der Plan soll für andere Schulformen offen bleiben.
- Das Projekt steht in keiner Verbindung zum Schulministerium oder zum SVWS-Projekt.

## Rückmeldung

Der Plan ist noch an keiner Schule erprobt. Rückmeldungen aus der Praxis helfen deshalb besonders: Was stimmt so nicht? Was fehlt? Was wäre an Ihrer Schulform anders? Am einfachsten geht das über den Reiter „Issues“ oben auf dieser Seite. Dafür brauchen Sie ein kostenloses Konto bei GitHub. Bitte nennen Sie dabei keine Namen aus Ihrem Kollegium, denn alles hier ist öffentlich.

## Wenn Sie den Plan an Ihrer Schule verwenden möchten

Angaben über Ihre Schule und Ihr Kollegium gehören nicht hierher, denn diese Seite ist öffentlich. Legen Sie eigene Notizen und Daten getrennt und nicht öffentlich ab. Technisch geht das mit einem zweiten, privaten Repository, das dieses hier als Git-Submodul einbindet. Allgemeine Verbesserungen sind hier willkommen, alles Schulbezogene bleibt bei Ihnen.

## Lizenz

- **Konzept, Texte und Dokumentation (`*.md`, Diagramme):** [Creative Commons Namensnennung 4.0 International](https://creativecommons.org/licenses/by/4.0/deed.de) (CC BY 4.0, siehe `LICENSE`).
- **Programmcode (`packages/`, `apps/`, `scripts/`, `musterschule/erzeuge_musterschule.py`):** **EUPL-1.2** (*European Union Public Licence*, siehe `LICENSE-CODE`).
- **Mitgelieferte SVWS-ASD-Kataloge (`third_party/svws-kataloge/`):** Aus den Amtlichen Schuldaten NRW / SVWS-NRW-Projekt unter **BSD-3-Clause** (siehe `third_party/svws-kataloge/README.md`). Zitate aus Gesetzen, Verordnungen und Erlassen sind amtliche Texte und von der Lizenz nicht erfasst.
