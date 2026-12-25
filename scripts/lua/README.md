# Lua patches for the browser engine

`scripts/lua.sh` (`pnpm lua`) downloads PUC-Rio Lua 5.2.4, verifies its official checksum, and applies
these three patches into the gitignored `vendor/lua`. Nothing here is a fork: each patch is the
smallest change that makes Path of Building's own sources run on stock Lua 5.2.

| Patch       | Why                                                                                                                                                                   |
| ----------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `lparser.c` | `+=`, `-=`, `*=`, `/=`, `%=` and `..=` — LuaJIT syntax, which 23 sites in 9 PoB files use. Carried from `atty303/lua@pob-web`, which itself carries LuaJIT's grammar. |
| `lstrlib.c` | Lua 5.2 rejects a float for `%d` and a bare `%` in a `gsub` replacement; LuaJIT, which PoB targets, accepts both. `CalcDefence.lua` formats a float.                  |
| `luaconf.h` | Renames `_ENV` so `runtime/lua/dkjson.lua:61` can do `local _ENV = nil` the way it does under LuaJIT.                                                                 |

Each applies to a clean 5.2.4 tarball only. `patch` fails on a hunk that does not match, and `scripts/lua.sh`
turns that into a build error naming the patch, so a version bump cannot silently half-apply.

Lua is MIT; the full notice is at the end of `vendor/lua/src/lua.h`.
