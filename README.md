# Fachwerk

Wer unterrichtet in zwei Jahren die Leistungskurse in Chemie? Wer übernimmt die Sammlung, wenn die Fachvorsitzende in den Ruhestand geht? Und an wem hängt eigentlich die Gefahrstoffbeauftragung?

**Fachwerk** ist ein offenes Konzept und eine lauffähige Webanwendung (Stufen 0 bis 4 auf Test- und Musterschuldaten) für die Personalplanung einer Schule in Nordrhein-Westfalen. Es unterstützt Schulleitungen vor allem bei zwei Aufgaben:

- **Die Unterrichtsverteilung erstellen** – zusammen mit den Fachschaften und mit den Einsatzwünschen der Lehrkräfte.
- **Das Personal mittel- und langfristig planen** – sehen, wo in zwei, drei oder fünf Jahren Stunden fehlen oder eine Aufgabe verwaist, solange noch Zeit zum Handeln ist.

> **Wichtiger Hinweis zum Einsatz:** Alle geplanten Ausbaustufen (Stufen 0 bis 4) sind vollständig umgesetzt, getestet und unabhängig sicherheitsgeprüft – bisher ausschließlich auf fiktiven Test- und Musterschuldaten. Vor einem Einsatz mit echten Personaldaten einer Schule ist die datenschutz- und mitbestimmungsrechtliche Klärung vor Ort erforderlich (`ROADMAP.md`, Block D1 für Verwaltungsdaten Klasse 1 und Block D2 für Selbstauskunft/Vereinbarungen der Klassen 2 und 3).

---

## Warum „Fachwerk“?

An einem Fachwerkhaus sieht man von außen, welcher Balken was trägt. Genau das leistet dieses Werkzeug für eine Schule: zeigen, wer was trägt, und wo es eng wird, wenn jemand geht. Dass im Namen auch das Fach steckt, passt zu einer Schule ohnehin.

## Worum es geht

Wer eine Schule leitet oder an der Unterrichtsverteilung mitarbeitet, kennt diese Fragen:

- Wer trägt bei uns welche Aufgabe – vom Unterricht bis zur Sammlungsleitung?
- In welchem Fach fehlen uns in zwei Jahren Stunden, wenn jemand in den Ruhestand geht?
- Welche Aufgabe hängt an einer einzigen Person?
- Wer möchte eine Aufgabe übernehmen, wer möchte eine abgeben?
- Was ändert sich, wenn zwei Lehrkräfte Lerngruppen tauschen?
- Was bedeutet es für jedes Fach, wenn wir von drei auf vier Eingangsklassen wechseln, bis hinauf in die Oberstufe?

Die Antworten stecken heute meist in mehreren Listen, die nebeneinander gepflegt werden: in der Übersicht des Kollegiums mit Fächern und Stunden, in den Unterlagen zu Einsätzen und Wünschen der einzelnen Lehrkräfte, im Geschäftsverteilungsplan. Diese Listen sagen, wer da ist und wer was macht. Sie sagen nicht, wie viel von einer Aufgabe die Schule eigentlich braucht. Deshalb sieht man an ihnen nicht, wo etwas fehlt – jedenfalls nicht rechtzeitig.

## Die Idee

Fachwerk geht von den **Aufgaben** aus und nicht von den Personen. In einem Aufgabenkatalog steht alles, was an der Schule zu tun ist: der Unterricht in jedem Fach und jeder Stufe, die Funktionen, die Beauftragungen, die Vorhaben aus dem Schulprogramm. Bei jeder Aufgabe steht, wie viel davon gebraucht wird und wer sie trägt, tragen darf oder tragen möchte.

So fällt auf, wo Bedarf und Besetzung nicht zusammenpassen – heute und in den kommenden Jahren. Und wer eine Umbesetzung erwägt, kann sie vorab durchrechnen und sehen, was sie an anderer Stelle auslöst.

