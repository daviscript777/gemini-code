-- Gemini Code Bridge: plugin do Roblox Studio.
-- Conecta o Studio ao app Gemini Code (rodando neste PC) e executa os pedidos da IA no mapa aberto.
-- Porta e token são preenchidos pelo app quando ele instala este arquivo. Tudo vira um passo de
-- "Desfazer" (Ctrl+Z) no Studio.

local HttpService = game:GetService("HttpService")
local RunService = game:GetService("RunService")
local ChangeHistoryService = game:GetService("ChangeHistoryService")
local Selection = game:GetService("Selection")

if not RunService:IsEdit() then return end   -- só no modo de edição (não durante o Play)

local PORT = tonumber("__PORT__")
local TOKEN = "__TOKEN__"
local BASE = "http://127.0.0.1:" .. tostring(PORT)
local TAG = "[Gemini Code] "

-- ============ utilidades ============

local function num(v, default)
	v = tonumber(v)
	if v == nil then return default end
	return v
end

local function resolve(path)
	path = tostring(path or "")
	if path == "" then error("caminho vazio") end
	local sep = string.find(path, "/", 1, true) and "/" or "."
	local cur = game
	local first = true
	for part in string.gmatch(path, "[^" .. (sep == "/" and "/" or "%.") .. "]+") do
		if not (first and (part == "game" or part == "Game")) then
			local nxt = cur:FindFirstChild(part)
			if not nxt and cur == game then
				local ok, svc = pcall(function() return game:GetService(part) end)
				if ok then nxt = svc end
			end
			if not nxt then error("não encontrei '" .. part .. "' em " .. cur:GetFullName()) end
			cur = nxt
		end
		first = false
	end
	return cur
end

local function colorOf(c, default)
	if c == nil or c == "" then return default end
	c = tostring(c)
	if string.sub(c, 1, 1) == "#" or string.match(c, "^%x%x%x%x%x%x$") then
		local ok, col = pcall(Color3.fromHex, c)
		if ok then return col end
	end
	local ok, bc = pcall(function() return BrickColor.new(c) end)
	if ok and bc then return bc.Color end
	return default
end

local function materialOf(name, default)
	if name == nil or name == "" then return default end
	local ok, m = pcall(function() return Enum.Material[tostring(name)] end)
	if ok and m then return m end
	error("material inválido: " .. tostring(name) .. " (exemplos: Grass, Rock, Slate, Sand, Snow, Ice, Mud, Water, Concrete, Wood, Brick)")
end

local function cameraFocus()
	local cam = workspace.CurrentCamera
	if cam then return cam.Focus.Position end
	return Vector3.new(0, 0, 0)
end

local function groundY(x, z)
	local r = workspace:Raycast(Vector3.new(x, 3000, z), Vector3.new(0, -6000, 0))
	if r then return r.Position.Y end
	return 0
end

local function trim(s, n)
	s = tostring(s)
	if #s > n then return string.sub(s, 1, n) .. "…" end
	return s
end

local function yieldEvery(i, n)
	if i % n == 0 then task.wait() end
end

-- ============ comandos ============

local H = {}

