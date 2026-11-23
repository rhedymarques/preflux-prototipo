import { useMemo, useState, type ReactNode } from "react";
import {
  ArrowLeft,
  Check,
  CircleCheck,
  Copy,
  LineChart,
  Megaphone,
  RefreshCw,
  Sparkles,
  Square,
  SquareCheck,
  Tag,
  TriangleAlert,
} from "lucide-react";
import { getOptionContent, optionDelta, type Business, type OptionId } from "../data/mockData";
import { loadLocalOutcomes, recordActionOutcome } from "../lib/apiClient";
import { formatBRL, formatShortDate, formatSignedBRL } from "../lib/format";
import { isMarginShort, summarize } from "../lib/forecast";
import { CompareChart } from "./CompareChart";
import { Card, Eyebrow, OptionGlyph, SyntheticFooter } from "./ui";
import type { Horizon } from "./PrefluxHome";

interface Props {
  business: Business;
  optionId: OptionId;
  horizon?: Horizon;
  onHorizonChange?: (h: Horizon) => void;
  onSimulateOnMain?: (id: OptionId) => void;
  isProjected?: boolean;
  onToggleProject?: (id: OptionId) => void;
  onBack: () => void;
  onTestOther: () => void;
}

function Block({ title, children, id }: { title: string; children: ReactNode; id: string }) {
  return (
    <Card labelledBy={id}>
      <h2 id={id} className="text-[17px] font-semibold tracking-tight text-ink">
        {title}
      </h2>
      <div className="mt-2.5">{children}</div>
    </Card>
  );
}

function BulletList({ items }: { items: string[] }) {
  return (
    <ul className="space-y-2">
      {items.map((t) => (
        <li key={t} className="flex gap-2.5 text-[13px] leading-relaxed text-muted">
          <span aria-hidden className="mt-[7px] size-1.5 shrink-0 rounded-full bg-primary" />
          {t}
        </li>
      ))}
    </ul>
  );
}

