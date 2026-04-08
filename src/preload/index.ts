import { contextBridge, ipcRenderer } from "electron";

export type BenkhrizaApi = {
  ping: () => Promise<string>;
  getLocalProxyBaseUrl: () => Promise<string | null>;
  refreshProxyPool: (args: {
    timeoutMs: number;
    testConcurrency: number;
    maxCandidates: number;
  }) => Promise<ProxyEntry[]>;
  testStreams: (args: {
    timeoutMs: number;
    testConcurrency: number;
    maxProxies: number;
    maxStreamsPerProxy: number;
    manifestUrls: string[];
  }) => Promise<ProxyEntry[]>;
  onProxyPoolUpdated: (
    cb: (payload: { pool: ProxyEntry[]; status?: any }) => void,
  ) => () => void;
  loadEpgDefault: () => Promise<boolean>;
  getNowNext: (tvgId: string) => Promise<{ nowTitle?: string; nextTitle?: string }>;
  cacheLogo: (logoUrl: string) => Promise<string | null>;
  loadCatalogFromDisk: () => Promise<any[] | null>;
  saveCatalogToDisk: (catalog: any[]) => Promise<boolean>;
  importPlaylistFromUrl: (url: string) => Promise<{ ok: boolean; text?: string; error?: string }>;
  getLogFilePath: () => Promise<string | null>;
  readRecentLogs: (maxBytes?: number) => Promise<string>;
  getProxyEngineStatus: () => Promise<any>;
};

export type ProxyEntry = {
  id: string;
  proxyUrl: string;
  label: string;
  protocol: "http" | "https";
  status: "ok" | "bad";
  rttMs?: number;
  lastCheckedAt: number;
};

const api: BenkhrizaApi = {
  ping: async () => {
    return ipcRenderer.invoke("benkhriza:ping");
  },
  getLocalProxyBaseUrl: async () => {
    return ipcRenderer.invoke("benkhriza:getLocalProxyBaseUrl");
  },
  refreshProxyPool: async (args) => {
    return ipcRenderer.invoke("benkhriza:refreshProxyPool", args);
  },
  testStreams: async (args) => {
    return ipcRenderer.invoke("benkhriza:testStreams", args);
  },
  onProxyPoolUpdated: (cb) => {
    const listener = (_event: unknown, payload: { pool: ProxyEntry[]; status?: any }) => cb(payload);
    ipcRenderer.on("benkhriza:proxyPoolUpdated", listener);
    return () => {
      ipcRenderer.removeListener("benkhriza:proxyPoolUpdated", listener);
    };
  },
  loadEpgDefault: async () => {
    return ipcRenderer.invoke("benkhriza:loadEpgDefault");
  },
  getNowNext: async (tvgId: string) => {
    return ipcRenderer.invoke("benkhriza:getNowNext", tvgId);
  },
  cacheLogo: async (logoUrl) => {
    return ipcRenderer.invoke("benkhriza:cacheLogo", logoUrl);
  },
  loadCatalogFromDisk: async () => {
    return ipcRenderer.invoke("benkhriza:loadCatalogFromDisk");
  },
  saveCatalogToDisk: async (catalog) => {
    return ipcRenderer.invoke("benkhriza:saveCatalogToDisk", catalog);
  },
  importPlaylistFromUrl: async (url: string) => {
    return ipcRenderer.invoke("benkhriza:importPlaylistFromUrl", url);
  },
  getLogFilePath: async () => {
    return ipcRenderer.invoke("benkhriza:getLogFilePath");
  },
  readRecentLogs: async (maxBytes?: number) => {
    return ipcRenderer.invoke("benkhriza:readRecentLogs", maxBytes);
  },
  getProxyEngineStatus: async () => {
    return ipcRenderer.invoke("benkhriza:getProxyEngineStatus");
  },
};

contextBridge.exposeInMainWorld("benkhriza", api);

