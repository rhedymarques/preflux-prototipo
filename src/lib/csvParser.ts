import type { CustomBill } from "./customBusiness";
import { parseBRL } from "./format";

export interface CsvParseResult {
  success: boolean;
  error?: string;
  fileName: string;
  totalRows: number;
  validRows: number;
  totalInflow: number;
  totalOutflow: number;
  estimatedMonthlySales: number;
  bills: CustomBill[];
  sampleEntries: Array<{
    date: string;
    desc: string;
    type: "entrada" | "saida";
    amount: number;
  }>;
}

/**
 * Normaliza strings para comparação de cabeçalhos sem acento e em minúsculas.
 */
function normalizeHeader(h: string): string {
  return h
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9_]/g, "");
}

/**
 * Converte valor numérico de string em BRL ou float padrão.
 * Suporta: "1240.00", "1.240,00", "R$ 1.240,00", "-500,50".
 */
export function parseNumericValue(raw: string): number {
  if (!raw) return 0;
  const clean = raw.trim().replace(/^R\$\s*/i, "");
  // Se tem vírgula como separador decimal (formato brasileiro comum: 1.250,50 ou 250,50)
  if (clean.includes(",")) {
    return parseBRL(clean);
  }
  // Se tem ponto decimal (ex.: 1250.50)
  const num = parseFloat(clean.replace(/[^\d.-]/g, ""));
  return Number.isFinite(num) ? Math.abs(num) : 0;
}

/**
 * Extrai o dia do mês (1 a 31) a partir de formatos como YYYY-MM-DD, DD/MM/YYYY ou apenas número.
 */
function extractDay(raw: string): number {
  const clean = raw.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(clean)) {
    const d = parseInt(clean.slice(8, 10), 10);
    return d >= 1 && d <= 31 ? d : 15;
  }
  if (/^\d{2}\/\d{2}\/\d{4}$/.test(clean)) {
    const d = parseInt(clean.slice(0, 2), 10);
    return d >= 1 && d <= 31 ? d : 15;
  }
  const justNum = parseInt(clean, 10);
  if (justNum >= 1 && justNum <= 31) return justNum;
  return 15;
}

/**
 * Analisa o texto de uma planilha CSV com delimitador vírgula, ponto-e-vírgula ou tabulação.
 */
