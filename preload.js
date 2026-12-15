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
  home: sync('home')(),
  hasAccess: sync('hasAccess'), list: sync('list'), readText: sync('readText'),
  readChunk: sync('readChunk'), writeText: sync('writeText'), mkdir: sync('mkdir'), rename: sync('rename'),
  copyFile: later('copyFile'),
  moveFile: later('moveFile'), openStudio: later('openStudio'), listInstallable: later('listInstallable'), installApp: later('installApp'), studioStatus: later('studioStatus'), studioCall: later('studioCall'), studioInstall: later('studioInstall'), openUrl: later('openUrl'), listLaunchable: later('listLaunchable'), listInstalled: later('listInstalled'), uninstallApp: later('uninstallApp'), openApp: later('openApp'), delete: later('delete')
});