H.info = function(a)
	local lines = {}
	table.insert(lines, "Lugar: " .. tostring(game.Name) .. " (PlaceId " .. tostring(game.PlaceId) .. ")")
	local f = cameraFocus()
	table.insert(lines, string.format("Foco da câmera: x=%.0f y=%.0f z=%.0f", f.X, f.Y, f.Z))
	table.insert(lines, string.format("Altura do chão no foco da câmera: y=%.1f", groundY(f.X, f.Z)))
	local sel = Selection:Get()
	if #sel == 0 then
		table.insert(lines, "Seleção: nada selecionado")
	else
		table.insert(lines, "Seleção (" .. #sel .. "):")
		for i, inst in ipairs(sel) do
			if i > 15 then break end
			local pos = ""
			if inst:IsA("BasePart") then
				pos = string.format(" pos=(%.0f, %.0f, %.0f)", inst.Position.X, inst.Position.Y, inst.Position.Z)
			elseif inst:IsA("Model") then
				local ok, cf = pcall(function() return inst:GetPivot() end)
				if ok then pos = string.format(" pos=(%.0f, %.0f, %.0f)", cf.Position.X, cf.Position.Y, cf.Position.Z) end
			end
			table.insert(lines, "  " .. inst:GetFullName() .. " [" .. inst.ClassName .. "]" .. pos)
		end
	end
	return table.concat(lines, "\n")
end

H.explore = function(a)
	local root = (a.path and a.path ~= "") and resolve(a.path) or workspace
	local out = { root:GetFullName() .. " [" .. root.ClassName .. "]" }
	local kids = root:GetChildren()
	for i, k in ipairs(kids) do
		if i > 120 then
			table.insert(out, "… (+" .. (#kids - 120) .. " itens)")
			break
		end
		table.insert(out, "  " .. k.Name .. " [" .. k.ClassName .. "]" .. (#k:GetChildren() > 0 and (" (" .. #k:GetChildren() .. " filhos)") or ""))
	end
	return table.concat(out, "\n")
end

-- Montanha de terreno: pilha de cilindros que afinam com a altura, com lóbulos e ruído para ficar irregular.
H.terrain_mountain = function(a)
	local f = cameraFocus()
	local x = num(a.x, f.X)
	local z = num(a.z, f.Z)
	local y = num(a.y, groundY(x, z))
	local radius = math.clamp(num(a.radius, 120), 8, 1500)
	local height = math.clamp(num(a.height, 150), 8, 1500)
	local seed = num(a.seed, math.random(1, 100000))
	local snowLine = math.clamp(num(a.snow_line, 0.8), 0.05, 1.1)
	local lowMat = materialOf(a.material_base, Enum.Material.Grass)
	local midMat = materialOf(a.material_mid, Enum.Material.Rock)
	local topMat = materialOf(a.material_top, Enum.Material.Snow)
	local rough = math.clamp(num(a.roughness, 0.5), 0, 1)
	local terrain = workspace.Terrain
	local STEP = 4
	local layers = math.ceil(height / STEP)
	for i = -1, layers do
		local t = math.max(i, 0) / layers
		local mat = lowMat
		if t >= snowLine then mat = topMat
		elseif t >= 0.28 then mat = midMat end
		local r = radius * (1 - t) ^ 1.25
		if r >= 2 then
			local cy = y + i * STEP + STEP / 2
			local ox = math.noise(t * 3.1, seed * 0.013, 0.5) * radius * 0.25 * rough
			local oz = math.noise(t * 3.1, seed * 0.017, 7.5) * radius * 0.25 * rough
			local cx, cz = x + ox, z + oz
			terrain:FillCylinder(CFrame.new(cx, cy, cz), STEP, r, mat)
			if rough > 0 then
				for k = 0, 5 do
					local ang = k * math.pi / 3 + math.noise(k * 1.7, t * 2.3, seed * 0.01) * 1.2
					local n = math.noise(k * 3.3, t * 4.1, seed * 0.02)         -- -0.5..0.5 aprox.
					local lr = r * (0.42 + 0.5 * math.abs(n) * 2 * rough + 0.15 * (1 - rough))
					local off = r * (0.5 + n * 0.5 * rough)
					terrain:FillCylinder(CFrame.new(cx + math.cos(ang) * off, cy, cz + math.sin(ang) * off), STEP, math.max(lr, 2), mat)
				end
			end
			yieldEvery(i + 2, 12)
		end
	end
	return string.format("Montanha criada: base em (%.0f, %.0f, %.0f), raio ~%.0f, altura %.0f studs (seed %d). Use Ctrl+Z no Studio para desfazer.", x, y, z, radius, height, seed)
end

H.terrain_fill = function(a)
	local shape = string.lower(tostring(a.shape or "ball"))
	local mat = materialOf(a.material, Enum.Material.Grass)
	local f = cameraFocus()
	local x, y, z = num(a.x, f.X), num(a.y, groundY(num(a.x, f.X), num(a.z, f.Z))), num(a.z, f.Z)
	local terrain = workspace.Terrain
	if shape == "ball" then
		local r = math.clamp(num(a.radius, 20), 1, 1500)
		terrain:FillBall(Vector3.new(x, y, z), r, mat)
		return string.format("Esfera de %s: centro (%.0f, %.0f, %.0f), raio %.0f", mat.Name, x, y, z, r)
	elseif shape == "block" then
		local sx, sy, sz = math.clamp(num(a.size_x, 40), 1, 2000), math.clamp(num(a.size_y, 10), 1, 2000), math.clamp(num(a.size_z, 40), 1, 2000)
		terrain:FillBlock(CFrame.new(x, y, z), Vector3.new(sx, sy, sz), mat)
		return string.format("Bloco de %s: centro (%.0f, %.0f, %.0f), tamanho %.0fx%.0fx%.0f", mat.Name, x, y, z, sx, sy, sz)
	elseif shape == "cylinder" then
		local r = math.clamp(num(a.radius, 20), 1, 1500)
		local h = math.clamp(num(a.size_y, 10), 1, 2000)
		terrain:FillCylinder(CFrame.new(x, y, z), h, r, mat)
		return string.format("Cilindro de %s: centro (%.0f, %.0f, %.0f), raio %.0f, altura %.0f", mat.Name, x, y, z, r, h)
	end
	error("shape deve ser ball, block ou cylinder")
end

H.terrain_clear = function(a)
	local terrain = workspace.Terrain
	if a.x ~= nil and a.z ~= nil then
		local y = num(a.y, 0)
		local sx, sy, sz = num(a.size_x, 100), num(a.size_y, 500), num(a.size_z, 100)
		terrain:FillBlock(CFrame.new(num(a.x, 0), y, num(a.z, 0)), Vector3.new(sx, sy, sz), Enum.Material.Air)
		return "Terreno removido na região."
	end
	terrain:Clear()
	return "Todo o terreno foi apagado."
end

local PART_CLASSES = { Part = true, WedgePart = true, CornerWedgePart = true, TrussPart = true, SpawnLocation = true, Model = true, Folder = true }

H.create_part = function(a)
	local class = tostring(a.class or "Part")
	if not PART_CLASSES[class] then error("classe não permitida: " .. class .. " (use Part, WedgePart, CornerWedgePart, TrussPart, SpawnLocation, Model ou Folder)") end
	local inst = Instance.new(class)
	inst.Name = tostring(a.name or class)
	if inst:IsA("BasePart") then
		local f = cameraFocus()
		inst.Anchored = a.anchored ~= false
		inst.Size = Vector3.new(num(a.size_x, 4), num(a.size_y, 1), num(a.size_z, 2))
		local px, pz = num(a.x, f.X), num(a.z, f.Z)
		local py = num(a.y, groundY(px, pz) + inst.Size.Y / 2)
		inst.Position = Vector3.new(px, py, pz)
		if a.rotation_y ~= nil then inst.CFrame = CFrame.new(px, py, pz) * CFrame.Angles(0, math.rad(num(a.rotation_y, 0)), 0) end
		inst.Color = colorOf(a.color, inst.Color)
		inst.Material = materialOf(a.material, inst.Material)
		inst.Transparency = math.clamp(num(a.transparency, 0), 0, 1)
		if class == "Part" and a.shape then
			local s = string.lower(tostring(a.shape))
			if s == "ball" then inst.Shape = Enum.PartType.Ball
			elseif s == "cylinder" then inst.Shape = Enum.PartType.Cylinder
			else inst.Shape = Enum.PartType.Block end
		end
	end
	inst.Parent = (a.parent and a.parent ~= "") and resolve(a.parent) or workspace
	Selection:Set({ inst })
	return "Criado " .. inst:GetFullName() .. " [" .. class .. "]"
end

H.set_property = function(a)
	local inst = resolve(a.path)
	local prop = tostring(a.property or "")
	if prop == "" then error("informe a propriedade") end
	local cur = inst[prop]
	local v = a.value
	local t = typeof(cur)
	if t == "number" then v = tonumber(v) or error("valor numérico esperado")
	elseif t == "boolean" then v = (tostring(v) == "true")
	elseif t == "string" then v = tostring(v)
	elseif t == "Color3" then v = colorOf(v) or error("cor inválida (use #RRGGBB)")
	elseif t == "Vector3" then
		local p = {}
		for n in string.gmatch(tostring(v), "[%-%d%.]+") do table.insert(p, tonumber(n)) end
		if #p ~= 3 then error("Vector3 esperado no formato 'x,y,z'") end
		v = Vector3.new(p[1], p[2], p[3])
	elseif t == "EnumItem" then
		local enumType = tostring(cur.EnumType)
		v = Enum[enumType][tostring(v)]
	else error("tipo de propriedade não suportado: " .. t) end
	inst[prop] = v
	return inst:GetFullName() .. "." .. prop .. " = " .. tostring(v)
end

H.delete = function(a)
	local inst = resolve(a.path)
	if inst == game or inst == workspace or inst.Parent == game then error("não apago serviços do jogo") end
	local name = inst:GetFullName()
	inst:Destroy()
	return "Apagado: " .. name
end

H.insert_script = function(a)
	local class = tostring(a.class or "Script")
	if class ~= "Script" and class ~= "LocalScript" and class ~= "ModuleScript" then error("class deve ser Script, LocalScript ou ModuleScript") end
	local parent = resolve(a.parent or "ServerScriptService")
	local s = Instance.new(class)
	s.Name = tostring(a.name or class)
	s.Source = tostring(a.source or "")
	s.Parent = parent
	return "Script criado: " .. s:GetFullName() .. " [" .. class .. "]"
end

H.run_lua = function(a)
	local code = tostring(a.code or "")
	local fn, err = loadstring(code)
	if not fn then error("erro de sintaxe: " .. tostring(err)) end
	local printed = {}
	local env = setmetatable({
		print = function(...)
			local p = table.pack(...)
			for i = 1, p.n do p[i] = tostring(p[i]) end
			table.insert(printed, table.concat(p, " "))
		end,
	}, { __index = getfenv(0) })
	pcall(setfenv, fn, env)
	local res = table.pack(pcall(fn))
	if not res[1] then error(tostring(res[2]), 0) end
	local out = table.concat(printed, "\n")
	if res.n > 1 and res[2] ~= nil then out = out .. (out ~= "" and "\n" or "") .. "retorno: " .. tostring(res[2]) end
	return out ~= "" and out or "Executado sem saída."
end

-- ============ execução com Desfazer ============

local function execute(cmd)
	local handler = H[cmd.kind]
	if not handler then error("comando desconhecido: " .. tostring(cmd.kind)) end
	local rec
	local okB, r = pcall(function() return ChangeHistoryService:TryBeginRecording("Gemini Code: " .. tostring(cmd.kind)) end)
	if okB then rec = r end
	local ok, out = pcall(handler, cmd.args or {})
	if rec then
		pcall(function()
			ChangeHistoryService:FinishRecording(rec, ok and Enum.FinishRecordingOperation.Commit or Enum.FinishRecordingOperation.Cancel)
		end)
	end
	if not ok then error(out, 0) end
	return out
end

-- ============ conexão com o app ============

local function request(method, path, body)
	return HttpService:RequestAsync({
		Url = BASE .. path,
		Method = method,
		Headers = { ["X-GC-Token"] = TOKEN, ["Content-Type"] = "application/json" },
		Body = body,
	})
end

local connected = false
local warned = false
task.spawn(function()
	while true do
		local ok, res = pcall(request, "GET", "/poll")
		if ok and res.Success then
			if not connected then
				connected = true
				print(TAG .. "conectado ao app.")
			end
			if res.StatusCode == 200 and res.Body ~= "" then
				local okJ, cmd = pcall(function() return HttpService:JSONDecode(res.Body) end)
				if okJ and type(cmd) == "table" then
					local okR, out = pcall(execute, cmd)
					local payload = HttpService:JSONEncode({ id = cmd.id, ok = okR, output = trim(okR and out or tostring(out), 8000) })
					pcall(request, "POST", "/result", payload)
				end
			end
		else
			if connected then
				connected = false
				print(TAG .. "sem conexão com o app (ele está aberto?). Tentando de novo...")
			elseif not ok and not warned then
				warned = true
				warn(TAG .. "não consegui falar com o app: " .. tostring(res) .. ". Ative 'Permitir solicitações HTTP' quando o Studio perguntar.")
			end
			task.wait(3)
		end
	end
end)
