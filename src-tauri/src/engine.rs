//! In-process Path of Building supervisor and its IPC surface.
//!
//! LuaJIT is linked in, so no external interpreter. Calls are serialized: PoB keeps one global
//! `build` table and `engine.lua` is the only dispatcher. Commands go straight to Lua.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use base64::Engine as _;
use serde_json::{Value, json};
use tauri::State;

/// One method per `engine.lua` handler: snake_case Rust name, wire string that Lua also uses.
macro_rules! path {
    ($($rust:ident => $method:literal),* $(,)?) => {
        impl EngineState {
            $(
                fn $rust(&self, params: Option<Value>) -> Result<Value, String> {
                    self.with(|engine| engine.call($method, params))
                }
            )*
        }
    };
}

path!(
    ping => "ping",
    import_build => "import",
    set_item => "setItem",
    clear_item => "clearItem",
    items => "items",
    stats => "stats",
    code => "code",
    build_export => "buildExport",
    tree => "tree",
    alloc_node => "allocNode",
    dealloc_node => "deallocNode",
    select_class => "selectClass",
    select_ascendancy => "selectAscendancy",
    config => "config",
    set_config_var => "setConfigVar",
    skills => "skills",
    gems => "gems",
    craft_bases => "craftBases",
    craft_mods => "craftMods",
    add_skill_group => "addSkillGroup",
    remove_skill_group => "removeSkillGroup",
    set_skill_group => "setSkillGroup",
    set_gem_level => "setGemLevel",
    set_gem_quality => "setGemQuality",
    set_group_enabled => "setGroupEnabled",
    rename_skill_group => "renameSkillGroup",
    breakdown => "breakdown",
);

/// A hung calc must never wedge the caller. Same 30 s the TypeScript supervisor allows.
const CALL_TIMEOUT_MS: u64 = 30_000;

/// A request in flight, so a call that never returns cannot also swallow the answer.
struct Request {
    /// The JSON request `engine.lua`'s dispatcher expects.
    payload: String,
    /// The answer, once the Lua thread has one.
    reply: std::sync::mpsc::Sender<Result<String, String>>,
}

struct Engine {
    /// The only handle to the Lua state, which the worker thread owns.
    requests: std::sync::mpsc::Sender<Request>,
    /// How long a single call may take before the caller gives up on it.
    timeout: std::time::Duration,
}

/// Runs Lua on its own thread so a hung call can be abandoned.
///
/// A deadline inside Lua is not an option: `debug.sethook` turns LuaJIT off, and a hook cannot
/// fire inside a blocking C call. Cost: one wedged thread, since a Lua state cannot be killed.
fn spawn_worker(lua: mlua::Lua, handle: mlua::Function) -> std::sync::mpsc::Sender<Request> {
    let (tx, rx) = std::sync::mpsc::channel::<Request>();
    std::thread::Builder::new()
        .name("pob-engine".into())
        // PoB calcs a deep tree, the default 2 MB is not enough headroom.
        .stack_size(16 * 1024 * 1024)
        .spawn(move || {
            // Held so the Lua state outlives the loop, and dropped with it.
            let _lua = lua;
            while let Ok(request) = rx.recv() {
                let reply = handle
                    .call::<String>(request.payload)
                    .map_err(|err| err.to_string());
                // A dead receiver means the caller gave up, which is not an error here.
                let _ = request.reply.send(reply);
            }
        })
        .expect("spawn the engine thread");
    tx
}

/// Where the Lua side lives: a packaged bundle resource, or the dev checkout in place.
pub struct EnginePaths {
    pub lua_dir: PathBuf,
    pub pob_root: PathBuf,
}

impl EnginePaths {
    /// `engine_root` holds `lua/engine.lua` plus a bundled `pob/`, or a dev `vendor/pob` three up.
    pub fn resolve(engine_root: &Path) -> Self {
        let bundled_pob = engine_root.join("pob");
        if bundled_pob.join("src").is_dir() && engine_root.join("lua").join("engine.lua").is_file()
        {
            return Self {
                lua_dir: engine_root.join("lua"),
                pob_root: bundled_pob,
            };
        }
        // `engine_root` is `src/core/pob` in dev, PoB is at the repo root: three levels up.
        Self {
            lua_dir: engine_root.join("lua"),
            pob_root: engine_root
                .join("..")
                .join("..")
                .join("..")
                .join("vendor")
                .join("pob"),
        }
    }
}

