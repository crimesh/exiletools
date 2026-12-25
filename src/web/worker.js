/** Owns the wasm engine so a 1 s `import` does not freeze the page. Speaks the same
 *  `{id, method, params}` protocol `engine.lua` speaks on stdin, so no Lua had to change.
 *  Plain JS, not TS: Emscripten's own `lua52.js` ships no types for `createHost` or `ccall`. */
import createHost from "./pob/lua52.js";
import wasmUrl from "./pob/lua52.wasm?url";
import dataUrl from "./pob/lua52.data?url";

let host;
let ready;

const boot = async () => {
  if (!ready) {
    ready = (async () => {
      // The chunk is bundled, so neither binary sits beside it: both are emitted assets.
      host = await createHost({
        locateFile: (path) => (path.endsWith(".wasm") ? wasmUrl : dataUrl),
      });
      const ok = host.ccall(
        "host_boot",
        "number",
        ["string", "string"],
        ["/app/lua/prelude.lua", "/app/lua/engine.lua"],
      );
      if (!ok) throw new Error("the engine did not start");
      return host;
    })();
  }
  return ready;
};

self.onmessage = async (event) => {
  const { id, method, params } = event.data;
  try {
    const module = await boot();
    const reply = module.ccall(
      "host_call",
      "string",
      ["string"],
      [JSON.stringify({ id, method, params: params ?? {} })],
    );
    self.postMessage({ id, reply });
  } catch (error) {
    // A thrown boot is the only failure the protocol cannot carry, so it goes back as one.
    self.postMessage({ id, reply: JSON.stringify({ id, error: { message: String(error) } }) });
  }
};
