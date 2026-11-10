# Handoff Técnico Completo — `preflux-prototipo`

> **Última atualização:** Sessão de polimento pós-Figma Make (Prompt 4 + melhorias de motor, UX, persistência e testes automatizados).
> **Instrução para o próximo agente:** Leia este documento junto com [`AGENTS.md`](AGENTS.md), [`README.md`](README.md) e [`GUIA_DO_GRUPO.md`](GUIA_DO_GRUPO.md) antes de modificar o código.

---

## 1. Contexto e Histórico de Evolução do Projeto

1. **Origem (`rhedymarques/antecipa-inovathon`)**:
   - Inicialmente concebido no desafio Cielo do II Inovathon SemAd 2026 (UFSCar) como uma funcionalidade embarcada ("Antecipa"), contando com pipeline analítico em Python (`Random Forest` + `2.000 cenários de Monte Carlo`) e protótipo estático HTML/JS.
2. **Transição para Startup Independente (`rhedymarques/preflux-prototipo`)**:
   - O produto evoluiu para a **Preflux**, uma startup independente com aplicativo próprio voltado para PMEs brasileiras.
   - A estrutura base em **React 19 + TypeScript + Vite 8 + Tailwind CSS v4** foi gerada no Figma Make (Prompts 1 a 3) e exportada para este repositório.
3. **Polimento Completo e Expansão em Código (Esta Sessão)**:
   - Com os créditos do Figma Make preservados, todo o **Prompt 4** (polimento visual, acessibilidade AA, diagnóstico de causa-raiz, marcador de dia crítico no gráfico e créditos completos) e **6 pacotes adicionais de melhorias funcionais e de motor** foram implementados diretamente neste repositório, testados e enviados para `origin/main`.

---

## 2. Mapa da Arquitetura (`src/`)

