# Preflux — protótipo

Protótipo mobile interativo de um app de previsão de caixa para pequenos negócios brasileiros. Mostra o saldo previsto para os próximos 30 ou 60 dias, explica os fatores que influenciam o caixa e permite comparar medidas (antecipar recebíveis, incentivar Pix, negociar com fornecedor, cortar gastos etc.) antes de decidir.

> Projeto acadêmico. Todos os dados são sintéticos e o protótipo não executa nenhuma operação financeira real.

## Negócios fictícios

- Bar do Léo
- Linha & Cor
- Mercado Bom Preço
- Café Primeiro Passo

Cada negócio tem 60 dias de previsão gerados de forma determinística em `src/data/mockData.ts`.

## Tecnologias

- React 19 + TypeScript
- Vite 8
- Tailwind CSS v4 (`@tailwindcss/vite`)
- Ícones: lucide-react

## Como rodar

Requer Node.js 22 e pnpm.

```bash
pnpm install
pnpm dev
```

Para gerar a versão de produção:

```bash
pnpm build
pnpm preview
```

## Estrutura

- `src/App.tsx` — moldura de celular, cabeçalho, abas e navegação
- `src/components/` — telas e componentes (`PrefluxHome`, `OptionDetail`, `ForecastChart`, `CompareChart`, `Simulators`, `BusinessSelect`)
- `src/data/mockData.ts` — negócios e previsões sintéticas
- `src/lib/` — cálculos de previsão, simulações e formatação em pt-BR