impl Engine {
    fn spawn(paths: &EnginePaths) -> Result<Self, String> {
        let EnginePaths { lua_dir, pob_root } = paths;
        let src_dir = pob_root.join("src");
        if !src_dir.is_dir() {
            return Err(format!(
                "PoB source missing at {}: run `pnpm pob`",
                src_dir.display()
            ));
        }
        let engine_lua = lua_dir.join("engine.lua");
        if !engine_lua.is_file() {
            return Err(format!("engine.lua missing at {}", engine_lua.display()));
        }

        let lua = mlua::Lua::new();
        // PoB's Main.lua indexes the global `arg`: a spawned luajit has one, embedded Lua none.
        let arg = lua.create_table().map_err(str_err)?;
        lua.globals().set("arg", arg).map_err(str_err)?;
        lua.globals()
            .set("EXILETOOLS_EMBEDDED", true)
            .map_err(str_err)?;

        // Set as data, not spliced into a Lua literal: on Windows a path is `C:\Users\…` and a
        // backslash before the `?` of `?.lua` is an invalid Lua escape. Forward slashes throughout.
        let pkg_lua = lua_path_of(lua_dir);
        let src_lua = lua_path_of(&src_dir);
        let root_lua = lua_path_of(pob_root);

        // The search lives in Lua below: each template is concatenated, then opened to check.
        let package: mlua::Table = lua.globals().get("package").map_err(str_err)?;
        package.set("path", "").map_err(str_err)?;

        // PoB opens `TreeData/<ver>/tree.lua` relatively: resolve against PoB's src, never by
        // changing the process working directory, which the webview also uses.
        lua.load(
            r#"
            -- An absolute path must be left alone. On Windows that is `C:\dir` as well as the
            -- two slash spellings, so testing only for a leading '/' would prepend POB_SRC to a
            -- drive-lettered path and lose the file.
            local function isAbsolute(name)
              local first = name:sub(1, 1)
              return first == '/' or first == '\\' or name:sub(2, 2) == ':'
            end
            local rawOpen = io.open
            io.open = function(name, mode)
              if type(name) == 'string' and not isAbsolute(name) then
                name = POB_SRC .. '/' .. name
              end
              return rawOpen(name, mode)
            end
            "#,
        )
        .exec()
        .map_err(|err| format!("io.open shim (source {src_lua}): {err}"))?;

        lua.globals()
            .set(
                "EXILETOOLS_MODULE_DIRS",
                lua.create_table().map_err(str_err)?,
            )
            .map_err(str_err)?;
        let dirs: mlua::Table = lua
            .globals()
            .get("EXILETOOLS_MODULE_DIRS")
            .map_err(str_err)?;
        for (index, dir) in [&pkg_lua, &src_lua, &format!("{root_lua}/runtime/lua")]
            .iter()
            .enumerate()
        {
            dirs.set(index + 1, dir.as_str()).map_err(str_err)?;
        }
        lua.globals()
            .set("POB_SRC", src_lua.clone())
            .map_err(str_err)?;

        lua.load(SEARCHER).exec().map_err(str_err)?;

        // PoB's loaders must skip the `#@ SimpleGraphic` first line: shim.lua does it, and has to
        // be in place before PoB loads.
        let shim_lua = lua_path_of(&lua_dir.join("shim.lua"));
        lua.globals()
            .set("EXILETOOLS_SHIM_LUA", shim_lua.clone())
            .map_err(str_err)?;
        lua.load("package.loaded['shim'] = dofile(EXILETOOLS_SHIM_LUA)")
            .exec()
            .map_err(|err| format!("shim load from {shim_lua}: {err}"))?;

        // Boots PoB and calcs one empty build. Paths go in as values, never into Lua literals:
        // `C:\Users\…` inside quotes is an invalid escape sequence.
        let engine_lua_text = lua_path_of(&engine_lua);
        lua.globals()
            .set("EXILETOOLS_ENGINE_LUA", engine_lua_text)
            .map_err(str_err)?;
        let exports: mlua::Table = lua
            .load("return dofile(EXILETOOLS_ENGINE_LUA)")
            .set_name("engine.lua")
            .eval()
            .map_err(|err| format!("engine boot: {err}"))?;
        let handle: mlua::Function = exports
            .get("handle")
            .map_err(|err| format!("engine boot: {err}"))?;

        let engine = Self {
            requests: spawn_worker(lua, handle),
            timeout: std::time::Duration::from_millis(CALL_TIMEOUT_MS),
        };
        engine.call("ping", None)?; // proves the dispatch path works before anyone relies on it
        Ok(engine)
    }

