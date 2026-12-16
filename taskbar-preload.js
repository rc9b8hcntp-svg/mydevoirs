const { contextBridge, ipcRenderer } = require('electron');

// La barre de boutons n'a accès qu'à ces quelques actions
contextBridge.exposeInMainWorld('taskbarAPI', {
  labels: () => ipcRenderer.invoke('taskbar:labels'),
  click: (action) => ipcRenderer.invoke('taskbar:click', action),
  onRefresh: (cb) => ipcRenderer.on('taskbar:refresh', () => cb()),
});
