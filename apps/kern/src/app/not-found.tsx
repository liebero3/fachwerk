import { Hinweisseite } from "@/components/Hinweisseite";

export default function NichtGefunden() {
  return (
    <Hinweisseite titel="Seite nicht gefunden">
      Unter dieser Adresse gibt es nichts. Vielleicht wurde der Eintrag gelöscht, oder der Link enthält einen Tippfehler.
    </Hinweisseite>
  );
}
