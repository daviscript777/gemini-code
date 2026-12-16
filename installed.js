// Programas instalados no Windows (lidos do registro) e regras para desinstalar com segurança
const PROTECTED = /^(microsoft (visual c\+\+|\.net|windows|edge|update health|gaming)|windows |\.net |nvidia|amd |intel|realtek|vulkan|directx|gemini code)/i;

function normalize(json) {
  let raw; try { raw = JSON.parse(json); } catch { return []; }
  if (raw && !Array.isArray(raw)) raw = [raw];
  const seen = new Set(), out = [];
  for (const r of raw || []) {
    const name = String(r.DisplayName || '').trim(), quiet = String(r.QuietUninstallString || '').trim(), cmd = String(r.UninstallString || '').trim() || quiet;
    if (!name || !cmd || r.SystemComponent === 1 || r.ParentKeyName || PROTECTED.test(name)) continue;  // atualizações, componentes e itens essenciais ficam de fora
    const key = name.toLowerCase() + '|' + (r.DisplayVersion || '');
    if (seen.has(key)) continue; seen.add(key);
    out.push({ name, version: r.DisplayVersion ? String(r.DisplayVersion) : '', cmd, quiet, scope: /HKEY_LOCAL_MACHINE/i.test(String(r.PSPath || '')) ? 'machine' : 'user' });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}
// minúsculas, sem acentos, sem pontuação de aspas/asteriscos e com espaços simples
const norm = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[*_`"'“”]/g, '').replace(/\s+/g, ' ').trim().toLowerCase();
function pick(list, query) {
  const q = norm(query);
  if (!q) return { error: 'Informe o nome do programa.' };
  const full = x => norm(x.name + ' ' + x.version);   // aceita "OBS Studio" e "OBS Studio 33.0.1"
  const exact = list.filter(x => norm(x.name) === q || full(x) === q);
  let hits = exact.length ? exact : list.filter(x => norm(x.name).includes(q) || full(x).includes(q));
  if (!hits.length) hits = list.filter(x => q.includes(norm(x.name)));   // a IA mandou mais texto que o nome (ex.: "OBS Studio 33.0.1 (64-bit)")
  if (hits.length > 1 && new Set(hits.map(x => norm(x.name))).size === 1) hits = [hits[0]];  // mesmo programa listado duas vezes
  if (hits.length === 1) return { item: hits[0] };
  return { error: hits.length ? 'Vários encontrados, qual deles? ' + hits.slice(0, 15).map(x => x.name).join(', ') : 'Não encontrei "' + query + '" entre os programas que posso desinstalar. Use list_apps para ver a lista.' };
}
// Apps empacotados (MSIX/Loja), que não aparecem no registro. Só os que não são da Microsoft nem do sistema.
function normalizeAppx(json) {
  let raw; try { raw = JSON.parse(json); } catch { return []; }
  if (raw && !Array.isArray(raw)) raw = [raw];
  const out = [];
  for (const r of raw || []) {
    const name = String(r.Name || '').trim(), full = String(r.PackageFullName || '').trim();
    if (!name || !/^[A-Za-z0-9._~-]+$/.test(full) || PROTECTED.test(name) || /^(microsoft|windows|nvidia|realtek|intel|amd)\b/i.test(name)) continue;
    out.push({ name, version: r.Version ? String(r.Version) : '', cmd: 'appx', appx: full, quiet: '', scope: 'user' });
  }
  return out;
}
// MSI: o registro às vezes guarda "/I{GUID}" (modificar); queremos "/X{GUID}" (desinstalar)
const fixCmd = c => /msiexec/i.test(c) ? c.replace(/\/I(\s*\{)/i, '/X$1') : c;

function split(cmd) {
  cmd = cmd.trim();
  const m = /^"([^"]+)"\s*(.*)$/.exec(cmd) || /^(.+?\.exe)\b\s*(.*)$/i.exec(cmd);
  return m ? { exe: m[1], args: m[2].trim() } : { exe: cmd, args: '' };
}
// Monta o comando de desinstalação automática (sem janelas) quando o tipo de desinstalador é conhecido
function plan(it) {
  if (it.appx) return { exe: 'powershell.exe', args: '-NoProfile -NonInteractive -Command "Remove-AppxPackage -Package \'' + it.appx + '\'"', silent: true, machine: false };
  const machine = it.scope === 'machine';
  if (it.quiet) return { ...split(fixCmd(it.quiet)), silent: true, machine };
  const s = split(fixCmd(it.cmd)), base = s.exe.toLowerCase().split(/[\\/]/).pop();
  let add = '';
  if (base === 'msiexec.exe') add = (/\/q/i.test(s.args) ? '' : ' /qn') + (/\/norestart/i.test(s.args) ? '' : ' /norestart');
  else if (/^unins\d*\.exe$/.test(base)) add = ' /VERYSILENT /SUPPRESSMSGBOXES /NORESTART';          // Inno Setup
  else if (/^(uninstall|uninst|uninstaller)\.exe$/.test(base) && !/\/s\b/i.test(s.args)) add = ' /S';   // NSIS (ex.: OBS Studio)
  else if (base === 'update.exe' && /--uninstall/.test(s.args) && !/\s-s\b/.test(s.args)) add = ' -s'; // Squirrel (ex.: Discord)
  return { exe: s.exe, args: (s.args + add).trim(), silent: !!add, machine };
}
module.exports = { normalize, normalizeAppx, pick, fixCmd, plan, PROTECTED };
