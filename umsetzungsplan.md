# Fachwerk: Umsetzungsplan – Technik, Architektur, Betrieb und Ausbaustufen (B5)

**Status:** Konzeptdokument zu Roadmap-Schritt B5 (geschärft nach Dreier-Diskussion vor Stufe 0), Stand 17. Dezember 2026.  
**Voraussetzung:** Dieses Dokument beschreibt, *wie* Fachwerk gebaut, betrieben und schrittweise eingeführt wird. Die Stufen 0 bis 4 einschließlich Stufe 2b (`GPU002.txt`), Ausfall-Ringtausch und H2-Betrieb/Löschkonzept sind umgesetzt (Stand siehe Abschnitt 8 und `ROADMAP.md`).

Grundlagen sind `gesamtwerkzeug-hauptentwurf.md` (4. Fassung nach Review und Dreier-Diskussion), `ui-ux-konzept.md`, `svws-import-export.md` und der synthetische Testdatensatz in `musterschule/`.

---

## 1. Technische Leitprinzipien

Eine Schul-Webanwendung scheitert selten an fehlenden Funktionen, sondern an Betriebsaufwand, Netzwerkgrenzen und schleichendem Auseinanderlaufen von Modell, Import und Oberfläche. Für die Umsetzung gelten deshalb sechs verbindliche Leitprinzipien:

1. **Null-Cloud- und Offline-Fähigkeit im Verwaltungsnetz:** Der Kern läuft ohne Internetzugriff. Alle Schriftarten, Skripte, Icons und Diagramm-Bibliotheken werden lokal ausgeliefert (keine externen CDNs).
2. **Sparsamer Betrieb (geringe Komplexität):** Keine verteilten Microservices, keine schweren Message-Broker, keine komplizierten Build-Ketten. Ein sauber paketierter Kern, ein portabler lokaler Extraktor und – ab Ausbaustufe 4 – ein schlanker Eingabeteil für Lehrkräfte.
3. **Eine typisierte Quelle der Wahrheit für das Datenmodell:** Das **Drizzle-TypeScript-Schema (`packages/schema`)** zusammen mit **Zod-Verträgen** ist die einzige Quelle für Datenbank, Migrationen, Fachlogik und Oberfläche – ohne einen fragilen eigenen JSON-zu-Drizzle-Codegenerator. Ein abgeleitetes JSON-Schema entsteht gezielt nur als Austauschvertrag für das Importpaket (`fachwerk-import.v1.json`).
4. **Datenschutz durch Technikgestaltung:** Minimaler zweistufiger SVWS-Import über den lokalen Extraktor (keine Schüler-Einzeldaten, keine `Credentials`/`Benutzer`, amtliche Ermäßigungs-/Abwesenheitsgründe bleiben im Extraktor), clientseitige Ablehnung roher `.sqlite`-Dateien im Upload, physische Netztrennung zwischen Kern und Lehrkräfte-Eingabeteil, strikte Trennung der Schutzklassen 1, 2 und 3 in Datenbank, API und Exporten.
5. **Reproduzierbare, ehrliche Rechnungen:** Kein „Auto-Verteilen“, keine versteckten Rundungen. Stundenwerte werden als Festkomma-Ganzzahlen (Hundertstel-Stunden) gerechnet; jede Fachregel läuft als reine, deterministische Funktion mit automatisierten Tests (einschließlich der sechs Abfragen des Hauptentwurfs).
6. **Inkrementeller Nutzen nach Rechts- und Schuljahreskalender:** Die Datenschutzklärung (Block D) wird in **D1** (nur Verwaltungsdaten Klasse 1 – parallel zu Stufe 0) und **D2** (Selbstauskunft und Vereinbarungen) geteilt. Die Unterrichtsverteilung (Hauptzweck 1, Jahresfenster März–Juli, rein Klasse 1) rückt dadurch vor Aufgaben und GVP.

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

### Baustein 2: Lokaler SVWS-Extraktor (CLI & optional lokal im Browser)

- Läuft auf dem Arbeitsplatz oder Server, auf dem die SVWS-SQLite-Sicherung (`.sqlite` oder `.zip`) abgelegt wird – vollständig lokal, ohne eigene Datenbank und ohne Netzverbindung.
- **Zwei Ausführungswege über denselben Kern (`packages/svws`):** Die Extraktionslogik ist sauber vom SQLite-Lesetreiber getrennt. Dadurch läuft derselbe Extraktor sowohl als **Kommandozeilenprogramm (`node:sqlite`)** als auch **rein lokal im Browser über SQLite-WASM** (ohne Installation und ohne AppLocker-/SmartScreen-Hürde auf gehärteten Windows-/Citrix-PCs; die Rohdatei verlässt den Browser nicht, nur das erzeugte Importpaket wird gespeichert bzw. übertragen).
- Öffnet die Sicherung strikt schreibgeschützt (`mode=ro`, `immutable=1`, sicheres Aufräumen temporär entpackter `.zip`-Dateien), prüft die benötigten Tabellen und Spalten (`PRAGMA table_info`) sowie `Schema_Status`, liest `Credentials` und `Benutzer` **niemals**, ordnet amtliche Mehr-/Minderleistungs-Schlüssel (100–380) bereits lokal den Summenfeldern zu (Einzelgründe verlassen den Extraktor nie), zählt Jahrgangsstärken und Kursgrößen aus, dedupliziert `SchuelerLeistungsdaten` lokal (`svws-import-export.md`, Abschnitt 4) und schreibt ein kompaktes, prüfsummengesichertes Paket (`fachwerk-import.v1.json`).
- **Diagnosemodus ohne Personenbezug:** Ein eigener Aufruf erzeugt ausschließlich Tabellen-, Spalten-, Summen- und Datenqualitäts-Zählungen ohne Namen oder Kürzel – so lässt sich die Datenlage einer Schule schon vor der rechtlichen Freigabe prüfen.
- **Schutz im Kern:** Die Upload-Oberfläche weist rohe `.sqlite`-Dateien (Magic Bytes `SQLite format 3`) bereits clientseitig im Browser ab; `apps/kern` besitzt architektonisch keinen Code zum Öffnen roher SVWS-SQLite-Dateien.

### Baustein 3: Ausgelagerter OIDC-Eingabeteil für Lehrkräfte (ab Ausbaustufe 4)

