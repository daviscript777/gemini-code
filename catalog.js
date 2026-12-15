// Catálogo de apps que a IA pode instalar. A IA só instala o que está nesta lista (nada de endereço livre).
// A instalação é feita pelo winget, o instalador oficial do Windows: ele baixa direto do fabricante.
// Formato: [nome, id do winget, categoria, apelidos (para busca), 'msstore' quando for só da Microsoft Store]
const RAW = [
  ['OBS Studio', 'OBSProject.OBSStudio', 'Vídeo e stream', 'obs gravar tela live'],
  ['Streamlabs Desktop', 'Streamlabs.Streamlabs', 'Vídeo e stream', 'streamlabs live'],
  ['TikTok', '9NH2GPH4JZS4', 'Redes sociais', 'tik tok', 'msstore'],
  ['WhatsApp', '9NKSQGP7F2NH', 'Redes sociais', 'zap whats', 'msstore'],
  ['Discord', 'Discord.Discord', 'Redes sociais', 'voz chat'],
  ['Telegram', 'Telegram.TelegramDesktop', 'Redes sociais', ''],
  ['Zoom', 'Zoom.Zoom', 'Reuniões', 'videochamada'],
  ['Microsoft Teams', 'Microsoft.Teams', 'Reuniões', 'teams'],
  ['Slack', 'SlackTechnologies.Slack', 'Reuniões', ''],
  ['Roblox Player', 'Roblox.RobloxPlayer', 'Jogos', 'roblox jogar'],
  ['Roblox Studio', 'Roblox.RobloxStudio', 'Jogos', 'roblox criar jogos studio'],
  ['Steam', 'Valve.Steam', 'Jogos', 'valve'],
  ['Epic Games Launcher', 'EpicGames.EpicGamesLauncher', 'Jogos', 'epic fortnite'],
  ['Minecraft Launcher', 'Mojang.MinecraftLauncher', 'Jogos', 'minecraft'],
  ['Ubisoft Connect', 'Ubisoft.Connect', 'Jogos', 'ubisoft uplay'],
  ['EA app', 'ElectronicArts.EADesktop', 'Jogos', 'ea origin'],
  ['GOG Galaxy', 'GOG.Galaxy', 'Jogos', 'gog'],
  ['Battle.net', 'Blizzard.BattleNet', 'Jogos', 'blizzard battlenet'],
  ['Unity Hub', 'Unity.UnityHub', 'Criação de jogos', 'unity'],
  ['Godot Engine', 'GodotEngine.GodotEngine', 'Criação de jogos', 'godot'],
  ['Blender', 'BlenderFoundation.Blender', 'Criação de jogos', '3d modelagem'],
  ['Spotify', 'Spotify.Spotify', 'Mídia', 'música'],
  ['Netflix', '9WZDNCRFJ3TJ', 'Mídia', 'filmes séries', 'msstore'],
  ['VLC', 'VideoLAN.VLC', 'Mídia', 'player vídeo'],
  ['Audacity', 'Audacity.Audacity', 'Mídia', 'áudio editar'],
  ['HandBrake', 'HandBrake.HandBrake', 'Mídia', 'converter vídeo'],
  ['Kdenlive', 'KDE.Kdenlive', 'Mídia', 'editor de vídeo'],
  ['Google Chrome', 'Google.Chrome', 'Navegadores', 'chrome'],
  ['Mozilla Firefox', 'Mozilla.Firefox', 'Navegadores', 'firefox'],
  ['Brave', 'Brave.Brave', 'Navegadores', ''],
  ['Opera', 'Opera.Opera', 'Navegadores', ''],
  ['Mozilla Thunderbird', 'Mozilla.Thunderbird', 'Escritório', 'email e-mail'],
  ['LibreOffice', 'TheDocumentFoundation.LibreOffice', 'Escritório', 'word excel office'],
  ['Adobe Acrobat Reader', 'Adobe.Acrobat.Reader.64-bit', 'Escritório', 'pdf leitor'],
  ['Notion', 'Notion.Notion', 'Escritório', 'notas'],
  ['Obsidian', 'Obsidian.Obsidian', 'Escritório', 'notas'],
  ['Dropbox', 'Dropbox.Dropbox', 'Nuvem', ''],
  ['Google Drive', 'Google.GoogleDrive', 'Nuvem', 'drive'],
  ['Visual Studio Code', 'Microsoft.VisualStudioCode', 'Programação', 'vscode vs code editor'],
  ['Notepad++', 'Notepad++.Notepad++', 'Programação', 'notepad'],
  ['Git', 'Git.Git', 'Programação', ''],
  ['Node.js LTS', 'OpenJS.NodeJS.LTS', 'Programação', 'node npm'],
  ['Python 3.13', 'Python.Python.3.13', 'Programação', 'python'],
  ['Java JDK 21', 'EclipseAdoptium.Temurin.21.JDK', 'Programação', 'java jdk'],
  ['Postman', 'Postman.Postman', 'Programação', 'api'],
  ['Figma', 'Figma.Figma', 'Design', ''],
  ['Inkscape', 'Inkscape.Inkscape', 'Design', 'vetor svg'],
  ['Krita', 'KDE.Krita', 'Design', 'desenhar pintura'],
  ['7-Zip', '7zip.7zip', 'Utilitários', '7zip zip rar compactar'],
  ['WinRAR', 'RARLab.WinRAR', 'Utilitários', 'rar compactar'],
  ['PowerToys', 'Microsoft.PowerToys', 'Utilitários', 'microsoft'],
  ['Everything', 'voidtools.Everything', 'Utilitários', 'buscar arquivos'],
  ['ShareX', 'ShareX.ShareX', 'Utilitários', 'print captura de tela'],
  ['qBittorrent', 'qBittorrent.qBittorrent', 'Utilitários', 'torrent'],
  ['Bitwarden', 'Bitwarden.Bitwarden', 'Segurança', 'senhas'],
  ['Malwarebytes', 'Malwarebytes.Malwarebytes', 'Segurança', 'antivírus']
];
const CATALOG = RAW.map(([name, id, cat, alias, source]) => ({ name, id, cat, alias, source: source || 'winget' }));

const norm = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9+ .]/gi, ' ').replace(/\s+/g, ' ').trim().toLowerCase();

function list(filter) {
  const q = norm(filter);
  return CATALOG.filter(x => !q || norm(x.name + ' ' + x.cat + ' ' + x.alias).includes(q));
}
function pick(query) {
  const q = norm(query);
  if (!q) return { error: 'Informe o nome do app.' };
  const exact = CATALOG.filter(x => norm(x.name) === q || norm(x.id) === q);
  const tier = f => CATALOG.filter(f);
  let hits = exact.length ? exact : tier(x => (' ' + norm(x.alias) + ' ').includes(' ' + q + ' ') || norm(x.name).split(' ')[0] === q);
  if (!hits.length) hits = tier(x => norm(x.name).includes(q));
  if (!hits.length) hits = CATALOG.filter(x => q.includes(norm(x.name)));
  if (hits.length === 1) return { item: hits[0] };
  return { error: hits.length ? 'Vários combinam, qual deles? ' + hits.slice(0, 10).map(x => x.name).join(', ') : 'Não tenho "' + query + '" no catálogo. Use list_installable para ver os apps disponíveis.' };
}
// Argumentos do winget (lista de argumentos: nada passa por shell)
function args(item) {
  return ['install', '--id', item.id, '-e', '--source', item.source, '--silent', '--accept-package-agreements', '--accept-source-agreements', '--disable-interactivity'];
}
module.exports = { CATALOG, list, pick, args };
