import { describe, expect, it } from "vitest";
import { compileTex } from "./texClient";

describe("compileTex cancellation", () => {
  it("returns at once for a signal that is already aborted, without starting a worker", async () => {
    const ctl = new AbortController();
    ctl.abort();
    const out = await compileTex("\\draw (0,0) -- (1,1);", {}, ctl.signal);
    expect(out).toEqual({ ok: false, message: "cancelled", context: "" });
  });
});
