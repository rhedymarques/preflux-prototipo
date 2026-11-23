# Handoff Técnico Completo — `preflux-prototipo`

> **Última atualização:** Seção 3.15 — mescla do caixa sem depender do relógio do aparelho e sem recalcular a previsão, e formas de pagamento medidas na planilha importada.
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
| [`src/components/Onboarding.tsx`](src/components/Onboarding.tsx) | Fluxo de boas-vindas em 5 passos: (1) Apresentação da Preflux; (2) Dados do negócio com preenchimento rápido (*Padaria da Ana*, *Boteco da Vila*, *Ateliê Sol*), saldo hoje e vendas/mês; (3) Conexão simulada de fontes (*Maquininha*, *Open Finance*, *Planilha CSV* com carga simulada e download de modelo); (4) Cadastro de compromissos fixos; (5) Resumo e entrada na previsão. |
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
- **Créditos**: `Rhédy Marques · Otávio Martinez`, projeto da disciplina de Empreendedorismo, no rodapé externo, na barra lateral, no Perfil e no relatório PDF (seção 3.20). A apresentação no UFSCar Labs, com a equipe completa, fica para depois.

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

### 3.4. Implementação Real do MVP (Fases 1 e 2 + Camada de IA / Data Flywheel)
1. **Backend Multi-Tenant em FastAPI (`backend/`)**:
   - [`backend/app.py`](backend/app.py): Servidor REST FastAPI com autenticação sem senha (OTP de 6 dígitos via `/api/auth/request-code` e `/api/auth/verify-code`), gestão multi-empresa (`/api/company`), importação `.OFX` (`/api/import/ofx`) e `.CSV` (`/api/import/csv`), lançamentos do caixa (`/api/ledger/entries` e `/api/ledger/paid`) e captura de decisões para o *Data Flywheel* (`/api/outcomes`).
   - [`backend/db.py`](backend/db.py) & [`backend/schema_postgres_supabase.sql`](backend/schema_postgres_supabase.sql): Banco SQLite local automático com isolamento estrito por `company_id`/`owner_user_id` + script DDL completo para PostgreSQL 16 com políticas **Row Level Security (RLS)** prontas para o Supabase.
   - [`backend/calendar_br.py`](backend/calendar_br.py) & [`src/lib/brazilCalendar.ts`](src/lib/brazilCalendar.ts): Calendário Bancário FEBRABAN (feriados nacionais fixos e móveis 2025–2027, deslocamento para o próximo dia útil bancário e cálculo do 5º dia útil) + Templates Fiscais Brasileiros de 1 clique (**Simples Nacional** e **MEI**).
   - [`backend/parsers.py`](backend/parsers.py) & [`src/lib/ofxParser.ts`](src/lib/ofxParser.ts): Parser Universal de extratos `.OFX` (lê `<LEDGERBAL><BALAMT>` e `<STMTTRN>`, higieniza CPFs/CNPJs conforme LGPD Zero-PII e detecta liquidações de maquininhas `CIELO`, `REDE`, `STONE`, `IFOOD` para evitar dupla contagem).
   - [`backend/engine.py`](backend/engine.py): Motor preditivo de 60 dias com *Cold-Start* em 3 estágios, trava de segurança do modo *"Somente Vendas"* vs. *"Caixa Completo"*, e orquestrador híbrido de recomendações.
2. **PWA, Copiloto IA de WhatsApp e *Data Flywheel* no Frontend**:
   - Configuração PWA ([`public/manifest.webmanifest`](public/manifest.webmanifest), [`public/sw.js`](public/sw.js) e registro no [`index.html`](index.html)).
   - Em [`src/components/OptionDetail.tsx`](src/components/OptionDetail.tsx): geração de mensagens prontas para WhatsApp (renegociação com fornecedor ou campanha Pix) com cópia em 1 clique + botão de registro de decisão no *Data Flywheel* (`action_outcomes`).
   - Em [`src/components/ProfileScreen.tsx`](src/components/ProfileScreen.tsx): login sem senha por código de 6 dígitos, importação `.OFX`/`.CSV` e configuração de percentual de agenda de cartão já antecipada/gravada.

### 3.5. Implementação das Fases 3 e 4 do MVP (Motor Walk-Forward + 2.000 Monte Carlo, Copiloto LLM Zero-PII/RAG, Alertas Matinais WhatsApp, Aferição D+15 e Relatório Executivo PDF)
1. **Motor Preditivo Walk-Forward + 2.000 Trajetórias de Monte Carlo (`backend/forecasting.py`)**:
   - Constrói série histórica diária de 120 dias a partir do extrato observado (`history_daily` alimentada por `.OFX`/`.CSV`) ou prior setorial calibrado via Empirical Bayes.
   - Extrai 17 variáveis (dia da semana, dia útil bancário FEBRABAN, pico de liquidação pós-feriado/fim de semana, harmônicos do dia do mês, lags `t-1`, `t-7`, `t-14` e janelas móveis de 7 e 28 dias).
   - Executa validação Walk-Forward em holdout temporal (`RandomForestRegressor` de 100 árvores quando `scikit-learn` está instalado ou `NumpyBaggedRegressor` de 100 estimadores em NumPy puro como fallback) comparando o MAE contra o baseline de média móvel de 28 dias.
   - Simula **2.000 trajetórias estocásticas de Monte Carlo** via bootstrap dos resíduos empíricos escalados pelo estágio de *Cold-Start*, gerando os percentis `P2.5` (`lower`), `P50` (`central`) e `P97.5` (`upper`) e a probabilidade exata de saldo negativo no vale (`probNegativeAtMin`).
2. **Conector HTTP Real para Gemini 2.5 Flash / GPT-4o-mini + RAG Setorial (`backend/ai_client.py`)**:
   - Monta payload estritamente **Zero-PII** (`build_zero_pii_prompt_payload`), omitindo razão social, CNPJ e contatos, usando o marcador `{{NEGOCIO}}` e hidratando localmente após o retorno.
   - Realiza chamada HTTP real com timeout de 3 segundos para Gemini 2.5 Flash (`GEMINI_API_KEY`) ou OpenAI GPT-4o-mini (`OPENAI_API_KEY`) com validação rígida de JSON Schema (`validate_and_hydrate_copilot_response`).
   - Impõe **Trava Determinística de Segurança**: quando `marginLocked = True` (causa `'margem'` ou modo `'sales_only'`), rejeita qualquer resposta da LLM que tente sugerir `'promocao'` ou `'antecipar'` e faz fallback imediato para o motor determinístico enriquecido pelo RAG setorial (`segment_outcome_stats`).
3. **Alertas Matinais Proativos de WhatsApp e Aferição D+15 do *Data Flywheel* (`backend/alerts.py` & `backend/jobs.py`)**:
   - Endpoint `POST /api/alerts/morning-digest` e CLI `python3 -m backend.jobs morning-digest`: varrem empresas ativas, projetam os próximos 15 dias, detectam risco de vale negativo (`min_15 < 0` ou `P(negativo) >= 35%`), deduplicam envios diários na tabela `alert_log` e disparam via `WHATSAPP_API_URL` (ou registram em modo `dry_run` local).
   - Endpoint `POST /api/outcomes/measure` e CLI `python3 -m backend.jobs measure-outcomes`: avaliam decisões `'committed'` há 15+ dias cujo saldo bancário foi atualizado pós-D+15, classificando em `'measured_success'` ou `'measured_neutral'` e alimentando `GET /api/outcomes/stats`.
4. **Relatório Executivo de Caixa em PDF de 1 Página (`src/lib/report.ts`)**:
   - Gera documento A4 autocontido de 1 página com gráfico vetorial SVG inline (curva central, banda IC 95% e curva do Plano Combinado), diagnóstico de causa-raiz, indicadores de 30d/60d, tabela comparativa das 5 opções e aviso de transparência de dados sintéticos.
   - Integrado com botões de exportação direta (`printExecutivePdfReport`) em [`src/components/PrefluxHome.tsx`](src/components/PrefluxHome.tsx) e [`src/components/ProfileScreen.tsx`](src/components/ProfileScreen.tsx).

