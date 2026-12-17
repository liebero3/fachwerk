# Fachwerk: Umsetzungsplan – Technik, Architektur, Betrieb und Ausbaustufen (B5)

**Status:** Konzeptdokument zu Roadmap-Schritt B5, Stand 17. Dezember 2026.  
**Voraussetzung:** Dieses Dokument beschreibt, *wie* Fachwerk gebaut, betrieben und schrittweise eingeführt wird. Programmiert wird erst nach ausdrücklicher Freigabe dieses Plans und Klärung der offenen Entscheidungen in Abschnitt 8.

Grundlagen sind `gesamtwerkzeug-hauptentwurf.md` (4. Fassung nach Review vor B5), `ui-ux-konzept.md`, `svws-import-export.md` und der synthetische Testdatensatz in `musterschule/`.

---

## 1. Technische Leitprinzipien

Eine Schul-Webanwendung scheitert selten an fehlenden Funktionen, sondern an Betriebsaufwand, Netzwerkgrenzen und schleichendem Auseinanderlaufen von Modell, Import und Oberfläche. Für die Umsetzung gelten deshalb sechs verbindliche Leitprinzipien:

1. **Null-Cloud- und Offline-Fähigkeit im Verwaltungsnetz:** Der Kern läuft ohne Internetzugriff. Alle Schriftarten, Skripte, Icons und Diagramm-Bibliotheken werden lokal ausgeliefert (keine externen CDNs).
2. **Sparsamer Betrieb (geringe Komplexität):** Keine verteilten Microservices, keine schweren Message-Broker, keine komplizierten Build-Ketten. Ein sauber paketierter Kern, ein portabler lokaler Extraktor und – ab Ausbaustufe 4 – ein schlanker Eingabeteil für Lehrkräfte.
3. **Eine maschinenlesbare Quelle der Wahrheit für das Datenmodell:** Tabellen, Primär- und Fremdschlüssel, Wertebereiche, Migrationen, Validatoren, das Diagramm (`gesamtwerkzeug-datenmodell.html`) und der Musterschul-Generator werden aus **einer** zentralen Schemabeschreibung abgeleitet.
4. **Datenschutz durch Technikgestaltung:** Minimaler zweistufiger SVWS-Import über den lokalen Extraktor (keine Schüler-Einzeldaten, keine `Credentials`/`Benutzer`), physische Netztrennung zwischen Kern und Lehrkräfte-Eingabeteil, strikte Trennung der Schutzklassen 1, 2 und 3 in Datenbank, API und Exporten.
5. **Reproduzierbare, ehrliche Rechnungen:** Kein „Auto-Verteilen“, keine versteckten Rundungen. Jeder Import, jede Summenprobe und jede Hochrechnung (einschließlich des Ganzkurs-Korridors) folgt deterministischen, nachprüfbaren Regeln.
6. **Inkrementeller Nutzen nach Rechts- und Risikosicherheit:** Die Ausbaustufen folgen exakt der Reihenfolge aus Abschnitt 7.8 des Hauptentwurfs – beginnend mit reinen Testdaten (Stufe 0) und Daten der Schutzklasse 1 (Stufen 1–3), bevor personenbezogene Selbstauskünfte und Vereinbarungen (Stufe 4) nach datenschutz- und mitbestimmungsrechtlicher Klärung hinzukommen.

---

## 2. Systemarchitektur: Drei schlanke Bausteine

Netz-Erreichbarkeit und Anmeldung (OIDC) sind strikt getrennt. Die Gesamtarchitektur besteht aus drei klar abgegrenzten Bausteinen:

