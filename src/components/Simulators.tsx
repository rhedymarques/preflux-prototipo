import { useMemo, type ReactNode } from "react";
import { ArrowRight, TriangleAlert } from "lucide-react";
import type { Business, StatusLevel } from "../data/mockData";
import { formatBRL, formatPercent, formatShortDate, formatSignedBRL } from "../lib/format";
import {
  INSTALLMENT_STEPS,
  installmentDailyDelta,
  pixDailyDelta,
  pixMarginLimit,
  scenarioMetrics,
  simulateInstallments,
  simulatePix,
  type InstallmentStep,
} from "../lib/simulations";
import { ForecastChart } from "./ForecastChart";
import { Card, Eyebrow, SectionTitle, statusStyles } from "./ui";

function Verdict({ level, children }: { level: StatusLevel | "neutral"; children: ReactNode }) {
  if (level === "neutral") {
    return (
      <p className="rounded-xl bg-surface px-3 py-2.5 text-[13px] leading-snug text-muted">
        {children}
      </p>
    );
  }
  const s = statusStyles[level];
  return (
    <p
      className={`flex items-start gap-2 rounded-xl border px-3 py-2.5 text-[13px] font-medium leading-snug ${s.bg} ${s.text} ${s.ring}`}
      aria-live="polite"
    >
      <s.Icon aria-hidden className="mt-0.5 size-4 shrink-0" strokeWidth={2.4} />
      <span>
        <span className="sr-only">{s.label}: </span>
        {children}
      </span>
    </p>
  );
}

function BeforeAfter({
  label,
  before,
  after,
  negative,
  flush,
}: {
  label: string;
  before: string;
  after: string;
  negative?: boolean;
  flush?: boolean;
}) {
  return (
    <div className={`flex items-center justify-between gap-2 ${flush ? "" : "py-2"}`}>
      <span className="text-[13px] text-muted">{label}</span>
      <span className="flex shrink-0 items-center gap-1.5 text-[13px] tabular-nums">
        <span className="text-muted">{before}</span>
        <ArrowRight aria-label="passa para" className="size-3.5 text-muted" />
        <span className={`font-semibold ${negative ? "text-risk" : "text-ink"}`}>{after}</span>
      </span>
    </div>
  );
}

function ScenarioPanel({
  business,
  horizon,
  delta,
  costLabel,
  monthlyCost,
  label,
  note,
}: {
  business: Business;
  horizon: 30 | 60;
  delta: number[];
  costLabel: string;
  monthlyCost: number;
  label: string;
  note?: string;
}) {
  const points = useMemo(() => business.forecast.slice(0, horizon), [business, horizon]);
  const m = useMemo(() => scenarioMetrics(points, delta), [points, delta]);
  const neutral = delta.every((d) => Math.round(d) === 0);
  return (
    <div className="mt-4 rounded-2xl border border-line bg-surface p-3.5" aria-live="polite">
      <p className="text-[11px] font-semibold uppercase tracking-[0.1em] text-muted">
        Antes → depois · no seu caixa em {horizon} dias
      </p>
      <div className="mt-1 divide-y divide-line">
        <BeforeAfter
          label="Menor saldo no período"
          before={formatBRL(m.before.min.central)}
          after={formatBRL(m.next.min.central)}
          negative={m.next.min.central < 0}
        />
        <BeforeAfter
          label={`Saldo ao fim de ${horizon} dias`}
          before={formatBRL(m.before.end.central)}
          after={formatBRL(m.next.end.central)}
          negative={m.next.end.central < 0}
        />
        <div className="py-2">
          <BeforeAfter
            label="Efeito líquido no saldo"
            before={formatBRL(0)}
            after={formatSignedBRL(m.netAtEnd)}
            negative={m.netAtEnd < 0}
            flush
          />
          <dl className="mt-1.5 grid grid-cols-2 gap-2">
            <div className="rounded-xl bg-white p-2.5">
              <dt className="text-[11px] leading-tight text-muted">
                Fôlego imediato · dia mais apertado ({formatShortDate(m.before.min.date)})
              </dt>
              <dd className="mt-1 text-sm font-semibold tabular-nums text-ink">
                {formatSignedBRL(m.boostAtTight)}
              </dd>
            </div>
            <div className="rounded-xl bg-white p-2.5">
              <dt className="text-[11px] leading-tight text-muted">{costLabel}</dt>
              <dd className="mt-1 text-sm font-semibold tabular-nums text-ink">
                {monthlyCost > 0
                  ? `−${formatBRL(monthlyCost)}`
                  : monthlyCost < 0
                    ? `+${formatBRL(-monthlyCost)}`
                    : formatBRL(0)}
                <span className="text-[11px] font-medium text-muted"> /mês</span>
              </dd>
            </div>
          </dl>
        </div>
      </div>
      <div className="mt-3 rounded-xl bg-white p-2">
        <ForecastChart
          points={points}
          businessName={business.name}
          scenario={neutral ? undefined : m.after.map((p) => p.central)}
          scenarioLabel={label}
          height={164}
        />
        <ul className="mt-1 flex flex-wrap gap-x-4 gap-y-1 px-1 text-[11px] text-muted">
          <li className="flex items-center gap-1.5">
            <span aria-hidden className="h-[3px] w-4 rounded-full bg-primary" /> Previsão atual
          </li>
          <li className="flex items-center gap-1.5">
            <svg aria-hidden width="18" height="4" className="overflow-visible">
              <line
                x1="0"
                x2="18"
                y1="2"
                y2="2"
                stroke="#EF8D2A"
                strokeWidth="3"
                strokeDasharray="5 3"
              />
            </svg>
            {label}
          </li>
        </ul>
      </div>
      {note && <p className="mt-2 text-xs leading-relaxed text-muted">{note}</p>}
    </div>
  );
}

