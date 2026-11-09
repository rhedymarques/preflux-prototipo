import { useState, type ReactNode } from "react";
import { ArrowRight } from "lucide-react";
import type { Business, StatusLevel } from "../data/mockData";
import { formatBRL, formatPercent, formatSignedBRL } from "../lib/format";
import {
  INSTALLMENT_STEPS,
  simulateInstallments,
  simulatePix,
  type InstallmentStep,
} from "../lib/simulations";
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

function BeforeAfter({ label, before, after }: { label: string; before: string; after: string }) {
  return (
    <div className="flex items-center justify-between gap-2 py-2">
      <span className="text-[13px] text-muted">{label}</span>
      <span className="flex items-center gap-1.5 text-[13px] tabular-nums">
        <span className="text-muted">{before}</span>
        <ArrowRight aria-label="passa para" className="size-3.5 text-muted" />
        <span className="font-semibold text-ink">{after}</span>
      </span>
    </div>
  );
}

function Bar({
  label,
  value,
  max,
  tone,
  sign,
}: {
  label: string;
  value: number;
  max: number;
  tone: string;
  sign: string;
}) {
  const pct = max > 0 ? Math.max((Math.abs(value) / max) * 100, value !== 0 ? 3 : 0) : 0;
  return (
    <div>
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-[13px] text-ink">{label}</span>
        <span className="text-sm font-semibold tabular-nums text-ink">
          {value === 0 ? formatBRL(0) : `${sign}${formatBRL(Math.abs(value))}`}
        </span>
      </div>
      <div className="mt-1.5 h-2.5 overflow-hidden rounded-full bg-surface-2" aria-hidden>
        <div
          className={`h-full rounded-full transition-[width] duration-300 ${tone}`}
          style={{ width: `${pct}%` }}
        />
      </div>
    </div>
  );
}

export function PixSimulator({ business }: { business: Business }) {
  const [discount, setDiscount] = useState(2);
  const r = simulatePix(business.simulation, discount);
  const max = Math.max(r.earlyMoney, r.discountCost, 1);
  const fill = (discount / 6) * 100;
  const label = `${discount.toLocaleString("pt-BR", { minimumFractionDigits: 1 })}%`;

  return (
    <Card id="teste-pix" labelledBy="pix-title">
      <Eyebrow>Teste uma mudança</Eyebrow>
      <SectionTitle id="pix-title">Oferecer desconto no Pix</SectionTitle>
      <p className="mt-1.5 text-sm leading-relaxed text-muted">
        Veja se receber mais vendas na hora compensa dar um desconto a quem paga no Pix.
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
        onChange={(e) => setDiscount(Number(e.target.value))}
        aria-valuetext={`${label} de desconto no Pix`}
        className="range mt-2"
        style={{ ["--fill" as string]: `${fill}%` }}
      />
      <div className="flex justify-between text-[11px] text-muted tabular-nums" aria-hidden>
        <span>0%</span>
        <span>3%</span>
        <span>6%</span>
      </div>

      <div className="mt-4 rounded-2xl border border-line bg-surface p-3.5">
        <p className="text-[11px] font-semibold uppercase tracking-[0.1em] text-muted">
          Antes e depois · por mês
        </p>
        <div className="mt-1 divide-y divide-line">
          <BeforeAfter
            label="Vendas pagas no Pix"
            before={formatPercent(r.pixBefore)}
            after={formatPercent(r.pixAfter)}
          />
          <BeforeAfter
            label="Entra na hora"
            before={formatBRL(r.pixBefore * business.simulation.monthlySales)}
            after={formatBRL(r.pixAfter * business.simulation.monthlySales)}
          />
        </div>
        <div className="mt-3 space-y-3">
          <Bar
            label="Dinheiro que entra antes"
            value={r.earlyMoney}
            max={max}
            tone="bg-primary"
            sign="+"
          />
          <Bar
            label="Custo do desconto"
            value={r.discountCost}
            max={max}
            tone="bg-accent"
            sign="−"
          />
        </div>
        <p className="mt-3 text-xs leading-relaxed text-muted">
          Taxa de cartão evitada:{" "}
          <span className="font-medium text-ink">{formatSignedBRL(r.feeSaved)}</span> · Custo
          líquido: <span className="font-medium text-ink">{formatBRL(Math.max(r.netCost, 0))}</span>
          {r.earlyMoney > 0 && (
            <>
              {" "}
              ({formatPercent(Math.max(r.costPerReal, 0), 1)} do valor adiantado; antecipar custa
              cerca de 2%)
            </>
          )}
        </p>
      </div>
      <div className="mt-3">
        <Verdict level={r.level}>{r.verdict}</Verdict>
      </div>
    </Card>
  );
}

