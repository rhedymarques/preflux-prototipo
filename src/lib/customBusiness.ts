import {
  FORECAST_DAYS,
  START_DATE,
  businesses,
  isoAddDays,
  overdueWindowStart,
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
import { baseDailySales, DAYS_PER_MONTH, resolveCostStructure, segmentPrior } from "./segmentPriors";
import { observedPaymentMix, simulationFromMix } from "./paymentMix";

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

/** Total diário de um extrato importado. `outflow` não inclui as saídas que viraram contas fixas. */
export interface DailyHistoryRow {
  date: string;
  inflow: number;
  outflow: number;
  /** Todas as saídas do dia, inclusive as que viraram contas fixas. */
  rawOutflow?: number;
  /** Quanto de cada conta identificada na importação saiu neste dia (chave = `importedBillKeys`). */
  billOutflows?: Record<string, number>;
}

/** Linha de um extrato ou planilha importados, exibida no Caixa como histórico real. */
export interface ImportedTransaction {
  id: string;
  date: string;
  description: string;
  category: string;
  payment: string;
  /** Positivo para entrada, negativo para saída. */
  amount: number;
  origin: "extrato" | "planilha";
}

/** Limites do que o app guarda de uma importação (o arquivo em si nunca é guardado nem enviado). */
export const MAX_IMPORTED_TRANSACTIONS = 600;
export const MAX_DAILY_HISTORY_ROWS = 180;

/**
 * Agrega linhas importadas em totais diários. As saídas atribuídas às contas fixas escolhidas
 * (`billKeys`) ficam de fora: a previsão já desconta essas contas no vencimento, e contá-las
 * também no histórico operacional seria dupla contagem.
 */
export function aggregateDailyHistory(
  rows: { date: string; amount: number; isOut: boolean; billKey?: string }[],
  billKeys: Set<string>,
): DailyHistoryRow[] {
  const cents = (v: number) => Math.round(v * 100) / 100;
  const byDate = new Map<
    string,
    { inflow: number; outflow: number; raw: number; bills: Record<string, number> }
  >();
  for (const r of rows) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(r.date)) continue;
    const row = byDate.get(r.date) ?? { inflow: 0, outflow: 0, raw: 0, bills: {} };
    if (!r.isOut) row.inflow += r.amount;
    else {
      row.raw += r.amount;
      if (r.billKey && billKeys.has(r.billKey))
        row.bills[r.billKey] = (row.bills[r.billKey] ?? 0) + r.amount;
      else row.outflow += r.amount;
    }
    byDate.set(r.date, row);
  }
  return [...byDate.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .slice(-MAX_DAILY_HISTORY_ROWS)
    .map(([date, r]) => {
      const out: DailyHistoryRow = {
        date,
        inflow: cents(r.inflow),
        outflow: cents(r.outflow),
        rawOutflow: cents(r.raw),
      };
      const keys = Object.keys(r.bills);
      if (keys.length)
        out.billOutflows = Object.fromEntries(keys.map((k) => [k, cents(r.bills[k])]));
      return out;
    });
}

/**
 * Histórico diário com a classificação das contas *atuais*: uma saída só fica fora do histórico
 * operacional enquanto a conta identificada na importação continuar cadastrada. Se o lojista
 * remover uma dessas contas, as saídas dela voltam a contar como despesa do dia a dia (e vice-versa
 * deixam de contar duas vezes). Linhas antigas, sem o detalhamento, seguem como vieram.
 */
export function dailyHistoryForBills(
  history: DailyHistoryRow[] | undefined,
  importedBillKeys: Record<string, string> | undefined,
  bills: CustomBill[],
): { date: string; inflow: number; outflow: number }[] | undefined {
  if (!history) return undefined;
  const activeKeys = new Set(
    bills
      .filter((b) => b.amount > 0 && importedBillKeys?.[b.id])
      .map((b) => importedBillKeys![b.id]),
  );
  return history.map((row) => {
    if (row.rawOutflow === undefined) return { date: row.date, inflow: row.inflow, outflow: row.outflow };
    const asBills = Object.entries(row.billOutflows ?? {})
      .filter(([key]) => activeKeys.has(key))
      .reduce((sum, [, v]) => sum + v, 0);
    return {
      date: row.date,
      inflow: row.inflow,
      outflow: Math.round(Math.max(0, row.rawOutflow - asBills) * 100) / 100,
    };
  });
}