**Übersicht, keine Entscheidung:** Das Werkzeug schlägt niemanden für eine Aufgabe vor, verteilt keinen Unterricht selbsttätig und formuliert keine Ausschreibung. Nur für den Ausfall einer Lehrkraft rechnet es mehrere mögliche Umbesetzungen durch und zeigt sie nebeneinander; auswählen und übernehmen muss die Schulleitung. Einschätzungen über Personen (etwa zu Kompetenz oder Engagement) werden bewusst nicht gespeichert. Es zeigt, was ist, was fehlt und was eine Änderung nach sich zieht, damit die Schulleitung entscheiden kann.

## Ein Beispiel

Eine Chemielehrkraft geht in zwei Jahren in den Ruhestand. Auf dem Papier ist das kein Problem: Drei Lehrkräfte haben das Fach, und zusammen bringen sie deutlich mehr Stunden mit, als Chemie braucht. Von den Aufgaben her betrachtet sieht es anders aus:

- Schon heute werden vier Stunden Chemie von jemandem ohne Lehrbefähigung für das Fach erteilt.
- Nach dem Abgang sind 20 Stunden unbesetzt, darunter beide Leistungskurse.
- Die Gefahrstoffbeauftragung hängt an genau dieser Person. Niemand sonst hat die Fachkunde.
- Für die Betreuung eines Wettbewerbs gibt es dagegen zwei Interessierte im Haus.

Die Schulleitung weiß damit zwei Jahre vorher, was in der Stellenausschreibung stehen muss und was sich im Haus lösen lässt. Das Beispiel ist erfunden; im Hauptentwurf (`gesamtwerkzeug-hauptentwurf.md`) ist es Schritt für Schritt durchgerechnet.

---

## Was umgesetzt ist (Stufen 0 bis 4)

Fachwerk besteht als `npm`-Workspaces-Monorepo aus drei getrennten Bausteinen (`apps/kern`, `apps/extraktor`, `apps/portal`) und vier gemeinsam genutzten Paketen (`packages/schema`, `packages/fach`, `packages/svws`, `packages/portal-paket`).

### 1. Fundament, SVWS-Extraktor & Sicherheit (Stufe 0)
- **Zweistufiger, rein lesender SVWS-Import:** Eigenständiger lokaler Extraktor als CLI (`node:sqlite`, strikt `immutable=1`) **und** als getrenntes Offline-HTML/WASM-Bundle (`apps/extraktor/web/`, `connect-src 'none'`) ohne Netzverbindung – inklusive anonymem Diagnosemodus und schulspezifischem HMAC-SHA256-Salt (`hmac-v1`) für Teilgruppen-Bloom-Filter. Schüler-Einzeldaten, Benutzer-/Zugangstabellen und Einzelgründe für Ermäßigungen/Abwesenheiten (Schlüssel 100–380) verlassen das Verwaltungsnetz nicht.
- **Datenbank, Sicherung & H2-Betrieb:** SQLite mit Drizzle ORM, versionierten Migrationen (Schema v1–v8 inkl. Prüf-Triggern aus einer Quelle, eindeutigen partiellen Indizes auf `person_extern`, einheitlichem Topf `zweckgebunden` und gezieltem Nachladen von Fassungsabzügen), `PRAGMA foreign_keys = ON`, `PRAGMA secure_delete = ON`, Festkomma-Stunden (Hundertstelstunden), automatischen `VACUUM INTO`-Sicherungspunkten samt serialisiertem Löschkonzept mit Mindestschutz (`/api/backup`) sowie klartextfreiem D1/D2-Datenschutz-Statusbericht (`/api/datenschutz`, `/system/datenschutz-druck`).
- **Zugriffsschutz:** Better Auth mit Erststart-Sperre (keine öffentliche Selbstregistrierung), serverseitiger Rollenbindung (`schulleitung` / `sekretariat`), verpflichtender TOTP-2FA, CSRF-/Origin-Prüfung, Body-Limits und Schulleitungs-Kontoverwaltung (`/api/benutzer`).
- **Import-Assistent (`/import`):** 3-Arten-Prüfliste (zur Kenntnis / zu entscheiden / im SVWS zu berichtigen) mit Zwischenstand, gemerkten Zuordnungen, Schutz geplanter Zeilen und automatischer Summenprobe.