### 3.6. Layout de Aplicativo Desktop Completo (Modo Desktop / Tela Cheia)
1. **Navegação Lateral Fixa e Topbar Executiva (`src/components/DesktopLayout.tsx`)**:
   - Sidebar com marca Preflux, selo "MVP Ativo / Local", seletor interativo de empresas com saldo em tempo real, navegação primária com badges de alertas/boletos vencidos e botões rápidos: `＋ Novo Lançamento` e `📄 Relatório PDF Executivo`.
   - Topbar com breadcrumb dinâmico por tela, pílula de saúde do caixa (`business.status`), alternador rápido `📱 Ver no Celular`, sino de notificações com popover dropdown e atalho de perfil.
2. **Grades Responsivas Multi-Coluna em Todas as Telas (`AppScreens.tsx`, `PrefluxHome.tsx`, `OptionDetail.tsx`, `ProfileScreen.tsx`)**:
   - **Início/Dashboard**: grid de 3 colunas (Saldo Hoje, Olhar à Frente e Ações Rápidas) + 2 colunas (Compromissos e Ciclo Financeiro/Prazos).
   - **Vendas**: 2 colunas (Gráfico diário + Prazos/adquirentes e produtos).
   - **Caixa diário**: grid 12 colunas (7 colunas para lista de transações com filtros e 5 colunas para contas a pagar com badges e estorno).
   - **Previsão**: gráfico SVG com largura dinâmica (`ForecastChart`) que se expande automaticamente de 800px a 1200px + grid 12 colunas (7 colunas para diagnóstico, motivos, sugestão e opções; 5 colunas para simuladores de Pix e Parcelamento em tempo real).
   - **Detalhe da Medida**: 2 colunas (Racional e passos à esquerda; Comparativo visual, Script de WhatsApp e Flywheel D+15 à direita).
   - **Perfil**: 2 colunas (Dados do negócio e conexões à esquerda; OTP, privacidade, exportação CSV e sobre à direita). Modais de lançamento e confirmação centralizados na tela em desktop.
3. **Alternância Suave e Detecção Automática (`App.tsx`)**:
   - Viewport `>= 1024px` inicia automaticamente em **Modo Desktop**.
   - Preferência salva em `localStorage` (`preflux-view-mode`).
   - Botão de alternância presente tanto na sidebar/topbar do Desktop quanto na moldura do smartphone e no `BrandPanel`.

### 3.7. Ergonomia do Modo Desktop e Atalhos de Teclado
Sessão motivada pelo uso do app em computador por um avaliador externo. Tudo abaixo foi verificado em navegador (Chromium) a 1280×720, 1366×768 e 1920×1080.

1. **Atalhos de teclado globais ([`src/lib/hotkeys.ts`](src/lib/hotkeys.ts) + `App.tsx`)**:
   - `N` novo lançamento · `V` registrar venda · `C` registrar conta a pagar · `1`–`4` Início / Previsão / Vendas / Caixa · `H` alterna 30/60 dias (na Previsão) · `P` relatório PDF · `,` Perfil · `?` painel de atalhos · `Esc` fecha janela, menu, aviso ou volta do detalhe da medida.
   - No Caixa diário: `←` `→` trocam o dia e `T` volta para hoje (`AppScreens.tsx`).
   - Os atalhos são ignorados com Ctrl/Cmd/Alt, enquanto o foco está em campo de texto/seleção, durante o onboarding e com uma janela modal aberta. `resolveHotkey` e `isTypingTarget` são funções puras cobertas por teste.
   - A barra lateral mostra as teclas (`N`, `P`, `?`) e abre o painel "Atalhos de teclado".
2. **Gráfico de previsão (`ForecastChart.tsx`)**:
   - **Correção**: o rótulo negativo do eixo Y ("−R$ 10 mil") tinha o sinal cortado pela margem esquerda e era lido como positivo. Margem ampliada (62px compacto / 78px largo).
   - Nova prop `expand`: a partir de 720px de largura o gráfico principal cresce (300–420px de altura), usa textos de 12px e marcações semanais no eixo X. Os gráficos pequenos dos simuladores não mudam.
   - Removido o rótulo "R$ 0" duplicado à direita, que sobrepunha o fim da curva.
3. **Caixa diário no desktop (`AppScreens.tsx`)**:
   - Contas a pagar viram **tabela densa** a partir de `xl` (vencimento, conta + situação, valor, ação "Pagar"/"Desfazer"/excluir) com total em aberto no cabeçalho e no rodapé. Abaixo de `xl` e no celular permanece a lista em cartões.
   - Proporção das colunas invertida para 5/7 (movimentações / contas), totais do dia maiores e botões flutuantes "+" ocultos no desktop (a barra lateral já tem "Novo Lançamento").
   - **Correção**: ao voltar para a aba Caixa depois de usar qualquer atalho de lançamento, a janela "Novo lançamento" reabria sozinha (o pedido `cashOpenRequest` nunca era consumido). Agora `onOpenHandled` zera o pedido.
   - Janela "Novo lançamento" fecha com `Esc` e com clique fora.
4. **Shell desktop (`DesktopLayout.tsx`, `App.tsx`, `index.css`)**:
   - **Correção**: trocar de aba não voltava a rolagem ao topo no desktop (o `scrollRef` só existe na moldura de celular). Agora usa `window.scrollTo`; a restauração de rolagem ao voltar do detalhe da medida também funciona.
   - **Correção**: o fundo escurecido das janelas modais cobria só a coluna de conteúdo (transform residual da animação `.view-in`), deixando barra lateral e topo clicáveis. Resolvido com `animation-fill-mode: backwards` em `.pf-desktop .view-in`.
   - **Correção**: as variantes `md:`/`lg:`/`xl:` foram redefinidas em `index.css` (`@custom-variant`) para **não** valerem dentro de `.pf-phone`. Antes, o "Modo Celular" aberto em monitor largo herdava as grades de desktop espremidas em 390px.
   - Títulos da barra superior encurtados e sem quebra de linha a 1366px; menu de empresas e aviso de notificação fecham com clique fora (e o menu com `Esc`); âncoras (`#previsao`, `#sugestao`) com `scroll-margin-top` para não ficarem sob a barra fixa.
5. **Convenções criadas** (manter ao evoluir): classe `.pf-desktop` na raiz do `DesktopLayout` e `.pf-phone` no `<main>` da moldura de celular; qualquer nova janela modal deve usar `role="dialog"` (é assim que os atalhos globais sabem que devem ficar inativos).

### 3.8. Pendências da Sessão 3.7 Resolvidas (Motor do Servidor no Gráfico, Caixa por Período e Atalhos Restantes)
Verificado em navegador (Chromium, 1366×768) com o backend FastAPI local ativo e login OTP real.

1. **Curva do motor do servidor no gráfico (`apiClient.ts`, `customBusiness.ts`, `App.tsx`, `PrefluxHome.tsx`)**:
   - Com a API ativa **e** sessão real (login OTP no Perfil), a curva de 60 dias do negócio personalizado ("Meu negócio") passa a vir de `GET /api/company → mvpForecast.forecast` (Walk-Forward + 2.000 trajetórias de Monte Carlo). `parseServerForecast` normaliza a resposta e `isUsableForecast` exige 60 pontos a partir de `START_DATE` com `lower ≤ central ≤ upper`; qualquer falha volta para a série sintética local.
   - `buildCustomBusiness(profile, server?)` recebe a curva, então status, motivos e medida sugerida são derivados dela. `applyLedger` continua deslocando a curva com os lançamentos locais (regra do estado derivado único preservada).
   - `Business.forecastSource` guarda os metadados do modelo; a aba Previsão mostra uma nota verde "Curva calculada pelo motor do servidor" com modelo, MAE vs. baseline, nº de trajetórias e origem do histórico.
   - A curva é recarregada ao alterar o perfil e ao entrar/sair da sessão (evento `SESSION_CHANGED_EVENT`).
2. **Caixa diário no desktop (`AppScreens.tsx`)**: seletor de período (`Dia` / `7 dias` / `14 dias`, terminando no dia selecionado), busca sem distinção de acentos por descrição/categoria/forma de pagamento e ordenação (mais recentes, maior ou menor valor). Totais e título acompanham o período.
3. **Previsão no desktop (`PrefluxHome.tsx`)**: quando o gráfico principal sai da tela com uma simulação/projeção ativa, um resumo fixo mostra o menor saldo antes → depois e o botão "Ver no gráfico ↑".
4. **Atalhos adicionais**: `/` foca a busca do Caixa (Esc limpa/sai); `Alt+E` / `Alt+S` alternam Entrada/Saída na janela de lançamento. `Ctrl+P` segue sendo do navegador (o PDF fica em `P`).
5. **Transparência**: a barra lateral exibe "Dados sintéticos · hoje = 15/09/2026".
6. **Documentação**: docstring de `backend/forecasting.py` corrigido (o baseline é a média móvel de 28 dias, como no código); onboarding descrito com seus 5 passos reais.

