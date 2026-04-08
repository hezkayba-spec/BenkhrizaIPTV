export type ParsedChannel = {
  id: string;
  title: string;
  categoryId: "live" | "movies" | "series" | string;
  logoUrl?: string;
  manifestUrl?: string;
  tvgId?: string;
  groupTitle?: string;
};

type ExtInfAttrs = Record<string, string>;

function parseAttributes(attrText: string): ExtInfAttrs {
  const attrs: ExtInfAttrs = {};
  // Matches key="value" pairs (common IPTV EXTINF syntax).
  const re = /([\w-]+)="([^"]*)"/g;
  let m: RegExpExecArray | null = null;
  while ((m = re.exec(attrText))) {
    attrs[m[1]] = m[2];
  }
  return attrs;
}

function inferCategoryId(groupTitle?: string, tvgId?: string, tvgName?: string) {
  const s = `${groupTitle ?? ""} ${tvgId ?? ""} ${tvgName ?? ""}`.toLowerCase();

  if (/(movie|film)/.test(s)) return "movies";
  if (/(series|drama)/.test(s)) return "series";
  if (/(live|news|sport|channel|tv)/.test(s)) return "live";
  return "live";
}

export function parseM3U(text: string, baseUrl?: string): ParsedChannel[] {
  const lines = text.split(/\r?\n/);

  let pendingGroupTitle: string | undefined;
  let pendingExtInf:
    | {
        attrs: ExtInfAttrs;
        displayName: string;
        groupTitle?: string;
      }
    | undefined;

  const out: ParsedChannel[] = [];
  const normalizedBase = baseUrl ? baseUrl.trim() : undefined;

  const resolveUrl = (url: string) => {
    const trimmed = url.trim();
    if (!trimmed) return undefined;
    if (/^https?:\/\//i.test(trimmed)) return trimmed;
    if (!normalizedBase) return trimmed; // best-effort for local/relative
    try {
      return new URL(trimmed, normalizedBase).toString();
    } catch {
      return trimmed;
    }
  };

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    const line = raw.trim();
    if (!line) continue;

    if (line.startsWith("#EXTGRP:")) {
      pendingGroupTitle = line.slice("#EXTGRP:".length).trim();
      continue;
    }

    if (line.startsWith("#EXTINF:")) {
      const commaIdx = line.indexOf(",");
      const left = commaIdx >= 0 ? line.slice(0, commaIdx) : line;
      const right = commaIdx >= 0 ? line.slice(commaIdx + 1).trim() : "";

      // left example: "#EXTINF:-1 tvg-id="cnn.us" tvg-name="CNN" tvg-logo="..." group-title="News""
      const attrsText = left.replace(/^#EXTINF:[^ ]+/, "").trim(); // remove "#EXTINF:-1"
      const attrs = parseAttributes(attrsText);

      pendingExtInf = {
        attrs,
        displayName: right,
        groupTitle: pendingGroupTitle,
      };
      continue;
    }

    // The stream URL is usually the next non-comment line after EXTINF.
    if (pendingExtInf && !line.startsWith("#")) {
      const manifestUrl = resolveUrl(line);
      const tvgId = pendingExtInf.attrs["tvg-id"];
      const tvgName = pendingExtInf.attrs["tvg-name"];
      const groupTitle = pendingExtInf.attrs["group-title"] ?? pendingExtInf.groupTitle;
      const logoUrl = pendingExtInf.attrs["tvg-logo"];

      const title = tvgName || pendingExtInf.displayName || manifestUrl || "Untitled";

      out.push({
        id: `${tvgId ?? title}-${out.length}`,
        title,
        categoryId: inferCategoryId(groupTitle, tvgId, tvgName),
        logoUrl: logoUrl || undefined,
        manifestUrl: manifestUrl || undefined,
        tvgId: tvgId || undefined,
        groupTitle,
      });

      pendingExtInf = undefined;
      pendingGroupTitle = undefined;
    }
  }

  return out;
}