export function parseCustomCSV(text: string, fileName = "planilha.csv"): CsvParseResult {
  if (!text || !text.trim()) {
    return {
      success: false,
      error: "O arquivo CSV está vazio.",
      fileName,
      totalRows: 0,
      validRows: 0,
      totalInflow: 0,
      totalOutflow: 0,
      estimatedMonthlySales: 0,
      bills: [],
      sampleEntries: [],
    };
  }

  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !l.startsWith("#"));

  if (lines.length === 0) {
    return {
      success: false,
      error: "Nenhuma linha válida encontrada no arquivo.",
      fileName,
      totalRows: 0,
      validRows: 0,
      totalInflow: 0,
      totalOutflow: 0,
      estimatedMonthlySales: 0,
      bills: [],
      sampleEntries: [],
    };
  }

  // Detecta o separador da primeira linha (prioriza ; se presente e > ,, senão ,)
  const firstLine = lines[0];
  const countSemicolon = (firstLine.match(/;/g) || []).length;
  const countComma = (firstLine.match(/,/g) || []).length;
  const countTab = (firstLine.match(/\t/g) || []).length;

  let separator = ",";
  if (countSemicolon > countComma && countSemicolon > countTab) {
    separator = ";";
  } else if (countTab > countComma && countTab > countSemicolon) {
    separator = "\t";
  }

  const splitRow = (line: string): string[] => {
    // Parser simples que respeita aspas duplas básicas
    const parts: string[] = [];
    let current = "";
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const char = line[i];
      if (char === '"') {
        inQuotes = !inQuotes;
      } else if (char === separator && !inQuotes) {
        parts.push(current.trim());
        current = "";
      } else {
        current += char;
      }
    }
    parts.push(current.trim());
    return parts;
  };

  const headerCells = splitRow(lines[0]).map(normalizeHeader);

  // Mapeamento de colunas
  let dateIdx = headerCells.findIndex((h) => ["data", "date", "dia", "vencimento", "data_lancamento"].includes(h));
  let descIdx = headerCells.findIndex((h) => ["descricao", "desc", "historico", "label", "titulo"].includes(h));
  let typeIdx = headerCells.findIndex((h) => ["tipo", "type", "natureza", "dc", "operacao"].includes(h));
  let amountIdx = headerCells.findIndex((h) => ["valor", "valor_brl", "amount", "total", "saldo"].includes(h));

  let startRow = 1;
  // Se não encontrou cabeçalho conhecido, tenta assumir ordem padrão se a primeira linha tiver números
  if (dateIdx === -1 && amountIdx === -1) {
    dateIdx = 0;
    descIdx = 1;
    typeIdx = 2;
    amountIdx = 5;
    // Se a primeira linha já era dados (sem cabeçalho textual)
    if (/\d/.test(firstLine)) {
      startRow = 0;
    }
  } else {
    // Defaults razoáveis se faltou alguma
    if (dateIdx === -1) dateIdx = 0;
    if (descIdx === -1) descIdx = 1;
    if (amountIdx === -1) amountIdx = headerCells.length - 1;
  }

  let totalInflow = 0;
  let totalOutflow = 0;
  let validRows = 0;
  const billsMap = new Map<string, { label: string; amount: number; day: number }>();
  const sampleEntries: CsvParseResult["sampleEntries"] = [];

  for (let i = startRow; i < lines.length; i++) {
    const cells = splitRow(lines[i]);
    if (cells.length < 2) continue;

    const rawDate = cells[dateIdx] || "";
    const rawDesc = cells[descIdx] || `Lançamento ${i}`;
    const rawType = (cells[typeIdx] || "").toLowerCase();
    const rawAmount = cells[amountIdx] || "";

    const amount = parseNumericValue(rawAmount);
    if (amount <= 0) continue;

    // Classifica entrada ou saída
    const isOutflow =
      rawType.includes("saida") ||
      rawType.includes("debito") ||
      rawType.includes("despesa") ||
      rawType.includes("pagamento") ||
      rawType.startsWith("d") ||
      rawAmount.trim().startsWith("-");

    const entryType: "entrada" | "saida" = isOutflow ? "saida" : "entrada";

    if (entryType === "entrada") {
      totalInflow += amount;
    } else {
      totalOutflow += amount;
      const day = extractDay(rawDate);
      const cleanDesc = rawDesc.replace(/^Conta:\s*/i, "").slice(0, 32);
      const key = `${cleanDesc}-${day}`;
      const existing = billsMap.get(key);
      if (existing) {
        existing.amount += amount;
      } else {
        billsMap.set(key, { label: cleanDesc, amount, day });
      }
    }

    validRows++;
    if (sampleEntries.length < 5) {
      sampleEntries.push({
        date: rawDate,
        desc: rawDesc,
        type: entryType,
        amount,
      });
    }
  }

  if (validRows === 0) {
    return {
      success: false,
      error: "Nenhum valor numérico válido foi identificado nas colunas da planilha.",
      fileName,
      totalRows: lines.length - startRow,
      validRows: 0,
      totalInflow: 0,
      totalOutflow: 0,
      estimatedMonthlySales: 0,
      bills: [],
      sampleEntries: [],
    };
  }

  // Gera lista ordenada de contas a pagar (máximo 6 para o onboarding)
  const sortedBills: CustomBill[] = Array.from(billsMap.values())
    .sort((a, b) => b.amount - a.amount)
    .slice(0, 6)
    .map((b, idx) => ({
      id: `csv-bill-${idx + 1}`,
      label: b.label,
      amount: Math.round(b.amount),
      day: b.day,
    }));

  // Se houve entradas, estima o faturamento mensal (se foram poucos dias, escala para ~30 dias)
  const estimatedMonthlySales =
    totalInflow > 0
      ? validRows <= 7
        ? Math.round(totalInflow * 4.3)
        : Math.round(totalInflow)
      : 0;

  return {
    success: true,
    fileName,
    totalRows: lines.length - startRow,
    validRows,
    totalInflow: Math.round(totalInflow),
    totalOutflow: Math.round(totalOutflow),
    estimatedMonthlySales,
    bills: sortedBills,
    sampleEntries,
  };
}
