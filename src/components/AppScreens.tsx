import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import {
  ArrowDownLeft,
  ArrowRight,
  ArrowUpRight,
  Banknote,
  Bike,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  CircleCheck,
  Clock3,
  CreditCard,
  Plus,
  QrCode,
  ReceiptText,
  RotateCcw,
  Search,
  ShoppingBag,
  Trash2,
  TrendingUp,
  TriangleAlert,
  WalletCards,
  X,
  type LucideIcon,
} from "lucide-react";
import {
  businessToday,
  isoAddDays,
  type BaseBusinessId,
  type Business,
  type BusinessId,
  type CashTransaction,
  type OperationalData,
  type Payable,
  type PaymentMethod,
} from "../data/mockData";
import {
  formatBRL,
  formatDayLabel,
  formatLongDate,
  formatPercent,
  formatShortDate,
  parseBRL,
} from "../lib/format";
import { paymentTerms, pendingFromWeek } from "../lib/receivables";
import { isTypingTarget } from "../lib/hotkeys";
import { summarize } from "../lib/forecast";
import {
  IN_CATEGORIES,
  IN_PAYMENTS,
  OUT_CATEGORIES,
  OUT_PAYMENTS,
  entryArrivals,
  type EntryKind,
  type LedgerDraft,
} from "../lib/ledger";
import { BusinessSelect } from "./BusinessSelect";
import {
  Card,
  DiagnosisBadge,
  Eyebrow,
  SectionTitle,
  SimulatedHistoryNotice,
  StaleBalanceNotice,
  StatusBadge,
  SyntheticFooter,
  statusStyles,
} from "./ui";

const dateBR = formatShortDate;

const termIcons: Partial<Record<PaymentMethod, LucideIcon>> = {
  Pix: QrCode,
  Dinheiro: Banknote,
  Débito: CreditCard,
  "Crédito à vista": Clock3,
  "Crédito parcelado": CalendarDays,
  "Delivery (app)": Bike,
};
const signed = (value: number) => `${value >= 0 ? "+" : "−"} ${formatBRL(Math.abs(value))}`;

export type EntryPreset = "entry" | "sale" | "bill";

interface SharedProps {
  business: Business;
  data: OperationalData;
  onBusinessChange: (id: BusinessId) => void;
}

const statusLabels: Record<Payable["status"], string> = {
  overdue: "Atrasada",
  today: "Vence hoje",
  upcoming: "A vencer",
  paid: "Paga",
};

const statusTone: Record<Payable["status"], string> = {
  overdue: "bg-risk-soft text-risk ring-1 ring-risk/25",
  today: "bg-warn-soft text-warn ring-1 ring-warn/25",
  upcoming: "bg-surface-2 text-primary-strong ring-1 ring-primary/20",
  paid: "bg-ok-soft text-ok ring-1 ring-ok/25",
};

const statusIcons: Record<Payable["status"], LucideIcon> = {
  overdue: TriangleAlert,
  today: Clock3,
  upcoming: CalendarDays,
  paid: CircleCheck,
};

