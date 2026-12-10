/**
 * Real item text as copied from the game (PoE2, en). One per shape we care about.
 * Keep these verbatim: they are the parser's contract.
 */

export const RARE_RING = `Item Class: Rings
Rarity: Rare
Doom Coil
Sapphire Ring
--------
Requirements:
Level: 45
--------
Item Level: 68
--------
+22% to Cold Resistance (implicit)
--------
Adds 4 to 9 Physical Damage to Attacks
+18 to maximum Life
+31% to Fire Resistance
+12% to Chaos Resistance
--------
Corrupted
`;

export const UNIQUE_BOOTS = `Item Class: Boots
Rarity: Unique
Wanderlust
Wrapped Sandals
--------
Quality: 20
Evasion Rating: 214 (augmented)
--------
Requirements:
Level: 60
Dex: 42
--------
Item Level: 82
--------
+30% to Cold Resistance
Cannot be Frozen
--------
Corrupted
`;

export const NORMAL_BASE = `Item Class: Belts
Rarity: Normal
Heavy Belt
--------
Item Level: 75
`;

export const MAGIC_FLASK = `Item Class: Life Flasks
Rarity: Magic
Bubbling Ultimate Life Flask of the Drunkard
--------
Quality: 15
--------
Item Level: 70
`;

export const WITH_SOCKETS_AND_ENCHANT = `Item Class: Body Armours
Rarity: Rare
Gloom Guard
Expert Zealot Vestments
--------
Quality: 12
Energy Shield: 421 (augmented)
--------
Requirements:
Level: 65
Int: 98
--------
Sockets: S S S R
--------
Item Level: 81
--------
+42 to maximum Energy Shield (implicit)
--------
+15% to Fire Resistance (enchant)
+88 to maximum Life
+39% to Lightning Resistance
--------
Corrupted
`;

/**
 * Copied from a trade listing or a Discord post: no `Item Class:`, no `--------`, and
 * `Requires:` packed onto one line. PoB reads this as-is, so we must too.
 */
export const BARE_UNIQUE = `Enezun's Charge
Volatile Wand
Wand
Item Level: 75
Requires: Level 16, 31 Int
Grants Skill: Level 17 Volatile Dead
83% increased Spell Damage
36% increased Critical Hit Chance for Spells
Gain 13 Mana per enemy killed
22% chance to not destroy Corpses when Consuming Corpses
`;

/**
 * The same Briskwrap with the game's "advanced item descriptions" option on, which is what the
 * overlay got in the field: a `{ … }` header per mod, the roll range inline (`74(60-100)%`), and
 * quoted flavour text. Copying one of these used to leave the headers in as mods, so every line
 * matched no stat and the search came back empty-therefore-unfiltered.
 */
export const ADVANCED_UNIQUE = `Item Class: Body Armours
Rarity: Unique
Briskwrap
Rhoahide Coat
--------
Quality: +6% (augmented)
Evasion Rating: 328 (augmented)
--------
Requires: Level 22, 37 Dex
--------
Item Level: 73
--------
{ Unique Modifier — Evasion }
74(60-100)% increased Evasion Rating
{ Unique Modifier — Life }
56(40-60)% increased Flask Life Recovery rate
{ Unique Modifier — Mana }
42(40-60)% increased Flask Mana Recovery rate
{ Unique Modifier — Attribute }
+23(20-30) to Dexterity
{ Unique Modifier — Elemental, Cold, Resistance }
+30(20-30)% to Cold Resistance
{ Unique Modifier — Evasion }
Gain Deflection Rating equal to 28(20-30)% of Evasion Rating
--------
"I carry neither food nor drink. I rely on the charity
of my fellow wayfarers. Dead men are generous men."
- Taruk of the Wildmen
`;