```mermaid
flowchart LR
    subgraph SVWS_UMG["SVWS-Umgebung (z. B. Citrix / Rechenzentrum)"]
        SVWS["SVWS-Server / SchILD-NRW 3"]
        BAK["SQLite-Sicherung (.sqlite / .zip)"]
        EXT["Baustein 2: Lokaler Extraktor (read-only)"]
        SVWS -->|"regulärer Export"| BAK
        BAK -->|"read-only, ohne Credentials/Schülerzeilen"| EXT
    end

    subgraph VNETZ["Verwaltungsnetz (abgeschirmt, ohne Internet)"]
        KERN["Baustein 1: Fachwerk-Kern (Web-App + DB)"]
        SL["Schulleitung / Stellvertretung / Sekretariat"]
        SL <--> KERN
    end

    subgraph EXT_NETZ["Schul-Hosting / DMZ (ab Stufe 4)"]
        PORTAL["Baustein 3: Schlanker Eingabeteil (Lehrkräfte)"]
        OIDC["Schul-OIDC (z. B. Keycloak, erweiterbar)"]
        LK["Lehrkräfte (Browser)"]
        LK <--> PORTAL
        PORTAL <-->|"OIDC-Login"| OIDC
    end

    EXT -->|"schmales Importpaket (.json/.zip + Prüfsumme)"| KERN
    KERN -->|"Weg 1: Übergabeliste (PDF/XLSX) + Rückkontrolle"| SVWS
    KERN -->|"Weg 2: GPU002.txt (nur Stundenplanung)"| UNTIS["Untis (Stundenplanung)"]
    KERN <-->|"verschlüsselte Pakete (Personenblatt / Wünsche)"| PORTAL
```

### Baustein 1: Fachwerk-Kern (Verwaltungsnetz)

- Enthält die Datenbank, die gesamte Fachlogik (Fachbilanz, Vorschau, Ganzkurs-Korridor, UV-Abgleich, GVP-Erzeugung, Prüfliste, Summenprobe) und die Web-Oberfläche für Schulleitung, Stellvertretung und Sekretariat.
- Kein eingehender Netzwerkzugriff aus dem Internet oder dem pädagogischen Netz.
- Anmeldung im Verwaltungsnetz wahlweise über das dortige OIDC/SSO (sofern erreichbar) oder lokale Verwaltungs-Konten mit verpflichtender Zwei-Faktor-Anmeldung (TOTP) für die Schulleitung.

### Baustein 2: Lokaler SVWS-Extraktor

- Läuft auf dem Arbeitsplatz oder Server, auf dem die SVWS-SQLite-Sicherung (`.sqlite` oder `.zip`) abgelegt wird – vollständig lokal, ohne eigene Datenbank und ohne Netzverbindung.
- Öffnet die Sicherung ausschließlich mit `mode=ro` (URI `file:...?mode=ro`), prüft `Schema_Status`, liest `Credentials` und `Benutzer` **niemals**, zählt Jahrgangsstärken und Kursgrößen lokal aus, dedupliziert `SchuelerLeistungsdaten` lokal (gemäß `svws-import-export.md`, Abschnitt 4) und schreibt ein kompaktes, prüfsummengesichertes Paket (`fachwerk-import.v1.json` / `.zip`).
- Vorteil für die Fehleranfälligkeit: Der Extraktor teilt sich die gesamte Parser- und Prüflogik als gemeinsames Paket mit dem Kern und prüft die Schema-Revision schon beim Erzeugen – eine unpassende Sicherung scheitert sofort vor Ort mit klarer Meldung.

### Baustein 3: Ausgelagerter OIDC-Eingabeteil für Lehrkräfte (ab Ausbaustufe 4)

