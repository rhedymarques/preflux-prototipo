import type { ForecastPoint, SimulationParams, StatusLevel } from "../data/mockData";
import { summarize } from "./forecast";

// Referência usada para dizer se "receber antes" está caro: custo típico de antecipação ao mês.
export const ANTICIPATION_REFERENCE = 0.02;

export interface PixResult {
  pixBefore: number;
  pixAfter: number;
  earlyMoney: number; // vendas que passam do cartão para o Pix e entram na hora
  discountCost: number;
  feeSaved: number;
  netCost: number;
  costPerReal: number; // custo líquido para cada R$ recebido antes
  level: StatusLevel | "neutral";
  verdict: string;
}

/**
 * Quanto do grupo que paga em crédito, débito ou dinheiro passa para o Pix.
 * Retornos decrescentes: os primeiros pontos de desconto convencem mais gente que os últimos.
 */
export function pixMigration(p: SimulationParams, discountPct: number) {
  const d = discountPct / 100;
  const pool = p.migratablePool ?? 1 - p.pixShare;
  const migrated = pool > 0 ? pool * (1 - Math.exp((-p.pixElasticity * d) / pool)) : 0;
  return {
    d,
    pixAfter: p.pixShare + migrated,
    migrated,
    creditMigrated: migrated * (p.creditPortion ?? 1),
  };
}

export function simulatePix(p: SimulationParams, discountPct: number): PixResult {
  const { d, pixAfter, creditMigrated } = pixMigration(p, discountPct);
  const pixBefore = p.pixShare;
  // Só quem vinha do crédito traz dinheiro antes (era D+30); débito e dinheiro já entravam na hora.
  const earlyMoney = creditMigrated * p.monthlySales;
  const discountCost = d * pixAfter * p.monthlySales;
  const feeSaved = earlyMoney * p.cardFee;
  const netCost = discountCost - feeSaved;
  const costPerReal = earlyMoney > 0 ? netCost / earlyMoney : 0;

  let level: PixResult["level"] = "neutral";
  let verdict = "Sem desconto, nada muda. Mova o controle para comparar.";
  if (d > 0) {
    if (costPerReal <= ANTICIPATION_REFERENCE + 0.005) {
      level = "positive";
      verdict = "Compensa: receber antes sai mais barato do que antecipar recebíveis.";
    } else if (costPerReal <= 0.05) {
      level = "attention";
      verdict = "Pode valer a pena por pouco tempo, mas já custa mais do que antecipar.";
    } else {
      level = "risk";
      verdict = "Caro: o desconto custa muito para o dinheiro que chega antes.";
    }
  }
  return {
    pixBefore,
    pixAfter,
    earlyMoney,
    discountCost,
    feeSaved,
    netCost,
    costPerReal,
    level,
    verdict,
  };
}

export const INSTALLMENT_STEPS = [1, 2, 3, 4, 5, 6] as const;
export type InstallmentStep = (typeof INSTALLMENT_STEPS)[number];

export interface InstallmentResult {
  firstMonthBefore: number;
  firstMonthAfter: number;
  earlyMoney: number;
  salesChange: number; // negativo = vendas que deixam de acontecer
  marginChange: number;
  level: StatusLevel | "neutral";
  verdict: string;
}

const avgInstallments = (m: number) => (m <= 1 ? 1 : (1 + m) / 2);

