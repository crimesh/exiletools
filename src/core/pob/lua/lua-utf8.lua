-- Stands in for the `lua-utf8` rock, which PoB needs for number formatting (Common.lua:743-757) and
-- the text caret. Byte-oriented: wrong for multi-byte text, fine because the engine formats ASCII.
-- shortcut: ASCII-only, install the real rock if the UI renders non-ASCII numbers.
local M = {}

M.reverse = function(s) return (s:reverse()) end
M.gsub = function(...) return (string.gsub(...)) end
M.find = function(...) return (string.find(...)) end
M.sub = function(...) return (string.sub(...)) end
M.match = function(...) return (string.match(...)) end

-- Byte-wise, matches lua-utf8's utf8.next(s, i, dir).
function M.next(s, i, dir)
  i = i or 1
  if i < 1 or i > #s + 1 then return nil end
  return i + (dir or 1)
end

return M
