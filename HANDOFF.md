# Handoff Técnico — `preflux-prototipo`

## O que foi implementado e polido nesta sessão (Prompt 4 + Melhorias Extras)

1. **Gráfico de Previsão (`src/components/ForecastChart.tsx`)**:
   - Adicionada pílula visual discreta (`Dia crítico · dd/mm` quando negativo ou `Mais apertado · dd/mm`) apontando diretamente para o ponto de menor saldo (`summary.minIdx`) quando o usuário não está inspecionando outro dia.
   - Adicionado marcador laranja na curva simulada (`scenario`) durante a inspeção de um dia.
   - Tooltip enriquecido com `Data`, selo `"Mais apertado"` no vale, `Caminho central`, `Faixa provável (de R$ min a R$ máx)` e `Com o ajuste`.

2. **Diagnóstico Explícito de Causa-Raiz e Rodapé Ético (`src/components/ui.tsx`, `PrefluxHome.tsx`, `AppScreens.tsx`)**:
   - Criado componente `DiagnosisBadge` que explicita o diagnóstico da causa-raiz em linguagem simples (*Descasamento de prazo* vs. *Pressão de margem e saídas concentradas* vs. *Caixa saudável e estoque já pago* vs. *Pouco histórico: faixa de incerteza ampliada*), exibido tanto na aba `Início` quanto na aba `Previsão`.
   - Criado componente `SyntheticFooter` padronizando o aviso de dados sintéticos em todas as abas (`Início`, `Vendas`, `Caixa diário`, `Previsão`, `Detalhe da medida` e `Perfil`).
   - Pílulas de status de contas (`StatusPill`) agora incluem ícones dedicados (`TriangleAlert`, `Clock3`, `CalendarDays`, `CircleCheck`) e borda de contraste AA, nunca dependendo apenas de cor.

3. **Onboarding e Negócio Personalizado Escalável (`src/components/Onboarding.tsx`, `src/lib/customBusiness.ts`)**:
   - Adicionados campos de **Saldo hoje (R$)** e **Vendas / mês (R$)** no Passo 2 do Onboarding, além de botões de preenchimento rápido (*Padaria da Ana*, *Boteco da Vila*, *Ateliê Sol*).
   - `buildCustomBusiness` agora escala proporcionalmente o saldo inicial, vendas diárias, custos diários, desvio-padrão (`sigma`) e parâmetros de simulação conforme o porte informado pelo usuário.
   - Passo 3 (`Fontes de dados`) possui botões funcionais para **carregar planilha CSV de exemplo (simulada)** (pré-preenchendo contas a pagar) e **baixar modelo CSV**.

4. **Vendas e Caixa Diário (`src/components/AppScreens.tsx`, `src/lib/ledger.ts`)**:
   - **Gráfico de Vendas por dia interativo**: toque/hover/foco em qualquer coluna exibe a data, o valor vendido (R$) e o número de vendas daquele dia, além de rótulos espaçados no eixo X também no modo `30 dias`.
   - **Produtos mais vendidos dinâmicos**: quantidades e valores escalam proporcionalmente ao período selecionado (`Hoje`, `7 dias` ou `30 dias`).
   - **Delivery (app) no motor do Caixa**: incluído `"Delivery (app)"` em `IN_PAYMENTS` e `entryArrivals(draft, templateId)`, respeitando o prazo de repasse (`D+7` semanal ou `D+30` mensal) e o desconto da taxa do app na previsão de 60 dias.
   - **Filtro e Desfazer no Caixa diário**: filtro rápido (`Todos` | `Entradas` | `Saídas`), botão para excluir lançamentos manuais e botão `"Desfazer pagamento"` em contas marcadas como pagas.

5. **Detalhe das Medidas (`src/components/OptionDetail.tsx`)**:
   - O gráfico comparativo `"Como o caixa pode mudar"` agora respeita e permite alternar entre `30 dias` e `60 dias`.
   - Novo botão **"Projetar esta medida no gráfico principal (com faixa de incerteza)"** que aplica a curva da medida selecionada diretamente sobre o gráfico principal da aba `Previsão`.
   - Detalhamento do dimensionamento da antecipação parcial de recebíveis (*Valor bruto*, *Taxa estimada ~2%* e *Líquido hoje*).

6. **Perfil, Conexões e Persistência (`src/components/ProfileScreen.tsx`, `src/App.tsx`)**:
   - Todos os botões da tela de Perfil estão funcionais: edição inline dos dados do negócio, simulação interativa de conexão com *Banco · Open Finance*, *App de Delivery* e *Planilha CSV*, exportação real da previsão de 60 dias em `.csv`, exclusão/restauração dos dados da demonstração e retorno ao Onboarding.
   - Persistência em `localStorage` (`preflux-custom-profile`, `preflux-entries`, `preflux-paid`) e botão `"Restaurar início"` no painel lateral desktop quando há modificações.
   - Créditos completos da equipe (`Rhédy Marques · Christian Hugo Cavalcante dos Santos · Otávio Martinez · Matheus Oliveira`).

## Verificação Realizada

- `pnpm typecheck` (`tsc --noEmit`): 0 erros.
- `pnpm test` (`tests/engine.test.ts` — 7 suítes cobrindo previsão 60d, recebíveis + delivery, lançamentos Pix/Delivery/Contas no ledger, simuladores Pix/Parcelas e escala de negócio personalizado): 7/7 testes aprovados.
- `pnpm build` (`vite build`): build de produção gerado sem avisos.
