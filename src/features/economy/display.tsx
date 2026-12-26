import { useId, useState } from "react";
import type { Row } from "../../lib/market";
import { TRADED } from "../../core/data/market";

/** Formatting, currency icons, sparklines and the price chart, shared by the market screens. */

/** The last few points a row's sparkline draws. */
function sparkPoints<T>(points: T[]): T[] {
  return points.slice(-7);
}

/** The change across the sparkline's own points, so its color and the number agree. Thin ends
 *  are hidden, the same rule as the 7d change: a single trade must not quote a huge move. */
export function sparkChange(points: Row["trend"]): number | undefined {
  const shown = sparkPoints<Row["trend"][number]>(points);
  const first = shown[0];
  const last = shown[shown.length - 1];
  if (first === undefined || last === undefined || first.price === 0) return undefined;
  if (first.volume < TRADED || last.volume < TRADED) return undefined;
  return ((last.price - first.price) / first.price) * 100;
}

/** Enough to see a direction, too few to read a number off. */
export function Spark({ points }: { points: Array<{ price: number }> }) {
  const shown = sparkPoints(points).map((point) => point.price);
  const min = Math.min(...shown);
  const max = Math.max(...shown);
  const span = max - min || 1;
  const path = shown
    .map(
      (point, index) => `${(index / (shown.length - 1)) * 84},${28 - ((point - min) / span) * 24}`,
    )
    .join(" ");
  const rising = shown[shown.length - 1]! >= shown[0]!;
  return (
    <svg className={rising ? "spark up" : "spark down"} viewBox="0 0 84 28" aria-hidden>
      <polygon points={`0,28 ${path} 84,28`} fill="currentColor" opacity="0.18" />
      <polyline points={path} fill="none" stroke="currentColor" strokeWidth="1.5" />
    </svg>
  );
}

export function Icon({ path, alt }: { path: string | undefined; alt: string }) {
  // Icons come from trade2 static data, the first letter stands in.
  if (path === undefined) return <span className="icon fallback">{alt.slice(0, 1)}</span>;
  return <img className="icon" src={path} alt="" title={alt} loading="lazy" />;
}

/** Above this many divine an exalt figure is a wall of digits. */
const DIVINE_FROM = 1.2;

/** Past the threshold divide by `divine` (undefined until priced). `force` pins the unit, since
 *  an axis must not mix them (1.8 div above 4,663 ex). */
export function money(
  value: number,
  base: string,
  divine: number | undefined,
  force?: "div" | "base",
): { text: string; unit: string } {
  const inDivine = divine === undefined || divine <= 0 ? undefined : value / divine;
  const asDivine =
    force === undefined
      ? // Exactly one is 1 div, not 0.99.
        inDivine !== undefined && (value === divine || inDivine >= DIVINE_FROM)
      : force === "div";
  if (asDivine && inDivine !== undefined) return { text: fmt(inDivine), unit: "div" };
  return { text: fmt(value), unit: base };
}

/** Three significant digits, so 0.021 and 2,780,000 both read. */
export function fmt(value: number): string {
  if (!Number.isFinite(value)) return "-";
  if (value >= 1000) return Math.round(value).toLocaleString();
  if (value >= 1) return value.toFixed(value >= 100 ? 0 : 1);
  // A mirror in exalted is 3.6e-7.
  if (value < 0.0001) return value.toExponential(1);
  return value.toPrecision(3).replace(/\.?0+$/, "");
}

/** Green up, red down, dim when there is nothing to compare. */
export function Delta({ value }: { value: number | undefined }) {
  if (value === undefined) return null;
  const direction = value > 0.5 ? "up" : value < -0.5 ? "down" : "dim";
  return (
    <span className={direction}>
      {value > 0 ? "+" : ""}
      {value.toFixed(1)}%
    </span>
  );
}

/** A margin to the digit that matters: half a percent rounds to one decimal. */
export function percent(value: number): string {
  return value < 10 ? value.toFixed(1) : value.toFixed(0);
}

/** The two units a rate is printed in, as players type them. */
function unitLabel(unit: string): string {
  const name = unit.toLowerCase();
  if (name === "div" || name.startsWith("divine")) return "div";
  if (name.startsWith("exalted")) return "ex";
  return unit;
}

