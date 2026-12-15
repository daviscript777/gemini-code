// Regras de pastas. 'blocked' = a IA nem enxerga. 'locked' = pode entrar, mas não apagar/mover/renomear.
const path = require('path').win32;
const SYSTEM = ['windows', 'program files', 'program files (x86)', 'programdata', 'recovery', 'boot', 'efi', 'perflogs',
  '$recycle.bin', 'system volume information', '$winreagent', 'config.msi', 'windows.old', '$windows.~bt', '$windows.~ws',
  'pagefile.sys', 'hiberfil.sys', 'swapfile.sys', 'bootmgr', 'bootnxt'];
const PRIVATE = ['appdata', '.ssh'];
const KNOWN = ['desktop', 'documents', 'downloads', 'pictures', 'music', 'videos', 'onedrive'];
const parts = full => full.slice(path.parse(full).root.length).split('\\').filter(Boolean).map(s => s.toLowerCase());

function blocked(full, extra = []) {
  const p = parts(full), low = full.toLowerCase();
  if (p.length && SYSTEM.includes(p[0])) return true;
  if (p[0] === 'users' && p.slice(1, 3).some(s => PRIVATE.includes(s))) return true;
  // pastas do sistema instaladas em lugar diferente do padrão
  return extra.filter(Boolean).some(d => { const b = path.resolve(d).toLowerCase(); return low === b || low.startsWith(b + '\\'); });
}
function locked(full) {
  const p = parts(full);
  if (!p.length) return true;                                   // C:\, D:\
  if (p[0] !== 'users') return false;
  return p.length <= 3 && (p.length < 3 || KNOWN.some(k => p[2] === k || p[2].startsWith(k + ' - '))); // Users, perfil, Documentos...
}
const EXEC = /\.(exe|bat|cmd|com|scr|msi|lnk|url|ps1|vbs|hta|reg|pif)$/i;
// A IA não cria nem renomeia arquivos para tipos que o Windows executa ou usa como atalho
function badExt(p) { if (EXEC.test(String(p))) throw Error('Por segurança a IA não cria arquivos desse tipo (.exe, .bat, .lnk...).'); return p; }
module.exports = { blocked, locked, badExt };
