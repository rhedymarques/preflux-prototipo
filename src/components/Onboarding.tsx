import { useMemo, useRef, useState } from "react";
import { parseCustomCSV } from "../lib/csvParser";
import { parseCustomOFX, SAMPLE_OFX_STATEMENT } from "../lib/ofxParser";
import { getBrazilBillTemplates, type TaxRegime } from "../lib/brazilCalendar";
import { PrefluxIcon, PrefluxWordmark } from "./PrefluxBrand";
import {
  ArrowLeft,
  ArrowRight,
  Building2,
  Check,
  Download,
  FileSpreadsheet,
  HandHeart,
  Link2,
  Plus,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
} from "lucide-react";
import {
  SEGMENTS,
  TENURES,
  buildCustomBusiness,
  segmentDefaults,
  type CustomProfile,
} from "../lib/customBusiness";
import { formatBRL, formatShortDate, parseBRL, parseSignedBRL } from "../lib/format";
import { summarize } from "../lib/forecast";

const steps = 5;

interface BillRow {
  id: string;
  label: string;
  amount: string;
  day: number;
}

const defaultBills: BillRow[] = [
  { id: "aluguel", label: "Aluguel", amount: "3.200,00", day: 5 },
  { id: "fornecedor", label: "Fornecedor", amount: "4.800,00", day: 10 },
  { id: "folha", label: "Folha de pagamento", amount: "5.500,00", day: 5 },
];

const toRows = (profile?: CustomProfile | null): BillRow[] =>
  profile
    ? profile.bills.map((b) => ({
        id: b.id,
        label: b.label,
        amount: formatBRL(b.amount).replace("R$ ", ""),
        day: b.day,
      }))
    : defaultBills;