export function InstallmentSimulator({ business }: { business: Business }) {
  const current = business.simulation.currentMaxInstallments;
  const [idx, setIdx] = useState(() => Math.max(INSTALLMENT_STEPS.indexOf(current) - 1, 0));
  const value = INSTALLMENT_STEPS[idx] as InstallmentStep;
  const r = simulateInstallments(business.simulation, value);
  const fill = (idx / (INSTALLMENT_STEPS.length - 1)) * 100;
  const text = value === 1 ? "Só à vista (1×)" : `Até ${value}×`;

  return (
    <Card id="teste-parcelas" labelledBy="parcelas-title">
      <Eyebrow>Teste uma mudança</Eyebrow>
      <SectionTitle id="parcelas-title">Ajustar parcelas das vendas</SectionTitle>
      <p className="mt-1.5 text-sm leading-relaxed text-muted">
        Menos parcelas podem trazer dinheiro antes, mas alguns clientes podem deixar de comprar.
        Compare os dois efeitos.
      </p>

      <div className="mt-4 flex items-end justify-between">
        <label htmlFor="parcelas-range" className="text-sm font-medium text-ink">
          Até quantas parcelas?
        </label>
        <output
          htmlFor="parcelas-range"
          className="text-2xl font-semibold tabular-nums text-primary"
        >
          {value}×
        </output>
      </div>
      <input
        id="parcelas-range"
        type="range"
        min={0}
        max={INSTALLMENT_STEPS.length - 1}
        step={1}
        value={idx}
        onChange={(e) => setIdx(Number(e.target.value))}
        aria-valuetext={`${text} no cartão${value === current ? ", condição atual" : ""}`}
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

      <div className="mt-4 rounded-2xl border border-line bg-surface p-3.5">
        <p className="text-[11px] font-semibold uppercase tracking-[0.1em] text-muted">
          Vendas parceladas · por mês
        </p>
        <div className="mt-1 divide-y divide-line">
          <BeforeAfter
            label="Entra no primeiro mês"
            before={formatBRL(r.firstMonthBefore)}
            after={formatBRL(r.firstMonthAfter)}
          />
        </div>
        <dl className="mt-2 grid grid-cols-2 gap-2">
          <div className="rounded-xl bg-white p-2.5">
            <dt className="text-[11px] leading-tight text-muted">Dinheiro que chega antes</dt>
            <dd className="mt-1 text-sm font-semibold tabular-nums text-ink">
              {formatSignedBRL(r.earlyMoney)}
            </dd>
          </div>
          <div className="rounded-xl bg-white p-2.5">
            <dt className="text-[11px] leading-tight text-muted">
              {r.salesChange < 0
                ? "Vendas que podem deixar de acontecer"
                : "Vendas a mais estimadas"}
            </dt>
            <dd className="mt-1 text-sm font-semibold tabular-nums text-ink">
              {formatSignedBRL(r.salesChange)}
            </dd>
          </div>
        </dl>
        <p className="mt-2 text-xs leading-relaxed text-muted">
          Efeito no lucro do mês:{" "}
          <span className="font-medium text-ink">{formatSignedBRL(r.marginChange)}</span> (margem de{" "}
          {formatPercent(business.simulation.margin)}).
        </p>
      </div>
      <div className="mt-3">
        <Verdict level={r.level}>{r.verdict}</Verdict>
      </div>
    </Card>
  );
}