- Folgt dem bewährten Muster des externen Notenmanagers (ENM) des SVWS: ein minimaler Web-Dienst außerhalb des Verwaltungsnetzes (z. B. im Schul-Hosting oder in einer DMZ des Schulträgers neben Keycloak).
- **Anmeldung:** Erweiterbare OIDC-Konfiguration über **Better Auth** (`issuer_url`, `client_id`, konfigurierbare Claim-Zuordnung wie `sub` oder `preferred_username` → interne `person_id` über eine Zuordnungstabelle im Kern; Erstkopplung offline über Einmal-Zuordnungscode statt Klartext-Abgleich über Namen). Standard-Startprovider ist **Keycloak**; weitere OIDC-Provider (Logineo NRW, IServ, Entra ID) lassen sich über Konfiguration ohne Codeänderung anbinden.
- **Datenumfang im Eingabeteil (streng minimal):** Enthält für jede Lehrkraft ausschließlich ihren eigenen Personenblatt-Ausschnitt (Stammdaten-Kurzform, aktuelle Einsätze, formale Qualifikationen, eigene Wünsche, eigene Vereinbarungen) – keine Daten anderer Personen, keine Abgangsdaten, keine Varianten, keine Schulleitungs-Sichten.
- **Paketaustausch mit dem Kern:** Verschlüsselte, signierte JSON-Pakete über **`jose` (JWE + JWS)** mit getrennten Schlüsselpaaren für Hin- und Rückrichtung, monotoner Paketnummer gegen Replay und **Quittungs-Synchronisation**, damit ein frisches Hin-Paket niemals noch nicht abgeholte Wünsche im Portal überschreibt:
  - *Standard (ohne Netzöffnung):* Datei-Export aus dem Kern → Hochladen im Eingabeteil (z. B. vor der Selbstauskunft und nach Schuljahresbeginn), Rücklauf-Paket wieder im Kern einlesen.
  - *Optional (falls ausgehender HTTPS-Pull aus dem Verwaltungsnetz erlaubt ist):* Der Kern holt neue Rückläufe aktiv per ausgehender HTTPS-Verbindung ab; der Kern selbst bleibt auch dann von außen nicht erreichbar.

---

## 3. Festgelegter Technik-Stack und Monorepo-Zuschnitt

Entscheidung des Auftraggebers (17. Dezember 2026) für den schulnahen Eigenbetrieb (**H2**): Fachwerk wird durchgängig in **TypeScript** als schlankes Monorepo (`npm workspaces`) umgesetzt.

### 3.1 Technik-Stack

| Schicht | Festgelegte Technik | Begründung |
| --- | --- | --- |
| **Sprache & Typisierung** | **TypeScript** durchgängig (Backend, Frontend, Extraktor) + **Zod** | Eine einzige Typdefinition von der Datenbank über Fachlogik und Importpaket bis in die Browser-Oberfläche; keine doppelte Pflege. |
| **Web-Framework & UI** | **Next.js (App Router) + React + Tailwind CSS** (`output: "standalone"`, `force-dynamic` auf DB-Routen, ausschließlich lokale bzw. System-Schriften – kein `next/font/google`, keine CDNs) | Stark für interaktive Planungsflächen (Tafel Klassen × Fächer, Kursliste, Lehrkräfte-Salden, Detail-Schubladen mit Tastatureingabe), 100 % offline-fähig im Verwaltungsnetz. |
| **Anmeldung & 2FA** | **Better Auth** (Drizzle/SQLite-Adapter, lokales 2FA/TOTP im Kern + generischer OIDC-Client z. B. für Keycloak im Eingabeteil) | Löst Auth.js ab (das Ende 2025 in Better Auth aufgegangen ist und lokale TOTP-Sitzungen nicht sauber trägt); 100 % offline-fähig im Verwaltungsnetz und erweiterbar für beliebige OIDC-Provider. |
| **Datenbank** | **SQLite 3** (`better-sqlite3` bzw. geprüftes `node:sqlite`) mit **Drizzle ORM** und SQL-Migrationen | Für Schulgrößen von 40–250 Lehrkräften extrem schnell, wartungsarm und dateibasiert zu sichern (`VACUUM INTO`). Keine unnötige PostgreSQL-Abstraktion. Pflicht-Pragmas bei jedem Verbindungsaufbau: `foreign_keys = ON`, `journal_mode = WAL`, `busy_timeout = 5000`, `synchronous = FULL`; schreibende Transaktionen nutzen `BEGIN IMMEDIATE`. |
| **Lokaler SVWS-Extraktor** | **TypeScript** (`packages/svws`) mit austauschbarem Treiber: **`node:sqlite`** (CLI/Tests) und **SQLite-WASM** (rein lokal im Browser) | Läuft sowohl skriptbar auf Server/PC als auch ohne Installation im Browser auf gehärteten Windows-/Citrix-Arbeitsplätzen; teilt sich alle Zod-Schemas mit dem Kern. |
| **Vorlagen & Excel (Fachschaften)** | Druck-/PDF-Vorlage + schnelles Erfassungsraster im Kern; ergänzend **`exceljs`** (`.xlsx` mit Blattschutz bei freigegebenem Filtern/Sortieren, zeilenweisem Struktur-Fingerprint und Schutz bestehender SL-Entscheidungen) | Niedrigste Einstiegshürde für Fachschaften (Papier/PDF sofort nutzbar), plus verlässlicher Excel-Rücklauf für Schulen, die Tabellen bevorzugen. |
| **Druck & PDF (GVP, UV, Übergabeliste)** | **Typst** (lokales Binary) oder HTML/CSS `@media print` | Saubere, reproduzierbare PDF-Ausgaben für die drei GVP-Profile, Einsatzmitteilungen, Klassenübersichten und Übergabelisten, 100 % offline. |
| **Tests & Auslieferung (H2)** | **Vitest** + Testing Library; OCI-Container (**Docker / Podman** mit `compose.yaml`, getestet mit `--network none`) + verschlüsseltes Backup-Skript | Reine Fachlogik-Tests (inkl. der sechs Hauptentwurf-Abfragen), reproduzierbarer Offline-Betrieb im Verwaltungsnetz; ab Stufe 4 zweiter schlanker Container für Baustein 3. |

*Offline-Regel für Next.js im Verwaltungsnetz:* Im Build dürfen keinerlei externe Schriftarten oder Skripte eingebunden werden (System- oder lokal gebündelte Schriften, `output: "standalone"`, strenge Content-Security-Policy).

### 3.2 Monorepo-Zuschnitt (`npm workspaces`)

