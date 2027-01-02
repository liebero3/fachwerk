import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fachrahmen, lerngruppe, openFachwerkDb, planstand, type FachwerkConnection } from "@fachwerk/schema";
import { berechneUvWorkspace, importiereMusterschuleJson, ladePlanAbzugAusDb } from "@fachwerk/fach";
import { erlaubterUvZeitraum, uvStartwerte, uvZeitraumSchnellwahl } from "../../(app)/uv/uv-zeitraum";

let activeConn: FachwerkConnection | null = null;
let backupDir = "";

vi.mock("@/lib/db", () => ({
  getKernConnection: () => {
    if (!activeConn) throw new Error("Test-DB nicht initialisiert");
    return activeConn;
  },
  getBackupDir: () => backupDir,
}));

vi.mock("@/lib/session", () => ({
  requireSchulleitungApi: async () => ({
    ok: true as const,
    session: {
      user: {
        id: "U_TEST",
        email: "sl@schule.test",
        name: "Schulleitung",
        role: "schulleitung",
        twoFactorEnabled: true,
      },
    },
  }),
}));

const musterschuleRaw = JSON.parse(
  fs.readFileSync(path.resolve(import.meta.dirname, "../../../../../../musterschule/musterschule.json"), "utf-8"),
) as Record<string, unknown>;

function postReq(url: string, body: unknown): Request {
  return new Request(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      origin: "http://localhost:3000",
    },
    body: JSON.stringify(body),
  });
}