### 2. Lagebild, Fächer, Mehrjahresvorschau & Varianten (Stufe 1)
- **Lagebild (`/`):** Jahreslauf-Einordnung, begonnene Vorgänge, UV-Fortschritt, Erststart-Checkliste, anstehende Fristen (Befristungen, Abgänge, Halbjahreswechsel, Wahlämter, ablaufende Pflichtnachweise, offene Rückmeldungen & Vereinbarungs-Rücksprachen) sowie Fachampel und kritische Aufgaben.
- **Stundentafel-Ableitung (`/system/stundentafel`):** Erststart-Assistent leitet die schuleigene Stundentafel mit Vorher-/Nachher-Vorschau direkt aus dem Ist-Stand ab.
- **Fächer & 2–7-Jahres-Vorschau (`/faecher`, `/system/szenarien`):** Fachbilanz, Fachpotenzial (inkl. Zweitfach-Bindung), mehrjährige Bedarfs- und Kapazitätsvorschau mit Offline-SVG-Verlaufsdiagramm, Prognoseszenarien, Ganzkurs-Korridor (Sek I exakt + Sek II GK/LK-Korridor), sichtbarem unterjährigen Wegfall zum 31.01. (2. HJ) sowie *Grundlagen der Ausschreibung*.
- **Delta-Variantenvergleich (`/varianten`):** Was-wäre-wenn-Varianten über beide Halbjahre mit atomarer Übernahme nach automatischem Vorab-Backup.
- **Ausfall durchrechnen (`/varianten/ausfall`):** Zeigt für die längere Abwesenheit einer Lehrkraft direkte Übernahmen und Folgetäusche mit ihren Folgen und legt die ausgewählte Möglichkeit als Variante an oder druckt sie als Umbesetzungsliste (kein Vertretungsplan, keine Empfehlung).
- **Kontextführung:** URL-gebundene getrennte Wähler für Halbjahr und Planstand/Variante sowie globale Schnellsuche (`Strg+K`).

### 3. Unterrichtsverteilung mit Fachschaften (Stufe 2)
- **6-Schritte-Arbeitsraum (`/uv`):**
  1. Ausgangslage des Planjahrs & Platzhalter-Planstellen (`N.N.`)
  2. Lerngruppen & 📌-Vorbelegungen der Schulleitung (inkl. Sammelaktion & optionalem Fachrahmen)
  3. Fachschaftsvorlagen als Druckblatt (`/uv/druck`) und geschütztes Excel-Formular (`.xlsx` ohne Quer-Stunden anderer Fächer)
  4. Rückläufe per schnellem Tastatur-Erfassungsraster oder idempotentem Excel-Vergleich (*Quelle gegen Entscheidung*)
  5. Fächerübergreifender Abgleich in **4 Sichten** (*Offene Punkte* in 3 Stufen mit „geklärt, bleibt so“, *Tafel Klassen × Fächer* mit Tastatureingabe, *Kursliste*, *Lehrkräfte mit Saldo*) samt Lerngruppen-Schublade mit Zwei-Seiten-Live-Wirkung, „ab Datum“-Wechsel, Doppelbesetzung, 1:1-Tausch, `Strg+Z`-Rückgängig und benannten Sicherungspunkten
  6. Schrittweises Abschließen, benannte `uv_fassung` mit Änderungsliste, Druckansichten (Einsatzmitteilungen, Klassenübersichten), **Weg-1-Übergabeliste** (`.xlsx`/`.csv`, komplett & Delta) samt einheitlichem Rückkontroll-Import inkl. Übergang `Planung → gültig` sowie optionaler **Weg-2-Export** für Untis (`GPU002.txt`, 46 Spalten über `/api/uv/untis`; Praxisprüfung an einer realen Untis-Installation noch offen).

