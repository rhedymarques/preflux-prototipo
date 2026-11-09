// Dados sintéticos do protótipo Preflux. Nenhum valor representa um negócio real.

export type BusinessId = "bar" | "loja" | "mercado" | "cafe";
export type StatusLevel = "risk" | "attention" | "positive";
export type OptionId =
  | "antecipar"
  | "pixParcelas"
  | "promocao"
  | "fornecedor"
  | "gastos"
  | "manter";
export type ReasonIcon = "trendDown" | "calendar" | "card" | "package" | "sprout" | "users" | "sun";

export interface ForecastPoint {
  date: string; // ISO yyyy-mm-dd
  central: number;
  lower: number;
  upper: number;
}

export interface Reason {
  icon: ReasonIcon;
  title: string;
  detail: string;
}

export interface BusinessOption {
  id: OptionId;
  effect: number; // melhora estimada no saldo do dia mais apertado (R$)
  recommended: boolean;
  why: string; // por que foi (ou não foi) indicada
}

export interface PromoItem {
  name: string;
  offer: string;
  detail: string;
}

export interface Promotion {
  title: string;
  summary: string;
  items: PromoItem[];
  timing: string;
}

export interface SimulationParams {
  monthlySales: number;
  pixShare: number; // fração das vendas pagas no Pix hoje
  cardFee: number; // taxa média do cartão de crédito
  pixElasticity: number; // pontos de participação do Pix ganhos por ponto de desconto
  installmentShare: number; // fração das vendas feitas parceladas
  currentMaxInstallments: 1 | 2 | 3 | 4 | 6;
  lossPerInstallmentRemoved: number; // fração das vendas parceladas perdida por parcela retirada
  margin: number;
}

export interface Business {
  id: BusinessId;
  name: string;
  segment: string;
  lowHistory: boolean;
  status: {
    level: StatusLevel;
    title: string;
    subtitle: (days: number) => string;
  };
  reasons: Reason[];
  options: BusinessOption[];
  suggestion: {
    optionId: OptionId;
    headline: string;
    why: string;
  };
  promotion: Promotion;
  supplierLabel: string;
  simulation: SimulationParams;
  forecast: ForecastPoint[];
}

// ---------------------------------------------------------------------------
// Gerador determinístico da série de caixa
// ---------------------------------------------------------------------------

export const START_DATE = "2026-09-15";
export const FORECAST_DAYS = 60;

interface Scheduled {
  dayOfMonth: number;
  amount: number;
  month?: number; // 1-12; quando presente, o lançamento é pontual
}

interface SeriesParams {
  seed: number;
  start: number;
  dailySales: number;
  weekday: number[]; // dom..sáb
  monthStartDip: number; // fator aplicado nos dias 1 a 12
  dailyCost: number;
  scheduled: Scheduled[];
  sigma: number; // desvio diário do fluxo líquido
  noise: number; // ruído do caminho central
}

