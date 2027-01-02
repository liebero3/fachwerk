import { erstelleD1D2Statusbericht, parseAufbewahrungTageQuery } from "@fachwerk/fach";
import { leseRoute } from "@/lib/api-route";
import { getBackupDir } from "@/lib/db";
import { isTwoFactorRequired } from "@/lib/session";

export const dynamic = "force-dynamic";

const NICHT_SPEICHERN = { headers: { "Cache-Control": "no-store" } };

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