### 4. Aufgabenkatalog, Geschäftsverteilungsplan & Sekretariat (Stufe 3)
- **Aufgaben & GVP (`/aufgaben`):** Hierarchischer GVP-Baum nach BASS 21-02 Nr. 7 mit Sortierung und `N.N.`-Rückfallzuständigkeit, 4 Ein-Personen-Zuständen, Klassenleitungen, zeitanteiliger Anrechnungsbilanz je Topf, Schulprogramm-Deckung, 22-teiliger rechtlicher NRW-Prüfliste (1-Klick-Anlage), Tabellen-Einfügen für bestehende GVPs, unterjährigem Wechsel ab Datum mit Partner-Halbjahr-Nachzug und unveränderlichen `gvp_fassung`-Ständen (SQLite-Trigger + `VACUUM INTO`-Vorab-Backup).
- **Drei synchrone GVP-Ausgaben (`/aufgaben/gvp-druck`, CSV):** Aufgabenstruktur (ohne Namen, mit automatischer Schwärzung), Zuständigkeiten Kollegium (Anrechnungsstunden über Datenschutz-Schalter standardmäßig aus) und Vollfassung (mit deutlicher Vertraulichkeits-Kennzeichnung) – alle aus einem Bestand.
- **Rollengetrenntes Sekretariat (`/sekretariat`):** Strikte Abgrenzung zur Schulleitung; zwei Listen (*Nachweise & Fristen* mit historienwahrender Nachweis-Verlängerung und Vertragsdaten externer Beschäftigter sowie *Im SVWS zu berichtigen* mit automatischem Abgleich beim Folgeimport).
- **Kollegium & Personenblatt (`/kollegium`, `/kollegium/[personId]`):** Personaltableau (inkl. Halbjahreswechsel-Erkennung und Klasse-1-Druckblatt für die stille Kontrolle), Belastungsbilanz & ungenutzte Qualifikationen sowie Aufgaben-Abgangsvorschau & sachliche Gesprächsanlässe.

### 5. Ausgelagertes OIDC-Lehrkräfte-Portal, Selbstauskunft & Vereinbarungen (Stufe 4)
- **Eigenständiger Baustein 3 (`apps/portal`, `Dockerfile.portal`, `compose.yaml` Profil `portal`):** Minimaler Standalone-Dienst mit eigener SQLite-Datenbank und eigenem Pflicht-Secret – strikt ohne Kern-/Fach-/SVWS-Code, ohne Geburtsdaten, ohne Abgangsdaten und ohne Varianten.
- **Ende-zu-Ende-verschlüsselter Paketaustausch (`@fachwerk/portal-paket`):** Verschachteltes JWS-in-JWE (`Ed25519` + `ECDH-ES+A256KW`/`A256GCM` mit strikter Kurvenbindung), deterministische Kanal-ID, Replay- und Quittungsschutz, automatische Paketaufteilung bei großen Rückläufen, Quarantäne für fehlerhafte Einzelmutationen (sichtbar im Portal & Kern) sowie wahlweise **1-Klick-HTTPS-Abgleich** (mit zweistufiger SHA-256-Fingerabdruck-Prüfung) oder **manueller Dateiaustausch** (`/admin`).
- **OIDC-Anbindung & Erstkopplung (`/koppeln`, `/system/portal`):** Erweiterbare Better-Auth-OIDC-Anbindung (z. B. Keycloak, Logineo, IServ, Entra ID) mit providergebundener Zuordnung `(provider_id, oidc_sub)` über einmalige Offline-Kopplungscodes (gesalzenes asynchrones `scrypt` mit O(1)-Tag).
- **Mein Personenblatt für Lehrkräfte (streng auf `session.person_id` isoliert):**
  - *Daten prüfen & 4-Stationen-Rückmeldung:* Unstimmigkeiten sachlich melden; bei Entscheidung `im_svws_berichtigen` automatische Übernahme auf die Sekretariatsliste samt Status-Rückmeldung nach Erledigung.
  - *Wünsche & freiwillige Kenntnisse (Schutzklasse 2):* Über Schuleinstellung standardmäßig ausgeschaltet (Freigabe erst nach D2); ausschließlich durch die Lehrkraft bearbeitbar (im Kern streng schreibgeschützt), Privacy by Default („nur Schulleitung“), echter physischer Widerruf auch bei ausgeschaltetem Schalter, automatischer 2-Jahres-Verfall und strikte Positivliste (freiwillige Kenntnisse ersetzen niemals formale Pflichtnachweise und bleiben für das Sekretariat unsichtbar).
  - *Gemeinsame Vereinbarungen (Schutzklasse 3):* Strikte Zwei-Seiten-Bestätigung mit Inhalts-Hash (jede inhaltliche Änderung setzt die Bestätigung zurück; kein Klartext im Änderungsprotokoll).
