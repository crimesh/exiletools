import { useState } from "react";
import { ItemsTab } from "./ItemsTab";
import { TreeTab } from "./TreeTab";
import { SkillsTab } from "./SkillsTab";
import { ConfigTab } from "./ConfigTab";
import { CompareTab } from "./CompareTab";

const TABS = ["items", "tree", "skills", "config", "compare"] as const;
type PlannerTab = (typeof TABS)[number];

/** The engine holds one live build, so switching a tab must not re-import it. */
export function PlannerScreen() {
  const [tab, setTab] = useState<PlannerTab>("items");
  return (
    <section className="planner-shell">
      <nav className="tabs">
        {TABS.map((id) => (
          <button key={id} className={tab === id ? "tab active" : "tab"} onClick={() => setTab(id)}>
            {id}
          </button>
        ))}
      </nav>
      {tab === "items" && <ItemsTab />}
      {tab === "tree" && <TreeTab />}
      {tab === "skills" && <SkillsTab />}
      {tab === "config" && <ConfigTab />}
      {tab === "compare" && <CompareTab />}
    </section>
  );
}
