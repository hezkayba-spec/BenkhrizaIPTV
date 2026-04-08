import { contextBridge, ipcRenderer } from "electron";
const api = {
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
    const listener = (_event, payload) => cb(payload);
    ipcRenderer.on("benkhriza:proxyPoolUpdated", listener);
    return () => {
      ipcRenderer.removeListener("benkhriza:proxyPoolUpdated", listener);
    };
  },
  loadEpgDefault: async () => {
    return ipcRenderer.invoke("benkhriza:loadEpgDefault");
  },
  getNowNext: async (tvgId) => {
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
  importPlaylistFromUrl: async (url) => {
    return ipcRenderer.invoke("benkhriza:importPlaylistFromUrl", url);
  },
  getLogFilePath: async () => {
    return ipcRenderer.invoke("benkhriza:getLogFilePath");
  },
  readRecentLogs: async (maxBytes) => {
    return ipcRenderer.invoke("benkhriza:readRecentLogs", maxBytes);
  },
  getProxyEngineStatus: async () => {
    return ipcRenderer.invoke("benkhriza:getProxyEngineStatus");
  }
};
contextBridge.exposeInMainWorld("benkhriza", api);
