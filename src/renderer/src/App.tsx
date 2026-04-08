import React, { useEffect, useMemo, useRef, useState } from "react";
import { parseM3U } from "../../lib/m3u/parseM3U";
import { loadCatalog, persistParsedM3U } from "../../state/catalogStore";
import { pickNextProxyId } from "../../../electron/streams/proxyRotator";
import HlsPlayer from "../../components/Player/HlsPlayer";

declare global {
  interface Window {
    benkhriza?: {
      ping: () => Promise<string>;
      getLocalProxyBaseUrl: () => Promise<string | null>;
      refreshProxyPool: (args: {
        timeoutMs: number;
        testConcurrency: number;
        maxCandidates: number;
      }) => Promise<
        Array<{
          id: string;
          proxyUrl: string;
          label: string;
          protocol: "http" | "https";
          status: "ok" | "bad";
          rttMs?: number;
          lastCheckedAt: number;
        }>
      >;
      testStreams: (args: {
        timeoutMs: number;
        testConcurrency: number;
        maxProxies: number;
        maxStreamsPerProxy: number;
        manifestUrls: string[];
      }) => Promise<any[]>;
      onProxyPoolUpdated: (cb: (payload: { pool: any[]; status?: any }) => void) => () => void;
      loadEpgDefault: () => Promise<boolean>;
      getNowNext: (tvgId: string) => Promise<{ nowTitle?: string; nextTitle?: string }>;
      cacheLogo: (logoUrl: string) => Promise<string | null>;
      loadCatalogFromDisk: () => Promise<any[] | null>;
      saveCatalogToDisk: (catalog: any[]) => Promise<boolean>;
      importPlaylistFromUrl: (
        url: string,
      ) => Promise<{ ok: boolean; text?: string; error?: string }>;
      getLogFilePath: () => Promise<string | null>;
      readRecentLogs: (maxBytes?: number) => Promise<string>;
      getProxyEngineStatus: () => Promise<any>;
    };
  }
}

type Category = {
  id: string;
  name: string;
};

type Channel = {
  id: string;
  title: string;
  categoryId: string;
  logoUrl?: string;
  manifestUrl?: string; // HLS playlist URL
  tvgId?: string; // for EPG mapping later
};

type HistoryEntry = {
  channelId: string;
  title: string;
  playedAt: number;
};

function ChannelCard({
  channel,
  onPlay,
  isFavorite,
  onToggleFavorite,
}: {
  channel: Channel;
  onPlay: (channel: Channel) => void;
  isFavorite: boolean;
  onToggleFavorite: (channel: Channel) => void;
}) {
  const [logoSrc, setLogoSrc] = useState<string | null | undefined>(channel.logoUrl ?? null);

  useEffect(() => {
    if (!channel.logoUrl) {
      setLogoSrc(null);
      return;
    }

    let cancelled = false;
    void window.benkhriza?.cacheLogo?.(channel.logoUrl).then((cached) => {
      if (cancelled) return;
      if (cached) setLogoSrc(cached);
      else setLogoSrc(channel.logoUrl);
    });

    return () => {
      cancelled = true;
    };
  }, [channel.logoUrl]);

  return (
    <button className="channelCard" onClick={() => onPlay(channel)} type="button">
      <span
        className={"favBtn " + (isFavorite ? "on" : "off")}
        role="button"
        aria-label={isFavorite ? "Remove from favorites" : "Add to favorites"}
        tabIndex={-1}
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          onToggleFavorite(channel);
        }}
      >
        ?
      </span>
      <div className="channelLogo">
        {channel.logoUrl ? (
          <img src={logoSrc ?? channel.logoUrl} alt={channel.title} />
        ) : (
          <div className="logoPlaceholder" aria-hidden="true">
            {channel.title.slice(0, 2).toUpperCase()}
          </div>
        )}
      </div>
      <div className="channelTitle">{channel.title}</div>
    </button>
  );
}

