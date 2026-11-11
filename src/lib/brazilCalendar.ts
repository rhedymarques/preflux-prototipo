import type { CustomBill } from "./customBusiness";

/**
 * Feriados nacionais fixos (MM-DD). Os móveis FEBRABAN são calculados em `movableHolidaysISO`.
 */
const FIXED_HOLIDAYS_MMDD = new Set([
  "01-01", // Confraternização Universal
  "04-21", // Tiradentes
  "05-01", // Dia do Trabalhador
  "09-07", // Independência do Brasil
  "10-12", // Nossa Senhora Aparecida
  "11-02", // Finados
  "11-15", // Proclamação da República
  "11-20", // Consciência Negra
  "12-25", // Natal
]);

/** Domingo de Páscoa (UTC, meio-dia) pelo algoritmo gregoriano anônimo (Meeus/Jones/Butcher). */
export function easterSunday(year: number): Date {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const n = h + l - 7 * m + 114;
  return new Date(Date.UTC(year, Math.floor(n / 31) - 1, (n % 31) + 1, 12));
}

const movableCache = new Map<number, Set<string>>();

/**
 * Feriados bancários móveis FEBRABAN de um ano, derivados da Páscoa: segunda e terça de Carnaval
 * (48 e 47 dias antes), Sexta-Feira Santa (2 dias antes) e Corpus Christi (60 dias depois).
 * Calculados para qualquer ano, como no backend (`calendar_br.movable_holidays`).
 */
export function movableHolidaysISO(year: number): Set<string> {
  let cached = movableCache.get(year);
  if (!cached) {
    const easter = easterSunday(year).getTime();
    cached = new Set(
      [-48, -47, -2, 60].map((offset) =>
        new Date(easter + offset * 86_400_000).toISOString().slice(0, 10),
      ),
    );
    movableCache.set(year, cached);
  }
  return cached;
}

export type TaxRegime = "MEI" | "Simples Nacional";

/**
 * Verifica se uma data ISO (YYYY-MM-DD) é um dia útil bancário segundo a FEBRABAN.
 */
export function isBusinessDayISO(iso: string): boolean {
  const dt = new Date(`${iso}T12:00:00Z`);
  if (Number.isNaN(dt.getTime())) return true;
  const wd = dt.getUTCDay();
  if (wd === 0 || wd === 6) return false; // Domingo ou Sábado
  const mmdd = iso.slice(5, 10);
  if (FIXED_HOLIDAYS_MMDD.has(mmdd)) return false;
  if (movableHolidaysISO(dt.getUTCFullYear()).has(iso)) return false;
  return true;
}

/**
 * Se a data cair em sábado, domingo ou feriado nacional, avança para o próximo dia útil bancário.
 * Captura o "efeito segunda-feira" nas liquidações de cartão e vencimentos de boletos.
 */
export function nextBusinessDayISO(iso: string): string {
  const dt = new Date(`${iso}T12:00:00Z`);
  if (Number.isNaN(dt.getTime())) return iso;
  let curr = dt;
  for (let guard = 0; guard < 10; guard++) {
    const candidate = curr.toISOString().slice(0, 10);
    if (isBusinessDayISO(candidate)) return candidate;
    curr = new Date(curr.getTime() + 86_400_000);
  }
  return curr.toISOString().slice(0, 10);
}

/**
 * Calcula o 5º dia útil bancário de um determinado ano e mês (1–12).
 */
export function fifthBusinessDayOfMonth(year: number, month: number): number {
  let bdays = 0;
  for (let d = 1; d <= 15; d++) {
    const iso = `${year}-${String(month).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
    if (isBusinessDayISO(iso)) {
      bdays += 1;
      if (bdays === 5) return d;
    }
  }
  return 7;
}

/**
 * Gera os Templates Inteligentes de Obrigações Brasileiras (MEI ou Simples Nacional)
 * escalados pelo faturamento mensal informado pelo lojista.
 */
export function getBrazilBillTemplates(regime: TaxRegime, monthlySales: number): CustomBill[] {
  const sales = Math.max(5000, monthlySales || 50000);
  const round50 = (v: number) => Math.round(v / 50) * 50;

  if (regime === "MEI") {
    return [
      { id: "das-mei", label: "Guia DAS-MEI", amount: 81, day: 20 },
      {
        id: "aluguel-mei",
        label: "Aluguel comercial",
        amount: Math.max(1200, round50(sales * 0.08)),
        day: 5,
      },
      {
        id: "fornecedor-mei",
        label: "Fornecedor principal (insumos)",
        amount: Math.max(1500, round50(sales * 0.22)),
        day: 10,
      },
      {
        id: "luz-internet-mei",
        label: "Energia elétrica, água e internet",
        amount: Math.max(350, round50(sales * 0.03)),
        day: 15,
      },
    ];
  }

  const fifthBdaySept2026 = fifthBusinessDayOfMonth(2026, 9); // 08/09 devido ao feriado de 07/09
  return [
    {
      id: "folha-5du",
      label: "Folha de pagamento (5º dia útil)",
      amount: Math.max(3800, round50(sales * 0.14)),
      day: fifthBdaySept2026,
    },
    {
      id: "fgts-digital",
      label: "FGTS Digital / eSocial",
      amount: Math.max(450, round50(sales * 0.015)),
      day: 7,
    },
    {
      id: "aluguel-simples",
      label: "Aluguel comercial",
      amount: Math.max(2800, round50(sales * 0.07)),
      day: 5,
    },
    {
      id: "fornecedor-simples",
      label: "Fornecedores (boletos de estoque)",
      amount: Math.max(4200, round50(sales * 0.18)),
      day: 10,
    },
    {
      id: "energia-contador",
      label: "Energia, internet e contador",
      amount: Math.max(1100, round50(sales * 0.03)),
      day: 15,
    },
    {
      id: "das-simples",
      label: "DAS Simples Nacional",
      amount: Math.max(1500, round50(sales * 0.06)),
      day: 20,
    },
  ];
}