- Folgt dem bewährten Muster des externen Notenmanagers (ENM) des SVWS: ein minimaler Web-Dienst außerhalb des Verwaltungsnetzes (z. B. im Schul-Hosting oder in einer DMZ des Schulträgers neben Keycloak).
- **Anmeldung:** Erweiterbare OIDC-Konfiguration (`issuer_url`, `client_id`, konfigurierbare Claim-Zuordnung wie `sub` oder `preferred_username` → interne `person_id` über eine Zuordnungstabelle im Kern; kein Klartext-Abgleich über Namen). Standard-Startprovider ist **Keycloak**; weitere OIDC-Provider (Logineo NRW, IServ, Entra ID) lassen sich über Konfiguration ohne Codeänderung anbinden.
- **Datenumfang im Eingabeteil (streng minimal):** Enthält für jede Lehrkraft ausschließlich ihren eigenen Personenblatt-Ausschnitt (Stammdaten-Kurzform, aktuelle Einsätze, formale Qualifikationen, eigene Wünsche, eigene Vereinbarungen) – keine Daten anderer Personen, keine Abgangsdaten, keine Varianten, keine Schulleitungs-Sichten.
- **Paketaustausch mit dem Kern:** Verschlüsselte, signierte JSON-Pakete (z. B. `age` oder AES-256-GCM + Ed25519-Signatur mit getrennten Schlüsselpaaren für Hin- und Rückrichtung):
  - *Standard (ohne Netzöffnung):* Datei-Export aus dem Kern → Hochladen im Eingabeteil (z. B. vor der Selbstauskunft und nach Schuljahresbeginn), Rücklauf-Paket wieder im Kern einlesen.
  - *Optional (falls ausgehender HTTPS-Pull aus dem Verwaltungsnetz erlaubt ist):* Der Kern holt neue Rückläufe aktiv per ausgehender HTTPS-Verbindung ab; der Kern selbst bleibt auch dann von außen nicht erreichbar.

---

## 3. Festgelegter Technik-Stack: TypeScript Full-Stack

Entscheidung des Auftraggebers (17. Dezember 2026) für den schulnahen Eigenbetrieb (**H2**): Fachwerk wird durchgängig in **TypeScript** umgesetzt. Da die Fachlogik bislang nur als Konzept (und noch nicht als Produktivcode) vorliegt, entsteht kein Portierungsaufwand; lediglich der Musterschul-Generator kann in Stufe 0 wahlweise als Test-Hilfsskript weiterlaufen oder direkt auf TypeScript umgestellt werden.

| Schicht | Festgelegte Technik | Begründung |
| --- | --- | --- |
| **Sprache & Typisierung** | **TypeScript** durchgängig (Backend, Frontend, Extraktor) + **Zod** / JSON-Schema | Eine einzige Typdefinition von der Datenbank über API und Importpaket bis in die Browser-Oberfläche; sehr hohe Sicherheit gegen Feld- und Status-Abweichungen. |
| **Web-Framework & UI** | **Next.js (App Router) + React + Tailwind CSS** (`output: "standalone"`, ausschließlich lokale bzw. System-Schriften – kein `next/font/google`, keine CDNs) | Stark für die interaktive UV-Gesamtmatrix (80 Lehrkräfte × 20 Fächer, Live-Salden, Filter-Chips, Detail-Schubladen), verbreiteter Standard für langlebige Webanwendungen und 100 % offline-fähig im Verwaltungsnetz. |
| **Anmeldung (OIDC)** | **Auth.js / NextAuth** mit offener OIDC-Provider-Konfiguration (z. B. Keycloak als erster Provider, erweiterbar) | Saubere, bewährte OIDC-Anbindung für den ausgelagerten Lehrkräfte-Eingabeteil (ab Stufe 4) und – sofern im Verwaltungsnetz erreichbar – auch für den Kern. |
| **Datenbank** | **SQLite 3** (WAL-Modus, `PRAGMA foreign_keys = ON`) mit **Drizzle ORM** und SQL-Migrationen | Für 80–250 Lehrkräfte extrem schnell und wartungsarm im Eigenbetrieb (H2); einzelne Datei für konsistente Sicherungen über die SQLite Backup API. Über Drizzle bei Bedarf später auf **PostgreSQL** übertragbar. |
| **Lokaler SVWS-Extraktor** | Ebenfalls **TypeScript** mit eingebautem **`node:sqlite`** (Node 22+) bzw. **`bun:sqlite`** (`bun build --compile` als einzelne ausführbare Datei für Windows/Linux) | Nutzt dieselben Zod-Schemas und Validierungsregeln wie der Kern und vermeidet native C++-Build-Probleme auf Verwaltungs-Arbeitsplätzen. |
| **Excel-Formulare (Fachschaften)** | **`exceljs`** (`.xlsx` mit Schreibschutz auf ID- und Vorbelegungsspalten) + CSV-Fallback | Lehrkräfte und Fachschaften füllen Vorlagen in Excel, LibreOffice Calc oder OnlyOffice aus; geschützte Metadaten sichern idempotenten Rücklauf. |
| **Druck & PDF (GVP, Übergabeliste)** | **Typst** (lokales Binary) oder HTML/CSS `@media print` | Saubere, reproduzierbare PDF-Ausgaben für die drei GVP-Profile und Übergabelisten, 100 % offline. |
| **Tests & Auslieferung (H2)** | **Vitest** + Testing Library; OCI-Container (**Docker / Podman** mit `compose.yaml`) + verschlüsseltes Backup-Skript | Einheitliche, wiederholbare Installation auf einem kleinen Linux-Server im Verwaltungsnetz; ab Stufe 4 zweiter schlanker Container für den OIDC-Eingabeteil beim Schul-Hosting. |

