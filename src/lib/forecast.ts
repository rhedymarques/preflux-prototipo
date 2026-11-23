import type { Business, ForecastPoint, StatusLevel } from "../data/mockData";

export interface ForecastSummary {
  end: ForecastPoint;
  min: ForecastPoint;
  minIdx: number;
  negativeDays: number;
  /** Chance estimada de saldo negativo no dia mais apertado (aproximação normal da faixa de 95%). */
  probNegativeAtMin: number;
}

// Aproximação de Abramowitz-Stegun para a função de distribuição normal.
function normalCdf(x: number) {
  const t = 1 / (1 + 0.2316419 * Math.abs(x));
  const d = 0.3989423 * Math.exp((-x * x) / 2);
  const p =
    d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
  return x > 0 ? 1 - p : p;
}

export function summarize(points: ForecastPoint[]): ForecastSummary {
  let minIdx = 0;
  points.forEach((p, i) => {
    if (p.central < points[minIdx].central) minIdx = i;
  });
  const min = points[minIdx];
  const sigma = Math.max((min.upper - min.lower) / (2 * 1.96), 1);
  return {
    end: points[points.length - 1],
    min,
    minIdx,
    negativeDays: points.filter((p) => p.central < 0).length,
    probNegativeAtMin: normalCdf(-min.central / sigma),
  };
}

export function niceTicks(min: number, max: number, count = 4) {
  const span = max - min || 1;
  const raw = span / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => span / s <= count) ?? 10 * mag;
  const start = Math.floor(min / step) * step;
  const end = Math.ceil(max / step) * step;
  const ticks: number[] = [];
  for (let v = start; v <= end + step / 2; v += step) ticks.push(Math.round(v));
  return ticks;
}

/** Classifica a previsão: saldo central negativo é risco; só a faixa negativa é atenção. */
export function levelOf(points: ForecastPoint[]): StatusLevel {
  if (points.some((p) => p.central < 0)) return "risk";
  if (points.some((p) => p.lower < 0)) return "attention";
  return "positive";
}

export function genericStatus(level: StatusLevel): Business["status"] {
  switch (level) {
    case "risk":
      return {
        level,
        title: "Entradas podem não cobrir as saídas",
        subtitle: (days) => `Risco de algum saldo negativo no cenário-base de ${days} dias`,
      };
    case "attention":
      return {
        level,
        title: "Cenário possível, mas incerto",
        subtitle: (days) =>
          `O caminho central fica positivo nos ${days} dias, mas a variação possível inclui saldo negativo.`,
      };
    case "positive":
      return {
        level,
        title: "Seu cenário de caixa é positivo",
        subtitle: (days) => `O saldo fica acima de zero nos próximos ${days} dias.`,
      };
  }
}

/**
 * Diagnóstico de margem (e não de prazo): bloqueia promoção e antecipação e prioriza despesas e
 * repasse. No negócio próprio vem do cálculo real (`marginShort`); nos exemplos, do perfil do
 * mercado de bairro.
 */
export function isMarginShort(business: { marginShort?: boolean; templateId: string }): boolean {
  return business.marginShort ?? business.templateId === "mercado";
}