| Arquivo | Responsabilidade |
| --- | --- |
| [`src/App.tsx`](src/App.tsx) | Shell do aplicativo mobile (moldura iPhone em desktop + tela cheia em mobile), barra de abas (`Início`, `Vendas`, `Caixa diário`, `Previsão`), painel lateral desktop (`BrandPanel`) com atalhos de demonstração e botão `"Restaurar início"`, notificações simuladas, toasts de impacto no caixa e persistência em `localStorage`. |
| [`src/data/mockData.ts`](src/data/mockData.ts) | Dados sintéticos determinísticos (semente fixa, data base `2026-09-15`) dos 4 negócios de referência (`bar` — Bar do Léo, `loja` — Linha & Cor, `mercado` — Mercado Bom Preço, `cafe` — Café Primeiro Passo), perfis de pagamento (`paymentProfiles`), planos de delivery (`deliveryPlans`) e curvas de 60 dias. |
| [`src/lib/forecast.ts`](src/lib/forecast.ts) | Funções de resumo estatístico da curva (`summarize`: menor saldo, data crítica, dias negativos e probabilidade estimada de saldo negativo no vale via distribuição normal sobre o IC 95%) e classificação de status (`positive`, `attention`, `risk`). |
| [`src/lib/ledger.ts`](src/lib/ledger.ts) | **Motor reativo de caixa**: calcula quando cada lançamento manual (`Pix`, `Dinheiro`, `Débito`, `Crédito à vista`, `Crédito parcelado`, `Delivery (app)` ou `Boleto` futuro) efetivamente entra ou sai do caixa (`entryArrivals`) e recalcula em tempo real o saldo atual, o histórico recente e os 60 dias da previsão (`applyLedger`). |
| [`src/lib/receivables.ts`](src/lib/receivables.ts) | Regras de prazos e taxas por meio de pagamento (`paymentTerms`, incluindo repasse semanal `D+7` ou mensal `D+30` do Delivery) e cálculo de vendas retidas na semana (`pendingFromWeek`). |
| [`src/lib/simulations.ts`](src/lib/simulations.ts) | Modelos matemáticos dos simuladores de **Desconto no Pix** (migração exponencial com retornos decrescentes, economia de MDR e limite de 20% da margem) e **Limite de Parcelas no Cartão** (ganho de liquidez em `D+30` vs. perda estimada de vendas). |
| [`src/lib/customBusiness.ts`](src/lib/customBusiness.ts) | Construtor do negócio personalizado (`buildCustomBusiness`) criado no Onboarding ou editado no Perfil, escalando saldo inicial, vendas diárias, custos diários, incerteza (`sigma`) e faturamento mensal conforme os valores informados pelo usuário. |
| [`src/components/Onboarding.tsx`](src/components/Onboarding.tsx) | Fluxo de boas-vindas em 3 passos: (1) Apresentação da Preflux; (2) Dados do negócio com preenchimento rápido (*Padaria da Ana*, *Boteco da Vila*, *Ateliê Sol*), saldo hoje e vendas/mês; (3) Conexão simulada de fontes (*Maquininha*, *Open Finance*, *Planilha CSV* com carga simulada e download de modelo) ou cadastro de compromissos fixos. |
| [`src/components/AppScreens.tsx`](src/components/AppScreens.tsx) | Telas operacionais: `DashboardScreen` (aba `Início`), `SalesScreen` (aba `Vendas` com gráfico diário interativo e produtos escalados por período) e `CashScreen` (aba `Caixa diário` com filtro `Todos/Entradas/Saídas`, novo lançamento, baixa/estorno de contas e exclusão de lançamentos manuais). |
| [`src/components/PrefluxHome.tsx`](src/components/PrefluxHome.tsx) | Tela principal da aba `Previsão`: seletor de horizonte (`30 dias` / `60 dias`), gráfico principal, cartão de situação com `DiagnosisBadge`, motivos do cenário, sugestão principal, lista comparativa das 5 medidas, simuladores Pix/Parcelas e acordeão metodológico. |
| [`src/components/ForecastChart.tsx`](src/components/ForecastChart.tsx) | Gráfico SVG de linha + área de incerteza (IC 95%) + linha tracejada de cenário simulado + pílula automática do dia mais apertado (`Dia crítico · dd/mm` / `Mais apertado · dd/mm`) + inspeção por toque/mouse/teclado. |
| [`src/components/OptionDetail.tsx`](src/components/OptionDetail.tsx) | Tela de detalhe de cada uma das 5 medidas: justificativa de recomendação/bloqueio, campanhas de produto (ou trava de proteção de margem), dimensionamento de antecipação parcial (bruto, taxa ~2%, líquido), gráfico comparativo Antes vs. Depois (`30d` / `60d`), botão para projetar a medida no gráfico principal e checklist de decisão. |
| [`src/components/ProfileScreen.tsx`](src/components/ProfileScreen.tsx) | Tela de `Perfil e conexões`: edição inline do negócio, gerenciamento interativo de conexões simuladas (*Maquininha A*, *Banco · Open Finance*, *App de Delivery*, *Planilha CSV*), exportação real da previsão em `.csv`, restauração dos dados da sessão e retorno ao Onboarding. |
| [`src/components/ui.tsx`](src/components/ui.tsx) | Componentes compartilhados de interface: `Card`, `Eyebrow`, `SectionTitle`, `StatusBadge`, `DiagnosisBadge` (diagnóstico de causa-raiz), `SyntheticFooter` (aviso ético padronizado), `ReasonGlyph` e `OptionGlyph`. |
| [`tests/engine.test.ts`](tests/engine.test.ts) | Suíte automatizada de testes unitários do motor financeiro (executada via `pnpm test`). |

---

## 3. O que Foi Implementado e Verificado Nesta Sessão

### 3.1. Polimento do Prompt 4 (Visual, Explicabilidade e Acessibilidade AA)
- **Pílula do dia mais apertado no gráfico (`ForecastChart.tsx`)**: quando o usuário não está inspecionando um ponto específico, o gráfico exibe uma etiqueta discreta apontando para o vale (`Dia crítico · dd/mm` se negativo, ou `Mais apertado · dd/mm` se positivo).
- **Marcador na curva simulada e tooltip completo (`ForecastChart.tsx`)**: ao inspecionar qualquer dia com simulação ativa, um ponto laranja acompanha a linha tracejada e o cabeçalho detalha `Caminho central`, `Faixa provável (de R$ min a R$ máx)` e `Com o ajuste`.
- **Selo de Diagnóstico de Causa-Raiz (`DiagnosisBadge` em `ui.tsx`, `AppScreens.tsx` e `PrefluxHome.tsx`)**: explicita visualmente se o cenário decorre de **Descasamento de prazo (timing)**, **Pressão de margem e saídas concentradas**, **Caixa saudável e estoque já pago** ou **Pouco histórico (incerteza ampliada)**.
- **Acessibilidade em Status de Contas (`StatusPill` em `AppScreens.tsx`)**: todas as pílulas de vencimento (`Atrasada`, `Vence hoje`, `A vencer`, `Paga`) combinam ícone semântico + cor + borda de contraste.
- **Rodapé Ético Unificado (`SyntheticFooter` em `ui.tsx`)**: presente no final de todas as telas (`Início`, `Vendas`, `Caixa diário`, `Previsão`, `Detalhe da medida` e `Perfil`).
- **Créditos Completos**: `Rhédy Marques · Christian Hugo Cavalcante dos Santos · Otávio Martinez · Matheus Oliveira` no rodapé externo e na tela de Perfil.

