import { buildCustomBusiness, type CustomProfile } from "./customBusiness";
import { applyLedger, type LedgerEntry, type PaidRecord } from "./ledger";

/**
 * Saldo digitado pelo lojista = saldo de agora, já com o que entrou e saiu hoje.
 *
 * O motor soma os lançamentos do próprio dia por cima do saldo informado (mesma regra do servidor),
 * então a base guardada desconta o que já foi lançado hoje: o saldo de hoje fica exatamente o valor
 * digitado. O desconto é medido pelo próprio `applyLedger`, que é linear no saldo-base, e por isso
 * cobre vendas, saídas e contas marcadas como pagas hoje. Antes, uma venda de R$ 1.500 lançada de
 * manhã e o saldo do banco digitado à tarde (já com ela) davam R$ 1.500 a mais.
 */
export function anchorTypedBalance(
  profile: CustomProfile,
  entries: LedgerEntry[],
  paid: PaidRecord[],
  today: string,
): CustomProfile {
  const probe: CustomProfile = { ...profile, balanceDate: today };
  if (profile.initialBalance === undefined) return probe;
  const built = buildCustomBusiness(probe, null, today);
  const offset =
    applyLedger(built.business, built.data, entries, paid).data.currentBalance -
    built.data.currentBalance;
  return { ...probe, initialBalance: Math.round((profile.initialBalance - offset) * 100) / 100 };
}
