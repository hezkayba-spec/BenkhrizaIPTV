import { app, BrowserWindow, ipcMain } from "electron";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { fetch } from "undici";
import { startLocalProxyServer as startLocalProxyServerFromFile } from "../../electron/proxy/localProxyServer";
import { discoverAndTestProxies } from "../../electron/proxy/discovery";
import { setProxyPool as setProxyPoolStore } from "../../electron/proxy/proxyStore";
import { testProxiesAgainstManifests } from "../../electron/streams/streamTester";
import { loadXmltvIndexFromUrl, queryNowNext, type XmltvIndex } from "../../electron/epg/xmltvIndex";
import { cacheLogo } from "../../electron/cache/logoCache";
import { loadCatalogFromDisk, saveCatalogToDisk } from "../../electron/cache/catalogCache";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

let localProxyBaseUrl: string | null = null;
let proxyPool: ProxyEntry[] = [];
let proxyRefreshTimer: NodeJS.Timeout | null = null;
let mainWindowRef: BrowserWindow | null = null;
let epgIndex: XmltvIndex | null = null;
let logFilePath: string | null = null;
let proxyRefreshFailures = 0;

type ProxyEntry = {
  id: string;
  proxyUrl: string;
  label: string;
  protocol: "http" | "https";
  status: "ok" | "bad";
  rttMs?: number;
  lastCheckedAt: number;
  source?: string;
  score?: number;
};

type ProxyEngineStatus = {
  state: "idle" | "discovering" | "validating";
  usableCount: number;
  totalCount: number;
  topRttMs?: number;
  lastRefreshAt?: number;
};

let proxyEngineStatus: ProxyEngineStatus = {
  state: "idle",
  usableCount: 0,
  totalCount: 0,
};

function broadcastProxyPoolUpdate() {
  if (!mainWindowRef) return;
  mainWindowRef.webContents.send("benkhriza:proxyPoolUpdated", {
    pool: proxyPool,
    status: proxyEngineStatus,
  });
}

function getLogPath(): string {
  const logsDir = path.join(app.getPath("userData"), "logs");
  if (!fs.existsSync(logsDir)) fs.mkdirSync(logsDir, { recursive: true });
  return path.join(logsDir, "main.log");
}

function appendLog(level: "INFO" | "ERROR", message: string, details?: unknown) {
  const ts = new Date().toISOString();
  const tail = details ? ` ${JSON.stringify(details)}` : "";
  const line = `[${ts}] [${level}] ${message}${tail}\n`;
  if (!logFilePath) logFilePath = getLogPath();
  void fs.promises.appendFile(logFilePath, line, "utf8").catch(() => undefined);
}

function createWindow() {
  const mainWindow = new BrowserWindow({
    width: 1300,
    height: 850,
    show: false,
    webPreferences: {
      // Required for Electron security best practices.
      contextIsolation: true,
      nodeIntegration: false,
      preload: path.join(__dirname, "../preload/index.mjs"),
    },
  });

  mainWindowRef = mainWindow;

  const rendererUrl = process.env.ELECTRON_RENDERER_URL;
  if (rendererUrl) {
    mainWindow.loadURL(rendererUrl);
  } else {
    mainWindow.loadFile(path.join(__dirname, "../renderer/index.html"));
  }

  mainWindow.once("ready-to-show", () => {
    mainWindow.show();
  });
}

async function runProxyRefreshCycle() {
  proxyEngineStatus = { ...proxyEngineStatus, state: "discovering" };
  const pool = await discoverAndTestProxies({
    timeoutMs: 4500,
    testConcurrency: 5,
    maxCandidates: 180,
  });
  proxyPool = pool;
  setProxyPoolStore(pool);
  proxyEngineStatus = {
    state: "idle",
    usableCount: pool.filter((p) => p.status === "ok").length,
    totalCount: pool.length,
    topRttMs: pool.find((p) => typeof p.rttMs === "number")?.rttMs,
    lastRefreshAt: Date.now(),
  };
  broadcastProxyPoolUpdate();
}

