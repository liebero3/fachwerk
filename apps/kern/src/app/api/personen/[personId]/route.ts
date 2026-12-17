import { NextResponse } from "next/server";
import { z } from "zod";
import {
  aktualisierePersonPlanungsdaten,
  berechneAbgangsvorschau,
  berechnePersonenblatt,
  ladePlanAbzugAusDb,
} from "@fachwerk/fach";
import { getKernConnection } from "@/lib/db";
import { assertSameOrigin, readLimitedBody } from "@/lib/http";
import { loesePlanKontext } from "@/lib/plan-context";
import { requireSchulleitungApi } from "@/lib/session";

export const dynamic = "force-dynamic";

const isoDateOrNull = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Datum im Format JJJJ-MM-TT erwartet")
  .nullable();

const personPatchSchema = z.object({
  befristet_bis: isoDateOrNull,
  abgang_voraussichtlich: isoDateOrNull,
  abgang_art: z.string().trim().max(80).nullable(),
  abgang_sicherheit: z.enum(["feststehend", "angekündigt", "rechnerisch"]).nullable(),
});

export async function GET(
  req: Request,
  context: { params: Promise<{ personId: string }> },
) {
  const authCheck = await requireSchulleitungApi();
  if (!authCheck.ok) return authCheck.response;

  const { personId } = await context.params;
  const url = new URL(req.url);
  const { db } = getKernConnection();
  const abzug = ladePlanAbzugAusDb(db);
  const ctx = loesePlanKontext(
    abzug,
    url.searchParams.get("plan") ?? undefined,
    url.searchParams.get("variante") ?? undefined,
  );
  if (!ctx.planId) {
    return NextResponse.json({ error: "Kein Planstand vorhanden." }, { status: 404 });
  }

  const blatt = berechnePersonenblatt(
    abzug,
    ctx.planId,
    personId,
    new Date().toISOString().slice(0, 10),
    ctx.zuteilungenOverride,
  );
  if (!blatt) {
    return NextResponse.json({ error: "Person nicht gefunden." }, { status: 404 });
  }

  const mitAbgangsvorschau = url.searchParams.get("abgangsvorschau") === "1";
  const selbstauskunftAktiv = abzug.schule_einstellung?.selbstauskunft_aktiv ?? false;
  let abgangsvorschau = null;
  if (mitAbgangsvorschau) {
    const rawAv = berechneAbgangsvorschau(abzug, ctx.planId, personId);
    const personById = new Map(abzug.personen.map((p) => [p.person_id, p]));
    abgangsvorschau = {
      ...rawAv,
      aufgaben: rawAv.aufgaben.map((a) => ({
        ...a,
        weitere_traeger_labels: a.weitere_traeger.map((id) => {
          const p = personById.get(id);
          return p ? `${p.kuerzel} (${p.name})` : id;
        }),
        qualifizierte_reserve_labels: a.qualifizierte_reserve.map((id) => {
          const p = personById.get(id);
          return p ? `${p.kuerzel} (${p.name})` : id;
        }),
        // Schutzklasse 2 nur ausgeben, wenn Selbstauskunft freigeschaltet
        interessierte: selbstauskunftAktiv ? a.interessierte : [],
        interessierte_labels: selbstauskunftAktiv
          ? a.interessierte.map((id) => {
              const p = personById.get(id);
              return p ? `${p.kuerzel} (${p.name})` : id;
            })
          : [],
      })),
    };
  }

  return NextResponse.json({ ok: true, blatt, abgangsvorschau });
}

export async function PATCH(
  req: Request,
  context: { params: Promise<{ personId: string }> },
) {
  const originErr = assertSameOrigin(req);
  if (originErr) return originErr;

  const authCheck = await requireSchulleitungApi();
  if (!authCheck.ok) return authCheck.response;

  const { personId } = await context.params;
  const bodyRes = await readLimitedBody(req, 64 * 1024);
  if (!bodyRes.ok) return bodyRes.response;

  let raw: unknown;
  try {
    raw = JSON.parse(new TextDecoder().decode(bodyRes.bytes));
  } catch {
    return NextResponse.json({ error: "Ungültiges JSON." }, { status: 400 });
  }

  const parsed = personPatchSchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Ungültige Eingaben.", details: parsed.error.issues.slice(0, 5) },
      { status: 400 },
    );
  }

  if (parsed.data.abgang_voraussichtlich && !parsed.data.abgang_sicherheit) {
    return NextResponse.json(
      { error: "Bei eingetragenem Abgangsdatum muss eine Abgangssicherheit gewählt werden." },
      { status: 400 },
    );
  }

  try {
    const conn = getKernConnection();
    aktualisierePersonPlanungsdaten(conn, {
      person_id: personId,
      benutzer_kennung: authCheck.session.user.email || authCheck.session.user.name,
      befristet_bis: parsed.data.befristet_bis,
      abgang_voraussichtlich: parsed.data.abgang_voraussichtlich,
      abgang_art: parsed.data.abgang_art || null,
      abgang_sicherheit: parsed.data.abgang_sicherheit,
    });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Aktualisierung fehlgeschlagen." },
      { status: 400 },
    );
  }
}