export function Onboarding({
  onComplete,
  onSkip,
  initialProfile,
}: {
  /** `statementAsOf`: o saldo veio do extrato e não foi alterado; é a data a que ele se refere. */
  onComplete: (profile: CustomProfile, opts?: { statementAsOf?: string }) => void;
  onSkip: () => void;
  initialProfile?: CustomProfile | null;
}) {
  const initSeg = initialProfile?.segment ?? "Bar e restaurante";
  const initDef = segmentDefaults(initSeg);
  const [step, setStep] = useState(1);
  const [source, setSource] = useState<"connect" | "file" | "assist">(
    initialProfile?.source ?? "connect",
  );
  const [sampleFileLoaded, setSampleFileLoaded] = useState<string | null>(null);
  const [csvError, setCsvError] = useState<string | null>(null);
  const [taxRegime, setTaxRegime] = useState<TaxRegime>(
    initialProfile?.taxRegime ?? "Simples Nacional",
  );

  // Resultado da última importação: totais diários (para o modelo) e linhas (para o Caixa).
  // Saldo preenchido pelo extrato: se o lojista não mexer nele, vale para a data do extrato.
  const [statementBalance, setStatementBalance] = useState<{ text: string; asOf: string | null } | null>(
    null,
  );
  const [imported, setImported] = useState<
    Pick<CustomProfile, "dailyHistory" | "importedTransactions" | "importedBillKeys" | "historyDays">
  >({
    dailyHistory: initialProfile?.dailyHistory,
    importedTransactions: initialProfile?.importedTransactions,
    importedBillKeys: initialProfile?.importedBillKeys,
    historyDays: initialProfile?.historyDays,
  });

  const applyCsvText = (text: string, fileName: string) => {
    setCsvError(null);
    const res = parseCustomCSV(text, fileName);
    if (!res.success) {
      setCsvError(res.error || "Erro ao processar o arquivo CSV.");
      return;
    }
    setImported({
      dailyHistory: res.dailyHistory,
      importedTransactions: res.transactions,
      importedBillKeys: res.importedBillKeys,
      historyDays: Math.max(14, res.dailyHistory.length),
    });
    setSampleFileLoaded(
      `${fileName} (${res.validRows} linhas · ${res.bills.length} contas identificadas)`,
    );
    if (res.bills.length > 0) {
      setBills(
        res.bills.map((b) => ({
          id: b.id,
          label: b.label,
          amount: formatBRL(b.amount).replace("R$ ", ""),
          day: b.day,
        })),
      );
      setSkipBills(false);
    }
    if (res.estimatedMonthlySales > 0) {
      setMonthlySalesText(formatBRL(res.estimatedMonthlySales).replace("R$ ", ""));
    }
  };

  const applyOfxText = (text: string, fileName: string) => {
    setCsvError(null);
    const res = parseCustomOFX(text, fileName);
    if (!res.success) {
      setCsvError(res.error || "Erro ao processar o extrato .OFX.");
      return;
    }
    const dedupNote =
      res.acquirerSettlementCount > 0
        ? ` · ${res.acquirerSettlementCount} liquidações de maquininha/app conciliadas sem dupla contagem`
        : "";
    setSampleFileLoaded(
      `Extrato ${fileName} (Banco ${res.bankId} · ${res.validRows} lançamentos · ${res.bills.length} compromissos${dedupNote})`,
    );
    setImported({
      dailyHistory: res.dailyHistory,
      importedTransactions: res.transactions,
      importedBillKeys: res.importedBillKeys,
      historyDays: Math.max(14, res.historyDaysObserved),
    });
    if (res.ledgerBalance !== null) {
      const balanceText = formatBRL(res.ledgerBalance).replace("R$ ", "");
      setInitialBalanceText(balanceText);
      // O extrato de exemplo é fictício: a data dele não vale como data do saldo.
      setStatementBalance({
        text: balanceText,
        asOf: text === SAMPLE_OFX_STATEMENT ? null : res.ledgerBalanceDate,
      });
    }
    if (res.estimatedMonthlySales > 0) {
      setMonthlySalesText(formatBRL(res.estimatedMonthlySales).replace("R$ ", ""));
    }
    if (res.bills.length > 0) {
      setBills(
        res.bills.map((b) => ({
          id: b.id,
          label: b.label,
          amount: formatBRL(b.amount).replace("R$ ", ""),
          day: b.day,
        })),
      );
      setSkipBills(false);
    }
  };

  const [name, setName] = useState(initialProfile?.name ?? "");
  const [segment, setSegment] = useState<CustomProfile["segment"]>(initSeg);
  const [tenure, setTenure] = useState<CustomProfile["tenure"]>(
    initialProfile?.tenure ?? "Mais de 2 anos",
  );
  const [initialBalanceText, setInitialBalanceText] = useState(() =>
    formatBRL(initialProfile?.initialBalance ?? initDef.initialBalance).replace("R$ ", ""),
  );
  const [monthlySalesText, setMonthlySalesText] = useState(() =>
    formatBRL(initialProfile?.monthlySales ?? initDef.monthlySales).replace("R$ ", ""),
  );
  const [bills, setBills] = useState<BillRow[]>(() => toRows(initialProfile));
  const [skipBills, setSkipBills] = useState(false);
  const [nameError, setNameError] = useState(false);

  const applyRegimeTemplate = (regime: TaxRegime) => {
    setTaxRegime(regime);
    setSkipBills(false);
    const sales = Math.max(5000, parseBRL(monthlySalesText));
    const tpl = getBrazilBillTemplates(regime, sales);
    setBills(
      tpl.map((b) => ({
        id: b.id,
        label: b.label,
        amount: formatBRL(b.amount).replace("R$ ", ""),
        day: b.day,
      })),
    );
  };

  const parsedBills = useMemo(
    () =>
      skipBills
        ? []
        : bills
            .map((b) => ({
              id: b.id,
              label: b.label.trim() || "Conta fixa",
              amount: parseBRL(b.amount),
              day: b.day,
            }))
            .filter((b) => b.amount > 0),
    [bills, skipBills],
  );

  const profile: CustomProfile = useMemo(
    () => ({
      name: name.trim(),
      segment,
      tenure,
      taxRegime,
      source,
      initialBalance: parseSignedBRL(initialBalanceText),
      monthlySales: Math.max(1000, parseBRL(monthlySalesText)),
      coverageMode: parsedBills.length > 0 ? "full_cash" : "sales_only",
      ...imported,
      bills: parsedBills,
    }),
    [name, segment, tenure, taxRegime, source, initialBalanceText, monthlySalesText, parsedBills, imported],
  );

  const handleSegmentChange = (nextSeg: CustomProfile["segment"]) => {
    setSegment(nextSeg);
    const def = segmentDefaults(nextSeg);
    setInitialBalanceText(formatBRL(def.initialBalance).replace("R$ ", ""));
    setMonthlySalesText(formatBRL(def.monthlySales).replace("R$ ", ""));
  };

  const next = () => {
    if (step === 2 && !name.trim()) {
      setNameError(true);
      return;
    }
    if (step === steps)
      onComplete(
        profile,
        statementBalance && statementBalance.text === initialBalanceText && statementBalance.asOf
          ? { statementAsOf: statementBalance.asOf }
          : undefined,
      );
    else setStep((s) => s + 1);
  };

  const updateBill = (id: string, patch: Partial<BillRow>) => {
    setSkipBills(false);
    setBills((rows) => rows.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  };

  return (
    <div className="flex h-full flex-col bg-white">
      <div className="flex h-14 shrink-0 items-center justify-between px-4">
        <div className="flex items-center gap-1">
          {step > 1 && (
            <button
              onClick={() => setStep((s) => s - 1)}
              className="-ml-2 grid size-11 place-items-center rounded-full text-primary"
              aria-label="Voltar"
            >
              <ArrowLeft className="size-5" />
            </button>
          )}
          <span className="text-[11px] font-semibold uppercase tracking-[0.12em] text-muted">
            Passo {step} de {steps}
          </span>
        </div>
        <button
          onClick={onSkip}
          className="inline-flex min-h-11 items-center gap-1 rounded-full px-3 text-xs font-semibold text-primary hover:bg-surface-2"
        >
          Pular <ArrowRight className="size-3.5" aria-hidden />
        </button>
      </div>
      <div className="h-1 bg-surface-3">
        <span
          className="block h-full bg-primary transition-all"
          style={{ width: `${(step / steps) * 100}%` }}
        />
      </div>
      <main className="no-scrollbar flex-1 overflow-y-auto px-5 py-6">
        {step === 1 && <Welcome />}
        {step === 2 && (
          <AboutBusiness
            name={name}
            segment={segment}
            tenure={tenure}
            initialBalance={initialBalanceText}
            monthlySales={monthlySalesText}
            nameError={nameError}
            onName={(v) => {
              setName(v);
              if (v.trim()) setNameError(false);
            }}
            onSegment={handleSegmentChange}
            onTenure={setTenure}
            onInitialBalance={setInitialBalanceText}
            onMonthlySales={setMonthlySalesText}
          />
        )}
        {step === 3 && (
          <Sources
            source={source}
            onChange={setSource}
            sampleFileLoaded={sampleFileLoaded}
            csvError={csvError}
            onLoadCsvText={applyCsvText}
            onLoadOfxText={applyOfxText}
          />
        )}
        {step === 4 && (
          <KnownBills
            bills={bills}
            taxRegime={taxRegime}
            onApplyRegime={applyRegimeTemplate}
            onChange={updateBill}
            onRemove={(id) => setBills((rows) => rows.filter((r) => r.id !== id))}
            onAdd={() => {
              setSkipBills(false);
              setBills((rows) => [
                ...rows,
                { id: `conta-${Date.now()}`, label: "", amount: "", day: 15 },
              ]);
            }}
          />
        )}
        {step === 5 && <Ready profile={profile} />}
      </main>
      <footer className="shrink-0 border-t border-line bg-white px-5 pb-5 pt-3">
        <button
          onClick={next}
          className="flex h-12 w-full items-center justify-center gap-2 rounded-full bg-primary text-sm font-semibold text-white"
        >
          {step === 1
            ? initialProfile
              ? "Revisar meu negócio"
              : "Cadastrar meu negócio"
            : step === steps
              ? "Ver previsão"
              : "Continuar"}{" "}
          <ArrowRight className="size-4" aria-hidden />
        </button>
        {step === 1 && (
          <button
            onClick={onSkip}
            className="mt-1 min-h-11 w-full rounded-full text-xs font-semibold text-primary hover:bg-surface-2"
          >
            {initialProfile ? "Cancelar" : "Ver exemplos fictícios primeiro"}
          </button>
        )}
        {step === 4 && (
          <button
            onClick={() => {
              setSkipBills(true);
              setStep(5);
            }}
            className="mt-1 h-11 w-full text-xs font-semibold text-muted"
          >
            Pular por enquanto
          </button>
        )}
        <p className="mt-3 text-center text-[11px] text-muted">
          Protótipo · nenhuma conexão real é feita
        </p>
      </footer>
    </div>
  );
}

function Welcome() {
  return (
    <div className="flex min-h-[420px] flex-col items-center justify-center text-center">
      <PrefluxIcon title="Ícone do Preflux" className="size-20" />
      <PrefluxWordmark className="mt-6 text-[38px] tracking-[-.05em]" />
      <h1 className="mt-5 text-[25px] font-bold leading-tight text-ink">
        Antecipe cenários.
        <br />
        Decida com clareza.
      </h1>
      <p className="mt-3 max-w-[300px] text-sm leading-relaxed text-muted">
        Entenda como seu caixa pode ficar e compare caminhos antes de agir.
      </p>
    </div>
  );
}

function AboutBusiness({
  name,
  segment,
  tenure,
  initialBalance,
  monthlySales,
  nameError,
  onName,
  onSegment,
  onTenure,
  onInitialBalance,
  onMonthlySales,
}: {
  name: string;
  segment: CustomProfile["segment"];
  tenure: CustomProfile["tenure"];
  initialBalance: string;
  monthlySales: string;
  nameError: boolean;
  onName: (v: string) => void;
  onSegment: (v: CustomProfile["segment"]) => void;
  onTenure: (v: CustomProfile["tenure"]) => void;
  onInitialBalance: (v: string) => void;
  onMonthlySales: (v: string) => void;
}) {
  const presets: { label: string; seg: CustomProfile["segment"] }[] = [
    { label: "Padaria da Ana", seg: "Alimentação" },
    { label: "Boteco da Vila", seg: "Bar e restaurante" },
    { label: "Ateliê Sol", seg: "Loja de roupas" },
  ];

  return (
    <div>
      <Header
        eyebrow="Primeiros passos"
        title="Sobre o seu negócio"
        text="Essas informações ajudam a deixar a previsão mais parecida com a sua realidade."
      />
      <div className="mt-6 space-y-4">
        <div>
          <label className="block text-xs font-semibold text-ink">
            Nome do negócio
            <input
              value={name}
              autoFocus
              onChange={(e) => onName(e.target.value)}
              placeholder="Ex.: Padaria da Ana"
              aria-invalid={nameError}
              aria-describedby={nameError ? "nome-erro" : undefined}
              className={`${inputClass} ${nameError ? "border-risk" : "border-line"}`}
            />
          </label>
          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] text-muted">Exemplos rápidos:</span>
            {presets.map((p) => (
              <button
                key={p.label}
                type="button"
                onClick={() => {
                  onName(p.label);
                  onSegment(p.seg);
                }}
                className="rounded-full border border-line bg-surface px-2.5 py-1 text-[11px] font-semibold text-primary hover:bg-surface-2"
              >
                {p.label}
              </button>
            ))}
          </div>
        </div>
        {nameError && (
          <p id="nome-erro" className="-mt-2 text-xs font-semibold text-risk">
            Informe o nome do negócio para continuar.
          </p>
        )}
        <label className="block text-xs font-semibold text-ink">
          Segmento
          <select
            value={segment}
            onChange={(e) => onSegment(e.target.value as CustomProfile["segment"])}
            className={`${inputClass} border-line bg-white`}
          >
            {SEGMENTS.map((o) => (
              <option key={o}>{o}</option>
            ))}
          </select>
        </label>
        <label className="block text-xs font-semibold text-ink">
          Há quanto tempo vende?
          <select
            value={tenure}
            onChange={(e) => onTenure(e.target.value as CustomProfile["tenure"])}
            className={`${inputClass} border-line bg-white`}
          >
            {TENURES.map((o) => (
              <option key={o}>{o}</option>
            ))}
          </select>
        </label>
        <div className="grid grid-cols-2 gap-2.5">
          <label className="block text-xs font-semibold text-ink">
            Saldo hoje (R$)
            <span className="mt-2 flex h-12 items-center rounded-2xl border border-line bg-white px-3 focus-within:border-primary">
              <span className="text-xs text-muted">R$</span>
              <input
                inputMode="decimal"
                value={initialBalance}
                // O saldo pode estar negativo (cheque especial): o sinal de menos é aceito.
                onChange={(e) => onInitialBalance(e.target.value.replace(/[^\d.,−-]/g, ""))}
                placeholder="4.000,00"
                className="min-w-0 flex-1 bg-transparent px-1.5 text-sm font-semibold tabular-nums text-ink outline-none"
              />
            </span>
          </label>
          <label className="block text-xs font-semibold text-ink">
            Vendas / mês (R$)
            <span className="mt-2 flex h-12 items-center rounded-2xl border border-line bg-white px-3 focus-within:border-primary">
              <span className="text-xs text-muted">R$</span>
              <input
                inputMode="decimal"
                value={monthlySales}
                onChange={(e) => onMonthlySales(e.target.value.replace(/[^\d.,]/g, ""))}
                placeholder="50.000,00"
                className="min-w-0 flex-1 bg-transparent px-1.5 text-sm font-semibold tabular-nums text-ink outline-none"
              />
            </span>
          </label>
        </div>
      </div>
    </div>
  );
}

