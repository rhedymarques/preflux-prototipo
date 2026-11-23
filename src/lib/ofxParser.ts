import {
  MAX_IMPORTED_TRANSACTIONS,
  aggregateDailyHistory,
  type CustomBill,
  type DailyHistoryRow,
  type ImportedTransaction,
} from "./customBusiness";
import { parseNumericValue } from "./csvParser";
import { sanitizeLgpdDescription } from "./lgpd";

export interface OfxParseResult {
  success: boolean;
  error?: string;
  fileName: string;
  bankId: string;
  accountId: string;
  ledgerBalance: number | null;
  /** Dia a que o saldo do extrato se refere (`<DTASOF>` do `<LEDGERBAL>`), AAAA-MM-DD. */
  ledgerBalanceDate: string | null;
  totalRows: number;
  validRows: number;
  historyDaysObserved: number;
  totalInflow: number;
  totalOutflow: number;
  acquirerSettlementTotal: number;
  acquirerSettlementCount: number;
  estimatedMonthlySales: number;
  coverageMode: "sales_only" | "full_cash";
  bills: CustomBill[];
  /** Totais diários (sem as saídas que viraram contas fixas), para o modelo do servidor. */
  dailyHistory: DailyHistoryRow[];
  /** Conta identificada (id) → chave das saídas dela em `dailyHistory[].billOutflows`. */
  importedBillKeys: Record<string, string>;
  /** Todas as linhas válidas, mais recentes primeiro, para exibir no Caixa. */
  transactions: ImportedTransaction[];
  sampleEntries: Array<{
    id: string;
    date: string;
    desc: string;
    type: "entrada" | "saida";
    amount: number;
    reconciledAcquirer: boolean;
  }>;
}

const ACQUIRER_KEYWORDS = [
  "CIELO",
  "REDE",
  "REDECARD",
  "STONE",
  "PAGSEGURO",
  "PAGBANK",
  "GETNET",
  "SAFRAPAY",
  "INFINITEPAY",
  "MERCADOPAGO",
  "MERCADO PAGO",
  "SUMUP",
  "SIPAG",
  "VERO",
  "IFOOD",
  "99FOOD",
  "RAPPI",
];

/**
 * Higieniza descrições bancárias mascarando CPFs e CNPJs de terceiros (Conformidade LGPD Zero-PII).
 */
// Reexportado daqui por compatibilidade; a implementação fica em ./lgpd (também usada no CSV).
export { sanitizeLgpdDescription };

/**
 * Identifica se uma entrada de extrato bancário é uma liquidação de maquininha/delivery
 * para evitar dupla contagem com as vendas já registradas.
 */
export function isAcquirerSettlement(desc: string): boolean {
  const upper = (desc || "").toUpperCase();
  return ACQUIRER_KEYWORDS.some((kw) => upper.includes(kw));
}

function extractOfxTag(block: string, tag: string): string | null {
  const regex = new RegExp(`<${tag}>\\s*([^<\\r\\n]+)`, "i");
  const match = block.match(regex);
  return match ? match[1].trim() : null;
}

function parseOfxDate(raw: string | null): string {
  if (!raw) return "2026-09-15";
  const digits = raw.replace(/\D/g, "");
  if (digits.length >= 8) {
    const y = digits.slice(0, 4);
    const m = digits.slice(4, 6);
    const d = digits.slice(6, 8);
    return `${y}-${m}-${d}`;
  }
  return "2026-09-15";
}

function parseSignedOfxAmount(raw: string): number {
  const trimmed = raw.trim();
  const sign = trimmed.startsWith("-") ? -1 : 1;
  return sign * parseNumericValue(trimmed);
}

/**
 * Parser Universal de extratos bancários .OFX (compatível com Itaú, Bradesco, BB, Santander,
 * Caixa, Nubank PJ, Banco Inter, Cora, Sicredi, Sicoob, Stone e PagBank).
 */
