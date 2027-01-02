#!/usr/bin/env node
/**
 * Wiederholbare Live-Sicherheits- und End-to-End-Prüfung gegen den gebauten Standalone-Server (P1-6).
 * Prüft Auth (HTML & RSC), 2FA-Layout-Grenze (P2-1), Cross-Origin (403), Body-Limit (413),
 * Kalender-Validierung (P1-5), Geburtsdaten-Schutz, Klasse-2-Schutz und alle Stufe-1-Routen.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";

const rootDir = path.resolve(import.meta.dirname, "..");
const serverEntry = path.join(rootDir, "apps/kern/.next/standalone/apps/kern/server.js");
const portalServerEntry = path.join(rootDir, "apps/portal/.next/standalone/apps/portal/server.js");
const musterschuleJson = JSON.parse(
  fs.readFileSync(path.join(rootDir, "musterschule/musterschule.json"), "utf-8"),
);

if (!fs.existsSync(serverEntry)) {
  console.error("Standalone-Server (Kern) fehlt. Bitte zuerst `npm run build` ausführen.");
  process.exit(1);
}
if (!fs.existsSync(portalServerEntry)) {
  console.error("Standalone-Server (Portal) fehlt. Bitte zuerst `npm run build` ausführen.");
  process.exit(1);
}

function assert(cond, msg) {
  if (!cond) throw new Error("FEHLGESCHLAGEN: " + msg);
  console.log("  OK:", msg);
}

async function waitForHealth(base) {
  for (let i = 0; i < 40; i++) {
    try {
      const r = await fetch(`${base}/api/health`);
      if (r.ok) return;
    } catch {
      // Server startet noch
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Server auf ${base} wurde nicht rechtzeitig bereit.`);
}

async function startServer({ port, dbPath, backupDir, require2fa }) {
  const base = `http://127.0.0.1:${port}`;
  let stderrBuf = "";
  const proc = spawn(process.execPath, [serverEntry], {
    cwd: rootDir,
    env: {
      ...process.env,
      PORT: String(port),
      HOSTNAME: "127.0.0.1",
      NODE_ENV: "production",
      BETTER_AUTH_URL: base,
      BETTER_AUTH_SECRET: "e2e-test-secret-mindestens-32-zeichen-lang-ok",
      FACHWERK_DB_PATH: dbPath,
      FACHWERK_BACKUP_DIR: backupDir,
      FACHWERK_REQUIRE_2FA: require2fa ? "1" : "0",
      FACHWERK_UEBUNGSMODUS: "1",
      FACHWERK_MUSTERSCHULE_PATH: path.join(rootDir, "musterschule/musterschule.json"),
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  proc.stderr.on("data", (d) => {
    stderrBuf += d.toString();
  });
  try {
    await waitForHealth(base);
  } catch (err) {
    if (stderrBuf) console.error("Server stderr:\n", stderrBuf);
    throw err;
  }
  return { proc, base };
}

async function startPortalServer({ port, dbPath, syncToken, demoLogin }) {
  const base = `http://127.0.0.1:${port}`;
  let stderrBuf = "";
  const proc = spawn(process.execPath, [portalServerEntry], {
    cwd: rootDir,
    env: {
      ...process.env,
      PORT: String(port),
      HOSTNAME: "127.0.0.1",
      NODE_ENV: "production",
      BETTER_AUTH_URL: base,
      BETTER_AUTH_SECRET: "e2e-portal-secret-mindestens-32-zeichen-ok",
      FACHWERK_PORTAL_DB_PATH: dbPath,
      FACHWERK_PORTAL_SYNC_TOKEN: syncToken,
      FACHWERK_PORTAL_DEMO_LOGIN: demoLogin ? "1" : "0",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  proc.stderr.on("data", (d) => {
    stderrBuf += d.toString();
  });
  try {
    await waitForHealth(base);
  } catch (err) {
    if (stderrBuf) console.error("Portal stderr:\n", stderrBuf);
    throw err;
  }
  return { proc, base };
}

async function stopServer(proc) {
  proc.kill("SIGTERM");
  await new Promise((r) => setTimeout(r, 300));
}

async function main() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "fachwerk-e2e-"));
  const dbPath = path.join(tmp, "fachwerk.sqlite");
  const backupDir = path.join(tmp, "backups");

  try {
    // 1. Durchlauf: 2FA deaktiviert -> Erst-Registrierung, Musterschule laden, volle E2E- & Sicherheitsprüfung
    console.log("1) Live-Prüfung aller Routen, APIs, Validierung & Datenschutz…");
    let srv = await startServer({ port: 3427, dbPath, backupDir, require2fa: false });
    try {
      const { base } = srv;

      // Unauthentifizierte Seiten -> 307 /login (auch per RSC!)
      for (const p of [
        "/",
        "/uv",
        "/uv/druck?typ=einsatzmitteilung",
        "/aufgaben",
        "/aufgaben/gvp-druck?profil=struktur",
        "/sekretariat",
        "/kollegium",
        "/kollegium/P_001",
        "/faecher",
        "/varianten",
        "/varianten/ausfall?person=P_001",
        "/system/stundentafel",
        "/system/szenarien",
        "/system/datenschutz-druck",
      ]) {
        const r = await fetch(`${base}${p}`, { redirect: "manual" });
        assert(r.status === 307 && r.headers.get("location")?.includes("/login"), `Unauth ${p} -> 307`);
        const rRsc = await fetch(`${base}${p}`, { headers: { RSC: "1" }, redirect: "manual" });
        assert(rRsc.status === 307, `Unauth RSC ${p} -> 307`);
      }

      // Unauthentifizierte APIs + Fake-Cookie -> 401
      for (const [m, p] of [
        ["GET", "/api/suche?q=HOF"],
        ["GET", "/api/personen/P_001"],
        ["GET", "/api/uv?plan=2027/28-1"],
        ["POST", "/api/uv"],
        ["GET", "/api/uv/vorlage?plan=2027/28-1&fach=F_CH"],
        ["GET", "/api/uv/export?plan=2027/28-1&format=csv"],
        ["GET", "/api/uv/untis?planId=2027/28-1"],
        ["GET", "/api/uv/untis?planId=2027/28-1&format=txt"],
        ["GET", "/api/aufgaben?plan=2026/27-1"],
        ["POST", "/api/aufgaben"],
        ["GET", "/api/aufgaben/gvp?profil=struktur&plan=2026/27-1"],
        ["GET", "/api/sekretariat?plan=2026/27-1"],
        ["POST", "/api/sekretariat"],
        ["POST", "/api/einstellungen"],
        ["GET", "/api/benutzer"],
        ["POST", "/api/benutzer"],
        ["POST", "/api/stundentafel"],
        ["POST", "/api/varianten"],
        ["POST", "/api/ausfall"],
        ["POST", "/api/szenarien"],
        ["GET", "/api/datenschutz"],
        ["GET", "/api/backup"],
        ["DELETE", "/api/backup"],
      ]) {
        const r = await fetch(`${base}${p}`, {
          method: m,
          headers: { Cookie: "better-auth.session_token=gefaktes-token" },
        });
        assert(r.status === 401, `Unauth/Fake-Cookie ${m} ${p} -> 401`);
      }

      // Erststart-Sign-Up
      const su = await fetch(`${base}/api/auth/sign-up/email`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: base },
        body: JSON.stringify({ name: "E2E SL", email: "sl@e2e.test", password: "TestPassword123!" }),
      });
      assert(su.status === 200, "Erst-Registrierung -> 200");
      const cookies = su.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");

      // Musterschule laden
      const imp = await fetch(`${base}/api/import/commit`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookies, Origin: base },
        body: JSON.stringify({ mode: "musterschule", confirm: "BESTAND_ERSETZEN" }),
      });
      assert(imp.status === 200, "Musterschule-Import -> 200");

      // Cross-Origin 403 & null/kaputtes JSON 400
      for (const [m, p] of [
        ["POST", "/api/uv"],
        ["POST", "/api/aufgaben"],
        ["POST", "/api/sekretariat"],
        ["POST", "/api/einstellungen"],
        ["POST", "/api/benutzer"],
        ["POST", "/api/stundentafel"],
        ["POST", "/api/varianten"],
        ["POST", "/api/ausfall"],
        ["POST", "/api/szenarien"],
        ["PATCH", "/api/personen/P_002"],
        ["DELETE", "/api/backup"],
      ]) {
        const rCsrf = await fetch(`${base}${p}`, {
          method: m,
          headers: { "Content-Type": "application/json", Cookie: cookies, Origin: "https://evil.example" },
          body: "{}",
        });
        assert(rCsrf.status === 403, `Cross-Origin ${m} ${p} -> 403`);

        const rNull = await fetch(`${base}${p}`, {
          method: m,
          headers: { "Content-Type": "application/json", Cookie: cookies, Origin: base },
          body: "null",
        });
        assert(rNull.status === 400, `null-JSON ${m} ${p} -> 400`);
      }

      // P1-5: Unmögliche Daten live abgewiesen (400)
      const badDate = await fetch(`${base}/api/personen/P_002`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Cookie: cookies, Origin: base },
        body: JSON.stringify({
          befristet_bis: "2027-02-31",
          abgang_voraussichtlich: "0000-99-99",
          abgang_art: "Ruhestand",
          abgang_sicherheit: "feststehend",
        }),
      });
      assert(badDate.status === 400, "P1-5: 2027-02-31 / 0000-99-99 abgewiesen (400)");

      const badSj = await fetch(`${base}/api/szenarien`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookies, Origin: base },
        body: JSON.stringify({
          bezeichnung: "Ungültig",
          ist_standard: false,
          kurs_max_gk: 28,
          kurs_max_lk: 24,
          eingangsprognosen: [{ schuljahr: "2027/99", zuege: 4, schuelerzahl: 108, grundlage: "Test" }],
          uebergangsannahmen: [],
        }),
      });
      assert(badSj.status === 400, "P1-5: Schuljahr 2027/99 abgewiesen (400)");

      // Alle 9 SSR-Seiten prüfen + Datenschutz-Scan gegen alle 78 Geburtsdaten!
      const geburtsdaten = musterschuleJson.person
        .map((p) => p.geburtsdatum)
        .filter((d) => typeof d === "string" && d.length === 10);

      const pages = [
        ["/", "Lagebild"],
        ["/uv?plan=2027/28-1&schritt=1", "Gesamtbilanz 1. Halbjahr"],
        ["/uv?plan=2027/28-1&schritt=5&sicht=konflikte", "Offene Punkte"],
        ["/uv?plan=2027/28-1&schritt=5&sicht=tafel", "Tastaturbedienung"],
        ["/uv?plan=2027/28-1&schritt=5&sicht=lehrkraefte", "Freie Stunden zuerst"],
        ["/uv?plan=2027/28-1&schritt=6", "4. Übergabeliste für SVWS"],
        ["/uv/druck?typ=vorlage&plan=2027/28-1&fach=F_CH", "Fachschaftsvorlage:"],
        ["/uv/druck?typ=einsatzmitteilung&plan=2027/28-1", "Einsatzmitteilungen"],
        ["/uv/druck?typ=klassenuebersicht&plan=2027/28-1", "Klassenübersichten"],
        ["/aufgaben?plan=2026/27-1", "Aufgaben &amp; Geschäftsverteilungsplan"],
        ["/aufgaben/gvp-druck?profil=struktur&plan=2026/27-1", "Aufgabenstruktur (ohne Namen)"],
        ["/aufgaben/gvp-druck?profil=kollegium&plan=2026/27-1", "Zuständigkeiten (Kollegium)"],
        ["/aufgaben/gvp-druck?profil=vollfassung&plan=2026/27-1", "NICHT ZUR VERÖFFENTLICHUNG"],
        ["/sekretariat?plan=2026/27-1", "Im SVWS zu berichtigen"],
        ["/kollegium?plan=2026/27-1", "Belastungsbilanz"],
        ["/kollegium/P_001?plan=2026/27-1", "stille Kontrolle"],
        ["/faecher?plan=2026/27-1&fach=F_CH&tab=bilanz", "Fachpotenzial"],
        ["/faecher?plan=2026/27-1&fach=F_CH&tab=vorschau", "Ganzkurs-Korridor"],
        ["/faecher?plan=2026/27-1&fach=F_CH&tab=ausschreibung", "Übersicht, keine Entscheidung"],
        ["/varianten?plan=2027/28-1&variante=2027/28-1-V1", "Auswirkung Partner-Halbjahr"],
        ["/varianten/ausfall?plan=2027/28-1&person=P_001", "Kein Vertretungsplan."],
        ["/system/stundentafel?plan=2026/27-1", "Stundentafel aus dem Ist ableiten"],
        ["/system/szenarien", "Dauerhaft fünfzügig"],
        ["/system/datenschutz-druck", "Datenschutz- &amp; Freigabe-Statusbericht (D1 / D2)"],
      ];
      for (const [p, needle] of pages) {
        const r = await fetch(`${base}${p}`, { headers: { Cookie: cookies }, redirect: "manual" });
        const html = await r.text();
        assert(r.status === 200 && html.includes(needle), `GET ${p} -> 200 & enthält „${needle}“`);
        for (const gd of geburtsdaten) {
          if (html.includes(gd)) {
            throw new Error(`DATENSCHUTZ-LEAK: Geburtsdatum ${gd} taucht in ${p} auf!`);
          }
        }
      }
      console.log(`  OK: Keines der ${geburtsdaten.length} Geburtsdaten taucht auf den ${pages.length} Seiten auf`);

      // H2-Betrieb & D1/D2-Datenschutz: GET/POST/DELETE /api/backup & GET /api/datenschutz
      const bBadQuery = await fetch(`${base}/api/backup?aufbewahrungTage=abc`, { headers: { Cookie: cookies } });
      assert(bBadQuery.status === 400, "H2: GET /api/backup?aufbewahrungTage=abc -> 400");

      // 4 manuelle Sicherungen erzeugen (zusammen mit vor-musterschule-* mindestens 5 Sicherungen)
      for (let i = 1; i <= 4; i++) {
        await new Promise((r) => setTimeout(r, 15));
        const bPost = await fetch(`${base}/api/backup`, {
          method: "POST",
          headers: { Cookie: cookies, Origin: base },
        });
        assert(
          bPost.status === 200 && bPost.headers.get("cache-control")?.includes("no-store"),
          `H2: POST /api/backup #${i} -> 200 mit Cache-Control: no-store`,
        );
      }

      const bGet = await fetch(`${base}/api/backup`, { headers: { Cookie: cookies } });
      const bJson = await bGet.json();
      assert(
        bGet.status === 200 &&
          bGet.headers.get("cache-control")?.includes("no-store") &&
          Array.isArray(bJson.backups) &&
          bJson.aufbewahrung &&
          bJson.aufbewahrung.aufbewahrungTage === 30 &&
          bJson.aufbewahrung.mindestBehalten === 3 &&
          bJson.aufbewahrung.gesamtAnzahl >= 5 &&
          bJson.aufbewahrung.geschuetzteNamen.length === 3,
        "H2: GET /api/backup liefert backups + aufbewahrung mit Cache-Control: no-store",
      );

      const bBadDel = await fetch(`${base}/api/backup`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json", Cookie: cookies, Origin: base },
        body: JSON.stringify({ modus: "einzeln", name: "../fachwerk.sqlite" }),
      });
      assert(bBadDel.status === 400, "H2: DELETE /api/backup weist Path-Traversal ab (400)");

      // 1) Einzel-Löschung (200) einer nicht geschützten Sicherung
      const loeschbare = bJson.aufbewahrung.eintraege.filter((e) => e.loeschbar);
      assert(loeschbare.length >= 2, "H2: Mindestens 2 löschbare Sicherungen oberhalb des 3er-Schutzes");
      const einzelZiel = loeschbare[0].name;
      const bSingleDel = await fetch(`${base}/api/backup`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json", Cookie: cookies, Origin: base },
        body: JSON.stringify({ modus: "einzeln", name: einzelZiel }),
      });
      const bSingleJson = await bSingleDel.json();
      assert(
        bSingleDel.status === 200 &&
          bSingleDel.headers.get("cache-control")?.includes("no-store") &&
          Array.isArray(bSingleJson.geloescht) &&
          bSingleJson.geloescht.includes(einzelZiel) &&
          bSingleJson.verbleibend === bJson.aufbewahrung.gesamtAnzahl - 1,
        "H2: DELETE /api/backup (modus=einzeln) löscht ungeschützte Sicherung (200)",
      );

      // 2) Abgelaufene Bereinigung (200) bis genau zum 3er-Schutz
      const verbleibendeLoeschbare = loeschbare.slice(1).map((e) => e.name);
      const vor45Tagen = new Date(Date.now() - 45 * 86_400_000);
      for (const name of verbleibendeLoeschbare) {
        fs.utimesSync(path.join(backupDir, name), vor45Tagen, vor45Tagen);
      }
      const bExpiredDel = await fetch(`${base}/api/backup`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json", Cookie: cookies, Origin: base },
        body: JSON.stringify({ modus: "abgelaufene", aufbewahrungTage: 30 }),
      });
      const bExpiredJson = await bExpiredDel.json();
      assert(
        bExpiredDel.status === 200 &&
          bExpiredDel.headers.get("cache-control")?.includes("no-store") &&
          bExpiredJson.geloescht.length === verbleibendeLoeschbare.length &&
          bExpiredJson.verbleibend === 3,
        "H2: DELETE /api/backup (modus=abgelaufene) bereinigt bis zum 3er-Mindestschutz (200)",
      );

      // 3) 3er-Mindestschutz (409) auch bei Rückdatierung der verbleibenden 3 Sicherungen
      const bRest = await fetch(`${base}/api/backup`, { headers: { Cookie: cookies } });
      const bRestJson = await bRest.json();
      assert(bRestJson.aufbewahrung.gesamtAnzahl === 3, "H2: Genau 3 geschützte Sicherungen verbleiben");
      const aeltesteGeschuetzte = bRestJson.aufbewahrung.geschuetzteNamen[2];
      const vor60Tagen = new Date(Date.now() - 60 * 86_400_000);
      fs.utimesSync(path.join(backupDir, aeltesteGeschuetzte), vor60Tagen, vor60Tagen);

      const bExpiredEmpty = await fetch(`${base}/api/backup`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json", Cookie: cookies, Origin: base },
        body: JSON.stringify({ modus: "abgelaufene", aufbewahrungTage: 30 }),
      });
      const bExpiredEmptyJson = await bExpiredEmpty.json();
      assert(
        bExpiredEmpty.status === 200 &&
          bExpiredEmptyJson.geloescht.length === 0 &&
          bExpiredEmptyJson.verbleibend === 3,
        "H2: DELETE /api/backup (abgelaufene) unterschreitet niemals 3 Sicherungen",
      );

      const bProtDel = await fetch(`${base}/api/backup`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json", Cookie: cookies, Origin: base },
        body: JSON.stringify({ modus: "einzeln", name: aeltesteGeschuetzte }),
      });
      assert(bProtDel.status === 409, "H2: DELETE /api/backup schützt letzte 3 Sicherungen (409)");

      const dsBadQuery = await fetch(`${base}/api/datenschutz?aufbewahrungTage=5`, { headers: { Cookie: cookies } });
      assert(dsBadQuery.status === 400, "D1/D2: GET /api/datenschutz?aufbewahrungTage=5 -> 400");
      const dsGet = await fetch(`${base}/api/datenschutz`, { headers: { Cookie: cookies } });
      const dsText = await dsGet.text();
      assert(
        dsGet.status === 200 &&
          dsGet.headers.get("cache-control")?.includes("no-store") &&
          dsText.includes('"aktive_personen":84') &&
          !dsText.includes("Hoffmann") &&
          !dsText.includes("sl@e2e.test"),
        "D1/D2: GET /api/datenschutz liefert klartextfreie Aggregate (200, no-store)",
      );

      // P0-2: Stundentafel-Bedarfs-Update auf gültig -> 400
      const badSt = await fetch(`${base}/api/stundentafel`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookies, Origin: base },
        body: JSON.stringify({
          plan_id: "2026/27-1",
          gueltig_ab: "2026-08-01",
          bedarf_aktualisieren: true,
          eintraege: [{ aufgabe_id: "A_U_CH_S1", jahrgang: "7", wochenstunden_ch: 200, halbjahre: "beide" }],
        }),
      });
      assert(badSt.status === 400, "P0-2: Stundentafel Bedarfs-Update auf gültig abgewiesen (400)");

      // P1-1 & P2-5: Delta auf gültigen Plan -> 400 ohne rohen SQL-Text
      const badDelta = await fetch(`${base}/api/varianten/2027%2F28-1-V1`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookies, Origin: base },
        body: JSON.stringify({
          aktion: "delta_hinzufuegen",
          lerngruppe_id: "LG_0001",
          person_id: "P_001",
          gilt_ab: "2027-08-01",
          gilt_bis: "2028-01-31",
          wochenstunden_ch: 400,
          deputat_stunden_ch: 400,
        }),
      });
      const badDeltaJson = await badDelta.json();
      assert(
        badDelta.status === 400 && !String(badDeltaJson.error).includes("FOREIGN KEY"),
        "P1-1/P2-5: Delta auf gültigen Plan sauber abgewiesen (400)",
      );

      // Ausfall durchrechnen: rechnen, Folgen ansehen, als Variante anlegen (und wieder verwerfen)
      const ausfall = (body, headers = {}) =>
        fetch(`${base}/api/ausfall`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Cookie: cookies, Origin: base, ...headers },
          body: JSON.stringify(body),
        });
      const ausfallBasis = { plan_id: "2027/28-1", person_id: "P_001", gilt_ab: "2027-08-01", gilt_bis: "2028-01-31" };
      const ausfallRes = await ausfall({ aktion: "berechnen", ...ausfallBasis });
      const ausfallText = await ausfallRes.text();
      const { ergebnis } = JSON.parse(ausfallText);
      assert(
        ausfallRes.status === 200 && ergebnis.moeglichkeiten.length > 0 && !geburtsdaten.some((gd) => ausfallText.includes(gd)),
        "Ausfall: Möglichkeiten berechnet, ohne Geburtsdaten",
      );
      const auswahl = ergebnis.moeglichkeiten[0].wechsel.map((w) => ({
        lerngruppe_id: w.lerngruppe_id,
        person_id: w.nach_person_id,
      }));
      const ausfallUnzulaessig = await ausfall({
        aktion: "variante_anlegen",
        ...ausfallBasis,
        auswahl: [{ ...auswahl[0], person_id: "P_001" }],
        bezeichnung: "Unzulässig",
        plan_version: ergebnis.plan_version,
      });
      assert(ausfallUnzulaessig.status === 409, "Ausfall: Auswahl gegen die Regeln abgewiesen (409)");
      const fachfremdBasis = { ...ausfallBasis, person_id: "P_007", gilt_bis: "2028-07-31" };
      const fachfremdWahl = { auswahl: [{ lerngruppe_id: "LG_0629", person_id: "P_008" }] };
      const fachfremdFolgen = await ausfall({ aktion: "folgen", ...fachfremdBasis, ...fachfremdWahl });
      const fachfremdVariante = await ausfall({
        aktion: "variante_anlegen",
        ...fachfremdBasis,
        ...fachfremdWahl,
        bezeichnung: "Fachfremd",
        plan_version: ergebnis.plan_version,
      });
      assert(
        fachfremdFolgen.status === 409 && fachfremdVariante.status === 409,
        "Ausfall: fachfremde Übernahme ohne Zulassung abgewiesen (Folgen und Variante, 409)",
      );
      const ausfallFolgen = await ausfall({ aktion: "folgen", ...ausfallBasis, auswahl });
      assert(ausfallFolgen.status === 200 && (await ausfallFolgen.json()).folgen.personen.length > 1, "Ausfall: Folgen -> 200");
      const ausfallVariante = await ausfall({
        aktion: "variante_anlegen",
        ...ausfallBasis,
        auswahl,
        bezeichnung: "E2E Ausfall",
        plan_version: ergebnis.plan_version,
      });
      const ausfallVarianteJson = await ausfallVariante.json();
      assert(ausfallVariante.status === 201 && ausfallVarianteJson.variante_plan_id, "Ausfall: als Variante angelegt (201)");
      const ausfallWeg = await fetch(`${base}/api/varianten/${encodeURIComponent(ausfallVarianteJson.variante_plan_id)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookies, Origin: base },
        body: JSON.stringify({ aktion: "verwerfen" }),
      });
      assert(ausfallWeg.status === 200, "Ausfall: Variante wieder verworfen");
      const ausfallGueltig = await ausfall({
        aktion: "variante_anlegen",
        plan_id: "2026/27-1",
        person_id: "P_001",
        gilt_ab: "2026-08-01",
        gilt_bis: "2027-01-31",
        auswahl,
        bezeichnung: "Gültig",
        plan_version: 1,
      });
      assert(ausfallGueltig.status === 400, "Ausfall: keine Variante auf gültigem Plan (400)");
      const ausfallGross = await ausfall({ aktion: "berechnen", fuellung: "x".repeat(70 * 1024) });
      assert(ausfallGross.status === 413, "Ausfall: Body über 64 KiB abgewiesen (413)");

      // Stufe 2 Live-Checks: Excel-Vorlage downloaden + zurückprüfen (idempotent), CSV/Excel Übergabeliste, Schutz gegen gültigen Plan
      const xlVorlage = await fetch(`${base}/api/uv/vorlage?plan=2027/28-1&fach=F_CH&format=xlsx`, {
        headers: { Cookie: cookies },
      });
      const xlBytes = new Uint8Array(await xlVorlage.arrayBuffer());
      assert(
        xlVorlage.status === 200 && xlBytes.byteLength > 3000 && xlBytes[0] === 0x50 && xlBytes[1] === 0x4b,
        "Stufe 2: Excel-Fachschaftsvorlage (.xlsx) erzeugt",
      );

      const xlCheck = await fetch(`${base}/api/uv/vorlage?plan=2027/28-1&fach=F_CH`, {
        method: "POST",
        headers: { "Content-Type": "application/octet-stream", Cookie: cookies, Origin: base },
        body: xlBytes,
      });
      const xlCheckJson = await xlCheck.json();
      assert(
        xlCheck.status === 200 && xlCheckJson.ok && xlCheckJson.pruefung.fehler_anzahl === 0,
        "Stufe 2: Excel-Rücklauf erfolgreich geprüft (0 Fehler)",
      );

      // Rohe SQLite-Bytes an /api/uv/vorlage abweisen
      const badSqliteUpload = await fetch(`${base}/api/uv/vorlage?plan=2027/28-1`, {
        method: "POST",
        headers: { "Content-Type": "application/octet-stream", Cookie: cookies, Origin: base },
        body: Buffer.from("SQLite format 3\0test"),
      });
      assert(badSqliteUpload.status === 400, "Stufe 2: Rohe SQLite an /api/uv/vorlage abgewiesen (400)");

      const csvExp = await fetch(`${base}/api/uv/export?plan=2027/28-1&format=csv`, {
        headers: { Cookie: cookies },
      });
      const csvText = await csvExp.text();
      assert(
        csvExp.status === 200 && csvText.includes("1_Klassenleitung") && csvText.includes("3_Klassenverband"),
        "Stufe 2: Weg-1-Übergabeliste CSV enthält alle SVWS-Bereiche",
      );

      const xlExp = await fetch(`${base}/api/uv/export?plan=2027/28-1&format=xlsx`, {
        headers: { Cookie: cookies },
      });
      const xlExpBytes = new Uint8Array(await xlExp.arrayBuffer());
      assert(
        xlExp.status === 200 && xlExpBytes.byteLength > 4000 && xlExpBytes[0] === 0x50 && xlExpBytes[1] === 0x4b,
        "Stufe 2: Weg-1-Übergabeliste Excel (.xlsx) erzeugt",
      );

      // Stufe 2b Live-Checks: Weg-2-Untis-Export (/api/uv/untis): Cross-Site-Schutz, Same-Origin-Vorschau/TXT, Header, Varianten-Sperre & Datenschutz
      const untisCrossSiteVorschau = await fetch(`${base}/api/uv/untis?planId=2027/28-1&format=vorschau`, {
        headers: { Cookie: cookies, "Sec-Fetch-Site": "cross-site" },
      });
      assert(untisCrossSiteVorschau.status === 403, "Stufe 2b: /api/uv/untis (vorschau) Cross-Site -> 403");

      const untisCrossSiteTxt = await fetch(`${base}/api/uv/untis?planId=2027/28-1&format=txt`, {
        headers: { Cookie: cookies, "Sec-Fetch-Site": "cross-site" },
      });
      assert(untisCrossSiteTxt.status === 403, "Stufe 2b: /api/uv/untis (txt) Cross-Site -> 403");

      const untisCrossOrigin = await fetch(`${base}/api/uv/untis?planId=2027/28-1&format=txt`, {
        headers: { Cookie: cookies, Origin: "https://evil.example" },
      });
      assert(untisCrossOrigin.status === 403, "Stufe 2b: /api/uv/untis fremder Origin -> 403");

      const untisCrossReferer = await fetch(`${base}/api/uv/untis?planId=2027/28-1&format=txt`, {
        headers: { Cookie: cookies, Referer: "https://evil.example/angriff" },
      });
      assert(untisCrossReferer.status === 403, "Stufe 2b: /api/uv/untis fremder Referer -> 403");

      const untisVorschau = await fetch(`${base}/api/uv/untis?planId=2027/28-1&format=vorschau`, {
        headers: { Cookie: cookies, "Sec-Fetch-Site": "same-origin" },
      });
      const untisVorschauText = await untisVorschau.text();
      const untisVorschauJson = JSON.parse(untisVorschauText);
      assert(
        untisVorschau.status === 200 &&
          untisVorschau.headers.get("cache-control")?.includes("no-store") &&
          untisVorschauJson.ok === true &&
          untisVorschauJson.zeilenAnzahl > 500 &&
          !("warnungenNachTyp" in untisVorschauJson),
        "Stufe 2b: /api/uv/untis Same-Origin Vorschau -> 200 (Cache-Control: no-store)",
      );

      const untisTxt = await fetch(`${base}/api/uv/untis?planId=2027/28-1&format=txt`, {
        headers: { Cookie: cookies, "Sec-Fetch-Site": "same-origin" },
      });
      const untisTxtBody = await untisTxt.text();
      const untisErsteZeile = untisTxtBody.split("\r\n")[0] ?? "";
      assert(
        untisTxt.status === 200 &&
          untisTxt.headers.get("content-disposition") === 'attachment; filename="GPU002-2027-28-1.txt"' &&
          untisTxt.headers.get("cache-control")?.includes("no-store") &&
          untisTxt.headers.get("x-content-type-options") === "nosniff" &&
          untisErsteZeile.split(";").length === 46,
        "Stufe 2b: /api/uv/untis TXT-Download -> 200 mit 46 Spalten & Sicherheits-Headern",
      );

      for (const gd of geburtsdaten) {
        if (
          untisVorschauText.includes(gd) ||
          untisVorschauText.includes(gd.replace(/-/g, "")) ||
          untisTxtBody.includes(gd) ||
          untisTxtBody.includes(gd.replace(/-/g, ""))
        ) {
          throw new Error(`DATENSCHUTZ-LEAK im Untis-Export: Geburtsdatum ${gd}`);
        }
      }
      console.log(`  OK: Stufe 2b: Keines der ${geburtsdaten.length} Geburtsdaten im Untis-Export (Vorschau & TXT)`);

      const untisVarAufGueltig = await fetch(
        `${base}/api/uv/untis?planId=2026/27-1&variante=2027/28-1-V1&format=vorschau`,
        { headers: { Cookie: cookies, "Sec-Fetch-Site": "same-origin" } },
      );
      assert(
        untisVarAufGueltig.status === 400,
        "Stufe 2b: Variante auf gültigem Planstand an /api/uv/untis abgewiesen (400)",
      );

      // UV-Mutation auf gültigem Plan abgewiesen (400)
      const uvOnGueltig = await fetch(`${base}/api/uv`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookies, Origin: base },
        body: JSON.stringify({
          aktion: "vorbelegung_setzen",
          plan_id: "2026/27-1",
          lerngruppe_id: "LG_0001",
          person_id: "P_001",
        }),
      });
      assert(uvOnGueltig.status === 400, "Stufe 2: UV-Änderung auf gültigem Plan abgewiesen (400)");

      // Stufe 3 Live-Checks: GVP Struktur ohne Personennamen, P1-7 verbindlicher Schalter, P1-8 CSV-Kennzeichnung, P1-9 Druck-Rahmen
      const gvpStrukturCsv = await fetch(`${base}/api/aufgaben/gvp?profil=struktur&plan=2026/27-1&format=csv`, {
        headers: { Cookie: cookies },
      });
      const gvpStrukturText = await gvpStrukturCsv.text();
      assert(
        gvpStrukturCsv.status === 200 &&
          gvpStrukturText.includes("1.1 Schulleitung") &&
          gvpStrukturText.includes("# Ausgabe;") &&
          !gvpStrukturText.includes("(HOF,"),
        "Stufe 3: GVP-Ausgabe Aufgabenstruktur CSV mit Metadaten und ohne Personennamen/Kürzel",
      );

      // P1-7 live: ?anrechnung=1 darf gvp_anrechnung_kollegium=false NICHT umgehen!
      const gvpKolBypass = await fetch(
        `${base}/api/aufgaben/gvp?profil=kollegium&plan=2026/27-1&anrechnung=1`,
        { headers: { Cookie: cookies } },
      );
      const gvpKolBypassJson = await gvpKolBypass.json();
      assert(
        gvpKolBypass.status === 200 &&
          gvpKolBypassJson.ok &&
          gvpKolBypassJson.ausgabe?.anrechnung_angezeigt === false &&
          !JSON.stringify(gvpKolBypassJson.ausgabe).includes("anrechnungsstunden_ch"),
        "P1-7: ?anrechnung=1 kann ausgeschaltetes gvp_anrechnung_kollegium nicht umgehen",
      );

      // P1-8 live: Vollfassung-CSV trägt Vertraulichkeit im Dateinamen, Kopfzeile und Spalte Ausgabe
      const gvpVollCsv = await fetch(`${base}/api/aufgaben/gvp?profil=vollfassung&plan=2026/27-1&format=csv`, {
        headers: { Cookie: cookies },
      });
      const gvpVollCsvText = await gvpVollCsv.text();
      const gvpVollDisp = gvpVollCsv.headers.get("content-disposition") ?? "";
      assert(
        gvpVollCsv.status === 200 &&
          gvpVollDisp.includes("VERTRAULICH") &&
          gvpVollDisp.includes("Arbeitsstand") &&
          gvpVollCsvText.includes("NICHT ZUR VERÖFFENTLICHUNG") &&
          gvpVollCsvText.includes("VERTRAULICH – Vollfassung"),
        "P1-8: GVP-Vollfassung CSV trägt Vertraulichkeit & Fassung in Dateiname, Kopfzeile & Spalte",
      );

      // P1-9 live: Druckansicht Vollfassung hat wiederholten table-header/footer-Rahmen
      const gvpDruckVoll = await fetch(`${base}/aufgaben/gvp-druck?profil=vollfassung&plan=2026/27-1`, {
        headers: { Cookie: cookies },
      });
      const gvpDruckVollHtml = await gvpDruckVoll.text();
      assert(
        gvpDruckVoll.status === 200 &&
          gvpDruckVollHtml.includes("gvp-print-frame") &&
          gvpDruckVollHtml.includes("<tfoot>") &&
          gvpDruckVollHtml.includes("NICHT ZUR VERÖFFENTLICHUNG"),
        "P1-9: GVP-Vollfassung Druckansicht nutzt wiederholten Kopf-/Fußzeilen-Rahmen",
      );

      // P2-14 live: Variante an /api/aufgaben/gvp -> 400
      const gvpVar = await fetch(`${base}/api/aufgaben/gvp?profil=struktur&plan=2027/28-1-V1`, {
        headers: { Cookie: cookies },
      });
      assert(gvpVar.status === 400, "P2-14: Variante an /api/aufgaben/gvp abgewiesen (400)");

      // P1-13 live: Schulleitung legt Sekretariatskonto über /api/benutzer an; Selbstregistrierung bleibt gesperrt!
      const secondPublicSignUp = await fetch(`${base}/api/auth/sign-up/email`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: base },
        body: JSON.stringify({ name: "Angreifer", email: "evil@e2e.test", password: "TestPassword123!" }),
      });
      assert(secondPublicSignUp.status === 403, "P1-13: Öffentliche Zweit-Registrierung bleibt gesperrt (403)");

      const createSek = await fetch(`${base}/api/benutzer`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookies, Origin: base },
        body: JSON.stringify({
          name: "E2E Sekretariat",
          email: "sek@e2e.test",
          password: "SekPassword123!",
          role: "sekretariat",
        }),
      });
      const createSekJson = await createSek.json();
      assert(
        createSek.status === 201 && createSekJson.ok && createSekJson.konto?.role === "sekretariat",
        "P1-13: Schulleitung legt Sekretariatskonto über /api/benutzer an (201)",
      );

      // Schulleitungs-Session wurde durch Kontoanlage NICHT überschrieben!
      const slCheck = await fetch(`${base}/api/benutzer`, { headers: { Cookie: cookies } });
      assert(slCheck.status === 200, "P1-13: Schulleitungs-Session bleibt nach Kontoanlage aktiv");

      // Sekretariatskonto meldet sich normal an
      const sekLogin = await fetch(`${base}/api/auth/sign-in/email`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: base },
        body: JSON.stringify({ email: "sek@e2e.test", password: "SekPassword123!" }),
      });
      assert(sekLogin.status === 200, "P1-13: Anmeldung mit Sekretariatskonto -> 200");
      const sekCookies = sekLogin.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");

      // Rollengrenze (HTML & RSC): Sekretariat wird von allen Schulleitungsseiten nach /sekretariat umgeleitet
      for (const slPage of [
        "/",
        "/uv",
        "/aufgaben",
        "/aufgaben/gvp-druck?profil=vollfassung&plan=2026/27-1",
        "/kollegium",
        "/kollegium/P_001",
        "/faecher",
        "/varianten",
        "/varianten/ausfall?person=P_001",
        "/import",
        "/system/stundentafel",
        "/system/szenarien",
        "/system/datenschutz-druck",
      ]) {
        const rHtml = await fetch(`${base}${slPage}`, { headers: { Cookie: sekCookies }, redirect: "manual" });
        assert(
          rHtml.status === 307 && rHtml.headers.get("location")?.includes("/sekretariat"),
          `RBAC Sekretariat HTML ${slPage} -> 307 /sekretariat`,
        );
        const rRsc = await fetch(`${base}${slPage}`, {
          headers: { Cookie: sekCookies, RSC: "1" },
          redirect: "manual",
        });
        const rRscBody = await rRsc.text();
        const rscRedirectOk =
          rRsc.status === 307 ||
          (rRsc.status === 200 && rRscBody.includes("NEXT_REDIRECT") && rRscBody.includes("/sekretariat"));
        assert(
          rscRedirectOk && !rRscBody.includes("Belastungsbilanz") && !rRscBody.includes("Fachampel"),
          `RBAC Sekretariat RSC ${slPage} -> Redirect /sekretariat ohne SL-Daten`,
        );
      }

      // Rollengrenze APIs: Sekretariat erhält auf allen Schulleitungs-APIs 403
      for (const [m, p] of [
        ["GET", "/api/suche?q=HOF"],
        ["GET", "/api/personen/P_001"],
        ["GET", "/api/uv?plan=2027/28-1"],
        ["POST", "/api/uv"],
        ["GET", "/api/uv/untis?planId=2027/28-1"],
        ["GET", "/api/uv/untis?planId=2027/28-1&format=txt"],
        ["GET", "/api/aufgaben?plan=2026/27-1"],
        ["POST", "/api/aufgaben"],
        ["POST", "/api/ausfall"],
        ["GET", "/api/aufgaben/gvp?profil=struktur&plan=2026/27-1"],
        ["POST", "/api/einstellungen"],
        ["GET", "/api/benutzer"],
        ["POST", "/api/benutzer"],
        ["GET", "/api/backup"],
        ["POST", "/api/backup"],
        ["DELETE", "/api/backup"],
        ["GET", "/api/datenschutz"],
      ]) {
        const r = await fetch(`${base}${p}`, {
          method: m,
          headers: { "Content-Type": "application/json", Cookie: sekCookies, Origin: base },
          body: m === "POST" || m === "DELETE" ? "{}" : undefined,
        });
        assert(r.status === 403, `RBAC Sekretariat ${m} ${p} -> 403`);
      }

      // Selbsthochstufung über Better Auth update-user darf Rolle nicht ändern
      await fetch(`${base}/api/auth/update-user`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: sekCookies, Origin: base },
        body: JSON.stringify({ name: "E2E Sekretariat", role: "schulleitung" }),
      });
      const stillBlocked = await fetch(`${base}/api/aufgaben?plan=2026/27-1`, {
        headers: { Cookie: sekCookies },
      });
      assert(stillBlocked.status === 403, "RBAC: Rollen-Selbsthochstufung blockiert (weiterhin 403)");

      // Sekretariat darf /sekretariat + /api/sekretariat nutzen (ohne Geburtsdaten!)
      const sekPage = await fetch(`${base}/sekretariat?plan=2026/27-1`, { headers: { Cookie: sekCookies } });
      const sekPageHtml = await sekPage.text();
      assert(sekPage.status === 200 && sekPageHtml.includes("Im SVWS zu berichtigen"), "RBAC: Sekretariat GET /sekretariat -> 200");
      for (const gd of geburtsdaten) {
        if (sekPageHtml.includes(gd)) {
          throw new Error(`DATENSCHUTZ-LEAK im Sekretariat: Geburtsdatum ${gd}`);
        }
      }

      // P2-19 live: Varianten-ID an /api/sekretariat -> 400
      const sekVar = await fetch(`${base}/api/sekretariat?plan=2027/28-1-V1`, { headers: { Cookie: sekCookies } });
      assert(sekVar.status === 400, "P2-19: Variante an /api/sekretariat abgewiesen (400)");

      // P1-12 live: Sekretariat darf KEINE Fach-Lehrbefähigung eintragen -> 403!
      const lbQual = musterschuleJson.qualifikation.find((q) => q.art === "Lehrbefähigung");
      const sekLb = await fetch(`${base}/api/sekretariat`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: sekCookies, Origin: base },
        body: JSON.stringify({
          aktion: "neuer_nachweis",
          person_id: "P_001",
          qualifikation_id: lbQual.qualifikation_id,
          nachweis: "Unzulässige Lehrbefähigung",
          erworben_am: "2026-09-01",
          gueltig_bis: null,
        }),
      });
      assert(sekLb.status === 403, "P1-12: Sekretariat kann keine Fach-Lehrbefähigung eintragen (403)");

      // P2-j live: Passwort aus 10 Leerzeichen wird abgelehnt (400)
      const blankPw = await fetch(`${base}/api/benutzer`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookies, Origin: base },
        body: JSON.stringify({
          name: "Leerzeichen-Test",
          email: "blank@e2e.test",
          password: "          ",
          role: "sekretariat",
        }),
      });
      assert(blankPw.status === 400, "P2-j: Passwort aus 10 Leerzeichen abgewiesen (400)");

      // P2-k live: Temporäres 2. Sekretariatskonto anlegen, Passwort zurücksetzen (alte Session ungültig) & wieder entfernen
      const tmpSek = await fetch(`${base}/api/benutzer`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookies, Origin: base },
        body: JSON.stringify({
          name: "Temp Sekretariat",
          email: "sek-temp@e2e.test",
          password: "TempPassword123!",
          role: "sekretariat",
        }),
      });
      const tmpSekJson = await tmpSek.json();
      assert(tmpSek.status === 201 && tmpSekJson.konto?.id, "P2-k: Temporäres Sekretariatskonto angelegt (201)");

      const tmpLogin = await fetch(`${base}/api/auth/sign-in/email`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: base },
        body: JSON.stringify({ email: "sek-temp@e2e.test", password: "TempPassword123!" }),
      });
      const tmpCookies = tmpLogin.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");

      const resetRes = await fetch(`${base}/api/benutzer`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Cookie: cookies, Origin: base },
        body: JSON.stringify({ userId: tmpSekJson.konto.id, newPassword: "NeuesPassword456!" }),
      });
      assert(resetRes.status === 200, "P2-k: Passwort-Reset via PATCH /api/benutzer -> 200");

      const oldSessAfterReset = await fetch(`${base}/api/sekretariat`, { headers: { Cookie: tmpCookies } });
      assert(oldSessAfterReset.status === 401, "P2-k: Alte Session nach Passwort-Reset ungültig (401)");

      const delRes = await fetch(`${base}/api/benutzer`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json", Cookie: cookies, Origin: base },
        body: JSON.stringify({ userId: tmpSekJson.konto.id }),
      });
      assert(delRes.status === 200, "P2-k: Benutzerkonto entfernen via DELETE /api/benutzer -> 200");

      const loginDeleted = await fetch(`${base}/api/auth/sign-in/email`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: base },
        body: JSON.stringify({ email: "sek-temp@e2e.test", password: "NeuesPassword456!" }),
      });
      assert(loginDeleted.status !== 200, "P2-k: Gelöschtes Konto kann sich nicht mehr anmelden");

      // Ungültiges Datum über Sekretariat -> 400
      const badNachweis = await fetch(`${base}/api/sekretariat`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: sekCookies, Origin: base },
        body: JSON.stringify({
          aktion: "neuer_nachweis",
          person_id: "P_001",
          qualifikation_id: "Q_ERSTHELFER",
          nachweis: "Ungültig",
          erworben_am: "2027-02-31",
          gueltig_bis: "2029-01-01",
        }),
      });
      assert(badNachweis.status === 400, "Stufe 3: Ungültiges Nachweisdatum im Sekretariat abgewiesen (400)");

      // --- Stufe 4 Live End-to-End: Kern <-> Portal (JWE+JWS, Demo-Login, Selbstauskunft, Vereinbarung, Rückmeldung) ---
      console.log("1b) Live-Prüfung Stufe 4 (ausgelagertes Portal, JWE+JWS-Sync, Schutzklasse 2 & 3)…");
      const portalDbPath = path.join(tmp, "portal.sqlite");
      const syncToken = "e2e-sync-token-geheim-32-zeichen-ok";
      const portalSrv = await startPortalServer({
        port: 3429,
        dbPath: portalDbPath,
        syncToken,
        demoLogin: true,
      });
      try {
        const pBase = portalSrv.base;

        // Unauth Portal / -> 307 /login, /api/me -> 401, /api/sync/hin ohne Token -> 401
        const pUnauthHome = await fetch(`${pBase}/`, { redirect: "manual" });
        assert(
          pUnauthHome.status === 307 && pUnauthHome.headers.get("location")?.includes("/login"),
          "Stufe 4 Portal: Unauth / -> 307 /login",
        );
        const pUnauthMe = await fetch(`${pBase}/api/me`);
        assert(pUnauthMe.status === 401, "Stufe 4 Portal: Unauth /api/me -> 401");
        const pNoSyncAuth = await fetch(`${pBase}/api/sync/hin`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({}),
        });
        assert(pNoSyncAuth.status === 401, "Stufe 4 Portal: /api/sync/hin ohne Sync-Token -> 401");

        // P2-18: Minimaler Healthcheck ohne interne Zähler oder Personenzahlen
        const pHealth = await fetch(`${pBase}/api/health`);
        const pHealthJson = await pHealth.json();
        assert(
          pHealth.status === 200 &&
            pHealthJson.ok === true &&
            !("personen" in pHealthJson) &&
            !("letzte_hin_nr" in pHealthJson) &&
            !("uebungsdaten_aktiv" in pHealthJson),
          "Stufe 4 Portal (P2-18): /api/health liefert nur minimalen Status ohne interne Zähler",
        );

        // P1-6: /api/admin/keys ohne bzw. mit falschem Sync-Token -> 401
        const pKeysNoAuth = await fetch(`${pBase}/api/admin/keys`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({}),
        });
        assert(pKeysNoAuth.status === 401, "Stufe 4 Portal (P1-6): /api/admin/keys ohne Token -> 401");
        const pKeysWrongAuth = await fetch(`${pBase}/api/admin/keys`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: "Bearer falsches-token-00000000000000000000" },
          body: JSON.stringify({}),
        });
        assert(pKeysWrongAuth.status === 401, "Stufe 4 Portal (P1-6): /api/admin/keys mit falschem Token -> 401");

        // Vor erstem signierten Hin-Paket MUSS Demo-Login 403 sein!
        const pEarlyDemo = await fetch(`${pBase}/api/demo-login`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Origin: pBase },
          body: JSON.stringify({ person_id: "P_001" }),
        });
        assert(pEarlyDemo.status === 403, "Stufe 4 Portal: Demo-Login vor erstem signierten Hin-Paket gesperrt (403)");

        // Sekretariat darf /api/portal, /api/vereinbarungen, /api/rueckmeldungen NICHT aufrufen (403)!
        for (const pRoute of ["/api/portal", "/api/vereinbarungen?personId=P_001", "/api/rueckmeldungen"]) {
          const rSekBlock = await fetch(`${base}${pRoute}`, { headers: { Cookie: sekCookies } });
          assert(rSekBlock.status === 403, `Stufe 4 RBAC: Sekretariat auf ${pRoute} -> 403`);
        }

        // SL-Seite /system/portal erreichbar (200), Selbstauskunft aktivieren
        const rPortalPage = await fetch(`${base}/system/portal`, { headers: { Cookie: cookies } });
        assert(rPortalPage.status === 200, "Stufe 4 Kern: /system/portal -> 200");
        const rEnableSelbst = await fetch(`${base}/api/einstellungen`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Cookie: cookies, Origin: base },
          body: JSON.stringify({ selbstauskunft_aktiv: true }),
        });
        assert(rEnableSelbst.status === 200, "Stufe 4 Kern: selbstauskunft_aktiv = true gespeichert");

        // SL versucht unzulässigerweise von_beiden_bestaetigt = true zu setzen -> 400 (.strict())!
        const rBadVer = await fetch(`${base}/api/vereinbarungen`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Cookie: cookies, Origin: base },
          body: JSON.stringify({
            person_id: "P_001",
            aufgabe_id: "A_GVP_JUFO",
            ziel: "Test",
            unterstuetzung: "Klärung",
            termin: "2027-06-01",
            status: "offen",
            gespraech_am: "2026-12-17",
            ruecksprache_bis: null,
            von_beiden_bestaetigt: true,
          }),
        });
        assert(rBadVer.status === 400, "Stufe 4 Schutzklasse 3: SL darf von_beiden_bestaetigt nicht einseitig senden (400)");

        // Gültige Vereinbarung anlegen
        const rNewVer = await fetch(`${base}/api/vereinbarungen`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Cookie: cookies, Origin: base },
          body: JSON.stringify({
            person_id: "P_001",
            aufgabe_id: "A_GVP_JUFO",
            ziel: "E2E-Übergabe Jugend forscht",
            unterstuetzung: "Einarbeitung im Tandem",
            termin: "2027-06-01",
            status: "offen",
            gespraech_am: "2026-12-17",
            ruecksprache_bis: "2027-07-31",
          }),
        });
        const newVerJson = await rNewVer.json();
        assert(rNewVer.status === 200 && Boolean(newVerJson.vereinbarung_id), "Stufe 4 Kern: Vereinbarung angelegt");

        // P1-8: Blinder Abruf von Portal-Keys ohne Fingerabdruck-Bestätigung -> 400!
        const rBlindFetch = await fetch(`${base}/api/portal`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Cookie: cookies, Origin: base },
          body: JSON.stringify({
            aktion: "konfig_speichern",
            portal_url: pBase,
            sync_token: syncToken,
            public_keys_abrufen: true,
          }),
        });
        assert(rBlindFetch.status === 400, "Stufe 4 (P1-8): Ungeprüfter Schlüsselabruf ohne Fingerabdruck -> 400");

        // P1-8: Zweistufige Schlüsselkopplung (1. Vorschau + Fingerabdrücke -> 2. Bestätigen & speichern)
        const rVorschau = await fetch(`${base}/api/portal`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Cookie: cookies, Origin: base },
          body: JSON.stringify({ aktion: "public_keys_vorschau", portal_url: pBase }),
        });
        const vorschauJson = await rVorschau.json();
        assert(
          rVorschau.status === 200 &&
            vorschauJson.vorschau?.sign_fingerabdruck?.length === 64 &&
            vorschauJson.vorschau?.enc_fingerabdruck?.length === 64,
          "Stufe 4 (P1-8): Schritt 1 Schlüssel-Vorschau liefert SHA-256-Fingerabdrücke",
        );

        const rKonfig = await fetch(`${base}/api/portal`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Cookie: cookies, Origin: base },
          body: JSON.stringify({
            aktion: "konfig_speichern",
            portal_url: pBase,
            sync_token: syncToken,
            portal_sign_pub_jwk: vorschauJson.vorschau.sign_pub_jwk,
            portal_enc_pub_jwk: vorschauJson.vorschau.enc_pub_jwk,
            erwarteter_sign_fingerabdruck: vorschauJson.vorschau.sign_fingerabdruck,
            erwarteter_enc_fingerabdruck: vorschauJson.vorschau.enc_fingerabdruck,
          }),
        });
        const konfigJson = await rKonfig.json();
        assert(
          rKonfig.status === 200 && konfigJson.status?.konfiguriert === true,
          "Stufe 4 (P1-8): Schritt 2 bestätigte Portal-Public-Keys gespeichert",
        );

        const kernPubBundle = {
          sign_pub_jwk: konfigJson.status.kern_public_keys.sign_pub_jwk,
          enc_pub_jwk: konfigJson.status.kern_public_keys.enc_pub_jwk,
        };
        const rPushKeys = await fetch(`${pBase}/api/admin/keys`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${syncToken}` },
          body: JSON.stringify(kernPubBundle),
        });
        assert(rPushKeys.status === 200, "Stufe 4: Portal hat Kern-Public-Keys bei Erstkopplung gepinnt");

        // P1-6: Zweiter Schreibversuch mit anderen Schlüsseln auf /api/admin/keys -> 409 (Pinning-Schutz)!
        const rOverwriteKeys = await fetch(`${pBase}/api/admin/keys`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${syncToken}` },
          body: JSON.stringify({
            sign_pub_jwk: vorschauJson.vorschau.sign_pub_jwk,
            enc_pub_jwk: vorschauJson.vorschau.enc_pub_jwk,
          }),
        });
        assert(
          rOverwriteKeys.status === 409,
          "Stufe 4 (P1-6): Überschreiben bereits gepinnter Kern-Schlüssel per Sync-Token -> 409",
        );

        // N-3 Live-Probe: 12 unauthentisierte Sync-Fehlversuche dürfen den echten Kern-Sync NICHT aussperren (kein 429)!
        for (let i = 0; i < 12; i++) {
          const rBadSync = await fetch(`${pBase}/api/sync/rueck`, {
            method: "POST",
            headers: { "Content-Type": "application/json", Authorization: "Bearer angreifer-falsches-token-0000000" },
            body: JSON.stringify({}),
          });
          assert(rBadSync.status === 401, `Stufe 4 (N-3): Unauth Sync-Versuch #${i + 1} -> 401`);
        }

        // 1. Live-Sync: Kern sendet signiertes & verschlüsseltes Hin-Paket ans Portal
        const rSync1 = await fetch(`${base}/api/portal`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Cookie: cookies, Origin: base },
          body: JSON.stringify({ aktion: "sync_mit_portal" }),
        });
        const sync1Json = await rSync1.json();
        assert(rSync1.status === 200 && sync1Json.hin_paket_nr === 1, "Stufe 4 (N-3): 1-Klick-Sync #1 Kern -> Portal -> 200 trotz vorheriger Fehlversuche");

        // Demo-Login als fiktive Lehrkraft P_001 (HOF) im Portal
        const rDemoLogin = await fetch(`${pBase}/api/demo-login`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Origin: pBase },
          body: JSON.stringify({ person_id: "P_001" }),
        });
        assert(rDemoLogin.status === 200, "Stufe 4 Portal: Doppelt verriegelter Demo-Login als HOF -> 200");
        const portalCookie = (rDemoLogin.headers.getSetCookie?.() ?? [])
          .map((c) => c.split(";")[0])
          .join("; ");

        // P2-36: Portal-HTML UND /api/me-JSON dürfen KEIN einziges der realen Geburtsdaten enthalten!
        const rPortalMePage = await fetch(`${pBase}/`, { headers: { Cookie: portalCookie } });
        const portalHtml = await rPortalMePage.text();
        const rPortalMeJson = await fetch(`${pBase}/api/me`, { headers: { Cookie: portalCookie } });
        const portalMeText = await rPortalMeJson.text();
        assert(rPortalMePage.status === 200 && portalHtml.includes("Mein Personenblatt"), "Stufe 4 Portal: / -> 200");
        const alleGeburtsdaten = (musterschuleJson.person ?? [])
          .map((p) => p.geburtsdatum)
          .filter((g) => typeof g === "string" && g.length >= 8);
        assert(alleGeburtsdaten.length >= 50, `Stufe 4 (P2-36): ${alleGeburtsdaten.length} Geburtsdaten zur Prüfung geladen`);
        const gebLeak = alleGeburtsdaten.find((g) => portalHtml.includes(g) || portalMeText.includes(g));
        assert(!gebLeak, "Stufe 4 Portal (P2-36): Keines der Geburtsdaten erscheint im Portal-HTML oder /api/me");

        // P2-36: Cross-Origin-POST auf /api/me -> 403!
        const rCrossMe = await fetch(`${pBase}/api/me`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Cookie: portalCookie, Origin: "https://angreifer.example" },
          body: JSON.stringify({ aktion: "rueckmeldung_senden", bezug_typ: "sonstiges", bezug_id: "x", text_inhalt: "csrf" }),
        });
        assert(rCrossMe.status === 403, "Stufe 4 Portal (P2-36): Cross-Origin-POST auf /api/me -> 403");

        // P1-1: Poison-Pill ungültiges Datum auf /api/me -> 400!
        const rPoisonDate = await fetch(`${pBase}/api/me`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Cookie: portalCookie, Origin: pBase },
          body: JSON.stringify({
            aktion: "qual_speichern",
            qualifikation_id: "Q_ERSTHELFER",
            erworben_am: "abcdefghij",
          }),
        });
        assert(rPoisonDate.status === 400, "Stufe 4 Portal (P1-1): Ungültiges Datum (Poison-Pill) auf /api/me -> 400");

        // Lehrkraft HOF trägt Wunsch ein, meldet Unstimmigkeit und bestätigt die Vereinbarung
        const rWunsch = await fetch(`${pBase}/api/me`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Cookie: portalCookie, Origin: pBase },
          body: JSON.stringify({
            aktion: "wunsch_speichern",
            daten: {
              fach_id: "F_CH",
              aufgabe_id: null,
              lerngruppe_id: null,
              qualifikation_id: null,
              richtung: "fortbilden",
              text_inhalt: "E2E-Fortbildungswunsch Chemie",
              erfasst_am: "2026-12-17",
              verfaellt_am: "2028-12-17",
              sichtbar_fuer: "nur Schulleitung",
            },
          }),
        });
        const wunschJson = await rWunsch.json();
        const neuerWunschId = wunschJson.blatt?.person?.wuensche?.find(
          (w) => w.text_inhalt === "E2E-Fortbildungswunsch Chemie",
        )?.wunsch_id;
        assert(rWunsch.status === 200 && Boolean(neuerWunschId), "Stufe 4 Portal: Lehrkraft speichert Wunsch (Klasse 2) -> 200");

        const rRm = await fetch(`${pBase}/api/me`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Cookie: portalCookie, Origin: pBase },
          body: JSON.stringify({
            aktion: "rueckmeldung_senden",
            bezug_typ: "kapazitaet",
            bezug_id: "Unterrichtssoll",
            text_inhalt: "E2E-Unstimmigkeit gemeldet",
          }),
        });
        assert(rRm.status === 200, "Stufe 4 Portal: Lehrkraft meldet Unstimmigkeit -> 200");

        const rVerBest = await fetch(`${pBase}/api/me`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Cookie: portalCookie, Origin: pBase },
          body: JSON.stringify({
            aktion: "vereinbarung_bestaetigen",
            vereinbarung_id: newVerJson.vereinbarung_id,
          }),
        });
        assert(rVerBest.status === 200, "Stufe 4 Portal: Lehrkraft bestätigt Vereinbarung (Klasse 3) -> 200");

        // 2. Live-Sync: Kern holt verschlüsseltes Rück-Paket ab & quittiert es mit Hin-Paket #2!
        const rSync2 = await fetch(`${base}/api/portal`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Cookie: cookies, Origin: base },
          body: JSON.stringify({ aktion: "sync_mit_portal" }),
        });
        const sync2Json = await rSync2.json();
        assert(
          rSync2.status === 200 &&
            sync2Json.import_ergebnis?.wuensche_gesetzt === 1 &&
            sync2Json.import_ergebnis?.rueckmeldungen_neu === 1 &&
            sync2Json.import_ergebnis?.vereinbarungen_bestaetigt === 1,
          "Stufe 4: 1-Klick-Sync #2 übernimmt Wunsch, Rückmeldung & Vereinbarungs-Bestätigung atomar",
        );

        // Im Portal sind nach Quittung 0 offene Änderungen verblieben!
        const rMeAfterSync = await fetch(`${pBase}/api/me`, { headers: { Cookie: portalCookie } });
        const meAfterSync = await rMeAfterSync.json();
        assert(
          meAfterSync.blatt?.offene_aenderungen_anzahl === 0,
          "Stufe 4 Quittungsschutz: Portal zeigt 0 offene Änderungen nach Quittung",
        );

        // Im Kern Personenblatt P_001 erscheinen Wunsch, bestätigte Vereinbarung & Rückmeldung!
        const rPersBlatt = await fetch(`${base}/kollegium/P_001?plan=2026/27-1`, { headers: { Cookie: cookies } });
        const persHtml = await rPersBlatt.text();
        assert(
          rPersBlatt.status === 200 &&
            persHtml.includes("E2E-Fortbildungswunsch Chemie") &&
            persHtml.includes("Von beiden bestätigt") &&
            persHtml.includes("E2E-Unstimmigkeit gemeldet"),
          "Stufe 4 Kern: Personenblatt P_001 zeigt Wunsch (nur lesend), bestätigte Vereinbarung & Rückmeldung",
        );

        // P1-2 Live-Probe: Selbstauskunft ausschalten -> Sync -> Lehrkraft widerruft eigenen Wunsch -> Sync -> physisch gelöscht!
        const rDisableSelbst = await fetch(`${base}/api/einstellungen`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Cookie: cookies, Origin: base },
          body: JSON.stringify({ selbstauskunft_aktiv: false }),
        });
        assert(rDisableSelbst.status === 200, "Stufe 4 (P1-2): selbstauskunft_aktiv = false gesetzt");
        await fetch(`${base}/api/portal`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Cookie: cookies, Origin: base },
          body: JSON.stringify({ aktion: "sync_mit_portal" }),
        });

        const rDelWunschOff = await fetch(`${pBase}/api/me`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Cookie: portalCookie, Origin: pBase },
          body: JSON.stringify({ aktion: "wunsch_loeschen", wunsch_id: neuerWunschId }),
        });
        assert(
          rDelWunschOff.status === 200,
          "Stufe 4 (P1-2): Widerruf eines bestehenden Wunschs im Portal auch bei Schalter AUS -> 200",
        );
        const rSync3 = await fetch(`${base}/api/portal`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Cookie: cookies, Origin: base },
          body: JSON.stringify({ aktion: "sync_mit_portal" }),
        });
        const sync3Json = await rSync3.json();
        assert(
          rSync3.status === 200 && sync3Json.import_ergebnis?.wuensche_geloescht === 1,
          "Stufe 4 (P1-2): Kern löscht widerrufenen Wunsch physisch trotz selbstauskunft_aktiv = false",
        );

        // P2-36: Nach Umschalten auf Produktivdaten (uebungsdaten_aktiv = 0) & Sync -> Demo-Login & Demo-Sitzung sofort gesperrt!
        const { default: Database } = await import("better-sqlite3");
        const kernDirectDb = new Database(dbPath);
        try {
          kernDirectDb.prepare(`UPDATE schule_einstellung SET uebungsdaten_aktiv = 0`).run();
        } finally {
          kernDirectDb.close();
        }
        const rSyncProd = await fetch(`${base}/api/portal`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Cookie: cookies, Origin: base },
          body: JSON.stringify({ aktion: "sync_mit_portal" }),
        });
        assert(rSyncProd.status === 200, "Stufe 4 (P2-36): Produktiv-Hin-Paket ans Portal übertragen");

        const rDemoBlocked = await fetch(`${pBase}/api/demo-login`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Origin: pBase },
          body: JSON.stringify({ person_id: "P_001" }),
        });
        assert(
          rDemoBlocked.status === 403,
          "Stufe 4 (P2-36): Demo-Login nach Umschalten auf Produktivdaten sofort gesperrt (403)",
        );
        const rOldDemoSession = await fetch(`${pBase}/api/me`, { headers: { Cookie: portalCookie } });
        assert(
          rOldDemoSession.status === 401,
          "Stufe 4 (P2-36): Bestehende Demo-Sitzung nach Wechsel auf Produktivdaten ungültig (401)",
        );
      } finally {
        await stopServer(portalSrv.proc);
      }

      // 2. Durchlauf: 2FA-Pflicht aktiv -> RSC-Abruf ohne 2FA darf KEINE Schul-/Plan-/Variantennamen leaken (P2-1)!
      await stopServer(srv.proc);
      console.log("2) Live-Prüfung 2FA-Grenze im Layout (Schulleitung & Sekretariat)…");
      srv = await startServer({ port: 3428, dbPath, backupDir, require2fa: true });
      const r2faRsc = await fetch(`${srv.base}/kollegium`, {
        headers: { Cookie: cookies, RSC: "1" },
        redirect: "manual",
      });
      const body2fa = await r2faRsc.text();
      assert(!body2fa.includes("Muster-Gymnasium"), "P2-1: Kein Schulname im RSC ohne 2FA");
      assert(!body2fa.includes("Variante V1"), "P2-1: Kein Variantenname im RSC ohne 2FA");
      assert(!body2fa.includes("2027/28-1"), "P2-1: Keine Planstände im RSC ohne 2FA");

      const r2faApi = await fetch(`${srv.base}/api/suche?q=HOF`, { headers: { Cookie: cookies } });
      assert(r2faApi.status === 403, "API ohne 2FA (SL) -> 403 2FA_REQUIRED");
      const r2faUntis = await fetch(`${srv.base}/api/uv/untis?planId=2027/28-1`, {
        headers: { Cookie: cookies, "Sec-Fetch-Site": "same-origin" },
      });
      assert(r2faUntis.status === 403, "GET /api/uv/untis ohne 2FA (SL) -> 403");
      const r2faUntisTxt = await fetch(`${srv.base}/api/uv/untis?planId=2027/28-1&format=txt`, {
        headers: { Cookie: cookies, "Sec-Fetch-Site": "same-origin" },
      });
      assert(r2faUntisTxt.status === 403, "GET /api/uv/untis (txt) ohne 2FA (SL) -> 403");
      const r2faAusfall = await fetch(`${srv.base}/api/ausfall`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookies, Origin: srv.base },
        body: "{}",
      });
      assert(r2faAusfall.status === 403, "POST /api/ausfall ohne 2FA (SL) -> 403");
      const r2faAusfallSeite = await fetch(`${srv.base}/varianten/ausfall?person=P_001`, {
        headers: { Cookie: cookies },
        redirect: "manual",
      });
      assert(
        r2faAusfallSeite.status === 307 && r2faAusfallSeite.headers.get("location")?.includes("/system?setup2fa=1"),
        "/varianten/ausfall ohne 2FA (SL) -> 307 /system?setup2fa=1",
      );
      const r2faDsSeite = await fetch(`${srv.base}/system/datenschutz-druck`, {
        headers: { Cookie: cookies },
        redirect: "manual",
      });
      assert(
        r2faDsSeite.status === 307 && r2faDsSeite.headers.get("location")?.includes("/system?setup2fa=1"),
        "/system/datenschutz-druck ohne 2FA (SL) -> 307 /system?setup2fa=1",
      );
      const r2faDsApi = await fetch(`${srv.base}/api/datenschutz`, { headers: { Cookie: cookies } });
      assert(r2faDsApi.status === 403, "GET /api/datenschutz ohne 2FA (SL) -> 403");
      const r2faGetBackup = await fetch(`${srv.base}/api/backup`, { headers: { Cookie: cookies } });
      assert(r2faGetBackup.status === 403, "GET /api/backup ohne 2FA (SL) -> 403");
      const r2faDelBackup = await fetch(`${srv.base}/api/backup`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json", Cookie: cookies, Origin: srv.base },
        body: "{}",
      });
      assert(r2faDelBackup.status === 403, "DELETE /api/backup ohne 2FA (SL) -> 403");

      // Auch Sekretariat ohne 2FA wird umgeleitet und bekommt 403 auf /api/sekretariat + keine SL-Karten auf /system
      const r2faSekPage = await fetch(`${srv.base}/sekretariat`, {
        headers: { Cookie: sekCookies },
        redirect: "manual",
      });
      assert(
        r2faSekPage.status === 307 && r2faSekPage.headers.get("location")?.includes("/system?setup2fa=1"),
        "2FA-Pflicht: Sekretariat ohne 2FA auf /sekretariat -> 307 /system?setup2fa=1",
      );
      const r2faSekApi = await fetch(`${srv.base}/api/sekretariat`, { headers: { Cookie: sekCookies } });
      assert(r2faSekApi.status === 403, "2FA-Pflicht: Sekretariat API ohne 2FA -> 403");
      const r2faSekSystem = await fetch(`${srv.base}/system`, { headers: { Cookie: sekCookies } });
      const sekSysHtml = await r2faSekSystem.text();
      assert(
        r2faSekSystem.status === 200 &&
          !sekSysHtml.includes("Sicherungspunkte der Datenbank") &&
          !sekSysHtml.includes("Benutzerkonten (Schulleitung") &&
          !sekSysHtml.includes("Datenschutz &amp; Mitbestimmung"),
        "2FA-Pflicht: /system zeigt Sekretariat keine Backups, keinen D1/D2-Bericht & keine Kontoverwaltung",
      );
    } finally {
      await stopServer(srv.proc);
    }

    console.log("ALLE E2E- UND SICHERHEITSPRÜFUNGEN BESTANDEN.");
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
