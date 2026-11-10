# Plano Estratégico e Técnico para o MVP Público — Preflux

> **Status:** Versão 2.0 (Revisada e Alinhada ao Documento Executivo da Equipe · UFSCar Labs)  
> **Objetivo:** Transformar o protótipo validado no Inovathon (`rhedymarques/preflux-prototipo` + `rhedymarques/antecipa-inovathon`) em um SaaS financeiro aberto ao público geral para pequenos negócios brasileiros.  
> **Equipe:** Rhédy Marques · Christian Hugo Cavalcante dos Santos · Otávio Martinez · Matheus Oliveira

---

## 1. Visão do Produto e Proposta de Valor

### 1.1. O Problema Real do Pequeno Lojista
Mais de 70% das micro e pequenas empresas no Brasil enfrentam crises severas de liquidez não por falta de vendas, mas por **asfixia e cegueira de fluxo de caixa**:
1. **Descasamento crônico de prazos (*Timing*):** Vendas no crédito parcelado ou aplicativos de delivery entram em `D+7`, `D+14` ou `D+30`, enquanto folha de pagamento (5º dia útil), FGTS (dia 07), aluguel (dia 05–10) e DAS do Simples Nacional (dia 20) vencem concentrados.
2. **Previsão no escuro:** Sistemas ERPs tradicionais e extratos bancários mostram apenas o *passado* (o que já saiu ou entrou), deixando o comerciante sem visibilidade sobre o saldo real dos próximos 30 ou 60 dias.
3. **Decisões tomadas sob desespero:** Quando percebe o furo no próprio dia do vencimento, o lojista recorre ao cheque especial PJ (juros > 130% a.a.), atrasa fornecedores críticos (pagando multa de 2% + mora) ou antecipa 100% da agenda de recebíveis no impulso, queimando margem sem necessidade.

### 1.2. A Solução Preflux (Copiloto Preventivo Independente)
A **Preflux** opera no fluxo **Consulta → Previsão → Diagnóstico → Comparação → Decisão**:
- **Previsão de 30 e 60 dias com IC 95%:** Mostra o caminho central do saldo, o dia mais apertado e a faixa de variação possível.
- **Diagnóstico antes da recomendação:** Separa matematicamente se o aperto decorre de **Descasamento de Prazo (*Timing*)** ou de **Pressão Estrutural de Margem**, bloqueando sugestões de crédito/antecipação ou promoções agressivas quando as saídas superam estruturalmente as entradas.
- **Até 3 caminhos dinâmicos por nível de custo:** Compara medidas operacionais de custo zero, incentivos comerciais calibrados (Pix/promoção de estoque já pago) e antecipação parcial estritamente dimensionada pelo **CET (Custo Efetivo Total)**.
- **Isenção e independência:** A Preflux não é banco nem adquirente; não empurra crédito e trabalha exclusivamente a favor do caixa do lojista.

---

## 2. Arquitetura Técnica do MVP e Custos de Bootstrapping

```mermaid
flowchart TD
    subgraph Client ["Frontend & Canais de Acesso"]
        UI["App Web / PWA Mobile-First (React 19 + TS + Tailwind v4)"]
        WPP["Canal Conversacional & Alertas (WhatsApp)"]
    end

    subgraph Gateway ["API, Segurança & Multi-Tenancy"]
        API["Backend Python 3.12 (FastAPI)"]
        Auth["Supabase Auth (Magic Link + Código WhatsApp)"]
        DB[("PostgreSQL 16 + RLS por company_id")]
    end

    subgraph Ingestion ["Ingestão & Conciliação de Dados Reais"]
        OFX["Parser Universal de Extrato (.OFX)"]
        CSV["Parser de Planilhas (.CSV / Excel) de Vendas e Contas"]
        Manual["Cadastro Rápido + Templates Fiscais (DAS, FGTS, Folha)"]
        Dedup["Motor de Conciliação e Deduplicação (Extrato vs. Maquininha)"]
        OF_API["Fase 2: Agregador Open Finance (Pluggy / Belvo)"]
    end

    subgraph Engine ["Motor Analítico & Inteligência de Decisão"]
        ColdStart["Cold-Start Progressivo (Estágios 0, 1 e 2)"]
        RF["Random Forest Regressor (Walk-Forward 60d)"]
        MC["Simulador de Monte Carlo (2.000 trajetórias nos resíduos)"]
        Calendar["Calendário Bancário FEBRABAN (Dias Úteis e Feriados)"]
        Decision["Motor de Diagnóstico e 3 Caminhos por Nível de Custo"]
    end

    UI --> API
    WPP --> API
    API --> Auth
    API --> DB
    API --> Ingestion
    Ingestion --> Dedup
    Dedup --> DB
    API --> Engine
    Engine --> Calendar
    Engine --> DB
```

