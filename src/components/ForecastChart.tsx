import { useId, useMemo, useState, type KeyboardEvent, type PointerEvent } from "react";
import type { ForecastPoint } from "../data/mockData";
import { formatAxisBRL, formatBRL, formatDayLabel, formatShortDate } from "../lib/format";
import { niceTicks, summarize } from "../lib/forecast";
import { useElementWidth } from "./useElementWidth";

const PAD_COMPACT = { top: 14, right: 10, bottom: 26, left: 62 };
const PAD_WIDE = { top: 18, right: 16, bottom: 32, left: 78 };
/** A partir desta largura o gráfico usa a tipografia e as marcações de desktop. */
const WIDE_FROM = 720;

export const SCENARIO_COLOR = "#EF8D2A";

export function ForecastChart({
  points,
  businessName,
  scenario,
  scenarioLabel = "Com o ajuste simulado",
  height: baseHeight = 208,
  expand = false,
}: {
  points: ForecastPoint[];
  businessName: string;
  /** Saldo central de um cenário simulado, desenhado como linha laranja tracejada. */
  scenario?: number[];
  scenarioLabel?: string;
  height?: number;
  /** Em telas largas (desktop), cresce em altura para manter a proporção legível. */
  expand?: boolean;
}) {
  const [wrapRef, width] = useElementWidth<HTMLDivElement>();
  const [active, setActive] = useState<number | null>(null);
  const gradId = useId();
  const descId = useId();
  const summary = useMemo(() => summarize(points), [points]);

  const wide = width >= WIDE_FROM;
  const PAD = wide ? PAD_WIDE : PAD_COMPACT;
  const HEIGHT =
    expand && wide ? Math.round(Math.min(420, Math.max(300, width * 0.34))) : baseHeight;
  const axisText = wide ? "text-[12px]" : "text-[10px]";

  const n = points.length;
  const innerW = Math.max(width - PAD.left - PAD.right, 10);
  const innerH = HEIGHT - PAD.top - PAD.bottom;

  const { ticks, yMin, yMax } = useMemo(() => {
    const lo = Math.min(0, ...points.map((p) => p.lower), ...(scenario ?? []));
    const hi = Math.max(0, ...points.map((p) => p.upper), ...(scenario ?? []));
    const t = niceTicks(lo, hi, HEIGHT < 180 ? 3 : 4);
    return { ticks: t, yMin: t[0], yMax: t[t.length - 1] };
  }, [points, scenario, HEIGHT]);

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

  const scenarioPath = scenario
    ?.map((v, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`)
    .join("");

  const step = wide ? (n > 31 ? 7 : 3) : n > 31 ? 10 : 5;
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

  const pillW = wide ? 148 : 112;
  const pillH = wide ? 24 : 18;
  const tipW = wide ? 232 : 184;

  const ap = active !== null ? points[active] : null;
  const tipAbove = ap ? y(ap.upper) > 70 : true;

  const scenarioEnd = scenario?.[scenario.length - 1];
  const ariaLabel = `Gráfico da previsão de caixa de ${businessName} para ${n} dias. Saldo previsto ao fim: ${formatBRL(
    summary.end.central,
  )}. Menor saldo: ${formatBRL(summary.min.central)} em ${formatShortDate(summary.min.date)}.${
    scenarioEnd !== undefined
      ? ` Linha tracejada laranja: ${scenarioLabel.toLowerCase()}, saldo ao fim de ${formatBRL(scenarioEnd)}.`
      : ""
  }`;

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
              className={`fill-muted ${axisText} tabular-nums`}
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

        {scenarioPath && (
          <path
            d={scenarioPath}
            fill="none"
            stroke={SCENARIO_COLOR}
            strokeWidth={2.75}
            strokeDasharray="6 5"
            strokeLinejoin="round"
            strokeLinecap="round"
          />
        )}

        {/* Dia mais apertado (ponto + rótulo discreto diretamente na curva) */}
        <g pointerEvents="none">
          <circle
            cx={x(summary.minIdx)}
            cy={y(summary.min.central)}
            r={5}
            fill="#fff"
            stroke="#C2410C"
            strokeWidth={2.5}
          />
          {active === null && HEIGHT >= 180 && (
            <g
              transform={`translate(${Math.min(
                Math.max(x(summary.minIdx), PAD.left + pillW / 2 + 2),
                width - PAD.right - pillW / 2 - 2,
              ).toFixed(1)}, ${(
                y(summary.min.central) +
                (y(summary.min.central) > HEIGHT - PAD.bottom - 32 ? -(pillH - 2) : pillH + 2)
              ).toFixed(1)})`}
            >
              <rect
                x={-pillW / 2}
                y={-pillH / 2 - 1}
                width={pillW}
                height={pillH}
                rx={pillH / 2}
                fill={summary.min.central < 0 ? "#FDEEEC" : "#FFF4E5"}
                stroke={summary.min.central < 0 ? "#B42318" : "#C2410C"}
                strokeOpacity={0.35}
              />
              <text
                x={0}
                y={wide ? 3.5 : 2.5}
                textAnchor="middle"
                className={`${wide ? "text-[12px]" : "text-[9.5px]"} font-semibold tabular-nums ${
                  summary.min.central < 0 ? "fill-risk" : "fill-warn"
                }`}
              >
                {summary.min.central < 0 ? "Dia crítico" : "Mais apertado"} ·{" "}
                {formatShortDate(summary.min.date)}
              </text>
            </g>
          )}
        </g>

        {xTicks.map((i) => (
          <text
            key={i}
            x={x(i)}
            y={HEIGHT - (wide ? 10 : 8)}
            textAnchor="middle"
            className={`fill-muted ${axisText} tabular-nums`}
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
            {scenario && (
              <circle
                cx={x(active)}
                cy={y(scenario[active])}
                r={4.5}
                fill={SCENARIO_COLOR}
                stroke="#fff"
                strokeWidth={1.75}
              />
            )}
          </g>
        )}
      </svg>

      {ap && active !== null && (
        <div
          className="pointer-events-none absolute z-10 rounded-xl border border-line bg-white/95 px-3 py-2 shadow-lg backdrop-blur"
          style={{
            width: tipW,
            left: Math.min(Math.max(x(active) - tipW / 2, 4), Math.max(width - tipW - 4, 4)),
            top: tipAbove ? 2 : Math.max(HEIGHT - (scenario ? 124 : 104), 2),
          }}
        >
          <div className="flex items-center justify-between gap-1">
            <p className="text-[11px] font-semibold text-muted">{formatDayLabel(ap.date)}</p>
            {active === summary.minIdx && (
              <span className="rounded-full bg-warn-soft px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wide text-warn">
                Mais apertado
              </span>
            )}
          </div>
          <p
            className={`mt-0.5 text-xs font-semibold tabular-nums ${ap.central < 0 ? "text-risk" : "text-ink"}`}
          >
            Caminho central: <span className="text-[13px] font-bold">{formatBRL(ap.central)}</span>
          </p>
          <p className="mt-0.5 text-[10px] leading-snug text-muted tabular-nums">
            Faixa provável: de {formatAxisBRL(ap.lower)} a {formatAxisBRL(ap.upper)}
          </p>
          {scenario && (
            <p className="mt-1 border-t border-line pt-1 text-[11px] font-semibold tabular-nums text-accent-strong">
              Com o ajuste: {formatBRL(scenario[active])}
            </p>
          )}
        </div>
      )}

      <p id={descId} className="sr-only" aria-live="polite">
        {ap
          ? `${formatDayLabel(ap.date)}: caminho central ${formatBRL(ap.central)}, faixa provável de ${formatBRL(
              ap.lower,
            )} a ${formatBRL(ap.upper)}.${
              scenario && active !== null ? ` Com o ajuste: ${formatBRL(scenario[active])}.` : ""
            }`
          : "Use as setas esquerda e direita para percorrer os dias."}
      </p>
    </div>
  );
}
