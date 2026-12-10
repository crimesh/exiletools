-- JSON-RPC engine host: one request per line. Boot parses 40 MB of Lua (~1.2 s), so the host
-- starts it once and every request mutates the same build.
--
-- Protocol (request → response, same `id`):
--   {id, method:"ping"}
--   {id, method:"import", params:{code}}          base64(zlib(xml)) code, or raw xml
--   {id, method:"setItem", params:{slot, text}}   item text copied from the game
--   {id, method:"clearItem", params:{slot}}       unequip, replies like `items`
--   {id, method:"items"}                          every gear slot and what is in it
--   {id, method:"setConfig", params:{mods:[...]}}
--   {id, method:"config"}                         PoB's config options + current values
--   {id, method:"setConfigVar", params:{var, value}}
--   {id, method:"stats"}                          mainOutput, filtered to interesting keys
--   {id, method:"breakdown", params:{key}}        PoB's own lines explaining that number
--   {id, method:"code"}                           current build as a PoB import code
--   {id, method:"buildExport", params:{name?, author?, description?}}
--                                                 the game's .build JSON for the active sets,
--                                                 and the path PoB would write it to
--   {id, method:"tree"} / {method:"allocNode"|"deallocNode", params:{id}}
--   {id, method:"selectClass", params:{className}}
--   {id, method:"selectAscendancy", params:{ascendClassName}}  '' clears it
--   {id, method:"skills"}                         socket groups, their gems, the main group
--   {id, method:"gems"}                           levelable gem catalogue (name, id, reqs)
--   {id, method:"addSkillGroup", params:{names}}  e.g. {names:["Fireball","Controlled Destruction"]}
--   {id, method:"removeSkillGroup", params:{index}}
--   {id, method:"setSkillGroup", params:{index}}  which group the calcs tab reads
--   {id, method:"setGemLevel", params:{group, gem, level}}
--   {id, method:"setGemQuality", params:{group, gem, quality}}
--   {id, method:"setGroupEnabled", params:{index, enabled}}
--   {id, method:"renameSkillGroup", params:{index, label}}
--   {id, method:"craftBases"}                     bases an ordinary affix can roll on
--   {id, method:"craftMods", params:{base, ilvl, weights?}}  mod tiers, weighted
--   {id, method:"shutdown"}
-- Errors: {id, error:{message}}, never a Lua traceback. The supervisor logs stderr instead.

-- stdout belongs to the protocol. PoB prints constantly while loading ("Uniques loaded"), which
-- would corrupt any reply that follows, so print goes to stderr.
print = function(...)
  local parts = {}
  for i = 1, select('#', ...) do parts[i] = tostring((select(i, ...))) end
  io.stderr:write(table.concat(parts, '\t'), '\n')
end

local json = require('dkjson')

local function reply(message)
  io.stdout:write(json.encode(message), '\n')
  io.stdout:flush()
end

local function fail(id, message) reply({ id = id, error = { message = tostring(message) } }) end

-- The Rust host embeds this file with mlua instead of spawning `luajit`. Only the transport
-- differs, requests still go through `handle()`.
local EMBEDDED = _G.EXILETOOLS_EMBEDDED

-- Fatal for a child, but an embedded engine must not kill the app: raise so mlua sees it.
local function fatal(id, message)
  if EMBEDDED then error(tostring(message), 0) end
  fail(id, message)
  os.exit(1)
end

-- Shims first: they teach dofile/loadfile to skip the `#@ SimpleGraphic` header, so the
-- vendored tree stays unmodified.
require('shim')
local bootOk, bootErr = pcall(dofile, 'HeadlessWrapper.lua')
if not bootOk then
  fatal(0, 'boot: ' .. tostring(bootErr))
end

-- With a real clock PoB's item loader (`Modules/Main.lua:291`, a coroutine over `pairsYield`)
-- yields, so boot returns with `onFrameFuncs.LoadItems` still queued. Pump until no frames are
-- left: a unique whose entry is missing loses its mods silently. Bounded, cannot hang boot.
local main = __mainObject__ and __mainObject__.main
for _ = 1, 1000 do
  local pending = main and main.onFrameFuncs
  if not (pending and next(pending)) then break end
  runCallback('OnFrame')
end
if main and main.onFrameFuncs and next(main.onFrameFuncs) then
  io.stderr:write('engine: boot left frames queued, the item database may be incomplete\n')
end
io.stderr:write('engine: booted\n')

-- The stat keys worth sending over the wire. mainOutput has ~650 entries, the UI shows ~40.
local OUTPUT_KEYS = {
  'Life', 'LifeUnreserved', 'Mana', 'ManaUnreserved', 'EnergyShield', 'Ward',
  'Armour', 'Evasion', 'PhysicalDamageReduction', 'EffectiveHealthPool',
  'FireResist', 'ColdResist', 'LightningResist', 'ChaosResist',
  'FireResistOverCap', 'ColdResistOverCap', 'LightningResistOverCap', 'ChaosResistOverCap',
  'TotalDPS', 'FullDPS', 'CombinedDPS', 'WithIgniteDPS', 'AverageHit', 'AverageDamage',
  'Speed', 'HitChance', 'CritChance', 'CritMultiplier', 'TotalDot',
  'Str', 'Dex', 'Int', 'Devotion',
  'MeleeEvadeChance', 'SpellSuppressionChance', 'BlockChance', 'MovementSpeedMod',
}

