import { useEffect, useMemo, useState } from "react";
import {
  ArrowDown,
  ArrowRight,
  ChevronDown,
  ChevronRight,
  Info,
  Lightbulb,
  Sparkles,
  TrendingUp,
} from "lucide-react";
import {
  OPTION_ORDER,
  getOptionContent,
  optionDelta,
  type Business,
  type BusinessId,
  type OptionId,
} from "../data/mockData";
import {
  formatBRL,
  formatLongDate,
  formatPercent,
  formatShortDate,
  formatSignedBRL,
} from "../lib/format";
import { summarize } from "../lib/forecast";
import {
  INSTALLMENT_STEPS,
  installmentDailyDelta,
  pixDailyDelta,
  type InstallmentStep,
} from "../lib/simulations";
import { BusinessSelect } from "./BusinessSelect";
import { ForecastChart, SCENARIO_COLOR } from "./ForecastChart";
import { InstallmentSimulator, PixSimulator } from "./Simulators";
import {
  Card,
  DiagnosisBadge,
  Eyebrow,
  OptionGlyph,
  ReasonGlyph,
  SectionTitle,
  StatusBadge,
  SyntheticFooter,
  statusStyles,
} from "./ui";

export type Horizon = 30 | 60;

interface Props {
  business: Business;
  onBusinessChange: (id: BusinessId) => void;
  horizon: Horizon;
  onHorizonChange: (h: Horizon) => void;
  onOpenOption: (id: OptionId) => void;
  scrollTo: (id: string) => void;
  /** Quantidade de lançamentos e contas pagas pelo usuário já refletidos na curva. */
  userChanges?: number;
  /** Medida selecionada no detalhe para projetar na curva principal. */
  activeOptionOverlay?: OptionId | null;
  onClearOptionOverlay?: () => void;
}

