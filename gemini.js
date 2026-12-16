// Envia um arquivo grande (até 500 MB) ao Google Gemini pela Files API e faz uma pergunta sobre ele.
// O arquivo é lido do disco em streaming (nunca inteiro na memória) e apagado do Google no final.
const fs = require('fs'), http = require('http'), https = require('https');
const { INLINE_AUDIO } = require('./media');

const BASE = 'https://generativelanguage.googleapis.com';
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function jfetch(url, opts, what) {
  let r;
  try { r = await fetch(url, opts); } catch (e) { throw Error('Sem conexão com o Google (' + what + '): ' + (e.cause && e.cause.code || e.message)); }
  let j = null, text = '';
  try { text = await r.text(); j = JSON.parse(text); } catch {}
  if (!r.ok) {
    const m = (j && j.error && j.error.message) || text.slice(0, 200) || ('HTTP ' + r.status);
    if (r.status === 401 || r.status === 403) throw Error('A chave da API foi recusada (' + what + '): ' + m);
    if (r.status === 429) throw Error('Limite de uso da API atingido (' + what + '). Tente de novo em alguns minutos.');
    throw Error('Erro do Google (' + what + ', HTTP ' + r.status + '): ' + m);
  }
  return { j: j || {}, headers: r.headers };
}

// Envia o corpo do arquivo em streaming para a URL de upload
function putStream(url, file, size, key) {
  return new Promise((resolve, reject) => {
    const u = new URL(url), lib = u.protocol === 'http:' ? http : https;
    const req = lib.request(u, { method: 'POST', headers: { 'Content-Length': size, 'X-Goog-Upload-Offset': '0', 'X-Goog-Upload-Command': 'upload, finalize', 'x-goog-api-key': key } }, res => {
      const parts = []; res.on('data', c => parts.push(c));
      res.on('end', () => {
        const text = Buffer.concat(parts).toString('utf8'); let j = null; try { j = JSON.parse(text); } catch {}
        if (res.statusCode >= 200 && res.statusCode < 300 && j) return resolve(j);
        reject(Error('Falha no envio do arquivo (HTTP ' + res.statusCode + '): ' + ((j && j.error && j.error.message) || text.slice(0, 200))));
      });
    });
    req.on('error', e => reject(Error('Conexão interrompida durante o envio: ' + e.message)));
    const rs = fs.createReadStream(file);
    rs.on('error', e => { req.destroy(); reject(Error('Não consegui ler o arquivo: ' + e.message)); });
    rs.pipe(req);
  });
}

// Faz a pergunta sobre o arquivo; se o Google estiver ocupado, tenta mais duas vezes
async function generate(base, mdl, H, part, question, waitMs) {
  let g;
  for (let i = 0; ; i++) {
    try {
      g = await jfetch(base + '/v1beta/models/' + mdl + ':generateContent', {
        method: 'POST', headers: { ...H, 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(180000),
        body: JSON.stringify({ contents: [{ role: 'user', parts: [part, { text: String(question || 'Descreva o conteúdo deste arquivo.') }] }] })
      }, 'analisar');
      break;
    } catch (e) {
      if (i >= 2 || !/HTTP 5\d\d|Limite de uso/.test(e.message)) throw e;
      await sleep(waitMs);
    }
  }
  const c = g.j.candidates && g.j.candidates[0];
  const text = c && c.content && c.content.parts ? c.content.parts.map(p => p.text || '').join('').trim() : '';
  if (!text) throw Error('A IA não devolveu texto' + (g.j.promptFeedback && g.j.promptFeedback.blockReason ? ' (bloqueado: ' + g.j.promptFeedback.blockReason + ')' : '') + '.');
  return text;
}

async function analyze({ file, name, mime, size, question, key, model, base = BASE, onStatus = () => {}, pollMs = 3000, maxWaitMs = 600000 }) {
  if (!key) throw Error('Configure a chave da API do Gemini (⚙) para analisar arquivos.');
  const mdl = String(model || '').replace(/^models\//, '');
  if (!/^[A-Za-z0-9._-]{1,80}$/.test(mdl)) throw Error('Nome de modelo inválido.');
  const H = { 'x-goog-api-key': key };
  // Áudio curto (como a gravação do 🎤) vai direto no pedido: mais rápido, sem a etapa de envio de arquivo
  if (/^audio\//.test(mime) && size <= INLINE_AUDIO) {
    const data = (await fs.promises.readFile(file)).toString('base64');
    onStatus('Ouvindo…');
    return generate(base, mdl, H, { inline_data: { mime_type: mime, data } }, question, pollMs);
  }
  onStatus('Enviando "' + name + '" ao Google…');
  const start = await jfetch(base + '/upload/v1beta/files', {
    method: 'POST',
    headers: { ...H, 'X-Goog-Upload-Protocol': 'resumable', 'X-Goog-Upload-Command': 'start', 'X-Goog-Upload-Header-Content-Length': String(size), 'X-Goog-Upload-Header-Content-Type': mime, 'Content-Type': 'application/json' },
    body: JSON.stringify({ file: { display_name: String(name).slice(0, 100) } })
  }, 'iniciar envio');
  const upUrl = start.headers.get('x-goog-upload-url');
  if (!upUrl) throw Error('O Google não devolveu o endereço de envio.');
  const up = await putStream(upUrl, file, size, key);
  let f = up.file || up;
  if (!f.name || !f.uri) throw Error('Resposta inesperada do Google após o envio.');
  try {
    const t0 = Date.now();
    while (f.state && f.state !== 'ACTIVE') {                       // vídeos e áudios longos são processados antes de poderem ser usados
      if (f.state === 'FAILED') throw Error('O Google não conseguiu processar esse arquivo (formato não suportado ou corrompido).');
      if (Date.now() - t0 > maxWaitMs) throw Error('O Google demorou demais para processar o arquivo.');
      onStatus('O Google está processando o arquivo…');
      await sleep(pollMs);
      f = (await jfetch(base + '/v1beta/' + f.name, { headers: H }, 'consultar processamento')).j;
    }
    onStatus('Analisando…');
    return await generate(base, mdl, H, { file_data: { mime_type: mime, file_uri: f.uri } }, question, pollMs);
  } finally {
    fetch(base + '/v1beta/' + f.name, { method: 'DELETE', headers: H }).catch(() => {});   // não deixa o arquivo guardado no Google
  }
}
module.exports = { analyze };
