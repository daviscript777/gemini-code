// Plugins do Gemini Code. Cada plugin traz ferramentas e instruções próprias para a IA
// e pode ser ligado ou desligado no botão 🧩. Para criar outro, acrescente um item em window.PLUGINS.
// Formato: { id, name, icon, version, description, available(ctx), tools:[...], prompt, run(nome, args, ctx) }
// ctx = { FS, ready, clean, find, persistActivity }
(function () {
  const S = { type: 'string' }, N = { type: 'number' };
  const tool = (name, description, props, opt = []) => ({ name, description, parameters: { type: 'object', properties: props, required: Object.keys(props).filter(k => !opt.includes(k)) } });
  const fsOf = ctx => { const f = ctx.FS(); return f && f.isAvailable && f.isAvailable() ? f : null; };

  // ---------- Roblox Studio ----------
  const rojoProject = name => JSON.stringify({
    name,
    tree: {
      $className: 'DataModel',
      ReplicatedStorage: { $className: 'ReplicatedStorage', Shared: { $path: 'src/shared' } },
      ServerScriptService: { $className: 'ServerScriptService', Server: { $path: 'src/server' } },
      StarterPlayer: { $className: 'StarterPlayer', StarterPlayerScripts: { $className: 'StarterPlayerScripts', Client: { $path: 'src/client' } } }
    }
  }, null, 2) + '\n';
  const ROJO_FILES = {
    'src/server/Main.server.lua': '-- Roda no servidor\nlocal Hello = require(game:GetService("ReplicatedStorage"):WaitForChild("Shared"):WaitForChild("Hello"))\nprint(Hello.greet("servidor"))\n',
    'src/client/Main.client.lua': '-- Roda no cliente (jogador)\nlocal Hello = require(game:GetService("ReplicatedStorage"):WaitForChild("Shared"):WaitForChild("Hello"))\nprint(Hello.greet("cliente"))\n',
    'src/shared/Hello.lua': 'local Hello = {}\n\nfunction Hello.greet(who: string): string\n\treturn "Olá do " .. who .. "!"\nend\n\nreturn Hello\n'
  };

  const roblox = {
    id: 'roblox-studio', name: 'Roblox Studio', icon: '🧱', version: '1.0',
    description: 'A IA se conecta ao Roblox Studio aberto (por um plugin que o app instala) e edita o mapa: monta montanhas e terreno, cria partes e scripts, muda propriedades. Tudo pode ser desfeito com Ctrl+Z no Studio. Também cria projetos no formato Rojo.',
    available: ctx => { const f = ctx.FS(); return !!f && typeof f.openStudio === 'function' && typeof f.studioCall === 'function'; },
    tools: [
      tool('studio_status', 'Diz se o Roblox Studio está conectado ao app e se o plugin está instalado. Se conectado, também mostra o lugar aberto, o foco da câmera e a seleção. Chame ANTES de qualquer outra ferramenta studio_*. (note é ignorado.)', { note: S }, ['note']),
      tool('studio_install_plugin', 'Instala (ou atualiza) o plugin Gemini Code Bridge no Roblox Studio. Pede confirmação. Depois o usuário precisa reiniciar o Studio e permitir HTTP. (note é ignorado.)', { note: S }, ['note']),
      tool('studio_explore', 'Lista os filhos de um objeto do mapa (path como Workspace ou Workspace.Pasta). Sem path lista o Workspace.', { path: S }, ['path']),
      tool('studio_mountain', 'Cria uma MONTANHA de terreno no mapa aberto. Todos os campos são opcionais: sem x/z usa o ponto que a câmera do Studio está olhando; sem y apoia no chão. Medidas em studs (um personagem tem ~5). Exemplos: pequena raio 60 altura 80; grande raio 250 altura 400. A base é grama, o meio rocha e o topo neve.', { x: N, y: N, z: N, radius: N, height: N, roughness: N, snow_line: N, material_base: S, material_mid: S, material_top: S, seed: N }, ['x', 'y', 'z', 'radius', 'height', 'roughness', 'snow_line', 'material_base', 'material_mid', 'material_top', 'seed']),
      tool('studio_terrain_fill', 'Preenche terreno com um material. shape: ball (usa radius), block (usa size_x/size_y/size_z) ou cylinder (usa radius e size_y como altura). Serve para lagos (Water), colinas, plataformas de terra, areia etc. Sem x/z usa o foco da câmera.', { shape: S, material: S, x: N, y: N, z: N, radius: N, size_x: N, size_y: N, size_z: N }, ['x', 'y', 'z', 'radius', 'size_x', 'size_y', 'size_z']),
      tool('studio_terrain_clear', 'Apaga terreno. Com x, z (e opcionalmente y, size_x, size_y, size_z) apaga só uma região; sem eles apaga TODO o terreno. Pede confirmação.', { x: N, y: N, z: N, size_x: N, size_y: N, size_z: N }, ['x', 'y', 'z', 'size_x', 'size_y', 'size_z']),
      tool('studio_create_part', 'Cria uma parte (Part, WedgePart, CornerWedgePart, TrussPart, SpawnLocation) ou um Model/Folder vazio. shape (só Part): block, ball ou cylinder. color em #RRGGBB ou nome (Bright red). material como Grass, Wood, Concrete, Neon. Sem x/z usa o foco da câmera, apoiado no chão. parent é o caminho do pai (padrão Workspace).', { class: S, name: S, x: N, y: N, z: N, size_x: N, size_y: N, size_z: N, rotation_y: N, color: S, material: S, transparency: N, anchored: { type: 'boolean' }, shape: S, parent: S }, ['class', 'name', 'x', 'y', 'z', 'size_x', 'size_y', 'size_z', 'rotation_y', 'color', 'material', 'transparency', 'anchored', 'shape', 'parent']),
      tool('studio_set_property', 'Muda uma propriedade de um objeto. path como Workspace.Torre; property como Color, Size, Position, Material, Anchored, Name; value em texto (Color: #RRGGBB, Vector3: "x,y,z", boolean: true/false, Enum: nome do item).', { path: S, property: S, value: S }),
      tool('studio_delete', 'Apaga um objeto do mapa (e filhos) pelo caminho. Pede confirmação. Não apaga serviços.', { path: S }),
      tool('studio_insert_script', 'Cria um Script, LocalScript ou ModuleScript dentro do mapa aberto com o código dado. parent padrão: ServerScriptService (LocalScript costuma ir em StarterPlayer.StarterPlayerScripts).', { name: S, class: S, parent: S, source: S }, ['class', 'parent']),
      tool('studio_run_lua', 'Executa código Lua no Studio (modo edição) para o que as outras ferramentas não cobrem. Use print() para devolver texto. Pede confirmação mostrando o código. Prefira as ferramentas específicas quando existirem.', { code: S }),
      tool('open_studio', 'Abre o Roblox Studio no PC; path opcional de um lugar .rbxl/.rbxlx para abrir nele. Pede confirmação.', { path: S }, ['path']),
      tool('roblox_new_project', 'Cria um projeto Roblox no formato Rojo (default.project.json + src/server, src/client, src/shared com scripts de exemplo) na pasta path (caminho completo, ex.: C:/Users/nome/Documents/MeuJogo). Não sobrescreve um projeto existente. name é o nome do projeto.', { path: S, name: S }, ['name'])
    ],
    prompt: 'Plugin Roblox Studio ativo. Você consegue editar o mapa ABERTO no Studio pelas ferramentas studio_*. Antes de qualquer uma, chame studio_status. Se disser que o plugin não está instalado, chame studio_install_plugin e peça ao usuário para (1) fechar e abrir o Roblox Studio, (2) abrir o mapa dele, (3) clicar em Permitir/Allow quando o Studio perguntar sobre solicitações HTTP para 127.0.0.1; depois chame studio_status de novo. Se o plugin está instalado mas não conectado, o Studio provavelmente está fechado (use open_studio) ou o usuário ainda não permitiu o HTTP. Quando conectado: para montanhas use studio_mountain (sem x/z ela vai para onde a câmera olha; se o usuário disser "aqui" ou "no que selecionei", use studio_status para ver a seleção e a câmera); para lagos, colinas, areia, etc. use studio_terrain_fill; para objetos use studio_create_part; para scripts use studio_insert_script; use studio_run_lua só quando nenhuma outra ferramenta servir. Medidas são em studs (personagem ~5 de altura). Cada ação pode ser desfeita pelo usuário com Ctrl+Z no Studio; avise isso. Depois de criar algo grande, diga em uma frase onde ficou (coordenadas). Se um pedido for grande e vago (ex.: "faça um mapa inteiro"), divida em passos e faça um por vez. Para projetos Rojo no disco (roblox_new_project) o usuário sincroniza com o plugin Rojo; isso é um caminho separado.',
    async run(name, a, ctx) {
      if (name.startsWith('studio_')) {
        const f = ctx.FS();
        if (name === 'studio_status') {
          const st = await f.studioStatus();
          let out = 'Plugin instalado: ' + (st.pluginInstalled ? 'sim' : 'NÃO') + '. Studio conectado ao app: ' + (st.connected ? 'SIM' : 'não') + '.' + (st.error ? ' Problema na ponte: ' + st.error : '');
          if (st.connected) { try { out += '\n' + await f.studioCall('info', {}); } catch (e) { out += '\n(não consegui ler o mapa: ' + e.message + ')'; } }
          return out;
        }
        if (name === 'studio_install_plugin') {
          const done = await f.studioInstall();
          ctx.persistActivity({ action: 'Instalar plugin do Studio', path: 'Roblox/Plugins', result: done ? 'Instalado' : 'Cancelado' });
          return done ? 'Plugin instalado. O usuário precisa fechar e abrir o Roblox Studio, abrir o mapa e clicar em Permitir quando o Studio pedir acesso HTTP.' : 'O usuário cancelou.';
        }
        const KIND = { studio_explore: 'explore', studio_mountain: 'terrain_mountain', studio_terrain_fill: 'terrain_fill', studio_terrain_clear: 'terrain_clear', studio_create_part: 'create_part', studio_set_property: 'set_property', studio_delete: 'delete', studio_insert_script: 'insert_script', studio_run_lua: 'run_lua' };
        const kind = KIND[name];
        if (!kind) throw Error('Ferramenta desconhecida do plugin.');
        if (kind === 'terrain_clear' && (a.x == null || a.z == null) && !await ctx.confirm('Apagar TODO o terreno do mapa aberto no Studio? (dá para desfazer com Ctrl+Z no Studio)')) return 'O usuário cancelou.';
        if (kind === 'delete' && !await ctx.confirm('Apagar "' + a.path + '" do mapa aberto no Studio? (dá para desfazer com Ctrl+Z)')) return 'O usuário cancelou.';
        if (kind === 'run_lua' && !await ctx.confirm('Rodar este código Lua no Studio?\n\n' + String(a.code || '').slice(0, 1500))) return 'O usuário cancelou.';
        const out = await f.studioCall(kind, a);
        ctx.persistActivity({ action: 'Studio: ' + kind, path: String(a.path || a.name || ''), result: 'Concluído' });
        return out;
      }
      if (name === 'open_studio') {
        const p = a.path ? ctx.clean(a.path) : '';
        const done = await ctx.FS().openStudio(p);
        ctx.persistActivity({ action: 'Abrir Roblox Studio', path: p || '-', result: done ? 'Aberto' : 'Cancelado' });
        return done ? 'Roblox Studio aberto.' : 'O usuário cancelou.';
      }
      if (name === 'roblox_new_project') {
        const f = fsOf(ctx);
        if (!f || !ctx.ready()) throw Error('Sistema de arquivos indisponível.');
        const p = ctx.clean(a.path);
        if (!p) throw Error('Informe a pasta do projeto, como C:/Users/nome/Documents/MeuJogo.');
        const proj = String(a.name || p.split('/').pop()).trim();
        if (!/^[\p{L}\p{N} _.-]{1,60}$/u.test(proj)) throw Error('Nome de projeto inválido (use letras, números, espaço, _ . -).');
        if (ctx.find(p + '/default.project.json')) throw Error('Já existe um projeto Rojo em ' + p + '. Não sobrescrevi nada.');
        for (const d of ['', '/src', '/src/server', '/src/client', '/src/shared']) if (!f.mkdir(p + d)) throw Error('Não consegui criar a pasta ' + p + d);
        const files = { 'default.project.json': rojoProject(proj), ...ROJO_FILES };
        for (const rel in files) if (!f.writeText(p + '/' + rel, files[rel])) throw Error('Não consegui gravar ' + rel);
        ctx.persistActivity({ action: 'Novo projeto Roblox', path: p, result: 'Concluído' });
        return 'Concluído: projeto Rojo "' + proj + '" criado em ' + p + ' (default.project.json, src/server, src/client, src/shared). Para sincronizar: abrir a pasta no terminal, rodar "rojo serve" e conectar pelo plugin Rojo no Studio.';
      }
      throw Error('Ferramenta desconhecida do plugin.');
    }
  };

  window.PLUGINS = [roblox];
})();
