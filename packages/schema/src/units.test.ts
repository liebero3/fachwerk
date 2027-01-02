import { describe, expect, it } from "vitest";
import { formatHours, formatiereGroesse, formatiereZeitpunktBerlin } from "./units.ts";

describe("formatHours", () => {
  it.each([
    [0, "0"],
    [-0.2, "0"],
    [3200, "32"],
    [100000, "1000"],
    [2550, "25,5"],
    [2525, "25,25"],
    [205, "2,05"],
    [-250, "-2,5"],
  ])("%d Hundertstel als „%s“", (ch, text) => expect(formatHours(ch)).toBe(text));

  it("setzt das Pluszeichen nur bei positiven Werten", () => {
    expect([150, 0, -150].map((ch) => formatHours(ch, true))).toEqual(["+1,5", "0", "-1,5"]);
  });
});

describe("formatiereGroesse & formatiereZeitpunktBerlin", () => {
  it("formatiert Byte-, KiB- und MiB-Größen einheitlich", () => {
    expect(formatiereGroesse(512)).toBe("512 B");
    expect(formatiereGroesse(2048)).toBe("2 KiB");
    expect(formatiereGroesse(1536 * 1024)).toBe("1,5 MiB");
  });

  it("formatiert Zeitpunkte in Europe/Berlin (inkl. MEZ/MESZ-Mitternachtswechsel & Sekunden) und liefert Platzhalter bei leerem Wert", () => {
    expect(formatiereZeitpunktBerlin(null)).toBe("–");
    expect(formatiereZeitpunktBerlin(undefined)).toBe("–");
    expect(formatiereZeitpunktBerlin("2026-12-29T12:00:00.000Z")).toBe("29.12.2026, 13:00 Uhr");
    expect(formatiereZeitpunktBerlin(new Date("2026-07-15T12:00:00.000Z"), { mitUhr: false })).toBe(
      "15.07.2026, 14:00",
    );
    expect(formatiereZeitpunktBerlin("2026-12-17T23:30:05.000Z", { mitSekunden: true, mitUhr: false })).toBe(
      "18.12.2026, 00:30:05",
    );
    expect(formatiereZeitpunktBerlin("2026-07-31T22:15:09.000Z", { mitSekunden: true })).toBe(
      "01.08.2026, 00:15:09 Uhr",
    );
  });
});