### 3.9. Unificação das Premissas dos Dois Motores (Série Local × Motor do Servidor)
Problema encontrado na seção 3.8: para o mesmo perfil, a série local e o servidor divergiam muito (preset *Padaria da Ana*: menor saldo −R$ 17.931 local vs. +R$ 1.659 no servidor). Os dois erravam em direções opostas.

1. **Causas**:
   - *Servidor*: `daily_sales_ratio` × sazonalidade semanal projetava até ~16% mais vendas que o faturamento mensal informado; no modo "somente vendas" o custo era zero (saldo subia o faturamento inteiro); e o histórico sintético somava um custo extra oculto (`dom_effect`) de ~3% dos custos.
   - *Local*: `dailyCost` do negócio-modelo já embute despesas fixas; ao somar as contas cadastradas no onboarding, havia **dupla contagem**.
2. **Fonte única de premissas**: [`shared/segment_priors.json`](shared/segment_priors.json) (margem bruta, sobra típica, participação de cartão, sazonalidade, dispersão), lida por `backend/engine.py` e por [`src/lib/segmentPriors.ts`](src/lib/segmentPriors.ts). São premissas **sintéticas** de segmento, não benchmarks de mercado.
3. **Regra de custos idêntica nos dois lados** (`resolve_cost_structure` / `resolveCostStructure`):
   - vendas normalizadas para que 30,4 dias somem o faturamento informado;
   - custo variável = (1 − margem bruta) das vendas;
   - despesa fixa típica do segmento = margem bruta − sobra típica. As contas cadastradas **substituem** essa estimativa e passam a cair no vencimento; só o que falta para o típico segue diluído por dia. Sem dupla contagem e sem salto ao cadastrar a primeira conta. Contas acima do típico aumentam o custo total.
4. **Modo "somente vendas" no servidor**: a curva passa a usar a despesa típica do segmento em vez de custo zero. `coverageMode = "sales_only"` e a trava `marginLocked` continuam iguais.
5. **Faixa de incerteza local** calibrada (fator 0,16 sobre `sigmaRatio`) para ter a largura que o Monte Carlo do servidor produz.
6. **Resultado medido** (12 perfis: 4 segmentos × contas em 0%, 25% e 40% do faturamento; e os 3 presets do onboarding em navegador com a API local): saldo final de 60 dias a ~1–3% do faturamento do período entre os dois motores; larguras de faixa equivalentes. Presets: *Padaria da Ana* menor saldo R$ 2.513 (local) vs. R$ 542 (servidor), mesma data; *Boteco da Vila* fim R$ 18.306 vs. R$ 18.712; *Ateliê Sol* fim R$ 33.466 vs. R$ 32.649.
7. **Calendário bancário na série local** (`SeriesParams.bankingCalendar`, só no negócio personalizado): boletos que vencem em fim de semana/feriado saem no próximo dia útil e a parte de cartão das vendas só é liquidada em dia útil — como o servidor já fazia. `scheduledOccurrences(..., shiftToBusinessDay)` aplica o mesmo deslocamento às contas a pagar, então a data mostrada no Caixa é a mesma em que a curva desconta (e "marcar como paga" continua zerando a saída no dia certo).
8. **Ruído do histórico sintético recentrado no servidor** (`build_operating_history_series`): a média amostral do ruído dos dias sem extrato virava lucro/prejuízo fictício projetado por 60 dias, diferente para cada empresa (a semente depende do nome). Agora o ruído é recentrado em zero.
9. **Diferença residual conhecida**: o servidor mistura a previsão do modelo (peso 0,25 a 0,80 conforme o histórico) com o fluxo estrutural; a série local é só estrutural. Sobra ~1–2% do faturamento de 60 dias entre os dois. Em margem muito estreita com contas grandes isso ainda pode mudar o sinal do menor saldo (Mercado com contas em 25% do faturamento: R$ 5.348 local vs. −R$ 4.105 no servidor).
10. **Não afetado**: os 4 negócios de demonstração (`seriesConfig` em `mockData.ts`) continuam com suas curvas calibradas à mão. Testes de paridade: `test_cost_structure_shared_priors_and_calibration` (backend) e "Premissas compartilhadas…" (frontend) esperam os mesmos números.

### 3.10. Data Real no Negócio Personalizado ("Meu negócio")
Decisões tomadas sem o dono do produto presente (padrões conservadores, fáceis de rever):
**(a)** o saldo informado passa a ter data; **(b)** sem extrato, ele só avança pelos lançamentos e baixas registrados — nenhum fluxo previsto é somado ao saldo; **(c)** saldo com 7+ dias gera um aviso pedindo atualização.

1. **"Hoje" por negócio**: `Business.today` (ausente nas demonstrações) e o helper `businessToday()` em `mockData.ts` substituem a constante global nos pontos de uso. As 4 demonstrações continuam em `START_DATE = 2026-09-15`; "Meu negócio" usa `localISODate()` (data local do dispositivo). `App.tsx` reconfere a data a cada minuto e ao voltar para a aba, para cobrir a virada do dia.
2. **Saldo datado**: `CustomProfile.balanceDate`, carimbado no onboarding e sempre que o saldo é alterado no Perfil (`withBalanceDate`). Perfis antigos sem a data valem como "informado hoje".
3. **Motor (`ledger.ts`, `customBusiness.ts`, `mockData.ts`)**:
   - `generateSeries(params, today)`, `makeOperationalData({ today, balanceDate })`, `dayIndex(iso, today)` e `payableStatus(due, today)` recebem a data.
   - Lançamentos e baixas com data **anterior** a `balanceDate` não mexem no saldo (já estão nele); parcelas e repasses que caem depois continuam contando.
   - Contas da agenda vencidas entre `balanceDate` e hoje aparecem como **atrasadas** (antes eram dadas como pagas) e seguem a convenção das demonstrações: a previsão já considera a saída e o saldo de hoje só cai quando a conta é baixada. A baixa continua valendo nos dias seguintes.
4. **Servidor**: `GET /api/company?baseDate=YYYY-MM-DD` projeta a partir da data do cliente (aceita só 2025–2027, janela do calendário bancário; fora disso usa a referência). `isUsableForecast(points, today)` rejeita curva de outra data.
5. **Interface**: a barra lateral mostra "Data real · hoje = DD/MM/AAAA" no negócio personalizado e "Dados sintéticos · hoje = 15/09/2026" nas demonstrações; `StaleBalanceNotice` (Início e Previsão) avisa quando o saldo tem 7+ dias; Caixa, novo lançamento e baixas usam a data do negócio.
6. **Histórico simulado sinalizado**: `SimulatedHistoryNotice` (Vendas e Caixa diário) avisa, no negócio personalizado, que vendas, produtos e movimentações do histórico são exemplos simulados a partir do faturamento informado — só saldo, contas e lançamentos `manual` são do usuário. Essas movimentações de exemplo não entram no saldo.
7. **Verificado em navegador** com a API local: onboarding → gráfico começa em 11/11/2026 (data do ambiente), Caixa em "Hoje, 11 de novembro", lançamento novo datado de hoje, curva do servidor na mesma data; com `balanceDate` 10 dias atrás aparecem o aviso e as contas de 05/11 e 10/11 como atrasadas; Bar do Léo inalterado.

### 3.11. Paridade Exata dos Motores, Datas Reais no Backend, Caixa Sincronizado e Extrato Importado
Fecha as pendências deixadas pelas seções 3.9 e 3.10. Verificado com testes de paridade nos dois lados e em navegador (Chromium, 1366×768) com a API FastAPI local e login OTP real.