export function PixSimulator({
  business,
  horizon,
  discount,
  onDiscountChange,
}: {
  business: Business;
  horizon: 30 | 60;
  discount: number;
  onDiscountChange: (value: number) => void;
}) {
  const p = business.simulation;
  const r = simulatePix(p, discount);
  const delta = useMemo(() => pixDailyDelta(p, discount, horizon), [p, discount, horizon]);
  const fill = (discount / 6) * 100;
  const label = `${discount.toLocaleString("pt-BR", { minimumFractionDigits: 1 })}%`;
  const overMargin = discount > pixMarginLimit(p);

  return (
    <Card id="teste-pix" labelledBy="pix-title">
      <Eyebrow>Teste uma mudança</Eyebrow>
      <SectionTitle id="pix-title">Oferecer desconto no Pix</SectionTitle>
      <p className="mt-1.5 text-sm leading-relaxed text-muted">
        Parte de quem paga no crédito, débito ou dinheiro passa para o Pix. Só quem vinha do crédito
        traz dinheiro antes (era D+30). Em troca, todo pagamento no Pix passa a ter desconto. A
        adesão cresce aos poucos nas primeiras 4 semanas.
      </p>

      <div className="mt-4 flex items-end justify-between">
        <label htmlFor="pix-range" className="text-sm font-medium text-ink">
          Desconto para quem pagar no Pix
        </label>
        <output htmlFor="pix-range" className="text-2xl font-semibold tabular-nums text-primary">
          {label}
        </output>
      </div>
      <input
        id="pix-range"
        type="range"
        min={0}
        max={6}
        step={0.5}
        value={discount}
        onChange={(e) => onDiscountChange(Number(e.target.value))}
        aria-valuetext={`${label} de desconto no Pix`}
        className="range mt-2"
        style={{ ["--fill" as string]: `${fill}%` }}
      />
      <div className="flex justify-between text-[11px] text-muted tabular-nums" aria-hidden>
        <span>0%</span>
        <span>3%</span>
        <span>6%</span>
      </div>

      {overMargin && (
        <p
          role="alert"
          className="mt-3 flex items-start gap-2 rounded-xl border border-[#E8C547] bg-[#FFF8D6] px-3 py-2.5 text-[13px] font-medium leading-snug text-[#6B4E00]"
        >
          <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0" strokeWidth={2.4} />
          Atenção: este desconto consome boa parte da margem e reduz o saldo ao fim de 60 dias.
        </p>
      )}

      <ScenarioPanel
        business={business}
        horizon={horizon}
        delta={delta}
        label={`Com ${label} no Pix`}
        costLabel="Custo do desconto (menos a taxa evitada)"
        monthlyCost={Math.round(r.netCost)}
        note={`Vendas no Pix: ${formatPercent(r.pixBefore)} → ${formatPercent(r.pixAfter)}. Margem do negócio: ${formatPercent(p.margin)}.`}
      />
      <div className="mt-3">
        <Verdict level={r.level}>{r.verdict}</Verdict>
      </div>
    </Card>
  );
}

