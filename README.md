# Preflux — Protótipo Interativo de Previsão de Caixa

Protótipo acadêmico de alta fidelidade (**projeto da disciplina de Empreendedorismo**, a partir de um conceito do Inovathon) da **Preflux**, startup independente de previsão de fluxo de caixa e apoio à decisão para pequenos negócios brasileiros (bares e restaurantes, lojas de varejo, mercados de bairro e alimentação).

> **Aviso de transparência:** Demonstração com dados sintéticos. Os quatro negócios de exemplo usam uma data de referência fixa (15/09/2026); o negócio criado no onboarding ("Meu negócio") usa a data real do dispositivo, com vendas simuladas a partir do faturamento informado. Nenhuma ação financeira, contratação de crédito, antecipação de recebíveis ou integração bancária real é executada.

---

## Principais Funcionalidades

1. **Onboarding em 5 passos com criação de negócio personalizado (`Meu negócio`)**:
   - Escolha de nome, ramo de atividade, tempo de operação, **saldo hoje (R$)** e **vendas mensais (R$)** (ou preenchimento rápido com exemplos como *Padaria da Ana*, *Boteco da Vila* e *Ateliê Sol*).
   - Simulação de conexão com maquininha, banco via Open Finance, **importação real de planilha CSV do computador** (via parser client-side inteligente), carga de exemplo em 1 clique ou cadastro guiado de contas fixas.
   - Gera uma série de 60 dias escalada ao porte real informado e inclui o alerta de incerteza ampliada quando o negócio tem menos de 6 meses de histórico.

2. **Previsão de Caixa (30 e 60 dias) com Faixa de Incerteza (IC 95%)**:
   - Gráfico SVG interativo (toque, mouse e teclado) com **caminho central**, **variação possível (IC 95%)**, **marcador e pílula do dia mais apertado** e **sobreposição laranja tracejada** de cenários simulados.
   - **Diagnóstico de causa-raiz** explícito nos cartões de situação (*descasamento de prazo* vs. *pressão de margem e saídas concentradas* vs. *caixa saudável* vs. *pouco histórico*).

3. **5 Medidas Comparáveis e Plano de Ação Combinado**:
   - *Antecipar parte dos recebíveis* (com dimensionamento do valor bruto, taxa estimada ~2% a.m. e líquido necessário para cobrir apenas o vale do caixa, além de aviso de independência da Preflux).
   - *Renegociar prazo com fornecedor* (empurrando boletos para depois do repasse das vendas).
   - *Fazer promoção orientada pelo caixa* (combos com estoque já pago ou trava de segurança quando promoção sem margem agravaria o furo).
   - *Segurar gastos variáveis por 15 dias*.
   - *Dar desconto no Pix ou limitar parcelas no cartão*.
   - **Plano Combinado**: permite selecionar 2 ou mais medidas simultâneas diretamente na lista ou no detalhe, projetando a soma aditiva dos deltas no gráfico principal com comparativo de impacto no dia mais crítico e aviso comemorativo caso evite o saldo negativo.

4. **Simuladores Interativos em Tempo Real**:
   - **Desconto no Pix (0% a 5%)**: calcula migração com retornos decrescentes, economia de MDR do cartão, custo líquido por real antecipado e alerta de proteção de margem (> 20% da margem).
   - **Limite de Parcelas no Cartão (1× a 6×)**: compara o ganho de liquidez em D+30 contra a elasticidade de perda de vendas.

5. **Vendas, Recebíveis e Caixa Diário Integrados**:
   - **Vendas**: gráfico diário interativo (1, 7 e 30 dias; com planilha importada, vendas e formas de pagamento reais em vez de estimativas do segmento), divisão por meio de pagamento (*Pix*, *Dinheiro*, *Débito*, *Crédito à vista*, *Crédito parcelado* e *Delivery app* com planos `D+7` semanal ou `D+30` mensal) e produtos mais vendidos escalados pelo período.
   - **Caixa diário**: lançamento de entradas e saídas (incluindo *Delivery (app)* e *Crédito parcelado*), filtro por tipo (*Todos*, *Entradas*, *Saídas*), baixa e estorno de contas a pagar e exclusão de lançamentos manuais — atualizando instantaneamente o saldo e a curva de previsão de 60 dias.

6. **Perfil, Conexões e Privacidade**:
   - Edição rápida dos dados do negócio (nome, ramo, saldo inicial, faturamento mensal, margem bruta e se as contas cadastradas cobrem todas as despesas fixas — sem esses dois, a previsão usa premissas sintéticas do segmento).
   - Simulação de conexões (*Maquininha A*, *Banco · Open Finance*, *App de Delivery* e *Planilha CSV*).
   - Exportação real da previsão de 60 dias em `.csv` e restauração completa dos dados iniciais da demonstração.

7. **Modo Desktop com Atalhos de Teclado**:
   - Em janelas com 1024px ou mais o app abre em tela cheia, com barra lateral, tabela de contas a pagar e gráfico ampliado.
   - Atalhos (fora de campos de texto): `N` novo lançamento · `V` venda · `C` conta a pagar · `1`–`4` Início / Previsão / Vendas / Caixa · `H` alterna 30/60 dias · `←` `→` e `T` navegam os dias no Caixa · `/` busca no Caixa · `Alt+E` / `Alt+S` Entrada/Saída no lançamento · `P` relatório PDF · `,` Perfil · `Esc` fecha janelas · `?` mostra a lista completa.
   - Caixa diário com período (dia, 7 ou 14 dias), busca e ordenação das movimentações.

---

## Como Visualizar o Protótipo

Você pode visualizar e testar o protótipo de 3 maneiras:

### Opção 1 — Sem instalar nada (Arquivo único offline) · **Mais rápido**
1. Baixe o arquivo [`preflux_app.html`](preflux_app.html) que está na raiz deste repositório.
2. Dê um **duplo clique** no arquivo ou arraste-o para o seu navegador (Chrome, Edge, Brave, Firefox, Safari).
3. O aplicativo roda 100% offline, diretamente no seu navegador, sem precisar de Node.js, terminal ou servidor.

> Para recompilar o arquivo único após fazer alterações no código:
> ```bash
> pnpm build:single
> ```

### Opção 2 — Executar o MVP Completo (Frontend + Backend FastAPI Multi-Tenant)
Clone o repositório no seu computador e execute:

```bash
# 1. Instalar dependências do frontend
pnpm install

# 2. Iniciar o Backend FastAPI (Porta 8000 · SQLite local automático + pronto para Supabase RLS)
pnpm dev:api

# 3. Em outro terminal, iniciar o Frontend PWA
pnpm dev
```
Quando o backend está ativo, o cabeçalho exibe **`MVP · API ativa`**; depois do login no Perfil, a curva de "Meu negócio" passa a ser calculada pelo motor do servidor (indicado por uma nota verde sob o gráfico), habilitando login sem senha (código OTP de 6 dígitos), persistência multi-empresa em banco de dados, treinamento Walk-Forward + 2.000 trajetórias de Monte Carlo e gravação real na tabela `action_outcomes` (*Data Flywheel*). Para produção no Supabase, basta executar [`backend/schema_postgres_supabase.sql`](backend/schema_postgres_supabase.sql) no SQL Editor.

Variáveis de ambiente opcionais do servidor (`backend/`):
- `GEMINI_API_KEY` ou `OPENAI_API_KEY`: ativa o conector HTTP real para Gemini 2.5 Flash ou GPT-4o-mini com payload Zero-PII e validação de JSON Schema (fallback determinístico automático em `< 3s` se ausente).
- `WHATSAPP_API_URL` e `WHATSAPP_API_TOKEN`: ativa o disparo HTTP real nos alertas matinais (modo `dry_run` auditável por padrão).
- `PREFLUX_REFERENCE_DATE` (opcional, `YYYY-MM-DD`): fixa a data que o servidor trata como "hoje"; sem ela vale a data corrente no fuso de Brasília.
- `PREFLUX_ENV=production`: exige `PREFLUX_AUTH_SECRET` próprio, `PREFLUX_CORS_ORIGINS` (origens do app, separadas por vírgula), um canal para o código de login — `WHATSAPP_API_URL` e/ou SMTP (`PREFLUX_SMTP_HOST`, `PREFLUX_SMTP_FROM`, `PREFLUX_SMTP_USER`, `PREFLUX_SMTP_PASSWORD`, `PREFLUX_SMTP_PORT`); o código nunca aparece na resposta e `PREFLUX_CRON_SECRET`; sem eles o servidor não sobe.
- `PREFLUX_CRON_SECRET`: protege as rotas agendadas `POST /api/alerts/morning-digest` e `POST /api/outcomes/measure`.

### Opção 3 — GitHub Pages (Link público na web)
O repositório já conta com o workflow [`.github/workflows/deploy-pages.yml`](.github/workflows/deploy-pages.yml) preparado:
- Em repositórios públicos (ou privados com plano pago), acesse **Settings → Pages → Build and deployment → Source: "GitHub Actions"**.
- Em seguida, vá na aba **Actions**, selecione **Deploy GitHub Pages (manual)** e clique em **Run workflow**.

---

## Verificação e Qualidade do Código

Todos os comandos abaixo foram verificados e devem rodar com código `0`:

```bash
# Verificar tipagem TypeScript
pnpm typecheck

# Executar testes automatizados do frontend, motor, Relatório Executivo PDF, atalhos, curva do servidor, premissas compartilhadas, calendário bancário, data real, saldo negativo, datas inválidas, backup, diário de previsões, saldo digitado, saldo do extrato, diagnóstico de margem e faixa de incerteza (37 testes)
pnpm test

# Executar testes automatizados do backend FastAPI (25 suítes: data do saldo do extrato, validação de entrada, nível do fluxo pelo extrato, relatório de premissas, exclusão completa da conta, backtest sem vazamento do futuro, proteção do login e configuração de produção, mescla do caixa entre dois aparelhos, margem informada pelo lojista, paridade do motor e do caixa com o app, calendário para qualquer ano, importação de extrato, data do cliente validada, premissas de custo compartilhadas com o frontend, FEBRABAN, OFX, Auth RLS, Walk-Forward + Monte Carlo 2000, LLM Zero-PII/Guardrails, Alertas WhatsApp e Aferição D+15)
pnpm test:api

# Executar jobs agendados via CLI (Alertas Matinais WhatsApp e Aferição D+15 do Data Flywheel)
python3 -m backend.jobs morning-digest
python3 -m backend.jobs measure-outcomes

# Medir o acerto da previsão com um extrato real anonimizado (rolling origin, 7/15/30 dias,
# comparado com "média de 28 dias" e "saldo não muda")
pnpm backtest --file extrato.ofx --segment "Bar e restaurante"
# (o relatório também compara as premissas observadas no extrato com as do segmento)

# Regressão de acerto do motor em 8 cenários GERADOS (para conferir se uma mudança piorou o motor;
# não é evidência de precisão)
python3 scripts/avaliar_cenarios.py

# Gerar build de produção padrão em dist/
pnpm build

# Gerar build de produção + preflux_app.html auto-contido
pnpm build:single
```

---

## Equipe · Projeto da disciplina de Empreendedorismo

- **Rhédy Marques**
- **Otávio Martinez**