export function parseCustomOFX(content: string, fileName = "extrato.ofx"): OfxParseResult {
  const emptyFail = (error: string): OfxParseResult => ({
    success: false,
    error,
    fileName,
    bankId: "",
    accountId: "",
    ledgerBalance: null,
    ledgerBalanceDate: null,
    totalRows: 0,
    validRows: 0,
    historyDaysObserved: 0,
    totalInflow: 0,
    totalOutflow: 0,
    acquirerSettlementTotal: 0,
    acquirerSettlementCount: 0,
    estimatedMonthlySales: 0,
    coverageMode: "sales_only",
    bills: [],
    dailyHistory: [],
      importedBillKeys: {},
    transactions: [],
    sampleEntries: [],
  });

  if (!content || (!/<OFX/i.test(content) && !/<STMTTRN>/i.test(content))) {
    return emptyFail("O arquivo selecionado não é um extrato .OFX válido.");
  }

  const bankId = extractOfxTag(content, "BANKID") || "BANCO-PJ";
  const rawAcct = extractOfxTag(content, "ACCTID") || "CONTA-PJ";
  const accountId = rawAcct.length > 4 ? `***${rawAcct.slice(-4)}` : rawAcct;

  let ledgerBalance: number | null = null;
  let ledgerBalanceDate: string | null = null;
  const ledgerBlockMatch = content.match(
    /<LEDGERBAL>([\s\S]*?)(?:<\/LEDGERBAL>|<AVAILBAL>|<\/STMTRS>|$)/i,
  );
  if (ledgerBlockMatch) {
    const balRaw = extractOfxTag(ledgerBlockMatch[1], "BALAMT");
    if (balRaw !== null) {
      ledgerBalance = Math.round(parseSignedOfxAmount(balRaw) * 100) / 100;
    }
    const asOf = (extractOfxTag(ledgerBlockMatch[1], "DTASOF") || "").match(/^(\d{4})(\d{2})(\d{2})/);
    if (asOf) {
      const iso = `${asOf[1]}-${asOf[2]}-${asOf[3]}`;
      const d = new Date(`${iso}T12:00:00Z`);
      if (!Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === iso) ledgerBalanceDate = iso;
    }
  }

  const trnRegex = /<STMTTRN>([\s\S]*?)(?:<\/STMTTRN>|(?=<STMTTRN>)|(?=<\/BANKTRANLIST>)|$)/gi;
  const blocks: string[] = [];
  let match: RegExpExecArray | null;
  while ((match = trnRegex.exec(content)) !== null) {
    blocks.push(match[1]);
  }

  let totalInflow = 0;
  let totalOutflow = 0;
  let acquirerSettlementTotal = 0;
  let acquirerSettlementCount = 0;
  const uniqueDates = new Set<string>();
  const billsMap = new Map<string, { label: string; amount: number; day: number }>();
  const sampleEntries: OfxParseResult["sampleEntries"] = [];
  const rows: { date: string; amount: number; isOut: boolean; billKey?: string }[] = [];

  blocks.forEach((block, idx) => {
    const amtRaw = extractOfxTag(block, "TRNAMT");
    if (!amtRaw) return;
    const signedAmt = parseSignedOfxAmount(amtRaw);
    const amount = Math.abs(signedAmt);
    if (amount < 0.01) return;

    const trnType = (extractOfxTag(block, "TRNTYPE") || "").toUpperCase();
    const dtPosted = parseOfxDate(extractOfxTag(block, "DTPOSTED"));
    const fitid = extractOfxTag(block, "FITID") || `ofx-${idx + 1}`;
    const rawMemo =
      extractOfxTag(block, "MEMO") || extractOfxTag(block, "NAME") || `Lançamento ${idx + 1}`;
    const cleanDesc = sanitizeLgpdDescription(rawMemo);

    const isOut = signedAmt < 0 || ["DEBIT", "PAYMENT", "FEE", "XFER_OUT"].includes(trnType);
    uniqueDates.add(dtPosted);
    const reconciledAcquirer = !isOut && isAcquirerSettlement(cleanDesc);
    let billKey: string | undefined;

    if (isOut) {
      totalOutflow += amount;
      const dayNum = Math.min(28, Math.max(1, parseInt(dtPosted.slice(8, 10), 10) || 10));
      const label =
        cleanDesc
          .replace(/^(PAGTO|BOLETO|DEB\s*AUT|PIX\s*ENVIADO)\s*[-:]?\s*/i, "")
          .trim() || cleanDesc;
      const key = `${label.slice(0, 28)}-${dayNum}`;
      billKey = key;
      const existing = billsMap.get(key);
      if (existing) {
        existing.amount += amount;
      } else {
        billsMap.set(key, { label: label.slice(0, 32), amount, day: dayNum });
      }
    } else {
      totalInflow += amount;
      if (reconciledAcquirer) {
        acquirerSettlementTotal += amount;
        acquirerSettlementCount += 1;
      }
    }

    rows.push({ date: dtPosted, amount, isOut, billKey });
    sampleEntries.push({
      id: fitid,
      date: dtPosted,
      desc: cleanDesc,
      type: isOut ? "saida" : "entrada",
      amount: Math.round(amount * 100) / 100,
      reconciledAcquirer,
    });
  });

  if (sampleEntries.length === 0) {
    return emptyFail("Nenhuma transação financeira válida foi encontrada no extrato .OFX.");
  }

  const topBills = Array.from(billsMap.entries())
    .sort((a, b) => b[1].amount - a[1].amount)
    .slice(0, 6);
  const bills: CustomBill[] = topBills.map(([, b], idx) => ({
    id: `ofx-bill-${idx + 1}`,
    label: b.label,
    amount: Math.round(b.amount),
    day: b.day,
  }));
  const dailyHistory = aggregateDailyHistory(rows, new Set(topBills.map(([key]) => key)));
  const transactions: ImportedTransaction[] = sampleEntries
    .map((e, idx) => ({
      id: `import-ofx-${idx}-${e.id}`,
      date: e.date,
      description: e.desc,
      category: e.type === "entrada" ? "Entrada do extrato" : "Saída do extrato",
      payment: e.reconciledAcquirer ? "Maquininha" : "Conta bancária",
      amount: e.type === "entrada" ? e.amount : -e.amount,
      origin: "extrato" as const,
    }))
    .sort((a, b) => b.date.localeCompare(a.date))
    .slice(0, MAX_IMPORTED_TRANSACTIONS);

  const daysSpan = Math.max(1, uniqueDates.size);
  const estimatedMonthlySales =
    totalInflow > 0 ? Math.round(totalInflow * (30 / Math.min(30, Math.max(7, daysSpan)))) : 0;
  const coverageMode: "sales_only" | "full_cash" =
    totalOutflow > 0 && bills.length > 0 ? "full_cash" : "sales_only";

  return {
    success: true,
    fileName,
    bankId,
    accountId,
    ledgerBalance,
    ledgerBalanceDate,
    totalRows: blocks.length,
    validRows: sampleEntries.length,
    historyDaysObserved: uniqueDates.size,
    totalInflow: Math.round(totalInflow),
    totalOutflow: Math.round(totalOutflow),
    acquirerSettlementTotal: Math.round(acquirerSettlementTotal),
    acquirerSettlementCount,
    estimatedMonthlySales,
    coverageMode,
    bills,
    dailyHistory,
    importedBillKeys: Object.fromEntries(topBills.map(([key], idx) => [`ofx-bill-${idx + 1}`, key])),
    transactions,
    sampleEntries: sampleEntries.slice(0, 8),
  };
}