1. **Paridade exata da curva central (`shared/segment_priors.json`, `engine.py`, `forecasting.py`, `segmentPriors.ts`, `customBusiness.ts`, `mockData.ts`)**:
   - O arquivo compartilhado passou a conter também o peso de cada dia da semana (`weekday`), o fator de início de mês (`monthStartDip`), os planos de delivery e a janela de contas vencidas. Os dois motores usam a mesma sazonalidade e a mesma normalização (`baseDailySales` / `resolve_cost_structure`).
   - **Peso do modelo proporcional ao extrato real**: `ml_weight = peso do estágio × min(1, dias observados / 90)`. Sem extrato, o "histórico" é gerado pelas próprias premissas e o modelo não traz informação: peso 0 e a curva central é o fluxo estrutural. `model.observedDays` e `model.mlWeight` vão na resposta e aparecem na nota sob o gráfico.
   - Série local do negócio personalizado: linha central **sem ruído aleatório** (a incerteza fica só na faixa) e sem arredondar as bases diárias.
   - **Convenção do dia zero** igual nos dois lados: hoje parte do saldo conhecido, descontando só as contas que vencem hoje; o fluxo operacional previsto começa amanhã.
   - Resultado: nos 12 perfis de comparação (4 segmentos × contas em 0%, 25% e 40%) a curva central é **idêntica** nos dois motores, inclusive no Mercado com contas grandes (R$ 2.098 dos dois lados; antes R$ 5.348 vs. −R$ 4.105).
   - Testes de paridade com os mesmos valores-fixos nos dois lados: `test_structural_parity_with_frontend` / "Paridade com o motor do servidor".
2. **Calendário e datas no backend (`calendar_br.py`, `brazilCalendar.ts`, `app.py`, `alerts.py`, `jobs.py`)**:
   - Feriados móveis calculados pela Páscoa (`movable_holidays` / `movableHolidaysISO`), para qualquer ano. A tabela 2025–2027 e o limite de `baseDate` a essa janela foram removidos.
   - `current_reference_date()`: data corrente no fuso de Brasília; `PREFLUX_REFERENCE_DATE=YYYY-MM-DD` fixa a data. Rotas sem `baseDate` e o `morning-digest` usam essa data (antes, 15/09/2026). CLI: `python3 -m backend.jobs morning-digest --date=YYYY-MM-DD`.
   - `generate_mvp_forecast` chamado sem data continua em `DEMO_REFERENCE_DATE` (15/09/2026), para testes determinísticos.
   - Contas com rótulo "5º dia útil" caem no 5º dia útil de cada mês **nos dois lados** (`effectiveDueDate` / `bill_due_date`); antes o app usava um dia fixo calculado para setembro de 2026.
3. **Caixa no servidor com as regras do app (`engine.py`, `db.py`, `app.py`, `apiClient.ts`, `App.tsx`)**:
   - `companies.balance_date` (com migração automática no SQLite e coluna no schema Postgres): o servidor guarda a data do saldo; mudar só o saldo carimba a data corrente.
   - `generate_mvp_forecast` aplica lançamentos (`entry_arrivals`, mesmos prazos de `entryArrivals`), baixas por ocorrência (`custom-<slug>-<data>`, mesmo id do app) e contas vencidas desde a data do saldo — até `overdueLookbackDays` = 90 dias (eram 14) nos dois lados.
   - `apply_ledger=False` / `GET /api/company?ledger=exclude` devolve a curva-base: é o que o app pede, porque ele aplica o próprio caixa por cima (sem contar duas vezes).
   - `PUT /api/ledger` recebe o caixa manual completo e substitui o do servidor. O app envia a cada alteração (com atraso de 0,8 s) e, ao entrar, adota o caixa do servidor se o dispositivo estiver vazio. Só "Meu negócio" é sincronizado.
   - Teste de paridade do caixa com cenário de 9 lançamentos, 3 baixas e contas vencidas: `test_ledger_semantics_mirror_app` / "Paridade do caixa com o servidor" — 60 pontos e saldo de hoje idênticos.
4. **Extrato importado chega ao modelo e ao Caixa (`ofxParser.ts`, `csvParser.ts`, `parsers.py`, `customBusiness.ts`, `AppScreens.tsx`)**:
   - Antes o app importava só no navegador e o servidor nunca recebia dados reais (peso do modelo sempre 0 na prática).
   - Os parsers do app devolvem `dailyHistory` (totais diários) e `transactions` (linhas). O perfil guarda os dois; **só os totais diários** seguem para o servidor (`PUT /api/company` → `dailyHistory`, substituindo a importação anterior). As linhas e o arquivo não saem do dispositivo.
   - As saídas que viraram contas fixas ficam fora do histórico operacional nos dois lados (`aggregateDailyHistory` / `_daily_history_without_bills`): a previsão já as desconta no vencimento.
   - No Caixa de "Meu negócio", as linhas importadas substituem as movimentações de exemplo, com aviso, período de 30 dias e navegação até 90 dias atrás. Elas não alteram saldo nem curva (o saldo informado já as contém).
5. **Defeito antigo corrigido (`AppScreens.tsx`, `App.tsx`)**: o botão de excluir na lista de movimentações cortava o final do identificador e não excluía nada desde o commit `6c3824f`, embora o aviso "Lançamento removido" aparecesse. Agora exclui, remove a baixa associada e não anuncia o que não fez.

### 3.12. Margem Informada pelo Lojista, Mescla do Caixa entre Dispositivos, Reclassificação do Histórico e Vendas Reais
Fecha as pendências da seção 3.11. Verificado com testes nos dois lados e em navegador (Chromium, 1366×768), inclusive com dois contextos de navegador logados na mesma conta.

1. **Margem e despesas fixas informadas (`segmentPriors.ts`, `engine.py`, `customBusiness.ts`, `ProfileScreen.tsx`, `db.py`)**:
   - `CustomProfile.grossMarginPct` (2–95%) substitui a margem bruta do segmento no custo variável; `fixedCostsComplete` faz a previsão não estimar despesas fixas além das contas cadastradas. A despesa fixa típica continua sendo a do segmento quando não declarada completa.
   - Margem efetiva ≤ 28% bloqueia promoção no app e trava o diagnóstico de margem no servidor.
   - Campos no formulário do Perfil (com a margem típica do segmento como referência), colunas `gross_margin_pct` e `fixed_costs_complete` no SQLite (migração automática) e no schema Postgres; `null` limpa a margem e volta à premissa do segmento.
   - Paridade: `test_merchant_margin_and_fixed_costs_overrides` / "Margem e despesas fixas informadas pelo lojista".
2. **Mescla do caixa entre dispositivos (`POST /api/ledger/merge`, `merge_company_ledger`, `src/lib/ledgerSync.ts`, `App.tsx`)**:
   - Substitui o "último a gravar vence". Lançamentos: união por id; exclusões ficam em `ledger_tombstones` e nunca voltam. Baixas: por conta, vale a ação mais recente (`PaidRecord.markedAt` contra o instante em que a baixa foi desfeita).
   - O app guarda em `preflux-ledger-pending` o que excluiu/desfez desde a última mescla, envia junto com o caixa e adota o resultado. Mescla a cada alteração (0,8 s), ao entrar, a cada minuto e ao voltar para a aba. Se o usuário alterar o caixa durante a mescla, o resultado é descartado e a próxima mescla resolve.
   - `PUT /api/ledger` (substituição) continua existindo, mas o app não o usa mais. `DELETE /api/company` também apaga os registros de exclusão.
   - Testes: `test_ledger_merge_between_two_devices` e "Mescla do caixa entre dispositivos". Em navegador: lançamentos de dois aparelhos se somam, a exclusão feita em um some do outro e a mescla periódica traz o lançamento do outro aparelho sem interação.
3. **Histórico importado reclassificado pelas contas atuais (`customBusiness.ts`, `ofxParser.ts`, `csvParser.ts`, `apiClient.ts`)**:
   - Cada linha de `dailyHistory` guarda `rawOutflow` e `billOutflows` (saídas de cada conta identificada); o perfil guarda `importedBillKeys` (conta → chave).
   - `dailyHistoryForBills` recalcula o que vai ao servidor: as saídas de uma conta importada só ficam fora do histórico operacional enquanto ela continuar cadastrada. Remover ou zerar a conta no assistente devolve essas saídas ao dia a dia.
4. **Aba Vendas com vendas reais (`importedDailySales`, `AppScreens.tsx`)**:
   - Com planilha importada contendo linhas de venda (categoria ou descrição com "vend") em ao menos 3 dias dos últimos 30, "vendas por dia" e os KPIs passam a usar esses dados, com aviso. Entradas de extrato bancário ficam de fora (são recebimentos).
   - KPIs só comparam com o período anterior quando ele está completo nos dados reais; caso contrário mostram "sem período anterior" (antes, a simulação inventava uma referência de −6%).

### 3.13. Backtest com Dados Reais, Segurança Mínima do Login e Textos Honestos sobre Precisão
Motivada por uma revisão crítica do projeto para o demo day: a precisão da previsão nunca tinha sido medida em dados reais, e o app apresentava números medidos em séries sintéticas como se fossem precisão.