function scheduleNextProxyRefresh(delayMs: number) {
  if (proxyRefreshTimer) clearTimeout(proxyRefreshTimer);
  proxyRefreshTimer = setTimeout(() => {
    void runProxyRefreshCycle()
      .then(() => {
        proxyRefreshFailures = 0;
        const healthyCount = proxyPool.filter((p) => p.status === "ok").length;
        const nextMs = healthyCount < 5 ? 90_000 : 4 * 60_000;
        scheduleNextProxyRefresh(nextMs);
      })
      .catch((error) => {
        proxyRefreshFailures += 1;
        appendLog("ERROR", "background proxy refresh failed", { error: String(error) });
        const backoffMs = Math.min(8 * 60_000, 60_000 * (proxyRefreshFailures + 1));
        scheduleNextProxyRefresh(backoffMs);
      });
  }, delayMs);
}

async function runStreamValidationCycle() {
  const manifestUrls = loadCatalogFromDisk<any[]>()
    .then((rows) =>
      (rows ?? [])
        .map((r) => String(r?.manifestUrl ?? ""))
        .filter((u) => u.startsWith("http")),
    )
    .catch(() => []);
  const urls = await manifestUrls;
  if (!urls.length || !proxyPool.length) return;
  proxyEngineStatus = { ...proxyEngineStatus, state: "validating" };
  const tested = await testProxiesAgainstManifests({
    manifestUrls: urls,
    proxies: proxyPool,
    timeoutMs: 5000,
    testConcurrency: 4,
    maxProxies: 60,
    maxStreamsPerProxy: 3,
  });
  proxyPool = tested;
  setProxyPoolStore(tested);
  proxyEngineStatus = {
    state: "idle",
    usableCount: tested.filter((p) => p.status === "ok").length,
    totalCount: tested.length,
    topRttMs: tested.find((p) => typeof p.rttMs === "number")?.rttMs,
    lastRefreshAt: Date.now(),
  };
  broadcastProxyPoolUpdate();
}

