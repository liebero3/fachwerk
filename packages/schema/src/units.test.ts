import { describe, expect, it } from "vitest";
import { formatHours } from "./units.ts";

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
