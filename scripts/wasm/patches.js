/**
 * PoB 0.25.0 is written for LuaJIT. Fourteen sites use syntax plain Lua 5.2 rejects, plus one
 * version list the browser cannot honour: it ships only the newest tree. Each `find` is copied from
 * the vendored tree, so a vendor bump that moves one fails the build by file and reason instead of
 * producing a module that dies at parse time.
 *
 * `+=`-style assignment is not here: the vendored Lua's `lparser.c` parses it.
 */
export const PATCHES = [
  {
    file: "Classes/GemTooltip.lua",
    reason: "optional chaining",
    find: '\tlocal isSupport = displayInstance.gemData?.gemType == "Support"',
    replace: '\tlocal isSupport = displayInstance.gemData.gemType == "Support"',
  },
  {
    file: "Classes/Item.lua",
    reason: "bare continue",
    find: '\t\t\t\t\tif modId:match("^HandWraps") and not self.name:match("Fists of Stone") then\n\t\t\t\t\t\tcontinue',
    replace:
      '\t\t\t\t\tif modId:match("^HandWraps") and not self.name:match("Fists of Stone") then\n\t\t\t\t\t\tgoto continue',
  },
  {
    file: "Classes/Item.lua",
    reason: "label for it",
    find: "\t\t\t\t\t\t\t\tt_insert(backupAffixList, { modId = modId, table = self.suffixes })\n\t\t\t\t\t\t\tend\n\t\t\t\t\t\tend\n\t\t\t\t\tend\n\t\t\t\tend",
    replace:
      "\t\t\t\t\t\t\t\tt_insert(backupAffixList, { modId = modId, table = self.suffixes })\n\t\t\t\t\t\t\tend\n\t\t\t\t\t\tend\n\t\t\t\t\tend\n\t\t\t\t\t::continue::\n\t\t\t\tend",
  },
  {
    file: "Classes/Item.lua",
    reason: "bare continue",
    find: "\t\t\t\tif self:UsesVersionedOrGroupedVariants() and not self:CheckModLineVariant(modMagnitudeMod.sourceLine) then\n\t\t\t\t\tcontinue",
    replace:
      "\t\t\t\tif self:UsesVersionedOrGroupedVariants() and not self:CheckModLineVariant(modMagnitudeMod.sourceLine) then\n\t\t\t\t\tgoto continue",
  },
  {
    file: "Classes/Item.lua",
    reason: "bare continue, nested",
    find: "\t\t\t\t\t\t\tcontinue",
    replace: "\t\t\t\t\t\t\tgoto nextVariant",
  },
  {
    file: "Classes/Item.lua",
    reason: "labels for both",
    find: "\t\t\t\t\t\t\t\tmod.extra = extra\n\t\t\t\t\t\t\tend\n\t\t\t\t\t\tend\n\t\t\t\t\tend\n\t\t\t\tend\n\t\t\tend",
    replace:
      "\t\t\t\t\t\t\t\tmod.extra = extra\n\t\t\t\t\t\t\tend\n\t\t\t\t\t\tend\n\t\t\t\t\t\t::nextVariant::\n\t\t\t\t\tend\n\t\t\t\tend\n\t\t\t\t::continue::\n\t\t\tend",
  },
  {
    file: "Classes/Item.lua",
    reason: "optional chaining",
    find: "\t\t\tlocal baseTypeId = self.baseTypeIds?.[index]\n\t\t\tif #(data.itemBasesByName[data.itemBases[baseTypeId]?.name] or { }) > 1 then",
    replace:
      "\t\t\tlocal baseTypeId = self.baseTypeIds[index]\n\t\t\tif #(data.itemBasesByName[data.itemBases[baseTypeId].name] or { }) > 1 then",
  },
  {
    file: "Classes/PassiveTreeView.lua",
    reason: "optional chaining",
    find: "\t\t\t\t\tand not (node.name == hoverNode?.name)",
    replace: "\t\t\t\t\tand not (node.name == (hoverNode and hoverNode.name))",
  },
  {
    file: "Modules/BuildExportPoE2.lua",
    reason: "bare continue, optional chaining",
    find: "\t\t\tif not activeGem then continue end\n\t\t\tlocal activeId = activeGem.gemData?.gameId",
    replace:
      "\t\t\tif not activeGem then goto continue end\n\t\t\tlocal activeId = activeGem.gemData.gameId",
  },
  {
    file: "Modules/BuildExportPoE2.lua",
    reason: "optional chaining",
    find: "\t\t\t\t\tif gem ~= activeGem and gem.enabled ~= false and gem.gemData?.grantedEffect.support then\n\t\t\t\t\t\tlocal supId = gem.gemData?.gameId",
    replace:
      "\t\t\t\t\tif gem ~= activeGem and gem.enabled ~= false and gem.gemData.grantedEffect.support then\n\t\t\t\t\t\tlocal supId = gem.gemData.gameId",
  },
  {
    file: "Modules/BuildExportPoE2.lua",
    reason: "label for the continue above",
    find: '\t\t\t\tConPrintf("[PoE2Export] skipping active gem with no id in group \'%s\'", tostring(group.label or "?"))\n\t\t\tend\n\t\tend\n\tend',
    replace:
      '\t\t\t\tConPrintf("[PoE2Export] skipping active gem with no id in group \'%s\'", tostring(group.label or "?"))\n\t\t\tend\n\t\t\t\t::continue::\n\t\tend\n\tend',
  },
  {
    file: "Modules/BuildExportPoE2.lua",
    reason: "optional chaining",
    find: "\t\t\t\tspecIndex = loadout?.specId,\n\t\t\t\tskillSetId = loadout?.skillSetId,\n\t\t\t\titemSetId = loadout?.itemSetId,",
    replace:
      "\t\t\t\tspecIndex = loadout.specId,\n\t\t\t\tskillSetId = loadout.skillSetId,\n\t\t\t\titemSetId = loadout.itemSetId,",
  },
  {
    file: "Modules/CalcOffence.lua",
    reason: "a lambda",
    find: "\t\tlocal critMetatable = { __index = |_, key| -> skillCfg.skillCond[key] or cfg.skillCond[key] }",
    replace:
      "\t\tlocal critMetatable = { __index = function(_, key) return skillCfg.skillCond[key] or cfg.skillCond[key] end }",
  },
  {
    file: "GameVersions.lua",
    reason: "only the newest tree ships",
    find: 'treeVersionList = { "0_1", "0_2", "0_3", "0_4", "0_5", "1_0" }',
    replace: 'treeVersionList = { "1_0" }',
  },
  {
    file: "Modules/ModParser.lua",
    reason: "optional chaining",
    find: "\t\tlocal skillType = SkillType?.[skillTypeMap[skillTypeMaybe]]",
    replace: "\t\tlocal skillType = SkillType[skillTypeMap[skillTypeMaybe]]",
  },
];
