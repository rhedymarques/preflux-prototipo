import { useRef, useState, type FormEvent } from "react";
import { parseCustomCSV } from "../lib/csvParser";
import { parseCustomOFX, SAMPLE_OFX_STATEMENT } from "../lib/ofxParser";
import {
  loadMvpSession,
  requestOtpCode,
  saveMvpSession,
  verifyOtpCode,
  type MvpSession,
} from "../lib/apiClient";
import {
  ArrowLeft,
  CheckCircle2,
  ChevronRight,
  Download,
  FileText,
  KeyRound,
  LogOut,
  Plus,
  RefreshCw,
  Shield,
  Trash2,
  Unplug,
  Upload,
  X,
} from "lucide-react";
import type { Business, OperationalData } from "../data/mockData";
import {
  SEGMENTS,
  segmentDefaults,
  type CustomProfile,
} from "../lib/customBusiness";
import { formatBRL, parseBRL, parseSignedBRL } from "../lib/format";
import { segmentPrior } from "../lib/segmentPriors";
import { printExecutivePdfReport } from "../lib/report";
import {
  LAST_BACKUP_KEY,
  backupFileName,
  buildBackup,
  parseBackup,
  restoreBackup,
  type PrefluxBackup,
  type BackupSummary,
} from "../lib/backup";
import { evaluateForecastLog, forecastLogCsv, type ForecastSnapshot } from "../lib/forecastLog";
import { Card, Eyebrow, SectionTitle, SyntheticFooter } from "./ui";

type CustomSegment = CustomProfile["segment"];

interface ProfileProps {
  business: Business;
  data: OperationalData;
  customProfile: CustomProfile | null;
  onBack: () => void;
  /** `balanceTyped`: o lojista digitou o saldo (vale como saldo de agora, ancorado pelo App). */
  onUpdateProfile: (
    profile: CustomProfile,
    opts?: { balanceTyped?: boolean; statement?: { balance: number; asOf: string | null } },
  ) => void;
  onResetData: () => void;
  /** Diário de previsões do negócio próprio (mantido pelo App). */
  forecastLog?: ForecastSnapshot[];
  onLogout: () => void;
}

