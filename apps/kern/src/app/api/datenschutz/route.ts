import {
  erstelleD1D2Statusbericht,
  Fachfehler,
  MAX_AUFBEWAHRUNG_TAGE,
  MIN_AUFBEWAHRUNG_TAGE,
} from "@fachwerk/fach";
import { leseRoute } from "@/lib/api-route";
import { getBackupDir } from "@/lib/db";
import { isTwoFactorRequired } from "@/lib/session";

export const dynamic = "force-dynamic";

const NICHT_SPEICHERN = { headers: { "Cache-Control": "no-store" } };

function parseAufbewahrungTageQuery(query: URLSearchParams): number | undefined {
  const raw = query.get("aufbewahrungTage");
  if (raw === null || raw === "") return undefined;
  if (!/^\d+$/.test(raw)) {
    throw new Fachfehler(
      `Parameter aufbewahrungTage muss eine ganze Zahl zwischen ${MIN_AUFBEWAHRUNG_TAGE} und ${MAX_AUFBEWAHRUNG_TAGE} sein.`,
      400,
      "UNGUELTIGE_AUFBEWAHRUNGSFRIST",
    );
  }
  const n = Number.parseInt(raw, 10);
  if (n < MIN_AUFBEWAHRUNG_TAGE || n > MAX_AUFBEWAHRUNG_TAGE) {
    throw new Fachfehler(
      `Aufbewahrungsfrist muss zwischen ${MIN_AUFBEWAHRUNG_TAGE} und ${MAX_AUFBEWAHRUNG_TAGE} Tagen liegen.`,
      400,
      "UNGUELTIGE_AUFBEWAHRUNGSFRIST",
    );
  }
  return n;
}

export const GET = leseRoute(
  { fehler: "Datenschutz-Statusbericht konnte nicht erstellt werden.", antwort: NICHT_SPEICHERN },
  ({ conn, query }) => {
    const aufbewahrungTage = parseAufbewahrungTageQuery(query);
    const bericht = erstelleD1D2Statusbericht(conn, {
      backupDir: getBackupDir(),
      aufbewahrungTage,
      twoFactorRequired: isTwoFactorRequired(),
    });
    return { bericht };
  },
);