### 2.1. Stack Tecnológica Unificada
1. **Frontend (Reaproveitamento direto de `preflux-prototipo`):**
   - **React 19 + TypeScript + Vite 8 + Tailwind CSS v4**, configurado com manifesto e *Service Worker* para instalação como **PWA (Progressive Web App)** no Android e iOS sem depender inicialmente da aprovação das lojas de aplicativos.
2. **Backend e Motor Analítico (Reaproveitamento direto de `antecipa-inovathon`):**
   - **FastAPI (Python 3.12)** executando tanto a API REST quanto os módulos `scikit-learn` (`RandomForestRegressor`), `numpy`/`pandas` e o motor de Monte Carlo no mesmo serviço, eliminando latência de rede e duplicidade de código.
3. **Banco de Dados e Isolamento Multi-Tenant:**
   - **PostgreSQL 16 (Supabase)** com **Row Level Security (RLS)** habilitado em todas as tabelas (`companies`, `users`, `bank_accounts`, `receivables_schedule`, `payables`, `daily_cashflow`, `forecasts`). Nenhum CNPJ consegue ler ou alterar registros de outro.

### 2.2. Orçamento de Infraestrutura Inicial (Bootstrapping Universitário)
Para viabilizar o lançamento pelo grupo sem necessidade de capital de risco imediato, a arquitetura inicial opera com **custo fixo entre R$ 0 e R$ 65/mês** para os primeiros 50 negócios ativos:

| Camada | Provedor Inicial | Limite Gratuito / Custo | Quando Escalar |
| --- | --- | --- | --- |
| **Frontend PWA** | Cloudflare Pages ou Vercel | **R$ 0/mês** (banda ilimitada no Cloudflare) | Acima de 10.000 acessos/dia |
| **Banco + Auth** | Supabase (Free Tier) | **R$ 0/mês** (500 MB PostgreSQL · 50k usuários) | Acima de 500 negócios ativos (Plano Pro US$ 25) |
| **Backend Python + Jobs** | Railway / Fly.io / VPS Hetzner (via *GitHub Student Pack*) | **R$ 0 a R$ 45/mês** (créditos estudantis ou VPS 2 vCPU / 4 GB RAM) | Acima de 200 negócios simultâneos |
| **Domínio `.com.br`** | Registro.br (`preflux.com.br`) | **R$ 40/ano** (~R$ 3,30/mês) | Fixo anual |
| **Agregador Open Finance** | *Desativado no Dia 1* (uso de OFX + CSV gratuitos) | **R$ 0/mês** na fase inicial | Ativar Pluggy/Belvo apenas após ~30 assinantes pagantes cobrirem o custo da API |

---

## 3. Ingestão de Dados Reais, Conciliação e Regras Brasileiras

Dados de pagamentos isolados não descrevem todo o caixa de uma empresa: **extrato passado não contém boletos futuros**, e **relatório de maquininha não contém aluguel nem folha**. O MVP resolve essa lacuna com quatro mecanismos específicos para a realidade brasileira:

