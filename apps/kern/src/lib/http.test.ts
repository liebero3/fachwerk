import { describe, expect, it } from "vitest";
import { readLimitedBody } from "./http";

describe("readLimitedBody", () => {
  it.each([
    [16 * 1024, "16 KiB"],
    [512 * 1024, "512 KiB"],
    [20 * 1024 * 1024, "20 MiB"],
  ])("meldet bei Überschreitung von %d Bytes HTTP 413 mit Limit „%s“ (Content-Length)", async (limit, erwartet) => {
    const req = new Request("http://localhost:3000/api/test", {
      method: "POST",
      headers: { "content-length": String(limit + 1) },
      body: "x",
    });
    const res = await readLimitedBody(req, limit);
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.response.status).toBe(413);
    const json = (await res.response.json()) as { error: string };
    expect(json.error).toBe(`Anfrage überschreitet das Limit von ${erwartet}.`);
  });

  it("bricht gestreamte Anfragen ohne Content-Length sauber beim Sub-MiB-Limit ab", async () => {
    const limit = 16 * 1024;
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array(10 * 1024));
        controller.enqueue(new Uint8Array(10 * 1024));
        controller.close();
      },
    });
    const req = new Request("http://localhost:3000/api/test", {
      method: "POST",
      body: stream,
      duplex: "half",
    } as RequestInit);
    const res = await readLimitedBody(req, limit);
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.response.status).toBe(413);
    const json = (await res.response.json()) as { error: string };
    expect(json.error).toBe("Anfrage überschreitet das Limit von 16 KiB.");
  });

  it("liest Körper innerhalb des Limits vollständig aus", async () => {
    const payload = JSON.stringify({ ok: true });
    const req = new Request("http://localhost:3000/api/test", {
      method: "POST",
      body: payload,
    });
    const res = await readLimitedBody(req, 16 * 1024);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(new TextDecoder().decode(res.bytes)).toBe(payload);
  });
});