1. **Backtest (`backend/backtest.py`, `pnpm backtest`)**:
   - `python3 -m backend.backtest --file extrato.ofx --segment "Bar e restaurante" [--json saida.json] [--min-history 60] [--step 7]` (aceita `.ofx` e `.csv`, os mesmos parsers do servidor).
   - Rolling origin: a cada `step` dias, a previsão é refeita só com o histórico anterior à data de corte e comparada com a variação real do saldo em 7, 15 e 30 dias. Comparação com "média de 28 dias" e "saldo não muda". Métricas: MAE, WAPE e em quantas datas a Preflux errou menos que a média de 28 dias. O relatório avisa explicitamente os horizontes em que a Preflux não ganhou.
   - Sem vazamento do futuro: as contas detectadas no arquivo inteiro não são usadas (as saídas entram como despesa do dia, modo "somente vendas"). Isso é um piso para a Preflux, não um teto.
   - Teste `test_backtest_metrics_and_no_future_leakage`: métricas conferíveis à mão numa série constante e verificação de que nenhuma previsão viu o próprio dia de corte.
   - Num arquivo de transações **gerado** (200 dias, sazonalidade semanal, aluguel e fornecedor mensais): Preflux R$ 3.094 / 3.780 / 3.567 de erro em 7/15/30 dias contra R$ 4.435 / 5.908 / 2.142 da média de 28 dias. Não é resultado de negócio real; serve para mostrar o formato e que a ferramenta reporta derrotas.
2. **Segurança mínima (`db.py`, `app.py`, `apiClient.ts`)**:
   - Código de login: no máximo 5 tentativas por código (na 5ª errada ele é descartado), 30 s entre pedidos para o mesmo contato (HTTP 429), comparação em tempo constante. Coluna `issued_at`/`attempts` com migração automática.
   - `PREFLUX_ENV=production`: o servidor não sobe sem `PREFLUX_AUTH_SECRET` próprio, `PREFLUX_CORS_ORIGINS`, `WHATSAPP_API_URL` e `PREFLUX_CRON_SECRET`; o código vai por WhatsApp (`deliver_login_code`) e nunca aparece na resposta nem no console.
   - CORS: no desenvolvimento, só localhost (5173/4173) e o arquivo aberto do disco (origem `null`); nunca `*`. Sem cookies (`allow_credentials=False`): o app usa `Authorization: Bearer`.
   - O app só gera código local quando o servidor está inacessível; recusas do servidor (429, 502) aparecem para o usuário. Antes, qualquer erro caía no modo local e parecia login feito.
3. **Textos que não afirmam precisão não medida**:
   - Acordeão "Como calculamos esta demonstração": o item 1 deixa de citar o "−56,1% de erro" como resultado e explica que os testes foram em séries sintéticas e que a medição em negócios reais é a próxima etapa.
   - Nota do modelo na Previsão: o erro do teste só aparece quando os dias de teste são todos do extrato real, com a ressalva de que mede o acerto dia a dia, não o saldo em 30/60 dias.
   - Rodapé do relatório PDF: descreve o motor de fato usado (demonstração sintética, premissas do negócio, ou modelo com N dias de extrato) em vez de "Random Forest" para tudo.
   - `GUIA_DO_GRUPO.md`: o roteiro do pitch orienta a não apresentar o "−56,1%" como precisão e ganhou a seção "Medindo o acerto com extratos reais".

### 3.14. Nível do Fluxo pelo Extrato, Relatório de Premissas, Login por E-mail e Exclusão Completa de Dados
Trabalho feito sem o dono do produto presente; nada foi mesclado na `main`.

1. **Motor: nível do fluxo calibrado pelo extrato e mistura consistente (`forecasting.py`)**:
   - O backtest mostrou que, mesmo com 200 dias de extrato, a parte estrutural da previsão seguia a sobra típica do segmento. Com 28+ dias de extrato, `observed_level_shift` passa a corrigir o nível do fluxo estrutural pelo movimento líquido médio observado (o formato continua o das premissas); peso cheio com 60 dias. O componente do modelo recebe a mesma correção de nível, porque o histórico de treino corta saídas altas e o fazia aprender um gasto menor que o real.
   - **Defeito antigo corrigido**: fim de semana usava só o fluxo estrutural (que retém o cartão para o dia útil) e dia útil usava sobretudo o modelo (que não sabe da retenção) — a parte retida sumia. Num histórico estável de +R$ 500/dia a curva subia R$ 354/dia; agora sobe ~R$ 494/dia. Teste `test_observed_statement_sets_flow_level`.
   - `model.levelCalibration` na resposta traz a correção por dia e seus componentes.
   - Sem extrato (ou com menos de 28 dias) nada muda: a paridade com o app continua exata.
   - **Avaliação em 8 cenários gerados** (`scripts/avaliar_cenarios.py`, dados GERADOS): erro relativo à média de 28 dias 3,57 → 1,01 (1,00 = empate); a Preflux passa a vencer em 17 de 24 combinações de cenário × horizonte (antes 11). Uma tentativa intermediária (corrigir só o modelo, antes de corrigir a mistura) piorou o resultado e foi desfeita. Os ajustes pararam aqui para não afinar o motor ao próprio gerador.
   - No arquivo de exemplo de 200 dias, a Preflux ganha em 7 e 15 dias e ainda **perde em 30 dias** (R$ 3.334 contra R$ 2.142).
2. **Relatório de premissas no backtest (`observed_priors`, `format_priors`)**: para o extrato analisado, mostra sobra, dispersão diária, início de mês, entradas via maquininha (no `.ofx`) e peso de cada dia da semana, lado a lado com `shared/segment_priors.json`. Margem bruta não é mensurável num extrato. Teste `test_backtest_observed_priors_report`.
3. **Código de login por e-mail (`deliver_login_code`)**: contato com "@" recebe por SMTP (`PREFLUX_SMTP_HOST`, `PREFLUX_SMTP_PORT` = 587, `PREFLUX_SMTP_USER`, `PREFLUX_SMTP_PASSWORD`, `PREFLUX_SMTP_FROM`, `PREFLUX_SMTP_STARTTLS`); os demais, por WhatsApp. Em produção basta um dos dois canais; canal ausente para o tipo de contato vira 422.
4. **Dados pessoais (`src/lib/lgpd.ts`, `DELETE /api/account`)**:
   - "Apagar meus dados" (Perfil) agora apaga a conta no servidor (usuário e, em cascata, empresas, contas, lançamentos, baixas, histórico importado, decisões, alertas, sessões e códigos pendentes) e todas as chaves `preflux-*` do navegador (exceto a preferência de modo de exibição). Antes só limpava o estado da tela; sessão, decisões e tudo o que foi sincronizado ficavam. Se o servidor não responder, apaga o local e avisa que o servidor ainda tem os dados.
   - Planilhas `.csv` passam a mascarar CPF e CNPJ de terceiros nas linhas e nas contas, como o `.ofx` já fazia (`sanitizeLgpdDescription` movida para `src/lib/lgpd.ts`).
   - Testes: `test_delete_account_removes_everything` e "LGPD: planilha importada mascara CPF/CNPJ". Em navegador: após apagar, o token antigo recebe 401 e não sobra sessão nem perfil no navegador.

### 3.15. Mescla sem Depender do Relógio, Mescla sem Recalcular a Previsão e Formas de Pagamento Medidas
Fecha as pendências de código da seção 3.14. As que sobraram dependem de dados do piloto (ver seção 5).

1. **Desempate da mescla pelo servidor (`merge_company_ledger`, `ledgerSync.ts`)**:
   - Antes, "pagar" × "desfazer" era decidido por `markedAt`/`at` vindos do relógio do aparelho: um celular com a hora errada fazia uma ação antiga vencer uma nova. Agora o servidor carimba cada ação ao receber, com um valor estritamente crescente por empresa (`max(agora, maior carimbo + 1)`), imune também a um relógio do servidor que volte atrás. Os campos antigos continuam aceitos e são ignorados.
   - Como o app reenvia o caixa inteiro a cada mescla, era preciso distinguir "baixa feita agora" de "reenvio do estado conhecido" — senão o reenvio ressuscitaria o que outro aparelho desfez. `PendingLedgerOps.newlyPaid` guarda as baixas feitas neste aparelho desde a última mescla, e só elas revertem um "desfazer" (limpando o registro de exclusão). `normalizePending` lê o formato anterior sem quebrar.
   - **Trade-off assumido**: um aparelho offline que sincroniza depois vence quem agiu enquanto isso. Com os envios acontecendo menos de um segundo após cada ação, a ordem de chegada é a ordem real.
   - Verificado em navegador com dois aparelhos, um deles com o relógio 3 dias atrasado: ele desfaz a baixa e a ação vale; a baixa seguinte do outro aparelho também.
