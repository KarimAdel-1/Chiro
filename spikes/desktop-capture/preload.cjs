const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("spike", {
  config: () => ipcRenderer.invoke("config"),
  protectionCheck: () => ipcRenderer.invoke("protection-check"),
  callAudio: (file) => ipcRenderer.invoke("call-audio", file),
  save: (name, data) => ipcRenderer.invoke("save", name, data),
  done: (results) => ipcRenderer.invoke("done", results),
});
