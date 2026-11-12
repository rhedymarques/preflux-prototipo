import {
  deliveryPlans,
  paymentProfiles,
  type BaseBusinessId,
  type DailySale,
  type PaymentMethod,
  type SimulationParams,
} from "../data/mockData";

export interface PaymentTerm {
  method: PaymentMethod;
  share: number;
  fee: number;
  /** Prazo em linguagem simples, ex.: "D+30". */
  when: string;
  detail: string;
  schedule: { lagDays: number; part: number }[];
}

const DEBIT_FEE = 0.014;
const INSTALLMENT_EXTRA_FEE = 0.012;

/** Regras de recebimento do motor do Preflux: prazo e taxa de cada forma de pagamento. */
export function paymentTerms(
  templateId: BaseBusinessId,
  sim: SimulationParams,
  /** Participações medidas na planilha importada; sem elas, vale o perfil do segmento. */
  observedShares?: Partial<Record<PaymentMethod, number>>,
): PaymentTerm[] {
  const profile = observedShares ?? paymentProfiles[templateId];
  const plan = deliveryPlans[templateId];
  const terms: PaymentTerm[] = [];
  const add = (method: PaymentMethod, term: Omit<PaymentTerm, "method" | "share">) => {
    const share = profile[method] ?? 0;
    if (share > 0) terms.push({ method, share, ...term });
  };
  add("Pix", {
    fee: 0,
    when: "Na hora",
    detail: "Cai na conta no mesmo instante, sem taxa.",
    schedule: [{ lagDays: 0, part: 1 }],
  });
  add("Dinheiro", {
    fee: 0,
    when: "Na hora",
    detail: "Entra no caixa na hora da venda.",
    schedule: [{ lagDays: 0, part: 1 }],
  });
  add("Débito", {
    fee: DEBIT_FEE,
    when: "D+1",
    detail: "Cai no dia útil seguinte.",
    schedule: [{ lagDays: 1, part: 1 }],
  });
  add("Crédito à vista", {
    fee: sim.cardFee,
    when: "D+30",
    detail: "A venda de hoje só vira saldo em 30 dias.",
    schedule: [{ lagDays: 30, part: 1 }],
  });
  add("Crédito parcelado", {
    fee: sim.cardFee + INSTALLMENT_EXTRA_FEE,
    when: "30, 60 e 90 dias",
    detail: "Cada parcela entra 30 dias depois da anterior.",
    schedule: [30, 60, 90].map((lagDays) => ({ lagDays, part: 1 / 3 })),
  });
  if (plan)
    add("Delivery (app)", {
      fee: plan.fee,
      when: `D+${plan.lagDays}`,
      detail: `O app repassa em D+7 (semanal) ou D+30 (mensal). Seu plano: D+${plan.lagDays}, com a taxa do app descontada.`,
      schedule: [{ lagDays: plan.lagDays, part: 1 }],
    });
  return terms;
}

/**
 * Quanto das vendas dos últimos 7 dias ainda não entrou no caixa:
 * o que entra nos próximos 30 dias e o que fica para depois (parcelas), já sem taxas.
 */
export function pendingFromWeek(sales: DailySale[], terms: PaymentTerm[]) {
  const week = sales.slice(-7);
  let within30 = 0;
  let later = 0;
  week.forEach((day, k) => {
    const age = week.length - 1 - k;
    terms.forEach((t) =>
      t.schedule.forEach(({ lagDays, part }) => {
        const inDays = lagDays - age;
        if (inDays <= 0) return;
        const net = day.total * t.share * part * (1 - t.fee);
        if (inDays <= 30) within30 += net;
        else later += net;
      }),
    );
  });
  return {
    weekTotal: week.reduce((sum, d) => sum + d.total, 0),
    within30: Math.round(within30),
    later: Math.round(later),
  };
}