2. **A mescla não recalcula mais a previsão**: `POST /api/ledger/merge` só devolve `mvpForecast` com `?forecast=include`. O app aplica o caixa mesclado sobre a curva-base que já tem e nunca usava esse campo, mas o servidor gastava ~0,4 s de CPU por mescla — e a mescla roda a cada alteração do caixa, a cada minuto e em todos os aparelhos abertos. Confirmado em navegador: 34 mesclas, nenhuma com previsão.
3. **Formas de pagamento medidas na planilha (`src/lib/paymentMix.ts`)**:
   - `observedPaymentMix` lê a forma de pagamento das linhas de venda importadas (texto livre: "Crédito 3x", "cartao de debito", "iFood"…). Exige 7+ dias e 80%+ do valor com forma reconhecida; abaixo disso mantém a estimativa do segmento. "Cartão" sem dizer qual **não** é classificado, porque débito e crédito têm prazos muito diferentes. Entradas de extrato bancário ficam de fora.
   - As participações medidas alimentam "Como seus clientes pagam", "Venda não é saldo na hora" (`paymentTerms` recebe `observedShares`) e os parâmetros do simulador de desconto no Pix (`simulationFromMix`), para a tela não ter duas verdades.
   - O cartão diz de onde vieram os números: "Medido na sua planilha: N dias, com a forma de pagamento reconhecida em X% do valor" ou "Participações típicas do segmento. Importe uma planilha…".
   - Verificado em navegador: antes da importação, Pix 40% (segmento); depois, Pix 43% medido em 14 dias com 100% de cobertura, e "vender hoje não é receber hoje" muda de R$ 1.617 para R$ 853.


### 3.16. Varredura de Bugs (QA Completo em Navegador e na API)
Teste de ponta a ponta com Playwright em todas as telas e na API. Os quatro negócios de exemplo e um negócio próprio foram testados em 1366, 1920 e 1024 px, iPhone 13, tablet 768 e na moldura de celular. O roteiro passou por assistente, lançamentos de todas as formas de pagamento, contas futuras, pagar/desfazer/excluir, filtros, busca, período, Perfil, CSV, OFX, PDF, login e sincronização. A cada tela o roteiro procurou erros/avisos do React, textos "NaN/undefined/Infinity", rolagem horizontal e botões aninhados. Achados e correções:

1. **Botão dentro de botão em "Opções para comparar" (`PrefluxHome.tsx`)**: o cartão inteiro era um `<button>` com o botão "Ver" dentro (HTML inválido, aviso do React, e o leitor de tela anunciava tudo junto). Agora o cartão é um `<div>`: o título é o botão principal, esticado sobre o cartão com `after:absolute after:inset-0`, e "Ver" fica por cima (`relative z-10`). Clique, foco e ordem de Tab conferidos.
2. **Saldo negativo virava positivo (`format.ts`, `Onboarding.tsx`, `ProfileScreen.tsx`)**: o campo de saldo do assistente apagava o sinal de menos, e salvar *qualquer* edição do Perfil (até só o nome) trocava -R$ 2.500 por +R$ 2.500. Para quem está no cheque especial, o público principal, a previsão mostrava folga onde havia aperto. Novo `parseSignedBRL` aceita "-", "−" e "(…)". `parseBRL` continua sem sinal para vendas, contas e lançamentos.
3. **Aviso de impacto sem informação (`App.tsx` `showImpact`)**: um lançamento no crédito (D+30) mostrava "Menor saldo previsto: R$ X → R$ X", com os dois valores iguais. Agora o aviso mostra o primeiro número que mudou: menor saldo, depois saldo de hoje, depois saldo no fim do horizonte. Se nada mudar, diz "Fora do horizonte de 60 dias".
4. **API aceitava dados impossíveis, e uma data inválida derrubava o app (`backend/app.py`, `apiClient.ts`)**: antes eram aceitos faturamento negativo, conta no dia 0 ou 40, `balanceDate: "ontem"`, segmento inexistente, percentual comprometido de 500%, parcelas 0 ou 1000 e lançamento com `date: "abc"`. Esse último, ao voltar na sincronização, quebrava a tela com `RangeError: Invalid time value`. Agora o pydantic recusa esses valores com 422: limites de valor (até R$ 10 bi), dia 1–31, segmento/tempo/regime em listas fechadas, datas AAAA-MM-DD reais, tamanhos máximos de texto, até 50 contas e 1–24 parcelas. Saldo negativo continua aceito. No app, `isISODate` descarta lançamentos e baixas com data inválida em vez de quebrar.

Verificado: roteiros de navegador sem problemas após as correções. Um roteiro de login confirmou no servidor o saldo -1.234,56, a margem 41,5%, "contas = todas as despesas" e os totais do OFX, sem nenhuma requisição recusada. A API de QA devolve 422 em todos os casos inválidos e nunca 500. `preflux_app.html` abre por `file://` sem erros. Testes novos: `parseSignedBRL`, datas inválidas na sincronização e validação dos modelos da API, incluindo payloads válidos do app.

Não eram bugs (registrado para o próximo agente não repetir): o PDF abre por um iframe de impressão, não em nova aba; as grades de 3 colunas dentro da moldura de celular são intencionais (cartões pequenos).

### 3.17. Pronto para o Piloto Real pelo Arquivo Único (`preflux_app.html`)
Objetivo: entregar o arquivo a um primeiro lojista real, que vai usar no computador, sem servidor e sem login.

1. **Rodapé de transparência conforme a origem dos números (`ui.tsx` `DataOriginContext`, `App.tsx`)**: nos exemplos o texto continua "Demonstração com dados sintéticos…". Em "Meu negócio" passa a dizer "Previsão estimada com os números que você informou, não é garantia. Os negócios de exemplo usam dados sintéticos. Nenhuma ação financeira é executada ou contratada." O rodapé segue em todas as abas, e a regra do AGENTS.md foi atualizada. Mesma distinção no detalhe das opções ("Limites dos ajustes") e no aviso do Relatório PDF. O "Sobre" do Perfil explica os dois casos.
2. **Backup e restauração (`src/lib/backup.ts`, cartão "Backup" no Perfil)**: sem login, os dados ficam só no `localStorage`. "Salvar backup" baixa `preflux-backup-<negócio>-AAAA-MM-DD.json` com o perfil, os lançamentos, as contas pagas, as aferições e o estado do onboarding. Não leva o token de login nem as pendências de sincronização. O cartão mostra a data do último backup (`preflux-last-backup`). "Restaurar backup" confere o arquivo (app, versão, cada valor em JSON válido e do tipo certo, chaves desconhecidas ignoradas), mostra um resumo (nome, data, nº de lançamentos e contas) e só grava após "Restaurar agora". Depois recarrega a página.
3. **Primeira tela e faixa de exemplo**: os botões do primeiro passo eram "Começar" e "Já tenho conta (entrar na demonstração)". Agora são "Cadastrar meu negócio" e "Ver exemplos fictícios primeiro" (ou "Revisar meu negócio" e "Cancelar" quando já existe um). Em qualquer aba de um negócio de exemplo aparece a faixa `DemoNotice`: "Exemplo fictício…", com "Cadastrar meu negócio" ou "Voltar para <nome>".
4. **Bug achado no caminho: "Restaurar" apagava o negócio real.** O botão da barra lateral (e "Restaurar início" na moldura de celular), com um clique e sem confirmação, apagava "Meu negócio" e todo o caixa dele. Agora se chama "Restaurar exemplos", só aparece quando há lançamentos nos negócios de exemplo e só limpa esses lançamentos. Apagar tudo continua em "Apagar meus dados" (Perfil, com confirmação).

