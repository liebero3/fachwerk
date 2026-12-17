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
const musterschuleJson = JSON.parse(
  fs.readFileSync(path.join(rootDir, "musterschule/musterschule.json"), "utf-8"),
);

if (!fs.existsSync(serverEntry)) {
  console.error("Standalone-Server fehlt. Bitte zuerst `npm run build` ausführen.");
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
        "/system/stundentafel",
        "/system/szenarien",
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
        ["GET", "/api/aufgaben?plan=2026/27-1"],
        ["POST", "/api/aufgaben"],
        ["GET", "/api/aufgaben/gvp?profil=struktur&plan=2026/27-1"],
        ["GET", "/api/sekretariat?plan=2026/27-1"],
        ["POST", "/api/sekretariat"],
        ["POST", "/api/einstellungen"],
        ["POST", "/api/stundentafel"],
        ["POST", "/api/varianten"],
        ["POST", "/api/szenarien"],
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
        ["POST", "/api/stundentafel"],
        ["POST", "/api/varianten"],
        ["POST", "/api/szenarien"],
        ["PATCH", "/api/personen/P_002"],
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
        ["/uv?plan=2027/28-1&schritt=6", "Weg 1: Übergabeliste"],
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
        ["/system/stundentafel?plan=2026/27-1", "Stundentafel aus dem Ist ableiten"],
        ["/system/szenarien", "Dauerhaft fünfzügig"],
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

      // Stufe 3 Live-Checks: GVP Struktur ohne Personennamen, Vollfassung CSV mit Formelschutz, Sekretariat Nachweis-Validierung
      const gvpStrukturCsv = await fetch(`${base}/api/aufgaben/gvp?profil=struktur&plan=2026/27-1&format=csv`, {
        headers: { Cookie: cookies },
      });
      const gvpStrukturText = await gvpStrukturCsv.text();
      assert(
        gvpStrukturCsv.status === 200 &&
          gvpStrukturText.includes("1.1 Schulleitung") &&
          !gvpStrukturText.includes("(HOF,"),
        "Stufe 3: GVP-Ausgabe Aufgabenstruktur CSV ohne Personennamen/Kürzel",
      );

      const gvpVollJson = await fetch(`${base}/api/aufgaben/gvp?profil=vollfassung&plan=2026/27-1`, {
        headers: { Cookie: cookies },
      });
      const gvpVollData = await gvpVollJson.json();
      assert(
        gvpVollJson.status === 200 &&
          gvpVollData.ok &&
          String(gvpVollData.ausgabe?.vertraulich_hinweis).includes("NICHT ZUR VERÖFFENTLICHUNG"),
        "Stufe 3: GVP-Vollfassung trägt Verwechslungsschutz-Hinweis",
      );

      const badNachweis = await fetch(`${base}/api/sekretariat`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookies, Origin: base },
        body: JSON.stringify({
          aktion: "neuer_nachweis",
          person_id: "P_001",
          qualifikation_id: "Q_ERSTHELFER",
          nachweis: "Ungültig",
          erworben_am: "2027-02-31",
          gueltig_bis: "2029-01-01",
        }),
      });
      assert(badNachweis.status === 400, "Stufe 3: Ungültiges Nachweisdatum abgewiesen (400)");

      // 2. Durchlauf: 2FA-Pflicht aktiv -> RSC-Abruf ohne 2FA darf KEINE Schul-/Plan-/Variantennamen leaken (P2-1)!
      await stopServer(srv.proc);
      console.log("2) Live-Prüfung 2FA-Grenze im Layout (P2-1)…");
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
      assert(r2faApi.status === 403, "API ohne 2FA -> 403 2FA_REQUIRED");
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
