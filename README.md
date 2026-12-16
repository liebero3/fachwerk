# Fachwerk

Fachwerk ist ein Konzept für ein Werkzeug, mit dem die Leitung einer Schule in Nordrhein-Westfalen ihr Personal plant. Es beantwortet Fragen wie diese: Wer trägt welche Aufgabe? In welchem Fach fehlen in zwei Jahren Stunden? Welche Aufgabe hängt an einer einzigen Person? Was ändert sich, wenn zwei Lehrkräfte Lerngruppen tauschen?

Der Name verbindet Fach und Werkzeug. Ein Fachwerk ist außerdem ein Tragwerk, an dem sich ablesen lässt, welcher Balken welche Last trägt.

**Stand:** Konzept in der dritten Fassung, Dezember 2026. Ein Programm gibt es noch nicht.

## Die Idee

Drei Werkzeuge der Personalplanung, das Personaltableau, das Portfolio und die Kompetenzmatrix, beschreiben jeweils das Verhältnis einer Person zu einer Aufgabe. Fachwerk stellt deshalb einen Aufgabenkatalog der Schule in die Mitte: Unterricht je Fach und Stufe, Funktionen, Beauftragungen und Vorhaben aus dem Schulprogramm. An jeder Aufgabe hängen der Bedarf und die Personen, die sie tragen, tragen dürfen oder tragen möchten. Gerechnet wird je Halbjahr und in Planständen, sodass sich eine Umbesetzung als Variante durchspielen lässt. Stammdaten und Unterrichtseinsatz kommen aus dem SVWS-Server, das Werkzeug selbst ist als Webanwendung im Verwaltungsnetz der Schule gedacht.

## Inhalt

| Datei | Inhalt |
| --- | --- |
| `gesamtwerkzeug-kurzfassung.md` | Das Konzept auf einer Seite |
| `gesamtwerkzeug-hauptentwurf.md` | Das Konzept: Datenmodell, durchgerechnetes Beispiel, Sichten, Grenzen, Datenquellen, Einführung, technische Form |
| `gesamtwerkzeug-datenmodell.html` | Das Diagramm des Datenmodells zum Ansehen im Browser |
| `recherche/` | Acht Rechercheberichte zu Rechtsgrundlagen, Terminen, Funktionen und zum Datenbankschema des SVWS-Servers |
| `ROADMAP.md` | Nächste Schritte und bekannte Lücken in der Prüfung |

## Was man wissen sollte

- Entwurf und Recherchen sind mit KI-Modellen entstanden. Die Rechercheberichte sind Berichte einzelner Agenten und in der Ich-Form geschrieben.
- Das Konzept ist keine Rechtsberatung. Jede Rechtsaussage sagt, ob sie am Wortlaut gelesen wurde, nur auf einer Sekundärquelle beruht oder ungeprüft ist. Vor einer Verwendung gehört sie an der amtlichen Quelle nachgelesen.
- Datenschutz und Mitbestimmung sind nicht geklärt. Abschnitt 6.4 des Hauptentwurfs sammelt die offenen Fragen. Vor einem Einsatz mit echten Daten sind Lehrerrat und Datenschutzbeauftragte zu beteiligen.
- Alle Personen, Kürzel und Zahlen im Beispiel sind erfunden. Die Aufwände sind geschätzt und nicht gemessen.
- Ausgangspunkt ist ein Gymnasium, das den SVWS-Server pflegt. Das Modell soll für andere Schulformen offen bleiben.
- Das Projekt steht in keiner Verbindung zum Schulministerium oder zum SVWS-Projekt.

## Verwendung an einer Schule

Daten einer Schule gehören nicht in dieses Repository. Wer mit dem Konzept an einer Schule arbeitet, legt dafür ein eigenes, nicht öffentliches Repository an und bindet dieses hier als Git-Submodul ein. Allgemeine Verbesserungen fließen hierher zurück, alles Schulbezogene bleibt dort.

## Lizenz

Die Texte stehen unter der Lizenz [Creative Commons Namensnennung 4.0 International](https://creativecommons.org/licenses/by/4.0/deed.de) (CC BY 4.0). Der Lizenztext liegt in `LICENSE`. Namensnennung: „Fachwerk, liebero3“ mit einem Verweis auf dieses Repository. Zitate aus Gesetzen, Verordnungen und Erlassen sind amtliche Texte und von der Lizenz nicht erfasst.