app.whenReady().then(() => {
  logFilePath = getLogPath();
  appendLog("INFO", "app ready");

  createWindow();

  // Start local proxy server early so the renderer can immediately build proxied HLS URLs.
  startLocalProxyServerFromFile({
    onBaseUrl: (url) => {
      localProxyBaseUrl = url;
      appendLog("INFO", "local proxy ready", { url });
    },
  });

  // Optional EPG auto-load (best-effort). If offline, the UI will simply show no now/next.
  const defaultEpgUrl = "https://iptv-epg.org/files/epg-us.xml.gz";
  setTimeout(() => {
    void (async () => {
      if (epgIndex) return;
      try {
        epgIndex = await loadXmltvIndexFromUrl(defaultEpgUrl);
      } catch {
        appendLog("ERROR", "failed to auto-load default EPG");
      }
    })();
  }, 1200);

  ipcMain.handle("benkhriza:refreshProxyPool", async (_event, args) => {
    const timeoutMs = typeof args?.timeoutMs === "number" ? args.timeoutMs : 6000;
    const testConcurrency = typeof args?.testConcurrency === "number" ? args.testConcurrency : 5;
    const maxCandidates = typeof args?.maxCandidates === "number" ? args.maxCandidates : 120;

    const pool = await discoverAndTestProxies({ timeoutMs, testConcurrency, maxCandidates });
    proxyPool = pool;
    setProxyPoolStore(pool);
    proxyEngineStatus = {
      state: "idle",
      usableCount: pool.filter((p) => p.status === "ok").length,
      totalCount: pool.length,
      topRttMs: pool.find((p) => typeof p.rttMs === "number")?.rttMs,
      lastRefreshAt: Date.now(),
    };
    broadcastProxyPoolUpdate();
    return pool;
  });

  ipcMain.handle("benkhriza:testStreams", async (_event, args) => {
    const timeoutMs = typeof args?.timeoutMs === "number" ? args.timeoutMs : 6000;
    const testConcurrency = typeof args?.testConcurrency === "number" ? args.testConcurrency : 5;
    const maxProxies = typeof args?.maxProxies === "number" ? args.maxProxies : 40;
    const maxStreamsPerProxy = typeof args?.maxStreamsPerProxy === "number" ? args.maxStreamsPerProxy : 2;
    const manifestUrls = Array.isArray(args?.manifestUrls) ? args.manifestUrls : [];

    const pool = await testProxiesAgainstManifests({
      manifestUrls,
      proxies: proxyPool,
      timeoutMs,
      testConcurrency,
      maxProxies,
      maxStreamsPerProxy,
    });
    proxyPool = pool;
    setProxyPoolStore(pool);
    proxyEngineStatus = {
      state: "idle",
      usableCount: pool.filter((p) => p.status === "ok").length,
      totalCount: pool.length,
      topRttMs: pool.find((p) => typeof p.rttMs === "number")?.rttMs,
      lastRefreshAt: Date.now(),
    };
    broadcastProxyPoolUpdate();
    return pool;
  });

  void runProxyRefreshCycle().catch((error) => {
    appendLog("ERROR", "initial proxy refresh failed", { error: String(error) });
  });
  scheduleNextProxyRefresh(90_000);
  setInterval(() => {
    void runStreamValidationCycle().catch((error) => {
      appendLog("ERROR", "background stream validation failed", { error: String(error) });
    });
  }, 5 * 60_000);

  ipcMain.handle("benkhriza:ping", () => {
    return "pong";
  });

  ipcMain.handle("benkhriza:getLocalProxyBaseUrl", () => {
    return localProxyBaseUrl;
  });

  ipcMain.handle("benkhriza:cacheLogo", async (_event, logoUrl: string) => {
    return cacheLogo(String(logoUrl ?? ""));
  });

  ipcMain.handle("benkhriza:loadCatalogFromDisk", async () => {
    return loadCatalogFromDisk();
  });

  ipcMain.handle("benkhriza:saveCatalogToDisk", async (_event, catalog: any) => {
    try {
      await saveCatalogToDisk(catalog);
      return true;
    } catch {
      appendLog("ERROR", "saveCatalogToDisk failed");
      return false;
    }
  });

  ipcMain.handle("benkhriza:importPlaylistFromUrl", async (_event, playlistUrlRaw: string) => {
    const playlistUrl = String(playlistUrlRaw ?? "").trim();
    if (!playlistUrl) return { ok: false, error: "Playlist URL is empty." };
    try {
      const response = await fetch(playlistUrl, {
        headers: { "user-agent": "benkhrizaIPTV/0.0.1" },
      });
      if (!response.ok) {
        return { ok: false, error: `Request failed with status ${response.status}.` };
      }
      const text = await response.text();
      if (!text || !text.includes("#EXTM3U")) {
        return { ok: false, error: "URL did not return a valid M3U playlist." };
      }
      return { ok: true, text };
    } catch (error) {
      appendLog("ERROR", "importPlaylistFromUrl failed", { error: String(error) });
      return { ok: false, error: "Could not download playlist URL." };
    }
  });

  ipcMain.handle("benkhriza:loadEpgDefault", async () => {
    const defaultEpgUrl = "https://iptv-epg.org/files/epg-us.xml.gz";
    if (epgIndex) return true;
    try {
      epgIndex = await loadXmltvIndexFromUrl(defaultEpgUrl);
      return true;
    } catch {
      appendLog("ERROR", "loadEpgDefault failed");
      return false;
    }
  });

  ipcMain.handle("benkhriza:getLogFilePath", () => {
    return logFilePath;
  });

  ipcMain.handle("benkhriza:readRecentLogs", async (_event, maxBytes: number = 12000) => {
    if (!logFilePath || !fs.existsSync(logFilePath)) return "";
    const raw = await fs.promises.readFile(logFilePath, "utf8");
    return raw.slice(-Math.max(1000, Math.min(maxBytes, 100000)));
  });

  ipcMain.handle("benkhriza:getProxyEngineStatus", () => proxyEngineStatus);

  ipcMain.handle("benkhriza:getNowNext", async (_event, tvgId: string) => {
    if (!epgIndex || !tvgId) return {};
    const { now, next } = queryNowNext(epgIndex, tvgId, Date.now());
    return {
      nowTitle: now?.title,
      nextTitle: next?.title,
    };
  });

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("window-all-closed", () => {
  if (proxyRefreshTimer) {
    clearTimeout(proxyRefreshTimer);
    proxyRefreshTimer = null;
  }
  // Keep the app running on macOS like typical apps.
  if (process.platform !== "darwin") app.quit();
});

process.on("uncaughtException", (error) => {
  appendLog("ERROR", "uncaughtException", { message: error.message, stack: error.stack });
});

process.on("unhandledRejection", (reason) => {
  appendLog("ERROR", "unhandledRejection", { reason: String(reason) });
});