function StatusPill({ status }: { status: Payable["status"] }) {
  const Icon = statusIcons[status];
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide ${statusTone[status]}`}
    >
      <Icon className="size-3 shrink-0" aria-hidden />
      {statusLabels[status]}
    </span>
  );
}

export function DashboardScreen({
  business,
  data,
  onBusinessChange,
  onForecast,
  onRegister,
}: SharedProps & { onForecast: () => void; onRegister: (preset: EntryPreset) => void }) {
  const today = businessToday(business);
  const commitments = data.payables.filter((p) => p.status !== "paid").slice(0, 3);
  const receivables = data.receivables.slice(0, 2);
  const summary = useMemo(() => summarize(business.forecast), [business.forecast]);
  const history = data.balanceHistory;
  const min = Math.min(...history);
  const max = Math.max(...history);
  const points = history
    .map(
      (v, i) =>
        `${(i / (history.length - 1)) * 280},${72 - ((v - min) / Math.max(max - min, 1)) * 55}`,
    )
    .join(" ");
  const healthy = business.status.level === "positive";
  const statusStyle = statusStyles[business.status.level];
  const change = Math.round(data.balanceChange);

  return (
    <div className="space-y-4 px-4 pb-8 pt-5 md:space-y-6 md:px-0">
      <header className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <Eyebrow>Resumo do dia</Eyebrow>
          <h1 className="mt-1 text-[27px] font-bold tracking-tight text-ink">
            Bom dia{data.owner ? `, ${data.owner}` : "!"}
          </h1>
          <p className="mt-1 text-sm text-muted">Aqui está o movimento de {business.name}.</p>
        </div>
        <div className="lg:hidden">
          <BusinessSelect value={business.id} onChange={onBusinessChange} />
        </div>
      </header>

      <StaleBalanceNotice today={business.today} balanceDate={business.balanceDate} />

      {/* Grid superior de 3 colunas no desktop */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3 lg:gap-5">
        <Card labelledBy="saldo-hoje" className="flex flex-col justify-between">
          <div>
            <div className="flex items-start justify-between">
              <div>
                <Eyebrow>Saldo hoje</Eyebrow>
                <h2
                  id="saldo-hoje"
                  className={`mt-1 text-[28px] font-bold tabular-nums ${data.currentBalance < 0 ? "text-risk" : "text-ink"}`}
                >
                  {formatBRL(data.currentBalance)}
                </h2>
                <p
                  className={`mt-1 text-xs font-semibold ${change > 0 ? "text-ok" : change < 0 ? "text-risk" : "text-muted"}`}
                >
                  {change === 0
                    ? "Sem variação desde ontem"
                    : `${change > 0 ? "↑ Subiu" : "↓ Caiu"} ${formatBRL(Math.abs(change))} desde ontem`}
                </p>
              </div>
              <span className="grid size-11 place-items-center rounded-2xl bg-surface-3 text-primary">
                <WalletCards className="size-5" aria-hidden />
              </span>
            </div>
            <svg
              viewBox="0 0 280 78"
              className="mt-4 h-20 w-full"
              role="img"
              aria-label={`Saldo dos últimos sete dias, de ${formatBRL(history[0])} a ${formatBRL(history.at(-1) ?? 0)}`}
            >
              <defs>
                <linearGradient id="home-fill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0" stopColor="#0877B7" stopOpacity=".25" />
                  <stop offset="1" stopColor="#0877B7" stopOpacity="0" />
                </linearGradient>
              </defs>
              <polyline points={`0,78 ${points} 280,78`} fill="url(#home-fill)" stroke="none" />
              <polyline
                points={points}
                fill="none"
                stroke="#0877B7"
                strokeWidth="3"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </div>
          <div className="mt-2 flex justify-between text-[10px] text-muted">
            <span>{dateBR(isoAddDays(today, -(history.length - 1)))}</span>
            <span>Hoje</span>
          </div>
        </Card>

        <section
          aria-labelledby="alerta-title"
          className={`flex flex-col justify-between rounded-[20px] border p-4 ${statusStyle.ring} ${statusStyle.bg}`}
        >
          <div>
            <div className="flex items-center justify-between gap-2">
              <Eyebrow className={statusStyle.text}>Olhar à frente</Eyebrow>
              <StatusBadge level={business.status.level} />
            </div>
            <div className="mt-2.5 flex gap-3">
              <span
                className={`grid size-10 shrink-0 place-items-center rounded-xl bg-white/80 ${statusStyle.text}`}
              >
                <statusStyle.Icon className="size-5" aria-hidden />
              </span>
              <div className="min-w-0 flex-1">
                <h2 id="alerta-title" className="text-[16px] font-semibold leading-snug text-ink">
                  {healthy
                    ? "Caixa saudável nos próximos 60 dias"
                    : business.status.level === "risk"
                      ? `Caixa com risco de ficar negativo perto de ${dateBR(summary.min.date)}`
                      : `Seu caixa pode ficar apertado perto de ${dateBR(summary.min.date)}`}
                </h2>
                <p className="mt-1 text-xs text-ink/75">
                  Menor saldo previsto:{" "}
                  <span
                    className={`font-semibold tabular-nums ${summary.min.central < 0 ? "text-risk" : "text-ink"}`}
                  >
                    {formatBRL(summary.min.central)}
                  </span>{" "}
                  · Sugestão: <span className="font-semibold">{business.suggestion.headline}</span>
                </p>
                <button
                  onClick={onForecast}
                  className="mt-2 inline-flex min-h-11 items-center gap-1 text-sm font-semibold text-primary"
                >
                  Ver previsão e medidas <ArrowRight className="size-4" aria-hidden />
                </button>
              </div>
            </div>
          </div>
          <DiagnosisBadge
            templateId={business.templateId}
            level={business.status.level}
            lowHistory={business.lowHistory}
            marginShort={business.marginShort}
          />
        </section>

        <section aria-labelledby="atalhos-title" className="flex flex-col justify-between">
          <Card labelledBy="atalhos-title" className="h-full">
            <Eyebrow>Ações Rápidas</Eyebrow>
            <h2 id="atalhos-title" className="text-base font-bold text-ink">
              Lançamentos & Previsão
            </h2>
            <div className="mt-3 grid grid-cols-1 sm:grid-cols-3 lg:grid-cols-1 gap-2">
              {(
                [
                  { Icon: ShoppingBag, label: "Registrar venda", action: () => onRegister("sale") },
                  {
                    Icon: ReceiptText,
                    label: "Registrar conta a pagar",
                    action: () => onRegister("bill"),
                  },
                  { Icon: TrendingUp, label: "Ver projeção 60 dias", action: onForecast },
                ] as { Icon: LucideIcon; label: string; action: () => void }[]
              ).map(({ Icon, label, action }) => (
                <button
                  key={label}
                  onClick={action}
                  className="flex items-center gap-3 rounded-xl border border-line bg-surface p-2.5 text-left transition hover:border-primary/40 hover:bg-surface-2"
                >
                  <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-surface-3 text-primary">
                    <Icon className="size-4" aria-hidden />
                  </span>
                  <span className="text-xs font-semibold text-ink">{label}</span>
                </button>
              ))}
            </div>
          </Card>
        </section>
      </div>

      {/* Grid inferior com compromissos e resumo */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2 lg:gap-5">
        <Card labelledBy="compromissos-title">
          <Eyebrow>Próximos compromissos</Eyebrow>
          <SectionTitle id="compromissos-title">O que entra e o que sai</SectionTitle>
          <ul className="mt-3 divide-y divide-line">
            {commitments.map((item) => (
              <li key={item.id} className="flex items-center gap-3 py-3">
                <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-risk-soft text-risk">
                  <ArrowUpRight className="size-4" aria-hidden />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-semibold text-ink">{item.description}</p>
                  <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-muted">
                    {dateBR(item.dueDate)} <StatusPill status={item.status} />
                  </p>
                </div>
                <span className="text-sm font-semibold tabular-nums text-ink">
                  − {formatBRL(item.amount)}
                </span>
              </li>
            ))}
            {!commitments.length && (
              <li className="py-3 text-sm text-muted">Nenhuma conta em aberto.</li>
            )}
            {receivables.map((item) => (
              <li key={`${item.description}-${item.date}`} className="flex items-center gap-3 py-3">
                <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-ok-soft text-ok">
                  <ArrowDownLeft className="size-4" aria-hidden />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-semibold text-ink">{item.description}</p>
                  <p className="text-xs text-muted">{dateBR(item.date)} · a receber</p>
                </div>
                <span className="text-sm font-semibold tabular-nums text-ok">
                  + {formatBRL(item.amount)}
                </span>
              </li>
            ))}
          </ul>
        </Card>

        <Card labelledBy="ciclo-caixa-title">
          <Eyebrow>Ciclo Financeiro</Eyebrow>
          <SectionTitle id="ciclo-caixa-title">Prazos de recebimento</SectionTitle>
          <p className="mt-1 text-xs text-muted">
            Intervalo entre o momento da venda e o dinheiro cair na conta da empresa.
          </p>
          <div className="mt-4 space-y-2.5">
            {[
              { label: "Pix", time: "Imediato (D+0)", tone: "text-ok", bg: "bg-ok-soft" },
              { label: "Cartão de Débito", time: "1 dia útil (D+1)", tone: "text-primary", bg: "bg-surface-2" },
              { label: "Cartão de Crédito à Vista", time: "30 dias (D+30)", tone: "text-warn", bg: "bg-warn-soft" },
              { label: "Cartão Parcelado", time: "30 a 90 dias conforme parcelas", tone: "text-ink", bg: "bg-surface-2" },
            ].map((c) => (
              <div key={c.label} className="flex items-center justify-between rounded-xl border border-line p-2.5 text-xs">
                <span className="font-semibold text-ink">{c.label}</span>
                <span className={`rounded-lg px-2 py-0.5 font-semibold ${c.tone} ${c.bg}`}>{c.time}</span>
              </div>
            ))}
          </div>
          <p className="mt-3 rounded-xl bg-surface-2 px-3 py-2 text-center text-[11px] text-muted">
            Dados atualizados há 2 h · Fonte: maquininha conciliada
          </p>
        </Card>
      </div>

      <SyntheticFooter />
    </div>
  );
}

export function SalesScreen({
  business,
  onBusinessChange,
  onRegister,
  data,
}: SharedProps & { onRegister: () => void }) {
  const today = businessToday(business);
  const [period, setPeriod] = useState<1 | 7 | 30>(7);
  const [activeBar, setActiveBar] = useState<number | null>(null);
  useEffect(() => {
    setActiveBar(null);
  }, [period, business.id]);

  const sales = data.dailySales.slice(-period);
  const previous = data.dailySales.slice(-(period * 2), -period);
  const total = sales.reduce((sum, d) => sum + d.total, 0);
  const count = sales.reduce((sum, d) => sum + d.count, 0);
  // Com vendas reais importadas, só compara quando há um período anterior completo; na
  // simulação, para 30 dias usa-se uma referência sintética (não há histórico anterior).
  const realSales = Boolean(data.importedSales);
  const comparable = !realSales || previous.length === period;
  const previousTotal = previous.reduce((sum, d) => sum + d.total, 0) || total * 0.94;
  const previousCount = previous.reduce((sum, d) => sum + d.count, 0) || count * 0.96;
  const ticket = total / Math.max(count, 1);
  const previousTicket = previousTotal / Math.max(previousCount, 1);
  const pct = (now: number, before: number) =>
    comparable ? ((now - before) / Math.max(before, 1)) * 100 : null;
  const variation = pct(total, previousTotal);
  const maxSale = Math.max(...sales.map((d) => d.total), 1);
  const terms = useMemo(
    () => paymentTerms(business.templateId, business.simulation, business.paymentShares),
    [business.templateId, business.simulation, business.paymentShares],
  );
  const pending = useMemo(() => pendingFromWeek(data.dailySales, terms), [data.dailySales, terms]);
  const inspectedDay = activeBar !== null ? sales[activeBar] : sales.at(-1);

  // Escala os produtos mais vendidos proporcionalmente ao período selecionado (1, 7 ou 30 dias)
  const baseDayTotal = data.dailySales.at(-1)?.total || 1;
  const periodFactor = Math.max(0.5, total / Math.max(baseDayTotal, 1));

  return (
    <div className="relative space-y-4 px-4 pb-24 pt-5 md:space-y-6 md:px-0 lg:pb-8">
      <header className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <Eyebrow>Vendas</Eyebrow>
          <h1 className="mt-1 text-[27px] font-bold tracking-tight text-ink">
            Como você está vendendo
          </h1>
        </div>
        <div className="lg:hidden">
          <BusinessSelect value={business.id} onChange={onBusinessChange} />
        </div>
      </header>

      {data.importedSales ? (
        <p className="rounded-xl border border-ok/25 bg-ok-soft px-3 py-2 text-[13px] leading-snug text-ink">
          <strong className="text-ok">Vendas por dia da sua planilha.</strong> {data.importedSales.days}{" "}
          dias desde {dateBR(data.importedSales.from)}, contando as linhas de venda. Formas de
          pagamento e produtos ainda são estimativas do segmento.
        </p>
      ) : (
        <SimulatedHistoryNotice custom={business.custom} what="Vendas e produtos" />
      )}

      <div
        className="grid grid-cols-3 gap-1 rounded-full bg-surface-3/70 p-1"
        role="radiogroup"
        aria-label="Período das vendas"
      >
        {(
          [
            [1, "Hoje"],
            [7, "7 dias"],
            [30, "30 dias"],
          ] as const
        ).map(([value, label]) => (
          <button
            key={value}
            role="radio"
            aria-checked={period === value}
            onClick={() => setPeriod(value)}
            className={`h-11 rounded-full text-xs font-semibold ${period === value ? "bg-white text-primary shadow-sm" : "text-muted"}`}
          >
            {label}
          </button>
        ))}
      </div>

      <div className="grid grid-cols-3 gap-2 lg:gap-4">
        <Kpi label="Total vendido" value={formatBRL(total)} change={variation} />
        <Kpi label="Nº de vendas" value={String(count)} change={pct(count, previousCount)} />
        <Kpi label="Ticket médio" value={formatBRL(ticket)} change={pct(ticket, previousTicket)} />
      </div>

      {/* Grid de 2 colunas no desktop */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2 lg:gap-6">
        <div className="space-y-4">
          <Card labelledBy="vendas-dia">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <div>
                <Eyebrow>Ritmo de vendas</Eyebrow>
                <SectionTitle id="vendas-dia">Vendas por dia</SectionTitle>
              </div>
              {inspectedDay && (
                <p className="rounded-lg bg-surface-2 px-2.5 py-1 text-[11px] font-medium text-ink">
                  <span className="font-semibold text-primary-strong">
                    {inspectedDay.date === today ? "Hoje" : dateBR(inspectedDay.date)}
                  </span>
                  {" · "}
                  <span className="font-bold tabular-nums">{formatBRL(inspectedDay.total)}</span>
                  {" · "}
                  <span className="text-muted">{inspectedDay.count} vendas</span>
                </p>
              )}
            </div>
            <div
              className="mt-4 flex h-36 items-end gap-1"
              aria-label={`Gráfico de vendas: ${formatBRL(total)} no período`}
            >
              {sales.map((day, idx) => {
                const isSelected = activeBar === idx;
                const showLabel =
                  period <= 7
                    ? true
                    : idx === 0 || idx === Math.floor(sales.length / 2) || idx === sales.length - 1;
                return (
                  <button
                    type="button"
                    key={day.date}
                    onClick={() => setActiveBar((cur) => (cur === idx ? null : idx))}
                    onMouseEnter={() => setActiveBar(idx)}
                    onMouseLeave={() => setActiveBar(null)}
                    aria-label={`${dateBR(day.date)}: ${formatBRL(day.total)} em ${day.count} vendas`}
                    className="group flex min-w-0 flex-1 flex-col items-center justify-end gap-1 focus:outline-none"
                  >
                    <span
                      className={`w-full rounded-t transition-colors ${
                        isSelected
                          ? "bg-accent"
                          : "bg-primary group-hover:bg-primary-strong group-focus-visible:bg-accent"
                      }`}
                      style={{ height: `${Math.max(10, (day.total / maxSale) * 102)}px` }}
                    />
                    <span
                      className={`text-[9px] tabular-nums ${
                        isSelected ? "font-bold text-ink" : "text-muted"
                      }`}
                    >
                      {showLabel ? (period <= 7 ? dateBR(day.date).slice(0, 2) : dateBR(day.date)) : ""}
                    </span>
                  </button>
                );
              })}
            </div>
            <p className="mt-2 text-[11px] text-muted">
              Passe o mouse ou toque em uma coluna para inspecionar o total do dia.
            </p>
          </Card>

          <Card labelledBy="produtos-title">
            <div className="flex items-baseline justify-between gap-2">
              <div>
                <Eyebrow>Produtos mais vendidos</Eyebrow>
                <SectionTitle id="produtos-title">Destaques do período</SectionTitle>
              </div>
              <span className="rounded-full bg-surface-2 px-2.5 py-0.5 text-[11px] font-semibold text-primary">
                {period === 1 ? "Hoje" : `${period} dias`}
              </span>
            </div>
            <ol className="mt-3 divide-y divide-line">
              {data.products.map((p, i) => {
                const scaledQty = Math.max(1, Math.round(p.quantity * periodFactor));
                const scaledTotal = Math.round(p.total * periodFactor);
                return (
                  <li key={p.name} className="flex items-center gap-3 py-3">
                    <span className="grid size-8 place-items-center rounded-full bg-surface-2 text-xs font-bold text-primary">
                      {i + 1}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-semibold">{p.name}</p>
                      <p className="text-xs text-muted">{scaledQty} unidades</p>
                    </div>
                    <span className="text-sm font-semibold tabular-nums">{formatBRL(scaledTotal)}</span>
                  </li>
                );
              })}
            </ol>
          </Card>
        </div>

        <div className="space-y-4">
          <Card labelledBy="entrada-title">
            <Eyebrow>Quando o dinheiro entra</Eyebrow>
            <SectionTitle id="entrada-title">Venda não é saldo na hora</SectionTitle>
            <p className="mt-3 rounded-xl border border-warn/20 bg-warn-soft p-3 text-[13px] font-medium leading-relaxed text-warn">
              Vender hoje não é receber hoje:{" "}
              <span className="font-bold tabular-nums">{formatBRL(pending.within30)}</span> das vendas
              desta semana só entram no caixa nos próximos 30 dias.
              {pending.later > 0 && (
                <span className="mt-1 block text-xs font-normal">
                  Outros {formatBRL(pending.later)} em parcelas entram depois disso.
                </span>
              )}
            </p>
            <ol className="relative mt-4 space-y-3 before:absolute before:bottom-4 before:left-[17px] before:top-4 before:w-px before:bg-line">
              {terms.map((t) => {
                const Icon = termIcons[t.method] ?? CreditCard;
                return (
                  <li key={t.method} className="relative flex items-start gap-3">
                    <span
                      className={`relative grid size-9 shrink-0 place-items-center rounded-xl ${t.method === "Delivery (app)" ? "bg-warn-soft text-accent-strong" : "bg-surface-2 text-primary"}`}
                    >
                      <Icon className="size-4" aria-hidden />
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-baseline justify-between gap-x-2">
                        <p className="text-sm font-semibold text-ink">{t.method}</p>
                        <p className="text-xs font-semibold text-primary-strong">
                          {t.when} · {t.fee === 0 ? "0%" : `taxa ${formatPercent(t.fee, 1)}`}
                        </p>
                      </div>
                      <p className="text-xs leading-relaxed text-muted">{t.detail}</p>
                    </div>
                  </li>
                );
              })}
            </ol>
            <p className="mt-4 text-xs leading-relaxed text-muted">
              A previsão usa a data em que cada pagamento realmente chega ao caixa, já sem as taxas.
            </p>
          </Card>

          <Card labelledBy="pagamentos-title">
            <Eyebrow>Por forma de pagamento</Eyebrow>
            <SectionTitle id="pagamentos-title">Como seus clientes pagam</SectionTitle>
            <p className="mt-1.5 text-[11px] leading-snug text-muted">
              {data.importedPaymentMix
                ? `Medido na sua planilha: ${data.importedPaymentMix.days} dias, com a forma de pagamento reconhecida em ${Math.round(data.importedPaymentMix.coverage * 100)}% do valor. Prazos e taxas seguem os praticados no mercado.`
                : "Participações típicas do segmento. Importe uma planilha com a coluna de forma de pagamento para usar as suas."}
            </p>
            <ul className="mt-4 space-y-3.5">
              {terms.map((t) => (
                <li key={t.method}>
                  <div className="flex items-baseline justify-between gap-2 text-xs">
                    <span className="font-semibold text-ink">{t.method}</span>
                    <span className="tabular-nums text-muted">
                      {Math.round(t.share * 100)}% ·{" "}
                      <span className="font-semibold text-ink">{formatBRL(total * t.share)}</span>
                    </span>
                  </div>
                  <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-surface-3">
                    <span
                      className={`block h-full rounded-full ${t.method === "Delivery (app)" ? "bg-accent" : "bg-primary"}`}
                      style={{ width: `${t.share * 100}%` }}
                    />
                  </div>
                  <p className="mt-1 text-[11px] text-muted">
                    Entra: {t.when} · taxa {t.fee === 0 ? "0%" : formatPercent(t.fee, 1)}
                    {t.fee > 0 && <> · você recebe {formatBRL(total * t.share * (1 - t.fee))}</>}
                  </p>
                </li>
              ))}
            </ul>
          </Card>
        </div>
      </div>

      <SyntheticFooter />
      <button
        onClick={onRegister}
        className="sticky bottom-4 ml-auto flex h-12 items-center gap-2 rounded-full bg-primary px-5 text-sm font-semibold text-white shadow-lg hover:bg-primary-strong transition lg:hidden"
      >
        <Plus className="size-5" aria-hidden /> Registrar venda
      </button>
    </div>
  );
}

function Kpi({ label, value, change }: { label: string; value: string; change: number | null }) {
  return (
    <div className="min-w-0 rounded-2xl border border-line bg-white p-3 shadow-card">
      <p className="text-[10px] leading-tight text-muted">{label}</p>
      <p className="mt-2 truncate text-[14px] font-bold tabular-nums text-ink">{value}</p>
      {change === null ? (
        <p className="mt-1 text-[10px] font-medium text-muted">sem período anterior</p>
      ) : (
        <p className={`mt-1 text-[10px] font-semibold ${change >= 0 ? "text-ok" : "text-risk"}`}>
          {change >= 0 ? "↑" : "↓"} {Math.abs(change).toFixed(1).replace(".", ",")}%
        </p>
      )}
    </div>
  );
}

export function CashScreen({
  business,
  data,
  onBusinessChange,
  onSave,
  onMarkPaid,
  onDeleteEntry,
  onUnmarkPaid,
  openRequest,
  preset,
  onOpenHandled,
}: SharedProps & {
  onSave: (draft: LedgerDraft) => void;
  onMarkPaid: (payable: Payable) => void;
  onDeleteEntry?: (id: string) => void;
  onUnmarkPaid?: (payableId: string) => void;
  openRequest: number;
  preset: EntryPreset;
  /** Avisa que o pedido de abertura foi atendido, para não reabrir a janela ao voltar à aba. */
  onOpenHandled?: () => void;
}) {
  const today = businessToday(business);
  const [sheet, setSheet] = useState(false);
  const [sheetPreset, setSheetPreset] = useState<EntryPreset>("entry");
  const [payableTab, setPayableTab] = useState<"open" | "paid">("open");
  const [txFilter, setTxFilter] = useState<"all" | "in" | "out">("all");
  const [date, setDate] = useState(today);
  // Se o dia virar (ou o negócio mudar) enquanto a tela está aberta, volta para o novo "hoje".
  useEffect(() => setDate(today), [today]);
  const [period, setPeriod] = useState<1 | 7 | 14 | 30>(1);
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<"recent" | "high" | "low">("recent");
  const searchRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (openRequest === 0) return;
    setSheetPreset(preset);
    setSheet(true);
    onOpenHandled?.();
    // Abre apenas quando um atalho faz um novo pedido.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openRequest]);

  // Com extrato importado dá para voltar até a linha mais antiga (limitado a 90 dias).
  const importedFrom = data.importedHistory?.from;
  const earliest = isoAddDays(today, -90);
  const firstDay =
    importedFrom && importedFrom < isoAddDays(today, -13)
      ? importedFrom > earliest
        ? importedFrom
        : earliest
      : isoAddDays(today, -13);
  const lastDay = isoAddDays(today, 59);
  const periodStart = isoAddDays(date, -(period - 1));
  const day = data.transactions.filter((t) => t.date >= periodStart && t.date <= date);
  const needle = normalizeText(query.trim());
  const filteredDay = day
    .filter((t) => (txFilter === "all" ? true : txFilter === "in" ? t.amount > 0 : t.amount < 0))
    .filter(
      (t) =>
        !needle ||
        normalizeText(`${t.description} ${t.category} ${t.payment} ${t.origin}`).includes(needle),
    )
    .sort((a, b) =>
      sort === "recent"
        ? b.date.localeCompare(a.date)
        : sort === "high"
          ? Math.abs(b.amount) - Math.abs(a.amount)
          : Math.abs(a.amount) - Math.abs(b.amount),
    );
  const rangeLabel =
    period === 1
      ? date === today
        ? "Hoje"
        : formatDayLabel(date)
      : `${dateBR(periodStart)} a ${dateBR(date)}`;
  const entries = day.filter((t) => t.amount > 0).reduce((s, t) => s + t.amount, 0);
  const exits = day.filter((t) => t.amount < 0).reduce((s, t) => s + Math.abs(t.amount), 0);
  const payables =
    payableTab === "paid"
      ? data.payables
          .filter((p) => p.status === "paid")
          .sort((a, b) => (b.paidDate ?? b.dueDate).localeCompare(a.paidDate ?? a.dueDate))
      : data.payables.filter((p) => p.status !== "paid");
  const isToday = date === today;
  const openTotal = data.payables
    .filter((p) => p.status !== "paid")
    .reduce((sum, p) => sum + p.amount, 0);
  const listTotal = payables.reduce((sum, p) => sum + p.amount, 0);

  // Teclado: ← → percorrem os dias e T volta para hoje (fora de campos e de janelas abertas).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented) return;
      if (isTypingTarget(e.target) || document.querySelector('[role="dialog"]')) return;
      // O gráfico e os grupos de opções usam as setas quando estão em foco.
      const el = e.target as HTMLElement | null;
      const arrowsTaken = !!el?.closest?.('svg[role="img"], [role="radiogroup"], [role="tablist"]');
      if (e.key === "ArrowLeft" && !arrowsTaken)
        setDate((d) => (d > firstDay ? isoAddDays(d, -1) : d));
      else if (e.key === "ArrowRight" && !arrowsTaken)
        setDate((d) => (d < lastDay ? isoAddDays(d, 1) : d));
      else if (e.key.toLowerCase() === "t") setDate(today);
      else if (e.key === "/") searchRef.current?.focus();
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [firstDay, lastDay]);

  const payableActions = (p: Payable, compact: boolean) => {
    const isManual = p.id.includes("-manual-");
    const size = compact ? "h-8 px-3" : "min-h-11 px-4";
    return (
      <>
        {p.status !== "paid" && (
          <button
            type="button"
            onClick={() => onMarkPaid(p)}
            aria-label={compact ? `Marcar ${p.description} como paga` : undefined}
            className={`${size} whitespace-nowrap rounded-full border border-primary/30 text-xs font-semibold text-primary hover:bg-surface-2 transition`}
          >
            {compact ? "Pagar" : "Marcar como paga"}
          </button>
        )}
        {p.status === "paid" && onUnmarkPaid && (
          <button
            type="button"
            onClick={() => onUnmarkPaid(p.id)}
            className={`inline-flex ${size} items-center gap-1.5 whitespace-nowrap rounded-full border border-line text-xs font-semibold text-muted hover:bg-surface-2 hover:text-ink transition`}
          >
            <RotateCcw className="size-3.5" aria-hidden />
            Desfazer{compact ? "" : " pagamento"}
          </button>
        )}
        {isManual && onDeleteEntry && (
          <button
            type="button"
            onClick={() => onDeleteEntry(p.id)}
            aria-label={`Excluir ${p.description}`}
            className={`inline-flex ${compact ? "size-8 justify-center" : "min-h-11 px-3.5"} items-center gap-1.5 rounded-full border border-risk/25 text-xs font-semibold text-risk hover:bg-risk-soft transition`}
          >
            <Trash2 className="size-3.5" aria-hidden />
            {!compact && "Excluir"}
          </button>
        )}
      </>
    );
  };

  return (
    <div className="relative space-y-4 px-4 pb-24 pt-5 md:space-y-6 md:px-0 lg:pb-8">
      <header className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <Eyebrow>Caixa diário</Eyebrow>
          <h1 className="mt-1 text-[27px] font-bold tracking-tight text-ink">Entradas e saídas</h1>
        </div>
        <div className="lg:hidden">
          <BusinessSelect value={business.id} onChange={onBusinessChange} />
        </div>
      </header>

      <div className="flex items-center justify-between rounded-2xl border border-line bg-white p-1.5 shadow-card">
        <button
          type="button"
          onClick={() => setDate((d) => isoAddDays(d, -1))}
          disabled={date <= firstDay}
          className="grid size-11 place-items-center rounded-xl text-primary hover:bg-surface-2 disabled:text-line-strong"
          aria-label="Dia anterior"
        >
          <ChevronLeft className="size-5" aria-hidden />
        </button>
        <div className="text-center" aria-live="polite">
          <p className="text-sm font-semibold text-ink">
            {isToday ? "Hoje" : formatDayLabel(date)}
          </p>
          <p className="text-xs text-muted">
            {formatLongDate(date)}
            <span className="hidden lg:inline"> · use ← → para trocar de dia</span>
          </p>
        </div>
        <button
          type="button"
          onClick={() => setDate((d) => isoAddDays(d, 1))}
          disabled={date >= lastDay}
          className="grid size-11 place-items-center rounded-xl text-primary hover:bg-surface-2 disabled:text-line-strong"
          aria-label="Próximo dia"
        >
          <ChevronRight className="size-5" aria-hidden />
        </button>
      </div>
      {!isToday && (
        <button
          type="button"
          onClick={() => setDate(today)}
          className="-mt-2 min-h-11 text-xs font-semibold text-primary"
        >
          Voltar para hoje
        </button>
      )}

      {data.importedHistory ? (
        <p className="rounded-xl border border-ok/25 bg-ok-soft px-3 py-2 text-[13px] leading-snug text-ink">
          <strong className="text-ok">Movimentações do seu extrato importado.</strong>{" "}
          {data.importedHistory.count} linhas desde {dateBR(data.importedHistory.from)}. Elas já
          estão no saldo que você informou, por isso não alteram o saldo nem a previsão.
        </p>
      ) : (
        <SimulatedHistoryNotice custom={business.custom} what="Vendas e movimentações" />
      )}

      {/* Desktop: período, busca e ordenação das movimentações */}
      <div className="hidden flex-wrap items-center gap-3 lg:flex">
        <div
          className="flex gap-1 rounded-full bg-surface-3/70 p-1"
          role="radiogroup"
          aria-label="Período das movimentações"
        >
          {(
            [
              [1, "Dia"],
              [7, "7 dias"],
              [14, "14 dias"],
              ...(data.importedHistory ? ([[30, "30 dias"]] as const) : []),
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              role="radio"
              aria-checked={period === id}
              onClick={() => setPeriod(id)}
              className={`h-9 rounded-full px-4 text-xs font-semibold transition ${
                period === id ? "bg-white text-primary shadow-sm" : "text-muted hover:text-ink"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
        <label className="relative min-w-56 flex-1">
          <span className="sr-only">Buscar nas movimentações</span>
          <Search
            aria-hidden
            className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-muted"
          />
          <input
            ref={searchRef}
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== "Escape") return;
              e.preventDefault();
              if (query) setQuery("");
              else e.currentTarget.blur();
            }}
            placeholder="Buscar por descrição, categoria ou forma de pagamento"
            className="h-11 w-full rounded-full border border-line bg-white pl-10 pr-12 text-sm text-ink outline-none placeholder:text-muted focus:border-primary"
          />
          <kbd className="pointer-events-none absolute right-3.5 top-1/2 -translate-y-1/2 rounded border border-line-strong px-1.5 text-[10px] font-semibold leading-4 text-muted">
            /
          </kbd>
        </label>
        <label className="flex items-center gap-2 text-xs font-semibold text-muted">
          Ordenar
          <select
            value={sort}
            onChange={(e) => setSort(e.target.value as typeof sort)}
            className="h-11 rounded-full border border-line bg-white px-3 text-sm font-medium text-ink outline-none focus:border-primary"
          >
            <option value="recent">Mais recentes</option>
            <option value="high">Maior valor</option>
            <option value="low">Menor valor</option>
          </select>
        </label>
      </div>

      <dl className="grid grid-cols-3 gap-2 lg:gap-4">
        <DayTotal label="Entradas" value={entries} tone="ok" />
        <DayTotal label="Saídas" value={exits} tone="risk" />
        <DayTotal
          label={period === 1 ? "Saldo do dia" : `Saldo de ${period} dias`}
          value={entries - exits}
          tone="ink"
        />
      </dl>

      {/* Grid de 2 colunas no desktop */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12 lg:gap-6">
        <div className="space-y-4 lg:col-span-5">
          <section aria-labelledby="lancamentos-title">
            <div className="flex items-end justify-between">
              <div>
                <Eyebrow>Movimentações</Eyebrow>
                <SectionTitle id="lancamentos-title">{rangeLabel}</SectionTitle>
              </div>
              <span className="text-xs text-muted">
                {filteredDay.length} {filteredDay.length === 1 ? "lançamento" : "lançamentos"}
              </span>
            </div>
            <div
              className="mt-2.5 grid grid-cols-3 gap-1 rounded-full bg-surface-2 p-1"
              role="radiogroup"
              aria-label="Filtrar movimentações do dia"
            >
              {(
                [
                  ["all", "Todos"],
                  ["in", "Entradas"],
                  ["out", "Saídas"],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  role="radio"
                  aria-checked={txFilter === id}
                  onClick={() => setTxFilter(id)}
                  className={`h-9 rounded-full text-xs font-semibold transition ${
                    txFilter === id ? "bg-white text-primary shadow-sm" : "text-muted hover:text-ink"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
            <ul className="mt-3 overflow-hidden rounded-[20px] border border-line bg-white px-4 shadow-card">
              {filteredDay.map((t) => (
                <Transaction
                  key={t.id}
                  item={t}
                  onDelete={onDeleteEntry}
                  showDate={period > 1}
                />
              ))}
              {!filteredDay.length && (
                <li className="py-6 text-center text-sm text-muted">
                  Nenhum lançamento{" "}
                  {txFilter !== "all" || needle ? "com este filtro " : ""}
                  {period === 1 ? "neste dia" : "neste período"}.
                </li>
              )}
            </ul>
          </section>
        </div>

        <div className="space-y-4 lg:col-span-7">
          <Card labelledBy="contas-title">
            <div className="flex items-end justify-between gap-3">
              <div>
                <Eyebrow>Contas a pagar</Eyebrow>
                <SectionTitle id="contas-title">Organize seus vencimentos</SectionTitle>
              </div>
              <p className="hidden text-right text-xs text-muted lg:block">
                Em aberto
                <span className="block text-base font-bold tabular-nums text-ink">
                  {formatBRL(openTotal)}
                </span>
              </p>
            </div>
            <div className="mt-3 grid grid-cols-2 rounded-full bg-surface-2 p-1" role="tablist">
              {(
                [
                  ["open", "A vencer"],
                  ["paid", "Pagas"],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  role="tab"
                  aria-selected={payableTab === id}
                  onClick={() => setPayableTab(id)}
                  className={`h-11 rounded-full text-xs font-semibold ${payableTab === id ? "bg-white text-primary shadow-sm" : "text-muted"}`}
                >
                  {label}
                </button>
              ))}
            </div>
            {/* Celular: lista em cartões */}
            <ul className="mt-2 divide-y divide-line xl:hidden">
              {payables.map((p) => (
                <li key={p.id} className="py-3">
                  <div className="flex justify-between gap-3">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold text-ink">{p.description}</p>
                      <p className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-muted">
                        {p.status === "paid" && p.paidDate
                          ? `Paga em ${dateBR(p.paidDate)}`
                          : `Vence em ${dateBR(p.dueDate)}`}
                        <StatusPill status={p.status} />
                      </p>
                    </div>
                    <p className="text-sm font-semibold tabular-nums">{formatBRL(p.amount)}</p>
                  </div>
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    {payableActions(p, false)}
                  </div>
                </li>
              ))}
            </ul>
            {/* Desktop: tabela densa com total */}
            {payables.length > 0 && (
              <table className="mt-3 hidden w-full table-fixed border-collapse text-sm xl:table">
                <thead>
                  <tr className="border-b border-line-strong text-left text-[11px] uppercase tracking-wider text-muted">
                    <th scope="col" className="w-[92px] py-2 pr-3 font-semibold">
                      {payableTab === "paid" ? "Paga em" : "Vencimento"}
                    </th>
                    <th scope="col" className="py-2 pr-3 font-semibold">
                      Conta e situação
                    </th>
                    <th scope="col" className="w-[118px] py-2 pr-3 text-right font-semibold">
                      Valor
                    </th>
                    <th scope="col" className="w-[136px] py-2 text-right font-semibold">
                      <span className="sr-only">Ações</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {payables.map((p) => (
                    <tr key={p.id} className="border-b border-line transition hover:bg-surface">
                      <td className="whitespace-nowrap py-2.5 pr-3 tabular-nums text-muted">
                        {dateBR(p.status === "paid" && p.paidDate ? p.paidDate : p.dueDate)}
                      </td>
                      <td className="py-2.5 pr-3">
                        <p className="truncate font-semibold text-ink" title={p.description}>
                          {p.description}
                        </p>
                        <p className="mt-1">
                          <StatusPill status={p.status} />
                        </p>
                      </td>
                      <td className="whitespace-nowrap py-2.5 pr-3 text-right font-semibold tabular-nums text-ink">
                        {formatBRL(p.amount)}
                      </td>
                      <td className="py-2.5">
                        <div className="flex items-center justify-end gap-1.5">
                          {payableActions(p, true)}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr>
                    <td colSpan={2} className="py-3 pr-3 text-xs font-semibold text-muted">
                      {payables.length} {payables.length === 1 ? "conta" : "contas"} ·{" "}
                      {payableTab === "paid" ? "total pago" : "total em aberto"}
                    </td>
                    <td className="whitespace-nowrap py-3 pr-3 text-right text-sm font-bold tabular-nums text-ink">
                      {formatBRL(listTotal)}
                    </td>
                    <td />
                  </tr>
                </tfoot>
              </table>
            )}
            {!payables.length && (
              <p className="py-6 text-center text-sm text-muted">Nenhuma conta nesta lista.</p>
            )}
          </Card>
        </div>
      </div>

      <SyntheticFooter />
      <button
        type="button"
        onClick={() => {
          setSheetPreset("entry");
          setSheet(true);
        }}
        aria-label="Novo lançamento"
        className="sticky bottom-4 ml-auto grid size-14 place-items-center rounded-full bg-primary text-white shadow-lg hover:bg-primary-strong transition lg:hidden"
      >
        <Plus className="size-6" aria-hidden />
      </button>
      {sheet && (
        <NewEntry
          key={sheetPreset}
          preset={sheetPreset}
          templateId={business.templateId}
          today={today}
          onClose={() => setSheet(false)}
          onSave={(draft) => {
            onSave(draft);
            if (!draft.future) setDate(draft.date);
            setSheet(false);
          }}
        />
      )}
    </div>
  );
}

function DayTotal({
  label,
  value,
  tone,
}: {
  label: string;
  value: number;
  tone: "ok" | "risk" | "ink";
}) {
  return (
    <div className="rounded-2xl bg-white p-3 shadow-card lg:p-4">
      <dt className="text-[10px] text-muted lg:text-xs">{label}</dt>
      <dd
        className={`mt-1 text-xs font-bold tabular-nums lg:text-xl ${tone === "ok" ? "text-ok" : tone === "risk" ? "text-risk" : value < 0 ? "text-risk" : "text-ink"}`}
      >
        {tone === "ink" ? signed(value) : formatBRL(value)}
      </dd>
    </div>
  );
}

/** Minúsculas e sem acentos, para a busca encontrar "cartao" em "Cartão". */
const normalizeText = (text: string) =>
  text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();

function Transaction({
  item,
  onDelete,
  showDate = false,
}: {
  item: CashTransaction;
  onDelete?: (id: string) => void;
  showDate?: boolean;
}) {
  const income = item.amount > 0;
  // Só lançamentos manuais podem ser excluídos aqui. O registro "Pagamento · …" de uma conta
  // baixada se desfaz pela própria conta ("Desfazer"), não pela exclusão do lançamento.
  const isManual = item.id.includes("-manual-") && !item.id.startsWith("pagamento-");
  return (
    <li className="flex items-center gap-3 border-b border-line py-3 last:border-0">
      <span
        className={`grid size-10 shrink-0 place-items-center rounded-xl ${income ? "bg-ok-soft text-ok" : "bg-risk-soft text-risk"}`}
      >
        {income ? (
          <ArrowDownLeft className="size-5" aria-label="Entrada" />
        ) : (
          <ArrowUpRight className="size-5" aria-label="Saída" />
        )}
      </span>
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-semibold text-ink">{item.description}</p>
        <p className="truncate text-[11px] text-muted">
          {showDate && <span className="font-semibold text-ink">{dateBR(item.date)} · </span>}
          {item.category} · {item.payment} · {item.origin}
        </p>
        {item.note && <p className="text-[11px] font-medium text-primary-strong">{item.note}</p>}
      </div>
      <div className="flex items-center gap-1.5">
        <span className={`text-sm font-semibold tabular-nums ${income ? "text-ok" : "text-risk"}`}>
          {signed(item.amount)}
        </span>
        {isManual && onDelete && (
          <button
            type="button"
            onClick={() => onDelete(item.id)}
            aria-label={`Remover lançamento ${item.description}`}
            className="grid size-9 place-items-center rounded-full text-muted hover:bg-risk-soft hover:text-risk"
          >
            <Trash2 className="size-4" aria-hidden />
          </button>
        )}
      </div>
    </li>
  );
}

const fieldClass =
  "mt-1 h-12 w-full rounded-xl border border-line bg-white px-3 text-sm font-medium text-ink outline-none focus:border-primary";

function NewEntry({
  preset,
  templateId,
  today,
  onClose,
  onSave,
}: {
  preset: EntryPreset;
  templateId: BaseBusinessId;
  today: string;
  onClose: () => void;
  onSave: (draft: LedgerDraft) => void;
}) {
  const [kind, setKind] = useState<EntryKind>(preset === "bill" ? "out" : "in");
  const [value, setValue] = useState("");
  const [date, setDate] = useState(today);
  const [description, setDescription] = useState("");
  const [category, setCategory] = useState(preset === "bill" ? "Fornecedor" : "Vendas");
  const [payment, setPayment] = useState(preset === "bill" ? "Boleto" : "Pix");
  const [installments, setInstallments] = useState(3);
  const [future, setFuture] = useState(preset === "bill");
  const [dueDate, setDueDate] = useState(isoAddDays(today, 7));
  const [error, setError] = useState("");
  const switchKindRef = useRef<(next: EntryKind) => void>(() => {});

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // Alt+E / Alt+S alternam Entrada e Saída sem tirar as mãos do teclado.
      if (e.altKey && !e.ctrlKey && !e.metaKey && (e.code === "KeyE" || e.code === "KeyS")) {
        e.preventDefault();
        switchKindRef.current(e.code === "KeyE" ? "in" : "out");
        return;
      }
      if (e.key !== "Escape") return;
      e.preventDefault();
      onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  const switchKind = (next: EntryKind) => {
    setKind(next);
    setCategory(next === "in" ? IN_CATEGORIES[0] : OUT_CATEGORIES[0]);
    setPayment(next === "in" ? "Pix" : "Boleto");
    setFuture(false);
  };

  switchKindRef.current = switchKind;

  const amount = parseBRL(value);
  const isFuture = kind === "out" && future;
  const draft: LedgerDraft = {
    kind,
    amount,
    date: isFuture ? today : date,
    description:
      description.trim() ||
      (kind === "in" ? (category === "Vendas" ? "Venda registrada" : category) : category),
    category,
    payment: isFuture ? "Boleto" : payment,
    installments: payment === "Crédito parcelado" ? installments : 1,
    future: isFuture,
    dueDate: isFuture ? dueDate : undefined,
  };
  const arrivals = amount > 0 ? entryArrivals(draft, templateId) : [];
  const timing = isFuture
    ? `Entra na previsão como saída em ${dateBR(dueDate)}.`
    : arrivals.length > 1
      ? `${arrivals.length} parcelas entram em ${arrivals.map((a) => dateBR(a.date)).join(", ")}.`
      : arrivals[0]
        ? `${kind === "in" ? "Entra no" : "Sai do"} caixa em ${dateBR(arrivals[0].date)} (${formatBRL(Math.abs(arrivals[0].amount))} líquido${arrivals[0].part ? ` · ${arrivals[0].part}` : ""}).`
        : "";

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!(amount > 0)) {
      setError("Informe um valor maior que zero.");
      return;
    }
    onSave(draft);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center sm:justify-center bg-ink/50 p-0 sm:p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="novo-title"
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <form
        onSubmit={submit}
        noValidate
        className="max-h-[92%] w-full sm:max-w-md overflow-y-auto rounded-t-[28px] sm:rounded-3xl bg-white p-5 sm:p-6 shadow-2xl"
      >
        <div className="flex items-center justify-between">
          <h2 id="novo-title" className="text-xl font-bold text-ink">
            Novo lançamento
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="grid size-11 place-items-center rounded-full bg-surface-2 hover:bg-surface-3"
            aria-label="Fechar (Esc)"
            title="Fechar (Esc)"
          >
            <X className="size-5" aria-hidden />
          </button>
        </div>
        <div
          className="mt-4 grid grid-cols-2 rounded-full bg-surface-2 p-1"
          role="radiogroup"
          aria-label="Tipo de lançamento"
        >
          {(
            [
              ["in", "Entrada"],
              ["out", "Saída"],
            ] as const
          ).map(([id, label]) => (
            <button
              type="button"
              key={id}
              role="radio"
              aria-checked={kind === id}
              onClick={() => switchKind(id)}
              className={`h-11 rounded-full text-sm font-semibold ${kind === id ? "bg-white text-primary shadow-sm" : "text-muted"}`}
            >
              {label}
              <kbd className="ml-2 hidden rounded border border-line-strong px-1.5 text-[10px] font-semibold leading-4 text-muted lg:inline">
                Alt+{id === "in" ? "E" : "S"}
              </kbd>
            </button>
          ))}
        </div>
        <label className="mt-4 block text-xs font-semibold text-ink">
          Valor
          <div
            className={`mt-1 flex items-center rounded-2xl border px-4 focus-within:border-primary ${error ? "border-risk" : "border-line"}`}
          >
            <span className="font-semibold text-muted">R$</span>
            <input
              inputMode="decimal"
              autoFocus
              value={value}
              onChange={(e) => {
                setValue(e.target.value.replace(/[^\d.,]/g, ""));
                setError("");
              }}
              placeholder="0,00"
              aria-invalid={!!error}
              aria-describedby={error ? "valor-erro" : undefined}
              className="h-14 min-w-0 flex-1 bg-transparent px-2 text-xl font-bold tabular-nums outline-none"
            />
          </div>
        </label>
        {error && (
          <p id="valor-erro" className="mt-1 text-xs font-semibold text-risk">
            {error}
          </p>
        )}
        <label className="mt-3 block text-[11px] font-semibold text-ink">
          Descrição (opcional)
          <input
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder={kind === "in" ? "Ex.: Encomenda da festa" : "Ex.: Boleto da distribuidora"}
            className={fieldClass}
          />
        </label>
        <div className="mt-3 grid grid-cols-2 gap-3">
          {!isFuture && (
            <label className="block text-[11px] font-semibold text-ink">
              Data
              <input
                type="date"
                value={date}
                min={isoAddDays(today, -13)}
                max={isoAddDays(today, 59)}
                onChange={(e) => e.target.value && setDate(e.target.value)}
                className={fieldClass}
              />
            </label>
          )}
          <label className="block text-[11px] font-semibold text-ink">
            Categoria
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className={fieldClass}
            >
              {(kind === "in" ? IN_CATEGORIES : OUT_CATEGORIES).map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
          </label>
          {!isFuture && (
            <label className="block text-[11px] font-semibold text-ink">
              Forma de pagamento
              <select
                value={payment}
                onChange={(e) => setPayment(e.target.value)}
                className={fieldClass}
              >
                {(kind === "in" ? IN_PAYMENTS : OUT_PAYMENTS).map((p) => (
                  <option key={p}>{p}</option>
                ))}
              </select>
            </label>
          )}
          {kind === "in" && payment === "Crédito parcelado" && (
            <label className="block text-[11px] font-semibold text-ink">
              Parcelas
              <select
                value={installments}
                onChange={(e) => setInstallments(Number(e.target.value))}
                className={fieldClass}
              >
                {[2, 3, 4, 5, 6, 10, 12].map((n) => (
                  <option key={n} value={n}>
                    {n}x
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
        {kind === "out" && (
          <label className="mt-4 flex min-h-12 items-center gap-3 rounded-2xl bg-surface p-3 text-sm font-medium">
            <input
              type="checkbox"
              checked={future}
              onChange={(e) => setFuture(e.target.checked)}
              className="size-5 accent-primary"
            />
            É uma conta futura?
          </label>
        )}
        {isFuture && (
          <label className="mt-3 block text-[11px] font-semibold text-ink">
            Vencimento
            <input
              type="date"
              value={dueDate}
              min={today}
              max={isoAddDays(today, 59)}
              onChange={(e) => e.target.value && setDueDate(e.target.value)}
              className={fieldClass}
            />
          </label>
        )}
        {timing && (
          <p className="mt-4 flex items-start gap-2 rounded-xl bg-surface-2 px-3 py-2.5 text-xs leading-relaxed text-primary-strong">
            <CalendarDays className="mt-px size-4 shrink-0" aria-hidden />
            {timing}
          </p>
        )}
        <button
          type="submit"
          className="mt-5 h-12 w-full rounded-full bg-primary text-sm font-semibold text-white"
        >
          Salvar
        </button>
      </form>
    </div>
  );
}
