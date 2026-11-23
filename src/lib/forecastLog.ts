/**
 * Diário de previsões do negócio próprio: mede o acerto da Preflux com os dados reais do lojista.
 *
 * Em cada dia em que o app é aberto, guarda o saldo daquele dia e o que a previsão dizia para
 * daqui a 7, 15 e 30 dias. Quando essas datas chegam, o saldo registrado nelas é comparado com o
 * previsto. Assim o piloto mede o acerto sem planilha manual, e o histórico vai no backup.
 *
 * O "saldo real" só conta quando foi conferido naquele dia (`confirmed`): o lojista digitou o saldo
 * do banco ou importou o extrato. O saldo que o app calcula sozinho depende de tudo ter sido
 * lançado; num teste, uma única venda lançada sem as despesas dava um "acerto" falso.
 */
import type { ForecastPoint } from "../data/mockData";
import { isoAddDays } from "../data/mockData";

export const FORECAST_LOG_KEY = "preflux-forecast-log";
export const FORECAST_HORIZONS = [7, 15, 30] as const;
export type ForecastHorizon = (typeof FORECAST_HORIZONS)[number];
const MAX_SNAPSHOTS = 400;

export interface ForecastTarget {
  h: ForecastHorizon;
  date: string;
  central: number;
  lower: number;
  upper: number;
}

export interface ForecastSnapshot {
  /** Dia em que a previsão foi vista (AAAA-MM-DD). */
  date: string;
  /** Saldo do app nesse dia: é o "saldo real" usado para conferir previsões antigas. */
  balance: number;
  /** O saldo foi conferido com o banco nesse dia (digitado ou vindo do extrato). */
  confirmed?: boolean;
  targets: ForecastTarget[];
}

const round2 = (v: number) => Math.round(v * 100) / 100;

/**
 * Registra (ou atualiza) o retrato do dia. Um dia tem um só retrato: o último estado visto, que
 * já inclui o que foi lançado no dia. Devolve o mesmo array quando nada mudou (evita gravações).
 */
export function recordSnapshot(
  log: ForecastSnapshot[],
  input: { today: string; balance: number; confirmed: boolean; forecast: ForecastPoint[] },
): ForecastSnapshot[] {
  const byDate = new Map(input.forecast.map((p) => [p.date, p]));
  const targets: ForecastTarget[] = [];
  for (const h of FORECAST_HORIZONS) {
    const date = isoAddDays(input.today, h);
    const p = byDate.get(date);
    if (p) targets.push({ h, date, central: round2(p.central), lower: round2(p.lower), upper: round2(p.upper) });
  }
  const snap: ForecastSnapshot = {
    date: input.today,
    balance: round2(input.balance),
    confirmed: input.confirmed,
    targets,
  };
  const last = log[log.length - 1];
  if (last && last.date === snap.date) {
    if (JSON.stringify(last) === JSON.stringify(snap)) return log;
    return [...log.slice(0, -1), snap];
  }
  // Mantém a ordem por data mesmo que o relógio do aparelho tenha voltado atrás.
  const next = [...log.filter((s) => s.date !== snap.date), snap].sort((a, b) => a.date.localeCompare(b.date));
  return next.length > MAX_SNAPSHOTS ? next.slice(next.length - MAX_SNAPSHOTS) : next;
}

/** Lê o diário guardado, descartando entradas malformadas. */
export function parseForecastLog(raw: unknown): ForecastSnapshot[] {
  if (!Array.isArray(raw)) return [];
  const iso = /^\d{4}-\d{2}-\d{2}$/;
  return raw.filter(
    (s): s is ForecastSnapshot =>
      !!s &&
      typeof s.date === "string" &&
      iso.test(s.date) &&
      Number.isFinite(s.balance) &&
      (s.confirmed === undefined || typeof s.confirmed === "boolean") &&
      Array.isArray(s.targets) &&
      s.targets.every(
        (t: ForecastTarget) =>
          FORECAST_HORIZONS.includes(t?.h) &&
          typeof t.date === "string" &&
          iso.test(t.date) &&
          [t.central, t.lower, t.upper].every(Number.isFinite),
      ),
  );
}

export interface HorizonAccuracy {
  h: ForecastHorizon;
  /** Quantas previsões já chegaram à data e têm saldo registrado nela. */
  n: number;
  /** Erro médio absoluto da Preflux, em R$. */
  meanAbsError: number;
  /** Erro médio de supor que o saldo fica igual ao do dia da previsão (referência simples). */
  naiveMeanAbsError: number;
  /** Fração das vezes em que o saldo real caiu dentro da faixa prevista (0–1). */
  insideBand: number;
}

/** Saldos conferidos com o banco, por dia: a única base honesta para medir o acerto. */
function confirmedBalances(log: ForecastSnapshot[]) {
  return new Map(log.filter((s) => s.confirmed).map((s) => [s.date, s.balance]));
}

/** Compara cada previsão com o saldo conferido no dia previsto. */
export function evaluateForecastLog(log: ForecastSnapshot[]): HorizonAccuracy[] {
  const balanceOn = confirmedBalances(log);
  const out: HorizonAccuracy[] = [];
  for (const h of FORECAST_HORIZONS) {
    let n = 0, err = 0, naive = 0, inside = 0;
    for (const s of log) {
      const t = s.targets.find((x) => x.h === h);
      if (!t) continue;
      const actual = balanceOn.get(t.date);
      if (actual === undefined) continue;
      n += 1;
      err += Math.abs(actual - t.central);
      naive += Math.abs(actual - s.balance);
      if (actual >= t.lower && actual <= t.upper) inside += 1;
    }
    if (n > 0) out.push({ h, n, meanAbsError: err / n, naiveMeanAbsError: naive / n, insideBand: inside / n });
  }
  return out;
}

/** CSV para análise fora do app (uma linha por previsão; saldo real só quando conferido). */
export function forecastLogCsv(log: ForecastSnapshot[]): string {
  const balanceOn = confirmedBalances(log);
  const rows = [
    "data_previsao,saldo_no_dia,saldo_conferido,horizonte_dias,data_alvo,previsto_central,faixa_min,faixa_max,saldo_real_na_data",
  ];
  for (const s of log) {
    for (const t of s.targets) {
      const actual = balanceOn.get(t.date);
      rows.push(
        [s.date, s.balance, s.confirmed ? "sim" : "nao", t.h, t.date, t.central, t.lower, t.upper, actual ?? ""].join(","),
      );
    }
  }
  return rows.join("\n");
}
