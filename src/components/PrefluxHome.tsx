import { useEffect, useMemo, useState } from "react";
import {
  ArrowDown,
  ArrowRight,
  ChevronDown,
  ChevronRight,
  FileText,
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
import { printExecutivePdfReport } from "../lib/report";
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
  StaleBalanceNotice,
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
  /** Medidas selecionadas para projetar na curva principal (plano combinado). */
  activeOptionOverlays?: OptionId[];
  onToggleOptionOverlay?: (id: OptionId) => void;
  onClearOptionOverlays?: () => void;
}

export function PrefluxHome({
  business,
  onBusinessChange,
  horizon,
  onHorizonChange,
  onOpenOption,
  scrollTo,
  userChanges = 0,
  activeOptionOverlays = [],
  onToggleOptionOverlay,
  onClearOptionOverlays,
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
    if (activeOptionOverlays && activeOptionOverlays.length > 0) {
      const activeList = activeOptionOverlays
        .map((id) => ({ id, opt: business.options.find((o) => o.id === id) }))
        .filter(
          (item): item is { id: OptionId; opt: (typeof business.options)[number] } =>
            !!item.opt && item.opt.effect !== 0,
        );

      if (activeList.length > 0) {
        const values = points.map((p, i) => {
          let sumDelta = 0;
          for (const item of activeList) {
            sumDelta += optionDelta(item.id, i, item.opt.effect, summary.minIdx, points.length);
          }
          return Math.round(p.central + sumDelta);
        });

        const label =
          activeList.length === 1
            ? `Medida: ${getOptionContent(activeList[0].id, business).title}`
            : `Plano combinado (${activeList.length} medidas: ${activeList
                .map((x) => getOptionContent(x.id, business).title.split(" ")[0])
                .join(" + ")})`;

        return {
          values,
          label,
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
    activeOptionOverlays,
    activeSim,
    business,
    horizon,
    maxInstallments,
    pixDiscount,
    points,
    sim,
    summary.minIdx,
  ]);
  // Desktop: quando o gráfico principal sai da tela, um resumo da simulação acompanha a rolagem.
  const [chartVisible, setChartVisible] = useState(true);
  useEffect(() => {
    const el = document.getElementById("previsao");
    if (!el || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(([entry]) => setChartVisible(entry.isIntersecting), {
      rootMargin: "-80px 0px 0px 0px",
    });
    io.observe(el);
    return () => io.disconnect();
  }, []);
  const overlayMin = overlay ? Math.min(...overlay.values) : null;

  const status = statusStyles[business.status.level];
  const suggested = business.options.find((o) => o.id === business.suggestion.optionId)!;

  return (
    <div className="space-y-4 px-4 pb-8 pt-5 md:space-y-6 md:px-0">
      {/* 1. Topo */}
      <header className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <Eyebrow>Visão do negócio</Eyebrow>
          <h1 className="mt-1 text-[28px] font-bold leading-tight tracking-tight text-ink">
            Seu caixa, à frente
          </h1>
          <p className="mt-1 text-[15px] text-muted">Veja o que pode acontecer e decida com tempo.</p>
        </div>

        <div className="flex items-center gap-2">
          {/* Alternador 30/60 dias */}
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
                  className={`h-10 px-4 rounded-full text-xs font-semibold transition ${
                    on ? "bg-white text-primary shadow-sm" : "text-muted hover:text-ink"
                  }`}
                >
                  {h} dias
                </button>
              );
            })}
          </div>

          <button
            type="button"
            onClick={() =>
              printExecutivePdfReport({
                business,
                horizon,
                activeOptionOverlays,
              })
            }
            className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-full border border-primary/30 bg-white px-3.5 text-xs font-semibold text-primary shadow-sm hover:bg-surface-2 transition"
          >
            <FileText className="size-3.5" />
            PDF
          </button>
        </div>
      </header>

      {/* 2. Seletor (apenas no mobile, no desktop está na barra lateral) */}
      <div className="space-y-2 lg:hidden">
        <BusinessSelect value={business.id} onChange={onBusinessChange} />
        {business.lowHistory && (
          <p className="flex items-start gap-2 rounded-xl border border-warn/20 bg-warn-soft px-3 py-2 text-[13px] font-medium leading-snug text-warn">
            <Info aria-hidden className="mt-0.5 size-4 shrink-0" />
            Previsão com pouco histórico: use com mais cautela
          </p>
        )}
      </div>

      <StaleBalanceNotice today={business.today} balanceDate={business.balanceDate} />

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
            height={240}
            expand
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
        {activeOptionOverlays.length > 0 && overlay && (
          <div className="mt-3 rounded-2xl border border-accent/30 bg-accent-soft p-3">
            <div className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 text-xs font-bold text-accent">
                <Sparkles className="size-4 shrink-0" />
                {activeOptionOverlays.length === 1
                  ? "1 medida projetada no gráfico"
                  : `${activeOptionOverlays.length} medidas combinadas no gráfico`}
              </span>
              <button
                type="button"
                onClick={onClearOptionOverlays}
                className="text-xs font-semibold text-accent hover:underline"
              >
                Limpar projeção
              </button>
            </div>
            {(() => {
              const beforeMin = summary.min.central;
              const afterMin = Math.min(...overlay.values);
              const diff = afterMin - beforeMin;
              return (
                <div className="mt-1 text-xs text-ink/85">
                  <p>
                    Menor saldo previsto: <strong>{formatBRL(beforeMin)}</strong> →{" "}
                    <strong>{formatBRL(afterMin)}</strong> ({formatSignedBRL(diff)})
                  </p>
                  {beforeMin < 0 && afterMin >= 0 && (
                    <p className="mt-1 font-bold text-ok">
                      🎉 Este plano combinado evita o saldo negativo no dia crítico!
                    </p>
                  )}
                </div>
              );
            })()}
          </div>
        )}
        {activeSim && overlay && (
          <button
            type="button"
            onClick={() => setActiveSim(null)}
            className="mt-2 inline-flex min-h-11 items-center rounded-full border border-line px-3 text-xs font-semibold text-primary hover:bg-surface-2"
          >
            Ocultar simulação do gráfico
          </button>
        )}
        <p className="mt-2 text-[11px] text-muted lg:text-xs">
          <span className="lg:hidden">Toque no gráfico para ver o valor de cada dia.</span>
          <span className="hidden lg:inline">
            Passe o mouse sobre o gráfico para ver o valor de cada dia — ou clique nele e use as
            setas ← → do teclado.
          </span>
        </p>
        {business.forecastSource && (
          <p className="mt-3 rounded-xl border border-ok/25 bg-ok-soft px-3 py-2 text-xs leading-relaxed text-ink">
            <strong className="text-ok">Curva calculada pelo motor do servidor.</strong>{" "}
            {business.forecastSource.observedDays > 0 ? (
              <>
                {business.forecastSource.modelName}, treinado em{" "}
                {business.forecastSource.observedDays} dias do seu extrato, responde por{" "}
                {Math.round(business.forecastSource.mlWeight * 100)}% da linha central (o peso
                cresce até 90 dias de extrato).
                {business.forecastSource.holdoutDays > 0 &&
                  business.forecastSource.observedDays >= business.forecastSource.holdoutDays && (
                    <>
                      {" "}
                      Nos últimos {business.forecastSource.holdoutDays} dias do seu extrato, errou
                      em média {formatBRL(business.forecastSource.mae)} por dia ao prever o
                      movimento de cada dia (a média móvel de 28 dias errou{" "}
                      {formatBRL(business.forecastSource.baselineMae)}). Isso mede o acerto dia a
                      dia no passado recente, não o acerto do saldo daqui a 30 ou 60 dias.
                    </>
                  )}
              </>
            ) : (
              <>
                Ainda sem extrato importado: a linha central segue as premissas do seu segmento, e
                é a mesma que o app calcula sozinho. Importe um extrato (.OFX ou .CSV) para o
                modelo {business.forecastSource.modelName} passar a pesar na previsão.
              </>
            )}{" "}
            Faixa de 95% por {business.forecastSource.monteCarloPaths.toLocaleString("pt-BR")}{" "}
            trajetórias de Monte Carlo.
          </p>
        )}
        {userChanges > 0 && (
          <p className="mt-3 rounded-xl bg-surface-2 px-3 py-2 text-xs font-medium text-primary-strong">
            Inclui {userChanges} {userChanges === 1 ? "ação registrada" : "ações registradas"} por
            você no Caixa diário. A curva e a variação possível mudam a partir da data de cada
            movimento.
          </p>
        )}
      </Card>

      {overlay && overlayMin !== null && !chartVisible && (
        <div className="sticky top-20 z-20 hidden h-0 lg:block">
          <div className="view-in absolute right-0 top-0 flex max-w-full items-center gap-3 rounded-full border border-accent/40 bg-white py-1.5 pl-4 pr-1.5 text-xs shadow-lg">
            <svg aria-hidden width="20" height="4" className="shrink-0 overflow-visible">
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
            <span className="truncate text-ink" role="status">
              <span className="font-semibold">{overlay.label}</span> · menor saldo{" "}
              <span className="tabular-nums">{formatBRL(summary.min.central)}</span> →{" "}
              <strong
                className={`tabular-nums ${overlayMin < 0 ? "text-risk" : "text-ok"}`}
              >
                {formatBRL(overlayMin)}
              </strong>
            </span>
            <button
              type="button"
              onClick={() => scrollTo("previsao")}
              className="h-8 shrink-0 rounded-full bg-primary px-3 text-xs font-semibold text-white hover:bg-primary-strong"
            >
              Ver no gráfico ↑
            </button>
          </div>
        </div>
      )}

      {/* Grid de 2 colunas no desktop para análise e simuladores */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="space-y-6 lg:col-span-7">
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
              marginShort={business.marginShort}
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
            <button
              type="button"
              onClick={() =>
                printExecutivePdfReport({
                  business,
                  horizon,
                  activeOptionOverlays,
                })
              }
              className="mt-3 flex min-h-11 w-full items-center justify-center gap-2 rounded-full border border-primary/30 bg-surface-2 px-3.5 text-xs font-semibold text-primary transition hover:bg-surface-3"
            >
              <FileText aria-hidden className="size-4 shrink-0" />
              Exportar Relatório Executivo de Caixa (PDF · 1 pág.)
            </button>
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
                const isProjected = activeOptionOverlays.includes(id);
                return (
                  <li key={id}>
                    {/* Cartão clicável sem botão aninhado: o botão do título cobre o cartão com um
                        pseudo-elemento e o "+ Projetar" fica por cima (z-10). Antes, o cartão inteiro
                        era um <button> com outro <button> dentro (HTML inválido). */}
                    <div
                      className={`group relative w-full rounded-2xl border p-3.5 text-left transition focus-within:ring-2 focus-within:ring-primary/60 ${
                        isProjected
                          ? "border-accent/60 bg-accent-soft/30 shadow-card ring-1 ring-accent/30"
                          : rec
                            ? "border-primary/40 bg-white shadow-card ring-1 ring-primary/15"
                            : "border-line bg-surface hover:bg-white"
                      }`}
                    >
                      <div className="flex items-start gap-3">
                        <span
                          className={`grid size-10 shrink-0 place-items-center rounded-xl ${
                            isProjected
                              ? "bg-accent text-white"
                              : rec
                                ? "bg-primary text-white"
                                : "bg-white text-muted ring-1 ring-line"
                          }`}
                        >
                          <OptionGlyph id={id} className="size-5" />
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                            <button
                              type="button"
                              onClick={() => onOpenOption(id)}
                              aria-label={`${content.title}. ${rec ? "Opção indicada." : blocked ? "Não indicada neste momento." : "Não indicada."} Efeito estimado ${
                                opt.effect ? formatSignedBRL(opt.effect) : "sem mudança"
                              }. Ver detalhes.`}
                              className={`text-left text-sm font-semibold leading-snug outline-none after:absolute after:inset-0 after:rounded-2xl after:content-[''] ${rec || isProjected ? "text-ink" : "text-ink/80"}`}
                            >
                              {content.title}
                            </button>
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
                        <div className="flex shrink-0 flex-col items-end gap-1.5 text-right">
                          <span
                            className={`block text-sm font-semibold tabular-nums ${rec || isProjected ? "text-primary-strong" : "text-ink/75"}`}
                          >
                            {opt.effect ? formatSignedBRL(opt.effect) : "Sem mudança"}
                          </span>
                          <div className="flex items-center gap-1.5">
                            {opt.effect !== 0 && (
                              <button
                                type="button"
                                onClick={() => onToggleOptionOverlay?.(id)}
                                className={`relative z-10 rounded-full px-2 py-0.5 text-[10px] font-bold transition ${
                                  isProjected
                                    ? "bg-accent text-white shadow-sm"
                                    : "border border-line bg-white text-muted hover:border-primary hover:text-primary"
                                }`}
                                aria-label={
                                  isProjected
                                    ? `Remover ${content.title} do gráfico`
                                    : `Projetar ${content.title} no gráfico`
                                }
                              >
                                {isProjected ? "✓ No gráfico" : "+ Projetar"}
                              </button>
                            )}
                            <span
                              aria-hidden
                              className="inline-flex min-h-6 items-center gap-0.5 text-xs font-semibold text-primary group-hover:underline"
                            >
                              Ver <ChevronRight aria-hidden className="size-3.5" />
                            </span>
                          </div>
                        </div>
                      </div>
                      {!rec && (
                        <p className="mt-2.5 border-t border-line pt-2 text-xs leading-snug text-muted">
                          <span className="font-semibold text-ink/75">Por que não foi indicada: </span>
                          {blocked ? business.promotion.blockedReason : opt.why}
                        </p>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          </section>

          {/* 11. Acordeão */}
          <MethodAccordion />
        </div>

        <div className="space-y-6 lg:col-span-5">
          <div className="rounded-2xl border border-primary/20 bg-primary/5 p-4">
            <p className="text-xs font-bold uppercase tracking-wider text-primary">
              Simulação de Medidas em Tempo Real
            </p>
            <p className="mt-1 text-xs text-muted">
              Altere os parâmetros abaixo para testar o efeito de cada medida diretamente na linha laranja pontilhada do gráfico de previsão.
            </p>
          </div>

          {/* 9 e 10. Simuladores */}
          <PixSimulator
            business={business}
            horizon={horizon}
            discount={pixDiscount}
            onDiscountChange={(v) => {
              onClearOptionOverlays?.();
              setPixDiscount(v);
              setActiveSim("pix");
            }}
          />
          <InstallmentSimulator
            business={business}
            horizon={horizon}
            maxInstallments={maxInstallments}
            onMaxChange={(v) => {
              onClearOptionOverlays?.();
              setMaxInstallments(v);
              setActiveSim("parcelas");
            }}
          />
        </div>
      </div>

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
          <div className="rounded-xl bg-surface p-3">
            <p className="font-semibold text-ink">
              1. Como a curva é calculada (e o que ainda não foi provado)
            </p>
            <p className="mt-1">
              Nos negócios de exemplo, a curva sai de premissas sintéticas: ritmo de vendas por dia
              da semana, prazos de recebimento de cada forma de pagamento, custos e contas com
              vencimento. Em &quot;Meu negócio&quot;, as mesmas regras usam o saldo, o faturamento,
              a margem e as contas que você informou. Com a API ativa e um extrato importado, um{" "}
              <code>RandomForestRegressor</code> treinado no seu histórico passa a pesar na curva,
              mais quanto mais dias de extrato houver.
            </p>
            <p className="mt-1">
              <strong>O que ainda não foi provado:</strong> o acerto em negócios reais. Os testes
              feitos até aqui (inclusive os do repositório{" "}
              <code>rhedymarques/antecipa-inovathon</code>) usaram séries sintéticas, geradas pelas
              mesmas regras que o modelo aprende — eles mostram que o método funciona como
              planejado, não quanto ele acerta o caixa de uma empresa de verdade. Essa medição
              (comparar a previsão com o saldo que de fato aconteceu) é a próxima etapa, com os
              extratos do piloto.
            </p>
          </div>

          <div className="rounded-xl bg-surface p-3">
            <p className="font-semibold text-ink">
              2. Faixa de incerteza e Monte Carlo (IC 95%)
            </p>
            <p className="mt-1">
              A área sombreada do gráfico representa o intervalo de 95% gerado por 2.000 trajetórias
              de simulação estocástica de Monte Carlo. Quanto maior o horizonte, maior a dispersão.
              Para negócios com menos de 6 meses de histórico, a incerteza é ampliada automaticamente.
            </p>
          </div>

          <div className="rounded-xl bg-surface p-3">
            <p className="font-semibold text-ink">
              3. Diagnóstico de causa-raiz (Timing vs. Margem)
            </p>
            <p className="mt-1">
              A Preflux separa se o aperto vem de <strong>descasamento de prazo</strong> (o lojista
              tem faturamento para cobrir as contas, mas as vendas caem dias depois) ou de{" "}
              <strong>pressão de margem e custos concentrados</strong>. Quando a margem é curta,
              promoções com desconto e contratação de crédito são desaconselhadas para evitar agravar
              o buraco.
            </p>
          </div>

          <div className="rounded-xl bg-surface p-3">
            <p className="font-semibold text-ink">
              4. Dimensionamento responsável e plano combinado
            </p>
            <p className="mt-1">
              Quando sugere antecipação, a ferramenta calcula apenas o valor estritamente necessário
              para cobrir o vale de caixa, sem empurrar crédito desnecessário. Além disso, o lojista
              pode combinar múltiplas medidas simultâneas diretamente nesta tela para avaliar o efeito
              conjunto sobre a curva.
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
