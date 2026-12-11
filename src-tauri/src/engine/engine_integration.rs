use super::*;
use serde_json::json;

fn engine_root() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../src/core/pob")
}

/// The staged engine must answer every method the frontend calls: an older `engine.lua` once
/// answered "unknown method craftBases".
#[test]
fn a_staged_engine_answers_every_method_the_ui_calls() {
    let staged = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("resources")
        .join("pob-engine");
    if !staged.join("lua").join("engine.lua").is_file() {
        eprintln!("skipping: nothing staged, run 'pnpm engine'");
        return;
    }
    let lua = std::fs::read_to_string(staged.join("lua").join("engine.lua")).expect("engine.lua");
    for method in [
        "craftBases",
        "craftMods",
        "import",
        "setItem",
        "tree",
        "allocNode",
        "stats",
    ] {
        assert!(
            lua.contains(&format!("  {method} = "))
                || lua.contains(&format!("  {method} = function")),
            "staged engine.lua has no {method} handler"
        );
    }
}

/// Every tree version, not just the newest: a build saved on an older tree names it, and PoB throws
/// `Classes/PassiveTree.lua:64: attempt to index local 'page' (a nil value)` without it.
#[test]
fn a_staged_engine_carries_every_tree_version() {
    let staged = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("resources")
        .join("pob-engine");
    if !staged.join("lua").join("engine.lua").is_file() {
        eprintln!("skipping: nothing staged, run 'pnpm engine'");
        return;
    }
    let source = engine_root().join("../../../vendor/pob/src/TreeData");
    if !source.is_dir() {
        eprintln!("skipping: vendored PoB missing");
        return;
    }
    let mut versions = 0;
    for entry in std::fs::read_dir(&source).expect("vendor/pob/src/TreeData") {
        let path = entry.expect("entry").path();
        let name = path
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or_default()
            .to_string();
        // `legion` has no per-version dir. A version dir is `<major>_<minor>`, so match the shape.
        let version_dir = name
            .split_once('_')
            .is_some_and(|(major, minor)| {
                !major.is_empty()
                    && major.chars().all(|c| c.is_ascii_digit())
                    && !minor.is_empty()
                    && minor.chars().all(|c| c.is_ascii_digit())
            });
        if !path.is_dir() || !version_dir {
            continue;
        }
        versions += 1;
        assert!(
            staged
                .join("pob/src/TreeData")
                .join(&name)
                .join("tree.lua")
                .is_file(),
            "no TreeData/{name} staged, that league cannot load"
        );
    }
    assert!(
        versions >= 5,
        "found {versions} tree versions"
    );
}

#[test]
fn a_staged_engine_carries_no_art() {
    let staged = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("resources")
        .join("pob-engine");
    if !staged.join("lua").join("engine.lua").is_file() {
        eprintln!("skipping: nothing staged, run 'pnpm engine'");
        return;
    }
    let mut offenders = Vec::new();
    let mut walk = vec![staged.clone()];
    while let Some(dir) = walk.pop() {
        for entry in std::fs::read_dir(&dir).expect("staged dir") {
            let path = entry.expect("entry").path();
            if path.is_dir() {
                walk.push(path);
                continue;
            }
            let ext = path.extension().and_then(|e| e.to_str()).unwrap_or_default();
            if matches!(ext, "zst" | "png" | "jpg") {
                offenders.push(path.display().to_string());
            }
        }
    }
    assert!(offenders.is_empty(), "staged art: {offenders:#?}");
}