- **Doppelt verriegelter Demo-Betrieb:** Für Präsentationen mit fiktiven Musterschuldaten steht im Portal ein Lehrkräfte-Wähler zur Verfügung, der ausschließlich bei gesetztem Umgebungsflag **und** kryptografisch signiertem `uebungsdaten_aktiv = true` aus dem Kern aktiv ist (bei echten Schuldaten automatisch gesperrt).

---

## Was schon da ist und was noch offen ist

| Das gibt es | Das gibt es noch nicht |
| --- | --- |
| Vollständiges Konzept (Kurzfassung, Hauptentwurf, Datenmodell-SVG, UI/UX-Konzept, SVWS-Spezifikation, Umsetzungsplan, 8 Rechts-/Systemrecherchen) | Einen Probelauf mit echten Daten einer Schule |
| **Alle geplanten Ausbaustufen 0 bis 4 umgesetzt (EUPL-1.2, reine Testdaten):** 7 Workspaces (`packages/{schema,portal-paket,fach,svws}`, `apps/{kern,portal,extraktor}`), Non-Root-Container (`Dockerfile`, `Dockerfile.portal`, `compose.yaml`) | Eine schulische Klärung von Datenschutz und Mitbestimmung (`ROADMAP.md`, Block D1/D2) |
| Synthetischer Musterschul-Datensatz (`musterschule/`: 78 Lehrkräfte + 6 nichtlehrende Beschäftigte, 20 Fächer, 105 Aufgaben, alle 22 Tabellen) | Gemessene Aufwandszahlen aus dem realen Schulbetrieb (alle Zeiten im Konzept sind geschätzt) |
| Automatisierte Qualitätssicherung: Typprüfung (7/7), 246 Vitest-Unit-/Integrationstests (27 Testdateien), Standalone-Builds, 269 Live-E2E- & Sicherheitsprüfungen (`npm run test:e2e`) sowie unabhängige Sicherheitsreviews aller Stufen | Praxisprüfung von Untis `GPU002.txt` (Extra 2b) an einer realen Untis-Installation und späteres Review zu komfortableren SVWS-Rückwegen |

---

## Architektur und Arbeitsweise

Fachwerk arbeitet als **geteilte Webanwendung** (nach dem Muster des externen Notenmanagers des SVWS):