*Offline-Regel für Next.js im Verwaltungsnetz:* Im Build dürfen keinerlei externe Schriftarten oder Skripte eingebunden werden (System- oder lokal gebündelte Schriften, `output: "standalone"`, strenge Content-Security-Policy).

---

## 4. Modell-Ergänzungen und verbindliche Fachregeln für die Umsetzung

Das Review vor B5 hat mehrere technische Lücken benannt, die zu Beginn der Umsetzung als verbindlicher Bestandteil der maschinenlesbaren Schemabeschreibung (`schema/fachwerk.schema.json`) festgelegt werden:

### 4.1 Externe Schlüssel und Zuordnungstabellen

Damit Import, Rückkontrolle und Exporte (Übergabeliste, `GPU002.txt`) ohne Freitext-Raten funktionieren, ergänzt die Umsetzungs-DDL die 22 fachlichen Tabellen um eine schmale Zuordnungsschicht:

| Tabelle / Ergänzung | Felder | Zweck |
| --- | --- | --- |
| `person_extern` | PK `(person_id, quelle)`, `extern_id`, `gu_id`, `oidc_sub` | Stabiler Abgleich gegen SVWS (`K_Lehrer.ID`/`GU_ID`) und OIDC-Anmeldung (`sub` bzw. konfigurierter Claim). |
| `fach_extern` | PK `(quelle, svws_fach_krz)`, FK `fach_id`, `statistik_krz` | `n:1`-Zuordnung mehrerer SVWS-Fachkürzel (z. B. `F6`, `F0`) auf ein Fachwerk-Fach `fach_id` für Import und Exporte. |
| `klasse_extern` | PK `(plan_id, klassen_kuerzel)`, `jahrgang`, `svws_klasse_id`, `vklasse_kuerzel` | Exaktes `Klassen.Klasse` für Übergabeliste, `GPU002.txt`, Klassenleitungen und `vorgaenger_id`. |
| `lerngruppe` (Ergänzung) | `svws_kurzbez` (optional), `klassen_kuerzel` (optional) | Exaktes `Kurse.KurzBez` für Kurse bzw. Klassenbezug für Klassenverband. |
| `qualifikation_extern` | PK `(quelle, katalog_id)`, FK `qualifikation_id` | Auflösung der SVWS-ASD-Lehrbefähigungs-Katalog-IDs (mitgelieferter BSD-3-Katalog). |

### 4.2 Ziel-6-Vorgänge, GVP-Fassungen und Rückmeldungen

