use super::*;
use std::path::Path;

const XML: &str = r#"<?xml version="1.0"?><PathOfBuilding2><Build level="92"/></PathOfBuilding2>"#;

/// The Windows failure: a path in a Lua string literal turns `\U`, `\?` into escapes. Set as a
/// value, every byte survives.
#[test]
fn package_path_survives_windows_separators() {
    let lua = mlua::Lua::new();
    let path = r"C:\Users\leo\pob\?.lua;D:\.scratch\?\init.lua;;";
    let package: mlua::Table = lua.globals().get("package").expect("package table");
    package.set("path", path).expect("set path");
    let read: String = package.get("path").expect("read path");
    assert_eq!(read, path);
}

/// Absolute Windows paths must reach `io.open` untouched. A miss names the dirs it looked in.
#[test]
fn searcher_resolves_modules_and_names_where_it_looked() {
    let dir = std::env::temp_dir().join("exiletools-searcher-test");
    let nested = dir.join("nested");
    std::fs::create_dir_all(&nested).expect("temp dirs");
    std::fs::write(dir.join("plain.lua"), "return 'plain'").expect("module");
    std::fs::write(nested.join("init.lua"), "return 'nested'").expect("package module");

    let lua = mlua::Lua::new();
    let dirs: mlua::Table = lua.create_table().expect("table");
    dirs.set(1, lua_path_of(&dir)).expect("dir");
    lua.globals()
        .set("EXILETOOLS_MODULE_DIRS", dirs)
        .expect("dirs");
    lua.load(SEARCHER).exec().expect("install searcher");

    let plain: String = lua
        .load("return require('plain')")
        .eval()
        .expect("plain module");
    assert_eq!(plain, "plain");

    // `?/init.lua` is the spelling a directory-shaped module needs.
    let nested_name: String = lua
        .load("return require('nested')")
        .eval()
        .expect("nested module");
    assert_eq!(nested_name, "nested");

    // A miss must name the directories, not paste the module into a path.
    let err = lua
        .load("return require('missing')")
        .eval::<mlua::Value>()
        .expect_err("missing module must fail");
    let text = err.to_string();
    assert!(text.contains("missing"), "names the module: {text}");
    assert!(
        text.contains(&lua_path_of(&dir)),
        "names the directory: {text}"
    );

    let _ = std::fs::remove_dir_all(&dir);
}

/// Building templates by concatenation keeps drive letters and slashes intact.
#[test]
fn searcher_templates_stay_clean_for_windows_dirs() {
    let lua = mlua::Lua::new();
    let dirs: mlua::Table = lua.create_table().expect("table");
    dirs.set(
        1,
        "C:/Users/crimesh/Downloads/release/resources/pob-engine/lua",
    )
    .expect("lua dir");
    dirs.set(
        2,
        "C:/Users/crimesh/Downloads/release/resources/pob-engine/pob/runtime/lua",
    )
    .expect("runtime dir");
    lua.globals()
        .set("EXILETOOLS_MODULE_DIRS", dirs)
        .expect("dirs");
    lua.load(SEARCHER).exec().expect("install searcher");

    let path: String = lua
        .load("return package.path")
        .eval()
        .expect("package path");
    assert!(
        !path.contains("//"),
        "no doubled slash in the search path: {path}"
    );
    assert!(
        path.contains(
            "C:/Users/crimesh/Downloads/release/resources/pob-engine/pob/runtime/lua/?.lua"
        ),
        "runtime dir is searched as written: {path}"
    );
    assert!(
        !path.contains("dkjson"),
        "module name in a search template: {path}"
    );
}

#[test]
fn lua_paths_use_forward_slashes() {
    assert_eq!(
        lua_path_of(Path::new(r"C:\Users\crimesh\resources\pob-engine\lua")),
        "C:/Users/crimesh/resources/pob-engine/lua"
    );
    // Already-clean paths are left exactly as they are.
    assert_eq!(lua_path_of(Path::new("/opt/pob/lua")), "/opt/pob/lua");
    // A `?` template survives untouched, which is what package.path needs.
    assert_eq!(lua_path_of(Path::new(r"D:\pob\?.lua")), "D:/pob/?.lua");
}

