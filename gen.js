// Geração grátis de imagem (Pollinations, sem chave) e de vídeo (CogVideoX-Flash da Zhipu/BigModel, chave grátis).
const fs = require('fs'), path = require('path');
const IMG = 'https://image.pollinations.ai/prompt/';
const ZHIPU = 'https://open.bigmodel.cn/api/paas/v4';
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function request(url, opts, ms) {
  try { return await fetch(url, { ...opts, signal: AbortSignal.timeout(ms) }); }
  catch (e) { throw Error(e.name === 'TimeoutError' ? 'O serviço demorou demais para responder. Tente de novo.' : 'Sem conexão com o serviço: ' + ((e.cause && e.cause.code) || e.message)); }
}
const clean = p => { const t = String(p || '').trim().slice(0, 1500); if (!t) throw Error('Descreva o que você quer gerar.'); return t; };

// Salva sem nunca sobrescrever
function save(dir, ext, buf) {
  fs.mkdirSync(dir, { recursive: true });
  const stamp = new Date().toISOString().slice(0, 19).replace(/[T:]/g, '-');
  const file = path.join(dir, stamp + '-' + Math.random().toString(36).slice(2, 6) + '.' + ext);
  fs.writeFileSync(file, buf, { flag: 'wx' });
  return file;
}

async function image({ prompt, dir, fetcher = request }) {
  const q = '?width=768&height=768&safe=nsfw&private=true&seed=' + Math.floor(Math.random() * 1e6);
  const r = await fetcher(IMG + encodeURIComponent(clean(prompt)) + q, {}, 180000);
  if (r.status === 402 || r.status === 429) throw Error('O gerador grátis só aceita uma imagem a cada ' + (Number(r.headers.get('retry-after')) || 45) + ' segundos. Espere e peça de novo.');
  const mime = String(r.headers.get('content-type') || '').split(';')[0];
  if (!r.ok || !/^image\/(jpeg|png|webp)$/.test(mime)) throw Error('O gerador de imagens falhou (HTTP ' + r.status + '). Tente de novo daqui a pouco.');
  const buf = Buffer.from(await r.arrayBuffer());
  return { file: save(dir, mime === 'image/jpeg' ? 'jpg' : mime.slice(6), buf), mime, data: buf };
}

async function video({ prompt, key, dir, fetcher = request, pollMs = 8000, maxWaitMs = 900000 }) {
  if (!key) throw Error('Para gerar vídeo, crie uma chave grátis em bigmodel.cn e cole em ⚙ > Chave de vídeo.');
  const H = { authorization: 'Bearer ' + key, 'content-type': 'application/json' };
  const json = async (url, opts) => {
    const r = await fetcher(url, opts, 60000);
    let j = {}; try { j = await r.json(); } catch {}
    if (r.status === 401) throw Error('A chave de vídeo foi recusada. Confira a chave do BigModel em ⚙.');
    if (r.status === 429) throw Error('O gerador de vídeo está ocupado ou no limite. Tente de novo em alguns minutos.');
    if (!r.ok) throw Error('O gerador de vídeo falhou: ' + ((j.error && j.error.message) || 'HTTP ' + r.status));
    return j;
  };
  const task = await json(ZHIPU + '/videos/generations', { method: 'POST', headers: H, body: JSON.stringify({ model: 'cogvideox-flash', prompt: clean(prompt) }) });
  if (!task.id) throw Error('O gerador de vídeo não aceitou o pedido.');
  const t0 = Date.now();
  let res;
  for (;;) {
    if (Date.now() - t0 > maxWaitMs) throw Error('O vídeo demorou demais (mais de 15 minutos).');
    await sleep(pollMs);
    res = await json(ZHIPU + '/async-result/' + encodeURIComponent(task.id), { headers: H });
    if (res.task_status === 'SUCCESS') break;
    if (res.task_status === 'FAIL') throw Error('O gerador não conseguiu fazer esse vídeo. Tente descrever de outro jeito.');
  }
  const url = res.video_result && res.video_result[0] && res.video_result[0].url;
  if (!url || !url.startsWith('https://')) throw Error('O vídeo ficou pronto, mas veio sem endereço para baixar.');
  const r = await fetcher(url, {}, 300000);
  if (!r.ok) throw Error('Não consegui baixar o vídeo (HTTP ' + r.status + ').');
  const buf = Buffer.from(await r.arrayBuffer());
  return { file: save(dir, 'mp4', buf), mime: 'video/mp4', data: buf };
}

module.exports = { image, video };