export function ProfileScreen({
  business,
  data,
  customProfile,
  onBack,
  onUpdateProfile,
  onResetData,
  forecastLog = [],
  onLogout,
}: ProfileProps) {
  const [confirm, setConfirm] = useState(false);
  const [synced, setSynced] = useState(false);
  const [bankConnected, setBankConnected] = useState(false);
  const [showAddSource, setShowAddSource] = useState(false);
  const [extraSources, setExtraSources] = useState<{ delivery: boolean; csv: boolean; ofx: boolean }>({
    delivery: business.templateId === "bar",
    csv: false,
    ofx: false,
  });
  const [exportedMsg, setExportedMsg] = useState(false);
  const [lastBackup, setLastBackup] = useState<string | null>(() => {
    try {
      return localStorage.getItem(LAST_BACKUP_KEY);
    } catch {
      return null;
    }
  });
  const [backupMsg, setBackupMsg] = useState<{ tone: "ok" | "risk"; text: string } | null>(null);
  const [restoreCandidate, setRestoreCandidate] = useState<{
    backup: PrefluxBackup;
    summary: BackupSummary;
  } | null>(null);
  const backupInput = useRef<HTMLInputElement>(null);
  const accuracy = evaluateForecastLog(forecastLog);
  const [csvStatusMsg, setCsvStatusMsg] = useState<string | null>(null);
  const csvFileRef = useRef<HTMLInputElement>(null);

  // Autenticação sem senha (OTP via e-mail ou WhatsApp)
  const [session, setSession] = useState<MvpSession | null>(() => loadMvpSession());
  const [authContact, setAuthContact] = useState(session?.user.contact ?? "");
  const [authStep, setAuthStep] = useState<"idle" | "code">("idle");
  const [otpInput, setOtpInput] = useState("");
  const [devOtpHint, setDevOtpHint] = useState<string | null>(null);
  const [authFeedback, setAuthFeedback] = useState<string | null>(null);

  const handleRequestCode = async (e: FormEvent) => {
    e.preventDefault();
    if (!authContact.trim()) return;
    setAuthFeedback(null);
    const res = await requestOtpCode(authContact.trim(), business.name);
    if (res.ok) {
      setAuthStep("code");
      if (res.devCode) {
        setDevOtpHint(res.devCode);
        setOtpInput(res.devCode);
      }
      setAuthFeedback(res.message);
    } else {
      setAuthFeedback(res.message);
    }
  };

  const handleVerifyCode = async (e: FormEvent) => {
    e.preventDefault();
    const res = await verifyOtpCode(authContact.trim(), otpInput.trim(), business.name);
    if (res.ok && res.session) {
      setSession(res.session);
      setAuthStep("idle");
      setDevOtpHint(null);
      setAuthFeedback("Sessão multi-empresa autenticada com sucesso.");
    } else {
      setAuthFeedback(res.error || "Código inválido.");
    }
  };

  const applyOfxContent = (text: string, fileName: string) => {
    const res = parseCustomOFX(text, fileName);
    if (!res.success) {
      setCsvStatusMsg(`Erro OFX: ${res.error || "arquivo inválido"}`);
      return;
    }
    setExtraSources((s) => ({ ...s, ofx: true }));
    const dedupMsg =
      res.acquirerSettlementCount > 0
        ? ` (${res.acquirerSettlementCount} liquidações de maquininha conciliadas sem dupla contagem)`
        : "";
    setCsvStatusMsg(
      `Extrato ${fileName} (Banco ${res.bankId}) importado: ${res.validRows} lançamentos${dedupMsg}.`,
    );
    const currentBills = customProfile?.bills ?? [];
    const merged = res.bills.length > 0 ? res.bills : currentBills;
    const nextProfile: CustomProfile = {
      ...customProfile,
      dailyHistory: res.dailyHistory,
      importedTransactions: res.transactions,
      importedBillKeys: res.importedBillKeys,
      historyDays: Math.max(14, res.historyDaysObserved),
      name: business.name,
      segment: initialSeg,
      tenure:
        customProfile?.tenure ??
        (business.lowHistory ? "Menos de 6 meses" : "De 6 meses a 2 anos"),
      initialBalance:
        res.ledgerBalance !== null
          ? res.ledgerBalance
          : (customProfile?.initialBalance ?? data.currentBalance),
      monthlySales:
        res.estimatedMonthlySales > 0
          ? res.estimatedMonthlySales
          : (customProfile?.monthlySales ?? business.simulation.monthlySales),
      encumberedReceivablesPct: customProfile?.encumberedReceivablesPct ?? 0,
      bills: merged,
    };
    onUpdateProfile(
      nextProfile,
      res.ledgerBalance !== null
        ? {
            statement: {
              balance: res.ledgerBalance,
              // O extrato de exemplo é fictício: a data dele não vale como data do saldo.
              asOf: text === SAMPLE_OFX_STATEMENT ? null : res.ledgerBalanceDate,
            },
          }
        : undefined,
    );
    window.setTimeout(() => setCsvStatusMsg(null), 7000);
  };

  const handleCsvUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (ev) => {
      const text = ev.target?.result;
      if (typeof text !== "string") return;
      if (file.name.toLowerCase().endsWith(".ofx") || /<OFX/i.test(text)) {
        applyOfxContent(text, file.name);
        return;
      }
      const res = parseCustomCSV(text, file.name);
      if (!res.success) {
        setCsvStatusMsg(`Erro: ${res.error || "planilha inválida"}`);
        return;
      }
      setExtraSources((s) => ({ ...s, csv: true }));
      setCsvStatusMsg(`${file.name} importado: ${res.bills.length} contas identificadas.`);
      const currentBills = customProfile?.bills ?? [];
      const merged = [...currentBills, ...res.bills].slice(0, 10);
      const nextProfile: CustomProfile = {
        ...customProfile,
        dailyHistory: res.dailyHistory,
        importedTransactions: res.transactions,
        importedBillKeys: res.importedBillKeys,
        historyDays: Math.max(14, res.dailyHistory.length),
        name: business.name,
        segment: initialSeg,
        tenure: customProfile?.tenure ?? (business.lowHistory ? "Menos de 6 meses" : "De 6 meses a 2 anos"),
        initialBalance: customProfile?.initialBalance ?? data.currentBalance,
        monthlySales: res.estimatedMonthlySales > 0 ? res.estimatedMonthlySales : (customProfile?.monthlySales ?? business.simulation.monthlySales),
        encumberedReceivablesPct: customProfile?.encumberedReceivablesPct ?? 0,
        bills: merged,
      };
      onUpdateProfile(nextProfile);
      window.setTimeout(() => setCsvStatusMsg(null), 6000);
    };
    reader.readAsText(file, "utf-8");
  };

  // Estado para edição rápida dos dados do negócio
  const [editing, setEditing] = useState(false);
  const initialSeg: CustomSegment =
    customProfile?.segment ??
    (SEGMENTS.includes(business.segment as CustomSegment)
      ? (business.segment as CustomSegment)
      : "Bar e restaurante");
  const [editName, setEditName] = useState(business.name);
  const [editSegment, setEditSegment] = useState<CustomSegment>(initialSeg);
  const [editBalance, setEditBalance] = useState(String(Math.round(data.currentBalance)));
  // O campo mostra o saldo de agora (com os lançamentos desde a data do saldo). Sem tocar nele, o
  // saldo guardado e a data dele ficam como estão: antes, salvar só o nome regravava o saldo
  // exibido como saldo-base, e os lançamentos do dia passavam a contar duas vezes.
  const [balanceTouched, setBalanceTouched] = useState(false);
  const [editSales, setEditSales] = useState(String(Math.round(business.simulation.monthlySales)));
  const [editEncumbered, setEditEncumbered] = useState(
    String(customProfile?.encumberedReceivablesPct ?? 0),
  );
  const [editMargin, setEditMargin] = useState(
    customProfile?.grossMarginPct !== undefined ? String(customProfile.grossMarginPct) : "",
  );
  const [editFixedComplete, setEditFixedComplete] = useState(
    customProfile?.fixedCostsComplete ?? false,
  );
  const segmentMarginPct = Math.round(segmentPrior(editSegment).grossMargin * 100);

  const handleSaveEdit = (event: FormEvent) => {
    event.preventDefault();
    const defaults = segmentDefaults(editSegment);
    // Com sinal: antes, um saldo negativo virava positivo ao salvar qualquer edição do Perfil.
    const parsedBal = parseSignedBRL(editBalance);
    const parsedSales = parseBRL(editSales);
    const parsedEnc = Math.min(90, Math.max(0, Number(editEncumbered) || 0));
    const marginText = editMargin.trim().replace(",", ".");
    const parsedMargin = marginText === "" ? undefined : Number(marginText);
    const nextProfile: CustomProfile = {
      // Mantém o que não está no formulário (regime, data do saldo, histórico importado…).
      ...customProfile,
      name: editName.trim() || business.name,
      segment: editSegment,
      tenure:
        customProfile?.tenure ??
        (business.lowHistory ? "Menos de 6 meses" : "De 6 meses a 2 anos"),
      initialBalance:
        !balanceTouched && customProfile
          ? customProfile.initialBalance
          : Number.isFinite(parsedBal)
            ? parsedBal
            : defaults.initialBalance,
      monthlySales: parsedSales > 0 ? parsedSales : defaults.monthlySales,
      encumberedReceivablesPct: parsedEnc,
      grossMarginPct:
        parsedMargin !== undefined && Number.isFinite(parsedMargin)
          ? Math.min(95, Math.max(2, parsedMargin))
          : undefined,
      fixedCostsComplete: editFixedComplete,
      bills: customProfile?.bills ?? [],
    };
    onUpdateProfile(nextProfile, { balanceTyped: balanceTouched || !customProfile });
    setBalanceTouched(false);
    setEditing(false);
  };

  const handleSaveBackup = () => {
    try {
      const now = new Date();
      const backup = buildBackup(localStorage, now);
      const blob = new Blob([JSON.stringify(backup, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = backupFileName(customProfile?.name, now);
      a.click();
      URL.revokeObjectURL(url);
      localStorage.setItem(LAST_BACKUP_KEY, now.toISOString());
      setLastBackup(now.toISOString());
      setBackupMsg({
        tone: "ok",
        text: "Backup salvo na pasta de downloads. Guarde o arquivo num lugar seguro (pen drive, e-mail ou nuvem).",
      });
    } catch {
      setBackupMsg({ tone: "risk", text: "Não foi possível salvar o backup neste navegador." });
    }
  };

  const handleBackupFile = async (file: File | undefined) => {
    if (!file) return;
    const result = parseBackup(await file.text());
    if (!result.ok) {
      setRestoreCandidate(null);
      setBackupMsg({ tone: "risk", text: result.error });
      return;
    }
    setBackupMsg(null);
    setRestoreCandidate({ backup: result.backup, summary: result.summary });
  };

  const handleExportForecastLog = () => {
    const blob = new Blob([forecastLogCsv(forecastLog)], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "preflux-diario-de-previsoes.csv";
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleExportCSV = () => {
    const header = "data,saldo_central_brl,faixa_min_95_brl,faixa_max_95_brl";
    const rows = business.forecast.map(
      (p) => `${p.date},${p.central},${p.lower},${p.upper}`,
    );
    const csv = [header, ...rows].join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `preflux-${business.id}-previsao-60d.csv`;
    a.click();
    URL.revokeObjectURL(url);
    setExportedMsg(true);
    window.setTimeout(() => setExportedMsg(false), 4500);
  };

  return (
    <div className="space-y-4 px-4 pb-8 pt-3 md:space-y-6 md:px-0 max-w-5xl mx-auto">
      <button
        type="button"
        onClick={onBack}
        className="-ml-2 inline-flex h-11 items-center gap-2 rounded-full px-2 text-sm font-semibold text-primary hover:bg-surface-2 transition"
      >
        <ArrowLeft className="size-4" aria-hidden /> Voltar
      </button>
      <header>
        <Eyebrow>Conta · MVP Multi-Empresa</Eyebrow>
        <h1 className="mt-1 text-[27px] font-bold tracking-tight text-ink">Perfil e conexões</h1>
      </header>

      {/* Grid de 2 colunas no desktop */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <div className="space-y-6">
          <Card labelledBy="negocio-profile">
        <div className="flex items-start justify-between gap-3">
          <div>
            <Eyebrow>Dados do negócio</Eyebrow>
            <SectionTitle id="negocio-profile">{business.name}</SectionTitle>
            <p className="mt-1 text-sm text-muted">{business.segment}</p>
            <p className="mt-1 text-xs text-muted">
              Saldo hoje: <span className="font-semibold text-ink">{formatBRL(data.currentBalance)}</span> · Vendas/mês:{" "}
              <span className="font-semibold text-ink">{formatBRL(business.simulation.monthlySales)}</span>
            </p>
            {(customProfile?.encumberedReceivablesPct ?? 0) > 0 && (
              <p className="mt-1 text-[11px] font-semibold text-warn">
                Agenda gravada/antecipada: {customProfile?.encumberedReceivablesPct}% dos recebíveis
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={() => {
              setEditName(business.name);
              setEditBalance(String(Math.round(data.currentBalance)));
              setBalanceTouched(false);
              setEditSales(String(Math.round(business.simulation.monthlySales)));
              setEditEncumbered(String(customProfile?.encumberedReceivablesPct ?? 0));
              setEditing((v) => !v);
            }}
            className="min-h-11 rounded-full px-3 text-sm font-semibold text-primary hover:bg-surface-2"
          >
            {editing ? "Cancelar" : "Editar"}
          </button>
        </div>
        {editing && (
          <form onSubmit={handleSaveEdit} className="mt-4 space-y-3 border-t border-line pt-3">
            <label className="block text-xs font-semibold text-ink">
              Nome do negócio
              <input
                value={editName}
                onChange={(e) => setEditName(e.target.value)}
                className="mt-1 h-11 w-full rounded-xl border border-line bg-white px-3 text-sm font-medium text-ink outline-none focus:border-primary"
              />
            </label>
            <label className="block text-xs font-semibold text-ink">
              Ramo de atividade
              <select
                value={editSegment}
                onChange={(e) => setEditSegment(e.target.value as CustomSegment)}
                className="mt-1 h-11 w-full rounded-xl border border-line bg-white px-3 text-sm font-medium text-ink outline-none focus:border-primary"
              >
                {SEGMENTS.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </label>
            <div className="grid grid-cols-2 gap-2.5">
              <label className="block text-xs font-semibold text-ink">
                Saldo hoje (R$)
                <input
                  inputMode="decimal"
                  value={editBalance}
                  onChange={(e) => {
                    setBalanceTouched(true);
                    setEditBalance(e.target.value.replace(/[^\d.,−-]/g, ""));
                  }}
                  className="mt-1 h-11 w-full rounded-xl border border-line bg-white px-3 text-sm font-semibold tabular-nums text-ink outline-none focus:border-primary"
                />
              </label>
              <label className="block text-xs font-semibold text-ink">
                Vendas / mês (R$)
                <input
                  inputMode="decimal"
                  value={editSales}
                  onChange={(e) => setEditSales(e.target.value.replace(/[^\d.,]/g, ""))}
                  className="mt-1 h-11 w-full rounded-xl border border-line bg-white px-3 text-sm font-semibold tabular-nums text-ink outline-none focus:border-primary"
                />
              </label>
            </div>
            <label className="block text-xs font-semibold text-ink">
              Agenda de cartão já antecipada / gravada (%)
              <input
                type="number"
                min={0}
                max={90}
                value={editEncumbered}
                onChange={(e) => setEditEncumbered(e.target.value)}
                className="mt-1 h-11 w-full rounded-xl border border-line bg-white px-3 text-sm font-semibold tabular-nums text-ink outline-none focus:border-primary"
              />
            </label>
            <label className="block text-xs font-semibold text-ink">
              Margem bruta do seu negócio (%)
              <input
                inputMode="decimal"
                value={editMargin}
                onChange={(e) => setEditMargin(e.target.value.replace(/[^\d.,]/g, ""))}
                placeholder={`Em branco = típica do segmento (${segmentMarginPct}%)`}
                aria-describedby="margem-ajuda"
                className="mt-1 h-11 w-full rounded-xl border border-line bg-white px-3 text-sm font-semibold tabular-nums text-ink outline-none placeholder:font-normal placeholder:text-muted focus:border-primary"
              />
              <span id="margem-ajuda" className="mt-1 block text-[11px] font-normal leading-snug text-muted">
                Quanto sobra de cada R$ 100 vendidos depois de pagar mercadorias e insumos. Ex.: se
                os insumos custam R$ 52 a cada R$ 100, a margem é 48%.
              </span>
            </label>
            <label className="flex items-start gap-2.5 rounded-xl bg-surface p-3 text-xs font-semibold text-ink">
              <input
                type="checkbox"
                checked={editFixedComplete}
                onChange={(e) => setEditFixedComplete(e.target.checked)}
                className="mt-0.5 size-4 accent-primary"
              />
              <span>
                Minhas contas cadastradas são todas as despesas fixas do negócio
                <span className="mt-0.5 block font-normal leading-snug text-muted">
                  Desmarcado, a previsão acrescenta uma estimativa de despesas fixas típicas do
                  segmento que ainda não foram cadastradas.
                </span>
              </span>
            </label>
            <button
              type="submit"
              className="h-11 w-full rounded-full bg-primary text-xs font-semibold text-white"
            >
              Salvar alterações no negócio
            </button>
          </form>
        )}
      </Card>

      <Card labelledBy="fontes-profile">
        <Eyebrow>Fontes de dados</Eyebrow>
        <SectionTitle id="fontes-profile">Conexões</SectionTitle>
        <div className="mt-3 rounded-2xl bg-surface p-3">
          <div className="flex gap-3">
            <span className="grid size-10 place-items-center rounded-xl bg-ok-soft text-ok">
              <CheckCircle2 className="size-5" aria-hidden />
            </span>
            <div>
              <p className="text-sm font-semibold">Maquininha A</p>
              <p className="text-xs font-medium text-ok">Conectado · simulado</p>
              <p className="mt-1 text-[11px] text-muted">
                {synced ? "Sincronizado agora" : "Última sincronização há 2 h"}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setSynced(true)}
            className="mt-2 flex min-h-11 items-center gap-2 text-xs font-semibold text-primary"
          >
            <RefreshCw className="size-4" aria-hidden /> Sincronizar agora
          </button>
        </div>

        <button
          type="button"
          onClick={() => setBankConnected((v) => !v)}
          className="mt-2 flex w-full items-center gap-3 rounded-2xl border border-line p-3 text-left transition hover:bg-surface"
        >
          <span
            className={`grid size-10 place-items-center rounded-xl ${
              bankConnected ? "bg-ok-soft text-ok" : "bg-surface-2 text-muted"
            }`}
          >
            {bankConnected ? (
              <CheckCircle2 className="size-5" aria-hidden />
            ) : (
              <Unplug className="size-5" aria-hidden />
            )}
          </span>
          <div className="flex-1">
            <p className="text-sm font-semibold text-ink">Banco · Open Finance</p>
            <p className={`text-xs font-medium ${bankConnected ? "text-ok" : "text-muted"}`}>
              {bankConnected ? "Conectado · simulado" : "Não conectado · toque para simular"}
            </p>
          </div>
          <ChevronRight className="size-5 text-muted" aria-hidden />
        </button>

        {extraSources.delivery && (
          <div className="mt-2 flex items-center justify-between gap-3 rounded-2xl bg-surface p-3">
            <div className="flex items-center gap-3">
              <span className="grid size-10 place-items-center rounded-xl bg-ok-soft text-ok">
                <CheckCircle2 className="size-5" aria-hidden />
              </span>
              <div>
                <p className="text-sm font-semibold text-ink">App de Delivery</p>
                <p className="text-xs font-medium text-ok">Conectado · repasse semanal (simulado)</p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setExtraSources((s) => ({ ...s, delivery: false }))}
              className="min-h-9 rounded-full px-2.5 text-xs font-semibold text-muted hover:text-risk"
            >
              Desconectar
            </button>
          </div>
        )}

        {extraSources.ofx && (
          <div className="mt-2 flex items-center justify-between gap-3 rounded-2xl bg-surface p-3">
            <div className="flex items-center gap-3">
              <span className="grid size-10 place-items-center rounded-xl bg-ok-soft text-ok">
                <CheckCircle2 className="size-5" aria-hidden />
              </span>
              <div>
                <p className="text-sm font-semibold text-ink">Extrato Bancário PJ (.OFX)</p>
                <p className="text-xs font-medium text-ok">
                  Importado · conciliação anti-dupla-contagem ativa
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setExtraSources((s) => ({ ...s, ofx: false }))}
              className="min-h-9 rounded-full px-2.5 text-xs font-semibold text-muted hover:text-risk"
            >
              Remover
            </button>
          </div>
        )}

        {extraSources.csv && (
          <div className="mt-2 flex items-center justify-between gap-3 rounded-2xl bg-surface p-3">
            <div className="flex items-center gap-3">
              <span className="grid size-10 place-items-center rounded-xl bg-ok-soft text-ok">
                <CheckCircle2 className="size-5" aria-hidden />
              </span>
              <div>
                <p className="text-sm font-semibold text-ink">Planilha CSV de compromissos</p>
                <p className="text-xs font-medium text-ok">Importada · ativa na previsão</p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setExtraSources((s) => ({ ...s, csv: false }))}
              className="min-h-9 rounded-full px-2.5 text-xs font-semibold text-muted hover:text-risk"
            >
              Remover
            </button>
          </div>
        )}

        {csvStatusMsg && (
          <div className="mt-2 rounded-xl border border-ok/30 bg-ok-soft p-2.5 text-xs font-medium text-ok">
            ✓ {csvStatusMsg}
          </div>
        )}

        <input
          ref={csvFileRef}
          type="file"
          accept=".ofx,.csv,text/csv,text/plain,application/x-ofx"
          className="hidden"
          onChange={handleCsvUpload}
        />

        <button
          type="button"
          onClick={() => setShowAddSource((v) => !v)}
          className="mt-3 flex h-11 w-full items-center justify-center gap-1.5 rounded-full border border-primary/30 text-sm font-semibold text-primary hover:bg-surface-2"
        >
          <Plus className="size-4" aria-hidden />
          {showAddSource ? "Fechar opções de fonte" : "Adicionar fonte (.OFX / .CSV / Delivery)"}
        </button>

        {showAddSource && (
          <div className="mt-2.5 space-y-2 rounded-2xl border border-line bg-surface p-3">
            <p className="text-xs font-semibold text-ink">Importar ou conectar nova fonte:</p>
            <div className="grid grid-cols-1 gap-2">
              <button
                type="button"
                onClick={() => {
                  csvFileRef.current?.click();
                  setShowAddSource(false);
                }}
                className="flex min-h-11 w-full items-center justify-between rounded-xl border border-line bg-white px-3 py-2 text-left text-xs font-semibold text-ink hover:border-primary"
              >
                <span>Extrato Bancário (.OFX) ou Planilha (.CSV)</span>
                <span className="text-primary">Selecionar arquivo</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  applyOfxContent(SAMPLE_OFX_STATEMENT, "extrato_itau_pj_set.ofx");
                  setShowAddSource(false);
                }}
                className="flex min-h-11 w-full items-center justify-between rounded-xl border border-dashed border-primary/40 bg-white px-3 py-2 text-left text-xs font-semibold text-primary hover:bg-surface-2"
              >
                <span>Testar Extrato .OFX de exemplo (Itaú PJ)</span>
                <span>Importar 1 clique</span>
              </button>
              {!extraSources.delivery && (
                <button
                  type="button"
                  onClick={() => {
                    setExtraSources((s) => ({ ...s, delivery: true }));
                    setShowAddSource(false);
                  }}
                  className="flex min-h-11 items-center justify-between rounded-xl border border-line bg-white px-3 py-2 text-left text-xs font-semibold text-ink hover:border-primary"
                >
                  <span>App de Delivery (iFood / 99Food)</span>
                  <span className="text-primary">Conectar</span>
                </button>
              )}
            </div>
          </div>
        )}
      </Card>
    </div>

    <div className="space-y-6">
      <Card labelledBy="auth-profile">
            <div className="flex items-start justify-between gap-3">
              <div>
                <Eyebrow>Acesso sem senha (OTP)</Eyebrow>
                <SectionTitle id="auth-profile">
                  {session ? `Conectado: ${session.user.contact}` : "Entrar com e-mail ou WhatsApp"}
                </SectionTitle>
                <p className="mt-1 text-xs leading-relaxed text-muted">
                  {session
                    ? "Seus dados ficam isolados por empresa (Row Level Security)."
                    : "Receba um código de 6 dígitos para sincronizar seu negócio com a API do MVP."}
                </p>
              </div>
              <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-surface-2 text-primary">
                <KeyRound className="size-5" aria-hidden />
              </span>
            </div>
            {session ? (
              <div className="mt-3 flex items-center justify-between rounded-xl bg-ok-soft px-3 py-2 text-xs">
                <span className="font-semibold text-ok">✓ Sessão ativa</span>
                <button
                  type="button"
                  onClick={() => {
                    saveMvpSession(null);
                    setSession(null);
                    setAuthFeedback("Sessão encerrada.");
                  }}
                  className="font-semibold text-ink underline"
                >
                  Sair da conta
                </button>
              </div>
            ) : authStep === "idle" ? (
              <form onSubmit={handleRequestCode} className="mt-3 flex gap-2">
                <input
                  value={authContact}
                  onChange={(e) => setAuthContact(e.target.value)}
                  placeholder="seu@email.com.br ou (16) 99999-0000"
                  className="h-11 min-w-0 flex-1 rounded-xl border border-line bg-white px-3 text-xs font-medium text-ink outline-none focus:border-primary"
                />
                <button
                  type="submit"
                  className="h-11 shrink-0 rounded-xl bg-primary px-3.5 text-xs font-semibold text-white hover:bg-primary-strong transition"
                >
                  Receber código
                </button>
              </form>
            ) : (
              <form onSubmit={handleVerifyCode} className="mt-3 space-y-2">
                {devOtpHint && (
                  <p className="rounded-xl border border-primary/30 bg-surface-2 px-3 py-2 text-xs font-semibold text-primary">
                    Código gerado (modo local): <span className="tabular-nums underline">{devOtpHint}</span>
                  </p>
                )}
                <div className="flex gap-2">
                  <input
                    value={otpInput}
                    onChange={(e) => setOtpInput(e.target.value)}
                    placeholder="Código de 6 dígitos"
                    className="h-11 min-w-0 flex-1 rounded-xl border border-line bg-white px-3 text-sm font-bold tracking-widest tabular-nums text-ink outline-none focus:border-primary"
                  />
                  <button
                    type="submit"
                    className="h-11 shrink-0 rounded-xl bg-primary px-4 text-xs font-semibold text-white hover:bg-primary-strong transition"
                  >
                    Validar
                  </button>
                </div>
              </form>
            )}
            {authFeedback && (
              <p className="mt-2 text-xs font-medium text-primary">{authFeedback}</p>
            )}
          </Card>

          <Card labelledBy="privacy-profile">
        <Eyebrow>Privacidade</Eyebrow>
        <SectionTitle id="privacy-profile">Seus dados, sob seu controle</SectionTitle>
        <p className="mt-2 text-[13px] leading-relaxed text-muted">
          Seus dados são usados só para gerar a sua previsão. Ficam neste navegador e, se você entrar
          com e-mail ou WhatsApp, no servidor da Preflux. Do extrato importado, só os totais por dia
          vão ao servidor; as linhas ficam no seu aparelho, com CPF e CNPJ de terceiros mascarados.
        </p>
        <div className="mt-3 grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={handleExportCSV}
            className="flex min-h-12 items-center justify-center gap-2 rounded-full border border-primary/30 text-xs font-semibold text-primary hover:bg-surface-2"
          >
            <Download className="size-4" aria-hidden /> Exportar CSV
          </button>
          <button
            type="button"
            onClick={() =>
              printExecutivePdfReport({
                business,
                horizon: 60,
                customProfile,
              })
            }
            className="flex min-h-12 items-center justify-center gap-2 rounded-full border border-primary/30 bg-surface-2 text-xs font-semibold text-primary hover:bg-surface-3"
          >
            <FileText className="size-4" aria-hidden /> Relatório PDF (1 pág.)
          </button>
        </div>
        <button
          type="button"
          onClick={() => setConfirm(true)}
          className="mt-2 flex min-h-11 w-full items-center justify-center gap-2 rounded-full border border-risk/30 text-xs font-semibold text-risk hover:bg-risk-soft"
        >
          <Trash2 className="size-4" aria-hidden /> Apagar meus dados
        </button>
        {exportedMsg && (
          <p
            role="status"
            className="mt-2.5 rounded-xl bg-ok-soft px-3 py-2 text-center text-xs font-semibold text-ok"
          >
            Arquivo CSV da previsão de 60 dias exportado com sucesso.
          </p>
        )}
      </Card>

      {business.id === "custom" && (
        <Card labelledBy="accuracy-profile">
          <Eyebrow>Acerto da previsão</Eyebrow>
          <SectionTitle id="accuracy-profile">A previsão está acertando?</SectionTitle>
          <p className="mt-2 text-[13px] leading-relaxed text-muted">
            Todo dia em que você abre o app, a Preflux guarda o que previu para daqui a 7, 15 e 30
            dias. Quando a data chega, compara com o saldo do banco. Só contam os dias em que o saldo
            foi conferido: atualize “Saldo hoje” acima com o valor do banco, ou importe o extrato,
            pelo menos uma vez por semana.
          </p>
          {accuracy.length === 0 ? (
            <p className="mt-3 rounded-xl bg-surface-2 px-3 py-2.5 text-xs leading-relaxed text-ink">
              {forecastLog.length === 0
                ? "Nenhuma previsão guardada ainda. A primeira é guardada hoje."
                : `${forecastLog.length} dia(s) de previsão guardados, ${
                    forecastLog.filter((s) => s.confirmed).length
                  } com saldo conferido. A primeira comparação aparece quando uma data prevista chegar e o saldo daquele dia for conferido.`}
            </p>
          ) : (
            <div className="mt-3 overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="text-muted">
                  <tr>
                    <th scope="col" className="py-1.5 pr-2 font-semibold">Previsão para</th>
                    <th scope="col" className="py-1.5 pr-2 font-semibold">Erro médio</th>
                    <th scope="col" className="py-1.5 pr-2 font-semibold">Dentro da faixa</th>
                    <th scope="col" className="py-1.5 font-semibold">Comparações</th>
                  </tr>
                </thead>
                <tbody className="text-ink">
                  {accuracy.map((a) => (
                    <tr key={a.h} className="border-t border-line">
                      <td className="py-2 pr-2 font-semibold">{a.h} dias</td>
                      <td className="py-2 pr-2 tabular-nums">{formatBRL(Math.round(a.meanAbsError))}</td>
                      <td className="py-2 pr-2 tabular-nums">{Math.round(a.insideBand * 100)}%</td>
                      <td className="py-2 tabular-nums">{a.n}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="mt-2 text-[11px] leading-relaxed text-muted">
                Para comparar: supor que o saldo fica igual ao de hoje erraria em média{" "}
                {accuracy
                  .map((a) => `${formatBRL(Math.round(a.naiveMeanAbsError))} em ${a.h} dias`)
                  .join(", ")}
                . Com poucas comparações, o resultado ainda varia muito.
              </p>
            </div>
          )}
          {forecastLog.length > 0 && (
            <button
              type="button"
              onClick={handleExportForecastLog}
              className="mt-3 flex min-h-11 w-full items-center justify-center gap-2 rounded-full border border-primary/30 text-xs font-semibold text-primary hover:bg-surface-2"
            >
              <Download className="size-4" aria-hidden /> Exportar diário de previsões (CSV)
            </button>
          )}
        </Card>
      )}

      <Card labelledBy="backup-profile">
        <Eyebrow>Backup</Eyebrow>
        <SectionTitle id="backup-profile">Cópia de segurança dos seus dados</SectionTitle>
        <p className="mt-2 text-[13px] leading-relaxed text-muted">
          Sem login, seu negócio e seu caixa ficam só neste navegador. Se o histórico for limpo ou
          você trocar de computador, eles se perdem. Salve um backup toda semana e guarde o arquivo.
        </p>
        <p className="mt-2 text-xs font-semibold text-ink">
          Último backup:{" "}
          <span className={lastBackup ? "text-ink" : "text-warn"}>
            {lastBackup
              ? new Date(lastBackup).toLocaleString("pt-BR", {
                  day: "2-digit",
                  month: "2-digit",
                  year: "numeric",
                  hour: "2-digit",
                  minute: "2-digit",
                })
              : "nenhum ainda"}
          </span>
        </p>
        <div className="mt-3 grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={handleSaveBackup}
            className="flex min-h-12 items-center justify-center gap-2 rounded-full bg-primary text-xs font-semibold text-white hover:bg-primary-strong"
          >
            <Download className="size-4" aria-hidden /> Salvar backup
          </button>
          <button
            type="button"
            onClick={() => backupInput.current?.click()}
            className="flex min-h-12 items-center justify-center gap-2 rounded-full border border-primary/30 text-xs font-semibold text-primary hover:bg-surface-2"
          >
            <Upload className="size-4" aria-hidden /> Restaurar backup
          </button>
        </div>
        <input
          ref={backupInput}
          type="file"
          accept=".json,application/json"
          aria-label="Arquivo de backup da Preflux"
          className="hidden"
          onChange={(e) => {
            void handleBackupFile(e.target.files?.[0]);
            e.target.value = "";
          }}
        />
        {restoreCandidate && (
          <div role="alert" className="mt-3 rounded-2xl border border-warn/40 bg-warn-soft p-3">
            <p className="text-xs font-semibold text-ink">
              Restaurar o backup
              {restoreCandidate.summary.businessName
                ? ` de “${restoreCandidate.summary.businessName}”`
                : ""}
              {restoreCandidate.summary.exportedAt
                ? `, salvo em ${new Date(restoreCandidate.summary.exportedAt).toLocaleString("pt-BR", {
                    day: "2-digit",
                    month: "2-digit",
                    year: "numeric",
                    hour: "2-digit",
                    minute: "2-digit",
                  })}`
                : ""}
              ?
            </p>
            <p className="mt-1 text-xs leading-relaxed text-muted">
              {restoreCandidate.summary.entries} lançamento(s) e {restoreCandidate.summary.paid} conta(s)
              paga(s). Os dados atuais deste navegador serão substituídos.
            </p>
            <div className="mt-2.5 grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => {
                  try {
                    restoreBackup(localStorage, restoreCandidate.backup);
                    window.location.reload();
                  } catch {
                    setRestoreCandidate(null);
                    setBackupMsg({ tone: "risk", text: "Não foi possível restaurar neste navegador." });
                  }
                }}
                className="min-h-11 rounded-full bg-primary text-xs font-semibold text-white"
              >
                Restaurar agora
              </button>
              <button
                type="button"
                onClick={() => setRestoreCandidate(null)}
                className="min-h-11 rounded-full border border-line-strong text-xs font-semibold text-ink"
              >
                Cancelar
              </button>
            </div>
          </div>
        )}
        {backupMsg && (
          <p
            role="status"
            className={`mt-2.5 rounded-xl px-3 py-2 text-center text-xs font-semibold ${
              backupMsg.tone === "ok" ? "bg-ok-soft text-ok" : "bg-risk-soft text-risk"
            }`}
          >
            {backupMsg.text}
          </p>
        )}
      </Card>

      <Card labelledBy="about-profile">
        <Eyebrow>Sobre</Eyebrow>
        <SectionTitle id="about-profile">Preflux · startup independente</SectionTitle>
        <p className="mt-2 text-[13px] leading-relaxed text-muted">
          Protótipo acadêmico. Os negócios de exemplo usam dados sintéticos; “Meu negócio” usa os
          números que você informa. Nenhuma ação financeira é executada ou contratada.
        </p>
        <p className="mt-3 text-xs font-semibold text-ink">Equipe · UFSCar Labs</p>
        <p className="mt-1 text-xs leading-relaxed text-muted">
          Rhédy Marques · Christian Hugo Cavalcante dos Santos · Otávio Martinez · Matheus Oliveira
        </p>
      </Card>

      <button
        type="button"
        onClick={onLogout}
        className="flex h-12 w-full items-center justify-center gap-2 rounded-full border border-line-strong text-sm font-semibold text-ink hover:bg-surface-2 transition"
      >
        <LogOut className="size-4" aria-hidden /> Voltar ao início (Onboarding)
      </button>
        </div>
      </div>

      <SyntheticFooter />

      {confirm && (
        <div
          className="fixed inset-0 z-50 grid place-items-center bg-ink/50 p-4 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-title"
        >
          <div className="w-full max-w-md rounded-[28px] bg-white p-6 shadow-2xl">
            <div className="flex justify-between">
              <span className="grid size-11 place-items-center rounded-xl bg-risk-soft text-risk">
                <Shield className="size-5" aria-hidden />
              </span>
              <button
                type="button"
                onClick={() => setConfirm(false)}
                className="grid size-11 place-items-center rounded-full bg-surface-2"
                aria-label="Fechar"
              >
                <X className="size-5" aria-hidden />
              </button>
            </div>
            <h2 id="delete-title" className="mt-4 text-xl font-bold">
              Apagar todos os seus dados?
            </h2>
            <p className="mt-2 text-sm leading-relaxed text-muted">
              Remove deste navegador o seu negócio, lançamentos, contas pagas, extratos importados
              e a sessão de login.
              {session && !session.token.startsWith("local_token_")
                ? " Também apaga sua conta no servidor: contato, negócio, contas, lançamentos e histórico."
                : ""}{" "}
              Não dá para desfazer. A demonstração volta ao estado inicial.
            </p>
            <button
              type="button"
              onClick={() => {
                setConfirm(false);
                onResetData();
              }}
              className="mt-5 h-12 w-full rounded-full bg-risk text-sm font-semibold text-white"
            >
              Apagar meus dados
            </button>
            <button
              type="button"
              onClick={() => setConfirm(false)}
              className="mt-1 h-11 w-full text-sm font-semibold text-muted"
            >
              Cancelar
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