```text
packages/
  schema/       # Drizzle-Schema, versionierte SQL-Migrationen, Zod-Schemas (Single Source of Truth)
  fach/         # Reine, deterministische Fachlogik über einem Planabzug (6 Abfragen, Ganzkurs-Korridor, UV-Abgleich, Delta-Varianten, GVP, Übergabeliste, Excel-Vorlage/-Rücklauf, GPU002.txt)
  svws/         # SVWS-Extraktor-Kern (Treiber-Interface für node:sqlite & SQLite-WASM), amtliche NRW-ASD-Tabellen (asd.ts), Diagnosemodus
  portal-paket/ # Krypto- und Paketverträge (jose JWE+JWS, Ed25519/P-256, scrypt) zwischen Kern und Portal
apps/
  kern/         # Next.js-Kernanwendung im Verwaltungsnetz (kein Zugriff auf rohe SVWS-SQLite-Dateien)
  extraktor/    # Eigenständige CLI (node:sqlite) und separates Offline-HTML/WASM-Bundle (web/) um packages/svws
  portal/       # Ausgelagerter OIDC-Eingabeteil für Lehrkräfte (ab Stufe 4)
```

---

## 4. Modell-Ergänzungen und verbindliche Fachregeln für die Umsetzung

Die Schärfung vor Stufe 0 ergänzt das fachliche Kernmodell um eine kleine, klar abgegrenzte Umsetzungsschicht direkt im Drizzle-Schema (`packages/schema`):

### 4.1 Datentypen, IDs und Kern-Korrekturen vor der ersten Migration

- **Opake IDs & Festkomma-Stunden:** Alle Primärschlüssel nutzen opake Kennungen (UUIDv7/ULID); alle Stundenfelder werden als Ganzzahlen in **Hundertstel-Stunden** gespeichert (z. B. `25,5 Std.` → `2550`), damit Rundungsfehler bei Summenproben und Salden ausgeschlossen sind.
- **Zeitachse in `zuteilung`:** Primärschlüssel `(lerngruppe_id, person_id, ebene, gilt_ab)` mit `gilt_bis`, damit Lehrkraftwechsel zum 1. Februar oder 1. November (z. B. Vorbereitungsdienst) eindeutig abgebildet werden.
- **Platzhalter-Lehrkräfte:** `person.ist_platzhalter` (Standard `false`) erlaubt die Planung mit noch nicht eingestellten Stellen (z. B. „N. N. Chemie/Mathe“) in Planungsständen und Varianten, ohne sie mit echten SVWS-Personen zu vermischen.
- **GVP-Reihenfolge & `einsatz.detail`:** `aufgabe.gvp_sortierung` steuert die Reihenfolge innerhalb von `gvp_bereich`; `einsatz.detail` ist `NOT NULL DEFAULT ''`, damit der eindeutige Index `(person_id, aufgabe_id, plan_id, rolle, detail)` in SQLite nicht durch `NULL`-Werte ausgehebelt wird.
- **Nachweis-Verlängerungen:** `person_qualifikation` erhält eine eigene `id` (statt reinem Verbund-PK), sodass erneuerte Pflichtnachweise (Erste Hilfe, Rettungsfähigkeit, Strahlenschutz) mit Ausstellungs- und Ablaufdatum sauber nachvollziehbar bleiben.

- **Eine Quelle für Wertelisten, Prüfung in der Datenbank (Schema v7):** `packages/schema/src/wertelisten.ts` speist Drizzle-Schema, Zod-Verträge und Prüf-Trigger. Die Trigger prüfen Wertelisten und `gilt_ab <= gilt_bis` nur bei neuen oder geänderten Werten; abweichende Bestandszeilen bleiben erhalten und stehen nach dem erstmaligen Anheben einer Bestandsdatenbank auf Schema >= v7 im Änderungsprotokoll (`bestandspruefung_abweichung`). Bei ausstehenden Migrationen entfernt `runMigrations` vorhandene Prüf-Trigger vorab (`entferneIntegritaetsTrigger`), führt alle Migrationen atomar aus und legt die Trigger am Ende zentral über `setzeIntegritaetsTrigger` neu an (die Bestandsprüfung läuft ebenfalls erst nach allen ausstehenden Migrationen). Wer eine Werteliste ändert, braucht daher eine neue Migration (höhere Schema-Version) für ggf. nötige Datenmigrationen und den Neuaufbau der Trigger. Ein Test vergleicht die migrierte Datenbank mit dem Drizzle-Schema.
- **Planabzug aus dem Speicher:** `ladePlanAbzugAusDb` liest nur neu, wenn sich die Datenbank geändert hat. In Transaktionen liest die Funktion immer frisch. Der gelieferte Abzug ist eingefroren und darf nicht verändert werden.

### 4.2 Externe Schlüssel und Zuordnungstabellen

Damit Import, Rückkontrolle und Exporte (Übergabeliste, `GPU002.txt`) ohne Freitext-Raten funktionieren, ergänzt die Umsetzungs-DDL die fachlichen Tabellen um eine schmale Zuordnungsschicht:

| Tabelle / Ergänzung | Felder | Zweck |
| --- | --- | --- |
| `person_extern` | PK `(person_id, quelle)`, `extern_id`, `gu_id`, `oidc_sub` | Stabiler Abgleich gegen SVWS (`K_Lehrer.ID`/`GU_ID`) und OIDC-Anmeldung (`sub` bzw. konfigurierter Claim). |
| `fach_extern` | PK `(quelle, svws_fach_krz)`, FK `fach_id`, `statistik_krz` | `n:1`-Zuordnung mehrerer SVWS-Fachkürzel (z. B. `F6`, `F0`) auf ein Fachwerk-Fach `fach_id` für Import und Exporte. |
| `klasse_extern` | PK `(plan_id, klassen_kuerzel)`, `jahrgang`, `svws_klasse_id`, `vklasse_kuerzel` | Exaktes `Klassen.Klasse` für Übergabeliste, `GPU002.txt`, Klassenleitungen und `vorgaenger_id`. |
| `lerngruppe` (Ergänzung) | `svws_kurzbez` (optional), `klassen_kuerzel` (optional) | Exaktes `Kurse.KurzBez` für Kurse bzw. Klassenbezug für Klassenverband. |
| `qualifikation_extern` | PK `(quelle, katalog_id)`, FK `qualifikation_id` | Auflösung der amtlichen NRW-ASD-Lehrbefähigungs-Katalog-IDs (`packages/svws/src/asd.ts`). |

### 4.3 Betriebs-, Vorgangs- und Steuerungstabellen

