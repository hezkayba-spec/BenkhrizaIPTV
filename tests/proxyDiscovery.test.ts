import { describe, expect, it } from "vitest";
import { normalizeProxyIpPort } from "../electron/proxy/discovery";
import { scoreProxy } from "../electron/proxy/proxyStore";

describe("proxy discovery normalization", () => {
  it("normalizes valid ip:port", () => {
    expect(normalizeProxyIpPort("001.002.003.004", "8080")).toBe("1.2.3.4:8080");
  });

  it("rejects invalid ip and port", () => {
    expect(normalizeProxyIpPort("999.2.3.4", "8080")).toBeNull();
    expect(normalizeProxyIpPort("1.2.3.4", "99999")).toBeNull();
  });
});

describe("proxy reputation scoring", () => {
  it("scores reliable proxy higher than failing proxy", () => {
    const good = scoreProxy({
      id: "a",
      proxyUrl: "http://1.2.3.4:8080",
      label: "A",
      protocol: "http",
      status: "ok",
      lastCheckedAt: Date.now(),
      successCount: 8,
      failureCount: 1,
      avgRttMs: 220,
      lastSuccessAt: Date.now(),
    });
    const bad = scoreProxy({
      id: "b",
      proxyUrl: "http://5.6.7.8:8080",
      label: "B",
      protocol: "http",
      status: "bad",
      lastCheckedAt: Date.now(),
      successCount: 1,
      failureCount: 7,
      avgRttMs: 1400,
      lastFailureAt: Date.now(),
    });
    expect(good).toBeGreaterThan(bad);
  });
});
