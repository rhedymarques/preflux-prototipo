import type { SimulationParams, StatusLevel } from "../data/mockData";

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

export function simulatePix(p: SimulationParams, discountPct: number): PixResult {
  const d = discountPct / 100;
  const pixBefore = p.pixShare;
  const pixAfter = Math.min(0.9, p.pixShare + p.pixElasticity * d);
  const earlyMoney = (pixAfter - pixBefore) * p.monthlySales;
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

export const INSTALLMENT_STEPS = [1, 2, 3, 4, 6] as const;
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
