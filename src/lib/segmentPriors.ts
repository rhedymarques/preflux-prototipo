import priorsFile from "../../shared/segment_priors.json";

/**
 * Premissas por segmento — fonte única em `shared/segment_priors.json`, a mesma lida pelo backend
 * (`backend/engine.py`). A série local do negócio personalizado e o motor do servidor partem dos
 * mesmos números, então a curva não muda de patamar conforme a API esteja ativa ou não.
 */
export interface SegmentPrior {
  templateId: string;
  weekendBoost: number;
  cardShare: number;
  /** Margem bruta: 1 − custo variável / vendas. */
  grossMargin: number;
  /** Sobra típica do segmento depois de todas as despesas. */
  typicalNetMargin: number;
  /** Dispersão diária em fração do faturamento mensal. */
  sigmaRatio: number;
}

export const DAYS_PER_MONTH: number = priorsFile.daysPerMonth;
const segments = priorsFile.segments as Record<string, SegmentPrior>;

export function segmentPrior(segment: string): SegmentPrior {
  return segments[segment] ?? segments[priorsFile.defaultSegment];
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