| Tabelle | Felder | Zweck |
| --- | --- | --- |
| `besetzungsvorgang` | PK `vorgang_id`, FK `aufgabe_id`, FK `plan_id`, `status` (`in_ausschreibung`, `uebergabe_laeuft`), `ausschreibung_am`, `besetzt_ab`, `uebergabe_bis`, `notiz` | Konkrete Fristen für offene `NN`-Ausschreibungen und laufende Übergaben (getrennt vom berechneten Grundstatus `besetzt` / `offen_nn`). |
| `gvp_fassung` | PK `fassung_id`, FK `plan_id`, `versionsnummer`, `stand`, `geprueft_am`, `benehmen_am`, `genehmigung_am`, `aktenzeichen`, `bemerkung` | Nachweis der jährlichen GVP-Prüfung (BASS 21-02 Nr. 7), des Benehmens (Nr. 5 Ziffer 2) und der Aufgabenkatalog-Genehmigung (Nr. 5 Ziffer 4). |
| `rueckmeldung` | PK `rueckmeldung_id`, FK `person_id`, `bezug_typ`, `bezug_id`, `text`, `status` (`offen`, `erledigt`), `erstellt_am`, `erledigt_am` | Ziel für „Unstimmigkeit melden“ aus dem Lehrkräfte-Personenblatt (Schutzklasse 1, nach Erledigung gemäß Frist löschbar). |
| `aenderungsprotokoll` | PK `log_id`, `zeitpunkt`, `benutzer_kennung`, `tabelle`, `datensatz_id`, `aktion`, `alt_wert_json`, `neu_wert_json` | Nachvollziehbarkeit von Entscheidungen und Planungsänderungen in Schutzklasse 1 (Wünsche der Klasse 2 werden darin nur ohne Inhalt protokolliert). |

### 4.3 Vereinheitlichte Fachregeln

1. **Voraussetzungen für Unterricht (ein Mechanismus):** Für Unterrichtsaufgaben gilt `fach_id` + `stufe` als Prüfkriterium; die Erfüllung ergibt sich eindeutig aus `qualifikation.art` in fester Rangfolge **Lehrbefähigung > Unterrichtserlaubnis > Unterrichtspraxis > fachfremd**. Für Aufgaben außerhalb des Unterrichts bleibt die explizite Tabelle `voraussetzung(aufgabe_id, qualifikation_id, pflicht)`.
2. **Berechnete statt redundant gespeicherter Felder:**
   - `v_einsatz_unterricht` wird als SQL-Sicht je Halbjahr aus `zuteilung` (`ebene = 'Entscheidung der Schulleitung'`, gefiltert nach `lerngruppe.gilt_in`) berechnet.
   - Das Soll der Klassenleitungen (`A_GVP_KL`) wird automatisch aus `SUM(jahrgangsgeruest.zuege)` des Planstands abgeleitet.
   - `besetzungsstatus` wird aus `einsatz` gegen `bedarf` berechnet (`besetzt` bei Ist ≥ Soll je Rolle, `offen_nn` bei Ist = 0) und nur durch aktive Zeilen in `besetzungsvorgang` (`in_ausschreibung`, `uebergabe_laeuft`) überlagert.
3. **Verbindlicher Algorithmus für den Ganzkurs-Korridor (Sek II):**
   - Für jedes Fach, jeden Oberstufenjahrgang (`EF`, `Q1`, `Q2`) und jede Kursart (`GK`, `LK`) werden die aktuellen Schülerzahlen `sus_ist`, die aktuelle Kurszahl `k_ist` und die prognostizierte Schülerzahl `sus_prog` (aus `jahrgangsgeruest` + `eingangsprognose` + `uebergangsannahme`, inkl. additivem `zuzug_extern`) bestimmt.
   - **Untergrenze (`k_min`, Auffüllen bis Richtgröße):** `ceil(sus_prog / kurs_max)` mit `kurs_max_gk` (Standard 28) bzw. `kurs_max_lk` (Standard 24), mindestens 1 Kurs sofern das Fach in diesem Jahrgang angeboten wird und `sus_prog >= kurs_min` (konfigurierbar, Standard 10 für GK, 12 für LK).
   - **Obergrenze (`k_max`, konstante mittlere Kursgröße):**
     - Grundkurse: `ceil(sus_prog / (sus_ist / k_ist))` (begrenzt nach unten durch `k_min`).
     - Leistungskurse (Standardmodus „LK-Teilung erst über Richtgröße“): `ceil(sus_prog / kurs_max_lk)` – ergibt im Beispiel Chemie 2033/34 exakt den dokumentierten Korridor **54 bis 63 Stunden** (Sek I 32 + Sek II 22 bis 31). Optional zuschaltbarer konservativer Modus („auch LK nach mittlerer Kursgröße teilen“: `ceil(sus_prog / (sus_ist / k_ist))`) ergibt im selben Beispiel 54 bis 73 Stunden und wird in der Oberfläche klar ausgewiesen.