export default function App() {
  const categories: Category[] = useMemo(
    () => [
      { id: "live", name: "Live TV" },
      { id: "movies", name: "Movies" },
      { id: "series", name: "Series" },
    ],
    [],
  );

  const [channels, setChannels] = useState<Channel[]>([]);

  useEffect(() => {
    const stored = loadCatalog();
    if (stored && stored.length > 0) {
      setChannels(
        stored.map((c) => ({
          id: c.id,
          title: c.title,
          categoryId: c.categoryId,
          logoUrl: c.logoUrl,
          manifestUrl: c.manifestUrl,
          tvgId: c.tvgId,
        })),
      );
      const firstCat = stored[0]?.categoryId;
      if (firstCat) setActiveCategoryId(firstCat);
      return;
    }

    // Fallback: try disk-backed catalog via Electron main.
    void window.benkhriza?.loadCatalogFromDisk?.().then((disk) => {
      if (!disk || !Array.isArray(disk) || disk.length === 0) return;
      setChannels(
        disk.map((c: any) => ({
          id: String(c.id),
          title: String(c.title),
          categoryId: String(c.categoryId ?? "live"),
          logoUrl: c.logoUrl ?? undefined,
          manifestUrl: c.manifestUrl ?? undefined,
          tvgId: c.tvgId ?? undefined,
        })),
      );
      const firstCat = disk[0]?.categoryId;
      if (firstCat) setActiveCategoryId(String(firstCat));
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const [favoritesOnly, setFavoritesOnly] = useState(false);
  const [favoriteIds, setFavoriteIds] = useState<Set<string>>(() => new Set());
  const [history, setHistory] = useState<HistoryEntry[]>([]);

  useEffect(() => {
    try {
      const rawFav = localStorage.getItem("benkhrizaIPTV.favorites.v1");
      if (rawFav) {
        const arr = JSON.parse(rawFav) as string[];
        setFavoriteIds(new Set(Array.isArray(arr) ? arr : []));
      }
    } catch {
      notify("Failed to restore favorites from storage.");
    }

    try {
      const rawHistory = localStorage.getItem("benkhrizaIPTV.history.v1");
      if (rawHistory) {
        const arr = JSON.parse(rawHistory) as HistoryEntry[];
        setHistory(Array.isArray(arr) ? arr : []);
      }
    } catch {
      notify("Failed to restore history from storage.");
    }

    const rawPin = localStorage.getItem("benkhrizaIPTV.parentalPin.v1");
    if (rawPin && rawPin.trim().length >= 4) setParentalPin(rawPin.trim());
    const rawPlaylistUrl = localStorage.getItem("benkhrizaIPTV.lastPlaylistUrl.v1");
    if (rawPlaylistUrl && rawPlaylistUrl.trim()) {
      setLastPlaylistUrl(rawPlaylistUrl.trim());
      setPlaylistUrl(rawPlaylistUrl.trim());
    }
  }, []);


  const [activeCategoryId, setActiveCategoryId] = useState<string>(categories[0]?.id ?? "live");
  const [search, setSearch] = useState("");
  const [activeChannel, setActiveChannel] = useState<Channel | null>(null);

  const [tab, setTab] = useState<"channels" | "proxies">("channels");
  const [playerOpen, setPlayerOpen] = useState(false);
  const [localProxyBaseUrl, setLocalProxyBaseUrl] = useState<string | null>(null);

  const searchRef = useRef<HTMLInputElement | null>(null);

  const [proxyEnabled, setProxyEnabled] = useState(false);
  const [autoSkipBroken, setAutoSkipBroken] = useState(true);
  const [proxySpeed, setProxySpeed] = useState(30);
  const [proxyConcurrency, setProxyConcurrency] = useState(5);
  const [activeProxyId, setActiveProxyId] = useState<string | null>(null);
  const [streamTesting, setStreamTesting] = useState(false);
  const [isDiscovering, setIsDiscovering] = useState(false);
  const [uiNotice, setUiNotice] = useState<string | null>(null);
  const [playlistUrl, setPlaylistUrl] = useState("");
  const [lastPlaylistUrl, setLastPlaylistUrl] = useState<string | null>(null);
  const [lastPlaylistImportAt, setLastPlaylistImportAt] = useState<number | null>(null);
  const [lastProxyRefreshAt, setLastProxyRefreshAt] = useState<number | null>(null);
  const [proxyEngineStatus, setProxyEngineStatus] = useState<any>(null);
  const [recentErrors, setRecentErrors] = useState<string[]>([]);
  const [epgNowNext, setEpgNowNext] = useState<{
    nowTitle?: string;
    nextTitle?: string;
  } | null>(null);

  const DEFAULT_PARENTAL_PIN = "1234";
  const [parentalPin, setParentalPin] = useState(DEFAULT_PARENTAL_PIN);
  const [parentalEnabled, setParentalEnabled] = useState(true);
  const [parentalUnlocked, setParentalUnlocked] = useState(false);
  const [pinModalOpen, setPinModalOpen] = useState(false);
  const [pinValue, setPinValue] = useState("");
  const [pinError, setPinError] = useState<string | null>(null);
  const [pendingChannel, setPendingChannel] = useState<Channel | null>(null);

  const [proxyList, setProxyList] = useState<
    Array<{
      id: string;
      label: string;
      proxyUrl?: string; // used by Electron local proxy server
      status: "ok" | "bad" | "testing";
      rttMs?: number;
    }>
  >([
    { id: "p1", label: "HTTP 1.2.3.4:8080", proxyUrl: "http://1.2.3.4:8080", status: "testing" },
    { id: "p2", label: "HTTP 5.6.7.8:3128", proxyUrl: "http://5.6.7.8:3128", status: "bad" },
    { id: "p3", label: "HTTPS 9.10.11.12:443", proxyUrl: "http://9.10.11.12:443", status: "ok", rttMs: 120 },
  ]);

  const notify = (msg: string) => {
    setUiNotice(msg);
    setTimeout(() => {
      setUiNotice((current) => (current === msg ? null : current));
    }, 5000);
  };

  useEffect(() => {
    let cancelled = false;
    const init = async () => {
      try {
        const base = await window.benkhriza?.getLocalProxyBaseUrl();
        if (!cancelled) setLocalProxyBaseUrl(base ?? null);
      } catch {
        if (!cancelled) {
          setLocalProxyBaseUrl(null);
          notify("Could not reach the local proxy service yet.");
        }
      }
    };
    init();
    const proxyReadyPoll = setInterval(() => {
      void init();
    }, 2000);

    const onKeyDown = (e: KeyboardEvent) => {
      const key = e.key.toLowerCase();
      if (e.ctrlKey && key === "k") {
        e.preventDefault();
        searchRef.current?.focus();
      }
      if (key === "p") {
        // simplified mode: proxy panel is informational only
      }
      if (key === "escape") {
        setPlayerOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      cancelled = true;
      clearInterval(proxyReadyPoll);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, []);

  // Best-effort default EPG load for �Now / Next� display.
  useEffect(() => {
    void window.benkhriza?.loadEpgDefault?.().catch(() => {
      notify("EPG data is currently unavailable.");
    });
  }, []);

  useEffect(() => {
    const tvgId = activeChannel?.tvgId;
    if (!tvgId) {
      setEpgNowNext(null);
      return;
    }

    void window.benkhriza
      ?.getNowNext(tvgId)
      .then((res) => setEpgNowNext(res ?? null))
      .catch(() => {
        setEpgNowNext(null);
      });
  }, [activeChannel?.tvgId]);

  useEffect(() => {
    let cancelled = false;
    const pollErrors = async () => {
      try {
        const logBlob = await window.benkhriza?.readRecentLogs?.(8000);
        if (!logBlob || cancelled) return;
        const errors = logBlob
          .split("\n")
          .filter((line) => line.includes("[ERROR]"))
          .slice(-3);
        setRecentErrors(errors);
      } catch {
        // ignore diagnostic polling failures
      }
    };
    void pollErrors();
    const timer = setInterval(() => {
      void pollErrors();
    }, 10000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, []);

  // Subscribe to continuous proxy pool updates from Electron main.
  useEffect(() => {
    const unsub = window.benkhriza?.onProxyPoolUpdated?.((payload) => {
      const pool = Array.isArray(payload?.pool) ? payload.pool : [];
      setProxyList(
        pool.map((p: any) => ({
          id: p.id,
          label: p.label,
          proxyUrl: p.proxyUrl,
          status: p.status,
          rttMs: p.rttMs,
        })),
      );
      const latest = pool.reduce(
        (max: number, p: any) => Math.max(max, Number(p.lastCheckedAt ?? 0)),
        0,
      );
      if (latest > 0) setLastProxyRefreshAt(latest);
      if (payload?.status) setProxyEngineStatus(payload.status);
    });
    return () => {
      unsub?.();
    };
  }, []);

  useEffect(() => {
    void window.benkhriza?.getProxyEngineStatus?.().then((status) => {
      if (status) setProxyEngineStatus(status);
    });
  }, []);

  // Keep active proxy aligned with current proxy health table.
  useEffect(() => {
    if (!proxyEnabled) return;
    const current = activeProxyId ? proxyList.find((p) => p.id === activeProxyId) : undefined;
    const isUsable = current && current.status === "ok";
    if (isUsable) return;
    const firstOk = proxyList.find((p) => p.status === "ok");
    setActiveProxyId(firstOk?.id ?? null);
  }, [proxyEnabled, proxyList, activeProxyId]);

  const importM3UFromText = (text: string, sourceLabel?: string) => {
    const parsed = parseM3U(text);
    if (!parsed.length) {
      notify("Playlist did not contain playable channels.");
      return;
    }
    persistParsedM3U(parsed);
    const mapped: Channel[] = parsed.map((p) => ({
      id: p.id,
      title: p.title,
      categoryId: p.categoryId,
      logoUrl: p.logoUrl,
      manifestUrl: p.manifestUrl,
      tvgId: p.tvgId,
    }));

    setChannels(mapped);
    void window.benkhriza?.saveCatalogToDisk?.(
      mapped.map((c) => ({
        id: c.id,
        title: c.title,
        categoryId: c.categoryId,
        logoUrl: c.logoUrl,
        manifestUrl: c.manifestUrl,
        tvgId: c.tvgId,
      })),
    ).then((ok) => {
      if (!ok) notify("Disk catalog save failed. Data remains in app memory.");
    });

    // Prefer selecting the first parsed category.
    const firstCat = mapped[0]?.categoryId;
    if (firstCat) setActiveCategoryId(firstCat);
    setLastPlaylistImportAt(Date.now());
    setTab("channels");
    if (sourceLabel) {
      setLastPlaylistUrl(sourceLabel);
      localStorage.setItem("benkhrizaIPTV.lastPlaylistUrl.v1", sourceLabel);
    }
    notify(`Imported ${mapped.length} channels successfully.`);
  };

  const onUrlImport = () => {
    const url = playlistUrl.trim();
    if (!url) {
      notify("Paste your M3U/M3U8 URL first.");
      return;
    }
    void (async () => {
      const response = await window.benkhriza?.importPlaylistFromUrl(url);
      if (!response?.ok || !response.text) {
        notify(response?.error ?? "Failed to import playlist URL.");
        return;
      }
      importM3UFromText(response.text, url);
    })();
  };

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return channels.filter((c) => {
      const inCategory = c.categoryId === activeCategoryId;
      const inSearch = !q || c.title.toLowerCase().includes(q);
      const inFav = !favoritesOnly || favoriteIds.has(c.id);
      return inCategory && inSearch && inFav;
    });
  }, [channels, activeCategoryId, search, favoritesOnly, favoriteIds]);

  const nowPlayingTitle = activeChannel?.title ?? "Nothing playing";
  const usableProxyCount = useMemo(
    () => proxyList.filter((p) => p.status === "ok").length,
    [proxyList],
  );

  const doPlay = (ch: Channel) => {
    setActiveChannel(ch);
    setPlayerOpen(true);

    const entry: HistoryEntry = {
      channelId: ch.id,
      title: ch.title,
      playedAt: Date.now(),
    };

    setHistory((prev) => {
      const next = [entry, ...prev.filter((p) => p.channelId !== ch.id)].slice(0, 30);
      try {
        localStorage.setItem("benkhrizaIPTV.history.v1", JSON.stringify(next));
      } catch {
        notify("Unable to persist history to local storage.");
      }
      return next;
    });
  };

  const onPlay = (ch: Channel) => {
    if (parentalEnabled && ch.categoryId === "movies" && !parentalUnlocked) {
      setPendingChannel(ch);
      setPinValue("");
      setPinError(null);
      setPinModalOpen(true);
      return;
    }
    doPlay(ch);
  };

  const toggleFavorite = (ch: Channel) => {
    setFavoriteIds((prev) => {
      const next = new Set(prev);
      if (next.has(ch.id)) next.delete(ch.id);
      else next.add(ch.id);

      try {
        localStorage.setItem("benkhrizaIPTV.favorites.v1", JSON.stringify(Array.from(next)));
      } catch {
        notify("Unable to persist favorites to local storage.");
      }

      return next;
    });
  };

  const confirmParentalPin = () => {
    if (pinValue.trim() === parentalPin) {
      setParentalUnlocked(true);
      setPinModalOpen(false);
      setPinError(null);

      if (pendingChannel) {
        const ch = pendingChannel;
        setPendingChannel(null);
        doPlay(ch);
      }
      return;
    }

    setPinError("Incorrect PIN");
  };

  const proxiedManifestUrl = useMemo(() => {
    if (!activeChannel?.manifestUrl) return null;
    return activeChannel.manifestUrl;
  }, [activeChannel?.manifestUrl]);

  const rotateProxyOnFailure = () => {
    if (!proxyEnabled) {
      if (autoSkipBroken) setPlayerOpen(false);
      return;
    }

    if (activeProxyId) {
      setProxyList((prev) =>
        prev.map((p) => (p.id === activeProxyId ? { ...p, status: "bad", rttMs: undefined } : p)),
      );
    }

    const nextId = pickNextProxyId(
      proxyList.map((p) => ({ id: p.id, status: p.status === "testing" ? "bad" : p.status })),
      activeProxyId,
      { skipBad: true },
    );

    if (nextId) {
      setActiveProxyId(nextId);
      return;
    }

    if (autoSkipBroken) setPlayerOpen(false);
  };

  const startDiscovery = () => {
    const timeoutMs = 2000 + proxySpeed * 80;
    const testConcurrency = proxyConcurrency;
    const maxCandidates = Math.max(20, Math.round(20 + proxySpeed * 1.2));

    setIsDiscovering(true);
    void (async () => {
      try {
        const pool = await window.benkhriza?.refreshProxyPool({
          timeoutMs,
          testConcurrency,
          maxCandidates,
        });
        if (!pool) return;
        setProxyList(
          pool.map((p) => ({
            id: p.id,
            label: p.label,
            proxyUrl: p.proxyUrl,
            status: p.status,
            rttMs: p.rttMs,
          })),
        );
        setLastProxyRefreshAt(Date.now());
      } catch {
        notify("Proxy refresh failed. Keeping previous results.");
      } finally {
        setIsDiscovering(false);
      }
    })();
  };

  const startStreamTesting = () => {
    const manifestUrls = channels.map((c) => c.manifestUrl).filter((u): u is string => typeof u === "string");
    if (manifestUrls.length === 0) return;

    const timeoutMs = 2000 + proxySpeed * 70;
    const testConcurrency = proxyConcurrency;
    const maxProxies = 50;
    const maxStreamsPerProxy = 2;

    setStreamTesting(true);
    void (async () => {
      try {
        const pool = await window.benkhriza?.testStreams({
          timeoutMs,
          testConcurrency,
          maxProxies,
          maxStreamsPerProxy,
          manifestUrls,
        });

        if (!pool) return;
        setProxyList(
          pool.map((p) => ({
            id: p.id,
            label: p.label,
            proxyUrl: p.proxyUrl,
            status: p.status,
            rttMs: p.rttMs,
          })),
        );
        setLastProxyRefreshAt(Date.now());
      } catch {
        notify("Stream testing failed.");
      } finally {
        setStreamTesting(false);
      }
    })();
  };

  return (
    <div className="app">
      <div className="topBar">
        <div className="brand">
          <div className="brandMark" aria-hidden="true" />
          <div className="brandText">benkhrizaIPTV</div>
        </div>

        <div className="topActions">
          <button className="ghostBtn" onClick={() => setTab("channels")} type="button">
            Library
          </button>
          <button className="accentBtn" onClick={() => setTab("proxies")} type="button">
            Proxies/Test
          </button>
        </div>
      </div>

      <div className="content">
        {uiNotice ? <div className="panelNote">{uiNotice}</div> : null}
        <div className="panelNote">
          System status - Proxy service: {localProxyBaseUrl ? "ready" : "starting"} | Last playlist
          import:{" "}
          {lastPlaylistImportAt ? new Date(lastPlaylistImportAt).toLocaleTimeString() : "none"} | Last
          proxy test: {lastProxyRefreshAt ? new Date(lastProxyRefreshAt).toLocaleTimeString() : "none"}
          {recentErrors.length > 0 ? (
            <div style={{ marginTop: 6 }}>
              Recent errors:
              {recentErrors.map((line, idx) => (
                <div key={`${idx}-${line}`} className="sidebarHint">
                  {line}
                </div>
              ))}
            </div>
          ) : null}
        </div>
        <aside className="sidebar">
          <div className="sidebarSectionTitle">Categories</div>
          <div className="categoryList">
            {categories.map((cat) => (
              <button
                key={cat.id}
                className={cat.id === activeCategoryId ? "categoryBtn active" : "categoryBtn"}
                onClick={() => setActiveCategoryId(cat.id)}
                type="button"
              >
                {cat.name}
              </button>
            ))}
          </div>

          <div className="sidebarSectionTitle">Search</div>
          <div className="searchBox">
            <input
              ref={searchRef}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Ctrl+K"
              className="searchInput"
            />
          </div>

          <div className="sidebarHint">
            Press <span className="kbd">P</span> for Proxies/Test.
          </div>

          <div style={{ marginTop: 16 }}>
            <div className="sidebarSectionTitle">Playlists</div>
            <input
              value={playlistUrl}
              onChange={(e) => setPlaylistUrl(e.target.value)}
              placeholder="Paste M3U/M3U8 URL here"
              className="searchInput"
              style={{ marginBottom: 8 }}
            />
            <button
              className="accentBtn"
              type="button"
              style={{ width: "100%", marginBottom: 8 }}
              onClick={onUrlImport}
            >
              Import from URL
            </button>
            <div className="sidebarHint" style={{ marginTop: 8 }}>
              {lastPlaylistUrl ? `Last source: ${lastPlaylistUrl}` : "No playlist imported yet."}
            </div>
            <div className="sidebarHint">Paste URL -&gt; Import -&gt; Play</div>
          </div>

          <div style={{ marginTop: 16 }}>
            <div className="sidebarSectionTitle">Favorites</div>
            <button
              className="ghostBtn"
              type="button"
              onClick={() => setFavoritesOnly((v) => !v)}
              style={{ width: "100%", textAlign: "center" }}
              disabled={favoriteIds.size === 0}
            >
              {favoritesOnly ? "Showing favorites" : "Show favorites"} ({favoriteIds.size})
            </button>
            <div className="sidebarHint" style={{ marginTop: 10 }}>
              {favoriteIds.size === 0 ? "Star a channel to add it to favorites." : "Favorites are pinned for quick access."}
            </div>
          </div>

          <div style={{ marginTop: 16 }}>
            <div className="sidebarSectionTitle">History</div>
            {history.length === 0 ? (
              <div className="sidebarHint">Nothing played yet.</div>
            ) : (
              <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                {history.slice(0, 5).map((h) => (
                  <div key={h.channelId} className="sidebarHint">
                    {h.title}
                  </div>
                ))}
              </div>
            )}
          </div>

          <div style={{ marginTop: 16 }}>
            <div className="sidebarSectionTitle">Settings</div>
            <div className="sidebarHint" style={{ marginTop: 10 }}>
              Active parental PIN: <b>{parentalPin ? "configured" : "not configured"}</b>
            </div>
            <input
              type="password"
              value={parentalPin}
              onChange={(e) => setParentalPin(e.target.value)}
              placeholder="Set parental PIN (min 4 chars)"
              className="searchInput"
              style={{ marginTop: 8 }}
            />
            <button
              className="ghostBtn"
              type="button"
              style={{ width: "100%", marginTop: 6 }}
              onClick={() => {
                const trimmed = parentalPin.trim();
                if (trimmed.length < 4) {
                  notify("PIN must have at least 4 characters.");
                  return;
                }
                setParentalPin(trimmed);
                localStorage.setItem("benkhrizaIPTV.parentalPin.v1", trimmed);
                notify("Parental PIN updated.");
              }}
            >
              Save parental PIN
            </button>
          </div>
        </aside>

        <main className="mainPane">
          {tab === "channels" ? (
            <div className="pane">
              <div className="paneHeader">
                <div className="paneTitle">
                  {categories.find((c) => c.id === activeCategoryId)?.name ?? "Channels"}
                </div>
                <div className="paneSub">Step 1: import playlist. Step 2: refresh proxies. Step 3: play.</div>
              </div>

              {channels.length === 0 ? (
                <div className="panelNote" style={{ marginTop: 8 }}>
                  No channels loaded. Paste your playlist URL in the left sidebar, then click{" "}
                  <b>Import from URL</b>. You can also import a local `.m3u` file.
                </div>
              ) : (
                <div className="channelGrid">
                  {filtered.map((ch) => (
                    <ChannelCard
                      key={ch.id}
                      channel={ch}
                      onPlay={onPlay}
                      isFavorite={favoriteIds.has(ch.id)}
                      onToggleFavorite={toggleFavorite}
                    />
                  ))}
                </div>
              )}
            </div>
          ) : (
            <div className="pane">
              <div className="paneHeader">
                <div className="paneTitle">Proxies/Test</div>
                <div className="paneSub">Passive proxy engine: discover, validate, rank.</div>
              </div>
              <div className="panelNote">
                Engine: {proxyEngineStatus?.state ?? "idle"} | usable:{" "}
                {proxyEngineStatus?.usableCount ?? usableProxyCount}/{proxyEngineStatus?.totalCount ?? proxyList.length}{" "}
                | top RTT: {proxyEngineStatus?.topRttMs ? `${proxyEngineStatus.topRttMs} ms` : "-"} | last refresh:{" "}
                {proxyEngineStatus?.lastRefreshAt
                  ? new Date(proxyEngineStatus.lastRefreshAt).toLocaleTimeString()
                  : "never"}
              </div>

              <div className="proxyControls">
                <label className="toggleRow">
                  <input
                    type="checkbox"
                    checked={proxyEnabled}
                    onChange={(e) => setProxyEnabled(e.target.checked)}
                  />
                  <span>Enable proxy rotation</span>
                </label>
                <label className="toggleRow">
                  <input
                    type="checkbox"
                    checked={autoSkipBroken}
                    onChange={(e) => setAutoSkipBroken(e.target.checked)}
                  />
                  <span>Auto-skip broken streams</span>
                </label>
              </div>

              <div className="sliderGrid">
                <div className="sliderCard">
                  <div className="sliderLabel">Speed</div>
                  <input
                    type="range"
                    min={1}
                    max={100}
                    value={proxySpeed}
                    onChange={(e) => setProxySpeed(Number(e.target.value))}
                  />
                  <div className="sliderValue">{proxySpeed}</div>
                </div>
                <div className="sliderCard">
                  <div className="sliderLabel">Concurrency</div>
                  <input
                    type="range"
                    min={1}
                    max={10}
                    value={proxyConcurrency}
                    onChange={(e) => setProxyConcurrency(Number(e.target.value))}
                  />
                  <div className="sliderValue">{proxyConcurrency}</div>
                </div>
              </div>

              <div className="proxyBtns">
                <button className="accentBtn" type="button" onClick={startDiscovery} disabled={isDiscovering}>
                  {isDiscovering ? "Searching proxies..." : "Search proxies now"}
                </button>
                <button
                  className="ghostBtn"
                  type="button"
                  onClick={startStreamTesting}
                  disabled={streamTesting || channels.length === 0}
                >
                  {streamTesting ? "Testing..." : "Test streams"}
                </button>
              </div>

              <div className="proxyTable">
                <div className="proxyTableHeader">
                  <div>Proxy</div>
                  <div>Status</div>
                  <div>RTT</div>
                </div>
                {proxyList.map((p) => (
                  <div className="proxyRow" key={p.id}>
                    <div className="proxyLabel">{p.label}</div>
                    <div className={"proxyStatus " + p.status}>
                      {p.status === "ok" ? "OK" : p.status === "bad" ? "BAD" : "TESTING"}
                    </div>
                    <div className="proxyRtt">{typeof p.rttMs === "number" ? `${p.rttMs} ms` : "-"}</div>
                  </div>
                ))}
              </div>

              <div className="panelNote">Tip: refresh proxies, test streams, then play from Library.</div>
            </div>
          )}
        </main>
      </div>

      <div className="nowPlaying">
        <div className="nowPlayingTitle">
          {nowPlayingTitle}
          {epgNowNext?.nowTitle || epgNowNext?.nextTitle ? (
            <div className="nowPlayingMeta">
              {epgNowNext?.nowTitle ? `Now: ${epgNowNext.nowTitle}` : "Now: -"}{" "}
              {epgNowNext?.nextTitle ? `| Next: ${epgNowNext.nextTitle}` : ""}
            </div>
          ) : null}
        </div>
        <div className="nowPlayingActions">
          <button
            className="ghostBtn"
            type="button"
            onClick={() => setTab("channels")}
            disabled={!activeChannel}
          >
            History
          </button>
          <button
            className="accentBtn"
            type="button"
            onClick={() => (activeChannel ? onPlay(activeChannel) : null)}
            disabled={!activeChannel}
          >
            {activeChannel?.manifestUrl ? "Play" : "Open player"}
          </button>
        </div>
      </div>

      {playerOpen ? (
        <div className="modalOverlay" role="dialog" aria-modal="true">
          <div className="modal">
            <div className="modalHeader">
              <div className="modalTitle">
                {activeChannel?.title ?? "Player"}{" "}
                <span className="modalBadge">{proxyEnabled ? "Proxy-enabled" : "Direct"}</span>
              </div>
              {parentalEnabled && parentalUnlocked && activeChannel?.categoryId === "movies" ? (
                <button className="ghostBtn" type="button" onClick={() => setParentalUnlocked(false)}>
                  Lock
                </button>
              ) : null}
              <button className="ghostBtn" type="button" onClick={() => setPlayerOpen(false)}>
                Close
              </button>
            </div>
            <div className="modalBody">
              {activeChannel?.manifestUrl && proxiedManifestUrl ? (
                <HlsPlayer manifestUrl={proxiedManifestUrl} onFatalError={() => rotateProxyOnFailure()} />
              ) : (
                <div className="emptyPlayer">
                  No stream URL assigned yet for this channel.
                </div>
              )}
            </div>
          </div>
        </div>
      ) : null}

      {pinModalOpen ? (
        <div className="modalOverlay" role="dialog" aria-modal="true">
          <div className="modal" style={{ maxWidth: 560, height: "auto" }}>
            <div className="modalHeader">
              <div className="modalTitle">
                Parental Controls <span className="modalBadge">PIN</span>
              </div>
              <button
                className="ghostBtn"
                type="button"
                onClick={() => {
                  setPinModalOpen(false);
                  setPinValue("");
                  setPinError(null);
                  setPendingChannel(null);
                }}
              >
                Cancel
              </button>
            </div>

            <div className="modalBody">
              <div className="paneSub" style={{ marginBottom: 12 }}>
                This channel is protected.
              </div>

              <input
                type="password"
                value={pinValue}
                onChange={(e) => setPinValue(e.target.value)}
                placeholder="Enter PIN"
                className="playerSelect"
                style={{ width: "100%" }}
              />

              {pinError ? <div className="playerError" style={{ marginTop: 12 }}>{pinError}</div> : null}

              <div className="proxyBtns" style={{ marginTop: 14, marginBottom: 0 }}>
                <button
                  className="accentBtn"
                  type="button"
                  onClick={() => confirmParentalPin()}
                >
                  Unlock & Play
                </button>
                <button
                  className="ghostBtn"
                  type="button"
                  onClick={() => {
                    setPinModalOpen(false);
                    setPinValue("");
                    setPinError(null);
                    setPendingChannel(null);
                  }}
                >
                  Cancel
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