export function simulateInstallments(p: SimulationParams, max: InstallmentStep): InstallmentResult {
  const current = p.currentMaxInstallments;
  const base = p.installmentShare * p.monthlySales;
  const diff = max - current;
  // Menos parcelas = clientes que desistem; mais parcelas = alguns clientes a mais (metade do efeito).
  const salesFactor =
    diff < 0
      ? 1 + diff * p.lossPerInstallmentRemoved
      : 1 + diff * p.lossPerInstallmentRemoved * 0.5;
  const salesAfter = base * Math.max(salesFactor, 0);
  const firstMonthBefore = base / avgInstallments(current);
  const firstMonthAfter = salesAfter / avgInstallments(max);
  const earlyMoney = firstMonthAfter - firstMonthBefore;
  const salesChange = salesAfter - base;
  const marginChange = salesChange * p.margin;

  let level: InstallmentResult["level"] = "neutral";
  let verdict = `Esta é a condição atual: até ${current}× no cartão.`;
  if (diff > 0) {
    level = "attention";
    verdict = "Mais parcelas podem atrair clientes, mas o dinheiro demora mais para entrar.";
  } else if (diff < 0) {
    const ratio = earlyMoney / Math.max(Math.abs(marginChange), 1);
    if (ratio >= 3) {
      level = "positive";
      verdict = "O dinheiro chega antes e a perda de vendas estimada é pequena.";
    } else if (ratio >= 1.5) {
      level = "attention";
      verdict = "Ajuda o caixa, mas a perda de vendas já pesa. Teste com cuidado.";
    } else {
      level = "risk";
      verdict = "A perda de vendas pesa mais do que o dinheiro que chega antes.";
    }
  }
  return {
    firstMonthBefore,
    firstMonthAfter,
    earlyMoney,
    salesChange,
    marginChange,
    level,
    verdict,
  };
}

// ---------------------------------------------------------------------------
// Efeito diário no saldo (usado para desenhar a curva simulada)
// ---------------------------------------------------------------------------

/** Acima deste desconto, o Pix consome mais de 20% da margem de cada venda. */
export const pixMarginLimit = (p: SimulationParams) => p.margin * 0.2 * 100;

/** Os clientes aderem ao desconto aos poucos: adesão total depois de 4 semanas. */
const adoption = (day: number) => Math.min(1, (day + 1) / 28);

/**
 * Diferença acumulada no saldo, dia a dia, ao dar desconto no Pix para as novas vendas.
 * Ganho: quem vinha do crédito recebe na hora, não em D+30, e sem taxa de cartão.
 * Custo: todo pagamento no Pix (antigo e novo) passa a ter desconto.
 */
export function pixDailyDelta(p: SimulationParams, discountPct: number, days: number) {
  const { d, migrated, creditMigrated } = pixMigration(p, discountPct);
  const daily = p.monthlySales / 30;
  const out: number[] = [];
  let total = 0;
  for (let i = 0; i < days; i++) {
    const r = adoption(i);
    total += creditMigrated * daily * r; // entra hoje
    if (i >= 30) total -= creditMigrated * daily * adoption(i - 30) * (1 - p.cardFee); // deixa de entrar em D+30
    total -= d * daily * (p.pixShare + migrated * r); // desconto sobre todo o Pix
    out.push(total);
  }
  return out;
}

// Fração da venda que entra na 1ª parcela, com clientes escolhendo de 1x até o máximo.
const firstParcelShare = (max: number) =>
  Array.from({ length: max }, (_, k) => 1 / (k + 1)).reduce((a, b) => a + b, 0) / max;

/**
 * Diferença acumulada no saldo ao mudar o máximo de parcelas das novas vendas.
 * Nada muda antes de 30 dias: crédito à vista e 1ª parcela caem em D+30.
 */
export function installmentDailyDelta(p: SimulationParams, max: number, days: number) {
  const current = p.currentMaxInstallments;
  const base = p.installmentShare * (p.monthlySales / 30);
  const diff = max - current;
  const factor =
    diff < 0
      ? 1 + diff * p.lossPerInstallmentRemoved
      : 1 + diff * p.lossPerInstallmentRemoved * 0.5;
  const after = base * Math.max(factor, 0);
  const net = 1 - (p.cardFee + 0.012);
  const perDay = after * firstParcelShare(max) - base * firstParcelShare(current);
  return Array.from({ length: days }, (_, i) => net * Math.max(0, i - 29) * perDay);
}

export function scenarioMetrics(points: ForecastPoint[], delta: number[]) {
  const after = points.map((pt, i) => {
    const d = Math.round(delta[i] ?? 0);
    return { ...pt, central: pt.central + d, lower: pt.lower + d, upper: pt.upper + d };
  });
  const before = summarize(points);
  const next = summarize(after);
  return {
    after,
    before,
    next,
    boostAtTight: Math.round(delta[before.minIdx] ?? 0),
    netAtEnd: Math.round(delta[points.length - 1] ?? 0),
  };
}
