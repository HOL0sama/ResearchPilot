const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("desktop", {
  setTheme: (choice) => ipcRenderer.invoke("appearance", choice),
  chooseSource: (kind) => ipcRenderer.invoke("choose-source", kind),
  exportProject: (id, ext, name) =>
    ipcRenderer.invoke("export-project", id, ext, name),
});
