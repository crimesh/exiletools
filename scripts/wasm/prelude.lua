-- What LuaJIT gives PoB for free, spelled out for Lua 5.2. Runs before `shim.lua`, which
-- `engine.lua` requires itself.
unpack = table.unpack
loadstring = load
bit = {
  lshift = bit32.lshift,
  rshift = bit32.rshift,
  band = bit32.band,
  bor = bit32.bor,
  bxor = bit32.bxor,
  bnot = bit32.bnot,
  tobit = bit32.tobit,
}
jit = { opt = { start = function() end, stop = function() end } }
arg = {}

-- 5.2 dropped the 5.1 environment functions; `Classes/` still calls both.
if not setfenv then
  local function findenv(f)
    local level = 1
    repeat
      local name, value = debug.getupvalue(f, level)
      if name == '_ENV' then return level, value end
      level = level + 1
    until name == nil
  end
  getfenv = function(f) return (select(2, findenv(f)) or _G) end
  setfenv = function(f, t)
    local level = findenv(f)
    if level then debug.setupvalue(f, level, t) end
    return f
  end
end

package.path = '/app/lua/?.lua;/app/pob/src/?.lua;/app/pob/runtime/lua/?.lua;/app/pob/runtime/lua/?/init.lua;;'

EXILETOOLS_EMBEDDED = true
-- The desktop host runs the engine with `vendor/pob/src` as its cwd, so that is what relative
-- paths and `dofile('HeadlessWrapper.lua')` mean here too.
POB_SRC = '/app/pob/src'

-- PoB opens data files by relative path, which the preloaded FS does not resolve.
local rawOpen = io.open
io.open = function(name, mode)
  if type(name) == 'string' and name:sub(1, 1) ~= '/' then name = POB_SRC .. '/' .. name end
  return rawOpen(name, mode)
end
