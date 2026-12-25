// The browser host: boots `engine.lua` in a Lua 5.2 state and hands each request through
// `handle()`, the same entry point the LuaJIT child uses for stdin. One state, so a request that
// mutates the build is seen by the next one, exactly as on the desktop.
#include <emscripten.h>
#include <emscripten/heap.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "lauxlib.h"
#include "lua.h"
#include "lualib.h"

static lua_State *L;
static lua_State *co;
static char *reply;

// Returns 1 when the engine is ready, and prints why when it is not.
EMSCRIPTEN_KEEPALIVE
int host_boot(const char *prelude, const char *engine) {
  if (L) return 1;
  L = luaL_newstate();
  luaL_openlibs(L);
  if (luaL_dofile(L, prelude) != LUA_OK) {
    fprintf(stderr, "prelude: %s\n", lua_tostring(L, -1));
    return 0;
  }
  if (luaL_dofile(L, engine) != LUA_OK) {
    fprintf(stderr, "engine: %s\n", lua_tostring(L, -1));
    return 0;
  }
  // `engine.lua` returns `{ handle = handle }` when embedded.
  lua_getfield(L, -1, "handle");
  lua_remove(L, -2);
  if (!lua_isfunction(L, -1)) {
    fprintf(stderr, "engine: no handle\n");
    return 0;
  }
  // A thread, so a request that runs out of stack does not take the state with it.
  co = lua_newthread(L);
  lua_pushvalue(L, -2);
  lua_xmove(L, co, 1);
  lua_pop(L, 1);
  return 1;
}

// One JSON line in, one out. The result lives until the next call.
EMSCRIPTEN_KEEPALIVE
const char *host_call(const char *json) {
  free(reply);
  reply = NULL;
  lua_pushvalue(co, 1);
  lua_pushstring(co, json);
  if (lua_pcall(co, 1, 1, 0) != LUA_OK) {
    const char *err = lua_tostring(co, -1);
    reply = strdup(err ? err : "lua error");
    lua_pop(co, 1);
    return reply;
  }
  const char *out = lua_tostring(co, -1);
  reply = strdup(out ? out : "");
  lua_pop(co, 1);
  return reply;
}

// The state's stack depth and the heap, so a leak shows up as a number instead of a crash.
EMSCRIPTEN_KEEPALIVE
int host_stack(void) { return L ? lua_gettop(L) : -1; }

EMSCRIPTEN_KEEPALIVE
int host_heap_mb(void) { return (int)(emscripten_get_heap_size() / (1024 * 1024)); }