### 3.1. Níveis de Cobertura ("Somente Vendas" vs. "Caixa Completo")
- **Modo Parcial (Somente Vendas/Recebíveis):** Se o lojista importar apenas as vendas da maquininha, o sistema projeta as entradas previstas, mas **oculta conclusões sobre saldo final, insolvência ou capital de giro**, solicitando o preenchimento das contas fixas mínimas.
- **Modo Caixa Completo:** Ativado assim que o lojista informa o saldo bancário atual e confirma seus compromissos recorrentes e boletos dos próximos 30 dias.

### 3.2. Importação Universal Sem Burocracia (Dia 1)
1. **Extrato Bancário `.OFX` (2 cliques em qualquer banco PJ):**
   - Compatível com Itaú, Bradesco, Banco do Brasil, Santander, Caixa, Nubank PJ, Banco Inter, Cora, Sicredi, Sicoob, Stone e PagBank.
   - Lê o saldo real final (`LEDGERBAL`) e classifica automaticamente entradas de Pix, TED, liquidações de cartões e saídas recorrentes.
2. **Planilhas `.CSV` / Excel de Maquininhas e Contas:**
   - Evolução do parser já implementado em [`src/lib/csvParser.ts`](src/lib/csvParser.ts), mapeando relatórios de vendas (Cielo, Rede, Stone, Mercado Pago, InfinitePay, iFood) e planilhas próprias do comerciante.
3. **Templates Inteligentes de Obrigações Brasileiras no Onboarding:**
   - Em vez de uma tela em branco, o Passo de Contas sugere com 1 clique os vencimentos reais do calendário brasileiro conforme o regime tributário (MEI ou Simples Nacional):
     - **Dia 05 (ou 5º dia útil):** Folha de pagamento / Pró-labore e Aluguel comercial;
     - **Dia 07:** FGTS Digital / eSocial;
     - **Dia 10 a 15:** Energia elétrica, água, internet e contador;
     - **Dia 20:** DAS (Simples Nacional ou DAS-MEI) e INSS;
     - **Semanais / Quinzenais:** Reposição de fornecedores (bebidas, insumos, mercadorias).

### 3.3. Conciliação e Prevenção de Dupla Contagem
- **Problema:** O lojista vende R$ 1.000 no débito na segunda-feira (registrado na maquininha) e recebe R$ 985 na conta bancária na terça-feira (registrado no extrato `.ofx`).
- **Regra do Motor de Conciliação:** Liquidações identificadas no extrato bancário sob rubricas de adquirentes (`CIELO`, `REDE`, `STONE`, `PAGSEGURO`, `IFOOD`) atualizam o saldo realizado hoje, abatendo automaticamente os recebíveis abertos correspondentes da agenda passada para **jamais contar a mesma venda duas vezes**.

### 3.4. Calendário Bancário FEBRABAN e Agenda de Recebíveis (Gravames)
- **Feriados e Fins de Semana:** Diferente do protótipo estático, o motor em produção aplica a tabela oficial de feriados nacionais/municipais (FEBRABAN). Recebíveis de cartão (`D+1`, `D+30`) e boletos que caem no sábado, domingo ou feriado são deslocados para o **próximo dia útil bancário**, capturando com precisão o *"efeito segunda-feira"* (acúmulo de boletos antes da compensação das vendas de domingo).
- **Recebíveis Livres vs. Gravados:** Caso o lojista já tenha antecipado vendas ou dado recebíveis em garantia (fumaça/trava de agenda nas registradoras CERC/TAG/Nuclea), ele pode marcar o percentual ou período já comprometido para que a Preflux considere apenas a **agenda livre** nas recomendações.

---

## 4. Evolução do Motor Preditivo: Cold-Start em 3 Estágios

No protótipo acadêmico, três negócios possuíam 620 dias sintéticos e o *Café Primeiro Passo* possuía 14 dias apoiados por uma floresta setorial de 18 empresas. No mundo real, novos usuários chegam com **poucos dias de dados**. O MVP operará com um **Pipeline de Maturidade Progressiva**:

