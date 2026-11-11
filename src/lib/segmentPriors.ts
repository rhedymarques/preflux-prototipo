import priorsFile from "../../shared/segment_priors.json";

/**
 * Premissas por segmento — fonte única em `shared/segment_priors.json`, a mesma lida pelo backend
 * (`backend/engine.py`). A série local do negócio personalizado e o motor do servidor partem dos
 * mesmos números, então a curva não muda de patamar conforme a API esteja ativa ou não.
 */
export interface SegmentPrior {
  templateId: string;
  cardShare: number;
  /** Peso relativo das vendas por dia da semana, de domingo (0) a sábado (6). */
  weekday: number[];
  /** Fator das vendas nos primeiros dias do mês (início de mês mais fraco). */
  monthStartDip: number;
  /** Margem bruta: 1 − custo variável / vendas. */
  grossMargin: number;
  /** Sobra típica do segmento depois de todas as despesas. */
  typicalNetMargin: number;
  /** Dispersão diária em fração do faturamento mensal. */
  sigmaRatio: number;
}

export const DAYS_PER_MONTH: number = priorsFile.daysPerMonth;
export const MONTH_START_DIP_DAYS: number = priorsFile.monthStartDipDays;
/** Até quantos dias para trás uma conta vencida e não baixada continua contando (igual ao backend). */
export const OVERDUE_LOOKBACK_DAYS: number = priorsFile.overdueLookbackDays;

/** Plano de repasse do app de delivery por negócio-modelo (mesma tabela usada pelo backend). */
export const sharedDeliveryPlans = priorsFile.deliveryPlans as Record<
  string,
  { lagDays: number; fee: number }
>;
export const defaultDeliveryPlan = priorsFile.defaultDeliveryPlan as { lagDays: number; fee: number };
const segments = priorsFile.segments as Record<string, SegmentPrior>;

export function segmentPrior(segment: string): SegmentPrior {
  return segments[segment] ?? segments[priorsFile.defaultSegment];
}

/**
 * Vendas diárias de base: com o peso de cada dia da semana e o início de mês mais fraco aplicados,
 * um mês de vendas previstas soma o faturamento informado (mesma normalização do backend).
 */
export function baseDailySales(monthlySales: number, prior: SegmentPrior): number {
  const weekdayAvg = prior.weekday.reduce((sum, w) => sum + w, 0) / prior.weekday.length;
  const dipAvg =
    (MONTH_START_DIP_DAYS * prior.monthStartDip + (DAYS_PER_MONTH - MONTH_START_DIP_DAYS)) /
    DAYS_PER_MONTH;
  return monthlySales / DAYS_PER_MONTH / weekdayAvg / dipAvg;
}

export interface CostStructure {
  /** Custo variável diário: (1 − margem bruta) das vendas. */
  variableDailyCost: number;
  /** Parte da despesa fixa típica do segmento que o lojista ainda não cadastrou como conta. */
  unlistedOverheadDaily: number;
  dailyCost: number;
  typicalMonthlyOverhead: number;
}

/**
 * Mesma regra de `resolve_cost_structure` no backend: as contas cadastradas substituem a despesa
 * fixa típica do segmento (e passam a cair no vencimento); só o que falta para o típico segue
 * diluído por dia. Sem dupla contagem e sem salto ao cadastrar a primeira conta.
 */
export function resolveCostStructure(
  monthlySales: number,
  prior: SegmentPrior,
  totalMonthlyBills: number,
): CostStructure {
  const variableDailyCost = (monthlySales * (1 - prior.grossMargin)) / DAYS_PER_MONTH;
  const typicalMonthlyOverhead =
    monthlySales * Math.max(0, prior.grossMargin - prior.typicalNetMargin);
  const unlisted = Math.max(0, typicalMonthlyOverhead - Math.max(0, totalMonthlyBills));
  const unlistedOverheadDaily = unlisted / DAYS_PER_MONTH;
  return {
    variableDailyCost,
    unlistedOverheadDaily,
    dailyCost: variableDailyCost + unlistedOverheadDaily,
    typicalMonthlyOverhead,
  };
}
