const { contextBridge, ipcRenderer } = require('electron');
const sync = op => (...args) => {
  const r = ipcRenderer.sendSync('fs', op, args);
  if (r.error) throw Error(r.error);
  return r.value;
};
const later = op => (...args) => ipcRenderer.invoke('fs-async', op, args);

// Mesmo nome que o app já usava, agora ligado ao Windows
contextBridge.exposeInMainWorld('WebToApkFS', {
  isAvailable: () => true,
  hasAccess: sync('hasAccess'), list: sync('list'), readText: sync('readText'),
  readChunk: sync('readChunk'), writeText: sync('writeText'), mkdir: sync('mkdir'), rename: sync('rename'),
  requestAccess: later('requestAccess'), copyFile: later('copyFile'),
  moveFile: later('moveFile'), delete: later('delete')
});
