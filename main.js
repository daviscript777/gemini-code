const { app, BrowserWindow, ipcMain, shell, dialog, session } = require('electron');
const fs = require('fs');
const path = require('path');

let win;
const { blocked, locked, badExt } = require('./guard');
const launcher = require('./launcher');
const installed = require('./installed');
const { createBridge } = require('./studio');
const catalog = require('./catalog');
const media = require('./media');
const gemini = require('./gemini');
const gen = require('./gen');
const crypto = require('crypto');
let bridge = null;   // ponte com o Roblox Studio (criada quando o app abre)
const { execFile, spawn } = require('child_process');
const os = require('os');
const EXTRA = ['SystemRoot', 'ProgramFiles', 'ProgramFiles(x86)', 'ProgramData', 'APPDATA', 'LOCALAPPDATA'].map(k => process.env[k]);
const apps_dirs = () => { const h = os.homedir(), pd = process.env.ProgramData, ad = process.env.APPDATA, pub = process.env.PUBLIC;
  return [pd && path.join(pd, 'Microsoft/Windows/Start Menu/Programs'), ad && path.join(ad, 'Microsoft/Windows/Start Menu/Programs'),
    path.join(h, 'Desktop'), path.join(h, 'OneDrive/Desktop'), pub && path.join(pub, 'Desktop')]; };