    fn call(&self, method: &str, params: Option<Value>) -> Result<Value, String> {
        let mut request = json!({ "id": 1, "method": method });
        if let Some(params) = params {
            request["params"] = params;
        }
        let (reply_tx, reply_rx) = std::sync::mpsc::channel();
        if self
            .requests
            .send(Request {
                payload: request.to_string(),
                reply: reply_tx,
            })
            .is_err()
        {
            return Err(format!("engine thread is gone, {method} not sent"));
        }
        let reply: String = match reply_rx.recv_timeout(self.timeout) {
            Ok(reply) => reply.map_err(|err| format!("engine call {method}: {err}"))?,
            Err(std::sync::mpsc::RecvTimeoutError::Timeout) => {
                return Err(format!(
                    "engine call {method} did not answer in {}ms, it is still running",
                    self.timeout.as_millis()
                ));
            }
            Err(std::sync::mpsc::RecvTimeoutError::Disconnected) => {
                return Err(format!("engine thread stopped during {method}"));
            }
        };
        let reply: Value = serde_json::from_str(&reply)
            .map_err(|err| format!("engine reply for {method}: {err}"))?;
        if !reply["error"].is_null() {
            return Err(reply["error"]["message"]
                .as_str()
                .unwrap_or("engine error")
                .to_string());
        }
        reply
            .get("result")
            .cloned()
            .filter(|value| !value.is_null())
            .ok_or_else(|| format!("engine sent no result for {method}"))
    }
}

fn str_err(err: impl std::fmt::Display) -> String {
    err.to_string()
}

/// Module searcher: concatenate each candidate, `io.open` it, then offer it to `require`.
/// A bad path can only mean "not found", and `package.path` stays populated.
const SEARCHER: &str = r#"
local dirs = EXILETOOLS_MODULE_DIRS
local templates, searchers = {}, {}

