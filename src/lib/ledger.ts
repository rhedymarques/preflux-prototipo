import {
  FORECAST_DAYS,
  START_DATE,
  businessToday,
  deliveryPlans,
  isoAddDays,
  type BaseBusinessId,
  type Business,
  type BusinessId,
  type CashTransaction,
  type OperationalData,
  type Payable,
} from "../data/mockData";
import { genericStatus, levelOf } from "./forecast";
import { formatShortDate } from "./format";

export type EntryKind = "in" | "out";
export const IN_PAYMENTS = [
  "Pix",
  "Débito",
  "Crédito à vista",
  "Crédito parcelado",
  "Delivery (app)",
  "Dinheiro",
];
export const OUT_PAYMENTS = ["Pix", "Boleto", "Débito", "Dinheiro"];
export const IN_CATEGORIES = ["Vendas", "Serviços", "Outras entradas"];
export const OUT_CATEGORIES = [
  "Fornecedor",
  "Aluguel",
  "Folha de pagamento",
  "Estoque",
  "Contas de consumo",
  "Outras saídas",
];

/** Lançamento manual feito no Caixa diário. */
export interface LedgerEntry {
  id: string;
  businessId: BusinessId;
  kind: EntryKind;
  amount: number;
  date: string;
  description: string;
  category: string;
  payment: string;
  installments: number;
  future: boolean;
  dueDate?: string;
}

export type LedgerDraft = Omit<LedgerEntry, "id" | "businessId">;

export interface PaidRecord {
  payableId: string;
  businessId: BusinessId;
  paidDate: string;
  /** Instante (ms) em que a conta foi marcada como paga; decide conflitos entre dispositivos. */
  markedAt?: number;
}

interface CashEvent {
  date: string;
  amount: number;
  /** Dinheiro que de fato entrou ou saiu (conta para o saldo de hoje). */
  actual: boolean;
}

export const dayIndex = (iso: string, today: string = START_DATE) =>
  Math.round(
    (new Date(`${iso}T12:00:00Z`).getTime() - new Date(`${today}T12:00:00Z`).getTime()) /
      86_400_000,
  );

const maxDate = (a: string, b: string) => (a > b ? a : b);

/** Datas em que o dinheiro de um lançamento chega (ou sai) do caixa. */
export function entryArrivals(e: LedgerDraft, templateId: BaseBusinessId = "bar") {
  if (e.kind === "out") return e.future ? [] : [{ date: e.date, amount: -e.amount, part: "" }];
  if (e.payment === "Delivery (app)") {
    const plan = deliveryPlans[templateId] ?? { lagDays: 7 as const, fee: 0.18 };
    const net = Math.round(e.amount * (1 - plan.fee) * 100) / 100;
    return [
      {
        date: isoAddDays(e.date, plan.lagDays),
        amount: net,
        part: ` · repasse D+${plan.lagDays} (líquido de ${Math.round(plan.fee * 100)}%)`,
      },
    ];
  }
  if (e.payment === "Crédito parcelado") {
    const n = Math.max(2, e.installments);
    const parcel = Math.floor((e.amount / n) * 100) / 100;
    return Array.from({ length: n }, (_, k) => ({
      date: isoAddDays(e.date, 30 * (k + 1)),
      amount: k === n - 1 ? Math.round((e.amount - parcel * (n - 1)) * 100) / 100 : parcel,
      part: ` · parcela ${k + 1}/${n}`,
    }));
  }
  const lag = e.payment === "Débito" ? 1 : e.payment === "Crédito à vista" ? 30 : 0;
  return [{ date: isoAddDays(e.date, lag), amount: e.amount, part: "" }];
}

export function payableStatus(dueDate: string, today: string = START_DATE): Payable["status"] {
  if (dueDate < today) return "overdue";
  if (dueDate === today) return "today";
  return "upcoming";
}

/**
 * Aplica lançamentos e contas pagas sobre os dados-base de um negócio.
 * A curva central e a faixa de 95% são deslocadas a partir da data de cada movimento.
 */
