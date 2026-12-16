// Anexos na conversa: 📎 escolher arquivos, 🎤 gravar áudio, arrastar e soltar, colar imagem.
// Carregado depois de app.js (usa $, notify, FS, cfg).
const ATT = (() => {
  const MB = 1048576, INLINE_IMAGE = 8 * MB, INLINE_AUDIO = 15 * MB, MAX_REC_S = 360;
  const ICON = { image: '🖼', audio: '🎵', video: '🎬', text: '📄', file: '📎' };
  let list = [];                       // anexos esperando o envio: {id,name,size,mime,kind,blobUrl?}
  let rec = null;                      // gravação em andamento
  let starting = false;                // esperando o Windows liberar o microfone
  let pendingRec = null;               // termina quando o áudio gravado já virou anexo
  const human = b => b >= 1073741824 ? (b / 1073741824).toFixed(1) + ' GB' : b >= MB ? (b / MB).toFixed(1) + ' MB' : b >= 1024 ? Math.round(b / 1024) + ' KB' : b + ' B';
  const fsx = () => window.WebToApkFS;
  const hasAPI = () => !!(fsx() && typeof fsx().attachPick === 'function');
  const mmss = s => Math.floor(s / 60) + ':' + String(Math.floor(s % 60)).padStart(2, '0');

  // ---------- WAV (16 kHz, mono): o formato que a IA entende em qualquer gravação ----------
  function pcmToWav(samples, rate) {
    const n = samples.length, buf = new ArrayBuffer(44 + n * 2), v = new DataView(buf);
    const str = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
    str(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); str(8, 'WAVE'); str(12, 'fmt '); v.setUint32(16, 16, true);
    v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
    str(36, 'data'); v.setUint32(40, n * 2, true);
    for (let i = 0; i < n; i++) { const s = Math.max(-1, Math.min(1, samples[i])); v.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true); }
    return buf;
  }
  async function toWav(blob) {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    try {
      const dec = await ctx.decodeAudioData(await blob.arrayBuffer());
      const RATE = 16000, off = new OfflineAudioContext(1, Math.max(1, Math.ceil(dec.duration * RATE)), RATE);
      const src = off.createBufferSource(); src.buffer = dec; src.connect(off.destination); src.start();
      const out = await off.startRendering();
      const ch = out.getChannelData(0); let peak = 0;
      for (let i = 0; i < ch.length; i += 7) { const v = Math.abs(ch[i]); if (v > peak) peak = v; }
      return { wav: pcmToWav(ch, RATE), seconds: dec.duration, peak };
    } finally { ctx.close(); }
  }

  // ---------- chips ----------
  function render() {
    const box = $('chips'); box.innerHTML = '';
    for (const a of list) {
      const c = document.createElement('span'); c.className = 'chip';
      const t = document.createElement('span'); t.textContent = (ICON[a.kind] || '📎') + ' ' + a.name + ' · ' + human(a.size); c.append(t);
      if (a.blobUrl) { const p = document.createElement('button'); p.textContent = '▶'; p.title = 'Ouvir'; p.onclick = () => { try { new Audio(a.blobUrl).play(); } catch (e) {} }; c.append(p); }
      const x = document.createElement('button'); x.textContent = '✕'; x.title = 'Remover'; x.onclick = () => remove(a.id); c.append(x);
      box.append(c);
    }
    if (rec) { const r = document.createElement('span'); r.className = 'chip rec'; r.id = 'recChip'; r.textContent = '● Gravando ' + mmss(rec.secs) + ' — toque no 🎤 para parar'; box.append(r); }
    box.hidden = !box.children.length;
    $('mic').classList.toggle('on', !!rec);
  }
  function remove(id) { const a = list.find(x => x.id === id); list = list.filter(x => x.id !== id); if (a && a.blobUrl) URL.revokeObjectURL(a.blobUrl); try { fsx().attachForget(id); } catch (e) {} render(); }
  function add(res, extra) {
    for (const r of res.rejected || []) notify('Não anexei "' + r.name + '": ' + r.reason + '.');
    for (const i of res.added || []) { if (list.length >= 10) { notify('No máximo 10 anexos por mensagem.'); break; } list.push(Object.assign({}, i, extra || {})); }
    render();
  }
  async function guard(fn) { if (!hasAPI()) return notify('Anexos só funcionam no app para Windows.'); try { await fn(); } catch (e) { notify('Falha no anexo: ' + e.message); } }

  async function pick() { await guard(async () => add(await fsx().attachPick())); }
  async function fromFiles(files) {
    await guard(async () => {
      const withPath = [], rest = [];
      for (const f of files) { const p = fsx().pathOf(f); (p ? withPath : rest).push(p || f); }
      if (withPath.length) add(await fsx().attachPaths(withPath));
      for (const f of rest) {
        if (f.size > 200 * MB) { notify('Não anexei "' + (f.name || 'arquivo') + '": colar tem limite de 200 MB (use 📎).'); continue; }
        add(await fsx().attachBlob(f.name || ('colado-' + Date.now() + '.png'), await f.arrayBuffer()));
      }
    });
  }

  // ---------- gravação de áudio ----------
  async function toggleRec() {
    if (rec) return stopRec();
    if (starting || pendingRec) return;
    if (!hasAPI()) return notify('Gravação só funciona no app para Windows.');
    let stream;
    starting = true;
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } }); }
    catch (e) { return notify(e && e.name === 'NotFoundError' ? 'Não encontrei nenhum microfone.' : 'Sem acesso ao microfone. No Windows: Configurações > Privacidade > Microfone > permitir apps da área de trabalho.'); }
    finally { starting = false; }
    const chunks = [], mr = new MediaRecorder(stream);
    rec = { mr, stream, secs: 0 };
    let done; pendingRec = new Promise(r => { done = r; });
    const finish = ok => { pendingRec = null; done(ok); $('in').focus(); };
    mr.ondataavailable = e => { if (e.data && e.data.size) chunks.push(e.data); };
    mr.onstop = async () => {
      clearInterval(rec.timer); stream.getTracks().forEach(t => t.stop());
      const secs = rec.secs; rec = null; render();
      let ok = false;
      if (!chunks.length || secs < 1) { notify('Gravação muito curta.'); return finish(ok); }
      try {
        notify('Preparando o áudio…');
        const { wav, seconds, peak } = await toWav(new Blob(chunks));
        if (peak < 0.01) return notify('A gravação saiu muda. Confira o microfone padrão do Windows (Configurações > Sistema > Som > Entrada) e se ele não está sem som.');
        const name = 'voz-' + new Date().toTimeString().slice(0, 8).replace(/:/g, '-') + '.wav';
        const res = await fsx().attachBlob(name, wav);
        const url = URL.createObjectURL(new Blob([wav], { type: 'audio/wav' }));
        add(res, { blobUrl: url });
        ok = (res.added || []).length > 0;
        if (!(res.added || []).length) URL.revokeObjectURL(url);
        else notify('Áudio de ' + mmss(seconds) + ' pronto. Aperte Enter para enviar.');
      } catch (e) { notify('Não consegui preparar o áudio: ' + e.message); }
      finally { finish(ok); }
    };
    mr.onerror = e => notify('Erro na gravação: ' + ((e.error && e.error.message) || 'desconhecido'));
    mr.start();
    rec.timer = setInterval(() => { rec.secs++; const c = $('recChip'); if (c) c.textContent = '● Gravando ' + mmss(rec.secs) + ' — toque no 🎤 para parar'; if (rec.secs >= MAX_REC_S) stopRec(); }, 1000);
    render();
    $('in').focus();                    // assim o Enter envia o áudio, em vez de clicar no 🎤 de novo
  }
  function stopRec() { if (rec && rec.mr.state !== 'inactive') rec.mr.stop(); }

  // ---------- envio ----------
  const TRANSCRIBE = 'Transcreva fielmente a fala deste áudio, no idioma em que foi falado. Responda SOMENTE com a transcrição, sem comentários. Se não houver fala, responda exatamente: [sem fala]';
  const inlineImage = a => a.kind === 'image' && a.size <= INLINE_IMAGE && /^image\/(png|jpeg|webp|gif)$/.test(a.mime);
  const inlineText = a => a.kind === 'text' && a.size <= 30 * 1024;
  const label = (text, media) => (text ? text + '\n' : '') + media.map(a => (ICON[a.kind] || '📎') + ' ' + a.name + ' (' + human(a.size) + ')').join('\n');

  // Texto que vai para a IA (e para o histórico) + partes binárias só desta mensagem
  async function prepare(text, media) {
    const parts = { images: [], audios: [] }, lines = [];
    for (const a of media) {
      let how;
      if (inlineImage(a)) { const r = await fsx().attachRead(a.id, INLINE_IMAGE); parts.images.push({ mime: a.mime, b64: r.b64 }); how = 'imagem enviada junto: você consegue ver'; }
      else if (a.kind === 'audio' && cfg.prov === 'gemini') {
        notify('Transcrevendo o áudio…');
        const t = String(await fsx().attachAnalyze(a.id, TRANSCRIBE, cfg.key, cfg.model)).trim();
        if (!t || /^\[sem fala\]/i.test(t)) throw Error('Não ouvi nenhuma fala em "' + a.name + '". Confira o microfone e grave de novo.');
        say('🎤 Entendi: ' + t, false, 'diag');
        lines.push('--- transcrição do áudio ' + a.name + ' ---\n' + t + '\n--- fim ---'); how = 'já transcrito abaixo (é o que o usuário falou)';
      }
      else if (a.kind === 'audio') how = 'NÃO dá para ouvir com este provedor (só o Google Gemini ouve áudio). Avise o usuário';
      else if (inlineText(a)) { const r = await fsx().attachText(a.id); lines.push('--- conteúdo de ' + a.name + ' ---\n' + r.text + '\n--- fim ---'); how = 'texto incluído abaixo'; }
      else how = 'NÃO veio junto' + (a.kind === 'video' || a.kind === 'image' || a.mime === 'application/pdf' ? ': use analyze_media com este id para ouvir/ver' : ': use save_attachment para guardar numa pasta') ;
      lines.unshift('- id=' + a.id + ' | ' + a.name + ' | ' + a.kind + ' | ' + human(a.size) + ' | ' + how);
    }
    const heads = lines.filter(l => l.startsWith('- id=')), bodies = lines.filter(l => !l.startsWith('- id='));
    const base = text || (media.some(a => a.kind === 'audio') && !media.some(a => a.kind !== 'audio') ? '(mensagem de voz: ouça o áudio e responda ou execute o que foi pedido)' : '(segue o anexo)');
    return { text: base + '\n\n[Anexos desta mensagem]\n' + heads.join('\n') + (bodies.length ? '\n' + bodies.join('\n') : ''), parts: (parts.images.length || parts.audios.length) ? parts : null };
  }
  // Coloca imagens/áudios só na mensagem do usuário desta rodada (o histórico salvo fica só com texto)
  function mapOpenAI(h, idx, p) {
    if (!p) return h;
    return h.map((m, i) => i !== idx ? m : { role: 'user', content: [{ type: 'text', text: m.content }]
      .concat(p.images.map(x => ({ type: 'image_url', image_url: { url: 'data:' + x.mime + ';base64,' + x.b64 } })))
      .concat(p.audios.map(x => ({ type: 'input_audio', input_audio: { data: x.b64, format: x.format } }))) });
  }
  function mapClaude(h, idx, p) {
    if (!p || !p.images.length) return h;
    return h.map((m, i) => i !== idx ? m : { role: 'user', content: [{ type: 'text', text: m.content }].concat(p.images.map(x => ({ type: 'image', source: { type: 'base64', media_type: x.mime, data: x.b64 } }))) });
  }

  // ---------- ligações com a tela ----------
  $('attach').onclick = pick;
  $('mic').onclick = toggleRec;
  let dragDepth = 0;
  const over = on => document.body.classList.toggle('dropping', on);
  document.addEventListener('dragenter', e => { if (e.dataTransfer && [...e.dataTransfer.types].includes('Files')) { dragDepth++; over(true); e.preventDefault(); } });
  document.addEventListener('dragover', e => { if (e.dataTransfer && [...e.dataTransfer.types].includes('Files')) e.preventDefault(); });
  document.addEventListener('dragleave', () => { dragDepth = Math.max(0, dragDepth - 1); if (!dragDepth) over(false); });
  document.addEventListener('drop', e => { e.preventDefault(); dragDepth = 0; over(false); const f = [...(e.dataTransfer && e.dataTransfer.files || [])]; if (f.length) fromFiles(f); });
  $('in').addEventListener('paste', e => { const f = [...(e.clipboardData && e.clipboardData.files || [])]; if (f.length) { e.preventDefault(); fromFiles(f); } });

  return {
    pending: () => list.slice(), label, prepare, mapOpenAI, mapClaude, pcmToWav,
    clear(sent) { const ids = new Set(sent.map(a => a.id)); for (const a of list) if (ids.has(a.id) && a.blobUrl) URL.revokeObjectURL(a.blobUrl); list = list.filter(a => !ids.has(a.id)); render(); },
    recording: () => !!pendingRec,
    finishRecording() { const p = pendingRec; stopRec(); return p; }
  };
})();
