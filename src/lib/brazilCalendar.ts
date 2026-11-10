import type { CustomBill } from "./customBusiness";

/**
 * Feriados nacionais fixos (MM-DD) e móveis FEBRABAN (2025–2027)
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

const MOVABLE_HOLIDAYS_ISO = new Set([
  "2025-03-03",
  "2025-03-04",
  "2025-04-18",
  "2025-06-19",
  "2026-02-16",
  "2026-02-17",
  "2026-04-03",
  "2026-06-04",
  "2027-02-08",
  "2027-02-09",
  "2027-03-26",
  "2027-05-27",
]);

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
  if (MOVABLE_HOLIDAYS_ISO.has(iso)) return false;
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