export const SAMPLE_OFX_STATEMENT = `OFXHEADER:100
DATA:OFXSGML
VERSION:102
<OFX>
<BANKMSGSRSV1>
<STMTTRNRS>
<STMTRS>
<BANKACCTFROM>
<BANKID>0341
<ACCTID>44920-1
<ACCTTYPE>CHECKING
</BANKACCTFROM>
<BANKTRANLIST>
<STMTTRN>
<TRNTYPE>CREDIT
<DTPOSTED>20260911120000[-3:BRT]
<TRNAMT>6840.00
<FITID>20260911001
<MEMO>LIQUIDACAO CIELO CREDITO E DEBITO
</STMTTRN>
<STMTTRN>
<TRNTYPE>CREDIT
<DTPOSTED>20260914120000[-3:BRT]
<TRNAMT>4920.00
<FITID>20260914002
<MEMO>REPASSE SEMANAL IFOOD RESTAURANTES
</STMTTRN>
<STMTTRN>
<TRNTYPE>CREDIT
<DTPOSTED>20260915120000[-3:BRT]
<TRNAMT>3180.00
<FITID>20260915003
<MEMO>PIX RECEBIDO VENDAS BALCAO
</STMTTRN>
<STMTTRN>
<TRNTYPE>DEBIT
<DTPOSTED>20260905120000[-3:BRT]
<TRNAMT>-3600.00
<FITID>20260905004
<MEMO>PAGTO BOLETO ALUGUEL COMERCIAL
</STMTTRN>
<STMTTRN>
<TRNTYPE>DEBIT
<DTPOSTED>20260907120000[-3:BRT]
<TRNAMT>-5800.00
<FITID>20260907005
<MEMO>FOLHA DE PAGAMENTO E ENCARGOS
</STMTTRN>
<STMTTRN>
<TRNTYPE>DEBIT
<DTPOSTED>20260910120000[-3:BRT]
<TRNAMT>-6400.00
<FITID>20260910006
<MEMO>BOLETO FORNECEDOR DE BEBIDAS E INSUMOS
</STMTTRN>
<STMTTRN>
<TRNTYPE>DEBIT
<DTPOSTED>20260920120000[-3:BRT]
<TRNAMT>-2150.00
<FITID>20260920007
<MEMO>DAS SIMPLES NACIONAL
</STMTTRN>
</BANKTRANLIST>
<LEDGERBAL>
<BALAMT>5480.00
<DTASOF>20260915180000
</LEDGERBAL>
</STMTRS>
</STMTTRNRS>
</BANKMSGSRSV1>
</OFX>`;
