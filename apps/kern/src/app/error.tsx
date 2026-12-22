"use client";

import { Hinweisseite } from "@/components/Hinweisseite";

export default function Fehlerseite({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <Hinweisseite titel="Die Seite konnte nicht angezeigt werden" onErneut={reset}>
      Gespeicherte Daten sind davon nicht betroffen. Bitte versuchen Sie es noch einmal.
      {error.digest && (
        <>
          {" "}
          Bleibt der Fehler bestehen, hilft der Systembetreuung diese Kennung: <code>{error.digest}</code>
        </>
      )}
    </Hinweisseite>
  );
}
