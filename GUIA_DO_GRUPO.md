# Guia do Grupo — Preflux (`preflux-prototipo`)

Repositório do aplicativo interativo da **Preflux** (startup independente de previsão de caixa para PMEs):
- **Repositório do App (React + TS + Vite)**: [github.com/rhedymarques/preflux-prototipo](https://github.com/rhedymarques/preflux-prototipo)
- **Repositório Analítico Complementar (Python Random Forest + Monte Carlo)**: [github.com/rhedymarques/antecipa-inovathon](https://github.com/rhedymarques/antecipa-inovathon)

---

## 1. Como Abrir e Rodar o Protótipo

### Opção rápida (sem instalar nada):
Basta baixar [`preflux_app.html`](preflux_app.html) deste repositório e dar **duplo clique**. Ele abre em qualquer navegador moderno (Chrome, Edge, Brave, Firefox, Safari) com o aplicativo completo embutido, funcionando 100% offline.

### Opção para desenvolvedor (Node.js 20+ e pnpm / npm):
```bash
git clone https://github.com/rhedymarques/preflux-prototipo.git
cd preflux-prototipo
pnpm install
pnpm dev
```

Para validar tipagem, testes automatizados e builds:
```bash
pnpm typecheck      # checagem de tipos
pnpm test           # testes automatizados do motor de caixa (o número exato está no HANDOFF.md)
pnpm build          # bundle de produção em dist/
pnpm build:single   # recompila preflux_app.html auto-contido
```

---

## 2. Roteiro Sugerido de Apresentação (Pitch / Banca)

1. **Onboarding Rápido (`Onboarding` no painel lateral desktop)**:
   - Mostre que a Preflux é um **aplicativo próprio e independente**.
   - No Passo 2, clique em um exemplo rápido (*Padaria da Ana* ou *Boteco da Vila*) ou digite o **Saldo hoje (R$)** e **Vendas / mês (R$)**.
   - No Passo 3, mostre as conexões simuladas (*Maquininha*, *Open Finance*) ou selecione um **arquivo `.csv` real do seu computador** (ou clique em **"Carregar planilha de exemplo"**) para preencher contas e faturamento automaticamente em 1 clique.
2. **Aba `Início` (Visão Operacional)**:
   - Selecione **Bar do Léo** no seletor de negócios.
   - Destaque o cartão **"Olhar à frente"**, que já exibe o nível de atenção, a sugestão principal e o **Diagnóstico de causa-raiz** (*Descasamento de prazo* vs. *Pressão de margem*).
3. **Aba `Vendas` (Por que vender hoje não é saldo hoje)**:
   - Alterne entre `Hoje`, `7 dias` e `30 dias` e passe o mouse/toque nas colunas de **Vendas por dia**.
   - Mostre a seção **"Como seus clientes pagam"** e **"Venda não é saldo na hora"**, incluindo o prazo de repasse do **Delivery (app)** (`D+7` semanal ou `D+30` mensal) e das parcelas do cartão.
4. **Aba `Caixa diário` (Reatividade em Tempo Real)**:
   - Clique no botão `+` para registrar uma venda (ex.: `Delivery (app)` ou `Pix`) ou marque uma conta futura como **Paga**.
   - Observe o aviso imediato mostrando como o **menor saldo previsto** mudou e que é possível **desfazer** pagamentos ou excluir lançamentos manuais a qualquer momento.
5. **Aba `Previsão`, Detalhe das Medidas e Plano Combinado (`30 dias` vs. `60 dias`)**:
   - Mostre o gráfico com **caminho central**, **variação possível (IC 95%)** e a pílula automática do **Dia mais apertado**.
   - **Plano Combinado**: clique no botão `+ Projetar` em mais de uma medida na lista (por exemplo, *Segurar gastos* + *Renegociar prazo*) e veja a linha laranja tracejada somar os efeitos em tempo real, exibindo o ganho acumulado e o aviso comemorativo de superação do déficit.
   - Role até os simuladores de **Desconto no Pix** e **Limite de parcelas** para demonstrar o cálculo de elasticidade e proteção de margem.
   - Abra o acordeão **"Como calculamos esta demonstração"** para explicar como a curva é montada (prazos de recebimento, contas com vencimento, faixa de 95% por Monte Carlo) e **o que ainda não foi provado**. Não apresente o "−56,1% de erro" do `antecipa-inovathon` como precisão: ele foi medido em séries sintéticas geradas pelas mesmas regras que o modelo aprende. O que dizer: *"o método está implementado e testado; a medição do acerto em caixa real é a próxima etapa, com os extratos do piloto"* — e, se já houver, mostre o resultado do backtest (seção 4).
6. **Tela de `Perfil e conexões`**:
   - Clique no avatar no topo direito para mostrar a edição rápida do negócio, adição de fontes simuladas (incluindo upload real de CSV) e o botão **"Exportar dados"** (que baixa o `.csv` real de 60 dias).

---

## 3. Limites Éticos e Técnicos a Explicar

- **Dados 100% sintéticos**: todos os negócios, saldos, vendas, boletos, taxas e elasticidades são simulados para fins acadêmicos.
- **Isenção e apoio à decisão**: a Preflux **não executa transações**, não contrata crédito e não antecipa recebíveis diretamente. Quando sugere antecipação parcial, dimensiona apenas o valor necessário para cobrir o vale do caixa para que o lojista consulte sua maquininha ou banco.
- **Diagnóstico antes da recomendação**:
  - Em **descasamento de prazo** (*Bar do Léo*, *Linha & Cor*), medidas de prazo (fornecedor, Pix/parcelas, antecipação parcial) resolvem a janela até o dinheiro entrar.
  - Em **pressão de margem** (*Mercado Bom Preço*), promoções que queimam margem são bloqueadas com justificativa explícita.
  - Em **pouco histórico** (*Café Primeiro Passo* ou negócio com menos de 6 meses), a faixa de incerteza é mais larga e acompanhada de alerta de cautela.

---

## 4. Medindo o Acerto com Extratos Reais (Backtest)

Antes de afirmar qualquer precisão, rode o backtest com um extrato real (anonimizado) de pelo menos 4 meses:

```bash
python3 -m backend.backtest --file extrato.ofx --segment "Bar e restaurante"
```

Ele refaz a previsão a partir de várias datas do passado, usando só o que se sabia em cada data, e compara com o saldo que de fato aconteceu 7, 15 e 30 dias depois. O resultado vem lado a lado com dois métodos simples (média dos últimos 28 dias e "saldo não muda"). **Se a Preflux não ganhar desses métodos simples, diga isso** — é um resultado honesto e indica onde melhorar. Detalhes em `HANDOFF.md`.