| Estágio | Volume de Histórico do Lojista | Estratégia de Modelagem | Faixa de Incerteza (IC 95%) |
| --- | --- | --- | --- |
| **Estágio 0 (Cold-Start)** | **0 a 14 dias** (apenas cadastro no Onboarding) | **Prior Setorial + Curva Sazonal do Ramo:** Utiliza os pesos médios do segmento (Bar/Restaurante, Varejo/Moda, Mercado, Alimentação/Serviços) escalados pelo faturamento mensal informado + contas fixas determinísticas. | **Ampliada (+45% na dispersão)** com selo explícito `Pouco histórico · Incerteza ampliada`. |
| **Estágio 1 (Aquecimento)** | **15 a 89 dias** (1 a 3 extratos `.ofx` ou `.csv` importados) | **Modelo Híbrido (Transfer Learning Setorial + Decomposição Semanal):** Combina a floresta do segmento com os multiplicadores reais de dia da semana (segunda a domingo) e semana do mês observados no extrato do próprio cliente. | **Moderada**, ajustada pela variância real das últimas semanas do negócio. |
| **Estágio 2 (Modelo Próprio)** | **90+ dias** de histórico conciliado | **`RandomForestRegressor` Individual por CNPJ:** Treinado exclusivamente no histórico do negócio (lags 1, 7, 14, 21, 28, médias móveis de 7/14/30 dias, dummies de calendário e quinto dia útil), validado por *walk-forward* nos últimos 30 dias. | **Calibrada empiricamente** via 2.000 trajetórias de **Monte Carlo** reamostrando os resíduos reais fora da amostra (*out-of-sample*) daquele CNPJ. |

### 4.1. Regras Inegociáveis do Motor de Decisão
1. **Separação Estrita entre Cenário-Base e Hipóteses de Ação:**
   - A faixa de Monte Carlo (IC 95%) representa a incerteza do cenário-base. As curvas de medidas simuladas (Pix, parcelas, renegociação, campanhas, plano combinado) são apresentadas como projeções determinísticas parametrizadas, com transparência total sobre as hipóteses de elasticidade e canibalização.
2. **Cálculo de Campanhas sem Dupla Contagem:**
   - Quando o lojista simula uma promoção com estoque já pago, o motor considera apenas o **incremento líquido de vendas**, desconta o abatimento de preço concedido sobre as unidades que já seriam vendidas organicamente (canibalização) e **não lança novamente como saída de caixa o custo do estoque já quitado no passado**.
3. **Três Caminhos Dinâmicos por Nível de Custo:**
   - Para todo aperto de caixa diagnosticado como *Timing*, a interface organiza as respostas em 3 degraus claros:
     1. **Caminho 1 — Custo Zero (Operacional):** Renegociar vencimento com fornecedor para após a entrada dos cartões ou segurar gastos variáveis por 15 dias.
     2. **Caminho 2 — Custo Comercial Moderado (Incentivo de Giro):** Desconto calibrado no Pix (travado em no máximo 20% da margem bruta) ou liquidação de itens parados em estoque.
     3. **Caminho 3 — Custo Financeiro Dimensionado (Liquidez):** Antecipação parcial **apenas do valor líquido necessário para zerar o vale do dia crítico**, exibindo o comparativo direto entre a taxa de antecipação informada pelo lojista (CET mensal) e o custo de atrasar os boletos (multa de 2% + juros de mora).

---

## 5. Roteiro de Implementação em 5 Fases (12 Semanas) e Papéis da Equipe

```mermaid
flowchart LR
    Fase1["Fase 1: Fundação, Auth & DB (Sem. 1-2)"] --> Fase2["Fase 2: OFX, CSV & Calendário (Sem. 3-4)"]
    Fase2 --> Fase3["Fase 3: Motor ML & Cold-Start (Sem. 5-6)"]
    Fase3 --> Fase4["Fase 4: Alertas WhatsApp & PDF (Sem. 7-8)"]
    Fase4 --> Fase5["Fase 5: Piloto em São Carlos & Lançamento (Sem. 9-12)"]
```