| Tabelle | Felder | Zweck |
| --- | --- | --- |
| `schule_einstellung` | `schulnummer`, `schulform`, Datenschutz-Schalter (`geburtsdatum_abgang`, `probezeit_hinweis`, `selbstauskunft_aktiv`, `gvp_anrechnung_kollegium` – **alle standardmäßig `false`**), Saldo-Toleranzen, Korrekturgruppen-Regel, `uebungsdaten_aktiv` | Zentrale, transparente Steuerung der datenschutzrelevanten Schalter und Schulparameter; deaktivierte Bausteine bleiben in der Oberfläche unsichtbar. |
| `variante_aenderung` | PK `aenderung_id`, FK `variante_plan_id`, `ziel_tabelle`, `ziel_id`, `aktion` (`set`/`insert`/`delete`), `payload_json`, `erstellt_am` | Bildet **Delta-Varianten** auf dem Schuljahr ab (nur auf `Planung`-Plänen, nicht auf `gültig`/`abgeschlossen`). Beim Übernehmen werden Deltas gegen den aktuellen Hauptplan geprüft und atomar angewandt; Konflikte mit parallelen Hauptplan-Änderungen erscheinen ausdrücklich. |
| `uv_fassung` | PK `fassung_id`, FK `plan_id`, `bezeichnung` (z. B. „Fassung 1 vom 20.06.“), `erstellt_am`, `abzug_json` | Benannte Sicherungspunkte der Unterrichtsverteilung für Änderungslisten („geändert seit Fassung 1“) und als unveränderter Vergleichsstand für den Rückkontroll-Import gegen das SVWS-Ist. |
| `import_entwurf` & `import_zuordnung` | Entwurfs-Status (`offen`, `uebernommen`, `verworfen`), Paket-Prüfsumme, getroffene Einzelantworten; gemerkte Zuordnungen (gebündelte Anrechnungen, erlaubte Kopplungen, Lerngruppen-Matches) | Unterbrechbarer Import-Vorgang (erscheint im Lagebild) und Wiedererkennung wiederkehrender Entscheidungen bei Folgeimporten. |
| `besetzungsvorgang` | PK `vorgang_id`, FK `aufgabe_id`, FK `plan_id`, `status` (`in_ausschreibung`, `uebergabe_laeuft`), `ausschreibung_am`, `besetzt_ab`, `uebergabe_bis`, `notiz` | Konkrete Fristen für offene `NN`-Ausschreibungen und laufende Übergaben (ohne redundante Speicherung von `besetzungsstatus` in `bedarf`). |
| `gvp_fassung` | PK `fassung_id`, FK `plan_id`, `versionsnummer`, `stand`, `abzug_json`, `geprueft_am`, `benehmen_am`, `genehmigung_am`, `aktenzeichen`, `bemerkung` | Unveränderliche Archivfassung des GVP inkl. Änderungsliste zur Vorfassung sowie Nachweis von Prüfung (BASS 21-02 Nr. 7), Benehmen (Nr. 5 Ziffer 2) und Genehmigung (Nr. 5 Ziffer 4). |
| `rueckmeldung` | PK `rueckmeldung_id`, FK `person_id`, `bezug_typ`, `bezug_id`, `text`, `status` (`offen`, `im_svws_berichtigen`, `im_werkzeug_berichtigt`, `bestaetigt`), `antwort_text`, `erstellt_am`, `erledigt_am` | Vier-Stationen-Ablauf für „Unstimmigkeit melden“ aus dem Lehrkräfte-Personenblatt (Schutzklasse 1, nach Erledigung gemäß Frist löschbar). |
| `aenderungsprotokoll` | PK `log_id`, `zeitpunkt`, `benutzer_kennung`, `tabelle`, `datensatz_id`, `aktion`, `alt_wert_json`, `neu_wert_json` | Nachvollziehbarkeit von Entscheidungen in Schutzklasse 1. **Ausschluss:** Inhalte der Schutzklassen 2 (`wunsch`) und 3 (`vereinbarung`) werden im Änderungsprotokoll niemals im Klartext protokolliert. |

Umgesetzte Verbesserungen der Datenstruktur in **Schema v8**:

- **Eindeutigkeit externer Kennungen (`person_extern`):** Partielle Unique-Indizes sichern SVWS (`extern_id`) und OIDC (`(extern_id, oidc_sub)`) direkt in SQLite. Migration v8 prüft den Bestand vorab auf Doppelungen, protokolliert betroffene Konflikte im Änderungsprotokoll (`bestandspruefung_duplikat`, ohne Klartext-Geheimnisse) und bereinigt sie deterministisch unter Erhalt der Person.
- **Einheitlicher Anrechnungstopf (`zweckgebunden`):** Migration v8 normalisiert Bestandszeilen mit `zweckgebundene Zuweisung` in `bedarf` und `einsatz` auf `zweckgebunden` und aktualisiert die Prüf-Trigger auf die bereinigte Werteliste. Importe und Tabellen-Einfügen normalisieren die Altschreibweise am Eingang weiter, damit ältere Datenpakete lesbar bleiben.
- **Gezieltes Nachladen von Fassungsabzügen:** `ladePlanAbzugAusDb` hält für `uv_fassung` und `gvp_fassung` ausschließlich Metadaten (`abzug_json: null`) im gemeinsamen Planabzug-Puffer. Vollständige Fassungsabzüge werden erst beim Öffnen oder Vergleichen einer Fassung gezielt über `ladeUvFassungAbzug`, `ladeGvpFassungAbzug` bzw. `ladeGvpFassungAbzuege` aus SQLite gelesen.

Verbleibende offene Punkte der Datenstruktur:

1. Wertelisten in der Fachlogik typisieren: Drizzle-Spalten geben dann die Literaltypen statt `string` zurück, rund 35 Schreibstellen brauchen eine Prüfung ihrer Rohwerte.
2. Ungenutztes entfernen oder fertig bauen: `import_entwurf` und `import_zuordnung` werden nirgends beschrieben, `einsatz.unterrichtsstunden_ch` und `doppelbesetzung_ch` sind immer 0. `vereinbarung.von_beiden_bestaetigt` folgt aus den beiden Bestätigungsdaten, gehört aber zum Portal-Paketformat.
3. Überlappungsfreiheit von `zuteilung` und `kapazitaet` bleibt in der Fachlogik: Der Import schreibt neue Zeilen, bevor er entfallene löscht, und lässt geplante Teilzeiträume neben importierten stehen.

### 4.4 Vereinheitlichte Fachregeln

