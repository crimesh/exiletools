import type { BuildDiff, StatDiff } from "../../lib/compare";

/** One stat's before, after and change, the body both diff tables share. */
export function DiffRows({ rows }: { rows: readonly StatDiff[] }) {
  return rows.map((row) => (
    <tr key={row.key}>
      <td>{row.label}</td>
      <td className="num dim">{Math.round(row.before).toLocaleString()}</td>
      <td className="num">{Math.round(row.after).toLocaleString()}</td>
      <td className={row.delta > 0 ? "num up" : "num down"}>
        {row.delta > 0 ? "+" : ""}
        {Math.round(row.delta).toLocaleString()}
      </td>
    </tr>
  ));
}

/** What one candidate item would do to the loaded build. The heading only says where it goes. */
export function DiffTable({ diff }: { diff: BuildDiff }) {
  const where =
    diff.replaced === undefined || diff.replacedRaw === undefined
      ? `in ${diff.slot}`
      : diff.replaced === diff.name
        ? `in ${diff.slot}, a different roll`
        : `in ${diff.slot}, replacing ${diff.replaced}`;
  // The row's own column already says no change, so an empty diff says nothing.
  if (diff.diffs.length === 0) return null;
  return (
    <div className="diff-block">
      <p className="hint">{where}</p>
      <table className="diff">
        <thead>
          <tr>
            <th>stat</th>
            <th className="num">now</th>
            <th className="num">with it</th>
            <th className="num">change</th>
          </tr>
        </thead>
        <tbody>
          <DiffRows rows={diff.diffs} />
        </tbody>
      </table>
    </div>
  );
}