4. **Planstand-Lebenszyklus & Varianten-Übernahme:**
   - Zustandsübergänge: `Planung → gültig → abgeschlossen`; Varianten entstehen nur von `Planung` oder `gültig` und enden in `übernommen` (ersetzt Hauptplan `Planung` mit automatischer Umschlüsselung von `wunsch.lerngruppe_id` und `lerngruppe.vorgaenger_id` über `basis_lerngruppe_id`) oder `verworfen`.
   - Übergang `Planung → gültig` durch ersten SVWS-Import: Inhaltlich übereinstimmende `geplant`-Zeilen werden automatisch als `importiert` bestätigt; nur echte Abweichungen landen auf der Prüfliste.

---

## 5. Ausbaustufen und Meilensteine (nach Abschnitt 7.8)

Jede Stufe liefert ein in sich nutzbares, prüfbares Zwischenergebnis und endet mit einer konkreten Abnahmeprobe:

| Stufe | Fokus & Schutzklasse | Lieferumfang | Abnahmeprobe |
| --- | --- | --- | --- |
| **Stufe 0 – Fundament & Testdaten** | Keine echten Daten (nur Musterschule & synthetische SVWS-SQLite) | Maschinenlesbare Schemabeschreibung, Kern-Grundgerüst + Migrationen, **lokaler SVWS-Extraktor** + Import-Assistent (Prüfliste + Summenprobe gegen Detailtabellen), Aktualisierung der Mockups/UI-Vorlagen auf A4+Review-Stand, lokale Mermaid/SVG-Erzeugung für das Datenmodell | Deterministischer Import einer synthetischen SVWS-SQLite-Datei; Lückenprobe mit `musterschule.json`; `PRAGMA foreign_key_check` = 0 Fehler; Offline-Test ohne Internet |
| **Stufe 1 – Unterricht & Mehrjahresvorschau** | Schutzklasse 1 *(erster möglicher Echt-Probelauf nach Datenschutz-Klärung, ROADMAP Block D)* | Arbeitsräume **Lagebild** (Basis) und **Fächer & Vorschau**: Fachbilanz, Fachpotenzial, Variantenvergleich, Abgangs- und Mehrjahresvorschau inkl. Prognoseszenarien und Ganzkurs-Korridor, Grundlagen der Ausschreibung | **Erfolgsproben 1–4** aus Abschnitt 7.8 (Summenprobe, Lückenprobe, Rückschau an abgeschlossenem Schuljahr, Aufwandsprobe) |
| **Stufe 2 – Aufgabenkatalog, GVP & Fristen** | Schutzklasse 1 | Arbeitsraum **Aufgaben & GVP** + **Sekretariat-Einstieg**: Aufgabenkatalog, Ein-Personen-Aufgaben (4 Zustände), Anrechnungsbilanz je Topf, Schulprogramm-Deckung, Fristenliste (Nachweise, Wahlämter, Befristungen), `gvp_fassung`, **3 synchrone GVP-Ausgaben (PDF/Druck)** | Vollständiger GVP-Export der drei Profile aus einem Bestand; Fristen- und Anrechnungsprobe |
| **Stufe 3 – Unterrichtsverteilung mit Fachschaften** | Schutzklasse 1 | Arbeitsraum **Unterrichtsverteilung** (5-Schritte-Stepper): Jahrespaar (`gilt_in`), 📌-Vorbelegungen, optionaler Fachrahmen, idempotenter Excel/CSV-Formular-Export & -Import, fächerübergreifender Abgleich (Konfliktliste + Gesamtmatrix + Entscheidungs-Schublade), **Weg 1 Übergabeliste + Rückkontroll-Import**, optional **Weg 2 Untis `GPU002.txt`** | Kompletter UV-Durchlauf auf Musterschule inkl. HOF-Konflikt und Variante; Rückkontroll-Import erkennt absichtlich vergessene SVWS-Änderungen; Praxisprüfung `GPU002.txt` an realer Untis-Installation |
| **Stufe 4 – OIDC-Eingabeteil, Selbstauskunft & Vereinbarungen** | Schutzklassen 2 & 3 *(erst nach Mitbestimmung/Datenschutz)* | **Baustein 3 (ausgelagerter OIDC-Eingabeteil)** mit Keycloak als erstem Provider (offen für weitere OIDC-Provider), verschlüsselter Paketaustausch, Lehrkräfte-Personenblatt, Wünsche (`wunsch` mit Sichtbarkeitsstufen & automatischem Verfall), Vereinbarungen (`vereinbarung` inkl. `ruecksprache_bis`), Rückmeldungen | Ende-zu-Ende-Test des verschlüsselten Paketaustauschs; Rollen- und Schutzklassen-Audit (SL darf Klasse 2 nie schreiben; Lehrkraft sieht nie fremde Daten) |