- Der **Kern (`apps/kern`)** mit allen Planungs- und Verwaltungsdaten läuft abgeschirmt im **Verwaltungsnetz** der Schule (Schulleitung, Stellvertretung, Sekretariat) und ist aus dem Internet nicht erreichbar.
- Der **lokale Extraktor (`apps/extraktor`)** liest Stammdaten, Fächer, Stundenumfänge und Unterrichtseinsätze rein lesend aus einer SVWS-SQLite-Sicherung aus (CLI oder Offline-Browser-HTML). Ein Zurückspielen einer SQLite-Datei in den SVWS ist ausgeschlossen; für den Rückweg erzeugt Fachwerk eine strukturierte Übergabeliste mit anschließendem Rückkontroll-Import.
- Das **ausgelagerte Portal (`apps/portal`)** läuft getrennt (z. B. in der Schul-DMZ neben dem OIDC-Provider) und tauscht mit dem Kern ausschließlich signierte und verschlüsselte Pakete aus – entweder per Dateiübertragung ohne jede Netzöffnung oder optional per 1-Klick-HTTPS-Abgleich vom Kern nach außen.

---

## Schnellstart (Stufen 0–4 – reine Testdaten)

Voraussetzung: **Node.js 22+** (oder Docker/Docker Compose für den Container-Betrieb mit `compose.yaml`).

```sh
# 1. Abhängigkeiten installieren
npm install

# 2. Typprüfung, Unit-/Integrationstests (246 Tests) & Produktionsbuilds (Extraktor + Kern + Portal)
npm run typecheck
npm test
npm run build

# 3. Vollständige Live-E2E- & Sicherheitsprüfung (Kern + Portal Standalone, 269 Checks)
npm run test:e2e

# 4. Lokaler Entwicklungsstart (reine Test-/Übungsdaten)
FACHWERK_UEBUNGSMODUS=1 npm run dev                      # Kern auf http://localhost:3000
FACHWERK_PORTAL_DEMO_LOGIN=1 npm -w @fachwerk/portal run dev  # Portal auf http://localhost:3001

# 5. Eigenständiger SVWS-Extraktor (CLI & Offline-HTML-Bundle)
npm run extraktor -- diagnose pfad/zur/svws-sicherung.sqlite
npm -w @fachwerk/extraktor run build                     # erzeugt apps/extraktor/web/

# 6. Container-Betrieb (Kern allein oder Kern + Portal)
docker compose up -d                                     # nur Kern (Verwaltungsnetz)
docker compose --profile portal up -d                    # Kern + Portal (getrennte Docker-Netze)
```

---

## Wie es weitergeht

Alle vier im Umsetzungsplan (`umsetzungsplan.md`) definierten Ausbaustufen (Stufen 0 bis 4) sind auf Test- und Musterschuldaten abgeschlossen. Die nächsten Schritte liegen vor allem im schulischen Umfeld und in der Praxiserprobung:

1. **Datenschutz & Mitbestimmung (`ROADMAP.md`, Block D1/D2):** Klärung mit Datenschutzbeauftragter und Lehrerrat — zunächst **D1** (reine Verwaltungsdaten Klasse 1 für Stufen 1–3), anschließend **D2** (freiwillige Selbstauskunft Klasse 2 & Vereinbarungen Klasse 3 für Stufe 4).
2. **Erster Probelauf mit realem SVWS-Export:** Zunächst anonym über den Diagnosemodus des Extraktors, nach D1-Freigabe im abgeschirmten Verwaltungsnetz.
3. **Praxisprüfung & spätere Erweiterungen:** Praxisprüfung des umgesetzten Untis-Exports `GPU002.txt` (Extra 2b) an einer realen Untis-Installation sowie späteres Review zu komfortableren SVWS-Rückwegen.

Die ausführliche Übersicht samt bekannten Prüflücken steht in `ROADMAP.md`.

---

## Wo Sie am besten anfangen

