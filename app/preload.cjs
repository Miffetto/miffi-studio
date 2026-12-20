const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("studio", {
  run: (a) => ipcRenderer.invoke("run", a),
  listen: (fn) => {
    for (const key of ["compact", "pass"])
      ipcRenderer.on(key, (_, v) => fn(key, v));
  },
});