### 3.2. Novas Melhorias de Produto e Motor Implementadas
1. **Onboarding Escalável por Porte (`Onboarding.tsx` + `customBusiness.ts`)**:
   - Adicionados campos de `Saldo hoje (R$)` e `Vendas / mês (R$)` no Passo 2, mais 3 presets rápidos (*Padaria da Ana*, *Boteco da Vila*, *Ateliê Sol*).
   - `buildCustomBusiness` escala toda a série de 60 dias, transações, vendas diárias e incerteza proporcionalmente aos valores informados.
   - Passo 3 permite carregar uma planilha CSV simulada em 1 clique ou baixar o arquivo `modelo-planilha-preflux.csv`.
2. **Delivery (app) no Motor do Caixa Diário (`ledger.ts` + `AppScreens.tsx`)**:
   - Incluído `"Delivery (app)"` como forma de pagamento nas entradas manuais, respeitando o prazo de repasse (`D+7` semanal no café ou `D+30` mensal no bar) e descontando a taxa do aplicativo na previsão.
3. **Aba `Vendas` Interativa (`AppScreens.tsx`)**:
   - Colunas do gráfico `"Vendas por dia"` são clicáveis/focáveis e mostram a data, o valor em R$ e o nº de vendas do dia selecionado; eixo X no modo `30 dias` exibe datas de referência.
   - Lista `"Produtos mais vendidos"` escala quantidades e valores conforme o período selecionado (`Hoje`, `7 dias`, `30 dias`).
4. **Filtros e Ação de Desfazer no `Caixa diário` (`AppScreens.tsx` + `App.tsx`)**:
   - Filtro rápido de movimentações (`Todos`, `Entradas`, `Saídas`).
   - Botão para excluir lançamentos/contas manuais e botão `"Desfazer pagamento"` em contas marcadas como pagas.
5. **Projeção de Qualquer Medida no Gráfico Principal (`OptionDetail.tsx` + `PrefluxHome.tsx`)**:
   - Alternador `30d` / `60d` dentro do detalhe da medida.
   - Botão `"Projetar esta medida no gráfico principal (com faixa de incerteza)"` que aplica o efeito da medida sobre a curva principal da aba `Previsão`.
   - Quadro com *Valor bruto*, *Taxa est. (~2%)* e *Líquido hoje* na medida de antecipação parcial.
6. **Tela de Perfil 100% Funcional e Persistência (`ProfileScreen.tsx` + `App.tsx`)**:
   - Edição inline do negócio, toggles interativos para conectar *Banco · Open Finance*, *App de Delivery* e *Planilha CSV*, exportação real de `.csv` de 60 dias, limpeza/restauração de dados e persistência em `localStorage`.
### 3.3. Importação Real de CSV, Plano Combinado e Explicabilidade Analítica
1. **Parser e Upload Real de Planilhas CSV (`csvParser.ts`, `Onboarding.tsx`, `ProfileScreen.tsx`)**:
   - Desenvolvido parser client-side sem dependências (`FileReader`), compatível com delimitadores `,`, `;` e `\t`, além de formato monetário brasileiro (`R$ 1.250,50`) e datas `YYYY-MM-DD` ou `DD/MM/YYYY`.
   - No **Onboarding (Passo 3)** e no **Perfil**, o usuário pode selecionar um arquivo `.csv` real do seu computador, carregar a planilha de exemplo em 1 clique ou baixar o modelo CSV.
   - O aplicativo calcula faturamento mensal estimado a partir das entradas e popula automaticamente as contas a pagar (`bills`) do negócio.
