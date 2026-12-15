// Descobre apps/jogos instalados (atalhos do Menu Iniciar e da Área de Trabalho). A IA só abre o que está nessa lista.
const fs = require('fs'), path = require('path');
const URL_OK = /^(steam:\/\/|com\.epicgames\.launcher:\/\/|roblox-player:|roblox-studio:)/i;
const SKIP = /desinstal|uninstall|readme|leia-?me|license|licen[cç]a|manual|help|ajuda/i;

function scan(dirs, depth = 3) {
  const found = new Map();
  const walk = (dir, d) => {
    let items; try { items = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const it of items) {
      const full = path.join(dir, it.name);
      if (it.isDirectory()) { if (d > 0) walk(full, d - 1); continue; }
      const ext = path.extname(it.name).toLowerCase();
      if (ext !== '.lnk' && ext !== '.url') continue;
      const name = path.basename(it.name, ext);
      if (SKIP.test(name) || found.has(name.toLowerCase())) continue;
      if (ext === '.url') {
        let m; try { m = /^URL=(.+)$/mi.exec(fs.readFileSync(full, 'utf8')); } catch {}
        if (!m || !URL_OK.test(m[1].trim())) continue;   // só jogos de Steam/Epic/Roblox
      }
      found.set(name.toLowerCase(), { name, file: full });
    }
  };
  dirs.filter(Boolean).forEach(x => walk(x, depth));
  return [...found.values()].sort((a, b) => a.name.localeCompare(b.name));
}
function pick(list, query) {
  const q = String(query || '').trim().toLowerCase();
  if (!q) return { error: 'Informe o nome.' };
  const exact = list.filter(x => x.name.toLowerCase() === q);
  const hits = exact.length ? exact : list.filter(x => x.name.toLowerCase().includes(q));
  if (hits.length === 1) return { item: hits[0] };
  return { error: hits.length ? 'Vários encontrados, qual deles? ' + hits.slice(0, 15).map(x => x.name).join(', ') : 'Não encontrei "' + query + '". Use launchable_apps para ver a lista.' };
}
module.exports = { scan, pick, URL_OK };