export function InstallmentSimulator({
  business,
  horizon,
  maxInstallments,
  onMaxChange,
}: {
  business: Business;
  horizon: 30 | 60;
  maxInstallments: InstallmentStep;
  onMaxChange: (value: InstallmentStep) => void;
}) {
  const p = business.simulation;
  const current = p.currentMaxInstallments;
  const idx = INSTALLMENT_STEPS.indexOf(maxInstallments);
  const r = simulateInstallments(p, maxInstallments);
  const delta = useMemo(
    () => installmentDailyDelta(p, maxInstallments, horizon),
    [p, maxInstallments, horizon],
  );
  const fill = (idx / (INSTALLMENT_STEPS.length - 1)) * 100;
  const text = maxInstallments === 1 ? "Só à vista (1×)" : `Até ${maxInstallments}×`;

  return (
    <Card id="teste-parcelas" labelledBy="parcelas-title">
      <Eyebrow>Teste uma mudança</Eyebrow>
      <SectionTitle id="parcelas-title">Ajustar parcelas das vendas</SectionTitle>
      <p className="mt-1.5 text-sm leading-relaxed text-muted">
        Menos parcelas trazem o dinheiro antes, mas alguns clientes podem deixar de comprar. A
        mudança vale para novas vendas, então só aparece no caixa a partir de 30 dias.
      </p>

      <div className="mt-4 flex items-end justify-between">
        <label htmlFor="parcelas-range" className="text-sm font-medium text-ink">
          Até quantas parcelas?
        </label>
        <output
          htmlFor="parcelas-range"
          className="text-2xl font-semibold tabular-nums text-primary"
        >
          {maxInstallments}×
        </output>
      </div>
      <input
        id="parcelas-range"
        type="range"
        min={0}
        max={INSTALLMENT_STEPS.length - 1}
        step={1}
        value={idx}
        onChange={(e) => onMaxChange(INSTALLMENT_STEPS[Number(e.target.value)])}
        aria-valuetext={`${text} no cartão${maxInstallments === current ? ", condição atual" : ""}`}
        className="range mt-2"
        style={{ ["--fill" as string]: `${fill}%` }}
      />
      <div
        className="relative flex justify-between text-[11px] tabular-nums text-muted"
        aria-hidden
      >
        {INSTALLMENT_STEPS.map((s) => (
          <span
            key={s}
            className={`w-7 text-center ${s === current ? "font-semibold text-ink" : ""}`}
          >
            {s}×
            {s === current && <span className="block text-[9px] font-medium uppercase">hoje</span>}
          </span>
        ))}
      </div>

      <ScenarioPanel
        business={business}
        horizon={horizon}
        delta={delta}
        label={`Com até ${maxInstallments}× no cartão`}
        costLabel={
          r.marginChange < 0
            ? "Custo da conversão (vendas perdidas × margem)"
            : "Lucro extra estimado"
        }
        monthlyCost={Math.round(-r.marginChange)}
        note={`Vendas parceladas: ${formatSignedBRL(r.salesChange)} por mês · entra no 1º mês: ${formatBRL(
          r.firstMonthBefore,
        )} → ${formatBRL(r.firstMonthAfter)}.`}
      />
      <div className="mt-3">
        <Verdict level={r.level}>{r.verdict}</Verdict>
      </div>
    </Card>
  );
}