export function applyLedger(
  business: Business,
  data: OperationalData,
  entries: LedgerEntry[],
  paid: PaidRecord[],
): { business: Business; data: OperationalData; changes: number } {
  const own = entries.filter((e) => e.businessId === business.id);
  const paidMap = new Map(
    paid.filter((p) => p.businessId === business.id).map((p) => [p.payableId, p]),
  );
  if (!own.length && !paidMap.size) return { business, data, changes: 0 };

  const today = businessToday(business);
  // O saldo informado em `balanceDate` já contém tudo o que aconteceu antes dessa data.
  const balanceFloor = business.balanceDate ?? "";

  const events: CashEvent[] = [];
  const transactions: CashTransaction[] = [];
  const receivables = [...data.receivables];

  own.forEach((e) => {
    const arrivals = entryArrivals(e, business.templateId);
    arrivals
      .filter((a) => a.date >= balanceFloor)
      .forEach((a) => events.push({ date: a.date, amount: a.amount, actual: true }));
    if (e.kind === "in")
      arrivals
        .filter((a) => a.date > today)
        .forEach((a) =>
          receivables.push({
            description: `${e.description}${a.part}`,
            date: a.date,
            amount: a.amount,
          }),
        );
    if (!e.future) {
      const later = arrivals.find((a) => a.date > e.date);
      transactions.push({
        id: e.id,
        date: e.date,
        description: e.description,
        category: e.category,
        payment: e.payment === "Crédito parcelado" ? `${e.payment} ${e.installments}x` : e.payment,
        amount: e.kind === "in" ? e.amount : -e.amount,
        origin: "manual",
        note: later ? `entra a partir de ${formatShortDate(later.date)}` : undefined,
      });
    }
  });

  const manualPayables: Payable[] = own
    .filter((e) => e.kind === "out" && e.future && e.dueDate)
    .map((e) => ({
      id: e.id,
      description: e.description,
      dueDate: e.dueDate!,
      amount: e.amount,
      status: payableStatus(e.dueDate!, today),
      manual: true,
    }));

  const payables = [...data.payables, ...manualPayables]
    .map((p): Payable => {
      if (p.status === "paid") return p;
      const record = paidMap.get(p.id);
      // Conta ainda aberta: a previsão já desconta (base) ou passa a descontar (nova) no vencimento.
      if (!record) {
        if (p.manual)
          events.push({ date: maxDate(p.dueDate, today), amount: -p.amount, actual: false });
        return { ...p, status: payableStatus(p.dueDate, today) };
      }
      if (record.paidDate >= balanceFloor)
        events.push({ date: record.paidDate, amount: -p.amount, actual: true });
      // A conta-base já estava na previsão no vencimento; ao pagar antes, ela sai dessa data.
      if (!p.manual)
        events.push({ date: maxDate(p.dueDate, today), amount: p.amount, actual: false });
      transactions.push({
        id: `pagamento-${p.id}`,
        date: record.paidDate,
        description: `Pagamento · ${p.description}`,
        category: "Conta paga",
        payment: "Boleto",
        amount: -p.amount,
        origin: "manual",
      });
      return { ...p, status: "paid", paidDate: record.paidDate };
    })
    .sort((a, b) => a.dueDate.localeCompare(b.dueDate));

  const deltaAt = (i: number) =>
    events
      .filter((ev) => Math.max(dayIndex(ev.date, today), 0) <= i)
      .reduce((sum, ev) => sum + ev.amount, 0);
  const actualUntil = (iso: string) =>
    events.filter((ev) => ev.actual && ev.date <= iso).reduce((sum, ev) => sum + ev.amount, 0);

  const forecast = business.forecast.map((p, i) => {
    const d = Math.round(deltaAt(i));
    return { ...p, central: p.central + d, lower: p.lower + d, upper: p.upper + d };
  });
  const level = levelOf(forecast);
  const status =
    business.custom || level !== business.status.level ? genericStatus(level) : business.status;

  const todayDelta = actualUntil(today);
  const yesterdayDelta = actualUntil(isoAddDays(today, -1));
  const history = data.balanceHistory.map(
    (v, k) => v + actualUntil(isoAddDays(today, k - (data.balanceHistory.length - 1))),
  );

  const dailySales = data.dailySales.map((day) => {
    const sales = own.filter(
      (e) => e.kind === "in" && e.category === "Vendas" && e.date === day.date,
    );
    return sales.length
      ? {
          ...day,
          total: day.total + sales.reduce((s, e) => s + e.amount, 0),
          count: day.count + sales.length,
        }
      : day;
  });

  return {
    business: { ...business, forecast, status },
    data: {
      ...data,
      currentBalance: data.currentBalance + todayDelta,
      balanceChange: data.balanceChange + todayDelta - yesterdayDelta,
      balanceHistory: history,
      dailySales,
      transactions: [...transactions, ...data.transactions],
      payables,
      receivables: receivables
        .filter((r) => r.date > today && dayIndex(r.date, today) < FORECAST_DAYS + 60)
        .sort((a, b) => a.date.localeCompare(b.date)),
    },
    changes: own.length + paidMap.size,
  };
}