1. **Voraussetzungen für Unterricht (ein Mechanismus):** Für Unterrichtsaufgaben gilt `fach_id` + `stufe` als Prüfkriterium; die Erfüllung ergibt sich eindeutig aus `qualifikation.art` in fester Rangfolge **Lehrbefähigung > Unterrichtserlaubnis > Unterrichtspraxis > fachfremd**. Für Aufgaben außerhalb des Unterrichts bleibt die explizite Tabelle `voraussetzung(aufgabe_id, qualifikation_id, pflicht)`.
2. **UV-Ebenen als Überlagerung & korrigierte Sicht `v_einsatz_unterricht`:**
   - Die wirksame Zuteilung einer Lerngruppe ergibt sich aus der Überlagerung **`Entscheidung > Vorbelegung > Vorschlag`** (ohne stille Vollkopie beim Einlesen). Erst eine ausdrückliche Abweichung der Schulleitung schreibt eine Zeile auf Ebene `Entscheidung`; so bleiben Abweichungen sauber erkennbar, und ein korrigierter Fachschaftsrücklauf überschreibt keine getroffene Entscheidung.
   - `v_einsatz_unterricht` projiziert Lerngruppen des gekoppelten Jahrespaars (`plan_id` bzw. `partner_plan_id`) sauber auf das jeweilige Zielhalbjahr, gefiltert nach `lerngruppe.gilt_in` **und** der zeitlichen Überschneidung von `zuteilung.gilt_ab`/`gilt_bis` mit den Halbjahresgrenzen.
   - Das Soll der Klassenleitungen (`A_GVP_KL`) wird automatisch aus `SUM(jahrgangsgeruest.zuege)` abgeleitet; `besetzungsstatus` wird aus `einsatz` gegen `bedarf` berechnet und nur durch aktive `besetzungsvorgang`-Zeilen überlagert.
3. **Verbindlicher Algorithmus für den Ganzkurs-Korridor (Sek II):**
   - Für jedes Fach, jeden Oberstufenjahrgang (`EF`, `Q1`, `Q2`) und jede Kursart (`GK`, `LK`) werden die aktuellen Schülerzahlen `sus_ist`, die aktuelle Kurszahl `k_ist` und die prognostizierte Schülerzahl `sus_prog` (aus `jahrgangsgeruest` + `eingangsprognose` + `uebergangsannahme`, inkl. additivem `zuzug_extern`) bestimmt.
   - **Untergrenze (`k_min`, Auffüllen bis Richtgröße):** `ceil(sus_prog / kurs_max)` mit `kurs_max_gk` (Standard 28) bzw. `kurs_max_lk` (Standard 24), mindestens 1 Kurs sofern das Fach in diesem Jahrgang angeboten wird und `sus_prog >= kurs_min` (konfigurierbar, Standard 10 für GK, 12 für LK).
   - **Obergrenze (`k_max`, konstante mittlere Kursgröße):**
     - Grundkurse: `ceil(sus_prog / (sus_ist / k_ist))` (begrenzt nach unten durch `k_min`).
     - Leistungskurse (Standardmodus „LK-Teilung erst über Richtgröße“): `ceil(sus_prog / kurs_max_lk)` – ergibt im Beispiel Chemie 2033/34 exakt den dokumentierten Korridor **54 bis 63 Stunden** (Sek I 32 + Sek II 22 bis 31). Optional zuschaltbarer konservativer Modus („auch LK nach mittlerer Kursgröße teilen“: `ceil(sus_prog / (sus_ist / k_ist))`) ergibt im selben Beispiel 54 bis 73 Stunden und wird in der Oberfläche klar ausgewiesen.
4. **Planstand-Lebenszyklus & Übergang `Planung → gültig`:**
   - Zustandsübergänge: `Planung → gültig → abgeschlossen`; Varianten entstehen ausschließlich von `Planung` (nie von `gültig`) und enden in atomarer Delta-Übernahme (mit Vorab-Sicherungspunkt) oder Verwerfung.
   - Beim ersten SVWS-Import des neuen Schuljahrs (gleichzeitig Rückkontrolle gegen die letzte `uv_fassung`) werden inhaltlich deckungsgleiche Zeilen automatisch als `importiert` bestätigt; nur echte Abweichungen und manuell zuzuordnende Kurse erscheinen auf der Prüfliste.

---

## 5. Ausbaustufen und Meilensteine (nach Abschnitt 7.8 und Schuljahreskalender)

Die rechtliche Klärung (`ROADMAP.md`, Block D) wird geteilt: **D1** (Verwaltungsdaten Klasse 1) läuft **parallel zu Stufe 0** und schaltet Stufen 1 bis 3 frei; **D2** (Selbstauskunft und Vereinbarungen) schaltet Stufe 4 frei. Die Unterrichtsverteilung rückt als Hauptzweck 1 (mit festem Jahresfenster März–Juli und ausschließlich Daten der Klasse 1) vor Aufgaben und GVP.