describe("API-Integration /api/uv, /api/suche & UV-Schublade Zeitraum-Logik", () => {
  afterEach(() => {
    activeConn?.sqlite.close();
    activeConn = null;
    if (backupDir && fs.existsSync(backupDir)) {
      fs.rmSync(backupDir, { recursive: true, force: true });
      backupDir = "";
    }
  });

  it("liefert über /api/uv bei aktueller erwartete_version 200 und bei veralteter Version 409 VERSION_KONFLIKT (Speichern & Entfernen)", async () => {
    backupDir = fs.mkdtempSync(path.join(os.tmpdir(), "fw-uv-api-test-"));
    activeConn = openFachwerkDb(":memory:");
    importiereMusterschuleJson(activeConn, musterschuleRaw);

    const { GET, POST } = await import("./route");
    const ctx = { params: Promise.resolve({}) };

    // 1. GET liefert workspace inkl. plan.version
    const getRes = await GET(new Request("http://localhost:3000/api/uv?plan=2027/28-1"), ctx);
    expect(getRes.status).toBe(200);
    const getJson = (await getRes.json()) as { workspace: { plan: { version: number } } };
    const startVersion = getJson.workspace.plan.version;
    expect(startVersion).toBeGreaterThanOrEqual(1);

    // 2. fachrahmen_speichern mit aktueller erwartete_version -> 200 & Version +1
    const okSaveRes = await POST(
      postReq("http://localhost:3000/api/uv", {
        aktion: "fachrahmen_speichern",
        plan_id: "2027/28-1",
        person_id: "P_001",
        fach_id: "F_CH",
        stufe: "alle",
        stunden_soll_ch: 1200,
        toleranz_ch: 100,
        erwartete_version: startVersion,
      }),
      ctx,
    );
    expect(okSaveRes.status).toBe(200);
    const okSaveJson = (await okSaveRes.json()) as { ok: boolean; version: number };
    expect(okSaveJson).toEqual({ ok: true, version: startVersion + 1 });

    // 3. fachrahmen_speichern mit veralteter erwartete_version -> 409 VERSION_KONFLIKT mit klarer Reload-Meldung
    const staleSaveRes = await POST(
      postReq("http://localhost:3000/api/uv", {
        aktion: "fachrahmen_speichern",
        plan_id: "2027/28-1",
        person_id: "P_001",
        fach_id: "F_CH",
        stufe: "alle",
        stunden_soll_ch: 1500,
        toleranz_ch: 100,
        erwartete_version: startVersion,
      }),
      ctx,
    );
    expect(staleSaveRes.status).toBe(409);
    const staleSaveJson = (await staleSaveRes.json()) as { error: string; code: string };
    expect(staleSaveJson.code).toBe("VERSION_KONFLIKT");
    expect(staleSaveJson.error).toMatch(/neu laden/i);

    // 4. fachrahmen_entfernen mit veralteter erwartete_version -> 409 VERSION_KONFLIKT, Eintrag bleibt bestehen
    const staleDelRes = await POST(
      postReq("http://localhost:3000/api/uv", {
        aktion: "fachrahmen_entfernen",
        plan_id: "2027/28-1",
        person_id: "P_001",
        fach_id: "F_CH",
        stufe: "alle",
        erwartete_version: startVersion,
      }),
      ctx,
    );
    expect(staleDelRes.status).toBe(409);
    const staleDelJson = (await staleDelRes.json()) as { error: string; code: string };
    expect(staleDelJson.code).toBe("VERSION_KONFLIKT");
    expect(staleDelJson.error).toMatch(/neu laden/i);
    expect(
      activeConn.db
        .select()
        .from(fachrahmen)
        .all()
        .filter((r) => r.person_id === "P_001" && r.fach_id === "F_CH" && r.stufe === "alle"),
    ).toHaveLength(2);

    // 5. fachrahmen_entfernen mit aktueller erwartete_version -> 200 & beide Halbjahre entfernt
    const okDelRes = await POST(
      postReq("http://localhost:3000/api/uv", {
        aktion: "fachrahmen_entfernen",
        plan_id: "2027/28-1",
        person_id: "P_001",
        fach_id: "F_CH",
        stufe: "alle",
        erwartete_version: startVersion + 1,
      }),
      ctx,
    );
    expect(okDelRes.status).toBe(200);
    const okDelJson = (await okDelRes.json()) as { ok: boolean; version: number };
    expect(okDelJson).toEqual({ ok: true, version: startVersion + 2 });
    expect(
      activeConn.db
        .select()
        .from(fachrahmen)
        .all()
        .filter((r) => r.person_id === "P_001" && r.fach_id === "F_CH" && r.stufe === "alle"),
    ).toHaveLength(0);

    // 6. Wiederholtes fachrahmen_entfernen (bereits gelöscht) ist No-op und belässt Version unverändert
    const noopDelRes = await POST(
      postReq("http://localhost:3000/api/uv", {
        aktion: "fachrahmen_entfernen",
        plan_id: "2027/28-1",
        person_id: "P_001",
        fach_id: "F_CH",
        stufe: "alle",
        erwartete_version: startVersion + 2,
      }),
      ctx,
    );
    expect(noopDelRes.status).toBe(200);
    expect(await noopDelRes.json()).toEqual({ ok: true, version: startVersion + 2 });
  });

  it("begrenzt UV-Schubladen-Startwerte & Schnellwahl im gemischten Jahrespaar strikt auf das Planungs-Halbjahr und ermöglicht Speichern über /api/uv", async () => {
    backupDir = fs.mkdtempSync(path.join(os.tmpdir(), "fw-uv-ui-test-"));
    activeConn = openFachwerkDb(":memory:");
    importiereMusterschuleJson(activeConn, musterschuleRaw);

    // Gemischtes Paar: 1. HJ gültig, 2. HJ Planung + unbesetzte 2.-HJ-Lerngruppe (gilt_in='beide')
    activeConn.db.update(planstand).set({ art: "gültig" }).where(eq(planstand.plan_id, "2027/28-1")).run();
    const vorlageLg = activeConn.db
      .select()
      .from(lerngruppe)
      .where(eq(lerngruppe.plan_id, "2027/28-1"))
      .all()[0]!;
    activeConn.db
      .insert(lerngruppe)
      .values({
        ...vorlageLg,
        lerngruppe_id: "LG_HJ2_NEU",
        plan_id: "2027/28-2",
        bezeichnung: "9z-Test",
        gilt_in: "beide",
        zeilenart: "geplant",
      })
      .run();
    // Nicht im 2. HJ gültige Epoche darf weder in /api/suche noch im Workspace erscheinen
    activeConn.db
      .insert(lerngruppe)
      .values({
        ...vorlageLg,
        lerngruppe_id: "LG_HJ2_NUR_HJ1",
        plan_id: "2027/28-2",
        bezeichnung: "EpocheNurHj1Spezial",
        gilt_in: "nur 1. HJ",
        zeilenart: "geplant",
      })
      .run();

    const abzug = ladePlanAbzugAusDb(activeConn.db);
    const wsHj2 = berechneUvWorkspace(abzug, "2027/28-2", "2028-02-05")!;
    const lgNeu = wsHj2.lerngruppen.find((l) => l.lerngruppe_id === "LG_HJ2_NEU")!;
    expect(lgNeu).toBeDefined();

    // Startwerte & Schnellwahl im gemischten 2. HJ strikt in 2028-02-01..2028-07-31
    const erlaubt = erlaubterUvZeitraum(wsHj2, lgNeu);
    expect(erlaubt).toEqual({ ab: "2028-02-01", bis: "2028-07-31", istGanzjahr: false });
    const sw = uvStartwerte(wsHj2, lgNeu);
    expect(sw.giltAb).toBe("2028-02-01");
    expect(sw.giltBis).toBe("2028-07-31");

    const schnell = uvZeitraumSchnellwahl(wsHj2, lgNeu);
    expect(schnell.map((s) => s.label)).toEqual(["Gesamtes Halbjahr"]);
    for (const opt of schnell) {
      expect(opt.ab >= wsHj2.plan.gilt_ab).toBe(true);
      expect(opt.bis <= wsHj2.plan.gilt_bis).toBe(true);
    }

    // Symmetrieprüfung im gekoppelten Paar auch aus Sicht des 2. HJ:
    const wsGekoppelt2 = {
      ...wsHj2,
      partner: { ...wsHj2.partner!, art: "Planung" as const },
    };
    expect(erlaubterUvZeitraum(wsGekoppelt2, { gilt_in: "nur 1. HJ" })).toEqual({
      ab: "2027-08-01",
      bis: "2028-01-31",
      istGanzjahr: false,
    });
    expect(erlaubterUvZeitraum(wsGekoppelt2, { gilt_in: "nur 2. HJ" })).toEqual({
      ab: "2028-02-01",
      bis: "2028-07-31",
      istGanzjahr: false,
    });
    expect(uvZeitraumSchnellwahl(wsGekoppelt2, { gilt_in: "nur 1. HJ" })).toEqual([
      { label: "Gesamtes Halbjahr", ab: "2027-08-01", bis: "2028-01-31" },
      { label: "Ab 1. Nov.", ab: "2027-11-01", bis: "2028-01-31" },
    ]);

    // Entscheidung über /api/uv mit genau diesen UI-Startwerten gelingt (kein 400 PLANSTAND_GUELTIG_GESPERRT!)
    const { POST } = await import("./route");
    const saveRes = await POST(
      postReq("http://localhost:3000/api/uv", {
        aktion: "entscheidung_speichern",
        plan_id: "2027/28-2",
        lerngruppe_id: "LG_HJ2_NEU",
        unteraktion: "setzen",
        person_id: "P_001",
        gilt_ab: sw.giltAb,
        gilt_bis: sw.giltBis,
      }),
      { params: Promise.resolve({}) },
    );
    expect(saveRes.status).toBe(200);

    // /api/suche findet LG_HJ2_NEU, aber NICHT EpocheNurHj1Spezial (giltLerngruppeImPlan!)
    const { GET: sucheGet } = await import("../suche/route");
    const sucheOk = await sucheGet(
      new Request("http://localhost:3000/api/suche?plan=2027/28-2&q=9z-Test"),
      { params: Promise.resolve({}) },
    );
    const sucheOkJson = (await sucheOk.json()) as { treffer: Array<{ typ: string; titel: string }> };
    expect(sucheOkJson.treffer.some((t) => t.typ === "lerngruppe" && t.titel.includes("9z-Test"))).toBe(true);

    const sucheFiltered = await sucheGet(
      new Request("http://localhost:3000/api/suche?plan=2027/28-2&q=EpocheNurHj1Spezial"),
      { params: Promise.resolve({}) },
    );
    const sucheFilteredJson = (await sucheFiltered.json()) as { treffer: Array<{ typ: string; titel: string }> };
    expect(sucheFilteredJson.treffer.filter((t) => t.typ === "lerngruppe")).toHaveLength(0);
  });

  it("liefert die aktuelle planstand.version auch nach vorbelegung_setzen und rueckgaengig zurück, damit anschließende Fachrahmen-Änderungen ohne 409 gelingen", async () => {
    backupDir = fs.mkdtempSync(path.join(os.tmpdir(), "fw-uv-ver-test-"));
    activeConn = openFachwerkDb(":memory:");
    importiereMusterschuleJson(activeConn, musterschuleRaw);

    const { GET, POST } = await import("./route");
    const ctx = { params: Promise.resolve({}) };

    const getRes = await GET(new Request("http://localhost:3000/api/uv?plan=2027/28-1"), ctx);
    const getJson = (await getRes.json()) as {
      workspace: { plan: { version: number }; lerngruppen: Array<{ lerngruppe_id: string }> };
    };
    const startVersion = getJson.workspace.plan.version;
    const lgId = getJson.workspace.lerngruppen[0]!.lerngruppe_id;

    // 1. Vorbelegung setzen erhöht planstand.version und liefert sie direkt zurück
    const vorbRes = await POST(
      postReq("http://localhost:3000/api/uv", {
        aktion: "vorbelegung_setzen",
        plan_id: "2027/28-1",
        lerngruppe_id: lgId,
        person_id: "P_001",
      }),
      ctx,
    );
    expect(vorbRes.status).toBe(200);
    const vorbJson = (await vorbRes.json()) as { ok: boolean; version: number };
    expect(vorbJson.version).toBe(startVersion + 1);

    // 2. Rückgängig erhöht planstand.version erneut und liefert sie direkt zurück
    const undoRes = await POST(
      postReq("http://localhost:3000/api/uv", {
        aktion: "rueckgaengig",
        plan_id: "2027/28-1",
      }),
      ctx,
    );
    expect(undoRes.status).toBe(200);
    const undoJson = (await undoRes.json()) as { ok: boolean; version: number };
    expect(undoJson.version).toBe(startVersion + 2);

    // 3. Fachrahmen-Speichern mit veralteter startVersion -> 409; mit nachgeführter undoJson.version -> 200
    const staleRes = await POST(
      postReq("http://localhost:3000/api/uv", {
        aktion: "fachrahmen_speichern",
        plan_id: "2027/28-1",
        person_id: "P_001",
        fach_id: "F_CH",
        stufe: "alle",
        stunden_soll_ch: 1000,
        toleranz_ch: 100,
        erwartete_version: startVersion,
      }),
      ctx,
    );
    expect(staleRes.status).toBe(409);

    const freshRes = await POST(
      postReq("http://localhost:3000/api/uv", {
        aktion: "fachrahmen_speichern",
        plan_id: "2027/28-1",
        person_id: "P_001",
        fach_id: "F_CH",
        stufe: "alle",
        stunden_soll_ch: 1000,
        toleranz_ch: 100,
        erwartete_version: undoJson.version,
      }),
      ctx,
    );
    expect(freshRes.status).toBe(200);
    const freshJson = (await freshRes.json()) as { ok: boolean; version: number };
    expect(freshJson.version).toBe(undoJson.version + 1);
  });
});