/** The move and when it happened, plus a hover readout for the exact snapshot. */
export function Chart({
  points,
  base,
  divine,
  dense,
}: {
  points: Row["trend"];
  base: string;
  divine: number | undefined;
  /** Wide and short, for the 520px overlay. Scaling a viewBox up scales its 10px labels too. */
  dense?: boolean;
}) {
  const [hover, setHover] = useState<number>();
  const gradient = useId();
  // A real pixel viewBox: the chart is now full-width, so a 240 viewBox scales labels to 30px.
  const width = dense === true ? 480 : 760;
  const height = dense === true ? 150 : 260;
  const left = 30;
  const min = Math.min(...points.map((point) => point.price));
  const max = Math.max(...points.map((point) => point.price));
  const span = max - min || max || 1;
  // Room for a volume strip under the price line, except in the small overlay.
  const volume = dense === true ? 0 : 44;
  const baseline = height - 20 - volume;
  const x = (index: number) => left + (index / Math.max(1, points.length - 1)) * (width - left - 2);
  const y = (price: number) => baseline - ((price - min) / span) * (baseline - 14);
  const maxVolume = Math.max(1, ...points.map((point) => point.volume));
  const barWidth = Math.max(1, (width - left - 2) / points.length - 1);
  const line = points.map((point, index) => `${x(index)},${y(point.price)}`).join(" ");
  const last = points.length - 1;
  const cursor = points[hover ?? last]!;
  const rising = points[points.length - 1]!.price >= points[0]!.price;
  const color = rising ? "var(--up)" : "var(--down)";
  const shown = points[hover ?? points.length - 1]!;
  // One unit for the whole chart, decided from the highest point, so no tick switches to divine
  // halfway up the axis and prints 1.8 above 4,663.
  const unit = money(max, base, divine).unit;
  const axis = (value: number) =>
    money(value, base.toLowerCase(), divine, unit === "div" ? "div" : "base").text;
  // Rounding can repeat a tick, which draws two labels on one line.
  const ticks = [max, (max + min) / 2, min].filter(
    (value, index, all) => index === 0 || axis(value) !== axis(all[index - 1]!),
  );
  const when = (epoch: number) =>
    dense === true
      ? new Date(epoch * 1000).toLocaleString([], { month: "short", day: "numeric" })
      : new Date(epoch * 1000).toLocaleString([], {
          month: "short",
          day: "numeric",
          hour: "2-digit",
        });

  return (
    <div className="chart-wrap">
      <div className="chart-readout">
        {/* Pinned to the axis's unit, or the number and its label disagree. */}
        <b>
          {money(shown.price, base.toLowerCase(), divine, unit === "div" ? "div" : "base").text}
        </b>{" "}
        <span className="hint">{unitLabel(unit)}</span>
        <span className="hint">
          {" · "}
          {when(shown.epoch)}
          {volume > 0 && ` · vol ${fmt(shown.volume)}`}
        </span>
      </div>
      <svg
        className="chart"
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-label={`${points.length} snapshots, ${rising ? "up" : "down"} from ${money(points[0]!.price, base.toLowerCase(), divine).text} to ${money(shown.price, base.toLowerCase(), divine).text} ${unitLabel(unit)}`}
        onMouseLeave={() => setHover(undefined)}
      >
        <defs>
          <linearGradient id={gradient} x1="0" x2="0" y1="0" y2="1">
            <stop offset="0" stopColor={color} stopOpacity="0.28" />
            <stop offset="1" stopColor={color} stopOpacity="0" />
          </linearGradient>
        </defs>
        {ticks.map((tick) => (
          <g key={tick}>
            <line className="gridline" x1={left} x2={width} y1={y(tick)} y2={y(tick)} />
            <text className="axis" x={left - 4} y={y(tick) + 3.5} textAnchor="end">
              {axis(tick)}
            </text>
          </g>
        ))}
        <polygon
          className="area"
          points={`${x(0)},${baseline} ${line} ${x(points.length - 1)},${baseline}`}
          style={{ fill: `url(#${gradient})` }}
        />
        <polyline className="line" points={line} style={{ stroke: color }} />
        {volume > 0 &&
          points.map((point, index) => (
            <rect
              key={point.epoch}
              className="bar"
              x={x(index) - barWidth / 2}
              y={height - 20 - (point.volume / maxVolume) * volume}
              width={barWidth}
              height={Math.max(0, (point.volume / maxVolume) * volume)}
              style={{ fill: color }}
            />
          ))}
        <line
          className="ref"
          x1={left}
          x2={width}
          y1={y(points[last]!.price)}
          y2={y(points[last]!.price)}
        />
        {hover !== undefined && (
          <line className="crosshair" x1={x(hover)} x2={x(hover)} y1={y(max)} y2={height - 20} />
        )}
        <circle
          className="dot"
          cx={x(hover ?? last)}
          cy={y(cursor.price)}
          r={hover === undefined ? 2.5 : 3.5}
          style={{ fill: color }}
        />
        {points.map((point, index) => (
          // Full-height hit areas, so every pixel column is hoverable.
          <rect
            key={point.epoch}
            x={x(index) - (width - left) / points.length / 2}
            y={0}
            width={(width - left) / points.length}
            height={height}
            fill="transparent"
            onMouseEnter={() => setHover(index)}
          />
        ))}
        <text className="axis" x={left} y={height - 4}>
          {when(points[0]!.epoch)}
        </text>
        <text className="axis" x={width} y={height - 4} textAnchor="end">
          {when(points[last]!.epoch)}
        </text>
      </svg>
    </div>
  );
}