| Stufe | Fokus & Schutzklasse | Lieferumfang | Abnahmeprobe |
| --- | --- | --- | --- |
| **Stufe 0 – Dünner Durchstich & Fundament** | Keine echten Daten (offizielle SVWS-Testdatenbank + Musterschule); *parallel startet D1* | Monorepo (`npm workspaces`), Drizzle-TS + Zod-Schema + Migrationen, **lokaler SVWS-Extraktor** (CLI `node:sqlite` + Browser-WASM-Adapter + anonymer Diagnosemodus), Basis-Import-Assistent (Prüfliste + Summenprobe), **erste zwei echte Sichten** (*Kollegiumsliste* & *Fachbilanz Ist*), **H2-Offline-Durchstich** (Container mit `--network none`, lokales TLS, Better Auth + TOTP, `VACUUM INTO`-Backup & Wiederherstellungstest), lokale SVG-Erzeugung für das Datenmodell *(Mockups werden nicht doppelt nachgezogen)* | Deterministischer Durchstich mit offizieller SVWS-Gymnasiums-Testdatenbank **und** bereinigter Musterschule; alle 6 Hauptentwurf-Abfragen als grüne Vitest-Tests; `PRAGMA foreign_key_check` = 0 Fehler; Offline-Container- und Backup-Restore-Test bestanden |
| **Stufe 1 – Fachbilanz, Basis-Kollegium & Vorschau (1a / 1b)** | Schutzklasse 1 *(erster möglicher Echt-Probelauf nach D1)* | **1a (schneller Ist-Nutzen):** Lagebild (Jahreslauf + begonnene Vorgänge), Erststart-Assistent (**Stundentafel aus Ist ableiten**), Arbeitsraum **Fächer & Vorschau** (Fachbilanz, Fachpotenzial), Arbeitsraum **Kollegium (Basis)** (Personaltableau, Personenblatt Kl. 1 inkl. Druck für stille Kontrolle, Befristungen, Wechsel im Halbjahr). **1b (Vorschau & Varianten):** Abgangs- und Mehrjahresvorschau inkl. Prognoseszenarien, Ganzkurs-Korridor, Delta-Variantenvergleich, Grundlagen der Ausschreibung | **Erfolgsproben 1–4** aus Abschnitt 7.8 (Summenprobe, Lückenprobe, Rückschau an abgeschlossenem Schuljahr, Aufwandsprobe) |
| **Stufe 2 – Unterrichtsverteilung mit Fachschaften** | Schutzklasse 1 *(vorher kurze Bedienprobe des Abgleichs an der vollen Musterschule)* | Arbeitsraum **Unterrichtsverteilung** (6 Schritte inkl. *Ausgangslage des Planjahrs* & Platzhalter-Lehrkräften): Jahrespaar (`gilt_in` + `zuteilung.gilt_ab`/`gilt_bis`), 📌-Vorbelegungen (inkl. Sammelaktion), Vorlage (Druck + schnelles Erfassungsraster, ergänzend `exceljs`), **4 Abgleich-Sichten** (*Offene Punkte* in 3 Stufen mit „geklärt, bleibt so“, *Tafel Klassen × Fächer* mit Tastatureingabe, *Kursliste*, *Lehrkräfte mit Saldo*), Lerngruppen-Schublade mit Zwei-Seiten-Wirkung & 1:1-Tausch, benannte `uv_fassung` + Änderungslisten, Einsatzmitteilung/Klassenübersicht als Druck, **Weg 1 Übergabeliste + einheitlicher Import-/Rückkontroll-Abgleich**. *(Optionales Extra **2b**: Untis `GPU002.txt` nach Praxisprüfung.)* | Kompletter UV-Durchlauf auf 78-Personen-Musterschule inkl. HOF-Konflikt, Halbjahreswechsel und Variante; Rückkontroll-Import erkennt absichtlich vergessene SVWS-Änderungen |
| **Stufe 3 – Aufgabenkatalog, GVP & Sekretariat** | Schutzklasse 1 | Arbeitsraum **Aufgaben & GVP** (Tabellen-Einfügen für bestehenden GVP, rechtliche Prüfliste als Vorlage, hierarchischer Baum mit `NN`-Rückfallzuständigkeit, Ein-Personen-Aufgaben, Anrechnungsbilanz, Schulprogramm-Deckung, `gvp_fassung` + Änderungsliste zur Vorfassung, **3 synchrone GVP-Ausgaben mit Verwechslungsschutz**), Arbeitsraum **Sekretariat** (2 Listen: *Nachweise & Fristen* mit „neuen Nachweis eintragen“ + *Im SVWS zu berichtigen*), Ausbau **Kollegium** (Aufgaben-Abgangsvorschau, Belastungsbilanz, ungenutzte Qualifikationen, Gesprächsanlässe) | Vollständiger GVP-Export aller drei Profile aus einem Bestand; Fristen-, Nachweisverlängerungs- und Anrechnungsprobe |
| **Stufe 4 – OIDC-Eingabeteil, Selbstauskunft & Vereinbarungen** | Schutzklassen 2 & 3 *(erst nach D2 / Mitbestimmung)* | **Baustein 3 (`apps/portal`)** mit Better Auth + OIDC (Keycloak als erster Provider, erweiterbar), `jose`-Paketaustausch (JWE/JWS + Replay-/Quittungsschutz), Lehrkräfte-Personenblatt (sichtbarer Datenstand, 4-Stationen-Rückmeldung), Wünsche (`wunsch` mit Radio-Auswahl, Privacy by Default, echter Löschung bei Rückzug & automatischem Verfall), Vereinbarungen (`vereinbarung` mit Zwei-Seiten-Bestätigung & `ruecksprache_bis`) | Ende-zu-Ende-Test des verschlüsselten Paketaustauschs inkl. Quittungsschutz; Rollen- und Schutzklassen-Audit (SL darf Klasse 2 nie schreiben; Lehrkraft sieht nie fremde Daten) |

---

## 6. Querschnittsthemen und Betrieb

### 6.1 Querschnitts-Anforderungen (von Stufe 0 an eingebaut)

- **Optimistische Sperren auf Aggregat-Wurzeln:** Bearbeitbare Aggregat-Wurzeln (`planstand`, `aufgabe`, `lerngruppe`, `bedarf`, `kapazitaet`) tragen eine `version`-Ganzzahl. Speichern mit veralteter Version wird abgewiesen und zeigt den Konflikt, statt parallele Änderungen der Stellvertretung still zu überschreiben.
- **Idempotenter Formular-Rücklauf:** Jede Excel-Fachschaftsvorlage trägt geschützte Kopf- und Zeilenmetadaten (`plan_id`, `fach_id`, `formular_version`, `lerngruppe_id`, zeilenweiser Struktur-Fingerprint) bei freigegebenem Filtern/Sortieren. Zweimaliges Einlesen verändert den Bestand kein zweites Mal; bereits getroffene Schulleitungs-Entscheidungen werden durch die Ebenen-Überlagerung nie überschrieben.
- **Automatische Sicherungspunkte (`VACUUM INTO`):** Vor jedem Import, jeder Varianten-Übernahme und jeder UV-/GVP-Fassung erzeugt der Kern automatisch einen benannten lokalen Sicherungspunkt; Wiederherstellung ist Bestandteil der automatisierten Tests.
- **Barrierefreiheit (BITV NRW / WCAG 2.1 AA):** Öffentliche Stellen in NRW unterliegen bei Beschäftigten-Webanwendungen den Barrierefreiheitsvorgaben *(genauer Geltungsumfang für schulinterne Werkzeuge vor Produktiveinsatz zu prüfen)*. Von Beginn an einzuplanen: saubere HTML-Landmarks, vollständige Tastaturbedienbarkeit (einschließlich Kürzel-Eingabe per Tastatur in Tafel und Kursliste sowie Schubladen), Fokusführung, ausreichende Kontraste (≥ 4,5:1) und keine reine Farbcodierung (immer Text/Symbol zusätzlich zur Ampelfarbe).
- **Sicherheits-Grundschutz:** CSRF-Schutz, strenge Content-Security-Policy (keine externen Skripte/Fonts), serverseitige Zod-Validierung jeder Eingabe, verschlüsselte Übertragung (TLS) auch im Verwaltungsnetz, parametrisierte Drizzle-Abfragen ohne dynamische String-Verkettung.

### 6.2 Betrieb, Sicherung und Ziel-Betriebsmodell (H2)

**Festgelegtes Ziel-Betriebsmodell (17. Dezember 2026): H2 – schulnaher Eigenbetrieb** (die Architektur bleibt für **H1 – Schulträger/Rechenzentrum** uneingeschränkt offen).