---

## 6. Querschnittsthemen und Betrieb

### 6.1 Querschnitts-Anforderungen (von Stufe 0 an eingebaut)

- **Optimistische Sperren:** Jede bearbeitbare Planungsentität (insbesondere `planstand`, `aufgabe`, `zuteilung`, `einsatz`) trägt eine `version`-Ganzzahl. Speichern mit veralteter Version wird abgewiesen und zeigt den Konflikt, statt die Änderung der Stellvertretung still zu überschreiben.
- **Idempotenter Formular-Rücklauf:** Jede Fachschaftsvorlage enthält versteckte/geschützte Kopf- und Zeilenmetadaten (`plan_id`, `fach_id`, `formular_version`, `lerngruppe_id`, `export_hash`). Zweimaliges Einlesen derselben Datei verändert den Bestand kein zweites Mal; veraltete Vorlagen nach einer Lerngruppen-Änderung werden beim Einlesen erkannt und auf der Prüfliste gemeldet.
- **Barrierefreiheit (BITV NRW / WCAG 2.1 AA):** Öffentliche Stellen in NRW unterliegen bei Beschäftigten-Webanwendungen den Barrierefreiheitsvorgaben *(genauer Geltungsumfang für schulinterne Werkzeuge vor Produktiveinsatz zu prüfen)*. Von Beginn an einzuplanen: saubere HTML-Landmarks, vollständige Tastaturbedienbarkeit (inkl. Schubladen und Tabellen), Fokusführung, ausreichende Kontraste (≥ 4,5:1) und keine reine Farbcodierung (immer Text/Symbol zusätzlich zur Ampelfarbe).
- **Sicherheits-Grundschutz:** CSRF-Schutz, strenge Content-Security-Policy (keine externen Skripte/Fonts), serverseitige Validierung jeder Eingabe, verschlüsselte Übertragung (TLS) auch im Verwaltungsnetz, parametrisierte SQL-Abfragen ohne dynamische String-Verkettung.

### 6.2 Betrieb, Sicherung und Ziel-Betriebsmodell (H2)

**Festgelegtes Ziel-Betriebsmodell (17. Dezember 2026): H2 – schulnaher Eigenbetrieb** (die Architektur bleibt für **H1 – Schulträger/Rechenzentrum** uneingeschränkt offen).

| Betriebsmodell | Kern (Verwaltungsnetz) | Eingabeteil (ab Stufe 4) | Stärken / Voraussetzungen |
| --- | --- | --- | --- |
| **H2 – Schulnaher Eigenbetrieb** *(festgelegtes Ziel)* | Kleiner Linux-Server / Mini-PC im Verwaltungsnetz der Schule (Podman/Docker, automatisches verschlüsseltes Backup) | Schlanker Container beim bestehenden Schul-Hosting (neben Keycloak) – in Stufen 1–3 noch nicht nötig | Schnell erprobbar, volle Kontrolle vor Ort; klare Zuständigkeit für Updates, Backups und Vertretung bei Ausfall der betreuenden Person einplanen. |
| **H1 – Schulträger / Rechenzentrum** *(Option)* | VM oder Container im Verwaltungsnetz des Trägers | Container in Schul-DMZ neben bestehendem Keycloak/SSO | Zentrale Betriebsführung und Datensicherung durch den Träger; längere Abstimmungswege. |

