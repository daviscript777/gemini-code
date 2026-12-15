// Ponte entre o Gemini Code e o Roblox Studio aberto.
// O app abre um servidor HTTP SÓ em 127.0.0.1. O plugin Lua dentro do Studio (GeminiCodeBridge.lua)
// fica perguntando "tem comando?" (long-poll), executa e devolve o resultado.
// Segurança: só aceita Host local e exige o token secreto (gravado no plugin ao instalar).
const http = require('http'), crypto = require('crypto'), fs = require('fs'), path = require('path');

const PORT = 34872;
const HOLD_MS = 15000;          // quanto tempo o /poll espera por um comando antes de responder 204
const ALIVE_MS = 25000;         // sem sinal do plugin por esse tempo = desconectado

function createBridge({ tokenFile, port = PORT }) {
  let token;
  try { token = fs.readFileSync(tokenFile, 'utf8').trim(); } catch {}
  if (!/^[a-f0-9]{48}$/.test(token || '')) {
    token = crypto.randomBytes(24).toString('hex');
    fs.mkdirSync(path.dirname(tokenFile), { recursive: true });
    fs.writeFileSync(tokenFile, token, 'utf8');
  }

  const queue = [];             // comandos esperando o plugin buscar
  const pending = new Map();    // id -> { resolve, reject, timer }
  let poller = null;            // resposta HTTP do /poll que está esperando
  let pollTimer = null;
  let lastSeen = 0, nextId = 1, server = null, error = null;

  const release = code => {     // responde ao poll que está esperando (sem comando)
    if (!poller) return;
    clearTimeout(pollTimer);
    const r = poller; poller = null;
    try { r.writeHead(code); r.end(); } catch {}
    lastSeen = Date.now();
  };
  const dispatch = () => {
    if (!poller || !queue.length) return;
    const cmd = queue.shift();
    clearTimeout(pollTimer);
    const r = poller; poller = null;
    try { r.writeHead(200, { 'content-type': 'application/json' }); r.end(JSON.stringify(cmd)); }
    catch { queue.unshift(cmd); }
    lastSeen = Date.now();
  };

  const body = (req, max = 2e6) => new Promise((res, rej) => {
    let n = 0; const parts = [];
    req.on('data', c => { n += c.length; if (n > max) { rej(Error('corpo grande demais')); req.destroy(); } else parts.push(c); });
    req.on('end', () => res(Buffer.concat(parts).toString('utf8')));
    req.on('error', rej);
  });

  const handler = async (req, res) => {
    const host = String(req.headers.host || '').toLowerCase();
    if (host !== '127.0.0.1:' + port && host !== 'localhost:' + port) { res.writeHead(403); return res.end(); }   // anti DNS-rebinding
    if (req.headers['x-gc-token'] !== token) { res.writeHead(401); return res.end(); }
    lastSeen = Date.now();
    const url = (req.url || '').split('?')[0];
    try {
      if (req.method === 'GET' && url === '/poll') {
        release(204);                                  // só um plugin por vez
        poller = res;
        res.on('close', () => { if (poller === res) { clearTimeout(pollTimer); poller = null; } });
        pollTimer = setTimeout(() => release(204), HOLD_MS);
        return dispatch();
      }
      if (req.method === 'POST' && url === '/result') {
        const j = JSON.parse(await body(req));
        const p = pending.get(j.id);
        if (p) {
          pending.delete(j.id); clearTimeout(p.timer);
          if (j.ok) p.resolve(String(j.output == null ? '' : j.output));
          else p.reject(Error(String(j.output || 'erro desconhecido no Studio')));
        }
        res.writeHead(200); return res.end('ok');
      }
      res.writeHead(404); res.end();
    } catch { try { res.writeHead(400); res.end(); } catch {} }
  };

  return {
    token, port,
    start() {
      return new Promise(resolve => {
        server = http.createServer(handler);
        server.on('error', e => { error = e.code === 'EADDRINUSE' ? 'A porta ' + port + ' já está em uso (outro Gemini Code aberto?).' : e.message; resolve(false); });
        server.listen(port, '127.0.0.1', () => { error = null; resolve(true); });
      });
    },
    stop() {
      for (const p of pending.values()) { clearTimeout(p.timer); p.reject(Error('Ponte encerrada.')); }
      pending.clear(); release(204);
      if (server) server.close();
    },
    connected: () => Date.now() - lastSeen < ALIVE_MS,
    error: () => error,
    // Envia um comando ao plugin e espera o resultado (texto).
    call(kind, args = {}, timeoutMs = 120000) {
      if (error) return Promise.reject(Error('A ponte com o Studio não iniciou: ' + error));
      if (Date.now() - lastSeen >= ALIVE_MS) return Promise.reject(Error('O Roblox Studio não está conectado ao Gemini Code.'));
      const id = nextId++;
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => { pending.delete(id); const i = queue.findIndex(c => c.id === id); if (i >= 0) queue.splice(i, 1); reject(Error('O Studio não respondeu a tempo (' + Math.round(timeoutMs / 1000) + 's). Ele pode ainda estar processando: confira o mapa antes de repetir.')); }, timeoutMs);
        pending.set(id, { resolve, reject, timer });
        queue.push({ id, kind, args });
        dispatch();
      });
    },
    // Código Lua do plugin com porta e token preenchidos
    pluginSource(templateFile) {
      return fs.readFileSync(templateFile, 'utf8').replace(/__PORT__/g, String(port)).replace(/__TOKEN__/g, token);
    }
  };
}
module.exports = { createBridge, PORT };