| Wenn Sie … | lesen Sie |
| --- | --- |
| in fünf Minuten wissen wollen, worum es geht | `gesamtwerkzeug-kurzfassung.md` |
| die Idee prüfen oder an Ihrer Schule besprechen wollen | `gesamtwerkzeug-hauptentwurf.md`, Abschnitte 1, 3, 4 und 6 |
| wissen wollen, wie die Daten aufgebaut sind und woher sie kommen | `gesamtwerkzeug-hauptentwurf.md`, Abschnitte 2 und 7 (Schaubild in Abschnitt 2.1) |
| wissen wollen, wie die Oberfläche aufgebaut ist und bedient wird | `ui-ux-konzept.md` (frühe Wireframe-Skizzen: `ui-ux-mockups.html`) |
| wissen wollen, wie der SVWS-Import und sichere Exporte ablaufen | `svws-import-export.md` |
| einen vollständigen, erfundenen Schuldatensatz (alle 22 Tabellen, 78 Lehrkräfte, GVP & UV) prüfen möchten | `musterschule/README.md` (`musterschule.json` und `erzeuge_musterschule.py`) |
| wissen wollen, wie Fachwerk technisch umgesetzt, betrieben und abgesichert wird | `umsetzungsplan.md` |
| eine Rechtsaussage nachprüfen wollen | die acht Berichte in `recherche/`, jeweils mit Fundstellen |

Die Dateien mit der Endung `.md` sind einfache Textdateien, die hier direkt formatiert angezeigt werden. `gesamtwerkzeug-datenmodell.html` enthält das Datenmodell-Schaubild offline für den Browser.

## Was Sie wissen sollten

- Konzept, Recherchen und Programmcode sind mit Unterstützung von KI-Modellen entstanden und durch unabhängige KI-Reviews geprüft worden. Die Rechercheberichte in `recherche/` stammen von einzelnen Agenten und sind in der Ich-Form geschrieben.
- Das Projekt bietet keine Rechtsberatung. Bei jeder Rechtsaussage steht, ob sie am Wortlaut der Vorschrift gelesen wurde, nur auf einer Sekundärquelle beruht oder ungeprüft ist. Bitte prüfen Sie vor einer Entscheidung immer die amtliche Quelle.
- Datenschutz und Mitbestimmung sind schulseitig zu klären. Abschnitt 6.4 des Hauptentwurfs sammelt die offenen Fragen für Lehrerrat und Datenschutzbeauftragte.
- Alle Personen, Kürzel und Zahlen in den Beispielen und in `musterschule/` sind vollständig erfunden.
- Ausgangspunkt ist ein Gymnasium in NRW mit SVWS-Server; Datenmodell und Anwendung sind für andere Schulformen offen angelegt.
- Das Projekt steht in keiner Verbindung zum Schulministerium NRW oder zum SVWS-Projekt.

## Rückmeldung & Verwendung an Ihrer Schule

Rückmeldungen aus der Schulpraxis sind über den Reiter **„Issues“** auf GitHub herzlich willkommen – bitte nennen Sie dort niemals echte Namen oder Angaben aus Ihrem Kollegium, denn dieses Repository ist öffentlich.

Wenn Sie Fachwerk für Ihre eigene Schule anpassen oder mit eigenen Daten testen möchten, legen Sie schulspezifische Notizen, Konfigurationen und Daten strikt getrennt in einem privaten, nicht öffentlichen Repository (z. B. mit diesem Repository als Git-Submodul) ab.

## Lizenz

- **Konzept, Texte und Dokumentation (`*.md`, Diagramme):** [Creative Commons Namensnennung 4.0 International](https://creativecommons.org/licenses/by/4.0/deed.de) (CC BY 4.0, siehe `LICENSE`).
- **Programmcode (`packages/`, `apps/`, `scripts/`, `musterschule/erzeuge_musterschule.py`):** **EUPL-1.2** (*European Union Public Licence*, siehe `LICENSE-CODE`).
- **SVWS-Katalogzuordnungen (`packages/svws/src/asd.ts`):** Katalog-IDs und Bezeichnungen abgeleitet aus dem SVWS-Server-Projekt (© Ministerium für Schule und Bildung NRW, **BSD-3-Clause**) auf Basis der ASD-Schlüssel NRW. Zitate aus Gesetzen, Verordnungen und Erlassen sind amtliche Texte und von der Lizenz nicht erfasst.
