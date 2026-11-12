import { PAYMENT_METHODS, type PaymentMethod } from "../data/mockData";
import type { ImportedTransaction } from "./customBusiness";

/** Participação de cada forma de pagamento medida numa planilha importada. */
export interface PaymentMix {
  shares: Partial<Record<PaymentMethod, number>>;
  /** Fração do valor das vendas cuja forma de pagamento foi reconhecida. */
  coverage: number;
  /** Dias distintos com venda reconhecida. */
  days: number;
}

/** Cobertura e dias mínimos para usar as participações observadas no lugar das do segmento. */
export const MIX_MIN_COVERAGE = 0.8;
export const MIX_MIN_DAYS = 7;

const normalize = (text: string) =>
  text
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase();

/**
 * Reconhece a forma de pagamento a partir do texto livre da planilha ("Crédito 3x", "cartao de
 * debito", "iFood"…). Devolve `null` quando não dá para afirmar qual é — é melhor ficar de fora
 * da conta do que chutar.
 */
export function matchPaymentMethod(raw: string): PaymentMethod | null {
  const t = normalize(raw || "");
  if (!t) return null;
  if (/\bpix\b/.test(t)) return "Pix";
  if (/dinheiro|especie|cash/.test(t)) return "Dinheiro";
  if (/ifood|rappi|99food|uber\s*eats|delivery|aplicativo|app\b/.test(t)) return "Delivery (app)";
  const isCredit = /credito|credit|cartao de credito/.test(t);
  const installments = /parcel|\b\d+\s*x\b|\bvezes\b/.test(t);
  if (isCredit) return installments ? "Crédito parcelado" : "Crédito à vista";
  if (/debito|debit/.test(t)) return "Débito";
  // "Cartão" sem dizer qual não é classificado: débito e crédito têm prazos muito diferentes.
  return null;
}

/**
 * Participação de cada forma de pagamento nas vendas de uma planilha importada. Devolve `null`
 * quando os dados não dão para substituir as premissas do segmento com honestidade: menos de
 * `MIX_MIN_DAYS` dias, ou menos de `MIX_MIN_COVERAGE` do valor com forma reconhecida.
 * Entradas de extrato bancário ficam de fora (são recebimentos, não a forma como o cliente pagou).
 */
export function observedPaymentMix(
  transactions: ImportedTransaction[],
  isSale: (t: ImportedTransaction) => boolean,
): PaymentMix | null {
  const sales = transactions.filter((t) => t.origin === "planilha" && isSale(t));
  if (!sales.length) return null;

  const byMethod = new Map<PaymentMethod, number>();
  const days = new Set<string>();
  let matchedTotal = 0;
  let total = 0;
  for (const t of sales) {
    total += t.amount;
    const method = matchPaymentMethod(`${t.payment} ${t.description}`);
    if (!method) continue;
    byMethod.set(method, (byMethod.get(method) ?? 0) + t.amount);
    matchedTotal += t.amount;
    days.add(t.date);
  }
  if (total <= 0 || days.size < MIX_MIN_DAYS) return null;
  const coverage = matchedTotal / total;
  if (coverage < MIX_MIN_COVERAGE) return null;

  const shares: Partial<Record<PaymentMethod, number>> = {};
  for (const method of PAYMENT_METHODS) {
    const value = byMethod.get(method);
    if (value && value > 0) shares[method] = Math.round((value / matchedTotal) * 1000) / 1000;
  }
  return { shares, coverage: Math.round(coverage * 1000) / 1000, days: days.size };
}

/**
 * Recalcula os parâmetros do simulador de desconto no Pix a partir das participações observadas:
 * quanto das vendas pode migrar para o Pix (crédito, débito e dinheiro) e quanto desse grupo é
 * crédito — só essa parte traz o dinheiro antes ao migrar.
 */
export function simulationFromMix(shares: Partial<Record<PaymentMethod, number>>) {
  const credit = (shares["Crédito à vista"] ?? 0) + (shares["Crédito parcelado"] ?? 0);
  const pool = credit + (shares["Débito"] ?? 0) + (shares["Dinheiro"] ?? 0);
  return {
    pixShare: shares["Pix"] ?? 0,
    installmentShare: shares["Crédito parcelado"] ?? 0,
    migratablePool: pool,
    creditPortion: pool > 0 ? credit / pool : 0,
  };
}