function mulberry32(seed: number) {
  let a = seed;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function addDays(iso: string, days: number) {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d;
}

function generateSeries(p: SeriesParams): ForecastPoint[] {
  const rand = mulberry32(p.seed);
  const points: ForecastPoint[] = [];
  let balance = p.start;
  for (let i = 0; i < FORECAST_DAYS; i++) {
    const d = addDays(START_DATE, i);
    const dom = d.getUTCDate();
    const wd = d.getUTCDay();
    const dip = dom <= 12 ? p.monthStartDip : 1;
    const sales = p.dailySales * p.weekday[wd] * dip;
    const scheduled = p.scheduled
      .filter(
        (s) => s.dayOfMonth === dom && (s.month === undefined || s.month === d.getUTCMonth() + 1),
      )
      .reduce((acc, s) => acc + s.amount, 0);
    const jitter = (rand() - 0.5) * 2 * p.noise;
    balance += sales - p.dailyCost + scheduled + jitter;
    const spread = 1.96 * p.sigma * Math.sqrt(i + 1);
    points.push({
      date: d.toISOString().slice(0, 10),
      central: Math.round(balance),
      lower: Math.round(balance - spread),
      upper: Math.round(balance + spread),
    });
  }
  return points;
}

// ---------------------------------------------------------------------------
// Negócios fictícios
// ---------------------------------------------------------------------------

const riskSubtitle = (days: number) =>
  `Risco de algum saldo negativo no cenário-base de ${days} dias`;

export const businesses: Business[] = [
  {
    id: "bar",
    name: "Bar do Léo",
    segment: "Bar e restaurante",
    lowHistory: false,
    status: {
      level: "risk",
      title: "Entradas podem não cobrir as saídas",
      subtitle: riskSubtitle,
    },
    reasons: [
      {
        icon: "trendDown",
        title: "Vendas costumam cair no início do mês",
        detail:
          "Nos últimos meses, o movimento dos dias 1 a 12 ficou cerca de 20% abaixo da média.",
      },
      {
        icon: "calendar",
        title: "Fornecedor vence no dia 10",
        detail:
          "O boleto da distribuidora de bebidas chega junto com o aluguel e a folha do início do mês.",
      },
      {
        icon: "card",
        title: "Parte das vendas no cartão só entra em 30 dias",
        detail:
          "Quase metade das vendas é no crédito, então o dinheiro de hoje só cai no mês que vem.",
      },
    ],
    options: [
      {
        id: "antecipar",
        effect: 5200,
        recommended: true,
        why: "Resolve o aperto perto do dia 10 sem mexer nas vendas. Você já tem recebíveis de cartão suficientes e sabe o custo antes de contratar.",
      },
      {
        id: "pixParcelas",
        effect: 1400,
        recommended: false,
        why: "Ajuda, mas o efeito é gradual: só vale para novas vendas e não chega a tempo do dia 10.",
      },
      {
        id: "promocao",
        effect: 1900,
        recommended: false,
        why: "Combos podem trazer movimento nos dias fracos, mas dependem do público e não cobrem o aperto sozinhos.",
      },
      {
        id: "fornecedor",
        effect: 4300,
        recommended: false,
        why: "Pode funcionar, mas depende da resposta da distribuidora. Vale tentar em paralelo, sem contar só com isso.",
      },
      {
        id: "gastos",
        effect: 800,
        recommended: false,
        why: "Os gastos variáveis do bar já são enxutos; o corte possível é pequeno perto do aperto.",
      },
      {
        id: "manter",
        effect: 0,
        recommended: false,
        why: "No cenário central o saldo fica negativo por alguns dias perto de 10/10.",
      },
    ],
    suggestion: {
      optionId: "antecipar",
      headline: "Antecipar parte dos recebíveis",
      why: "É a medida que chega antes do dia 10 e cobre o aperto com um custo conhecido. Antecipe só o necessário, não tudo.",
    },
    promotion: {
      title: "Combos bebida + petisco nos dias fracos",
      summary:
        "Segunda a quarta são os dias de menor movimento. Combos com margem boa trazem clientes sem baixar o preço do cardápio.",
      items: [
        {
          name: "Combo Cerveja 600 ml + Isca de frango",
          offer: "R$ 39,90 (separados: R$ 46,00)",
          detail: "Petisco com boa margem; a cerveja puxa o giro do estoque.",
        },
        {
          name: "Combo Caipirinha + Porção de mandioca",
          offer: "R$ 34,90 (separados: R$ 40,00)",
          detail: "Insumos baratos e preparo rápido em dias de pouca equipe.",
        },
        {
          name: "Balde com 5 long necks + Batata frita",
          offer: "R$ 59,90 (separados: R$ 70,00)",
          detail: "Pensado para grupos no happy hour de quarta.",
        },
      ],
      timing: "Segunda a quarta, das 17h às 20h, por 3 semanas.",
    },
    supplierLabel: "distribuidora de bebidas",
    simulation: {
      monthlySales: 78000,
      pixShare: 0.3,
      cardFee: 0.034,
      pixElasticity: 8,
      installmentShare: 0.08,
      currentMaxInstallments: 3,
      lossPerInstallmentRemoved: 0.06,
      margin: 0.32,
    },
    forecast: generateSeries({
      seed: 11,
      start: 4000,
      dailySales: 2550,
      weekday: [1.25, 0.55, 0.7, 0.8, 1.0, 1.4, 1.55],
      monthStartDip: 0.72,
      dailyCost: 2000,
      scheduled: [
        { dayOfMonth: 5, amount: -4600 },
        { dayOfMonth: 10, amount: -2000 },
        { dayOfMonth: 10, amount: -7400, month: 10 },
        { dayOfMonth: 20, amount: -1300 },
      ],
      sigma: 520,
      noise: 260,
    }),
  },
  {
    id: "loja",
    name: "Linha & Cor",
    segment: "Loja de roupas",
    lowHistory: false,
    status: {
      level: "positive",
      title: "Seu cenário de caixa é positivo",
      subtitle: (days) =>
        `O saldo fica acima de zero nos próximos ${days} dias. Há peças paradas no estoque que podem virar caixa.`,
    },
    reasons: [
      {
        icon: "card",
        title: "Recebimentos do cartão chegam todo mês",
        detail: "As vendas parceladas dos meses anteriores garantem entradas regulares.",
      },
      {
        icon: "package",
        title: "Coleção anterior está parada no estoque",
        detail:
          "Cerca de R$ 21 mil em peças de inverno ainda não vendidas ocupam espaço e dinheiro.",
      },
      {
        icon: "sun",
        title: "A primavera costuma aquecer as vendas",
        detail: "Em setembro e outubro, o movimento sobe nos fins de semana.",
      },
    ],
    options: [
      {
        id: "antecipar",
        effect: 3800,
        recommended: false,
        why: "Não há aperto de caixa previsto. Antecipar só traria custo de taxa sem necessidade.",
      },
      {
        id: "pixParcelas",
        effect: 2100,
        recommended: false,
        why: "Pode ajudar no futuro, mas parcelar é importante para os clientes da loja. Teste com calma antes.",
      },
      {
        id: "promocao",
        effect: 6400,
        recommended: true,
        why: "Transforma estoque parado em dinheiro e libera espaço para a coleção nova, sem depender de crédito.",
      },
      {
        id: "fornecedor",
        effect: 2500,
        recommended: false,
        why: "O caixa está confortável; renegociar agora gasta boa vontade que pode ser útil depois.",
      },
      {
        id: "gastos",
        effect: 1100,
        recommended: false,
        why: "Ajuda pouco e não resolve o ponto principal, que é o estoque parado.",
      },
      {
        id: "manter",
        effect: 0,
        recommended: false,
        why: "O caixa segue positivo, mas o estoque de inverno perde valor a cada semana.",
      },
    ],
    suggestion: {
      optionId: "promocao",
      headline: "Liquidação da coleção anterior",
      why: "O caixa está positivo, então dá para usar o momento para girar o estoque parado e entrar na nova estação com mais folga.",
    },
    promotion: {
      title: "Liquidação da coleção anterior",
      summary:
        "Peças de inverno paradas há mais de 90 dias. Desconto progressivo libera caixa antes da chegada da coleção de verão.",
      items: [
        {
          name: "Jaqueta Serra",
          offer: "30% off · 18 peças em estoque",
          detail: "Item de maior valor parado; vender metade já traz cerca de R$ 2.300.",
        },
        {
          name: "Camisa Horizonte",
          offer: "Leve 2, pague 1,5 · 42 peças",
          detail: "Boa saída em kits; combina com a vitrine de meia-estação.",
        },
        {
          name: "Calça Trilha",
          offer: "25% off · 27 peças",
          detail: "Grade incompleta: priorize os tamanhos com mais sobras.",
        },
      ],
      timing: "Duas semanas, começando no próximo fim de semana.",
    },
    supplierLabel: "confecção parceira",
    simulation: {
      monthlySales: 64000,
      pixShare: 0.22,
      cardFee: 0.039,
      pixElasticity: 7,
      installmentShare: 0.55,
      currentMaxInstallments: 6,
      lossPerInstallmentRemoved: 0.08,
      margin: 0.45,
    },
    forecast: generateSeries({
      seed: 23,
      start: 17800,
      dailySales: 2180,
      weekday: [0.6, 0.75, 0.85, 0.9, 1.0, 1.3, 1.65],
      monthStartDip: 0.95,
      dailyCost: 1780,
      scheduled: [
        { dayOfMonth: 5, amount: -5200 },
        { dayOfMonth: 15, amount: 3600 },
        { dayOfMonth: 25, amount: -3900 },
      ],
      sigma: 380,
      noise: 220,
    }),
  },
  {
    id: "mercado",
    name: "Mercado Bom Preço",
    segment: "Mercado de bairro",
    lowHistory: false,
    status: {
      level: "risk",
      title: "Entradas podem não cobrir as saídas",
      subtitle: riskSubtitle,
    },
    reasons: [
      {
        icon: "calendar",
        title: "Compra grande do atacado vence no dia 10",
        detail: "O boleto do atacadista coincide com a folha de pagamento do início do mês.",
      },
      {
        icon: "trendDown",
        title: "Margem pequena deixa pouca folga",
        detail: "Cada R$ 100 vendidos deixam cerca de R$ 18 para cobrir as contas fixas.",
      },
      {
        icon: "users",
        title: "Clientes compram mais depois do dia 5",
        detail:
          "O movimento sobe quando o salário dos clientes cai, mas parte disso vem depois do vencimento.",
      },
    ],
    options: [
      {
        id: "antecipar",
        effect: 3900,
        recommended: false,
        why: "Há pouca venda no crédito a receber. O valor antecipável não cobre o aperto e a taxa pesa na margem pequena.",
      },
      {
        id: "pixParcelas",
        effect: 1600,
        recommended: false,
        why: "Mercado tem poucas vendas parceladas; o efeito no caixa seria pequeno.",
      },
      {
        id: "promocao",
        effect: 2200,
        recommended: false,
        why: "Com margem apertada, desconto pode reduzir o lucro mais do que ajuda o caixa.",
      },
      {
        id: "fornecedor",
        effect: 9500,
        recommended: true,
        why: "O aperto vem de um único boleto grande. Dividir ou adiar parte dele resolve o problema na origem.",
      },
      {
        id: "gastos",
        effect: 1300,
        recommended: false,
        why: "Ajuda, mas o corte possível é bem menor que o boleto do dia 10.",
      },
      {
        id: "manter",
        effect: 0,
        recommended: false,
        why: "No cenário central o saldo fica negativo perto de 10/10.",
      },
    ],
    suggestion: {
      optionId: "fornecedor",
      headline: "Conversar com o fornecedor",
      why: "O aperto nasce do boleto do atacadista. Pedir para dividir o pagamento em duas datas cobre o buraco sem custo de taxa.",
    },
    promotion: {
      title: "Ofertas de giro rápido no fim de semana",
      summary:
        "Itens de alta procura com desconto pequeno atraem clientes, que acabam levando outros produtos com margem melhor.",
      items: [
        {
          name: "Kit churrasco de sábado",
          offer: "Carvão + linguiça + pão de alho por R$ 49,90",
          detail: "Puxa venda de bebidas, que têm margem maior.",
        },
        {
          name: "Hortifrúti da quarta",
          offer: "15% off em frutas e verduras",
          detail: "Reduz perdas de produtos perecíveis.",
        },
      ],
      timing: "Fins de semana de outubro, depois do dia 5.",
    },
    supplierLabel: "atacadista",
    simulation: {
      monthlySales: 210000,
      pixShare: 0.34,
      cardFee: 0.029,
      pixElasticity: 6,
      installmentShare: 0.03,
      currentMaxInstallments: 2,
      lossPerInstallmentRemoved: 0.08,
      margin: 0.18,
    },
    forecast: generateSeries({
      seed: 37,
      start: 14200,
      dailySales: 7000,
      weekday: [1.15, 0.8, 0.85, 0.9, 0.95, 1.15, 1.35],
      monthStartDip: 0.9,
      dailyCost: 6300,
      scheduled: [
        { dayOfMonth: 5, amount: -9000 },
        { dayOfMonth: 10, amount: -22700, month: 10 },
        { dayOfMonth: 25, amount: -4000 },
      ],
      sigma: 1250,
      noise: 700,
    }),
  },
  {
    id: "cafe",
    name: "Café Primeiro Passo",
    segment: "Alimentação",
    lowHistory: true,
    status: {
      level: "attention",
      title: "Cenário possível, mas incerto",
      subtitle: (days) =>
        `O caminho central fica positivo nos ${days} dias, mas a variação possível inclui saldo negativo.`,
    },
    reasons: [
      {
        icon: "sprout",
        title: "O negócio tem só 4 meses de histórico",
        detail:
          "Com poucos dados, a previsão erra mais. Por isso a área clara do gráfico é tão larga.",
      },
      {
        icon: "users",
        title: "Clientela ainda está se formando",
        detail: "As vendas sobem aos poucos, mas variam bastante de uma semana para outra.",
      },
    ],
    options: [
      {
        id: "antecipar",
        effect: 1100,
        recommended: false,
        why: "Há pouco recebível acumulado e a previsão é incerta: a taxa pode ser paga à toa.",
      },
      {
        id: "pixParcelas",
        effect: 700,
        recommended: false,
        why: "Quase todas as vendas já são no débito e no Pix; há pouco a ganhar.",
      },
      {
        id: "promocao",
        effect: 900,
        recommended: false,
        why: "Pode ajudar a formar clientela, mas ainda não há dados para estimar a resposta com segurança.",
      },
      {
        id: "fornecedor",
        effect: 1000,
        recommended: false,
        why: "Os prazos com fornecedores novos costumam ser curtos; vale conversar quando houver mais relacionamento.",
      },
      {
        id: "gastos",
        effect: 1500,
        recommended: true,
        why: "Com pouco histórico, a medida mais segura é reduzir saídas que você controla, sem apostar em vendas incertas.",
      },
      {
        id: "manter",
        effect: 0,
        recommended: false,
        why: "O caminho central é positivo, mas há chance real de aperto se as vendas vierem abaixo do esperado.",
      },
    ],
    suggestion: {
      optionId: "gastos",
      headline: "Rever gastos variáveis",
      why: "Cortar compras por impulso e ajustar pedidos ao movimento real cria uma reserva enquanto o histórico se forma.",
    },
    promotion: {
      title: "Combo da manhã para formar clientela",
      summary: "Uma oferta simples e recorrente ajuda a criar hábito nos clientes da vizinhança.",
      items: [
        {
          name: "Café coado + Pão de queijo",
          offer: "R$ 12,90 até as 10h (separados: R$ 15,00)",
          detail: "Insumos de baixo custo e preparo rápido.",
        },
        {
          name: "Cartão fidelidade",
          offer: "A cada 8 cafés, 1 grátis",
          detail: "Custo baixo e ajuda a medir quem volta.",
        },
      ],
      timing: "Dias úteis, por 4 semanas, para medir a resposta.",
    },
    supplierLabel: "torrefação",
    simulation: {
      monthlySales: 26000,
      pixShare: 0.46,
      cardFee: 0.031,
      pixElasticity: 5,
      installmentShare: 0.02,
      currentMaxInstallments: 2,
      lossPerInstallmentRemoved: 0.1,
      margin: 0.38,
    },
    forecast: generateSeries({
      seed: 53,
      start: 4800,
      dailySales: 880,
      weekday: [0.55, 1.05, 1.0, 1.0, 1.05, 1.15, 0.95],
      monthStartDip: 0.95,
      dailyCost: 780,
      scheduled: [
        { dayOfMonth: 5, amount: -2600 },
        { dayOfMonth: 15, amount: -900 },
      ],
      sigma: 640,
      noise: 180,
    }),
  },
];

// ---------------------------------------------------------------------------
// Conteúdo das opções (comum a todos os negócios, com ajustes por negócio)
// ---------------------------------------------------------------------------

export interface OptionContent {
  title: string;
  short: string;
  howItWorks: string[];
  afterEffects: string[];
  assumptions: string[];
  checklist: string[];
}

export function getOptionContent(id: OptionId, b: Business): OptionContent {
  const fee = (b.simulation.cardFee * 100).toFixed(1).replace(".", ",");
  switch (id) {
    case "antecipar":
      return {
        title: "Antecipar parte dos recebíveis",
        short: "Receber hoje vendas do cartão que entrariam depois.",
        howItWorks: [
          "Você escolhe um valor das vendas no cartão que ainda vão cair na conta.",
          "A maquininha ou o banco deposita esse valor agora, descontando uma taxa.",
          "Quando a data original chegar, esse dinheiro não entra de novo, porque já foi recebido.",
        ],
        afterEffects: [
          "Taxa de antecipação estimada entre 1,5% e 2,5% ao mês sobre o valor antecipado.",
          "Nos 30 dias seguintes entra menos dinheiro do cartão, porque parte já foi recebida.",
          "Se usado todo mês, vira um custo fixo escondido e pode prender o caixa num ciclo.",
        ],
        assumptions: [
          "Consideramos antecipar só o valor necessário para cobrir o dia mais apertado.",
          "A taxa real depende do contrato da sua maquininha ou banco.",
        ],
        checklist: [
          "Confirme a taxa total (CET) antes de aceitar.",
          "Antecipe só o necessário, não todo o saldo a receber.",
          "Anote quanto deixará de entrar no mês seguinte.",
          "Compare com a conversa com o fornecedor, que pode não ter custo.",
        ],
      };
    case "pixParcelas":
      return {
        title: "Mudar Pix e parcelas das novas vendas",
        short: "Incentivar o Pix e rever o número máximo de parcelas.",
        howItWorks: [
          "O Pix cai na hora, enquanto o crédito pode levar 30 dias ou mais para entrar.",
          "Um pequeno desconto no Pix ou menos parcelas faz o dinheiro chegar antes.",
          "A mudança vale só para novas vendas; o que já foi vendido segue igual.",
        ],
        afterEffects: [
          `Você deixa de pagar a taxa de cartão (cerca de ${fee}%) nas vendas que migrarem para o Pix.`,
          "O desconto reduz um pouco o valor de cada venda no Pix.",
          "Alguns clientes podem comprar menos se perderem a opção de parcelar.",
        ],
        assumptions: [
          "A migração para o Pix e a perda de vendas são hipóteses, não medições.",
          "Use os testes nesta tela para comparar diferentes descontos e parcelas.",
        ],
        checklist: [
          "Teste o desconto no Pix nos simuladores abaixo.",
          "Comunique a mudança com clareza no caixa e nas redes.",
          "Acompanhe por 2 semanas se as vendas caíram.",
        ],
      };
    case "promocao":
      return {
        title: "Criar uma promoção",
        short: "Uma campanha curta para trazer dinheiro em dias fracos.",
        howItWorks: [
          "A promoção é pensada para os dias em que o caixa precisa de reforço.",
          "Priorizamos itens com boa margem ou estoque parado, para não vender com prejuízo.",
          "A campanha tem prazo curto, para medir o resultado e evitar acostumar o cliente.",
        ],
        afterEffects: [
          "Cada venda rende um pouco menos por causa do desconto.",
          "Depois da campanha, as vendas podem voltar ao normal ou cair um pouco.",
          "Divulgação pode ter custo; considere isso no resultado.",
        ],
        assumptions: [
          "A resposta dos clientes à promoção é uma hipótese baseada em negócios parecidos.",
          "Não consideramos efeitos de concorrentes ou clima.",
        ],
        checklist: [
          "Confira se o preço promocional ainda cobre o custo do item.",
          "Defina início e fim da promoção.",
          "Separe estoque suficiente para a campanha.",
          "Anote as vendas para comparar com semanas normais.",
        ],
      };
    case "fornecedor":
      return {
        title: "Conversar com o fornecedor",
        short: `Pedir para dividir ou adiar o pagamento à ${b.supplierLabel}.`,
        howItWorks: [
          `Você pede à ${b.supplierLabel} para dividir o boleto em duas datas ou adiar parte dele.`,
          "O valor total não muda, mas a saída de dinheiro fica mais espalhada no mês.",
          "Um bom histórico de pagamentos aumenta a chance de o pedido ser aceito.",
        ],
        afterEffects: [
          "A parte adiada vai sair do caixa em outra data, geralmente 15 dias depois.",
          "Alguns fornecedores cobram juros pequenos ou retiram descontos por pagamento à vista.",
          "Pedidos frequentes podem afetar o relacionamento.",
        ],
        assumptions: [
          "Supomos que metade do boleto possa ser paga 15 dias depois, sem juros.",
          "A resposta depende do fornecedor e não é garantida.",
        ],
        checklist: [
          "Converse com antecedência, não no dia do vencimento.",
          "Proponha uma data concreta para a segunda parte.",
          "Peça a nova condição por escrito.",
          "Tenha um plano B caso o pedido seja negado.",
        ],
      };
    case "gastos":
      return {
        title: "Rever gastos variáveis",
        short: "Ajustar compras e despesas que mudam com o movimento.",
        howItWorks: [
          "Revemos gastos que você controla: compras extras, horas adicionais, embalagens, entregas.",
          "Ajustar os pedidos ao movimento real evita dinheiro parado em estoque.",
          "O efeito é pequeno por dia, mas soma ao longo das semanas.",
        ],
        afterEffects: [
          "Cortes muito fortes podem prejudicar o atendimento ou faltar produto.",
          "Algumas economias podem ser mantidas nos meses seguintes.",
        ],
        assumptions: [
          "Estimamos uma redução de 5% a 8% nos gastos variáveis.",
          "Gastos fixos como aluguel e folha não entram neste ajuste.",
        ],
        checklist: [
          "Liste os 5 maiores gastos variáveis do último mês.",
          "Escolha 2 para reduzir sem afetar o cliente.",
          "Revise os pedidos de compra da próxima semana.",
        ],
      };
    case "manter":
      return {
        title: "Manter como está",
        short: "Não mudar nada e acompanhar a previsão.",
        howItWorks: [
          "Nenhuma medida é tomada agora; o caixa segue o cenário central.",
          "Você pode voltar aqui a qualquer momento e comparar de novo.",
        ],
        afterEffects: [
          "Sem custos de taxa ou desconto.",
          "Se o cenário se confirmar, a decisão pode ter de ser tomada com menos tempo.",
        ],
        assumptions: [
          "O cenário central considera que o negócio segue o padrão dos meses anteriores.",
        ],
        checklist: [
          "Defina uma data para olhar a previsão de novo.",
          "Saiba qual medida usaria se o saldo cair.",
        ],
      };
  }
}

export const OPTION_ORDER: OptionId[] = [
  "antecipar",
  "pixParcelas",
  "promocao",
  "fornecedor",
  "gastos",
  "manter",
];

/**
 * Diferença estimada no saldo (R$) causada pela medida em cada dia,
 * calibrada para que, no dia mais apertado, a melhora seja igual ao efeito informado.
 */
export function optionDelta(id: OptionId, i: number, effect: number, tightIdx: number, n: number) {
  const t = Math.max(tightIdx, 4);
  switch (id) {
    case "antecipar": {
      // Entra tudo no dia 2; depois o dinheiro que entraria não entra, e fica a taxa.
      if (i < 2) return 0;
      if (i < t + 20) return effect;
      return -effect * 0.025;
    }
    case "fornecedor": {
      // A parte adiada deixa de sair na data do boleto (alguns dias antes do mais apertado).
      if (i < t - 5) return 0;
      if (i < t + 12) return effect;
      return -effect * 0.01;
    }
    case "promocao": {
      if (i <= t) return (effect * i) / t;
      const after = (i - t) / Math.max(n - t, 1);
      return effect * (1 + 0.15 * after);
    }
    case "pixParcelas":
    case "gastos":
      return (effect * i) / t;
    case "manter":
      return 0;
  }
}
