const { contextBridge, ipcRenderer } = require('electron');

// Expose only the preview actions, never the generic IPC transport.
contextBridge.exposeInMainWorld('jenziPreview', Object.freeze({
  open: (appId) => ipcRenderer.invoke('jenzi:preview:open', appId),
  close: () => ipcRenderer.invoke('jenzi:preview:close'),
  current: () => ipcRenderer.invoke('jenzi:preview:current'),
  returnToJenzi: () => ipcRenderer.invoke('jenzi:preview:return'),
  onClosed(callback) {
    const listener = (_event, appId) => callback(appId);
    ipcRenderer.on('jenzi:preview:closed', listener);
    return () => ipcRenderer.removeListener('jenzi:preview:closed', listener);
  },
}));
