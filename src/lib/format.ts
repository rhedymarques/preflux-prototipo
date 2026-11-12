const brl = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });

/** R$ 1.234,56 (com espaço comum para evitar quebras estranhas em leitores de tela). */
export function formatBRL(value: number) {
  return brl.format(value).replace(/\u00a0/g, " ");
}

export function formatSignedBRL(value: number) {
  if (Math.round(value) === 0) return formatBRL(0);
  return `${value > 0 ? "+" : "−"}${formatBRL(Math.abs(value))}`;
}

/** Rótulo curto para eixos: "R$ 12 mil", "−R$ 2,5 mil". */
export function formatAxisBRL(value: number) {
  const abs = Math.abs(value);
  const sign = value < 0 ? "−" : "";
  if (abs >= 1000) {
    const k = (abs / 1000).toLocaleString("pt-BR", { maximumFractionDigits: abs >= 10000 ? 0 : 1 });
    return `${sign}R$ ${k} mil`;
  }
  return `${sign}R$ ${Math.round(abs)}`;
}

export function formatPercent(value: number, digits = 0) {
  return `${(value * 100).toLocaleString("pt-BR", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  })}%`;
}

const toDate = (iso: string) => new Date(`${iso}T12:00:00Z`);

/** 15/09 */
export function formatShortDate(iso: string) {
  const d = toDate(iso);
  return `${String(d.getUTCDate()).padStart(2, "0")}/${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

const weekdayFmt = new Intl.DateTimeFormat("pt-BR", { weekday: "short", timeZone: "UTC" });
const longFmt = new Intl.DateTimeFormat("pt-BR", {
  day: "numeric",
  month: "long",
  timeZone: "UTC",
});

/** "ter., 13/10" */
export function formatDayLabel(iso: string) {
  const wd = weekdayFmt.format(toDate(iso)).replace(".", "");
  return `${wd.charAt(0).toUpperCase()}${wd.slice(1)}, ${formatShortDate(iso)}`;
}

/** "13 de outubro" */
export function formatLongDate(iso: string) {
  return longFmt.format(toDate(iso));
}

/** Converte "1.234,56" ou "1234.56" em número. */
/**
 * Como `parseBRL`, mas preserva o sinal: "-2.500", "−2.500" (sinal de menos tipográfico) e
 * "R$ -2.500,00" viram -2500. Para campos de saldo, que podem estar negativos (cheque especial).
 * `parseBRL` continua sempre não negativo, porque valores de venda, conta e lançamento não têm sinal.
 */
export function parseSignedBRL(text: string) {
  const negative = /^\s*(?:R\$\s*)?[-−]/.test(text) || /^\s*\(.*\)\s*$/.test(text);
  const value = parseBRL(text);
  return negative && value !== 0 ? -value : value;
}

export function parseBRL(text: string) {
  const clean = text.replace(/[^\d.,]/g, "");
  if (!clean) return 0;
  const normalized = clean.includes(",")
    ? clean.replace(/\./g, "").replace(",", ".")
    : /^\d{1,3}(\.\d{3})+$/.test(clean)
      ? clean.replace(/\./g, "")
      : clean;
  const value = Number(normalized);
  return Number.isFinite(value) ? Math.round(value * 100) / 100 : 0;
}
