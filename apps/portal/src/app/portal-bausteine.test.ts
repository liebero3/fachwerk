import { describe, expect, it } from "vitest";
import { formatiereDatumDe } from "./portal-bausteine";

describe("Portal formatiereDatumDe", () => {
  it.each([
    ["2026-08-01", "01.08.2026"],
    ["2026-12-17T10:15:00Z", "17.12.2026"],
    ["2026-12-17T23:30:00Z", "18.12.2026"],
    ["2027-07-31T23:59:59Z", "01.08.2027"],
    ["", "–"],
    [null, "–"],
    [undefined, "–"],
    ["2026-02-30", "2026-02-30"],
    ["unbefristet", "unbefristet"],
  ])("%s -> %s", (eingabe, erwartet) => expect(formatiereDatumDe(eingabe)).toBe(erwartet));
});
