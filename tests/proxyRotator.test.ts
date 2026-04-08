import { describe, expect, it } from "vitest";
import { pickNextProxyId } from "../electron/streams/proxyRotator";

describe("pickNextProxyId", () => {
  it("returns next healthy proxy after current", () => {
    const pool = [
      { id: "a", status: "ok" as const },
      { id: "b", status: "bad" as const },
      { id: "c", status: "ok" as const },
    ];
    expect(pickNextProxyId(pool, "a", { skipBad: true })).toBe("c");
  });

  it("wraps around to first healthy proxy", () => {
    const pool = [
      { id: "a", status: "ok" as const },
      { id: "b", status: "ok" as const },
    ];
    expect(pickNextProxyId(pool, "b", { skipBad: true })).toBe("a");
  });

  it("returns null when no healthy proxy exists", () => {
    const pool = [{ id: "a", status: "bad" as const }];
    expect(pickNextProxyId(pool, "a", { skipBad: true })).toBeNull();
  });
});
