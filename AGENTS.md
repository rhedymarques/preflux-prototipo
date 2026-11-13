# Orientação para Assistentes de IA (`preflux-prototipo`)

Antes de alterar este projeto, leia obrigatoriamente:
1. [`HANDOFF.md`](HANDOFF.md) — estado atual, arquitetura detalhada, o que já foi implementado/verificado e backlog sugerido.
2. [`README.md`](README.md) — visão geral do produto, funcionalidades e comandos.
3. [`GUIA_DO_GRUPO.md`](GUIA_DO_GRUPO.md) — roteiro de apresentação e limites éticos/técnicos do protótipo.

## Regras de Ouro

- **Posicionamento de produto**: A **Preflux** é uma **startup independente** de previsão de caixa e apoio à decisão para pequenos negócios (evoluída a partir do conceito original do desafio Inovathon em `rhedymarques/antecipa-inovathon`). Não vincule a marca a uma única adquirente ou banco.
- **Transparência e limites éticos**:
  - Preserve sempre a identificação de **dados 100% sintéticos** (`SyntheticFooter` em todas as abas). Nos negócios de exemplo o rodapé diz "Demonstração com dados sintéticos"; em "Meu negócio" (piloto com números reais informados pelo lojista) ele diz que a previsão é estimada com os números informados, que os exemplos são sintéticos e que nenhuma ação financeira é executada. O texto vem de `DataOriginContext` (`src/components/ui.tsx`); o rodapé nunca some.
  - Nunca afirme que o app executa transações reais, contrata empréstimos, antecipa recebíveis diretamente ou possui integração bancária/Open Finance em produção.
  - Mantenha a distinção clara no diagnóstico de causa-raiz (`DiagnosisBadge`): problemas de **TIMING (descasamento de prazo)** permitem comparar antecipação dimensionada ou renegociação; problemas de **MARGEM / saída concentrada** bloqueiam promoções que queimam margem e priorizam ajuste de despesas/repasse.
- **Estado derivado único**:
  - `Início`, `Vendas`, `Caixa diário` e `Previsão` leem o mesmo estado derivado calculado por `applyLedger(base.business, base.data, entries, paid)` em [`src/lib/ledger.ts`](src/lib/ledger.ts). Qualquer alteração em lançamentos ou contas pagas deve refletir imediatamente na curva de 60 dias.
- **Verificação obrigatória antes de concluir**:
  - Execute `pnpm typecheck` (`tsc --noEmit`)
  - Execute `pnpm test` (suíte automatizada em [`tests/engine.test.ts`](tests/engine.test.ts))
  - Execute `pnpm build` (`vite build`)
- **Atualização de Handoff**:
  - Ao concluir qualquer tarefa, atualize [`HANDOFF.md`](HANDOFF.md) registrando o que realmente mudou, o que foi verificado e o que permanece pendente para o próximo agente.
