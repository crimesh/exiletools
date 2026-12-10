-- Lets an unmodified PoB tree boot under plain LuaJIT: PoB files start with `#@ SimpleGraphic`,
-- which LuaJIT rejects, so the loaders are wrapped instead of patching vendored sources.

local l_dofile, l_loadfile = dofile, loadfile

-- Only a leading shebang line is dropped.
local function read_without_shebang(path)
  local file, err = io.open(path, 'rb')
  if not file then return nil, err end
  local text = file:read('*a')
  file:close()
  return (text:gsub('^#[^\n]*\n', '', 1))
end

-- nil on success (loadfile's contract), so `local f = loadfile(p)` keeps working.
local function loadfile_without_shebang(path)
  local text, err = read_without_shebang(path)
  if not text then return nil, err end
  return loadstring(text, '@' .. path)
end

dofile = function(path)
  local chunk, err = loadfile_without_shebang(path)
  if not chunk then error(err, 2) end
  return chunk()
end

loadfile = loadfile_without_shebang

-- PoB's clock. `_SimpleGraphic.def.lua` stubs `GetTime` to 0, so budgets comparing against it
-- (`Classes/CalcsTab.lua:671`, `Modules/Common.lua:657` pairsYield) never yield. Patched after the
-- stub exists, and os.clock because the budgets time work and nothing blocks mid-calc.
local shimDofile = dofile
dofile = function(path)
  local result = shimDofile(path)
  if type(path) == 'string' and path:find('_SimpleGraphic%.def%.lua$') then
    GetTime = function() return os.clock() * 1000 end
  end
  return result
end

return {
  strip = read_without_shebang,
  -- Originals, for anything that must bypass the shim.
  rawDofile = l_dofile,
  rawLoadfile = l_loadfile,
}
