import type { ParsedChannel } from "../lib/m3u/parseM3U";

export type CatalogChannel = {
  id: string;
  title: string;
  categoryId: string;
  logoUrl?: string;
  manifestUrl?: string;
  tvgId?: string;
  groupTitle?: string;
};

type StoredCatalogV1 = {
  version: 1;
  channels: CatalogChannel[];
};

const STORAGE_KEY = "benkhrizaIPTV.catalog.v1";

function toCatalogChannel(ch: ParsedChannel): CatalogChannel {
  return {
    id: ch.id,
    title: ch.title,
    categoryId: ch.categoryId,
    logoUrl: ch.logoUrl,
    manifestUrl: ch.manifestUrl,
    tvgId: ch.tvgId,
    groupTitle: (ch as any).groupTitle,
  };
}

export function loadCatalog(): CatalogChannel[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as StoredCatalogV1;
    if (!parsed || parsed.version !== 1 || !Array.isArray(parsed.channels)) return [];
    return parsed.channels;
  } catch {
    return [];
  }
}

export function saveCatalog(channels: CatalogChannel[]): void {
  try {
    const stored: StoredCatalogV1 = { version: 1, channels };
    localStorage.setItem(STORAGE_KEY, JSON.stringify(stored));
  } catch {
    // Best-effort persistence only.
  }
}

export function persistParsedM3U(parsed: ParsedChannel[]): void {
  saveCatalog(parsed.map(toCatalogChannel));
}