#[test]
fn boots_imports_and_equips_item_text() {
    // engine_root() is src/core/pob, so the vendored tree is three levels up.
    if !engine_root().join("../../../vendor/pob/src").is_dir() {
        eprintln!("skipping: vendored PoB missing");
        return;
    }
    let state = EngineState::new(engine_root());

    let pong = state.ping(None).expect("ping");
    assert_eq!(pong["pong"], true, "bad ping reply: {pong}");

    let before = state.stats(None).expect("stats");
    let base_life = before["stats"]["Life"].as_f64().expect("Life is a number");

    // Item text as the game writes it. The exact params `engine_set_item` sends, wire format too.
    let equipped = state
        .set_item(Some(json!({
            "text": "Rarity: Rare\nDoom Coil\nSapphire Ring\n--------\nItem Level: 68\n--------\n+80 to maximum Life\n",
            "slot": null,
        })))
        .expect("set_item");
    assert_eq!(equipped["base"], "Sapphire Ring");
    assert_eq!(equipped["slot"], "Ring 1");
    let after = equipped["stats"]["Life"]
        .as_f64()
        .expect("Life after equip");
    // PoB applies its inherent 5% increased Life on top, so this is ~84, never below 80.
    assert!(
        after >= base_life + 80.0,
        "Life did not move: {base_life} -> {after}"
    );

    let xml = state.code(None).expect("build_code");
    let code = encode_code(xml["xml"].as_str().expect("engine sent no xml")).expect("encode");
    assert!(!code.contains(['+', '/', '=']), "code must be url-safe");
    state
        .import_build(Some(
            json!({ "code": to_xml(&code).expect("our own code decodes") }),
        ))
        .expect("re-import own code");

    // Tree: geometry the canvas needs, and allocation moving a real number.
    let tree = state.tree(None).expect("tree");
    let nodes = tree["nodes"].as_array().expect("nodes array");
    assert!(
        nodes.len() > 4000,
        "{} nodes is not the full tree",
        nodes.len()
    );
    let classes = tree["classes"].as_array().expect("classes array");
    // 1.0 added Druid and Huntress to the six that shipped in early access.
    assert_eq!(
        classes.len(),
        10,
        "every class must be offered, got {classes:?}"
    );
    assert!(
        nodes.iter().all(|n| !n["group"].is_null()),
        "node without a group cannot be drawn"
    );

    let life_before = state.stats(None).expect("stats")["stats"]["Life"]
        .as_f64()
        .expect("Life");
    let target = nodes
        .iter()
        .find(|n| !n["group"].is_null() && n["type"] == "Normal")
        .expect("a normal node");
    let id = target["id"].as_u64().expect("node id") as u32;
    let allocated = state
        .alloc_node(Some(json!({ "id": id })))
        .expect("alloc_node");
    assert_eq!(allocated["ok"], true);
    // A click allocates the whole path, so more than the clicked node may appear.
    let after = allocated["allocated"].as_array().expect("allocated ids");
    assert!(!after.is_empty());
    assert!(
        allocated["stats"]["Life"].as_f64().unwrap_or_default() >= life_before,
        "allocating lowered Life"
    );

    // Everything a click added must come off again for the same Life.
    for node in after {
        let node_id = node.as_u64().expect("id") as u32;
        if node_id != tree["classes"][0]["start"].as_u64().unwrap_or(0) as u32 {
            let _ = state.dealloc_node(Some(json!({ "id": node_id })));
        }
    }
    let life_after = state.stats(None).expect("stats")["stats"]["Life"]
        .as_f64()
        .expect("Life");
    assert!(
        (life_after - life_before).abs() < f64::EPSILON,
        "Life did not return: {life_before} -> {life_after}"
    );

    // Skills: a link with a support must raise DPS, and the catalogue must include supports.
    let gems = state.gems(None).expect("gems");
    let all = gems["gems"].as_array().expect("gem array");
    assert_eq!(all.len(), 970, "every gem, supports too");
    assert!(all.iter().filter(|g| g["support"] == true).count() == 568);

    let dps_before = state.stats(None).expect("stats")["stats"]["TotalDPS"]
        .as_f64()
        .unwrap_or_default();
    let names = vec!["Fireball".to_string(), "Controlled Destruction".to_string()];
    let added = state
        .add_skill_group(Some(json!({ "names": names })))
        .expect("addSkillGroup");
    let groups = added["groups"].as_array().expect("groups");
    assert_eq!(groups.len(), 1);
    let dps_after = added["stats"]["TotalDPS"].as_f64().unwrap_or_default();
    assert!(
        dps_after > dps_before,
        "DPS did not rise: {dps_before} -> {dps_after}"
    );

    // Breakdown text: PoB's explanation of a number, colour codes already stripped.
    let life_breakdown = state
        .breakdown(Some(json!({ "key": "Life" })))
        .expect("breakdown");
    let lines = life_breakdown["lines"].as_array().expect("lines");
    assert!(
        !lines.is_empty(),
        "Life must have a breakdown on a fresh build"
    );
    assert!(
        lines
            .iter()
            .all(|l| !l.as_str().unwrap_or("").contains("^8")),
        "colour codes must not reach the UI"
    );
    assert!(state.breakdown(Some(json!({ "key": "NotAStat" }))).is_err());

    state
        .remove_skill_group(Some(json!({ "index": 1 })))
        .expect("removeSkillGroup");
    assert!(
        state.skills(None).expect("skills")["groups"]
            .as_array()
            .expect("groups")
            .is_empty()
    );
}
