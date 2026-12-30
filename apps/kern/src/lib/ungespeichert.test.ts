import { describe, expect, it } from "vitest";
import { verlaesstSeite, type LinkPruefung } from "./ungespeichert";

const AKTUELL = new URL("https://schule.local/aufgaben?plan=p1");

function pruefe(href: string, zusatz: Partial<Pick<LinkPruefung, "target" | "download" | "neuesFenster">> = {}) {
  const ziel = new URL(href, AKTUELL);
  return verlaesstSeite(
    {
      origin: ziel.origin,
      pathname: ziel.pathname,
      search: ziel.search,
      hash: ziel.hash,
      ...zusatz,
    },
    AKTUELL,
  );
}

describe("verlaesstSeite", () => {
  it("lässt Fragment-Sprünge auf derselben Seite ohne Rückfrage durch", () => {
    expect(pruefe("#inhalt")).toBe(false);
    expect(pruefe("/aufgaben?plan=p1#abschnitt")).toBe(false);
  });

  it("erkennt echte Seiten- und Parameterwechsel innerhalb der Anwendung", () => {
    expect(pruefe("/uv?plan=p1")).toBe(true);
    expect(pruefe("/uv#inhalt")).toBe(true);
    expect(pruefe("/aufgaben?plan=p2#inhalt")).toBe(true);
    expect(pruefe("/aufgaben?plan=p1&aufgabe=a2")).toBe(true);
    expect(pruefe("/aufgaben?plan=p1")).toBe(true);
  });

  it("ignoriert neue Tabs, Downloads, Sondertasten und fremde Ziele", () => {
    expect(pruefe("/uv?plan=p1", { target: "_blank" })).toBe(false);
    expect(pruefe("/api/aufgaben/gvp?format=csv", { download: true })).toBe(false);
    expect(pruefe("/uv?plan=p1", { neuesFenster: true })).toBe(false);
    expect(pruefe("https://example.org/extern")).toBe(false);
    expect(pruefe("mailto:info@example.org")).toBe(false);
  });
});