2. **Plano de Ação Combinado — Múltiplas Medidas Simultâneas (`PrefluxHome.tsx`, `OptionDetail.tsx`, `App.tsx`)**:
   - O lojista pode projetar mais de uma medida simultaneamente na curva principal da aba `Previsão` (através do botão `+ Projetar` na lista de opções ou no detalhe da medida).
   - O gráfico projeta a soma aditiva dos deltas de cada medida sobre a linha central e a faixa de incerteza, acompanhado por um painel explicativo do plano combinado exibindo o impacto antes vs. depois no menor saldo e aviso comemorativo caso o caixa evite saldo negativo.
3. **Explicabilidade Metodológica e Ponte Analítica (`PrefluxHome.tsx`)**:
   - Acordeão `"Como calculamos esta demonstração"` expandido com explicabilidade técnica:
     - Métricas do modelo `RandomForestRegressor` treinado em `rhedymarques/antecipa-inovathon` (no holdout de 60 dias: Mercado Bom Preço MAE R$ 464,85 vs. R$ 1.057,75 [-56,1%], Bar do Léo MAE R$ 558,96 vs. R$ 805,95 [-30,6%] e Linha & Cor MAE R$ 823,40 vs. R$ 1.165,79 [-29,4%], além de floresta setorial de 18 negócios para o Café Primeiro Passo).
     - Geração da faixa de 95% via 2.000 trajetórias estocásticas de Monte Carlo heterocedásticas.
     - Fundamentação da inteligência de causa-raiz (*Descasamento de prazo* vs. *Pressão de margem*) e dimensionamento responsável da antecipação parcial.
4. **Expansão da Suíte de Testes Automatizados (`tests/engine.test.ts`)**:
   - Adicionados testes para o parser client-side de CSV (delimitadores, valores monetários e contas a pagar) e para a aditividade exata do plano combinado de medidas, totalizando **9 testes unitários automatizados** com 100% de aprovação.

---

## 4. Como Visualizar e Verificar o Projeto

### 4.1. Como Visualizar o Aplicativo
1. **Arquivo único offline (recomendado)**: basta abrir [`preflux_app.html`](preflux_app.html) em qualquer navegador moderno com duplo clique. Ele contém CSS, JS e favicon embutidos e não depende de nenhum servidor ou conexão de rede.
2. **Servidor local**: no computador do desenvolvedor, execute `pnpm install` e `pnpm dev`. O Vite disponibilizará `http://localhost:5173`.
3. **GitHub Pages (web pública)**: acesse **Settings → Pages → Source: GitHub Actions** e acione o workflow `.github/workflows/deploy-pages.yml` na aba **Actions**.

### 4.2. Suíte de Verificação Automatizada
Todos os comandos abaixo devem passar com código de saída `0`:

```bash
pnpm typecheck      # Verifica tipos TypeScript (tsc --noEmit)
pnpm test           # Executa os 9 testes automatizados em tests/engine.test.ts (npx --yes esbuild + node --test)
pnpm build          # Compila o bundle de produção em dist/ via Vite 8 (base: './')
pnpm build:single   # Executa vite build + scripts/build-single.mjs gerando preflux_app.html
```

O repositório também inclui [`.github/workflows/ci.yml`](.github/workflows/ci.yml) para rodar typecheck, testes e build automaticamente a cada push ou PR no GitHub Actions.

---

## 5. O Que Continua Pendente / Backlog Sugerido para o Próximo Agente

O escopo central do aplicativo, polimento do Prompt 4, motor financeiro, testes e as 3 oportunidades técnicas anteriores foram **100% implementados e verificados**. Caso a equipe queira continuar refinando para etapas futuras além do protótipo:

1. **Deploy em Produção (GitHub Pages / Vercel)**:
   - Acionar o workflow manual `.github/workflows/deploy-pages.yml` caso a visibilidade do repositório seja alterada ou haja plano pago do GitHub.
2. **Exportação de Relatório Executivo em PDF**:
   - Gerar um resumo executivo formatado para impressão/PDF do diagnóstico e do plano combinado escolhido para apresentar a contadores ou gerentes de banco.
3. **Execução do Plano de MVP Público ([`PLANO_MVP.md`](PLANO_MVP.md) — Versão 2.1)**:
   - O repositório agora conta com o documento estratégico e técnico completo ([`PLANO_MVP.md`](PLANO_MVP.md)) detalhando a transição para o SaaS público (arquitetura FastAPI + PostgreSQL/Supabase com RLS, ingestão `.ofx`/`.csv` e calendário FEBRABAN, *Cold-Start* em 3 estágios e **Arquitetura Híbrida de IA com *Data Flywheel*** evoluindo de API externa para IA própria interna).