Verificado no `preflux_app.html` aberto por `file://` (Chromium):
- Primeira tela com os botões novos; faixa em todas as abas dos exemplos e ausente em "Meu negócio".
- Rodapés nos dois casos.
- Backup baixado sem token; arquivo errado recusado. Em outro navegador "limpo", o backup restaura nome, saldo negativo e lançamentos.
- "Restaurar exemplos" preserva o negócio próprio.
- Dados persistem ao reabrir o arquivo e ao abrir uma versão nova com outro nome.
- Varredura das 4 abas, detalhe de opção e Perfil (desktop e iPhone, exemplo e negócio próprio) sem avisos do React nem textos quebrados.
- Novo teste automatizado do backup.

Limites do piloto pelo arquivo (dizer ao lojista):
- Um computador e um navegador (Chrome ou Edge); no celular, abrir um HTML recebido por mensagem é instável.
- Sem login nem sincronização, sem alertas por WhatsApp nem assistente com IA.
- Backup semanal manual.

5. **Moldura de celular no monitor com cabeçalhos espremidos (`index.css`, `PrefluxHome.tsx`)**: a moldura já ignorava `md:/lg:/xl:`, mas não `sm:` (≥ 640 px da *janela*). Dentro dela, os cabeçalhos de Início e Previsão (`sm:flex-row`) ficavam lado a lado em 390 px. Um nome longo como "… Beach Club" jogava o cartão do negócio para fora da tela, e o seletor 30/60 dias encavalava no PDF. Agora `sm:` também vale só fora da moldura. O botão PDF da Previsão, que era `hidden sm:inline-flex`, fica sempre visível (cabe até em 320 px, sem rolagem lateral). Conferido na moldura: as 4 abas (exemplo e negócio próprio), Perfil/Backup, cadastro e folha de lançamento dentro da moldura. O desktop segue com o cabeçalho em linha.

Resolvido na seção 3.18: forçar o modo desktop numa tela estreita gerava rolagem horizontal.

### 3.18. Diário de Previsões (Acerto Medido no Piloto) e Dois Bugs de Saldo
Objetivo: medir o acerto da previsão com os dados reais do piloto sem planilha manual, a pendência que mais pesa no pitch.

1. **Diário de previsões (`src/lib/forecastLog.ts`, efeito em `App.tsx`, cartão "Acerto da previsão" no Perfil)**:
   - Em cada dia em que o negócio próprio é aberto, guarda um retrato em `preflux-forecast-log`: o saldo do dia, se ele foi **conferido** naquele dia e o previsto (central, mínimo e máximo) para D+7, D+15 e D+30.
   - Conferido = `business.balanceDate === hoje`, ou seja, o lojista digitou o saldo do banco ou importou o extrato no dia. Um dia tem um retrato só, o último estado visto. O diário guarda até 400 dias, mantém a ordem mesmo com relógio que volta e ignora os exemplos (data fixa).
   - `evaluateForecastLog` compara cada previsão com o saldo **conferido** na data prevista. Mostra erro médio em R$, % dentro da faixa e nº de comparações, mais a referência simples "o saldo fica igual ao do dia".
   - Saldos não conferidos ficam de fora. Num teste, uma venda lançada sem as despesas dava um "saldo real" de R$ 9.500 contra R$ 783 previstos: acerto falso.
   - Exporta CSV (`preflux-diario-de-previsoes.csv`) e entra no backup (`BACKUP_KEYS`). O estado fica no App e chega ao Perfil por prop, então a comparação aparece na hora em que o saldo é conferido.
2. **Bug (introduzido na seção 3.17): "Apagar meus dados" não apagava o caixa.** `wipeAllData` chamava `resetAllData`, que passou a preservar "Meu negócio". O navegador era limpo, mas os lançamentos na memória eram gravados de novo. Confirmado na `main`: um lançamento de R$ 350 sobrevivia. Agora `wipeAllData` zera todo o estado (lançamentos, baixas, pendências, perfil, diário).
3. **Bug (antigo): editar o Perfil deslocava o saldo.**
   - O campo "Saldo hoje" mostra o saldo de agora (com os lançamentos desde a data do saldo), mas salvar gravava esse número como saldo-base. Editar só o nome já fazia os lançamentos do dia contarem duas vezes.
   - Digitar o saldo do banco à tarde, com a venda da manhã já dentro dele, dava a venda a mais.
   - Agora, sem tocar no campo, saldo e data ficam como estão.
   - Valor digitado = saldo de agora: `anchorTypedBalance` (`src/lib/balanceAnchor.ts`) desconta o que já foi lançado hoje, medido pelo próprio `applyLedger`, que é linear no saldo-base. Assim o saldo de hoje fica exatamente o digitado. Vale para o Perfil e para o cadastro refeito.
   - A regra do motor (lançamentos do dia do saldo entram por cima, igual ao servidor) não mudou. O App passou a enviar ao servidor o perfil já ancorado; antes o Perfil enviava a versão sem ajuste.
4. **Modo desktop em tela estreita**: abaixo de 768 px a barra lateral fixa (256 px) não cabe. Agora o app usa o layout de celular nessas larguras, sem apagar a preferência salva, e esconde o botão de alternar. O selo "Status do Caixa" só aparece a partir de 1024 px (estourava 15 px em 768).

Verificado:
- Novos testes: diário (retratos, só saldos conferidos, relógio que volta, CSV) e saldo digitado (base ancorada, saldo negativo).
- Navegador com relógio simulado:
  - dia 1 cadastra; dia 8 lança uma venda (sem comparação) e digita R$ 900, e o saldo fica R$ 900, conferido, com a comparação na hora;
  - editar só o nome não muda o saldo nem marca conferido;
  - exemplos não gravam no diário; o diário vai no backup e no CSV.
- "Apagar meus dados" não deixa lançamentos. Backup/restauração e "Restaurar exemplos" continuam corretos.
- Larguras de 1366 a 390 px sem rolagem lateral. Varredura das telas sem avisos.

5. **Data do saldo do extrato (.OFX)** (antes pendente):
   - Importar o extrato definia o saldo pelo `LEDGERBAL`, mas carimbava a data como "hoje", fosse qual fosse a do arquivo. Num extrato de hoje, o que já tinha sido lançado à mão hoje contava duas vezes; num extrato de dias atrás, os lançamentos entre ele e hoje deixavam de contar.
   - Agora o leitor guarda o `<DTASOF>` (`ledgerBalanceDate`, no app e no `backend/parsers.py`). `anchorStatementBalance` (`src/lib/balanceAnchor.ts`) trata o saldo como o fim do dia do extrato:
     - extrato de dias atrás: a data do saldo é o dia seguinte, e os lançamentos dali em diante entram por cima;
     - extrato de hoje, ou sem data: é o saldo de agora, ancorado como um saldo digitado.
   - Vale no Perfil e no cadastro; no cadastro, só se o lojista não alterar o saldo preenchido pelo extrato. O extrato de exemplo embutido é fictício (15/09/2026) e continua valendo como saldo de hoje, para a demonstração não mostrar dois meses de contas vencidas.
   - No servidor, `POST /api/import/ofx` grava `balanceDate` = dia seguinte ao `DTASOF`, limitado a hoje (`_statement_balance_date`). O app não usa esse endpoint: lê o extrato no navegador e sincroniza o perfil.
   - Verificado com relógio em 20/11 e uma venda de R$ 50 lançada:
     - extrato de hoje → saldo exatamente R$ 5.480 do arquivo (base R$ 5.430);
     - extrato de 15/09 → base R$ 5.480 em 16/09 + a venda = R$ 5.530;
     - cadastro com extrato real sem mexer no saldo → 16/09; alterando para 3.000 → hoje;
     - extrato de exemplo → hoje.
   - Testes no app e no servidor.

Pendente:
- O diário só mede o acerto se o lojista conferir o saldo; no piloto, combinar uma conferência semanal.


### 3.19. Teste do Motor e de Todas as Funcionalidades para Entrega do MVP
Teste de estresse do motor local, paridade com o motor do servidor, entradas extremas no servidor e a bateria completa de navegador e API.

**Motor local (`buildCustomBusiness` + `applyLedger`), 41.760 combinações**:
- Combina 5 segmentos × 3 tempos de operação × 8 datas difíceis (31/01, fim de fevereiro, ano bissexto, Sexta-feira Santa, Consciência Negra, véspera de Natal, 31/12, meio de mês) × saldos de −R$ 50 mil a R$ 1 milhão × vendas de R$ 1 mil a R$ 2 milhões × 0, 3 ou 10 contas (dias 29 e 31) × com e sem extrato × margem e regime.
- Conferido: sem exceção, `NaN` ou texto quebrado; curva de 60 dias a partir de hoje; mínimo ≤ central ≤ máximo; saldo de hoje = informado; status coerente com a curva; uma única opção indicada.
- A curva desloca exatamente com o saldo. Pix de hoje soma exatamente; crédito parcelado e boleto entram nas datas certas.

