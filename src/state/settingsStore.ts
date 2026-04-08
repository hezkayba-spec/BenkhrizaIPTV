export type SettingsExportV1 = {
  version: 2;
  favorites: string[];
  parentalEnabled: boolean;
  parentalPin: string;
};

export function buildSettingsExport(args: {
  favoriteIds: Set<string>;
  parentalEnabled: boolean;
  parentalPin: string;
}): SettingsExportV1 {
  return {
    version: 2,
    favorites: Array.from(args.favoriteIds),
    parentalEnabled: args.parentalEnabled,
    parentalPin: args.parentalPin.trim(),
  };
}

export function parseSettingsExport(raw: unknown): SettingsExportV1 | null {
  if (!raw || typeof raw !== "object") return null;
  const anyRaw = raw as any;
  if (anyRaw.version !== 2 && anyRaw.version !== 1) return null;
  if (!Array.isArray(anyRaw.favorites)) return null;
  return {
    version: 2,
    favorites: anyRaw.favorites.map((id: any) => String(id)),
    parentalEnabled: Boolean(anyRaw.parentalEnabled),
    parentalPin:
      typeof anyRaw.parentalPin === "string" && anyRaw.parentalPin.trim().length >= 4
        ? anyRaw.parentalPin.trim()
        : "",
  };
}