### Divisão Sugerida de Frentes (UFSCar Labs)
- **Backend Analítico, Modelos ML/Monte Carlo e Regras Financeiras:** Liderado por **Otávio Martinez** (evoluindo a base analítica de `antecipa-inovathon`).
- **Produto, UX/UI, Frontend PWA e Integração de Fluxos:** Liderado por **Rhédy Marques** (evoluindo `preflux-prototipo`).
- **Ingestão de Dados (OFX/CSV), Conciliação, Validação de Negócio e Testes com Lojistas:** Liderado em conjunto por **Christian Hugo Cavalcante dos Santos** e **Matheus Oliveira**.

### Detalhamento das Entregas por Fase

#### Fase 1 — Fundação, Autenticação e Banco Multi-Tenant (Semanas 1 e 2)
- [ ] Criação do banco PostgreSQL no Supabase com políticas RLS por `company_id`.
- [ ] Autenticação sem senha (*Magic Link* por e-mail e código via WhatsApp).
- [ ] Adaptação do `preflux-prototipo` para consumir estados autenticados via API mantendo o modo demonstração público na landing page para visitantes.
- [ ] Configuração de PWA (`manifest.json` + Service Worker) para instalação na tela inicial do celular.

#### Fase 2 — Ingestão Real (`.OFX` / `.CSV`), Conciliação e Calendário Bancário (Semanas 3 e 4)
- [ ] Endpoint e parser universal de arquivos `.ofx` (bancos tradicionais e digitais PJ).
- [ ] Persistência dos lançamentos importados via `.csv` e deduplicação automática contra liquidações de maquininhas.
- [ ] Inclusão dos templates de obrigações fiscais brasileiras (DAS, FGTS, Folha, Aluguel) e calendário de dias úteis FEBRABAN.
- [ ] Implementação da trava de segurança do modo *"Somente Vendas"* vs. *"Caixa Completo"*.

#### Fase 3 — Motor Preditivo de Produção e Cold-Start (Semanas 5 e 6)
- [ ] Exposição do pipeline Python (`RandomForestRegressor` + Monte Carlo 2.000 cenários) via FastAPI com execução em background (< 2 segundos por negócio).
- [ ] Implementação dos Estágios 0, 1 e 2 de *Cold-Start* conforme o volume de dias importados pelo lojista.
- [ ] Calibração dos 3 caminhos de recomendação com entrada da taxa real da maquininha/banco do cliente.

#### Fase 4 — Engajamento Proativo (WhatsApp) e Relatório Executivo (Semanas 7 e 8)
- [ ] Job matinal diário que verifica se algum negócio entrará em zona de atenção/risco nos próximos 15 dias e envia resumo claro no WhatsApp do lojista.
- [ ] Exportação de **Relatório Executivo de Caixa em PDF** (1 página limpa com gráfico, diagnóstico e plano de ação combinado para enviar ao sócio ou contador).
- [ ] Instrumentação de métricas de produto e acurácia preditiva (comparação entre saldo previsto há 7/15/30 dias e saldo realizado).

#### Fase 5 — Piloto Controlado em São Carlos e Lançamento Público (Semanas 9 a 12)
- [ ] **Semanas 9 e 10 (Beta Fechado Assistido):** Onboarding presencial/remoto com **10 a 15 pequenos negócios reais de São Carlos/SP** (bares, cafeterias, restaurantes e comércio local próximos à UFSCar).
- [ ] Coleta de métricas reais de erro do modelo (MAE/WAPE em dados reais), calibração das elasticidades e ajustes de linguagem na interface.
- [ ] **Semanas 11 e 12 (Abertura Pública):** Lançamento aberto com plano Gratuito e plano Pro.

---

## 6. Métricas de Sucesso do MVP (KPIs)

Para avaliar cientificamente e comercialmente se o MVP atingiu *Product-Market Fit*, serão acompanhados 4 indicadores:

