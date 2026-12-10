import { useEffect, useState } from "react";
import type { EngineStats as Sheet } from "../../../src/core/pob/types";
import { engine } from "../../lib/ipc";

/** Display only, the engine sends one flat map of numbers. */
const GROUPS: Array<{ title: string; keys: Array<[string, string]> }> = [
  {
    title: "pools",
    keys: [
      ["Life", "Life"],
      ["LifeUnreserved", "Unreserved"],
      ["Mana", "Mana"],
      ["EnergyShield", "Energy Shield"],
      ["Ward", "Ward"],
    ],
  },
  {
    title: "defence",
    keys: [
      ["Armour", "Armour"],
      ["Evasion", "Evasion"],
      ["PhysicalDamageReduction", "% Phys taken"],
      ["EffectiveHealthPool", "EHP"],
      ["BlockChance", "Block"],
      ["SpellSuppressionChance", "Suppression"],
    ],
  },
  {
    title: "resistances",
    keys: [
      ["FireResist", "Fire"],
      ["ColdResist", "Cold"],
      ["LightningResist", "Lightning"],
      ["ChaosResist", "Chaos"],
    ],
  },
  {
    title: "damage",
    keys: [
      ["TotalDPS", "Total DPS"],
      ["AverageHit", "Average hit"],
      ["CritChance", "% Crit"],
      ["CritMultiplier", "Crit multi"],
      ["HitChance", "% Hit"],
      ["Speed", "Attack/cast rate"],
    ],
  },
  {
    title: "attributes",
    keys: [
      ["Str", "Strength"],
      ["Dex", "Dexterity"],
      ["Int", "Intelligence"],
    ],
  },
];

/** Over-cap in brackets, the way PoB shows it. */
function format(key: string, value: number, stats: Sheet): string {
  if (key.endsWith("Resist")) {
    const over = stats[`${key}OverCap`];
    return over && over > 0 ? `${value}% (+${over}%)` : `${value}%`;
  }
  if (Number.isInteger(value)) return String(value);
  return value.toFixed(2);
}

/** Clicking asks the engine why, the text is PoB's own Calcs-tab breakdown. */
function StatRow({
  statKey,
  label,
  value,
  stats,
}: {
  statKey: string;
  label: string;
  value: number | undefined;
  stats: Sheet;
}) {
  const [open, setOpen] = useState(false);
  const [lines, setLines] = useState<string[] | undefined>(undefined);
  const [error, setError] = useState<string | undefined>(undefined);

  // A breakdown belongs to the number it described.
  useEffect(() => {
    setLines(undefined);
    setError(undefined);
  }, [value]);

  const toggle = () => {
    if (open) {
      setOpen(false);
      return;
    }
    setOpen(true);
    if (lines) return;
    void engine
      .breakdown(statKey)
      .then(setLines)
      .catch((err: Error) => setError(err.message));
  };

  return (
    <div className="stat-row-wrap">
      <div
        className="stat-row"
        role="button"
        tabIndex={0}
        onClick={toggle}
        onKeyDown={(e) => e.key === "Enter" && toggle()}
      >
        <dt>{label}</dt>
        <dd>{value === undefined ? "-" : format(statKey, value, stats)}</dd>
      </div>
      {open && (
        <div className="breakdown">
          {error && <p className="error">{error}</p>}
          {!error && !lines && <p className="hint">…</p>}
          {lines?.length === 0 && <p className="hint">no breakdown for this number</p>}
          {lines?.map((line, index) => (
            <div key={index} className="breakdown-line">
              {line}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function StatSheet({ stats }: { stats: Sheet }) {
  return (
    <div className="stat-sheets">
      {GROUPS.map((group) => (
        <section key={group.title} className="stat-group">
          <h3>{group.title}</h3>
          <dl>
            {group.keys.map(([key, label]) => (
              <StatRow key={key} statKey={key} label={label} value={stats[key]} stats={stats} />
            ))}
          </dl>
        </section>
      ))}
    </div>
  );
}