**Paridade com o servidor, 60 perfis aleatórios**: curva central idêntica (diferença máxima R$ 0,00) e diagnóstico idêntico. O motor do servidor responde em 0,43 s em média (0,62 s no máximo), com 2.000 trajetórias.

**Servidor com entradas extremas (96 casos)**: saldo −R$ 1 mi, vendas R$ 3 mi, 50 contas, extrato, lançamentos e datas difíceis. Sem exceção, `NaN` ou faixa fora de ordem; com margem travada, nunca recomenda antecipar nem promoção.

**Corrigido**:
1. **Diagnóstico de margem no negócio próprio.** O app decidia a causa só pelo segmento. Um bar com 15% de margem e caixa negativo recebia o selo "descasamento de prazo" e a sugestão de antecipar recebíveis (2.589 dos 41.760 casos), contrariando a regra do AGENTS.md.
   - Agora `marginShort` (margem bruta ≤ 28% ou saídas fixas > 96% das vendas) é calculado como no servidor (`backend/engine.py`). Bloqueia a promoção, sugere ajustar despesas e explica por que antecipar não resolve.
   - `isMarginShort` (`src/lib/forecast.ts`) é a regra única do selo, do relatório PDF e do registro de resultado. Nos exemplos, sem o campo, continua valendo o perfil do mercado.
2. **Faixa de incerteza local desalinhada com a do servidor.** O app alargava pela antiguidade (1,3 / 1,0 / 0,8) e o servidor pelos dias de histórico (1,45 / 1,12 / 0,90). A mesma previsão ficava até 61% mais larga ou mais estreita ao entrar com login.
   - Agora `coldStartDispersion` usa os estágios do servidor, com a calibração mantida (`BAND_CALIBRATION` 0,142).
   - Largura média app/servidor entre 0,97 e 1,02 em todos os estágios (antes 0,98–1,64).

**Bateria de navegador e API (sem problemas)**:
- 4 exemplos × todas as telas × 1366/1920/1024 px;
- negócio próprio com todas as funções (lançamentos, contas, filtros, busca, Perfil, CSV, OFX, PDF, login e curva do servidor);
- celular, tablet e moldura;
- sincronização com login, sem requisição recusada;
- API com entradas inválidas (todas 422/400/401, nenhuma 500);
- arquivo único: piloto, backup/restauração, diário, saldo digitado, extrato, apagar dados, "Restaurar exemplos";
- moldura e larguras de 1366 a 390 px.

**Limitações conhecidas (não alteradas, para não mudar a modelagem sem dado real)**:
- "Recebíveis comprometidos" é aplicado nos dois motores como retenção proporcional de todas as vendas no cartão, sem teto. Com 50% comprometidos e margem baixa, dobrar as vendas piora o saldo previsto. O correto seria limitar ao saldo da dívida ou à agenda existente; calibrar com o piloto.
- O formato da faixa difere um pouco: a do app é mais estreita nos primeiros dias (0,77× no dia 5) e levemente mais larga no fim (1,08× no dia 59), porque usa raiz do tempo e o servidor usa Monte Carlo. A média coincide.
- Com margem curta e aperto, o app sugere "ajustar despesas" e o servidor costuma sugerir "renegociar com fornecedor". As duas são permitidas pela trava; a tela usa a do app.

### 3.20. Créditos para a Disciplina de Empreendedorismo
A versão para a disciplina de Empreendedorismo credita só **Rhédy Marques e Otávio Martinez**, e não cita mais o UFSCar Labs: rodapé externo (`App.tsx`), barra lateral (`DesktopLayout.tsx`), cartão "Sobre" do Perfil, aviso do relatório PDF (`report.ts`) e seção "Equipe" do README. O teste do relatório passou a conferir "disciplina de Empreendedorismo". Para a apresentação futura no UFSCar Labs, com a equipe completa, basta reverter esses cinco pontos. O `PLANO_MVP.md` é histórico e mantém a equipe original.

---

## 4. Como Visualizar e Verificar o Projeto

### 4.1. Como Visualizar o Aplicativo
1. **Arquivo único offline (recomendado para demonstração rápida)**: basta abrir [`preflux_app.html`](preflux_app.html) em qualquer navegador moderno com duplo clique.
2. **MVP Completo (Frontend + Backend FastAPI)**: execute `pnpm dev:api` (inicia a API FastAPI na porta `8000`) e `pnpm dev` (inicia o Vite).
3. **GitHub Pages (web pública)**: acesse **Settings → Pages → Source: GitHub Actions** e acione o workflow `.github/workflows/deploy-pages.yml` na aba **Actions**.

### 4.2. Suíte de Verificação Automatizada
Todos os comandos abaixo devem passar com código de saída `0`:

```bash
pnpm typecheck      # Verifica tipos TypeScript (tsc --noEmit)
pnpm test           # Executa os 37 testes automatizados do frontend/motor/PDF/atalhos/paridade com o servidor/calendário/importação/mescla/LGPD/formas de pagamento/saldo negativo/datas inválidas/backup/diário de previsões/saldo digitado/saldo do extrato/diagnóstico de margem/faixa de incerteza (tests/engine.test.ts)
pnpm test:api       # Executa os 25 testes automatizados do backend FastAPI (backend/tests/test_mvp_backend.py)
pnpm build          # Compila o bundle de produção em dist/ via Vite 8 (base: './')
pnpm backtest --file extrato.ofx --segment "Bar e restaurante"   # Mede o acerto com dados reais (seção 3.13)
pnpm build:single   # Executa vite build + scripts/build-single.mjs gerando preflux_app.html
```

---

## 5. O Que Continua Pendente / Próximos Passos (Fase 5 — Operação Externa e Piloto)

0. **Pendências em aberto (o que a seção 3.15 não resolveu)**:
   - **Medir o acerto com dados reais** é a única pendência que importa para o pitch: rodar `pnpm backtest` com extratos reais anonimizados de vários negócios do piloto e publicar o resultado. Nos cenários gerados a Preflux ganha da média de 28 dias em 7 e 15 dias e perde em 30; se isso se confirmar, o argumento defensável é o curto prazo, não o horizonte de 60 dias. **Depende de dados que só o piloto traz — não há mais o que fazer em código aqui.**
   - **Recalibrar `shared/segment_priors.json`** com o relatório de premissas do backtest, juntando vários negócios do mesmo segmento. Também depende do piloto.
   - **Produtos mais vendidos** (aba Vendas) continuam estimados: nem extrato nem planilha de caixa trazem itens vendidos; viria de integração com a maquininha ou o PDV.
   - **Extrato bancário (.OFX) não alimenta a aba Vendas**: as entradas do banco são recebimentos (liquidação de maquininha, transferências), não a venda do dia nem a forma como o cliente pagou.
   - **Dados no navegador sem criptografia** (`localStorage`). Há exclusão completa e mascaramento de CPF/CNPJ; criptografia local não foi feita porque, sem uma senha do usuário, a chave ficaria no mesmo navegador.
   - **Mescla do caixa**: um aparelho que fica offline e sincroniza depois faz a ação guardada nele vencer a de quem agiu enquanto isso (trade-off assumido na seção 3.15).
   - Os 4 negócios de demonstração continuam 100% sintéticos locais, em 15/09/2026, e não passam pelo backend.

1. **Configuração de Chaves Reais de Produção (Infraestrutura Externa)**:
   - Executar [`backend/schema_postgres_supabase.sql`](backend/schema_postgres_supabase.sql) em uma instância gerenciada do Supabase e definir as variáveis de ambiente `GEMINI_API_KEY` (ou `OPENAI_API_KEY`), `WHATSAPP_API_URL`, `WHATSAPP_API_TOKEN` e `PREFLUX_CRON_SECRET` no servidor de produção (as integrações HTTP foram validadas com transporte simulado em testes automatizados, pois não há chaves externas neste ambiente).
2. **Piloto Assistido em São Carlos (Fase 5 do `PLANO_MVP.md`)**:
   - Realizar o onboarding de 10 a 15 pequenos comércios reais próximos à UFSCar usando a importação `.OFX` e `.CSV`, acompanhando a retenção semanal e o acúmulo de registros aferidos em D+15 na tabela `action_outcomes`.