export function OptionDetail({
  business,
  optionId,
  horizon = 60,
  onHorizonChange,
  onSimulateOnMain,
  isProjected = false,
  onToggleProject,
  onBack,
  onTestOther,
}: Props) {
  const option = business.options.find((o) => o.id === optionId)!;
  const content = getOptionContent(optionId, business);
  const [checked, setChecked] = useState<Record<number, boolean>>({});
  const [copiedScript, setCopiedScript] = useState(false);
  const [committedOutcome, setCommittedOutcome] = useState(() =>
    loadLocalOutcomes().some((r) => r.optionId === optionId && r.segment === business.segment),
  );

  const chart = useMemo(() => {
    const f = business.forecast.slice(0, horizon);
    const { minIdx } = summarize(f);
    const before = f.map((p) => p.central);
    const after = f.map((p, i) =>
      Math.round(p.central + optionDelta(optionId, i, option.effect, minIdx, f.length)),
    );
    return { dates: f.map((p) => p.date), before, after, minIdx };
  }, [business, optionId, option.effect, horizon]);

  const minBefore = Math.min(...chart.before);
  const minAfter = Math.min(...chart.after);
  const doneCount = Object.values(checked).filter(Boolean).length;
  const promoBlocked = optionId === "promocao" && business.promotion.status === "blocked";
  const why = promoBlocked ? business.promotion.blockedReason : option.why;

  // Cálculo do dimensionamento da antecipação parcial quando aplicável
  const grossToAdvance = option.effect > 0 ? Math.round(option.effect / 0.98) : 0;
  const advanceFee = Math.max(0, grossToAdvance - option.effect);

  const tightDateStr = formatShortDate(chart.dates[chart.minIdx]);
  const whatsappScript = useMemo(() => {
    if (optionId === "fornecedor") {
      return `Olá, equipe de ${business.supplierLabel}! Tudo bem? Aqui é do ${business.name}. Estamos alinhando nossa agenda de liquidação de cartões deste mês e gostaríamos de solicitar a prorrogação/divisão do vencimento próximo a ${tightDateStr} em 2 parcelas para casar com o repasse da nossa maquininha. Podemos confirmar essa condição?`;
    }
    if (optionId === "pixParcelas") {
      return `⚡ Condição especial no ${business.name}: fechando seu pedido via Pix esta semana, você garante 5% de desconto imediato! Aproveite até ${tightDateStr}.`;
    }
    if (optionId === "promocao" && !promoBlocked) {
      return `🔥 Semana de Giro Rápido no ${business.name}: selecionamos itens em pronta-entrega (${business.promotion.title}) com condição especial no Pix ou Débito.`;
    }
    return null;
  }, [optionId, business, tightDateStr, promoBlocked]);

  const handleCopyWhatsapp = () => {
    if (!whatsappScript) return;
    if (typeof navigator !== "undefined" && navigator.clipboard) {
      void navigator.clipboard.writeText(whatsappScript);
    }
    setCopiedScript(true);
    window.setTimeout(() => setCopiedScript(false), 3500);
  };

  const handleCommitOutcome = async () => {
    const diagnosisCause =
      isMarginShort(business)
        ? "margem"
        : business.lowHistory
          ? "historico"
          : minBefore < 0
            ? "timing"
            : "saudavel";
    await recordActionOutcome({
      optionId,
      segment: business.segment,
      diagnosisCause,
      minBalanceBefore: minBefore,
      estimatedEffect: option.effect,
    });
    setCommittedOutcome(true);
  };

  return (
    <div className="space-y-4 px-4 pb-8 pt-3 md:space-y-6 md:px-0">
      <button
        type="button"
        onClick={onBack}
        className="-ml-2 inline-flex h-11 items-center gap-1.5 rounded-full px-2 text-sm font-semibold text-primary hover:bg-surface-2 transition"
      >
        <ArrowLeft aria-hidden className="size-4" /> Voltar para a previsão
      </button>

      <header className="flex items-start gap-3">
        <span
          className={`grid size-12 shrink-0 place-items-center rounded-2xl ${
            option.recommended ? "bg-primary text-white" : "bg-white text-muted ring-1 ring-line"
          }`}
        >
          <OptionGlyph id={optionId} className="size-6" />
        </span>
        <div>
          <Eyebrow>
            {option.recommended ? "Opção indicada" : "Opção para comparar"} · {business.name}
          </Eyebrow>
          <h1 className="mt-1 text-[24px] font-bold leading-tight tracking-tight text-ink">
            {content.title}
          </h1>
          <p className="mt-1.5 text-sm text-muted">
            Efeito estimado:{" "}
            <span className="font-semibold tabular-nums text-ink">
              {option.effect ? formatSignedBRL(option.effect) : "sem mudança"}
            </span>{" "}
            no dia mais apertado
          </p>
        </div>
      </header>

      {/* Grid de 2 colunas no desktop */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="space-y-4 lg:col-span-7">
          <section
            aria-labelledby="motivo-title"
            className={`rounded-[20px] border p-4 ${
              option.recommended ? "border-ok/20 bg-ok-soft" : "border-warn/20 bg-warn-soft"
            }`}
          >
            <h2
              id="motivo-title"
              className={`flex items-center gap-2 text-[15px] font-semibold ${option.recommended ? "text-ok" : "text-warn"}`}
            >
              {option.recommended ? (
                <CircleCheck aria-hidden className="size-5" />
              ) : (
                <TriangleAlert aria-hidden className="size-5" />
              )}
              {option.recommended
                ? "Por que esta medida foi escolhida"
                : promoBlocked
                  ? "Não indicada neste momento"
                  : "Por que não foi indicada"}
            </h2>
            <p className="mt-1.5 text-[13px] leading-relaxed text-ink/85">{why}</p>
          </section>

          {promoBlocked && (
            <Card labelledBy="promo-lugar-title">
              <h2 id="promo-lugar-title" className="text-[15px] font-semibold text-ink">
                O que fazer no lugar
              </h2>
              <p className="mt-1.5 text-[13px] leading-relaxed text-muted">
                Para o caixa de agora, a medida indicada para {business.name} é{" "}
                <span className="font-semibold text-ink">{business.suggestion.headline}</span>. A
                promoção pode voltar a ser avaliada quando o cenário mudar.
              </p>
            </Card>
          )}

          {optionId === "promocao" && !promoBlocked && (
            <Card labelledBy="promo-title" className="border-accent/30">
              <p className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.12em] text-accent-strong">
                <Megaphone aria-hidden className="size-3.5" />
                Promoção orientada pelo caixa
              </p>
              <h2 id="promo-title" className="mt-1 text-[17px] font-semibold tracking-tight text-ink">
                {business.promotion.title}
              </h2>
              <p className="mt-1.5 text-[13px] leading-relaxed text-muted">
                {business.promotion.summary}
              </p>
              <ul className="mt-3 space-y-2">
                {business.promotion.items.map((item) => (
                  <li key={item.name} className="rounded-2xl border border-line bg-surface p-3">
                    <p className="flex items-start gap-2 text-sm font-semibold text-ink">
                      <Tag aria-hidden className="mt-0.5 size-4 shrink-0 text-accent-strong" />
                      {item.name}
                    </p>
                    <p className="mt-1 pl-6 text-[13px] font-medium text-primary-strong">
                      {item.offer}
                    </p>
                    <p className="mt-0.5 pl-6 text-xs leading-relaxed text-muted">{item.detail}</p>
                  </li>
                ))}
              </ul>
              <p className="mt-3 text-xs text-muted">
                <span className="font-semibold text-ink">Quando: </span>
                {business.promotion.timing}
              </p>
            </Card>
          )}

          {optionId === "antecipar" && (
            <div className="space-y-3 rounded-[20px] border border-primary/20 bg-surface-2 p-4 text-[13px] leading-relaxed text-ink">
              <p>
                <span className="font-semibold">Importante:</span> O Preflux não antecipa valores nem
                cobra comissão. Esta simulação dimensiona apenas o necessário para cobrir a janela de
                aperto antes de você consultar sua maquininha ou seu banco.
              </p>
              {option.effect > 0 && (
                <dl className="grid grid-cols-3 gap-2 pt-1">
                  <div className="rounded-xl bg-white p-2.5">
                    <dt className="text-[10px] text-muted">Valor bruto</dt>
                    <dd className="mt-1 text-xs font-bold tabular-nums text-ink">
                      {formatBRL(grossToAdvance)}
                    </dd>
                  </div>
                  <div className="rounded-xl bg-white p-2.5">
                    <dt className="text-[10px] text-muted">Taxa est. (~2%)</dt>
                    <dd className="mt-1 text-xs font-bold tabular-nums text-warn">
                      − {formatBRL(advanceFee)}
                    </dd>
                  </div>
                  <div className="rounded-xl bg-white p-2.5">
                    <dt className="text-[10px] text-muted">Líquido hoje</dt>
                    <dd className="mt-1 text-xs font-bold tabular-nums text-ok">
                      + {formatBRL(option.effect)}
                    </dd>
                  </div>
                </dl>
              )}
            </div>
          )}

          <Block id="como-funciona" title="Como funciona">
            <ol className="space-y-2.5">
              {content.howItWorks.map((t, i) => (
                <li key={t} className="flex gap-3 text-[13px] leading-relaxed text-muted">
                  <span className="grid size-6 shrink-0 place-items-center rounded-full bg-surface-3 text-xs font-semibold text-primary">
                    {i + 1}
                  </span>
                  {t}
                </li>
              ))}
            </ol>
          </Block>

          <Block id="depois" title="O que muda depois">
            <BulletList items={content.afterEffects} />
          </Block>

          <Block id="hipoteses" title="Hipóteses e cuidados">
            <BulletList items={content.assumptions} />
            <h3 className="mt-4 text-sm font-semibold text-ink">Limites dos ajustes</h3>
            <p className="mt-1 text-[13px] leading-relaxed text-muted">
              {business.id === "custom"
                ? "Os valores são estimativas feitas com os números que você informou."
                : "Os valores são estimativas com dados sintéticos."}{" "}
              O efeito real pode ser maior ou menor, e
              a variação possível da previsão continua valendo depois da medida.
            </p>
          </Block>

          <Block id="antes-decidir" title="Antes de decidir">
            <p className="mb-2 text-xs text-muted" aria-live="polite">
              {doneCount} de {content.checklist.length} itens conferidos
            </p>
            <ul className="space-y-1">
              {content.checklist.map((t, i) => {
                const on = !!checked[i];
                return (
                  <li key={t}>
                    <button
                      type="button"
                      role="checkbox"
                      aria-checked={on}
                      onClick={() => setChecked((c) => ({ ...c, [i]: !c[i] }))}
                      className="flex min-h-11 w-full items-start gap-3 rounded-xl px-1 py-2 text-left hover:bg-surface"
                    >
                      {on ? (
                        <SquareCheck aria-hidden className="mt-px size-5 shrink-0 text-primary" />
                      ) : (
                        <Square aria-hidden className="mt-px size-5 shrink-0 text-line-strong" />
                      )}
                      <span
                        className={`text-[13px] leading-relaxed ${on ? "text-muted line-through" : "text-ink"}`}
                      >
                        {t}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </Block>
        </div>

        <div className="space-y-4 lg:col-span-5">
          <Block id="como-muda" title="Como o caixa pode mudar">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs font-medium text-muted">
                Antes e depois · hipótese de {horizon} dias
              </p>
              {onHorizonChange && (
                <div
                  role="radiogroup"
                  aria-label="Período do gráfico comparativo"
                  className="inline-flex rounded-full bg-surface-3/70 p-0.5"
                >
                  {([30, 60] as const).map((h) => (
                    <button
                      key={h}
                      type="button"
                      role="radio"
                      aria-checked={horizon === h}
                      onClick={() => onHorizonChange(h)}
                      className={`h-7 rounded-full px-2.5 text-[11px] font-semibold transition ${
                        horizon === h ? "bg-white text-primary shadow-sm" : "text-muted hover:text-ink"
                      }`}
                    >
                      {h}d
                    </button>
                  ))}
                </div>
              )}
            </div>
            <div className="mt-2">
              <CompareChart
                dates={chart.dates}
                before={chart.before}
                after={chart.after}
                label={`Gráfico comparando o saldo de ${business.name} em ${horizon} dias. Sem a medida, menor saldo de ${formatBRL(
                  minBefore,
                )}. Com a medida, menor saldo de ${formatBRL(minAfter)}.`}
              />
            </div>
            <p className="mt-3 rounded-xl bg-surface px-3 py-2.5 text-xs leading-relaxed text-muted">
              Perto de {formatShortDate(chart.dates[chart.minIdx])}, o saldo previsto passa de{" "}
              <span className="font-semibold text-ink">{formatBRL(chart.before[chart.minIdx])}</span>{" "}
              para{" "}
              <span className="font-semibold text-ink">{formatBRL(chart.after[chart.minIdx])}</span>.
            </p>
            {option.effect !== 0 && (onSimulateOnMain || onToggleProject) && (
              <button
                type="button"
                onClick={() => {
                  if (onToggleProject) onToggleProject(optionId);
                  else onSimulateOnMain?.(optionId);
                }}
                className={`mt-3 flex min-h-11 w-full items-center justify-center gap-2 rounded-xl border px-3 py-2 text-xs font-semibold transition ${
                  isProjected
                    ? "border-accent bg-accent text-white shadow-sm hover:bg-accent/90"
                    : "border-primary/30 bg-surface-2 text-primary hover:bg-surface-3"
                }`}
              >
                <LineChart aria-hidden className="size-4" />
                {isProjected
                  ? "✓ Medida ativa no gráfico principal (clique para remover)"
                  : "Projetar esta medida no gráfico principal (com faixa de incerteza)"}
              </button>
            )}
          </Block>

          {whatsappScript && (
            <Card labelledBy="copilot-script-title" className="border-primary/25 bg-surface-2/60">
              <p className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.12em] text-primary">
                <Sparkles aria-hidden className="size-3.5" />
                Copiloto IA · Texto pronto para agir
              </p>
              <h2 id="copilot-script-title" className="mt-1 text-[16px] font-semibold text-ink">
                Mensagem pronta para enviar no WhatsApp
              </h2>
              <p className="mt-2 rounded-2xl border border-line bg-white p-3 text-xs leading-relaxed text-ink">
                “{whatsappScript}”
              </p>
              <button
                type="button"
                onClick={handleCopyWhatsapp}
                className="mt-2.5 flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-primary px-3 text-xs font-semibold text-white transition hover:bg-primary/90"
              >
                {copiedScript ? (
                  <>
                    <Check aria-hidden className="size-4" /> Texto copiado para a área de transferência
                  </>
                ) : (
                  <>
                    <Copy aria-hidden className="size-4" /> Copiar texto para WhatsApp
                  </>
                )}
              </button>
            </Card>
          )}

          {option.effect > 0 && !promoBlocked && (
            <Card labelledBy="flywheel-title">
              <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-primary">
                Ciclo de Aprendizado · Data Flywheel
              </p>
              <h2 id="flywheel-title" className="mt-1 text-[15px] font-semibold text-ink">
                Vai colocar esta medida em prática?
              </h2>
              <p className="mt-1 text-xs leading-relaxed text-muted">
                Ao registrar sua decisão, o Preflux acompanha a evolução do saldo em D+15 (de forma
                anonimizada) para calibrar as recomendações do seu segmento.
              </p>
              <button
                type="button"
                onClick={() => void handleCommitOutcome()}
                disabled={committedOutcome}
                className={`mt-3 flex min-h-11 w-full items-center justify-center gap-2 rounded-xl px-3 text-xs font-semibold transition ${
                  committedOutcome
                    ? "bg-ok-soft text-ok"
                    : "border border-primary/35 bg-surface-2 text-primary hover:bg-surface-3"
                }`}
              >
                <Check aria-hidden className="size-4" />
                {committedOutcome
                  ? "Decisão registrada no histórico do negócio"
                  : "Vou aplicar esta medida (registrar decisão)"}
              </button>
            </Card>
          )}

          <button
            type="button"
            onClick={onTestOther}
            className="flex h-12 w-full items-center justify-center gap-2 rounded-full border border-primary/40 bg-white text-sm font-semibold text-primary transition hover:bg-surface-2"
          >
            <RefreshCw aria-hidden className="size-4" />
            Teste outra condição
          </button>
        </div>
      </div>

      <SyntheticFooter />
    </div>
  );
}
