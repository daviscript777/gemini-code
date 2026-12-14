const { app, BrowserWindow, ipcMain, dialog, shell } = require('electron');
const fs = require('fs');
const path = require('path');

let win, root = null;
const cfgFile = () => path.join(app.getPath('userData'), 'pasta.json');

const inside = (base, p) => {
  const r = path.relative(base, p);
  return r !== '..' && !r.startsWith('..' + path.sep) && !path.isAbsolute(r);
};
// Resolve um caminho relativo sem deixar sair da pasta escolhida (nem por atalho/junction)
function safe(rel = '') {
  if (!root) throw Error('Nenhuma pasta escolhida.');
  const full = path.resolve(root, rel);
  let probe = full;
  while (!fs.existsSync(probe)) probe = path.dirname(probe);
  if (!inside(root, full) || !inside(fs.realpathSync(root), fs.realpathSync(probe)))
    throw Error('Caminho fora da pasta autorizada.');
  return full;
}
const notRoot = full => { if (full === root) throw Error('Operação não permitida na pasta raiz.'); return full; };
const free = full => { if (fs.existsSync(full)) throw Error('O destino já existe.'); return full; };

const ops = {
  hasAccess: () => !!root && fs.existsSync(root),
  list: rel => fs.readdirSync(safe(rel), { withFileTypes: true }).map(d => {
    let length = 0;
    try { if (d.isFile()) length = fs.statSync(path.join(safe(rel), d.name)).size; } catch {}
    return { name: d.name, isDirectory: d.isDirectory(), length };
  }),
  readText: rel => fs.readFileSync(safe(rel), 'utf8'),
  readChunk: (rel, off, len) => {
    const fd = fs.openSync(safe(rel), 'r');
    try {
      const buf = Buffer.alloc(len);
      let n = fs.readSync(fd, buf, 0, len, off);
      // não cortar um caractere UTF-8 no meio
      if (n === len) {
        let i = n - 1;
        while (i > 0 && (buf[i] & 0xC0) === 0x80) i--;
        const size = buf[i] >= 0xF0 ? 4 : buf[i] >= 0xE0 ? 3 : buf[i] >= 0xC0 ? 2 : 1;
        if (i + size > n) n = i;
      }
      return JSON.stringify({ text: buf.toString('utf8', 0, n), next: off + n });
    } finally { fs.closeSync(fd); }
  },
  writeText: (rel, text) => { fs.writeFileSync(notRoot(safe(rel)), text, 'utf8'); return true; },
  mkdir: rel => { fs.mkdirSync(safe(rel), { recursive: true }); return true; },
  rename: (rel, name) => {
    if (!name || name === '.' || name === '..' || /[\\/:]/.test(name)) throw Error('Nome inválido.');
    const from = notRoot(safe(rel)), to = path.join(path.dirname(from), name);
    if (from.toLowerCase() !== to.toLowerCase()) free(to);
    fs.renameSync(from, to);
    return true;
  }
};

const asyncOps = {
  requestAccess: async () => {
    const r = await dialog.showOpenDialog(win, { title: 'Escolha a pasta que a IA poderá usar', properties: ['openDirectory'] });
    if (r.canceled) return { success: false };
    root = path.resolve(r.filePaths[0]);
    fs.writeFileSync(cfgFile(), JSON.stringify({ root }));
    return { success: true };
  },
  copyFile: async (a, b) => { await fs.promises.copyFile(safe(a), safe(b), fs.constants.COPYFILE_EXCL); return true; },
  moveFile: async (a, b) => { await fs.promises.rename(notRoot(safe(a)), free(safe(b))); return true; },
  // vai para a Lixeira do Windows, não apaga de vez
  delete: async rel => { await shell.trashItem(notRoot(safe(rel))); return true; }
};

const fromApp = e => e.senderFrame && e.senderFrame === win.webContents.mainFrame;
ipcMain.on('fs', (e, op, args) => {
  try {
    if (!fromApp(e) || !Object.hasOwn(ops, op)) throw Error('Operação recusada.');
    e.returnValue = { value: ops[op](...args) };
  } catch (err) { e.returnValue = { error: err.message }; }
});
ipcMain.handle('fs-async', (e, op, args) => {
  if (!fromApp(e) || !Object.hasOwn(asyncOps, op)) throw Error('Operação recusada.');
  return asyncOps[op](...args);
});

app.whenReady().then(() => {
  try { root = JSON.parse(fs.readFileSync(cfgFile(), 'utf8')).root; } catch {}
  win = new BrowserWindow({
    width: 960, height: 680, minWidth: 520, minHeight: 400,
    backgroundColor: '#000000', title: 'Gemini Code',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true }
  });
  win.removeMenu();
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', e => e.preventDefault());
  win.loadFile('index.html');
});
app.on('window-all-closed', () => app.quit());
