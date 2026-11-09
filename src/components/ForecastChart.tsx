import { useId, useMemo, useState, type KeyboardEvent, type PointerEvent } from "react";
import type { ForecastPoint } from "../data/mockData";
import { formatAxisBRL, formatBRL, formatDayLabel, formatShortDate } from "../lib/format";
import { niceTicks, summarize } from "../lib/forecast";
import { useElementWidth } from "./useElementWidth";

const HEIGHT = 208;
const PAD = { top: 14, right: 10, bottom: 26, left: 52 };

export function ForecastChart({
  points,
  businessName,
}: {
  points: ForecastPoint[];
  businessName: string;
}) {
  const [wrapRef, width] = useElementWidth<HTMLDivElement>();
  const [active, setActive] = useState<number | null>(null);
  const gradId = useId();
  const descId = useId();
  const summary = useMemo(() => summarize(points), [points]);

  const n = points.length;
  const innerW = Math.max(width - PAD.left - PAD.right, 10);
  const innerH = HEIGHT - PAD.top - PAD.bottom;

  const { ticks, yMin, yMax } = useMemo(() => {
    const lo = Math.min(0, ...points.map((p) => p.lower));
    const hi = Math.max(0, ...points.map((p) => p.upper));
    const t = niceTicks(lo, hi, 4);
    return { ticks: t, yMin: t[0], yMax: t[t.length - 1] };
  }, [points]);

  const x = (i: number) => PAD.left + (i / Math.max(n - 1, 1)) * innerW;
  const y = (v: number) => PAD.top + (1 - (v - yMin) / (yMax - yMin || 1)) * innerH;

  const linePath = points
    .map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(p.central).toFixed(1)}`)
    .join("");
  const bandPath =
    points.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(p.upper).toFixed(1)}`).join("") +
    points
      .map((_, k) => {
        const i = n - 1 - k;
        return `L${x(i).toFixed(1)},${y(points[i].lower).toFixed(1)}`;
      })
      .join("") +
    "Z";

  const step = n > 31 ? 10 : 5;
  const xTicks = points.map((_, i) => i).filter((i) => i % step === 0);

  const pick = (e: PointerEvent<SVGSVGElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const px = ((e.clientX - rect.left) / rect.width) * width;
    const i = Math.round(((px - PAD.left) / innerW) * (n - 1));
    setActive(Math.min(n - 1, Math.max(0, i)));
  };

  const onKey = (e: KeyboardEvent<SVGSVGElement>) => {
    const cur = active ?? summary.minIdx;
    let next: number | null = cur;
    if (e.key === "ArrowRight") next = Math.min(n - 1, cur + 1);
    else if (e.key === "ArrowLeft") next = Math.max(0, cur - 1);
    else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = n - 1;
    else if (e.key === "Escape") next = null;
    else return;
    e.preventDefault();
    setActive(next);
  };

  const ap = active !== null ? points[active] : null;
  const tipLeft = active !== null ? Math.min(Math.max(x(active) - 78, 4), width - 160) : 0;
  const tipAbove = ap ? y(ap.upper) > 70 : true;

  const ariaLabel = `Gráfico da previsão de caixa de ${businessName} para ${n} dias. Saldo previsto ao fim: ${formatBRL(
    summary.end.central,
  )}. Menor saldo: ${formatBRL(summary.min.central)} em ${formatShortDate(summary.min.date)}.`;

  return (
    <div ref={wrapRef} className="relative -mx-1 select-none">
      <svg
        width={width}
        height={HEIGHT}
        role="img"
        tabIndex={0}
        aria-label={ariaLabel}
        aria-describedby={descId}
        className="block touch-pan-y rounded-xl focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
        onPointerDown={pick}
        onPointerMove={(e) => (e.pointerType === "mouse" || e.buttons ? pick(e) : undefined)}
        onPointerLeave={(e) => e.pointerType === "mouse" && setActive(null)}
        onKeyDown={onKey}
        onBlur={() => setActive(null)}
      >
        <defs>
          <linearGradient id={gradId} x1="0" x2="0" y1="0" y2="1">
            <stop offset="0%" stopColor="#0877B7" stopOpacity="0.2" />
            <stop offset="100%" stopColor="#0877B7" stopOpacity="0.1" />
          </linearGradient>
        </defs>

        {ticks.map((t) => (
          <g key={t}>
            <line
              x1={PAD.left}
              x2={width - PAD.right}
              y1={y(t)}
              y2={y(t)}
              stroke="#E2ECF3"
              strokeWidth={1}
            />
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

        <path d={bandPath} fill={`url(#${gradId})`} className="chart-fade" />

        <line
          x1={PAD.left}
          x2={width - PAD.right}
          y1={y(0)}
          y2={y(0)}
          stroke="#5A7386"
          strokeWidth={1.25}
          strokeDasharray="4 4"
        />
        <text
          x={width - PAD.right}
          y={y(0) - 5}
          textAnchor="end"
          className="fill-muted text-[10px] font-medium"
        >
          R$ 0
        </text>

        <path
          d={linePath}
          fill="none"
          stroke="#0877B7"
          strokeWidth={2.5}
          strokeLinejoin="round"
          strokeLinecap="round"
          className="chart-draw"
          pathLength={1}
        />

        {/* Dia mais apertado */}
        <circle
          cx={x(summary.minIdx)}
          cy={y(summary.min.central)}
          r={5}
          fill="#fff"
          stroke="#C2410C"
          strokeWidth={2.5}
        />

        {xTicks.map((i) => (
          <text
            key={i}
            x={x(i)}
            y={HEIGHT - 8}
            textAnchor="middle"
            className="fill-muted text-[10px] tabular-nums"
          >
            {formatShortDate(points[i].date)}
          </text>
        ))}

        {ap && active !== null && (
          <g pointerEvents="none">
            <line
              x1={x(active)}
              x2={x(active)}
              y1={PAD.top}
              y2={HEIGHT - PAD.bottom}
              stroke="#0877B7"
              strokeOpacity={0.35}
            />
            <circle
              cx={x(active)}
              cy={y(ap.central)}
              r={5.5}
              fill="#0877B7"
              stroke="#fff"
              strokeWidth={2}
            />
          </g>
        )}
      </svg>

      {ap && (
        <div
          className="pointer-events-none absolute z-10 w-[156px] rounded-xl border border-line bg-white/95 px-3 py-2 shadow-lg backdrop-blur"
          style={{ left: tipLeft, top: tipAbove ? 2 : HEIGHT - 96 }}
        >
          <p className="text-[11px] font-medium text-muted">{formatDayLabel(ap.date)}</p>
          <p
            className={`text-sm font-semibold tabular-nums ${ap.central < 0 ? "text-risk" : "text-ink"}`}
          >
            {formatBRL(ap.central)}
          </p>
          <p className="mt-0.5 text-[10px] leading-tight text-muted tabular-nums">
            Variação: {formatAxisBRL(ap.lower)} a {formatAxisBRL(ap.upper)}
          </p>
        </div>
      )}

      <p id={descId} className="sr-only" aria-live="polite">
        {ap
          ? `${formatDayLabel(ap.date)}: saldo previsto ${formatBRL(ap.central)}, variação possível de ${formatBRL(
              ap.lower,
            )} a ${formatBRL(ap.upper)}.`
          : "Use as setas esquerda e direita para percorrer os dias."}
      </p>
    </div>
  );
}