for i = 1, #dirs do
  templates[#templates + 1] = dirs[i] .. '/?.lua'
  templates[#templates + 1] = dirs[i] .. '/?/init.lua'
end
package.path = table.concat(templates, ';') .. ';;'

-- A Lua 5.1 searcher: return a loader and the path it came from, or a string saying why not.
local function search(name)
  local relative = name:gsub('%.', '/')
  for i = 1, #dirs do
    for _, suffix in ipairs({ '/?.lua', '/?/init.lua' }) do
      local path = dirs[i] .. suffix:gsub('%?', relative)
      local file = io.open(path, 'r')
      if file then
        file:close()
        return assert(loadfile(path)), path
      end
    end
  end
  return "\n\tno module '" .. name .. "' in " .. table.concat(dirs, ', ')
end

table.insert(package.loaders, 2, search)
"#;

/// A path as Lua sees it. Every path to Lua goes through here: a backslash in a `require`
/// template makes LuaJIT paste the module name in the wrong place.
fn lua_path_of(path: &Path) -> String {
    path.to_string_lossy().replace('\\', "/")
}

/// Lazily booted: a user who only price-checks should not pay for the planner's RSS.
pub struct EngineState {
    paths: EnginePaths,
    engine: Mutex<Option<Engine>>,
}

impl EngineState {
    pub fn new(engine_root: PathBuf) -> Self {
        Self {
            paths: EnginePaths::resolve(&engine_root),
            engine: Mutex::new(None),
        }
    }

    /// Boot PoB now so the first planner click does not pay. Runs on its own thread, nobody waits.
    pub fn boot(&self) -> Result<(), String> {
        self.with(|_| Ok(()))
    }

    fn with<T>(&self, f: impl FnOnce(&mut Engine) -> Result<T, String>) -> Result<T, String> {
        let mut guard = self
            .engine
            .lock()
            .map_err(|_| "engine lock poisoned".to_string())?;
        if guard.is_none() {
            *guard = Some(Engine::spawn(&self.paths)?);
        }
        f(guard.as_mut().expect("engine just started"))
    }
}

/// zlib XML in URL-safe base64, decoded here because HeadlessWrapper stubs Inflate out.
fn decode_code(code: &str) -> Result<String, String> {
    use base64::engine::general_purpose::URL_SAFE_NO_PAD as B64;
    // Codes from a link may use the standard alphabet, and padding is optional.
    let normalized = code.trim().replace('+', "-").replace('/', "_");
    let bytes = B64
        .decode(normalized.trim_end_matches('='))
        .map_err(|err| format!("not a PoB code: {err}"))?;
    let mut out = String::new();
    use std::io::Read as _;
    flate2::read::ZlibDecoder::new(bytes.as_slice())
        .read_to_string(&mut out)
        .map_err(|err| format!("not a PoB code: {err}"))?;
    Ok(out)
}

fn looks_like_xml(text: &str) -> bool {
    let head = text.trim_start();
    head.starts_with("<?xml") || head.starts_with("<PathOfBuilding")
}

/// Accepts either a share code or raw build XML, like the TypeScript helper does.
fn to_xml(code_or_xml: &str) -> Result<String, String> {
    if looks_like_xml(code_or_xml) {
        Ok(code_or_xml.to_string())
    } else {
        decode_code(code_or_xml)
    }
}

/// `ping` is a member of the macro above and the frontend's readiness probe.
#[tauri::command]
pub fn engine_ping(engine: State<'_, EngineState>) -> Result<Value, String> {
    engine.ping(None)
}

/// Import a PoB share code or build XML, reply with the stat sheet.
#[tauri::command]
pub fn engine_import(engine: State<'_, EngineState>, code: String) -> Result<Value, String> {
    engine.import_build(Some(json!({ "code": to_xml(&code)? })))
}

/// Equip item text. The slot is inferred from the base type when omitted.
#[tauri::command]
pub fn engine_set_item(
    engine: State<'_, EngineState>,
    text: String,
    slot: Option<String>,
) -> Result<Value, String> {
    engine.set_item(Some(json!({ "text": text, "slot": slot })))
}

/// Unequip one slot, reply with the whole gear grid.
#[tauri::command]
pub fn engine_clear_item(engine: State<'_, EngineState>, slot: String) -> Result<Value, String> {
    engine.clear_item(Some(json!({ "slot": slot })))
}

/// Every gear slot, null where empty.
#[tauri::command]
pub fn engine_items(engine: State<'_, EngineState>) -> Result<Value, String> {
    engine.items(None)
}

#[tauri::command]
pub fn engine_stats(engine: State<'_, EngineState>) -> Result<Value, String> {
    engine.stats(None)
}

/// The build as a share code, encoded here because `SaveDB` is pure Lua.
#[tauri::command]
pub fn engine_build_code(engine: State<'_, EngineState>) -> Result<Value, String> {
    let result = engine.code(None)?;
    let xml = result["xml"].as_str().ok_or("engine sent no xml")?;
    encode_code(xml).map(|code| json!(code))
}

/// Node geometry, groups, classes and what is allocated. ~5k nodes, sent once a session.
#[tauri::command]
pub fn engine_tree(engine: State<'_, EngineState>) -> Result<Value, String> {
    engine.tree(None)
}

/// PoB walks and allocates the shortest path itself.
#[tauri::command]
pub fn engine_alloc_node(engine: State<'_, EngineState>, id: u32) -> Result<Value, String> {
    engine.alloc_node(Some(json!({ "id": id })))
}

#[tauri::command]
pub fn engine_dealloc_node(engine: State<'_, EngineState>, id: u32) -> Result<Value, String> {
    engine.dealloc_node(Some(json!({ "id": id })))
}

/// Switching class resets the tree, as desktop PoB does.
#[tauri::command]
pub fn engine_select_class(
    engine: State<'_, EngineState>,
    class_name: String,
) -> Result<Value, String> {
    engine.select_class(Some(json!({ "className": class_name })))
}

/// Empty name clears it.
#[tauri::command]
pub fn engine_select_ascendancy(
    engine: State<'_, EngineState>,
    ascend_class_name: String,
) -> Result<Value, String> {
    engine.select_ascendancy(Some(json!({ "ascendClassName": ascend_class_name })))
}

/// PoB's config options and their current values.
#[tauri::command]
pub fn engine_config(engine: State<'_, EngineState>) -> Result<Value, String> {
    engine.config(None)
}

/// The value type is decided engine-side.
#[tauri::command]
pub fn engine_set_config_var(
    engine: State<'_, EngineState>,
    var: String,
    value: Value,
) -> Result<Value, String> {
    engine.set_config_var(Some(json!({ "var": var, "value": value })))
}

#[tauri::command]
pub fn engine_skills(engine: State<'_, EngineState>) -> Result<Value, String> {
    engine.skills(None)
}

/// The gem catalogue, 970 entries, for autocomplete.
#[tauri::command]
pub fn engine_gems(engine: State<'_, EngineState>) -> Result<Value, String> {
    engine.gems(None)
}

/// Armour and jewellery bases, for the crafting screen.
#[tauri::command]
pub fn engine_craft_bases(engine: State<'_, EngineState>) -> Result<Value, String> {
    engine.craft_bases(None)
}

/// Weighted mod pool of one base at one ilvl. `weights` is the game's per-tier spawn weight,
/// or omitted for PoB's flat weight of 1.
#[tauri::command]
pub fn engine_craft_mods(
    engine: State<'_, EngineState>,
    base: String,
    ilvl: u32,
    weights: Option<HashMap<String, u32>>,
) -> Result<Value, String> {
    let mut params = json!({ "base": base, "ilvl": ilvl });
    if let Some(weights) = weights {
        params["weights"] = json!(weights);
    }
    engine.craft_mods(Some(params))
}

#[tauri::command]
pub fn engine_add_skill_group(
    engine: State<'_, EngineState>,
    names: Vec<String>,
    level: Option<u32>,
) -> Result<Value, String> {
    let mut params = json!({ "names": names });
    if let Some(level) = level {
        params["level"] = json!(level);
    }
    engine.add_skill_group(Some(params))
}

#[tauri::command]
pub fn engine_remove_skill_group(
    engine: State<'_, EngineState>,
    index: u32,
) -> Result<Value, String> {
    engine.remove_skill_group(Some(json!({ "index": index })))
}

#[tauri::command]
pub fn engine_set_skill_group(engine: State<'_, EngineState>, index: u32) -> Result<Value, String> {
    engine.set_skill_group(Some(json!({ "index": index })))
}

#[tauri::command]
pub fn engine_set_gem_level(
    engine: State<'_, EngineState>,
    group: u32,
    gem: u32,
    level: u32,
) -> Result<Value, String> {
    engine.set_gem_level(Some(json!({ "group": group, "gem": gem, "level": level })))
}

#[tauri::command]
pub fn engine_set_gem_quality(
    engine: State<'_, EngineState>,
    group: u32,
    gem: u32,
    quality: u32,
) -> Result<Value, String> {
    engine.set_gem_quality(Some(
        json!({ "group": group, "gem": gem, "quality": quality }),
    ))
}

#[tauri::command]
pub fn engine_set_group_enabled(
    engine: State<'_, EngineState>,
    index: u32,
    enabled: bool,
) -> Result<Value, String> {
    engine.set_group_enabled(Some(json!({ "index": index, "enabled": enabled })))
}

#[tauri::command]
pub fn engine_rename_skill_group(
    engine: State<'_, EngineState>,
    index: u32,
    label: String,
) -> Result<Value, String> {
    engine.rename_skill_group(Some(json!({ "index": index, "label": label })))
}

/// PoB's breakdown of a stat, as the Calcs tab shows it.
#[tauri::command]
pub fn engine_breakdown(engine: State<'_, EngineState>, key: String) -> Result<Value, String> {
    engine.breakdown(Some(json!({ "key": key })))
}

/// The game's own `.build` file. The path is PoB's `BuildExportPoE2.DefaultDir()`, nowhere else.
#[tauri::command]
pub fn engine_build_export(
    engine: State<'_, EngineState>,
    name: Option<String>,
) -> Result<Value, String> {
    let result = engine.build_export(Some(json!({ "name": name })))?;
    let build = result["json"].as_str().ok_or("engine sent no build")?;
    let path = result["path"].as_str().ok_or("engine sent no path")?;
    crate::backup::write_file(path, build)?;
    Ok(json!({ "path": path }))
}

fn encode_code(xml: &str) -> Result<String, String> {
    use base64::engine::general_purpose::URL_SAFE_NO_PAD as B64;
    use std::io::Write as _;
    let mut encoder = flate2::write::ZlibEncoder::new(Vec::new(), flate2::Compression::default());
    encoder
        .write_all(xml.as_bytes())
        .map_err(|err| format!("compress: {err}"))?;
    let compressed = encoder.finish().map_err(|err| format!("compress: {err}"))?;
    Ok(B64.encode(compressed))
}

#[cfg(test)]
mod tests;

#[cfg(test)]
mod engine_integration;
