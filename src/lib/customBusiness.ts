import {
  FORECAST_DAYS,
  PAYABLES_HISTORY_DAYS,
  START_DATE,
  businesses,
  isoAddDays,
  scheduledOccurrences,
  generateSeries,
  getOptionContent,
  makeOperationalData,
  seriesConfig,
  type BaseBusinessId,
  type Business,
  type BusinessOption,
  type ForecastPoint,
  type ForecastSource,
  type OperationalData,
  type OptionId,
  type Reason,
} from "../data/mockData";
import { formatBRL, formatShortDate } from "./format";
import { genericStatus, levelOf, summarize } from "./forecast";
import { DAYS_PER_MONTH, resolveCostStructure, segmentPrior } from "./segmentPriors";

export const SEGMENTS = [
  "Bar e restaurante",
  "Loja de roupas",
  "Mercado de bairro",
  "Alimentação",
  "Outro",
] as const;

export const TENURES = ["Menos de 6 meses", "De 6 meses a 2 anos", "Mais de 2 anos"] as const;

export interface CustomBill {
  id: string;
  label: string;
  amount: number;
  day: number;
}

export interface CustomProfile {
  name: string;
  segment: (typeof SEGMENTS)[number];
  tenure: (typeof TENURES)[number];
  taxRegime?: "MEI" | "Simples Nacional";
  initialBalance?: number;
  monthlySales?: number;
  source?: "connect" | "file" | "assist";
  encumberedReceivablesPct?: number;
  historyDays?: number;
  coverageMode?: "sales_only" | "full_cash";
  /** Data (ISO) em que `initialBalance` foi informado. Sem ela, vale o dia em que a curva é montada. */
  balanceDate?: string;
  bills: CustomBill[];
}

export const CUSTOM_LABEL = "Meu negócio (criado agora)";

export const templateBySegment: Record<CustomProfile["segment"], BaseBusinessId> = {
  "Bar e restaurante": "bar",
  "Loja de roupas": "loja",
  "Mercado de bairro": "mercado",
  Alimentação: "cafe",
  Outro: "cafe",
};

export function segmentDefaults(segment: CustomProfile["segment"]) {
  const id = templateBySegment[segment];
  const tpl = businesses.find((b) => b.id === id)!;
  return {
    initialBalance: seriesConfig[id].start,
    monthlySales: tpl.simulation.monthlySales,
  };
}

/** A curva do servidor só é usada se tiver os 60 dias a partir da data de referência e faixas coerentes. */
export function isUsableForecast(
  points: ForecastPoint[] | undefined | null,
  today: string = START_DATE,
): boolean {
  if (!Array.isArray(points) || points.length !== FORECAST_DAYS) return false;
  if (points[0].date !== today) return false;
  return points.every(
    (p) =>
      typeof p.date === "string" &&
      Number.isFinite(p.central) &&
      Number.isFinite(p.lower) &&
      Number.isFinite(p.upper) &&
      p.lower <= p.central &&
      p.central <= p.upper,
  );
}

const sigmaByTenure: Record<CustomProfile["tenure"], number> = {
  "Menos de 6 meses": 1.3,
  "De 6 meses a 2 anos": 1,
  "Mais de 2 anos": 0.8,
};

/**
 * Monta um negócio a partir do onboarding. O ritmo de vendas vem de negócios parecidos
 * do mesmo segmento; o saldo inicial, o faturamento mensal e as contas fixas respeitam o informado.
 */
