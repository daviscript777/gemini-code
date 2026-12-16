// Tipos de arquivo dos anexos e limites.
const path = require('path');

const MAX_BYTES = 500 * 1024 * 1024;       // limite por arquivo
const MAX_BLOB = 200 * 1024 * 1024;        // colar/gravar (passa pela memória)
const INLINE_IMAGE = 8 * 1024 * 1024;      // imagem enviada junto com a mensagem
const INLINE_AUDIO = 15 * 1024 * 1024;     // áudio (mp3/wav) enviado junto com a mensagem
const INLINE_TEXT = 30 * 1024;             // texto colado direto na conversa

const MIME = {
  // áudio
  mp3: 'audio/mp3', wav: 'audio/wav', aac: 'audio/aac', ogg: 'audio/ogg', oga: 'audio/ogg', opus: 'audio/ogg', flac: 'audio/flac', m4a: 'audio/mp4', aiff: 'audio/aiff', aif: 'audio/aiff', wma: 'audio/x-ms-wma', weba: 'audio/webm',
  // vídeo
  mp4: 'video/mp4', mov: 'video/quicktime', avi: 'video/x-msvideo', webm: 'video/webm', mkv: 'video/x-matroska', mpeg: 'video/mpeg', mpg: 'video/mpeg', wmv: 'video/x-ms-wmv', flv: 'video/x-flv', '3gp': 'video/3gpp', m4v: 'video/mp4',
  // imagem
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', heic: 'image/heic', heif: 'image/heif', bmp: 'image/bmp', svg: 'image/svg+xml',
  // documentos
  pdf: 'application/pdf', txt: 'text/plain', md: 'text/markdown', csv: 'text/csv', json: 'application/json', html: 'text/html', htm: 'text/html', xml: 'text/xml', js: 'text/javascript', py: 'text/x-python', css: 'text/css', log: 'text/plain', lua: 'text/plain', luau: 'text/plain',
  zip: 'application/zip', rar: 'application/vnd.rar', '7z': 'application/x-7z-compressed',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation'
};
const ext = name => path.extname(String(name || '')).slice(1).toLowerCase();
const mimeOf = name => MIME[ext(name)] || 'application/octet-stream';
const kindOf = mime => /^image\//.test(mime) ? 'image' : /^audio\//.test(mime) ? 'audio' : /^video\//.test(mime) ? 'video' : /^(text\/|application\/json)/.test(mime) ? 'text' : 'file';

// O que o Gemini aceita na Files API (o resto a IA só consegue guardar/mover)
const GEMINI_OK = /^(audio\/(mp3|wav|aac|ogg|flac|aiff|mp4|webm)|video\/(mp4|quicktime|x-msvideo|webm|mpeg|x-ms-wmv|x-flv|3gpp|x-matroska)|image\/(png|jpeg|webp|heic|heif|gif)|application\/pdf|text\/.+|application\/json)$/;
const geminiCan = mime => GEMINI_OK.test(mime);

// Nome seguro para gravar em disco (sem caminho, sem caracteres do Windows)
const safeName = n => (String(n || 'arquivo').split(/[\\/]/).pop().replace(/[<>:"|?*\u0000-\u001f]/g, '_').replace(/^\.+/, '').slice(0, 120)) || 'arquivo';
const human = b => b >= 1073741824 ? (b / 1073741824).toFixed(1) + ' GB' : b >= 1048576 ? (b / 1048576).toFixed(1) + ' MB' : b >= 1024 ? Math.round(b / 1024) + ' KB' : b + ' B';

module.exports = { MAX_BYTES, MAX_BLOB, INLINE_IMAGE, INLINE_AUDIO, INLINE_TEXT, mimeOf, kindOf, geminiCan, safeName, human };