1. **Métrica Estrela Guia (*North Star Metric*):**
   - **Percentual de janelas de aperto identificadas com ≥ 7 dias de antecedência em que o lojista tomou uma decisão preventiva** (evitando cheque especial ou atraso de boleto).
2. **Acurácia do Modelo em Produção (Ciência de Dados):**
   - **WAPE (*Weighted Absolute Percentage Error*) em 15 e 30 dias:** Meta `< 15%` para negócios no Estágio 2 (90+ dias de histórico) e superação consistente do baseline ingênuo (repetir última semana).
   - **Calibração Empírica do IC 95%:** Verificar se entre 90% e 96% dos saldos diários realizados caem efetivamente dentro da faixa sombreada do gráfico.
3. **Ativação e Engajamento (Produto):**
   - **Time-to-Value (TTV):** Tempo entre o cadastro e a primeira previsão de 60 dias gerada com dados reais (meta: `< 5 minutos` via upload de `.ofx` ou `.csv`).
   - **Retenção Semanal (WAU/MAU):** Meta `> 55%` dos lojistas consultando o caixa ou interagindo com o alerta semanal pelo menos 1 vez por semana.
4. **Sustentabilidade Financeira (Negócio):**
   - Conversão de Gratuito para Pro (`> 8%` após 30 dias de uso) e *Payback* de aquisição inferior a 1 mês.

---

## 7. Modelo de Negócio e Sustentabilidade (Freemium B2B)

| Plano | Preço | Público-Alvo | Recursos Incluídos |
| --- | --- | --- | --- |
| **Preflux Essencial (Gratuito)** | **R$ 0** | MEIs e microempresas iniciantes | Previsão de 15 dias, 1 conta bancária, importação via `.ofx`/`.csv` e lançamento manual, diagnóstico de causa-raiz. |
| **Preflux Pro** | **R$ 49/mês** (ou R$ 39/mês no anual) | Bares, restaurantes, lojas e mercados (faturamento até R$ 150k/mês) | Previsão completa de **30 e 60 dias com IC 95%**, simuladores ilimitados, **Plano de Ação Combinado**, alertas semanais no WhatsApp e exportação PDF/CSV. |
| **Preflux Multi / Contábil** | **R$ 89/mês** | Negócios com filiais ou escritórios de contabilidade parceiros | Múltiplos CNPJs, conciliação multi-adquirente, painel comparativo e sincronização automática via Open Finance. |

> **Retorno Imediato (ROI) para o Lojista:**  
> Evitar apenas **2 dias de cheque especial PJ** ou deixar de antecipar R$ 10.000 desnecessariamente (economizando ~R$ 250 a R$ 400 em taxas de MDR/antecipação) já paga **6 a 10 meses** de assinatura do Preflux Pro.

---

## 8. Conformidade Regulatória, Segurança e Ética (LGPD e BCB)

1. **Enquadramento Regulatório (Banco Central do Brasil):**
   - No MVP, a Preflux atua exclusivamente como **provedora de tecnologia e inteligência analítica (SaaS)**, sem movimentar recursos, sem custodiar valores e sem conceder empréstimos em nome próprio — o que **dispensa autorização de funcionamento como SCD/SEP ou Instituição de Pagamento**, permitindo lançamento imediato com baixo custo jurídico.
2. **Privacidade e LGPD (Lei nº 13.709/2018):**
   - **Minimização de dados:** Os extratos `.ofx` e `.csv` têm dados sensíveis de terceiros (como CPF de clientes pagadores de Pix) higienizados/anonimizados no momento da ingestão, armazenando apenas categoria, valor, data e modalidade de pagamento.
   - **Soberania do usuário:** A tela de Perfil mantém em produção os botões de **Exportação integral em CSV** (portabilidade) e **Exclusão definitiva e imediata de todos os dados** (*Right to be Forgotten*).
   - **Criptografia:** Dados em trânsito sob TLS 1.3 e banco criptografado em repouso (AES-256).