**Datensicherung (Pflicht in beiden Optionen):**
- Keine Dateikopie einer laufenden SQLite-Datenbank! Tägliche konsistente Sicherung über die **SQLite Online Backup API** (oder bei PostgreSQL `pg_dump`), anschließend verschlüsselt abgelegt (z. B. `restic` / verschlüsseltes Träger-Backup) mit halbjährlicher Wiederherstellungsprobe.
- Getrennte Instanzen für **Test/Schulung** (mit Musterschul-Daten) und **Produktivbetrieb**.

---

## 7. Festgelegte Lizenzierung von Code und Drittkatalogen

Entscheidung des Auftraggebers (17. Dezember 2026) für eine **duale Lizenzstruktur** im öffentlichen Repository `liebero3/fachwerk`:

1. **Konzept, Texte und Dokumentation (`*.md`, Diagramme):** bleiben unter **CC BY 4.0** (`LICENSE`).
2. **Programmcode (Kern, Extraktor, Eingabeteil sowie ab Stufe 0 auch `musterschule/erzeuge_musterschule.py`):** steht unter **EUPL-1.2** (*European Union Public Licence*, offizielle deutsche Fassung, Copyleft auch im Netzbetrieb; die vollständige `LICENSE-CODE`-Datei wird zum Start von Stufe 0 hinterlegt).
3. **Mitgelieferte SVWS-ASD-Kataloge (Fächer, Lehrbefähigungen, Anrechnungs-/Mehr-/Minderleistungs-Schlüssel):** Stammen aus dem SVWS-NRW-Projekt und stehen dort unter **BSD-3-Clause** (am Quelltext geprüft). BSD-3-Clause lässt sich problemlos in ein EUPL-1.2-Projekt einbinden; die Kataloge werden sauber getrennt in `third_party/svws-kataloge/` samt vollständiger BSD-3-Lizenzdatei und Copyright-Hinweis des Ministeriums abgelegt. *(Hinweis: Ein direktes Übernehmen von EUPL-1.2-Code zurück in das BSD-3-SVWS-Repository wäre wegen des Copylefts nur über eine gesonderte Lizenzierung der Urheber möglich.)*

---

## 8. Stand vor der ersten Codezeile (Stufe 0)

Die technischen Grundentscheidungen vor Stufe 0 sind damit getroffen:

- [x] **Code-Lizenz:** **EUPL-1.2** (Texte weiterhin CC BY 4.0, SVWS-Kataloge BSD-3-Clause).
- [x] **Technik-Stack:** **Next.js + React + TypeScript + Tailwind CSS + Drizzle ORM + SQLite + Auth.js (OIDC) + Zod + Vitest** (lokaler Extraktor ebenfalls in TypeScript mit eingebautem `node:sqlite`/`bun:sqlite`).
- [x] **Ziel-Betriebsmodell:** **H2 (schulnaher Eigenbetrieb)**, offen für H1.
- [ ] **Ausdrückliche Programmierungs-Freigabe für Stufe 0:** Start der Umsetzung auf reinen Testdaten/Musterschule (ohne echte Schuldaten), sobald der Auftraggeber dafür grünes Licht gibt.

Unabhängig von Stufe 0 bleiben für den späteren Echtbetrieb auf der Agenda (`ROADMAP.md`, Block D):
- Datenschutz- und Mitbestimmungsklärung (Abschnitt 6.4) sowie Ergänzung der Kollegiumsnamen in der lokalen Sperrliste vor jedem Ablegen echter Personaldaten,
- **späteres Review zum SVWS-Rückweg** (ob neben Übergabeliste + Rückkontroll-Import weitere sichere Schreibwege wie SchILD-NRW-3 `Kurse.dat` oder direkter SVWS-REST-`PATCH`-Zugriff praktisch nutzbar sind),
- Praxisprüfung von `GPU002.txt` an einer realen Untis-Installation.
