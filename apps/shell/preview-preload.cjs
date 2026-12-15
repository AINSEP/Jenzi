const { contextBridge, ipcRenderer, webUtils } = require('electron');

// Expose only the preview actions, never the generic IPC transport.
contextBridge.exposeInMainWorld('jenziPreview', Object.freeze({
  open: (appId) => ipcRenderer.invoke('jenzi:preview:open', appId),
  close: () => ipcRenderer.invoke('jenzi:preview:close'),
  current: () => ipcRenderer.invoke('jenzi:preview:current'),
  returnToJenzi: () => ipcRenderer.invoke('jenzi:preview:return'),
  capture: (rect) => ipcRenderer.invoke('jenzi:preview:capture', rect),
  capturePhone: (appId, html, screen) => ipcRenderer.invoke('jenzi:preview:capture-phone', appId, html, screen),
  onClosed(callback) {
    const listener = (_event, appId) => callback(appId);
    ipcRenderer.on('jenzi:preview:closed', listener);
    return () => ipcRenderer.removeListener('jenzi:preview:closed', listener);
  },
}));

// Jini's folder drop hook can only recover a native OS path in the desktop shell.
contextBridge.exposeInMainWorld('jenziFiles', Object.freeze({
  getPathForFile: (file) => webUtils.getPathForFile(file),
}));
