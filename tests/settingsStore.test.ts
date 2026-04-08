import { describe, expect, it } from "vitest";
import { buildSettingsExport, parseSettingsExport } from "../src/state/settingsStore";

describe("settingsStore", () => {
  it("builds version 2 settings export with pin", () => {
    const out = buildSettingsExport({
      favoriteIds: new Set(["a", "b"]),
      parentalEnabled: true,
      parentalPin: "5678",
    });
    expect(out.version).toBe(2);
    expect(out.parentalPin).toBe("5678");
    expect(out.favorites).toEqual(["a", "b"]);
  });

  it("parses v1 and upgrades to v2 format", () => {
    const out = parseSettingsExport({
      version: 1,
      favorites: ["x"],
      parentalEnabled: false,
    });
    expect(out?.version).toBe(2);
    expect(out?.parentalPin).toBe("");
    expect(out?.favorites).toEqual(["x"]);
  });
});