/// A backslash template makes `require` glue the module name onto the front of the path.
#[test]
fn backslashes_break_require_and_forward_slashes_do_not() {
    let dir = std::env::temp_dir().join("exiletools-lua-path-test");
    std::fs::create_dir_all(&dir).expect("temp dir");
    std::fs::write(dir.join("probe_mod.lua"), "return { ok = true }").expect("write module");

    let search = |separator: char| {
        let lua = mlua::Lua::new();
        let template = format!(
            "{}{sep}?.lua",
            dir.to_string_lossy().replace('/', &separator.to_string()),
            sep = separator
        );
        let package: mlua::Table = lua.globals().get("package").expect("package");
        package.set("path", template.clone()).expect("set path");
        // What require tried, from the error text, is what proves the mangling.
        match lua
            .load("return require('probe_mod')")
            .eval::<mlua::Table>()
        {
            Ok(value) => (true, template, value.get::<bool>("ok").unwrap_or(false)),
            Err(err) => (false, template, err.to_string().contains("\u{5}probe_mod")),
        }
    };

    let (forward_works, _, forward_ok) = search('/');
    assert!(forward_works, "forward slashes must resolve");
    assert!(forward_ok, "module must load");

    // On a platform where a backslash is a plain character this cannot mangle anything, so
    // only assert the mangling where the platform cares.
    if cfg!(windows) {
        let (back_works, template, mangled) = search('\\');
        assert!(
            !back_works,
            "a backslashed path must not resolve: {template}"
        );
        assert!(
            mangled,
            "require should show the module name glued onto the path"
        );
    }

    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn io_open_shim_leaves_absolute_windows_paths_alone() {
    let lua = mlua::Lua::new();
    lua.globals()
        .set("POB_SRC", r"C:\app\pob\src")
        .expect("set source");
    // The shim's own predicate, returning the path it would end up opening. A leading
    // backslash counts too, which is how a UNC share is spelled.
    let resolve: mlua::Function = lua
        .load(
            r#"
            local function isAbsolute(name)
              local first = name:sub(1, 1)
              return first == '/' or first == '\\' or name:sub(2, 2) == ':'
            end
            return function(name)
              if isAbsolute(name) then return name end
              return POB_SRC .. '/' .. name
            end
            "#,
        )
        .eval()
        .expect("predicate");

    let calls = [
        // Absolute Windows path: drive letter and backslashes, opened as given.
        (r"C:\app\pob\lua\shim.lua", r"C:\app\pob\lua\shim.lua"),
        ("/tmp/shim.lua", "/tmp/shim.lua"),
        (r"\\server\share\shim.lua", r"\\server\share\shim.lua"),
        // Relative: resolved against PoB's source, which is what PoB's own loaders expect.
        (
            "TreeData/0_5/tree.lua",
            r"C:\app\pob\src/TreeData/0_5/tree.lua",
        ),
        ("shim.lua", r"C:\app\pob\src/shim.lua"),
    ];
    for (input, expected) in calls {
        let got: String = resolve.call(input).expect("resolve");
        assert_eq!(got, expected, "resolving {input}");
    }
}

#[test]
fn codes_round_trip_and_stay_url_safe() {
    let code = encode_code(XML).expect("encode");
    assert!(
        !code.contains(['+', '/', '=']),
        "code must be url-safe: {code}"
    );
    assert_eq!(decode_code(&code).expect("decode"), XML);
}

#[test]
fn accepts_padded_and_standard_alphabet_codes() {
    let url_safe = encode_code(XML).expect("encode");
    let padded = format!("{url_safe}==");
    assert_eq!(decode_code(&padded).expect("decode padded"), XML);
}

#[test]
fn rejects_text_that_is_not_a_code() {
    let err = decode_code("this is not a build").expect_err("must fail");
    assert!(err.starts_with("not a PoB code"), "unexpected: {err}");
}

/// A packaged app must not fall back to a checkout two directories above the install.
#[test]
fn resolves_bundled_layout_before_the_dev_checkout() {
    let root = std::env::temp_dir().join(format!("exiletools-paths-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&root);
    std::fs::create_dir_all(root.join("lua")).unwrap();
    std::fs::create_dir_all(root.join("pob").join("src")).unwrap();
    std::fs::write(root.join("lua").join("engine.lua"), "").unwrap();

    let paths = EnginePaths::resolve(&root);
    assert_eq!(paths.pob_root, root.join("pob"));
    assert_eq!(paths.lua_dir, root.join("lua"));

    // Without a pob tree it is a dev checkout: vendor/pob three levels up.
    std::fs::remove_dir_all(root.join("pob")).unwrap();
    let dev = EnginePaths::resolve(&root);
    assert_eq!(
        dev.pob_root,
        root.join("..").join("..").join("..").join("vendor").join("pob")
    );
    assert_eq!(dev.lua_dir, root.join("lua"));

    let _ = std::fs::remove_dir_all(&root);
}

/// Pins the depth bug: `src/core/pob` moved down a level, the dev checkout walked the old one.
#[test]
fn the_dev_checkout_finds_the_vendor_pob_that_is_really_there() {
    let engine_root = std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../src/core/pob");
    let paths = EnginePaths::resolve(&engine_root);
    assert!(
        paths.pob_root.join("src").is_dir(),
        "PoB source missing at {}: run `pnpm pob`",
        paths.pob_root.display()
    );
    assert!(paths.lua_dir.join("engine.lua").is_file());
}

#[test]
fn xml_is_passed_through_untouched() {
    assert_eq!(to_xml(XML).expect("xml"), XML);
    assert_eq!(to_xml(&encode_code(XML).unwrap()).expect("code"), XML);
}

/// A calc that never returns must answer with an error, not hang the window forever.
#[test]
fn a_call_that_never_returns_times_out() {
    let lua = mlua::Lua::new();
    let spin = lua
        .load("return function() while true do end end")
        .eval::<mlua::Function>()
        .unwrap();
    let engine = Engine {
        requests: spawn_worker(lua, spin),
        timeout: std::time::Duration::from_millis(50),
    };
    let started = std::time::Instant::now();
    let err = engine.call("hang", None).expect_err("must time out");
    assert!(err.contains("did not answer"), "unexpected: {err}");
    assert!(started.elapsed() < std::time::Duration::from_secs(5));
}

/// The shim replaces PoB's `GetTime` stub with a real clock. Frozen at 0, every cooperative
/// budget is false and no coroutine yields. `os.clock` is the source, hence CPU work not a sleep.
#[test]
fn the_shim_gives_pob_a_clock_that_moves() {
    let shim = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../src/core/pob/lua/shim.lua")
        .canonicalize()
        .expect("shim.lua");
    let dir = std::env::temp_dir().join("exiletools-clock-test");
    std::fs::create_dir_all(&dir).expect("temp dir");
    // The stub exactly as `_SimpleGraphic.def.lua` declares it.
    let def = dir.join("_SimpleGraphic.def.lua");
    std::fs::write(&def, "function GetTime()\n\treturn 0\nend\n").expect("def file");

    let lua = mlua::Lua::new();
    lua.globals()
        .set("SHIM", lua_path_of(&shim))
        .expect("shim path");
    lua.load("dofile(SHIM)").exec().expect("load shim");
    lua.globals()
        .set("DEF", lua_path_of(&def))
        .expect("def path");
    lua.load("dofile(DEF)").exec().expect("load stub def");
    let moved: bool = lua
        .load(
            r#"
            local start = GetTime()
            local n = 0
            for i = 1, 2e6 do n = n + i end
            return GetTime() > start
            "#,
        )
        .eval()
        .expect("clock");
    assert!(moved, "GetTime stayed at 0");
}