| Betriebsmodell | Kern (Verwaltungsnetz) | Eingabeteil (ab Stufe 4) | Stärken / Voraussetzungen |
| --- | --- | --- | --- |
| **H2 – Schulnaher Eigenbetrieb** *(festgelegtes Ziel)* | Kleiner Linux-Server / Mini-PC im Verwaltungsnetz der Schule (Podman/Docker, automatisches verschlüsseltes Backup) | Schlanker Container beim bestehenden Schul-Hosting (neben Keycloak) – in Stufen 1–3 noch nicht nötig | Schnell erprobbar, volle Kontrolle vor Ort; klare Zuständigkeit für Updates, Backups und Vertretung bei Ausfall der betreuenden Person einplanen. |
| **H1 – Schulträger / Rechenzentrum** *(Option)* | VM oder Container im Verwaltungsnetz des Trägers | Container in Schul-DMZ neben bestehendem Keycloak/SSO | Zentrale Betriebsführung und Datensicherung durch den Träger; längere Abstimmungswege. |

**Datensicherung (Pflicht in beiden Optionen):**
- Keine Dateikopie einer laufenden SQLite-Datenbank! Tägliche konsistente Sicherung über **`VACUUM INTO` / SQLite Online Backup API** mit automatischer `PRAGMA integrity_check`-Prüfung, anschließend verschlüsselt abgelegt (z. B. `restic` / verschlüsseltes Träger-Backup) mit halbjährlicher Wiederherstellungsprobe.
- Für **Test/Schulung** genügt eine separate, auf jeder Seite klar als Übungsdaten gekennzeichnete Datenbankdatei (`schule_einstellung.uebungsdaten_aktiv = true`) ohne eigene zweite Server-Infrastruktur.

---

## 7. Festgelegte Lizenzierung von Code und Drittkatalogen

Entscheidung des Auftraggebers (17. Dezember 2026) für eine **duale Lizenzstruktur** im öffentlichen Repository `liebero3/fachwerk`:

1. **Konzept, Texte und Dokumentation (`*.md`, Diagramme):** bleiben unter **CC BY 4.0** (`LICENSE`).
2. **Programmcode (Kern, Extraktor, Eingabeteil sowie ab Stufe 0 auch `musterschule/erzeuge_musterschule.py`):** steht unter **EUPL-1.2** (*European Union Public Licence*, offizielle deutsche Fassung, Copyleft auch im Netzbetrieb; die vollständige `LICENSE-CODE`-Datei wird zum Start von Stufe 0 hinterlegt).
3. **SVWS-Katalogzuordnungen (`packages/svws/src/asd.ts`):** Die kompakten Zuordnungstabellen (Katalog-IDs und Bezeichnungen) sind aus dem SVWS-Server-Projekt abgeleitet (© Ministerium für Schule und Bildung NRW, **BSD-3-Clause**) und mit entsprechender Namensnennung eingebunden. BSD-3-Clause ist mit EUPL-1.2 vereinbar.

---

## 8. Stand vor der ersten Codezeile (Stufe 0)

Die technischen und fachlichen Grundentscheidungen vor Stufe 0 sind damit getroffen:

- [x] **Code-Lizenz:** **EUPL-1.2** (Texte weiterhin CC BY 4.0, SVWS-Katalogzuordnungen BSD-3-Clause mit Namensnennung).
- [x] **Technik-Stack:** **Next.js (App Router) + React + TypeScript + Tailwind CSS + Drizzle ORM + SQLite + Better Auth (lokal TOTP + OIDC) + Zod + Vitest** als `npm`-Workspaces-Monorepo; lokaler Extraktor über austauschbaren Treiber (`node:sqlite` CLI **und** Browser-SQLite-WASM).
- [x] **Modell & Stufen:** `zuteilung` mit `gilt_ab`/`gilt_bis`, Platzhalter-Lehrkräfte, Delta-Varianten am Schuljahr, UV-Ebenen als Überlagerung, dünner Durchstich in Stufe 0, **Unterrichtsverteilung (Stufe 2) vor Aufgaben & GVP (Stufe 3)**, Teilung von Block D in **D1** (parallel zu Stufe 0) und **D2**.
- [x] **Ziel-Betriebsmodell:** **H2 (schulnaher Eigenbetrieb)**, offen für H1.
- [x] **Stufe 0 (dünner Durchstich & Fundament) – am 17.12.2026 per PR #1 abgenommen und in `main` gemergt:** Monorepo, `LICENSE-CODE` (EUPL-1.2), Drizzle-Schema + versionierte Migrationen + SQLite-Pragmas/`VACUUM INTO`-Backup/Restore, alle 6 Hauptentwurf-Abfragen in Vitest, eigenständiger SVWS-Extraktor (`node:sqlite` CLI + getrenntes Offline-HTML/WASM-Bundle + anonymer Diagnosemodus), Next.js-Kern ohne SQLite-WASM mit Better Auth + verpflichtender TOTP-2FA, Import-Assistent mit Post-Write-Summenprobe, *Kollegiumsliste*, *Fachbilanz Ist*, Offline-SVG und Non-Root-Container.
- [x] **Stufe 1 (1a & 1b) – am 17.12.2026 per PR #2 abgenommen und in `main` gemergt:** Lagebild & Erststart-Stundentafel aus Ist (mit Vorher/Nachher-Vorschau & Planstatus-Schutz), getrennte Kontextwähler (`[1. HJ]`/`[2. HJ]` + Stand/Variante) & `Strg+K`-Suche, Personenblatt Kl. 1 (Schublade, Vollansicht, Druck inkl. Entwurf-/Übungsdaten-Hinweis, Abgangs-/Befristungspflege), Fachbilanz & Fachpotenzial, 2–7-Jahres-Vorschau mit Prognoseszenarien & Ganzkurs-Korridor, Grundlagen der Ausschreibung sowie Delta-Variantenvergleich über beide Halbjahre inkl. automatischem Vorab-Backup (parallel dazu Klärung D1 vor einem späteren Echt-Probelauf).
- [x] **Stufe 2 – Unterrichtsverteilung mit Fachschaften – am 17.12.2026 per PR #4 abgenommen und in `main` gemergt:** Vorarbeiten N5/N6/R1, Migration v3 (`uv_konflikt_status`, `zuteilung.bemerkung`), 6-Schritte-Arbeitsraum `/uv` mit Ausgangslage/Platzhaltern, 📌-Vorbelegungen inkl. Sammelaktion, geschützten `exceljs`-Fachschaftsvorlagen & idempotentem Rücklauf, 4 Abgleich-Sichten (*Offene Punkte*, *Tafel Klassen × Fächer*, *Kursliste*, *Lehrkräfte mit Saldo*), Lerngruppen-/Personen-Schublade inkl. Zwei-Seiten-Live-Wirkung, 1:1-Tausch, `Strg+Z`-Rückgängig & Sicherungspunkten, benannten `uv_fassung`-Ständen + Änderungsliste, Druckansichten `/uv/druck` sowie Weg-1-Übergabeliste (`.xlsx`/`.csv`, komplett & Delta) und einheitlichem Rückkontroll-Import inkl. Übergang `Planung → gültig`.
- [x] **Stufe 3 – Aufgabenkatalog, GVP & Sekretariat – am 17.12.2026 per PR #6 abgenommen und in `main` gemergt:** Schema-Migrationen v4/v5 (`svws_berichtigung`, Unveränderlichkeits-Trigger auf `gvp_fassung`), Arbeitsraum **Aufgaben & GVP** (`/aufgaben`, `/aufgaben/gvp-druck`, `/api/aufgaben`, `/api/aufgaben/gvp`) mit GVP-Baum, `NN`-Rückfall, 4 Ein-Personen-Zuständen, Klassenleitungen, Anrechnungsbilanz je Topf, Schulprogramm-Deckung, Fristen & Fortbildungsbedarf, rechtlicher NRW-Prüfliste, Tabellen-Einfügen, `gvp_fassung` inkl. `VACUUM INTO`-Vorab-Backup & Änderungsliste sowie den 3 synchronen GVP-Ausgaben mit Verwechslungsschutz; Arbeitsraum **Sekretariat** (`/sekretariat`, `/api/sekretariat`) mit 2 Listen (*Nachweise & Fristen* inkl. historienwahrendem Nachweis-Eintrag + *Im SVWS zu berichtigen* inkl. Auto-Abhaken beim Folgeimport); Ausbau **Kollegium** (Belastungsbilanz, ungenutzte Qualifikationen, Aufgaben-Abgangsvorschau & Gesprächsanlässe) sowie Schulleitungs-Kontoverwaltung (`/api/benutzer`), Lagebild-Chips & GVP-Schalter (`/api/einstellungen`).
- [x] **Stufe 4 – OIDC-Eingabeteil, Selbstauskunft & Vereinbarungen – am 17.12.2026 nach dreistufigem Review & vollständiger Nachhärtung abgenommen (Produktiv-Einsatz erst nach D2 / Mitbestimmung):** Krypto-/Vertragspaket `@fachwerk/portal-paket` (`jose` JWE+JWS mit strikter Ed25519-/P-256-Kurvenbindung, Kanal-ID, Replay- & Quittungsschutz sowie gesalzenem asynchronem `scrypt` mit O(1)-Tag für Einmal-Kopplungscodes), Schema-Migration v6 (`portal_verbindung`, `portal_kopplungscode`, `portal_paket_log`, Zwei-Seiten-Bestätigung & Herkunftsnachweis auf `vereinbarung`/`wunsch`, `PRAGMA secure_delete = ON` + `foreign_key_check`), eigenständige App **`apps/portal`** (`Dockerfile.portal`, `compose.yaml` Profil `portal` mit eigenem Pflicht-Secret und getrennten Docker-Netzen) mit Better Auth + providergebundenem OIDC `(provider_id, oidc_sub)`, einmalig gesperrten Kopplungscodes, Key-Pinning, automatischer Paketaufteilung & Pro-Person-Obergrenzen, sichtbarer Quarantäne gegen defekte Einzelmutationen, doppelt verriegeltem Demo-Lehrkräfte-Wähler (nur bei Demo-Flag + signiertem `uebungsdaten_aktiv = true`), 1-Klick-HTTPS-Abgleich (mit Fingerabdruck-Bestätigung und HTTPS-Pflicht) und manuellem Dateiaustausch (`/admin`), Lehrkräfte-Personenblatt (4-Stationen-Rückmeldung, Wünsche & freiwillige Kenntnisse Klasse 2 strikt getrennt von Pflichtnachweisen mit jederzeit möglichem Widerruf auch bei ausgeschaltetem Schalter, Vereinbarungen Klasse 3 mit Zwei-Seiten-Bestätigung & Hash-Reset), sichtbarer 31.01.-Halbjahresanzeige in der Mehrjahresvorschau sowie Kern-Steuerung unter `/system/portal` und Zone 4 im Personenblatt. *(Hinweis für D2 & Betrieb: Eine Schulleitung mit administrativem Server-/DB-Zugang oder Zugriff auf die Einmal-Code-Ausgabe kann organisatorisch nicht vollständig technisch ausgeschlossen werden; Herkunftsnachweis je Zeile, Schlüsselrotations-Audit mit Fingerabdrücken, Sperre neuer Codes für bereits gekoppelte Personen und das Löschkonzept für ältere lokale Sicherungspunkte sind im Rahmen der Dienstvereinbarung D2 festzuhalten. Der zweistufige Schlüsselabruf stützt sich auf den menschlichen Out-of-Band-Vergleich der SHA-256-Fingerabdrücke mit `/admin` im Portal; ausgehende Portal-URLs werden gegen Klartext-HTTP und Link-Local-Literale geprüft, während DNS-Auflösung auf interne Ziele im Betrieb zusätzlich durch Firewall-/Egress-Regeln des Verwaltungsnetzes abzusichern ist. Migration v6 wurde vor dem Merge von Branch `stufe-4` finalisiert und nicht zuvor ausgeliefert.)*

Unabhängig von Stufe 0 bleiben für den späteren Echtbetrieb auf der Agenda (`ROADMAP.md`, Block D):
- **D1** (Datenschutz- und Mitbestimmungsklärung für Verwaltungsdaten Klasse 1) parallel zu Stufe 0 sowie Ergänzung der Kollegiumsnamen in der lokalen Sperrliste vor jedem Ablegen echter Personaldaten; **D2** (Selbstauskunft und Vereinbarungen) vor Stufe 4,
- **späteres Review zum SVWS-Rückweg** (ob neben Übergabeliste + Rückkontroll-Import weitere sichere Schreibwege wie ein bestehender Untis-→-SchILD-Weg, SchILD-NRW-3 `Kurse.dat` oder direkter SVWS-REST-`PATCH`-Zugriff praktisch nutzbar sind),
- Praxisprüfung des umgesetzten Exports `GPU002.txt` (Stufe 2b) an einer realen Untis-Installation.