export function buildCustomBusiness(
  profile: CustomProfile,
  /** Curva calculada pelo motor do servidor; quando válida, substitui a série sintética local. */
  server?: { points: ForecastPoint[]; source: ForecastSource } | null,
  /**
   * Dia tratado como "hoje". O app passa a data real; o padrão (data de referência das
   * demonstrações) mantém testes e relatórios determinísticos.
   */
  today: string = START_DATE,
): {
  business: Business;
  data: OperationalData;
} {
  const templateId = templateBySegment[profile.segment];
  const template = businesses.find((b) => b.id === templateId)!;
  const bills = profile.bills.filter((b) => b.amount > 0);
  const baseCfg = seriesConfig[templateId];
  const monthly =
    profile.monthlySales && profile.monthlySales > 0
      ? profile.monthlySales
      : template.simulation.monthlySales;
  const salesScale = monthly / template.simulation.monthlySales;
  const prior = segmentPrior(profile.segment);
  // Agenda de cartão já antecipada/comprometida reduz o que ainda entra (mesma regra do backend).
  const encumberedFactor =
    1 - (Math.min(90, Math.max(0, profile.encumberedReceivablesPct ?? 0)) / 100) * prior.cardShare;
  const startBalance =
    profile.initialBalance !== undefined && Number.isFinite(profile.initialBalance)
      ? profile.initialBalance
      : baseCfg.start;

  // O ritmo (dias da semana, início de mês mais fraco) vem do negócio parecido; o nível é
  // normalizado para que um mês de vendas previstas some o faturamento informado.
  const weekdayAvg = baseCfg.weekday.reduce((sum, w) => sum + w, 0) / baseCfg.weekday.length;
  const dipAvg = (12 * baseCfg.monthStartDip + (DAYS_PER_MONTH - 12)) / DAYS_PER_MONTH;
  const totalBills = bills.reduce((sum, b) => sum + b.amount, 0);
  const costs = resolveCostStructure(monthly, prior, totalBills);

  const params = {
    ...baseCfg,
    start: startBalance,
    dailySales: Math.round((monthly / DAYS_PER_MONTH / weekdayAvg / dipAvg) * encumberedFactor),
    dailyCost: Math.round(costs.dailyCost),
    // 0,16 calibra a largura da faixa local com a que o Monte Carlo do servidor produz.
    sigma: Math.round(monthly * prior.sigmaRatio * 0.16 * sigmaByTenure[profile.tenure]),
    noise: Math.round(baseCfg.noise * salesScale),
    bankingCalendar: { cardShare: prior.cardShare },
    scheduled: bills.map((b) => ({
      label: b.label,
      dayOfMonth: Math.min(28, Math.max(1, Math.round(b.day))),
      amount: -b.amount,
    })),
  };
  // O saldo informado vale para `balanceDate`. Contas da agenda que venceram desde então e ainda
  // não foram baixadas seguem a convenção das demonstrações: aparecem como atrasadas no Caixa e a
  // previsão considera que saem hoje. Só entram as que o Caixa lista (últimos 14 dias).
  const balanceDate =
    profile.balanceDate && profile.balanceDate <= today ? profile.balanceDate : today;
  const overdueFrom =
    balanceDate > isoAddDays(today, -PAYABLES_HISTORY_DAYS)
      ? balanceDate
      : isoAddDays(today, -PAYABLES_HISTORY_DAYS);
  const overdueTotal =
    balanceDate < today
      ? scheduledOccurrences(params.scheduled, overdueFrom, isoAddDays(today, -1), true)
          .filter((o) => o.date < today)
          .reduce((sum, o) => sum - o.amount, 0)
      : 0;
  params.start = startBalance - overdueTotal;

  const fromServer = !!server && isUsableForecast(server.points, today);
  const forecast = fromServer
    ? server!.points.map((p) => ({
        ...p,
        central: p.central - overdueTotal,
        lower: p.lower - overdueTotal,
        upper: p.upper - overdueTotal,
      }))
    : generateSeries(params, today);
  const summary = summarize(forecast);
  const level = levelOf(forecast);
  const largest = [...bills].sort((a, b) => b.amount - a.amount)[0];
  const lowHistory = profile.tenure === "Menos de 6 meses";
  const name = profile.name.trim() || "Meu negócio";

  const reasons: Reason[] = [
    {
      icon: "calendar",
      title: bills.length
        ? `Suas contas fixas somam ${formatBRL(totalBills)} por mês`
        : "Nenhuma conta fixa foi informada",
      detail: bills.length
        ? bills.map((b) => `${b.label} no dia ${b.day}`).join(", ") + "."
        : "Adicione aluguel, fornecedor e folha para deixar a previsão mais fiel.",
    },
    {
      icon: "trendDown",
      title: `O dia mais apertado tende a ser ${formatShortDate(summary.min.date)}`,
      detail: largest
        ? `É quando as saídas se concentram. A maior conta é ${largest.label.toLowerCase()} (${formatBRL(largest.amount)}).`
        : "O saldo segue o ritmo esperado de vendas e gastos do dia a dia.",
    },
    lowHistory
      ? {
          icon: "sprout",
          title: "Previsão baseada em negócios parecidos",
          detail:
            "Ainda não há histórico suficiente; por isso a área clara do gráfico é mais larga.",
        }
      : {
          icon: "card",
          title: "Parte das vendas no cartão entra depois",
          detail: "O crédito costuma cair em 30 dias, então a venda de hoje vira saldo mais tarde.",
        },
  ];

  const promoBlockedReason =
    templateId === "mercado"
      ? "Mercado de bairro trabalha com margem curta: um desconto pode levar quase todo o lucro da venda e tirar mais dinheiro do caixa do que trazer."
      : lowHistory
        ? "Seu negócio ainda tem pouco histórico de vendas. Sem esses dados, não dá para saber se a promoção traria clientes novos ou só reduziria o valor de cada venda."
        : undefined;
  const recommended: OptionId =
    level === "risk"
      ? largest
        ? "fornecedor"
        : "antecipar"
      : level === "attention"
        ? "gastos"
        : promoBlockedReason
          ? "manter"
          : "promocao";
  const effects: Record<OptionId, number> = {
    antecipar: Math.round(monthly * 0.06),
    pixParcelas: Math.round(monthly * 0.02),
    promocao: Math.round(monthly * 0.03),
    fornecedor: Math.round((largest?.amount ?? 0) * 0.5),
    gastos: Math.round(monthly * 0.015),
    manter: 0,
  };
  const whys: Record<OptionId, string> = {
    antecipar: "Traz dinheiro rápido, mas tem custo de taxa e reduz as entradas do mês seguinte.",
    pixParcelas: "O efeito é gradual: vale só para novas vendas.",
    promocao: "Pode trazer movimento, mas depende da resposta dos clientes.",
    fornecedor: largest
      ? `Dividir ou adiar parte de ${largest.label.toLowerCase()} espalha a maior saída do mês.`
      : "Sem uma conta de fornecedor informada, o efeito é difícil de estimar.",
    gastos: "Reduz saídas que você controla, sem depender de vendas novas.",
    manter:
      level === "positive"
        ? "O saldo segue positivo no cenário central."
        : "Sem mudanças, o aperto previsto continua.",
  };
  const options: BusinessOption[] = (Object.keys(effects) as OptionId[]).map((id) => ({
    id,
    effect: effects[id],
    recommended: id === recommended,
    why: whys[id],
  }));

  const business: Business = {
    ...template,
    id: "custom",
    templateId,
    custom: true,
    name,
    segment: profile.segment,
    lowHistory,
    status: genericStatus(level),
    reasons,
    options,
    suggestion: { optionId: recommended, headline: "", why: whys[recommended] },
    supplierLabel: "fornecedor",
    simulation: {
      ...template.simulation,
      monthlySales: monthly,
    },
    promotion: {
      ...template.promotion,
      status: promoBlockedReason ? "blocked" : "possible",
      blockedReason: promoBlockedReason,
    },
    forecast,
    forecastSource: fromServer ? server!.source : undefined,
    today,
    balanceDate,
  };
  business.suggestion.headline = getOptionContent(recommended, business).title;

  const data = makeOperationalData({
    id: "custom",
    templateId,
    monthlySales: monthly,
    params,
    forecast,
    owner: "",
    pending: [],
    balanceChange: 0,
    seed: 909,
    today,
    balanceDate,
    currentBalance: startBalance,
  });
  return { business, data };
}

