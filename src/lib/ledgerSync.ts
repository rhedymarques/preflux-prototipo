import type { LedgerEntry, PaidRecord } from "./ledger";

/**
 * O que este dispositivo excluiu ou desfez no caixa de "Meu negócio" desde a última mescla com o
 * servidor. Vai junto com a mescla para que a exclusão chegue aos outros aparelhos (sem isto, um
 * aparelho desatualizado devolveria ao servidor o lançamento que outro acabou de apagar).
 */
export interface PendingLedgerOps {
  deletedEntryIds: string[];
  unpaid: { payableId: string; at: number }[];
}

export const EMPTY_PENDING: PendingLedgerOps = { deletedEntryIds: [], unpaid: [] };

export const hasPendingOps = (p: PendingLedgerOps) =>
  p.deletedEntryIds.length > 0 || p.unpaid.length > 0;

/** Registra a exclusão de um lançamento (e de uma eventual baixa dele). */
export function withDeletedEntry(
  pending: PendingLedgerOps,
  entryId: string,
  hadPaidRecord: boolean,
  at: number,
): PendingLedgerOps {
  return {
    deletedEntryIds: pending.deletedEntryIds.includes(entryId)
      ? pending.deletedEntryIds
      : [...pending.deletedEntryIds, entryId],
    unpaid: hadPaidRecord ? withUnpaid(pending, entryId, at).unpaid : pending.unpaid,
  };
}

/** Registra que uma baixa foi desfeita agora (substitui um registro anterior da mesma conta). */
export function withUnpaid(pending: PendingLedgerOps, payableId: string, at: number): PendingLedgerOps {
  return {
    ...pending,
    unpaid: [...pending.unpaid.filter((u) => u.payableId !== payableId), { payableId, at }],
  };
}

/** Uma nova baixa anula um "desfazer" ainda não enviado da mesma conta. */
export function withoutUnpaid(pending: PendingLedgerOps, payableId: string): PendingLedgerOps {
  return pending.unpaid.some((u) => u.payableId === payableId)
    ? { ...pending, unpaid: pending.unpaid.filter((u) => u.payableId !== payableId) }
    : pending;
}

/** Tira do pendente o que já foi enviado (preserva o que entrou enquanto a mescla estava no ar). */
export function withoutSent(pending: PendingLedgerOps, sent: PendingLedgerOps): PendingLedgerOps {
  return {
    deletedEntryIds: pending.deletedEntryIds.filter((id) => !sent.deletedEntryIds.includes(id)),
    unpaid: pending.unpaid.filter(
      (u) => !sent.unpaid.some((s) => s.payableId === u.payableId && s.at === u.at),
    ),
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