const isSaleLine = (t: ImportedTransaction) =>
  t.amount > 0 &&
  /vend/.test(
    `${t.category} ${t.description}`
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase(),
  );

/**
 * Vendas por dia a partir de uma planilha importada: só linhas de entrada identificadas como
 * venda (categoria ou descrição). Entradas de extrato bancário (liquidação de maquininha,
 * transferências) são recebimentos, não vendas do dia, e ficam de fora.
 * Exige ao menos 7 dias cobertos e 3 dias com vendas; devolve no máximo os últimos 30 dias,
 * terminando hoje (dias sem venda registrada ficam com zero).
 */
export function importedDailySales(
  transactions: ImportedTransaction[],
  today: string,
): { date: string; total: number; count: number }[] | null {
  const windowStart = isoAddDays(today, -29);
  const sales = transactions.filter(
    (t) => t.origin === "planilha" && t.date >= windowStart && t.date <= today && isSaleLine(t),
  );
  const byDate = new Map<string, { total: number; count: number }>();
  for (const t of sales) {
    const day = byDate.get(t.date) ?? { total: 0, count: 0 };
    day.total += t.amount;
    day.count += 1;
    byDate.set(t.date, day);
  }
  if (byDate.size < 3) return null;
  const first = [...byDate.keys()].sort()[0];
  const start = first;
  const out: { date: string; total: number; count: number }[] = [];
  for (let d = start; d <= today; d = isoAddDays(d, 1)) {
    const day = byDate.get(d);
    out.push({ date: d, total: Math.round((day?.total ?? 0) * 100) / 100, count: day?.count ?? 0 });
  }
  return out.length >= 7 ? out : null;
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
  /** Margem bruta do negócio em % (1 − custo das mercadorias/insumos ÷ vendas). Sem ela, vale a do segmento. */
  grossMarginPct?: number;
  /** As contas cadastradas são todas as despesas fixas: a previsão não estima despesas além delas. */
  fixedCostsComplete?: boolean;
  /**
   * Totais diários do último extrato/planilha importado. É o que segue para o servidor treinar o
   * modelo (só os agregados; as linhas do extrato não saem do dispositivo).
   */
  dailyHistory?: DailyHistoryRow[];
  /** Linhas do último extrato/planilha importado, guardadas só neste dispositivo. */
  importedTransactions?: ImportedTransaction[];
  /** Conta identificada na importação (id) → chave usada em `DailyHistoryRow.billOutflows`. */
  importedBillKeys?: Record<string, string>;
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

/**
 * Largura da faixa conforme o histórico, nos mesmos estágios do servidor
 * (`resolve_cold_start_stage` em backend/engine.py): até 14 dias de histórico +45%, até 90 dias
 * +12%, depois −10%; negócio com menos de 6 meses e menos de 30 dias fica no estágio inicial.
 * Antes o app alargava só pelo tempo de operação (1,3 / 1,0 / 0,8), e a mesma previsão mudava de
 * largura quando o lojista entrava com login: até 61% mais larga para quem tem menos de 6 meses.
 */
export function coldStartDispersion(historyDays: number | undefined, tenure: CustomProfile["tenure"]): number {
  // `int(historyDays or 14)` no servidor: ausente ou zero conta como 14.
  let days = Math.max(0, Math.floor(historyDays || 14));
  if (tenure === "Menos de 6 meses" && days < 30) days = Math.min(days, 14);
  return days <= 14 ? 1.45 : days < 90 ? 1.12 : 0.9;
}

/** Converte a dispersão do segmento na largura da série local, calibrada com o Monte Carlo do servidor. */
const BAND_CALIBRATION = 0.142;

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
  const prior = segmentPrior(profile.segment);
  // Agenda de cartão já antecipada/comprometida reduz o que ainda entra (mesma regra do backend).
  const encumberedFactor =
    1 - (Math.min(90, Math.max(0, profile.encumberedReceivablesPct ?? 0)) / 100) * prior.cardShare;
  const startBalance =
    profile.initialBalance !== undefined && Number.isFinite(profile.initialBalance)
      ? profile.initialBalance
      : baseCfg.start;

  // Mesmas premissas e mesma conta do motor do servidor (shared/segment_priors.json): sem extrato
  // real, as duas curvas centrais coincidem. Por isso a linha central não leva ruído aleatório —
  // a incerteza aparece só na faixa.
  const totalBills = bills.reduce((sum, b) => sum + b.amount, 0);
  const costs = resolveCostStructure(monthly, prior, totalBills, {
    grossMarginPct: profile.grossMarginPct,
    fixedCostsComplete: profile.fixedCostsComplete,
  });

  const params = {
    ...baseCfg,
    start: startBalance,
    weekday: prior.weekday,
    monthStartDip: prior.monthStartDip,
    dailySales: baseDailySales(monthly, prior) * encumberedFactor,
    dailyCost: costs.dailyCost,
    sigma: Math.round(
      monthly * prior.sigmaRatio * BAND_CALIBRATION * coldStartDispersion(profile.historyDays, profile.tenure),
    ),
    noise: 0,
    bankingCalendar: { cardShare: prior.cardShare },
    scheduled: bills.map((b) => ({
      label: b.label,
      dayOfMonth: Math.min(28, Math.max(1, Math.round(b.day))),
      amount: -b.amount,
    })),
  };
  // O saldo informado vale para `balanceDate`. Contas da agenda que venceram desde então e ainda
  // não foram baixadas seguem a convenção das demonstrações: aparecem como atrasadas no Caixa e a
  // previsão considera que saem hoje (até 90 dias para trás, como no backend).
  const balanceDate =
    profile.balanceDate && profile.balanceDate <= today ? profile.balanceDate : today;
  const overdueFrom = overdueWindowStart(balanceDate, today);
  const overdueTotal =
    overdueFrom < today
      ? scheduledOccurrences(params.scheduled, overdueFrom, isoAddDays(today, -1), true).reduce(
          (sum, o) => sum - o.amount,
          0,
        )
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

  // Causa-raiz de margem, com a mesma regra do servidor (backend/engine.py): margem bruta ≤ 28% ou
  // saídas fixas acima de 96% das vendas. Bloqueia promoção e antecipação e prioriza despesas.
  // Antes o app decidia só pelo segmento: um bar com 15% de margem e caixa negativo recebia o selo
  // "descasamento de prazo" e a sugestão de antecipar recebíveis.
  const structuralOutflow = totalBills + costs.dailyCost * DAYS_PER_MONTH;
  const marginShort = costs.grossMargin <= 0.28 || structuralOutflow > monthly * 0.96;
  const promoBlockedReason =
    costs.grossMargin <= 0.28
      ? profile.grossMarginPct !== undefined
        ? `Com margem bruta de ${Math.round(costs.grossMargin * 100)}%, um desconto pode levar quase todo o lucro da venda e tirar mais dinheiro do caixa do que trazer.`
        : "Mercado de bairro trabalha com margem curta: um desconto pode levar quase todo o lucro da venda e tirar mais dinheiro do caixa do que trazer."
      : marginShort
        ? "As despesas consomem quase tudo o que entra: um desconto tiraria ainda mais dinheiro do caixa do que traria."
        : lowHistory
          ? "Seu negócio ainda tem pouco histórico de vendas. Sem esses dados, não dá para saber se a promoção traria clientes novos ou só reduziria o valor de cada venda."
          : undefined;
  const recommended: OptionId =
    level === "risk"
      ? marginShort
        ? "gastos"
        : largest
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
    antecipar: marginShort
      ? "Com margem curta, antecipar só adia o aperto e ainda cobra taxa: o que falta é sobra, não prazo."
      : "Traz dinheiro rápido, mas tem custo de taxa e reduz as entradas do mês seguinte.",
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
    marginShort,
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

  // Com extrato ou planilha importados, o Caixa mostra as linhas reais no lugar das de exemplo.
  // Elas são só histórico: o saldo informado já as contém, então não mexem no saldo nem na curva.
  const imported = (profile.importedTransactions ?? []).filter((t) => t.date <= today);
  if (imported.length > 0) {
    data.transactions = imported.map((t) => ({
      id: t.id,
      date: t.date,
      description: t.description,
      category: t.category,
      payment: t.payment,
      amount: t.amount,
      origin: t.origin,
    }));
    data.importedHistory = {
      from: imported.reduce((min, t) => (t.date < min ? t.date : min), today),
      count: imported.length,
    };
    const mix = observedPaymentMix(imported, isSaleLine);
    if (mix) {
      business.paymentShares = mix.shares;
      business.simulation = { ...business.simulation, ...simulationFromMix(mix.shares) };
      data.importedPaymentMix = { coverage: mix.coverage, days: mix.days };
    }
    const realSales = importedDailySales(imported, today);
    if (realSales) {
      data.dailySales = realSales;
      data.importedSales = { from: realSales[0].date, days: realSales.length };
    }
  }
  return { business, data };
}