-- `keys` overrides the default. The parity test asks for the keys a build file recorded.
local function currentStats(keys)
  local out = build.calcsTab and build.calcsTab.mainOutput
  if not out then return { stats = {}, missing = 'no calcs output' } end
  local stats = {}
  for _, key in ipairs(keys or OUTPUT_KEYS) do
    local value = out[key]
    if type(value) == 'number' then
      -- Six places keeps IEEE noise ("0.30000000000000004") out of replies.
      stats[key] = math.floor(value * 1e6 + 0.5) / 1e6
    end
  end
  return stats
end

-- PoB's explanation of a number, as the Calcs tab prints it. Populated only because
-- calcsTab:BuildOutput() builds a "CALCS" env, not the "MAIN" one stats reads.
local function breakdownFor(key)
  local env = build.calcsTab and build.calcsTab.calcsEnv
  local actor = env and (env.player or nil)
  local lines = actor and actor.breakdown and actor.breakdown[key]
  if type(lines) ~= 'table' then return nil end
  local out = {}
  for _, line in ipairs(lines) do
    -- Colour codes are ^8-style two-character escapes.
    out[#out + 1] = line:gsub('%^%d', '')
  end
  return out
end

local function statsFor(params)
  local keys = params and params.keys
  if keys ~= nil and type(keys) ~= 'table' then error('stats needs {keys} as a list') end
  return { stats = currentStats(keys) }
end

local function breakdown(params)
  local key = params.key
  if type(key) ~= 'string' then error('breakdown needs {key}, e.g. "Life" or "TotalDPS"') end
  local lines = breakdownFor(key)
  if not lines then
    -- A known key with no lines differs from a wrong key.
    local known = false
    local env = build.calcsTab and build.calcsTab.calcsEnv
    if env and env.player and env.player.output then known = env.player.output[key] ~= nil end
    if not known then error('unknown stat: ' .. key) end
    return { key = key, lines = {} }
  end
  return { key = key, lines = lines }
end

-- The half of PoB's frame a recalc needs. `buildMode:OnFrame` lays out every control, then runs
-- this block (`Modules/Build.lua:1387`). The layout is a third of the cost and moves no number.
local function invalidate()
  if not build.buildFlag then return end
  -- Off: this rebuilds every cached skill env, 196-257 ms a recalc against 48-58 ms without it.
  -- Upstream clears at the build boundary instead (PoB#9947, PR #9954), which `importCode` does.
  -- Uncomment if a diff ever reports a wrong trigger rate.
  -- wipeGlobalCache()
  build.outputRevision = build.outputRevision + 1
  build.buildFlag = false
end

local function recalc()
  build.configTab:BuildModList()
  invalidate()
  build.calcsTab:BuildOutput()
end

-- Item text to an Item on the build. Slot comes from the base type, params.slot overrides it.
local MOD_LISTS = {
  { 'implicit', 'implicitModLines' },
  { 'explicit', 'explicitModLines' },
  { 'enchant', 'enchantModLines' },
  { 'rune', 'runeModLines' },
  { 'crafted', 'craftedModLines' },
  { 'fractured', 'fracturedModLines' },
  { 'desecrated', 'desecratedModLines' },
}

local function itemMods(item)
  local mods = {}
  for _, entry in ipairs(MOD_LISTS) do
    local lines = item[entry[2]]
    if type(lines) == 'table' then
      for _, line in ipairs(lines) do
        local text = type(line) == 'table' and line.line or line
        if type(text) == 'string' and text ~= '' then
          mods[#mods + 1] = { type = entry[1], text = text }
        end
      end
    end
  end
  return mods
end

-- What is in one slot, shaped like setItem's reply.
local function equippedItem(item)
  if not item then return json.null end
  -- item.name is "title, base" (Item.lua:1041), a white item has no title. BuildRaw()
  -- round-trips through ParseRaw, so an edited item can be equipped again.
  local ok, raw = pcall(function() return item:BuildRaw() end)
  return {
    name = item.title or item.name,
    base = item.baseName,
    rarity = item.rarity,
    mods = itemMods(item),
    raw = ok and raw or nil,
  }
end

-- The gear grid, one row per equippable slot. `shown` is PoB's own rule ("Ring 3" needs a flag).
local function itemsData()
  local tab = build.itemsTab
  local slots = {}
  for _, slot in ipairs(tab.orderedSlots) do
    if not slot.nodeId and not slot.parentSlot then
      -- shown() touches the calcs env, so a slot we cannot ask stays shown. `ok and value or
      -- true` would turn a real false into true.
      local ok, value = pcall(function() return slot:IsShown() end)
      slots[#slots + 1] = {
        slot = slot.slotName,
        label = slot.label,
        shown = not ok or value == true,
        item = equippedItem(tab.items[slot.selItemId]),
      }
    end
  end
  -- Jewel sockets are keyed by tree node and only exist once allocated. activeSocketList stays
  -- empty until UpdateSockets() runs, so ask the spec instead.
  local jewels = {}
  local nodeIds = {}
  for nodeId in pairs(tab.sockets) do nodeIds[#nodeIds + 1] = nodeId end
  table.sort(nodeIds)
  for _, nodeId in ipairs(nodeIds) do
    local socket = tab.sockets[nodeId]
    if socket and build.spec.allocNodes[nodeId] then
      jewels[#jewels + 1] = {
        slot = socket.slotName,
        nodeId = nodeId,
        -- UpdateSockets() renames these and does not run headless, so label by node id.
        label = (socket.label and socket.label ~= 'Socket' and socket.label) or ('Jewel ' .. tostring(nodeId)),
        item = equippedItem(tab.items[socket.selItemId]),
      }
    end
  end
  return { slots = slots, jewels = jewels, stats = currentStats() }
end

-- First empty slot the item fits, so a second ring lands in "Ring 2".
local function findFreeSlot(item, primary)
  if not build.itemsTab.items[build.itemsTab.slots[primary].selItemId] then return primary end
  for _, slot in ipairs(build.itemsTab.orderedSlots) do
    if not slot.nodeId and not slot.parentSlot and slot.selItemId == 0 then
      local ok, valid = pcall(build.itemsTab.IsItemValidForSlot, build.itemsTab, item, slot.slotName)
      if ok and valid then return slot.slotName end
    end
  end
  return primary
end

-- Gear slots live in itemsTab.slots, jewel sockets in itemsTab.sockets by node id.
local function slotControl(name)
  local tab = build.itemsTab
  if tab.slots[name] then return tab.slots[name] end
  local nodeId = name:match('^Jewel (%d+)$')
  if nodeId then return tab.sockets[tonumber(nodeId)] end
  return nil
end

local function setItem(params)
  local text = params.text
  if type(text) ~= 'string' then error('setItem needs {text}') end
  local item = new('Item'):Item(text)
  if not item or not item.baseName then error('could not parse item text (base type unknown)') end
  local itemsTab = build.itemsTab
  local primary = item:GetPrimarySlot()
  local slot = params.slot or findFreeSlot(item, primary)
  local control = slotControl(slot)
  if not control then error('unknown slot ' .. tostring(slot)) end
  -- PoB answers nil, not false, for most mismatches.
  if params.slot and not itemsTab:IsItemValidForSlot(item, slot) then
    error(('%s does not fit %s'):format(item.baseName, slot))
  end
  -- Register first, that assigns the id. EquipItemInSet re-derives the slot and ignores
  -- params.slot.
  itemsTab:AddItem(item, true)
  control:SetSelItemId(item.id)
  itemsTab:PopulateSlots()
  build.buildFlag = true
  recalc()
  return {
    name = item.title or item.name,
    base = item.baseName,
    slot = control.slotName,
    rarity = item.rarity,
    mods = itemMods(item),
    stats = currentStats(),
    slots = itemsData().slots,
    jewels = itemsData().jewels,
  }
end

local function clearItem(params)
  local slot = params.slot
  local control = slotControl(slot)
  if not control then error('unknown slot ' .. tostring(slot)) end
  -- SetSelItemId(0) is PoB's own unequip.
  control:SetSelItemId(0)
  build.itemsTab:PopulateSlots()
  build.buildFlag = true
  recalc()
  return itemsData()
end

-- Retarget targetVersion: an unknown one pops a GUI conversion and leaves savers nil. Rewriting
-- a shipped treeVersion reinterprets node ids (0_4 builds lost 2-3 nodes), so refuse an unshipped
-- one: ids are renumbered between trees. PoB's UI pops "Unknown Passive Tree Version"
-- (Classes/TreeTab.lua), headless does not.
local function normalizeVersions(xmlText)
  local text = xmlText:gsub('targetVersion="[%w_%.]+"', 'targetVersion="' .. tostring(liveTargetVersion) .. '"')
  local unknown
  text = text:gsub('treeVersion="([%w_%.]+)"', function(version)
    -- Trees load lazily, main.tree is still empty here.
    if isValueInTable(treeVersionList, version) then return 'treeVersion="' .. version .. '"' end
    unknown = unknown or version
    return 'treeVersion="' .. version .. '"'
  end)
  if unknown then
    error('this build needs passive tree ' .. unknown .. ', which this engine does not ship (newest is ' ..
      tostring(latestTreeVersion) .. '): update the app')
  end
  return text
end

local function importCode(params)
  local code = params.code
  if type(code) ~= 'string' then error('import needs {code}') end
  -- PoB codes are base64url(zlib(xml)). The host decodes them.
  if code:sub(1, #'<?xml') ~= '<?xml' and code:sub(1, #'<PathOfBuilding') ~= '<PathOfBuilding' then
    error('import expects raw build XML (decode the code before calling)')
  end
  local xmlText = normalizeVersions(code)
  -- `cacheSkillUUID` (`Modules/Common.lua:903`) keys on gem, slot, index, group and weapon set,
  -- so the imported build would read the replaced one's trigger data. `newBuild`
  -- (`HeadlessWrapper.lua:56`) wipes for this, `Init` and `Shutdown` do not. Before `Init`.
  wipeGlobalCache()
  -- The pair the import tab uses, which rebuilds `savers`. main:SetMode tears the mode down.
  build:Shutdown()
  build:Init(false, 'imported', xmlText, false, nil)
  if not build.savers then error('build import failed (unsupported build file?)') end
  -- Init ends with BuildOutput and clears buildFlag (`Modules/Build.lua:595-605`), so the frame
  -- PoB would draw here only lays out controls.
  build.calcsTab:BuildOutput()
  return {
    stats = currentStats(),
    level = build.characterLevel,
    className = build.spec and build.spec.curClassName,
    -- The imported build's own gear.
    slots = itemsData().slots,
    jewels = itemsData().jewels,
  }
end

local function setConfig(params)
  local mods = params.mods
  if type(mods) ~= 'table' then error('setConfig needs {mods:[string]}') end
  build.configTab.input.customMods = table.concat(mods, '\n')
  recalc()
  return { stats = currentStats() }
end

-- The config tab as data, from Modules/ConfigOptions.lua. The UI renders whatever comes back,
-- so an option PoB adds later needs no change here.
local configVars
local function configData()
  local tab = build.configTab
  if not configVars then configVars = LoadModule('Modules/ConfigOptions') end
  local input = tab.configSets[tab.activeConfigSetId].input
  local sections, section = {}, nil
  for _, var in ipairs(configVars) do
    if var.section then
      section = { name = var.section, vars = {} }
      sections[#sections + 1] = section
    elseif var.var and var.type and section then
      local current = input[var.var]
      local entry = {
        var = var.var,
        label = StripEscapes(var.label or var.var),
        type = var.type,
        value = current ~= nil and current or json.null,
        default = tab:GetDefaultState(var.var, type(current)),
        -- Only applies while that condition is live.
        conditional = (var.ifCond or var.ifSkillData or var.ifGemFamily) ~= nil,
      }
      if var.list then
        entry.choices = {}
        for _, choice in ipairs(var.list) do
          entry.choices[#entry.choices + 1] = { val = choice.val, label = StripEscapes(choice.label) }
        end
      end
      section.vars[#section.vars + 1] = entry
    end
  end
  return { sections = sections }
end

-- Write the input, rebuild the mod list, recalc. Type comes from PoB's table.
local function setConfigVar(params)
  local name, value = params.var, params.value
  if type(name) ~= 'string' then error('setConfigVar needs {var}') end
  if not configVars then configVars = LoadModule('Modules/ConfigOptions') end
  local spec
  for _, var in ipairs(configVars) do
    if var.var == name then spec = var end
  end
  if not spec then error('unknown config option ' .. name) end
  local tab = build.configTab
  local sets = tab.configSets[tab.activeConfigSetId]
  if spec.type == 'check' then
    sets.input[name] = value == true
  elseif spec.type == 'count' or spec.type == 'countAllowZero' or spec.type == 'integer' or spec.type == 'float' then
    local number = tonumber(value)
    if not number then error(name .. ' needs a number') end
    sets.input[name] = number
  elseif spec.type == 'list' then
    sets.input[name] = value
  else
    sets.input[name] = tostring(value)
  end
  recalc()
  return { stats = currentStats() }
end

-- Sorted ids of every allocated node. One click allocates a whole path.
local function allocatedIds()
  local ids = {}
  for id in pairs(build.spec.allocNodes) do ids[#ids + 1] = id end
  table.sort(ids)
  return ids
end

-- Render data for the canvas: 4912 nodes and ~1600 groups, sent once per session.
local function treeData()
  local spec = build.spec
  local tree = spec.tree
  -- Groups are keyed by a number but carry no id, so map table -> key once.
  local groupIds = {}
  for key, group in pairs(tree.groups) do groupIds[group] = key end
  local nodes = {}
  for id, node in pairs(spec.nodes) do
    -- json.null, not nil: a nil truncates the array. ~2500 nodes have no group or orbit.
    nodes[#nodes + 1] = {
      id = id,
      name = node.name,
      type = node.type,
      x = node.x,
      y = node.y,
      group = node.group and groupIds[node.group] or json.null,
      orbit = node.orbit or json.null,
      orbitIndex = node.orbitIndex or json.null,
      stats = node.sd or json.null,
      icon = node.icon or json.null,
      -- Masteries have no icon art, PoB draws this pattern behind them (PassiveTreeView.lua
      -- layer 15).
      effectImage = node.activeEffectImage or json.null,
      ascendancy = node.ascendancyName or json.null,
      -- The flag, not the modlist.
      notable = node.isNotable or false,
      mastery = node.type == 'Mastery',
      -- Only anoint notables carry a recipe, three oil names.
      recipe = node.recipe or json.null,
      -- Ascendancy nodes name their own frames (OracleFrameSmallAllocated).
      overlay = node.overlay and node.overlay.alloc and {
        normal = node.overlay.unalloc,
        path = node.overlay.path,
        alloc = node.overlay.alloc,
      } or json.null,
    }
  end
  local groups = {}
  for _, group in pairs(tree.groups) do
    groups[#groups + 1] = {
      id = groupIds[group],
      x = group.x,
      y = group.y,
      nodes = group.n,
      orbits = group.oo,
      ascendancy = group.ascendancyName,
    }
  end
  -- Edges as [fromId, toId, orbit], fromId < toId so each connector is sent once. The orbit sign
  -- picks the side of the chord the arc bulges to (PassiveTree.lua BuildConnector).
  local orbitOf = {}
  for id, node in pairs(spec.nodes) do
    for _, connection in ipairs(node.connections or {}) do
      -- Recorded on both nodes.
      orbitOf[id .. ':' .. connection.id] = connection.orbit or 0
      orbitOf[connection.id .. ':' .. id] = connection.orbit or 0
    end
  end
  local links = {}
  for id, node in pairs(spec.nodes) do
    for _, other in ipairs(node.linked) do
      -- PoB links nodes for pathing where it draws no connector (PassiveTree.lua:283-322).
      -- Drawing those puts a line across the whole tree from each ascendancy start.
      if other.id > id
        and node.type ~= 'OnlyImage' and other.type ~= 'OnlyImage'
        and node.ascendancyName == other.ascendancyName
        and node.classesStart == nil and other.classesStart == nil
      then
        links[#links + 1] = { id, other.id, orbitOf[id .. ':' .. other.id] or 0 }
      end
    end
  end
  -- One 1500x1500 painting per class and per ascendancy.
  local function plate(background)
    if not background then return json.null end
    return {
      image = background.image,
      x = background.x,
      y = background.y,
      width = background.width,
      height = background.height,
      -- PoB draws BGTreeActive rotated toward the start node, then BGTree over it.
      active = background.active and { width = background.active.width, height = background.active.height } or json.null,
      bg = background.bg and { width = background.bg.width, height = background.bg.height } or json.null,
    }
  end
  local classes = {}
  -- `tree.classes` is keyed by integerId and not dense, ipairs stops at 2.
  local classList = {}
  for _, class in pairs(tree.classes) do classList[#classList + 1] = class end
  table.sort(classList, function(a, b) return a.integerId < b.integerId end)
  for _, class in ipairs(classList) do
    local ascendancies = {}
    for _, ascendancy in pairs(class.ascendancies or {}) do
      ascendancies[#ascendancies + 1] = {
        name = ascendancy.name,
        plate = plate(ascendancy.background),
        -- Lich and Abyssal Lich share a painting and replace each other.
        replace = ascendancy.replace or json.null,
        replaceBy = ascendancy.replaceBy or json.null,
      }
    end
    table.sort(ascendancies, function(a, b) return a.name < b.name end)
    classes[#classes + 1] = {
      name = class.name,
      id = class.integerId,
      start = class.startNodeId,
      plate = plate(class.background),
      ascendancies = ascendancies,
    }
  end
  return {
    treeVersion = tree.treeVersion,
    nodes = nodes,
    groups = groups,
    links = links,
    classes = classes,
    constants = {
      orbitRadii = tree.orbitRadii,
      skillsPerOrbit = tree.skillsPerOrbit,
    },
    allocated = allocatedIds(),
    className = spec.curClassName,
    ascendClassName = spec.curAscendClassName,
  }
end

local function allocNode(params)
  local id = tonumber(params.id)
  if not id then error('allocNode needs {id}') end
  local node = build.spec.nodes[id]
  if not node then error('no such node ' .. tostring(params.id)) end
  if node.alloc then return { ok = true, id = id, allocated = allocatedIds(), stats = currentStats() } end
  -- AllocNode walks the shortest path, so one click allocates a whole path (TreeTab.lua:855).
  -- With no path (ascendancy node before one is picked, or a mastery) it does nothing: reply no,
  -- keep the tree.
  build.spec:AllocNode(node)
  if not node.alloc then return { ok = false, id = id, allocated = allocatedIds(), stats = currentStats() } end
  recalc()
  return { ok = true, id = id, allocated = allocatedIds(), stats = currentStats() }
end

local function deallocNode(params)
  local id = tonumber(params.id)
  if not id then error('deallocNode needs {id}') end
  local node = build.spec.nodes[id]
  if not node then error('no such node ' .. tostring(params.id)) end
  build.spec:DeallocNode(node)
  recalc()
  return { ok = true, id = id, allocated = allocatedIds(), stats = currentStats() }
end

local function selectClass(params)
  local name = params.className
  if type(name) ~= 'string' then error('selectClass needs {className}') end
  -- Keyed by integerId (1,2,3,6,7,8,9,10,11), ipairs stops at the missing 4.
  local classId
  for _, class in pairs(build.spec.tree.classes) do
    if class.name == name then classId = class.integerId end
  end
  if not classId then error('unknown class ' .. name) end
  -- Allocates the class start node and resets the tree (PassiveSpec.lua:634).
  build.spec:SelectClass(classId)
  recalc()
  return { className = name, ascendClassName = build.spec.curAscendClassName, stats = currentStats() }
end

-- SelectAscendClass(0) is "none" (PassiveSpec.lua:655), it resets the start node either way.
local function selectAscendancy(params)
  local name = params.ascendClassName
  local spec = build.spec
  local id = 0
  if name and name ~= '' and name ~= 'None' then
    for ascendId, ascendancy in pairs((spec.curClass or {}).classes or {}) do
      if ascendancy.name == name then id = ascendId end
    end
    if id == 0 then error('unknown ascendancy ' .. tostring(name)) end
  end
  spec:SelectAscendClass(id)
  recalc()
  return { ascendClassName = spec.curAscendClassName, stats = currentStats() }
end

-- PoB keeps socket groups per skill set, `build.mainSocketGroup` (1-based) picks the one the
-- calcs tab reads. Groups are built as ImportTab.lua:660-724 does.
local function socketGroups()
  return build.skillsTab.skillSets[build.skillsTab.activeSkillSetId].socketGroupList
end

local function gemSummary(gemInstance)
  return {
    name = gemInstance.nameSpec,
    gemId = gemInstance.gemId,
    level = gemInstance.level,
    quality = gemInstance.quality,
    enabled = gemInstance.enabled and true or false,
    support = gemInstance.gemData and gemInstance.gemData.grantedEffect
      and gemInstance.gemData.grantedEffect.support or false,
    color = gemInstance.color,
  }
end

local function skillsData()
  local groups = {}
  for index, group in ipairs(socketGroups()) do
    local gems = {}
    for _, gemInstance in ipairs(group.gemList) do gems[#gems + 1] = gemSummary(gemInstance) end
    groups[index] = {
      index = index,
      label = group.label,
      enabled = group.enabled and true or false,
      main = index == build.mainSocketGroup,
      gems = gems,
    }
  end
  return { groups = groups, main = build.mainSocketGroup, stats = currentStats() }
end

-- Every gem a build can socket, 966 entries, so the UI needs no copy. Filter on gem type, not
-- `naturalMaxLevel`: all 567 supports carry 1 there.
-- shortcut: duplicate gems (Poison I vs Poison II) all appear, the UI groups by name.
local function gemList()
  local gems = {}
  for _, gem in pairs(build.data.gems) do
    if gem.name and gem.name ~= '' and gem.gemType ~= 'Metadata' then
      gems[#gems + 1] = {
        name = gem.name,
        id = gem.id,
        skillId = gem.grantedEffectId,
        -- Supports report 1, every gem caps at 20.
        level = math.max(gem.naturalMaxLevel or 0, 20),
        support = gem.grantedEffect and gem.grantedEffect.support or false,
        reqStr = gem.reqStr,
        reqDex = gem.reqDex,
        reqInt = gem.reqInt,
      }
    end
  end
  table.sort(gems, function(a, b) return a.name < b.name end)
  return { gems = gems }
end

local function findGem(name)
  for _, gem in pairs(build.data.gems) do
    if gem.name == name then return gem end
  end
end

-- One socket group per call, like a link in game. A typo is an error, not an empty group.
local function addSkillGroup(params)
  local names = params.names
  if type(names) ~= 'table' or #names == 0 then error('addSkillGroup needs {names:[...]}') end
  local tab = build.skillsTab
  local group = {
    enabled = true,
    includeInFullDPS = false,
    mainActiveSkill = 1,
    mainActiveSkillCalcs = 1,
    label = params.label or '',
    gemList = {},
  }
  for index, name in ipairs(names) do
    local gem = findGem(name)
    if not gem then error('unknown gem: ' .. tostring(name)) end
    if index == 1 and gem.grantedEffect and gem.grantedEffect.support then
      error(gem.name .. ' is a support gem; the first gem in a group must be a skill')
    end
    local level = tonumber(params.level) or gem.naturalMaxLevel or 20
    group.gemList[index] = {
      nameSpec = gem.name,
      gemId = gem.id,
      skillId = gem.grantedEffectId,
      level = level,
      quality = 0,
      enabled = true,
      enableGlobal1 = true,
      enableGlobal2 = false,
      count = 1,
    }
  end
  tab:ProcessSocketGroup(group)
  local groups = socketGroups()
  groups[#groups + 1] = group
  tab:SetDisplayGroup(group)
  -- A new group becomes the one the calcs tab reads.
  build.mainSocketGroup = #groups
  recalc()
  return skillsData()
end

local function removeSkillGroup(params)
  local index = tonumber(params.index)
  local groups = socketGroups()
  if not index or not groups[index] then error('no skill group at index ' .. tostring(params.index)) end
  table.remove(groups, index)
  build.mainSocketGroup = math.max(1, math.min(build.mainSocketGroup, math.max(#groups, 1)))
  recalc()
  return skillsData()
end

-- Shared by the per-gem and per-group edits, a bad index must be an error.
local function findGroup(index)
  local groups = socketGroups()
  local group = groups[tonumber(index) or 0]
  if not group then error('no skill group at index ' .. tostring(index)) end
  return group
end

local function findGemInstance(group, gemIndex)
  local gemInstance = group.gemList[tonumber(gemIndex) or 0]
  if not gemInstance then error('no gem at index ' .. tostring(gemIndex)) end
  return gemInstance
end

local function setSkillGroup(params)
  local index = tonumber(params.index)
  local groups = socketGroups()
  if not index or not groups[index] then error('no skill group at index ' .. tostring(params.index)) end
  build.mainSocketGroup = index
  build.skillsTab:SetDisplayGroup(groups[index])
  recalc()
  return skillsData()
end

local function setGemLevel(params)
  local gemInstance = findGemInstance(findGroup(params.group), params.gem)
  local level = tonumber(params.level)
  if not level then error('setGemLevel needs {level}') end
  gemInstance.level = level
  local maxLevel = gemInstance.gemData and gemInstance.gemData.naturalMaxLevel
  if maxLevel and level > maxLevel then
    error(('level %d exceeds %s max level %d'):format(level, gemInstance.nameSpec, maxLevel))
  end
  recalc()
  return skillsData()
end

-- 20 for most gems, 23 for the ones that raise it.
local function setGemQuality(params)
  local gemInstance = findGemInstance(findGroup(params.group), params.gem)
  local quality = tonumber(params.quality)
  if not quality then error('setGemQuality needs {quality}') end
  if quality < 0 or quality > 40 then error('quality ' .. tostring(quality) .. ' is out of range') end
  gemInstance.quality = math.floor(quality)
  recalc()
  return skillsData()
end

local function setGroupEnabled(params)
  local group = findGroup(params.index)
  if type(params.enabled) ~= 'boolean' then error('setGroupEnabled needs {enabled:boolean}') end
  group.enabled = params.enabled
  recalc()
  return skillsData()
end

local function renameSkillGroup(params)
  local group = findGroup(params.index)
  if type(params.label) ~= 'string' then error('renameSkillGroup needs {label}') end
  group.label = params.label
  recalc()
  return skillsData()
end

-- Crafting odds: mod tables and spawn weights are loaded, so a mod's chance is a weight sum
-- over the pool its base's tags allow. Arithmetic stays in TS, these only hand over tables.
local AFFIX_TYPES = { Prefix = true, Suffix = true }

-- Mods that can land on a rare of this base at this level, as flat tiers. Plain item mods only,
-- runes/corruption/desecrated come from their own currency. `realWeights` is poe2db's per-slot
-- weights (scripts/weights.js): PoB's weightVal is 0 or 1 (which base a tier rolls on, never how
-- often), so without it the pool is flat and the odds too generous.
local function eligibleTiers(base, ilvl, realWeights)
  local tiers = {}
  for id, mod in pairs(build.data.itemMods.Item) do
    if AFFIX_TYPES[mod.type] and not mod.unique and (mod.level or 0) <= ilvl then
      -- Same rule as ItemClass:GetModSpawnWeight: first weightKey the base has wins.
      local weight = 0
      for i, key in ipairs(mod.weightKey or {}) do
        if base.tags[key] then
          weight = (mod.weightVal or {})[i] or 0
          break
        end
      end
      if weight > 0 and mod[1] then
        local real = realWeights and realWeights[id]
        tiers[#tiers + 1] = {
          id = id,
          type = mod.type,
          group = mod.group or id,
          text = mod[1],
          level = mod.level or 1,
          weight = real or weight,
          weighed = real ~= nil,
          -- The mod's tags: what a catalyst quality enhances and what the trade site calls its
          -- type ("attack", "caster", ...). Empty on most mods.
          tags = mod.modTags or {},
        }
      end
    end
  end
  return tiers
end

-- A tier's text states its roll as "(5-8)", what a player types and the pool picker shows.
local function craftMods(params)
  local base = build.data.itemBases[params.base]
  if not base then error('unknown base: ' .. tostring(params.base)) end
  local ilvl = tonumber(params.ilvl) or 100
  local tiers = eligibleTiers(base, ilvl, params.weights)
  local counts = { Prefix = 0, Suffix = 0 }
  for _, tier in ipairs(tiers) do counts[tier.type] = counts[tier.type] + 1 end
  return { base = params.base, ilvl = ilvl, prefixes = counts.Prefix, suffixes = counts.Suffix, tiers = tiers }
end

-- Every base some ordinary affix can roll on. Flasks, jewels and charms draw from their own
-- tables (ModFlask, ModJewel, ModCharm), so they are left out rather than offered empty.
local function craftBases()
  -- One pass over the mods: which base tags have any affix at all.
  local rolled = {}
  for _, mod in pairs(build.data.itemMods.Item) do
    if AFFIX_TYPES[mod.type] and not mod.unique then
      for i, key in ipairs(mod.weightKey or {}) do
        if ((mod.weightVal or {})[i] or 0) > 0 then rolled[key] = true end
      end
    end
  end
  local bases = {}
  for name, base in pairs(build.data.itemBases) do
    if not base.hidden and not base.unique and base.type then
      local any = false
      for tag in pairs(base.tags or {}) do
        if rolled[tag] then any = true break end
      end
      if any then
        bases[#bases + 1] = { name = name, type = base.type, tags = base.tags, socketLimit = base.socketLimit or 0 }
      end
    end
  end
  table.sort(bases, function(a, b) return a.name < b.name end)
  return { bases = bases }
end

-- The in-game BuildPlanner format. PoB 0.24.0 ships the writer, so this only picks the sets.
local buildExportModule
local function buildExport(params)
  if not buildExportModule then buildExportModule = require('Modules.BuildExportPoE2') end
  if not (build.treeTab and build.skillsTab and build.itemsTab) then
    error('load a build before exporting it')
  end
  local name = params.name
  if type(name) ~= 'string' or name == '' then name = build.buildName end
  -- The three sets the panels show, which is what an export means.
  local selection = {
    specIndex = build.treeTab.activeSpec,
    skillSetId = build.skillsTab.activeSkillSetId,
    itemSetId = build.itemsTab.activeItemSetId,
  }
  local json, err = buildExportModule.Export(build, {
    name = name,
    author = params.author,
    description = params.description,
    useGeneratedItemText = true,
  }, selection)
  if not json then error(err) end
  local spec = build.treeTab.specList[selection.specIndex]
  -- PoB decides the folder and name (DefaultDir() on Windows, the script path elsewhere), so the
  -- whole path travels back rather than being rebuilt here or in Rust.
  local path = buildExportModule.BuildPath(name, spec and spec.treeVersion)
  return { json = json, path = path }
end

local handlers = {
  ping = function() return { pong = true, version = launch and launch.versionNumber } end,
  craftBases = craftBases,
  craftMods = craftMods,
  import = importCode,
  setItem = setItem,
  clearItem = clearItem,
  items = itemsData,
  setConfig = setConfig,
  config = configData,
  setConfigVar = setConfigVar,
  stats = statsFor,
  breakdown = breakdown,
  tree = treeData,
  allocNode = allocNode,
  deallocNode = deallocNode,
  selectClass = selectClass,
  selectAscendancy = selectAscendancy,
  skills = skillsData,
  gems = gemList,
  addSkillGroup = addSkillGroup,
  removeSkillGroup = removeSkillGroup,
  setSkillGroup = setSkillGroup,
  setGemLevel = setGemLevel,
  setGemQuality = setGemQuality,
  setGroupEnabled = setGroupEnabled,
  renameSkillGroup = renameSkillGroup,
  -- SaveDB is pure Lua here, Rust compresses and base64s the XML.
  code = function() return { xml = build:SaveDB('code') } end,
  buildExport = buildExport,
}

-- One empty level-1 build before serving.
local initOk, initErr = pcall(function()
  newBuild()
  recalc()
end)
if not initOk then
  fatal(0, 'init: ' .. tostring(initErr))
end
io.stderr:write('engine: ready\n')
reply({ id = 0, result = { ready = true } })

-- One request line in, one reply line out. Both hosts dispatch through here.
local function handle(line)
  local request, decodeErr = json.decode(line)
  if not request then
    return json.encode({ id = 0, error = { message = 'bad json: ' .. tostring(decodeErr) } })
  end
  if request.method == 'shutdown' then
    return json.encode({ id = request.id, result = { bye = true } })
  end
  local handler = handlers[request.method]
  if not handler then
    return json.encode({ id = request.id, error = { message = 'unknown method ' .. tostring(request.method) } })
  end
  local called, result = pcall(handler, request.params or {})
  if called then
    return json.encode({ id = request.id, result = result or json.null })
  end
  return json.encode({ id = request.id, error = { message = tostring(result) } })
end

if EMBEDDED then
  return { handle = handle }
end

for line in io.stdin:lines() do
  if line ~= '' then
    io.stdout:write(handle(line), '\n')
    io.stdout:flush()
    if line:find('"shutdown"', 1, true) then break end
  end
end