export function PrefluxHome({
  business,
  onBusinessChange,
  horizon,
  onHorizonChange,
  onOpenOption,
  scrollTo,
  userChanges = 0,
  activeOptionOverlay = null,
  onClearOptionOverlay,
}: Props) {
  const points = useMemo(() => business.forecast.slice(0, horizon), [business, horizon]);
  const sim = business.simulation;
  const defaultMax = INSTALLMENT_STEPS[
    Math.max(INSTALLMENT_STEPS.indexOf(sim.currentMaxInstallments) - 1, 0)
  ] as InstallmentStep;
  const [pixDiscount, setPixDiscount] = useState(2);
  const [maxInstallments, setMaxInstallments] = useState<InstallmentStep>(defaultMax);
  // Último simulador tocado: a linha laranja aparece também no gráfico principal.
  const [activeSim, setActiveSim] = useState<"pix" | "parcelas" | null>(null);
  useEffect(() => {
    setPixDiscount(2);
    setMaxInstallments(defaultMax);
    setActiveSim(null);
    // Reinicia os testes ao trocar de negócio.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [business.id]);
  const summary = useMemo(() => summarize(points), [points]);
  const overlay = useMemo(() => {
    if (activeOptionOverlay) {
      const opt = business.options.find((o) => o.id === activeOptionOverlay);
      if (opt && opt.effect !== 0) {
        const content = getOptionContent(activeOptionOverlay, business);
        return {
          values: points.map((p, i) =>
            Math.round(
              p.central +
                optionDelta(activeOptionOverlay, i, opt.effect, summary.minIdx, points.length),
            ),
          ),
          label: `Medida: ${content.title}`,
        };
      }
    }
    if (!activeSim) return null;
    const delta =
      activeSim === "pix"
        ? pixDailyDelta(sim, pixDiscount, horizon)
        : installmentDailyDelta(sim, maxInstallments, horizon);
    if (delta.every((d) => Math.round(d) === 0)) return null;
    return {
      values: points.map((p, i) => p.central + Math.round(delta[i])),
      label:
        activeSim === "pix"
          ? `Com ${pixDiscount.toLocaleString("pt-BR", { minimumFractionDigits: 1 })}% de desconto no Pix`
          : `Com até ${maxInstallments}× no cartão`,
    };
  }, [
    activeOptionOverlay,
    business,
    summary.minIdx,
    activeSim,
    sim,
    pixDiscount,
    maxInstallments,
    horizon,
    points,
  ]);
  const status = statusStyles[business.status.level];
  const suggested = business.options.find((o) => o.id === business.suggestion.optionId)!;

  return (
    <div className="space-y-4 px-4 pb-8 pt-5">
      {/* 1. Topo */}
      <header>
        <Eyebrow>Visão do negócio</Eyebrow>
        <h1 className="mt-1 text-[28px] font-bold leading-tight tracking-tight text-ink">
          Seu caixa, à frente
        </h1>
        <p className="mt-1 text-[15px] text-muted">Veja o que pode acontecer e decida com tempo.</p>
      </header>

      {/* 2. Seletor */}
      <div className="space-y-2">
        <BusinessSelect value={business.id} onChange={onBusinessChange} />
        {business.lowHistory && (
          <p className="flex items-start gap-2 rounded-xl border border-warn/20 bg-warn-soft px-3 py-2 text-[13px] font-medium leading-snug text-warn">
            <Info aria-hidden className="mt-0.5 size-4 shrink-0" />
            Previsão com pouco histórico: use com mais cautela
          </p>
        )}
      </div>

      {/* 3. Alternador */}
      <div
        role="radiogroup"
        aria-label="Período da previsão"
        className="grid grid-cols-2 gap-1 rounded-full bg-surface-3/70 p-1"
      >
        {([30, 60] as const).map((h) => {
          const on = horizon === h;
          return (
            <button
              key={h}
              type="button"
              role="radio"
              aria-checked={on}
              onClick={() => onHorizonChange(h)}
              className={`h-11 rounded-full text-sm font-semibold transition ${
                on ? "bg-white text-primary shadow-sm" : "text-muted hover:text-ink"
              }`}
            >
              {h} dias
            </button>
          );
        })}
      </div>

      {/* 4. Previsão */}
      <Card id="previsao" labelledBy="previsao-title">
        <div className="flex items-start justify-between gap-3">
          <div>
            <Eyebrow>Próximos dias</Eyebrow>
            <SectionTitle id="previsao-title">Previsão de caixa</SectionTitle>
          </div>
          <span className="grid size-10 place-items-center rounded-xl bg-surface-3 text-primary">
            <TrendingUp aria-hidden className="size-5" />
          </span>
        </div>
        <p className="mt-1.5 text-[13px] leading-relaxed text-muted">
          A linha mostra o cenário central. A área clara indica a variação possível.
        </p>
        <div className="mt-3" key={`${business.id}-${horizon}`}>
          <ForecastChart
            points={points}
            businessName={business.name}
            scenario={overlay?.values}
            scenarioLabel={overlay?.label}
          />
        </div>
        <ul className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-muted">
          <li className="flex items-center gap-2">
            <span aria-hidden className="h-[3px] w-5 rounded-full bg-primary" />
            Caminho central
          </li>
          <li className="flex items-center gap-2">
            <span aria-hidden className="h-3 w-5 rounded-sm bg-primary/20" />
            Variação possível
          </li>
          <li className="flex items-center gap-2">
            <span
              aria-hidden
              className="size-3 rounded-full border-[2.5px] border-[#C2410C] bg-white"
            />
            Dia mais apertado
          </li>
          {overlay && (
            <li className="flex items-center gap-2">
              <svg aria-hidden width="20" height="4" className="overflow-visible">
                <line
                  x1="0"
                  x2="20"
                  y1="2"
                  y2="2"
                  stroke={SCENARIO_COLOR}
                  strokeWidth="3"
                  strokeDasharray="5 3"
                />
              </svg>
              {overlay.label}
            </li>
          )}
        </ul>
        {overlay && (
          <button
            type="button"
            onClick={() => {
              setActiveSim(null);
              onClearOptionOverlay?.();
            }}
            className="mt-2 inline-flex min-h-11 items-center rounded-full border border-line px-3 text-xs font-semibold text-primary hover:bg-surface-2"
          >
            Ocultar simulação do gráfico
          </button>
        )}
        <p className="mt-2 text-[11px] text-muted">
          Toque no gráfico para ver o valor de cada dia.
        </p>
        {userChanges > 0 && (
          <p className="mt-3 rounded-xl bg-surface-2 px-3 py-2 text-xs font-medium text-primary-strong">
            Inclui {userChanges} {userChanges === 1 ? "ação registrada" : "ações registradas"} por
            você no Caixa diário. A curva e a variação possível mudam a partir da data de cada
            movimento.
          </p>
        )}
      </Card>

      {/* 5. Situação */}
      <Card labelledBy="situacao-title" className={`border ${status.ring}`}>
        <div className="flex items-center justify-between gap-2">
          <Eyebrow>Situação do negócio</Eyebrow>
          <StatusBadge level={business.status.level} />
        </div>
        <div className="mt-3 flex items-start gap-3">
          <span
            className={`grid size-10 shrink-0 place-items-center rounded-xl ${status.bg} ${status.text}`}
          >
            <status.Icon aria-hidden className="size-5" />
          </span>
          <div>
            <h2 id="situacao-title" className="text-[17px] font-semibold leading-snug text-ink">
              {business.status.title}
            </h2>
            <p className="mt-1 text-[13px] leading-relaxed text-muted">
              {business.status.subtitle(horizon)}
            </p>
          </div>
        </div>
        <DiagnosisBadge
          templateId={business.templateId}
          level={business.status.level}
          lowHistory={business.lowHistory}
        />
        <dl className="mt-4 grid grid-cols-3 gap-2">
          <Indicator
            label={`Saldo ao fim de ${horizon} dias`}
            value={formatBRL(summary.end.central)}
            negative={summary.end.central < 0}
          />
          <Indicator
            label="Menor saldo previsto"
            value={formatBRL(summary.min.central)}
            negative={summary.min.central < 0}
          />
          <Indicator label="Dia mais apertado" value={formatShortDate(summary.min.date)} />
        </dl>
        <p className="mt-3 text-xs leading-relaxed text-muted">
          {summary.negativeDays > 0
            ? `No cenário central, o saldo fica negativo em ${summary.negativeDays} ${
                summary.negativeDays === 1 ? "dia" : "dias"
              }. `
            : ""}
          Chance estimada de saldo negativo em {formatLongDate(summary.min.date)}:{" "}
          <span className="font-semibold text-ink">{formatPercent(summary.probNegativeAtMin)}</span>
          .
        </p>
      </Card>

      {/* 6. Motivos */}
      <Card labelledBy="motivos-title">
        <Eyebrow>Entenda a previsão</Eyebrow>
        <SectionTitle id="motivos-title">Por que este cenário?</SectionTitle>
        <ul className="mt-3 space-y-3">
          {business.reasons.map((r) => (
            <li key={r.title} className="flex gap-3">
              <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-surface-2 text-primary">
                <ReasonGlyph icon={r.icon} className="size-5" />
              </span>
              <div>
                <p className="text-sm font-semibold leading-snug text-ink">{r.title}</p>
                <p className="mt-0.5 text-[13px] leading-relaxed text-muted">{r.detail}</p>
              </div>
            </li>
          ))}
        </ul>
      </Card>

      {/* 7. Sugestão */}
      <section
        id="sugestao"
        aria-labelledby="sugestao-title"
        className="relative scroll-mt-3 overflow-hidden rounded-[20px] bg-gradient-to-br from-primary to-[#0866A0] p-4 text-white shadow-[0_14px_30px_-14px_rgba(8,119,183,0.7)]"
      >
        <div aria-hidden className="absolute -right-10 -top-12 size-40 rounded-full bg-white/10" />
        <div
          aria-hidden
          className="absolute -bottom-16 right-10 size-28 rounded-full bg-accent/25"
        />
        <div className="relative">
          <p className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.12em] text-white/85">
            <Sparkles aria-hidden className="size-3.5" />
            Sugestão para o seu caixa
          </p>
          <div className="mt-2 flex items-start gap-3">
            <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-white/15">
              <Lightbulb aria-hidden className="size-5" />
            </span>
            <h2
              id="sugestao-title"
              className="text-[20px] font-semibold leading-snug tracking-tight"
            >
              {business.suggestion.headline}
            </h2>
          </div>
          <p className="mt-2 text-sm leading-relaxed text-white/90">{business.suggestion.why}</p>
          <p className="mt-3 inline-flex items-center gap-2 rounded-full bg-white/15 px-3 py-1.5 text-xs font-medium">
            Efeito estimado:{" "}
            <span className="font-semibold tabular-nums">{formatSignedBRL(suggested.effect)}</span>{" "}
            no dia mais apertado
          </p>
          <div className="mt-4 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => scrollTo("opcoes")}
              className="inline-flex h-11 items-center gap-1.5 rounded-full bg-white px-4 text-sm font-semibold text-primary transition hover:bg-surface-2"
            >
              Ver o que fazer <ArrowDown aria-hidden className="size-4" />
            </button>
            {business.suggestion.optionId === "promocao" && (
              <button
                type="button"
                onClick={() => onOpenOption("promocao")}
                className="inline-flex h-11 items-center gap-1.5 rounded-full border border-white/40 px-4 text-sm font-semibold text-white transition hover:bg-white/10"
              >
                Entender esta campanha <ArrowRight aria-hidden className="size-4" />
              </button>
            )}
          </div>
        </div>
      </section>

      {/* 8. Opções */}
      <section id="opcoes" aria-labelledby="opcoes-title" className="scroll-mt-3 pt-2">
        <Eyebrow>Compare antes de decidir</Eyebrow>
        <SectionTitle id="opcoes-title">Opções para comparar</SectionTitle>
        <p className="mt-1 text-[13px] text-muted">
          Efeito estimado no saldo do dia mais apertado.
        </p>
        <ul className="mt-3 space-y-2.5">
          {OPTION_ORDER.map((id) => {
            const opt = business.options.find((o) => o.id === id)!;
            const content = getOptionContent(id, business);
            const rec = opt.recommended;
            const blocked = id === "promocao" && business.promotion.status === "blocked";
            return (
              <li key={id}>
                <button
                  type="button"
                  onClick={() => onOpenOption(id)}
                  aria-label={`${content.title}. ${rec ? "Opção indicada." : blocked ? "Não indicada neste momento." : "Não indicada."} Efeito estimado ${
                    opt.effect ? formatSignedBRL(opt.effect) : "sem mudança"
                  }. Ver detalhes.`}
                  className={`group w-full rounded-2xl border p-3.5 text-left transition ${
                    rec
                      ? "border-primary/40 bg-white shadow-card ring-1 ring-primary/15"
                      : "border-line bg-surface hover:bg-white"
                  }`}
                >
                  <div className="flex items-start gap-3">
                    <span
                      className={`grid size-10 shrink-0 place-items-center rounded-xl ${
                        rec ? "bg-primary text-white" : "bg-white text-muted ring-1 ring-line"
                      }`}
                    >
                      <OptionGlyph id={id} className="size-5" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        <span
                          className={`text-sm font-semibold leading-snug ${rec ? "text-ink" : "text-ink/80"}`}
                        >
                          {content.title}
                        </span>
                        {rec && (
                          <span className="rounded-full bg-surface-3 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-primary">
                            Indicada
                          </span>
                        )}
                        {blocked && (
                          <span className="rounded-full bg-warn-soft px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-warn">
                            Não indicada neste momento
                          </span>
                        )}
                      </div>
                      <p className="mt-0.5 text-xs leading-snug text-muted">{content.short}</p>
                    </div>
                    <div className="shrink-0 text-right">
                      <span
                        className={`block text-sm font-semibold tabular-nums ${rec ? "text-primary-strong" : "text-ink/75"}`}
                      >
                        {opt.effect ? formatSignedBRL(opt.effect) : "Sem mudança"}
                      </span>
                      <span className="mt-1 inline-flex min-h-6 items-center gap-0.5 text-xs font-semibold text-primary group-hover:underline">
                        Ver <ChevronRight aria-hidden className="size-3.5" />
                      </span>
                    </div>
                  </div>
                  {!rec && (
                    <p className="mt-2.5 border-t border-line pt-2 text-xs leading-snug text-muted">
                      <span className="font-semibold text-ink/75">Por que não foi indicada: </span>
                      {blocked ? business.promotion.blockedReason : opt.why}
                    </p>
                  )}
                </button>
              </li>
            );
          })}
        </ul>
      </section>

      {/* 9 e 10. Simuladores */}
      <PixSimulator
        business={business}
        horizon={horizon}
        discount={pixDiscount}
        onDiscountChange={(v) => {
          onClearOptionOverlay?.();
          setPixDiscount(v);
          setActiveSim("pix");
        }}
      />
      <InstallmentSimulator
        business={business}
        horizon={horizon}
        maxInstallments={maxInstallments}
        onMaxChange={(v) => {
          onClearOptionOverlay?.();
          setMaxInstallments(v);
          setActiveSim("parcelas");
        }}
      />

      {/* 11. Acordeão */}
      <MethodAccordion />

      {/* 12. Rodapé */}
      <SyntheticFooter />
    </div>
  );
}

function Indicator({
  label,
  value,
  negative,
}: {
  label: string;
  value: string;
  negative?: boolean;
}) {
  return (
    <div className="rounded-xl bg-surface p-2.5">
      <dt className="text-[11px] leading-tight text-muted">{label}</dt>
      <dd
        className={`mt-1.5 text-[13px] font-semibold leading-tight tabular-nums ${negative ? "text-risk" : "text-ink"}`}
      >
        {value}
      </dd>
    </div>
  );
}

function MethodAccordion() {
  const [open, setOpen] = useState(false);
  return (
    <div className="rounded-[20px] border border-line bg-white shadow-card">
      <h2>
        <button
          type="button"
          aria-expanded={open}
          aria-controls="metodo-panel"
          onClick={() => setOpen((v) => !v)}
          className="flex min-h-14 w-full items-center justify-between gap-3 px-4 py-3 text-left text-[15px] font-semibold text-ink"
        >
          Como calculamos esta demonstração
          <ChevronDown
            aria-hidden
            className={`size-5 shrink-0 text-muted transition-transform ${open ? "rotate-180" : ""}`}
          />
        </button>
      </h2>
      {open && (
        <div
          id="metodo-panel"
          className="space-y-3 px-4 pb-4 text-[13px] leading-relaxed text-muted"
        >
          <p>
            <span className="font-semibold text-ink">Previsão estatística.</span> O saldo de cada
            dia é estimado a partir de um histórico sintético de vendas e despesas, considerando dia
            da semana e início do mês.
          </p>
          <p>
            <span className="font-semibold text-ink">Faixa de incerteza.</span> A área clara do
            gráfico é um intervalo de 95%: em 95 de cada 100 cenários simulados, o saldo fica dentro
            dela. Quanto mais distante o dia, maior a faixa. Com pouco histórico, ela fica mais
            larga.
          </p>
          <p>
            <span className="font-semibold text-ink">Contas de caixa determinísticas.</span>{" "}
            Boletos, aluguel, folha e prazos de recebimento do cartão entram como valores e datas
            conhecidos.
          </p>
          <p>
            <span className="font-semibold text-ink">Hipóteses.</span> A resposta dos clientes a
            promoções, a migração para o Pix e a perda de vendas com menos parcelas (elasticidade)
            são suposições para comparar cenários, não medições do seu negócio.
          </p>
        </div>
      )}
    </div>
  );
}
