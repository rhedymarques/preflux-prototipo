# Preflux — Protótipo Interativo de Previsão de Caixa

Protótipo acadêmico de alta fidelidade (**UFSCar Labs · Inovathon**) da **Preflux**, startup independente de previsão de fluxo de caixa e apoio à decisão para pequenos negócios brasileiros (bares e restaurantes, lojas de varejo, mercados de bairro e alimentação).

> **Aviso de transparência:** Demonstração com dados sintéticos. Nenhuma ação financeira, contratação de crédito, antecipação de recebíveis ou integração bancária real é executada.

---

## Principais Funcionalidades

1. **Onboarding em 3 passos com criação de negócio personalizado (`Meu negócio`)**:
   - Escolha de nome, ramo de atividade, tempo de operação, **saldo hoje (R$)** e **vendas mensais (R$)** (ou preenchimento rápido com exemplos como *Padaria da Ana*, *Boteco da Vila* e *Ateliê Sol*).
   - Simulação de conexão com maquininha, banco via Open Finance, importação de planilha CSV (com modelo para download e carga simulada em 1 clique) ou cadastro guiado de contas fixas.
   - Gera uma série de 60 dias escalada ao porte real informado e inclui o alerta de incerteza ampliada quando o negócio tem menos de 6 meses de histórico.

2. **Previsão de Caixa (30 e 60 dias) com Faixa de Incerteza (IC 95%)**:
   - Gráfico SVG interativo (toque, mouse e teclado) com **caminho central**, **variação possível (IC 95%)**, **marcador e pílula do dia mais apertado** e **sobreposição laranja tracejada** de cenários simulados.
   - **Diagnóstico de causa-raiz** explícito nos cartões de situação (*descasamento de prazo* vs. *pressão de margem e saídas concentradas* vs. *caixa saudável* vs. *pouco histórico*).

3. **5 Medidas Comparáveis com Projeção no Gráfico Principal**:
   - *Antecipar parte dos recebíveis* (com dimensionamento do valor bruto, taxa estimada ~2% a.m. e líquido necessário para cobrir apenas o vale do caixa, além de aviso de independência da Preflux).
   - *Renegociar prazo com fornecedor* (empurrando boletos para depois do repasse das vendas).
   - *Fazer promoção orientada pelo caixa* (combos com estoque já pago ou trava de segurança quando promoção sem margem agravaria o furo).
   - *Segurar gastos variáveis por 15 dias*.
   - *Dar desconto no Pix ou limitar parcelas no cartão*.
   - Qualquer medida com efeito no caixa pode ser projetada diretamente na curva principal de 30 ou 60 dias.

4. **Simuladores Interativos em Tempo Real**:
   - **Desconto no Pix (0% a 5%)**: calcula migração com retornos decrescentes, economia de MDR do cartão, custo líquido por real antecipado e alerta de proteção de margem (> 20% da margem).
   - **Limite de Parcelas no Cartão (1× a 6×)**: compara o ganho de liquidez em D+30 contra a elasticidade de perda de vendas.

5. **Vendas, Recebíveis e Caixa Diário Integrados**:
   - **Vendas**: gráfico diário interativo (1, 7 e 30 dias), divisão por meio de pagamento (*Pix*, *Dinheiro*, *Débito*, *Crédito à vista*, *Crédito parcelado* e *Delivery app* com planos `D+7` semanal ou `D+30` mensal) e produtos mais vendidos escalados pelo período.
   - **Caixa diário**: lançamento de entradas e saídas (incluindo *Delivery (app)* e *Crédito parcelado*), filtro por tipo (*Todos*, *Entradas*, *Saídas*), baixa e estorno de contas a pagar e exclusão de lançamentos manuais — atualizando instantaneamente o saldo e a curva de previsão de 60 dias.

6. **Perfil, Conexões e Privacidade**:
   - Edição rápida dos dados do negócio (nome, ramo, saldo inicial e faturamento mensal).
   - Simulação de conexões (*Maquininha A*, *Banco · Open Finance*, *App de Delivery* e *Planilha CSV*).
   - Exportação real da previsão de 60 dias em `.csv` e restauração completa dos dados iniciais da demonstração.

---

## Como Executar Localmente

```bash
# Instalar dependências
pnpm install

# Iniciar servidor de desenvolvimento
pnpm dev

# Verificar tipagem TypeScript
pnpm typecheck

# Executar testes automatizados do motor financeiro
pnpm test

# Gerar build de produção
pnpm build
```

---

## Equipe · UFSCar Labs

- **Rhédy Marques**
- **Christian Hugo Cavalcante dos Santos**
- **Otávio Martinez**
- **Matheus Oliveira**
