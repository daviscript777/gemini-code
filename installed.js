// Programas instalados no Windows (lidos do registro) e regras para desinstalar com segurança
const PROTECTED = /^(microsoft (visual c\+\+|\.net|windows|edge|update health|gaming)|windows |\.net |nvidia|amd |intel|realtek|vulkan|directx|gemini code)/i;

function normalize(json) {
  let raw; try { raw = JSON.parse(json); } catch { return []; }
  if (raw && !Array.isArray(raw)) raw = [raw];
  const seen = new Set(), out = [];
  for (const r of raw || []) {
    const name = String(r.DisplayName || '').trim(), cmd = String(r.UninstallString || '').trim();
    if (!name || !cmd || r.SystemComponent === 1 || r.ParentKeyName || PROTECTED.test(name)) continue;  // atualizações, componentes e itens essenciais ficam de fora
    const key = name.toLowerCase() + '|' + (r.DisplayVersion || '');
    if (seen.has(key)) continue; seen.add(key);
    out.push({ name, version: r.DisplayVersion ? String(r.DisplayVersion) : '', cmd });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}
function pick(list, query) {
  const q = String(query || '').trim().toLowerCase();
  if (!q) return { error: 'Informe o nome do programa.' };
  const exact = list.filter(x => x.name.toLowerCase() === q);
  const hits = exact.length ? exact : list.filter(x => x.name.toLowerCase().includes(q));
  if (hits.length === 1) return { item: hits[0] };
  return { error: hits.length ? 'Vários encontrados, qual deles? ' + hits.slice(0, 15).map(x => x.name).join(', ') : 'Não encontrei "' + query + '" entre os programas que posso desinstalar. Use list_apps para ver a lista.' };
}
// MSI: o registro às vezes guarda "/I{GUID}" (modificar); queremos "/X{GUID}" (desinstalar)
const fixCmd = c => /msiexec/i.test(c) ? c.replace(/\/I(\s*\{)/i, '/X$1') : c;
module.exports = { normalize, pick, fixCmd, PROTECTED };
