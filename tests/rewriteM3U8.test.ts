import { describe, expect, it } from "vitest";
import { rewriteM3U8 } from "../electron/proxy/rewriteM3U8";

describe("rewriteM3U8", () => {
  it("rewrites segment urls to local fetch endpoint", () => {
    const manifest = "#EXTM3U\nsegment1.ts\n";
    const out = rewriteM3U8(manifest, "https://x.test/live/main.m3u8", "http://127.0.0.1:7777");
    expect(out).toContain("http://127.0.0.1:7777/fetch?url=");
    expect(out).toContain(encodeURIComponent("https://x.test/live/segment1.ts"));
  });

  it("rewrites key URI attributes", () => {
    const manifest = '#EXT-X-KEY:METHOD=AES-128,URI="key.key"\nsegment.ts';
    const out = rewriteM3U8(manifest, "https://x.test/live/main.m3u8", "http://127.0.0.1:7777");
    expect(out).toContain('URI="http://127.0.0.1:7777/fetch?url=');
    expect(out).toContain(encodeURIComponent("https://x.test/live/key.key"));
  });
});