function downloadCsvTemplate() {
  const csv = [
    "data,descricao,tipo,categoria,forma_pagamento,valor_brl",
    "2026-09-15,Vendas do dia no Pix,entrada,Vendas,Pix,890.00",
    "2026-09-15,Vendas no cartao de credito,entrada,Vendas,Credito a vista,1240.00",
    "2026-09-20,Fornecedor de bebidas,saida,Fornecedor,Boleto,3200.00",
    "2026-10-05,Aluguel do imovel,saida,Aluguel,Boleto,3500.00",
  ].join("\n");
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = "modelo-planilha-preflux.csv";
  a.click();
  URL.revokeObjectURL(url);
}

const CSV_SAMPLE_TEXT = [
  "data,descricao,tipo,categoria,forma_pagamento,valor_brl",
  "2026-09-15,Vendas do dia no Pix,entrada,Vendas,Pix,890.00",
  "2026-09-15,Vendas no cartao de credito,entrada,Vendas,Credito a vista,1240.00",
  "2026-09-18,Vendas balcao e delivery,entrada,Vendas,Delivery (app),1650.00",
  "2026-09-20,Fornecedor de insumos,saida,Fornecedor,Boleto,3200.00",
  "2026-10-05,Aluguel do imovel comercial,saida,Aluguel,Boleto,3500.00",
  "2026-10-05,Folha de pagamento e encargos,saida,Folha,Boleto,4800.00",
].join("\n");

