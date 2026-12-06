import { describe, expect, it } from "vitest";
import { SELF } from "cloudflare:test";

describe("Memora API", () => {
  it("returns health status ok", async () => {
    const res = await SELF.fetch("http://localhost/api/v1/health");

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: "ok" });
  });
});