const PS = "[Console]::OutputEncoding=[Text.Encoding]::UTF8; $k='\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*'; Get-ItemProperty ('HKLM:'+$k),('HKLM:\\SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*'),('HKCU:'+$k) -ErrorAction SilentlyContinue | Where-Object {$_.DisplayName} | Select-Object DisplayName,DisplayVersion,UninstallString,SystemComponent,ParentKeyName,QuietUninstallString,PSPath | ConvertTo-Json -Compress";
const PS_APPX = "[Console]::OutputEncoding=[Text.Encoding]::UTF8; Get-AppxPackage | Where-Object { -not $_.IsFramework -and -not $_.NonRemovable -and $_.SignatureKind -ne 'System' -and $_.Publisher -notmatch 'Microsoft' } | Select-Object Name,PackageFullName,Version | ConvertTo-Json -Compress";
const psRun = (cmd, ms = 30000) => new Promise(res => execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', cmd], { maxBuffer: 16e6, windowsHide: true, timeout: ms }, (err, out) => res(err ? null : out)));
const readInstalled = async () => {
  const reg = await psRun(PS);
  if (reg === null) throw Error('Não consegui ler a lista de programas instalados.');
  const apx = await psRun(PS_APPX);                       // se falhar, só ficam os programas do registro
  const all = installed.normalize(reg).concat(apx ? installed.normalizeAppx(apx) : []);
  return all.sort((a, b) => a.name.localeCompare(b.name));
};

// ---- winget (no Windows 10 antigo ele pode não existir: o app instala sozinho, com confirmação) ----
const runQuiet = (exe, args, ms = 30000) => new Promise(res => execFile(exe, args, { windowsHide: true, timeout: ms, encoding: 'utf8' }, err => res(!err)));
const wingetPaths = () => ['winget', process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Microsoft', 'WindowsApps', 'winget.exe')].filter(Boolean);
async function findWinget() { for (const p of wingetPaths()) if (await runQuiet(p, ['--version'])) return p; return null; }
const WINGET_PS = [
  "$ErrorActionPreference='Stop'; [Net.ServicePointManager]::SecurityProtocol=[Net.SecurityProtocolType]::Tls12; $ProgressPreference='SilentlyContinue'",
  "$d=Join-Path $env:TEMP 'gc-winget'; New-Item -ItemType Directory -Force $d | Out-Null",
  "$base='https://github.com/microsoft/winget-cli/releases/latest/download/'",
  "Invoke-WebRequest ($base+'DesktopAppInstaller_Dependencies.zip') -OutFile (Join-Path $d 'deps.zip') -UseBasicParsing",
  "Invoke-WebRequest ($base+'Microsoft.DesktopAppInstaller_8wekyb3d8bbwe.msixbundle') -OutFile (Join-Path $d 'winget.msixbundle') -UseBasicParsing",
  "Expand-Archive (Join-Path $d 'deps.zip') (Join-Path $d 'deps') -Force",
  "Get-ChildItem (Join-Path $d 'deps\\x64') -Filter *.appx | ForEach-Object { Add-AppxPackage $_.FullName -ErrorAction SilentlyContinue }",
  "Add-AppxPackage (Join-Path $d 'winget.msixbundle')"
].join('; ');
async function ensureWinget() {
  let w = await findWinget();
  if (w) return w;
  const r = await dialog.showMessageBox(win, { type: 'question', buttons: ['Instalar o winget', 'Cancelar'], defaultId: 1, cancelId: 1,
    title: 'Instalador do Windows', message: 'Este computador ainda não tem o winget (instalador oficial da Microsoft).',
    detail: 'Para instalar apps, o Gemini Code pode instalar o winget agora: baixa o pacote oficial do GitHub da Microsoft (github.com/microsoft/winget-cli) e instala. Leva cerca de 1 a 3 minutos e precisa de internet.' });
  if (r.response !== 0) return null;
  await runQuiet('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', WINGET_PS], 600000);
  w = await findWinget();
  if (!w) throw Error('Não consegui instalar o winget automaticamente. Instale o "Instalador de Aplicativo" na Microsoft Store (ou em aka.ms/getwinget), reinicie o Gemini Code e tente de novo.');
  return w;
}

// ---- Anexos (áudio, imagem, vídeo, arquivos até 500 MB) ----
// Cada anexo ganha um id curto; a IA se refere a ele por esse id. Os arquivos ficam onde estão (só lidos), exceto
// colados/gravados, que vão para uma pasta temporária apagada depois de 1 dia.
const attachments = new Map();
const attDir = () => path.join(app.getPath('temp'), 'GeminiCode-anexos');
const attInfo = (id, a) => ({ id, name: a.name, size: a.size, mime: a.mime, kind: media.kindOf(a.mime) });
function attRegister(p, temp) {
  const name = path.basename(p);
  let st; try { st = fs.statSync(p); } catch { return { rejected: { name, reason: 'não consegui abrir o arquivo' } }; }
  if (!st.isFile()) return { rejected: { name, reason: 'não é um arquivo' } };
  if (st.size > media.MAX_BYTES) return { rejected: { name, reason: 'passa de 500 MB (' + media.human(st.size) + ')' } };
  if (st.size === 0) return { rejected: { name, reason: 'o arquivo está vazio' } };
  const id = crypto.randomBytes(3).toString('hex');
  const a = { path: p, name, size: st.size, mime: media.mimeOf(name), temp: !!temp };
  attachments.set(id, a);
  return { info: attInfo(id, a) };
}
const attGet = id => { const a = attachments.get(String(id || '').trim()); if (!a || !fs.existsSync(a.path)) throw Error('Anexo "' + id + '" não está mais disponível (o app foi reaberto ou o arquivo foi apagado). Peça ao usuário para anexar de novo.'); return a; };
const attResult = list => ({ added: list.filter(x => x.info).map(x => x.info), rejected: list.filter(x => x.rejected).map(x => x.rejected) });
function attCleanup() {
  try { for (const n of fs.readdirSync(attDir())) { const f = path.join(attDir(), n); if (Date.now() - fs.statSync(f).mtimeMs > 864e5) fs.rmSync(f, { force: true }); } } catch {}
}
const drives = () => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('').filter(l => fs.existsSync(l + ':\\'));

// Caminhos no formato C:/Users/... ; segue atalhos/junctions antes de aplicar as regras
function safe(rel = '') {
  const m = /^([A-Za-z]):(?:[\\/]+(.*))?$/.exec(String(rel));
  if (!m || (m[2] || '').includes(':')) throw Error('Use um caminho completo, como C:/Users/nome/Documents.');
  const full = path.resolve(m[1].toUpperCase() + ':\\', m[2] || '');
  let probe = full;
  while (!fs.existsSync(probe) && probe !== path.dirname(probe)) probe = path.dirname(probe);
  const real = path.join(fs.realpathSync.native(probe), path.relative(probe, full));
  if (real.startsWith('\\\\') || blocked(full, EXTRA) || blocked(real, EXTRA)) throw Error('Pasta protegida do sistema: ' + rel);
  return real;
}
const notRoot = full => { if (locked(full)) throw Error('Essa pasta é essencial: não pode ser apagada, movida nem renomeada.'); return full; };
const free = full => { if (fs.existsSync(full)) throw Error('O destino já existe.'); return full; };

const genResult = r => ({ file: r.file.replace(/\\/g, '/'), mime: r.mime, data: r.data });

const ops = {
  home: () => os.homedir().replace(/\\/g, '/'),
  hasAccess: () => true,
  list: rel => {
    if (!rel) return drives().map(l => ({ name: l + ':', isDirectory: true, length: 0 }));
    const dir = safe(rel);
    return fs.readdirSync(dir, { withFileTypes: true })
      .filter(d => !d.isSymbolicLink() && !blocked(path.join(dir, d.name), EXTRA))
      .map(d => {
        let length = 0;
        try { if (d.isFile()) length = fs.statSync(path.join(dir, d.name)).size; } catch {}
        return { name: d.name, isDirectory: d.isDirectory(), length };
      });
  },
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
  writeText: (rel, text) => { fs.writeFileSync(badExt(notRoot(safe(rel))), text, 'utf8'); return true; },
  mkdir: rel => { fs.mkdirSync(safe(rel), { recursive: true }); return true; },
  rename: (rel, name) => {
    if (!name || name === '.' || name === '..' || /[\\/:]/.test(name)) throw Error('Nome inválido.');
    badExt(name);
    const from = notRoot(safe(rel)), to = path.join(path.dirname(from), name);
    if (from.toLowerCase() !== to.toLowerCase()) free(to);
    fs.renameSync(from, to);
    return true;
  }
};

const asyncOps = {
  copyFile: async (a, b) => { await fs.promises.copyFile(safe(a), badExt(safe(b)), fs.constants.COPYFILE_EXCL); return true; },
  moveFile: async (a, b) => {
    const from = notRoot(safe(a)), to = free(badExt(safe(b)));
    try { await fs.promises.rename(from, to); }
    catch (e) {
      if (e.code !== 'EXDEV') throw e;            // outro disco: copia e depois apaga a origem
      await fs.promises.copyFile(from, to, fs.constants.COPYFILE_EXCL);
      await fs.promises.unlink(from);
    }
    return true;
  },
  // Abre o Roblox Studio (ou um lugar .rbxl/.rbxlx). A confirmação é uma janela nativa do Windows.
  openStudio: async rel => {
    let full = null;
    if (rel) {
      full = safe(rel);
      if (!/\.rbxlx?$/i.test(full) || !fs.existsSync(full) || !fs.statSync(full).isFile()) throw Error('Só abro arquivos .rbxl ou .rbxlx existentes.');
    }
    const r = await dialog.showMessageBox(win, { type: 'question', buttons: ['Abrir', 'Cancelar'], defaultId: 1, cancelId: 1,
      title: 'Roblox Studio', message: full ? 'A IA quer abrir no Roblox Studio:\n' + full : 'A IA quer abrir o Roblox Studio.' });
    if (r.response !== 0) return false;
    if (full) { const err = await shell.openPath(full); if (err) throw Error(err); }
    else await shell.openExternal('roblox-studio:1+launchmode:edit');
    return true;
  },

  // ---- Gerar imagem e vídeo (grátis). Salva em Imagens/Gemini Code e Vídeos/Gemini Code ----
  genImage: async prompt => genResult(await gen.image({ prompt, dir: path.join(app.getPath('pictures'), 'Gemini Code') })),
  genVideo: async (prompt, key) => genResult(await gen.video({ prompt, key, dir: path.join(app.getPath('videos'), 'Gemini Code') })),

  // ---- Anexos ----
  attachPick: async () => {
    const r = await dialog.showOpenDialog(win, { title: 'Anexar arquivos (até 500 MB cada)', properties: ['openFile', 'multiSelections'] });
    return attResult(r.canceled ? [] : r.filePaths.slice(0, 10).map(p => attRegister(p, false)));
  },
  attachPaths: async paths => attResult((Array.isArray(paths) ? paths : []).slice(0, 10).filter(p => typeof p === 'string' && p).map(p => attRegister(p, false))),
  attachBlob: async (name, data) => {
    const buf = Buffer.from(data);
    if (buf.length > media.MAX_BLOB) return attResult([{ rejected: { name, reason: 'grande demais para colar/gravar (use 📎)' } }]);
    fs.mkdirSync(attDir(), { recursive: true });
    const p = path.join(attDir(), crypto.randomBytes(3).toString('hex') + '-' + media.safeName(name));
    fs.writeFileSync(p, buf);
    return attResult([attRegister(p, true)]);
  },
  attachRead: async (id, maxBytes) => {
    const a = attGet(id), kind = media.kindOf(a.mime), limit = Math.min(Number(maxBytes) || media.INLINE_AUDIO, media.INLINE_AUDIO);
    if (a.size > limit) throw Error('Arquivo grande demais para ir junto com a mensagem.');
    const buf = await fs.promises.readFile(a.path);
    return { name: a.name, mime: a.mime, kind, b64: buf.toString('base64') };
  },
  attachText: async id => { const a = attGet(id); const fd = fs.openSync(a.path, 'r'); try { const b = Buffer.alloc(Math.min(a.size, media.INLINE_TEXT)); fs.readSync(fd, b, 0, b.length, 0); return { text: b.toString('utf8'), truncated: a.size > media.INLINE_TEXT }; } finally { fs.closeSync(fd); } },
  attachForget: async id => { const a = attachments.get(String(id)); if (a) { attachments.delete(String(id)); if (a.temp) fs.rm(a.path, { force: true }, () => {}); } return true; },
  // Salva uma cópia do anexo numa pasta/arquivo do computador (nunca sobrescreve, mesmas regras de segurança dos outros arquivos)
  attachSave: async (id, to) => {
    const a = attGet(id);
    let dest = safe(to);
    if (fs.existsSync(dest) && fs.statSync(dest).isDirectory()) dest = path.join(dest, media.safeName(a.name));
    badExt(dest);
    if (fs.existsSync(dest)) throw Error('O destino já existe: ' + to);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    await fs.promises.copyFile(a.path, dest, fs.constants.COPYFILE_EXCL);
    return dest.replace(/\\/g, '/');
  },
  // Pergunta algo sobre o anexo (áudio, vídeo, imagem grande, PDF, texto) usando o Gemini
  attachAnalyze: async (id, question, key, model) => {
    const a = attGet(id);
    if (!media.geminiCan(a.mime)) throw Error('A IA não consegue abrir arquivos desse tipo (' + a.mime + '). Ela lê áudio, vídeo, imagem, PDF e texto. Posso salvar o arquivo numa pasta com save_attachment.');
    return await gemini.analyze({ file: a.path, name: a.name, mime: a.mime, size: a.size, question, key, model });
  },
  // ---- Instalar apps do catálogo (catalog.js) pelo winget ----
  listInstallable: async filter => catalog.list(filter).map(x => x.name + ' (' + x.cat + ')'),
  installApp: async name => {
    const r = catalog.pick(name);
    if (r.error) throw Error(r.error);
    const it = r.item;
    const ok = await dialog.showMessageBox(win, { type: 'question', buttons: ['Instalar', 'Cancelar'], defaultId: 1, cancelId: 1,
      title: 'Instalar programa', message: 'Instalar ' + it.name + '?',
      detail: 'O Windows vai baixar direto do fabricante pelo winget (' + (it.source === 'msstore' ? 'Microsoft Store' : 'repositório oficial do winget') + ', pacote ' + it.id + ').\nO Windows pode pedir permissão de administrador. Pode levar alguns minutos.' });
    if (ok.response !== 0) return false;
    const wg = await ensureWinget();
    if (!wg) return false;
    const out = await new Promise(res => execFile(wg, catalog.args(it), { windowsHide: true, timeout: 1200000, maxBuffer: 8e6, encoding: 'utf8' }, (err, so, se) => res({ err, text: String(so || '') + String(se || '') })));
    const tail = out.text.replace(/[\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(-300);
    if (!out.err) return 'INSTALADO: ' + it.name + ' foi instalado.';
    if (out.err.code === 'ENOENT') throw Error('O winget não está disponível neste Windows. Ele vem no "Instalador de Aplicativo" da Microsoft Store (atualize-o) ou no Windows 11.');
    if (out.err.code === -1978335135 || /already installed|j[aá] est[aá] instalado/i.test(out.text)) return 'JÁ INSTALADO: ' + it.name + ' já está no computador.';
    throw Error('Não consegui instalar ' + it.name + ' (código ' + out.err.code + '). ' + tail);
  },
  // ---- Ponte com o Roblox Studio aberto ----
  studioStatus: async () => {
    const f = path.join(process.env.LOCALAPPDATA || '', 'Roblox', 'Plugins', 'GeminiCodeBridge.lua');
    return { connected: !!bridge && bridge.connected(), error: bridge ? bridge.error() : 'Ponte não iniciada.', pluginInstalled: !!process.env.LOCALAPPDATA && fs.existsSync(f) };
  },
  studioCall: async (kind, args) => {
    if (!bridge) throw Error('Ponte com o Studio não iniciada.');
    if (!/^[a-z_]{1,40}$/.test(String(kind))) throw Error('Comando inválido.');
    return await bridge.call(kind, args && typeof args === 'object' ? args : {});
  },
  // Instala (ou atualiza) o plugin no Studio. Caminho fixo, escolhido pelo app, com confirmação.
  studioInstall: async () => {
    if (!bridge || bridge.error()) throw Error('Ponte com o Studio não iniciada: ' + (bridge ? bridge.error() : ''));
    if (!process.env.LOCALAPPDATA) throw Error('Não encontrei a pasta local do Windows.');
    const dir = path.join(process.env.LOCALAPPDATA, 'Roblox', 'Plugins'), file = path.join(dir, 'GeminiCodeBridge.lua');
    const r = await dialog.showMessageBox(win, { type: 'question', buttons: ['Instalar', 'Cancelar'], defaultId: 1, cancelId: 1,
      title: 'Plugin do Roblox Studio', message: 'Instalar o plugin do Gemini Code no Roblox Studio?',
      detail: 'Será gravado o arquivo:\n' + file + '\n\nEle deixa a IA criar e editar coisas no mapa aberto (terreno, partes, scripts). Cada ação pode ser desfeita com Ctrl+Z no Studio.' });
    if (r.response !== 0) return false;
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(file, bridge.pluginSource(path.join(__dirname, 'GeminiCodeBridge.lua')), 'utf8');
    return true;
  },
  // Abre um site no navegador padrão. Só http/https, com confirmação nativa mostrando o endereço.
  openUrl: async raw => {
    let u;
    try { u = new URL(String(raw)); } catch { throw Error('Endereço inválido.'); }
    if (!/^https?:$/.test(u.protocol)) throw Error('Só abro endereços http ou https.');
    const r = await dialog.showMessageBox(win, { type: 'question', buttons: ['Abrir', 'Cancelar'], defaultId: 1, cancelId: 1,
      title: 'Abrir site', message: 'A IA quer abrir este site no navegador:\n' + u.href.slice(0, 300) });
    if (r.response !== 0) return false;
    await shell.openExternal(u.href);
    return true;
  },
  // Programas e jogos instalados (só atalhos do Menu Iniciar / Área de Trabalho)
  listLaunchable: async filter => {
    const q = String(filter || '').toLowerCase(), h = os.homedir();
    return launcher.scan(apps_dirs()).map(x => x.name).filter(n => n.toLowerCase().includes(q)).slice(0, 300);
  },
  openApp: async name => {
    const r = launcher.pick(launcher.scan(apps_dirs()), name);
    if (r.error) throw Error(r.error);
    const ok = await dialog.showMessageBox(win, { type: 'question', buttons: ['Abrir', 'Cancelar'], defaultId: 1, cancelId: 1,
      title: 'Abrir programa', message: 'A IA quer abrir: ' + r.item.name });
    if (ok.response !== 0) return false;
    const err = await shell.openPath(r.item.file);
    if (err) throw Error(err);
    return r.item.name;
  },
  // Programas instalados (sem componentes do sistema, drivers e atualizações)
  listInstalled: async filter => {
    const q = String(filter || '').toLowerCase();
    return (await readInstalled()).filter(x => x.name.toLowerCase().includes(q)).map(x => x.name + (x.version ? ' ' + x.version : '')).slice(0, 300);
  },
  // Desinstala o programa de verdade: uma confirmação aqui e o desinstalador roda sozinho (sem janelas), quando o tipo é conhecido
  uninstallApp: async name => {
    const r = installed.pick(await readInstalled(), name);
    if (r.error) throw Error(r.error);
    const p = installed.plan(r.item), label = r.item.name + (r.item.version ? ' ' + r.item.version : '');
    const ok = await dialog.showMessageBox(win, { type: 'warning', buttons: ['Desinstalar', 'Cancelar'], defaultId: 1, cancelId: 1,
      title: 'Desinstalar programa', message: 'Desinstalar ' + label + '?',
      detail: 'O programa será removido do computador.\nComando: ' + (p.exe + ' ' + p.args).trim().slice(0, 300) + (p.silent ? '' : '\nEste programa não tem modo automático: o desinstalador dele vai abrir e você conclui nele.') + (p.machine ? '\nO Windows pode pedir permissão de administrador.' : '') });
    if (ok.response !== 0) return false;
    const q = s => String(s).replace(/'/g, "''");
    const ps = "Start-Process -FilePath '" + q(p.exe) + "' " + (p.args ? "-ArgumentList '" + q(p.args) + "' " : '') + (p.machine ? '-Verb RunAs ' : '') + (p.silent ? '-Wait' : '');
    await new Promise(res => execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { windowsHide: true, timeout: 600000 }, () => res()));
    if (!p.silent) return 'ABERTO: o desinstalador de ' + label + ' abriu; o usuário precisa concluir nele.';
    for (let i = 0; i < 20; i++) {                  // confere se o programa saiu da lista (até ~1 min)
      await new Promise(r2 => setTimeout(r2, 3000));
      if (!(await readInstalled()).some(x => x.name === r.item.name)) return 'REMOVIDO: ' + label + ' foi desinstalado.';
    }
    return 'NÃO CONFIRMADO: ' + label + ' ainda aparece na lista. Pode estar terminando, ou o usuário recusou a permissão do Windows.';
  },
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
  attCleanup();
  const own = wc => !!win && wc === win.webContents;
  session.defaultSession.setPermissionRequestHandler((wc, perm, cb) => cb(own(wc) && perm === 'media'));   // só o microfone, só para a janela do app
  session.defaultSession.setPermissionCheckHandler((wc, perm) => own(wc) && perm === 'media');
  bridge = createBridge({ tokenFile: path.join(app.getPath('userData'), 'studio-token.txt') });
  bridge.start();
  win =new BrowserWindow({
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
app.on('will-quit', () => { if (bridge) bridge.stop(); });
