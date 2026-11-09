import { useMemo } from "react";
import { formatAxisBRL, formatBRL, formatShortDate } from "../lib/format";
import { niceTicks } from "../lib/forecast";
import { useElementWidth } from "./useElementWidth";

const HEIGHT = 168;
const PAD = { top: 12, right: 8, bottom: 24, left: 50 };

export function CompareChart({
  dates,
  before,
  after,
  label,
}: {
  dates: string[];
  before: number[];
  after: number[];
  label: string;
}) {
  const [ref, width] = useElementWidth<HTMLDivElement>();
  const n = dates.length;
  const innerW = Math.max(width - PAD.left - PAD.right, 10);
  const innerH = HEIGHT - PAD.top - PAD.bottom;
  const ticks = useMemo(
    () => niceTicks(Math.min(0, ...before, ...after), Math.max(0, ...before, ...after), 4),
    [before, after],
  );
  const yMin = ticks[0];
  const yMax = ticks[ticks.length - 1];
  const x = (i: number) => PAD.left + (i / Math.max(n - 1, 1)) * innerW;
  const y = (v: number) => PAD.top + (1 - (v - yMin) / (yMax - yMin || 1)) * innerH;
  const path = (vals: number[]) =>
    vals.map((v, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join("");

  return (
    <div ref={ref} className="-mx-1">
      <svg width={width} height={HEIGHT} role="img" aria-label={label} className="block">
        {ticks.map((t) => (
          <g key={t}>
            <line x1={PAD.left} x2={width - PAD.right} y1={y(t)} y2={y(t)} stroke="#E2ECF3" />
            <text
              x={PAD.left - 8}
              y={y(t) + 4}
              textAnchor="end"
              className="fill-muted text-[10px] tabular-nums"
            >
              {formatAxisBRL(t)}
            </text>
          </g>
        ))}
        <line
          x1={PAD.left}
          x2={width - PAD.right}
          y1={y(0)}
          y2={y(0)}
          stroke="#5A7386"
          strokeWidth={1.25}
          strokeDasharray="4 4"
        />
        <path d={path(before)} fill="none" stroke="#8A9BA8" strokeWidth={2} strokeDasharray="5 4" />
        <path
          d={path(after)}
          fill="none"
          stroke="#0877B7"
          strokeWidth={2.5}
          strokeLinejoin="round"
          className="chart-draw"
          pathLength={1}
        />
        {[0, Math.floor((n - 1) / 2), n - 1].map((i) => (
          <text
            key={i}
            x={x(i)}
            y={HEIGHT - 7}
            textAnchor={i === 0 ? "start" : i === n - 1 ? "end" : "middle"}
            className="fill-muted text-[10px] tabular-nums"
          >
            {formatShortDate(dates[i])}
          </text>
        ))}
      </svg>
      <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
        <li className="flex items-center gap-2">
          <svg width="22" height="6" aria-hidden>
            <line
              x1="0"
              x2="22"
              y1="3"
              y2="3"
              stroke="#8A9BA8"
              strokeWidth="2"
              strokeDasharray="5 4"
            />
          </svg>
          Sem a medida · menor saldo {formatBRL(Math.min(...before))}
        </li>
        <li className="flex items-center gap-2">
          <svg width="22" height="6" aria-hidden>
            <line x1="0" x2="22" y1="3" y2="3" stroke="#0877B7" strokeWidth="2.5" />
          </svg>
          Com a medida · menor saldo {formatBRL(Math.min(...after))}
        </li>
      </ul>
    </div>
  );
}
