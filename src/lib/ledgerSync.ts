import type { LedgerEntry, PaidRecord } from "./ledger";

/**
 * O que este dispositivo excluiu ou desfez no caixa de "Meu negócio" desde a última mescla com o
 * servidor. Vai junto com a mescla para que a exclusão chegue aos outros aparelhos (sem isto, um
 * aparelho desatualizado devolveria ao servidor o lançamento que outro acabou de apagar).
 */
export interface PendingLedgerOps {
  deletedEntryIds: string[];
  unpaid: { payableId: string; at: number }[];
  /**
   * Contas marcadas como pagas aqui desde a última mescla. Só elas podem reverter um "desfazer"
   * feito em outro aparelho; o reenvio do estado já conhecido não ressuscita nada.
   */
  newlyPaid: string[];
}

export const EMPTY_PENDING: PendingLedgerOps = { deletedEntryIds: [], unpaid: [], newlyPaid: [] };

export const hasPendingOps = (p: PendingLedgerOps) =>
  p.deletedEntryIds.length > 0 || p.unpaid.length > 0 || p.newlyPaid.length > 0;

/** Lê o pendente guardado, aceitando o formato anterior (sem `newlyPaid`). */
export function normalizePending(raw: Partial<PendingLedgerOps> | null): PendingLedgerOps {
  return {
    deletedEntryIds: raw?.deletedEntryIds ?? [],
    unpaid: raw?.unpaid ?? [],
    newlyPaid: raw?.newlyPaid ?? [],
  };
}

/** Registra a exclusão de um lançamento (e de uma eventual baixa dele). */
export function withDeletedEntry(
  pending: PendingLedgerOps,
  entryId: string,
  hadPaidRecord: boolean,
  at: number,
): PendingLedgerOps {
  const base = hadPaidRecord ? withUnpaid(pending, entryId, at) : pending;
  return {
    ...base,
    deletedEntryIds: base.deletedEntryIds.includes(entryId)
      ? base.deletedEntryIds
      : [...base.deletedEntryIds, entryId],
  };
}

/** Registra que uma baixa foi desfeita agora (substitui um registro anterior da mesma conta). */
export function withUnpaid(pending: PendingLedgerOps, payableId: string, at: number): PendingLedgerOps {
  return {
    ...pending,
    unpaid: [...pending.unpaid.filter((u) => u.payableId !== payableId), { payableId, at }],
    newlyPaid: pending.newlyPaid.filter((id) => id !== payableId),
  };
}

/** Marca uma conta como paga agora: anula um "desfazer" pendente e registra a baixa como nova. */
export function withNewlyPaid(pending: PendingLedgerOps, payableId: string): PendingLedgerOps {
  return {
    ...pending,
    unpaid: pending.unpaid.filter((u) => u.payableId !== payableId),
    newlyPaid: pending.newlyPaid.includes(payableId)
      ? pending.newlyPaid
      : [...pending.newlyPaid, payableId],
  };
}

/** Tira do pendente o que já foi enviado (preserva o que entrou enquanto a mescla estava no ar). */
export function withoutSent(pending: PendingLedgerOps, sent: PendingLedgerOps): PendingLedgerOps {
  return {
    deletedEntryIds: pending.deletedEntryIds.filter((id) => !sent.deletedEntryIds.includes(id)),
    unpaid: pending.unpaid.filter(
      (u) => !sent.unpaid.some((s) => s.payableId === u.payableId && s.at === u.at),
    ),
    newlyPaid: pending.newlyPaid.filter((id) => !sent.newlyPaid.includes(id)),
  };
}

const entryKey = (e: LedgerEntry) =>
  [e.id, e.kind, e.amount, e.date, e.payment, e.installments, e.future, e.dueDate ?? "", e.description, e.category].join("|");
const paidKey = (p: PaidRecord) => `${p.payableId}|${p.paidDate}`;

/** Verdadeiro quando os dois conjuntos de "Meu negócio" têm o mesmo conteúdo (a ordem não importa). */
export function sameCustomLedger(
  a: { entries: LedgerEntry[]; paid: PaidRecord[] },
  b: { entries: LedgerEntry[]; paid: PaidRecord[] },
): boolean {
  const keys = (xs: string[]) => [...xs].sort().join("\n");
  return (
    keys(a.entries.map(entryKey)) === keys(b.entries.map(entryKey)) &&
    keys(a.paid.map(paidKey)) === keys(b.paid.map(paidKey))
  );
}

/** Substitui só a parte de "Meu negócio" pelo resultado da mescla; demonstrações ficam intactas. */
export function adoptMerged(
  entries: LedgerEntry[],
  paid: PaidRecord[],
  merged: { entries: LedgerEntry[]; paid: PaidRecord[] },
): { entries: LedgerEntry[]; paid: PaidRecord[] } {
  return {
    entries: [...merged.entries, ...entries.filter((e) => e.businessId !== "custom")],
    paid: [...merged.paid, ...paid.filter((p) => p.businessId !== "custom")],
  };
}