function Sources({
  source,
  onChange,
  sampleFileLoaded,
  csvError,
  onLoadCsvText,
  onLoadOfxText,
}: {
  source: string;
  onChange: (value: "connect" | "file" | "assist") => void;
  sampleFileLoaded: string | null;
  csvError: string | null;
  onLoadCsvText: (text: string, fileName: string) => void;
  onLoadOfxText: (text: string, fileName: string) => void;
}) {
  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (ev) => {
      const text = ev.target?.result;
      if (typeof text === "string") {
        if (file.name.toLowerCase().endsWith(".ofx") || /<OFX/i.test(text)) {
          onLoadOfxText(text, file.name);
        } else {
          onLoadCsvText(text, file.name);
        }
      }
    };
    reader.readAsText(file, "utf-8");
  };

  const cards = [
    {
      id: "connect",
      Icon: Link2,
      title: "Conectar maquininha ou banco",
      text: "Maquininha A, Banco B e outros provedores genéricos.",
      tag: "simulado",
    },
    {
      id: "file",
      Icon: FileSpreadsheet,
      title: "Importar Extrato (.OFX) ou Planilha (.CSV)",
      text: "Compatível com extratos bancários PJ (.OFX) e planilhas de vendas e contas (.CSV).",
      tag: "extrato .ofx ou planilha .csv real",
    },
    {
      id: "assist",
      Icon: HandHeart,
      title: "Preencher com ajuda da equipe Preflux",
      text: "Nesta fase, nossa equipe ajuda a registrar vendas e contas.",
      tag: "atendimento assistido",
    },
  ] as const;

  return (
    <div>
      <Header
        eyebrow="Seus dados"
        title="De onde vêm seus dados?"
        text="Escolha uma forma para começar. Você poderá adicionar outras depois."
      />
      <div className="mt-6 space-y-3">
        {cards.map(({ id, Icon, title, text, tag }) => (
          <div
            key={id}
            className={`w-full rounded-[20px] border p-4 text-left ${source === id ? "border-primary bg-surface-2 ring-1 ring-primary/20" : "border-line bg-white"}`}
          >
            <button
              type="button"
              onClick={() => onChange(id)}
              className="flex w-full items-start gap-3 text-left"
            >
              <span
                className={`grid size-11 shrink-0 place-items-center rounded-xl ${source === id ? "bg-primary text-white" : "bg-surface-3 text-primary"}`}
              >
                <Icon className="size-5" />
              </span>
              <div className="flex-1">
                <p className="text-sm font-semibold text-ink">{title}</p>
                <p className="mt-1 text-xs leading-relaxed text-muted">{text}</p>
                <span className="mt-2 inline-block text-[10px] font-bold uppercase tracking-wide text-primary">
                  {tag}
                </span>
              </div>
              {source === id && <Check className="size-5 text-primary" />}
            </button>
            {id === "file" && source === id && (
              <div className="mt-3 space-y-2 border-t border-line pt-3">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".ofx,.csv,text/csv,text/plain,application/x-ofx"
                  className="hidden"
                  onChange={handleFileChange}
                />
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-primary px-3 text-xs font-semibold text-white transition hover:bg-primary/90"
                >
                  <Upload className="size-4" />
                  Selecionar arquivo .OFX ou .CSV do computador
                </button>
                <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                  <button
                    type="button"
                    onClick={() => onLoadOfxText(SAMPLE_OFX_STATEMENT, "extrato_itau_pj_set.ofx")}
                    className="flex min-h-11 items-center justify-center gap-1.5 rounded-xl border border-dashed border-primary/40 bg-white px-2.5 text-[11px] font-semibold text-primary hover:bg-surface"
                  >
                    <FileSpreadsheet className="size-3.5 shrink-0" />
                    Testar extrato .OFX (Itaú PJ)
                  </button>
                  <button
                    type="button"
                    onClick={() => onLoadCsvText(CSV_SAMPLE_TEXT, "caixa_setembro_exemplo.csv")}
                    className="flex min-h-11 items-center justify-center gap-1.5 rounded-xl border border-dashed border-primary/40 bg-white px-2.5 text-[11px] font-semibold text-primary hover:bg-surface"
                  >
                    <FileSpreadsheet className="size-3.5 shrink-0" />
                    Testar planilha .CSV
                  </button>
                </div>
                {sampleFileLoaded && (
                  <div className="rounded-xl border border-ok/30 bg-ok-soft p-2.5 text-xs font-medium text-ok">
                    ✓ {sampleFileLoaded}
                  </div>
                )}
                {csvError && (
                  <div className="rounded-xl border border-risk/30 bg-risk-soft p-2.5 text-xs font-medium text-risk">
                    ⚠️ {csvError}
                  </div>
                )}
                <button
                  type="button"
                  onClick={downloadCsvTemplate}
                  className="flex min-h-10 w-full items-center justify-center gap-1.5 rounded-xl text-xs font-semibold text-primary hover:bg-white/70"
                >
                  <Download className="size-3.5" /> Baixar modelo CSV vazio
                </button>
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

function KnownBills({
  bills,
  taxRegime,
  onApplyRegime,
  onChange,
  onRemove,
  onAdd,
}: {
  bills: BillRow[];
  taxRegime: TaxRegime;
  onApplyRegime: (regime: TaxRegime) => void;
  onChange: (id: string, patch: Partial<BillRow>) => void;
  onRemove: (id: string) => void;
  onAdd: () => void;
}) {
  const total = bills.reduce((sum, b) => sum + parseBRL(b.amount), 0);
  return (
    <div>
      <Header
        eyebrow="Saídas previstas · Calendário FEBRABAN"
        title="Contas que você já sabe"
        text="Informe valor e vencimento ou preencha em 1 clique com o calendário fiscal brasileiro."
      />
      <div className="mt-4 rounded-2xl border border-line bg-surface p-3">
        <p className="text-[11px] font-semibold uppercase tracking-wide text-primary">
          Templates fiscais brasileiros (1 clique)
        </p>
        <div className="mt-2 grid grid-cols-2 gap-2">
          {(["Simples Nacional", "MEI"] as const).map((reg) => {
            const active = taxRegime === reg;
            return (
              <button
                key={reg}
                type="button"
                onClick={() => onApplyRegime(reg)}
                className={`min-h-10 rounded-xl border px-2.5 py-1.5 text-left text-xs font-semibold transition ${
                  active
                    ? "border-primary bg-white text-primary shadow-sm"
                    : "border-line bg-white/70 text-ink hover:border-primary/40"
                }`}
              >
                <span className="block">{reg}</span>
                <span className="text-[10px] font-normal text-muted">
                  {reg === "Simples Nacional"
                    ? "Folha 5º d.u., FGTS 07, DAS 20"
                    : "DAS-MEI 20, Aluguel, Insumos"}
                </span>
              </button>
            );
          })}
        </div>
      </div>
      {bills.length === 0 && (
        <div className="mt-3 rounded-2xl border border-warn/40 bg-warn-soft p-3 text-xs leading-relaxed text-warn">
          <strong>Modo parcial (Somente Vendas):</strong> sem contas fixas informadas, o sistema
          projeta entradas mas trava conclusões sobre tomada de crédito por segurança.
        </div>
      )}
      <div className="mt-4 space-y-3">
        {bills.map((bill) => (
          <fieldset key={bill.id} className="rounded-2xl border border-line bg-white p-3">
            <legend className="sr-only">{bill.label || "Nova conta"}</legend>
            <div className="flex items-center gap-2">
              <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-surface-2 text-primary">
                <Building2 className="size-5" aria-hidden />
              </span>
              <input
                value={bill.label}
                onChange={(e) => onChange(bill.id, { label: e.target.value })}
                placeholder="Nome da conta"
                aria-label="Nome da conta"
                className="h-11 min-w-0 flex-1 rounded-xl px-2 text-sm font-semibold text-ink outline-none focus:bg-surface"
              />
              <button
                type="button"
                onClick={() => onRemove(bill.id)}
                aria-label={`Remover ${bill.label || "conta"}`}
                className="grid size-11 shrink-0 place-items-center rounded-full text-muted hover:bg-surface-2"
              >
                <Trash2 className="size-4" aria-hidden />
              </button>
            </div>
            <div className="mt-2 grid grid-cols-[1fr_96px] gap-2">
              <label className="block text-[11px] font-semibold text-muted">
                Valor mensal
                <span className="mt-1 flex h-11 items-center rounded-xl border border-line px-3 focus-within:border-primary">
                  <span className="text-sm text-muted">R$</span>
                  <input
                    inputMode="decimal"
                    value={bill.amount}
                    onChange={(e) =>
                      onChange(bill.id, { amount: e.target.value.replace(/[^\d.,]/g, "") })
                    }
                    placeholder="0,00"
                    className="min-w-0 flex-1 bg-transparent px-2 text-sm font-semibold tabular-nums text-ink outline-none"
                  />
                </span>
              </label>
              <label className="block text-[11px] font-semibold text-muted">
                Vence dia
                <select
                  value={bill.day}
                  onChange={(e) => onChange(bill.id, { day: Number(e.target.value) })}
                  className="mt-1 h-11 w-full rounded-xl border border-line bg-white px-2 text-sm font-semibold text-ink outline-none focus:border-primary"
                >
                  {Array.from({ length: 28 }, (_, i) => i + 1).map((d) => (
                    <option key={d} value={d}>
                      {String(d).padStart(2, "0")}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          </fieldset>
        ))}
        <button
          type="button"
          onClick={onAdd}
          className="flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl border border-dashed border-line-strong text-sm font-semibold text-primary"
        >
          <Plus className="size-4" aria-hidden /> Adicionar conta
        </button>
        <p className="text-right text-xs text-muted">
          Total por mês:{" "}
          <span className="font-semibold tabular-nums text-ink">{formatBRL(total)}</span>
        </p>
      </div>
    </div>
  );
}

function Ready({ profile }: { profile: CustomProfile }) {
  const preview = useMemo(() => {
    const { business, data } = buildCustomBusiness(profile);
    return { data, summary: summarize(business.forecast), level: business.status.level };
  }, [profile]);
  return (
    <div className="flex min-h-[420px] flex-col items-center justify-center text-center">
      <span className="relative grid size-20 place-items-center rounded-full bg-ok-soft text-ok">
        <Sparkles className="size-8" aria-hidden />
        <span className="absolute -right-1 -top-1 grid size-7 place-items-center rounded-full bg-ok text-white">
          <Check className="size-4" aria-hidden />
        </span>
      </span>
      <h1 className="mt-7 text-[27px] font-bold tracking-tight text-ink">
        Sua primeira previsão está pronta
      </h1>
      <p className="mt-3 max-w-[300px] text-sm leading-relaxed text-muted">
        Usamos as contas de {profile.name || "seu negócio"} e o ritmo de negócios parecidos para
        mostrar os próximos 60 dias.
      </p>
      <dl className="mt-5 grid w-full grid-cols-2 gap-2 text-left">
        <div className="rounded-2xl bg-surface p-3">
          <dt className="text-[11px] text-muted">Saldo hoje (estimado)</dt>
          <dd className="mt-1 text-sm font-bold tabular-nums text-ink">
            {formatBRL(preview.data.currentBalance)}
          </dd>
        </div>
        <div className="rounded-2xl bg-surface p-3">
          <dt className="text-[11px] text-muted">Menor saldo previsto</dt>
          <dd
            className={`mt-1 text-sm font-bold tabular-nums ${preview.summary.min.central < 0 ? "text-risk" : "text-ink"}`}
          >
            {formatBRL(preview.summary.min.central)} · {formatShortDate(preview.summary.min.date)}
          </dd>
        </div>
      </dl>
      <div className="mt-5 flex items-center gap-2 rounded-full bg-surface-2 px-4 py-2 text-xs font-semibold text-primary">
        <ShieldCheck className="size-4" aria-hidden /> Você pode ajustar tudo depois
      </div>
    </div>
  );
}

function Header({ eyebrow, title, text }: { eyebrow: string; title: string; text: string }) {
  return (
    <header>
      <p className="text-[11px] font-semibold uppercase tracking-[.12em] text-primary">{eyebrow}</p>
      <h1 className="mt-2 text-[27px] font-bold tracking-tight text-ink">{title}</h1>
      <p className="mt-2 text-sm leading-relaxed text-muted">{text}</p>
    </header>
  );
}

const inputClass =
  "mt-2 h-12 w-full rounded-2xl border px-4 text-sm outline-none focus:border-primary";
