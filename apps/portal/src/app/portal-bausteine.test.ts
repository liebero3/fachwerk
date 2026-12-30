import { describe, expect, it } from "vitest";
import { formatiereDatumDe } from "./portal-bausteine";

describe("Portal formatiereDatumDe", () => {
  it.each([
    ["2026-08-01", "01.08.2026"],
    ["2026-12-17T10:15:00Z", "17.12.2026"],
    ["", "–"],
    [null, "–"],
    [undefined, "–"],
    ["2026-02-30", "2026-02-30"],
    ["unbefristet", "unbefristet"],
  ])("%s -> %s", (eingabe, erwartet) => expect(formatiereDatumDe(eingabe)).toBe(erwartet));
});
