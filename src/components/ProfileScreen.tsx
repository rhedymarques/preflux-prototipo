import { useRef, useState, type FormEvent } from "react";
import { parseCustomCSV } from "../lib/csvParser";
import {
  ArrowLeft,
  CheckCircle2,
  ChevronRight,
  Download,
  LogOut,
  Plus,
  RefreshCw,
  Shield,
  Trash2,
  Unplug,
  X,
} from "lucide-react";
import type { Business, OperationalData } from "../data/mockData";
import {
  SEGMENTS,
  segmentDefaults,
  type CustomProfile,
} from "../lib/customBusiness";
import { formatBRL, parseBRL } from "../lib/format";
import { Card, Eyebrow, SectionTitle, SyntheticFooter } from "./ui";

type CustomSegment = CustomProfile["segment"];

interface ProfileProps {
  business: Business;
  data: OperationalData;
  customProfile: CustomProfile | null;
  onBack: () => void;
  onUpdateProfile: (profile: CustomProfile) => void;
  onResetData: () => void;
  onLogout: () => void;
}

export function ProfileScreen({
  business,
  data,
  customProfile,
  onBack,
  onUpdateProfile,
  onResetData,
  onLogout,
}: ProfileProps) {
  const [confirm, setConfirm] = useState(false);
  const [synced, setSynced] = useState(false);
  const [bankConnected, setBankConnected] = useState(false);
  const [showAddSource, setShowAddSource] = useState(false);
  const [extraSources, setExtraSources] = useState<{ delivery: boolean; csv: boolean }>({
    delivery: business.templateId === "bar",
    csv: false,
  });
  const [exportedMsg, setExportedMsg] = useState(false);
  const [csvStatusMsg, setCsvStatusMsg] = useState<string | null>(null);
  const csvFileRef = useRef<HTMLInputElement>(null);

  const handleCsvUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (ev) => {
      const text = ev.target?.result;
      if (typeof text !== "string") return;
      const res = parseCustomCSV(text, file.name);
      if (!res.success) {
        setCsvStatusMsg(`Erro: ${res.error || "planilha inválida"}`);
        return;
      }
      setExtraSources((s) => ({ ...s, csv: true }));
      setCsvStatusMsg(`${file.name} importado: ${res.bills.length} contas identificadas.`);
      const currentBills = customProfile?.bills ?? [];
      const merged = [...currentBills, ...res.bills].slice(0, 10);
      onUpdateProfile({
        name: business.name,
        segment: initialSeg,
        tenure: customProfile?.tenure ?? (business.lowHistory ? "Menos de 6 meses" : "De 6 meses a 2 anos"),
        initialBalance: customProfile?.initialBalance ?? data.currentBalance,
        monthlySales: res.estimatedMonthlySales > 0 ? res.estimatedMonthlySales : (customProfile?.monthlySales ?? business.simulation.monthlySales),
        bills: merged,
      });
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
  const [editSales, setEditSales] = useState(String(Math.round(business.simulation.monthlySales)));

  const handleSaveEdit = (event: FormEvent) => {
    event.preventDefault();
    const defaults = segmentDefaults(editSegment);
    const parsedBal = parseBRL(editBalance);
    const parsedSales = parseBRL(editSales);
    onUpdateProfile({
      name: editName.trim() || business.name,
      segment: editSegment,
      tenure:
        customProfile?.tenure ??
        (business.lowHistory ? "Menos de 6 meses" : "De 6 meses a 2 anos"),
      initialBalance: Number.isFinite(parsedBal) ? parsedBal : defaults.initialBalance,
      monthlySales: parsedSales > 0 ? parsedSales : defaults.monthlySales,
      bills: customProfile?.bills ?? [],
    });
    setEditing(false);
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
    <div className="space-y-4 px-4 pb-8 pt-3">
      <button
        type="button"
        onClick={onBack}
        className="-ml-2 inline-flex h-11 items-center gap-2 rounded-full px-2 text-sm font-semibold text-primary hover:bg-surface-2"
      >
        <ArrowLeft className="size-4" aria-hidden /> Voltar
      </button>
      <header>
        <Eyebrow>Conta</Eyebrow>
        <h1 className="mt-1 text-[27px] font-bold tracking-tight text-ink">Perfil e conexões</h1>
      </header>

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
          </div>
          <button
            type="button"
            onClick={() => {
              setEditName(business.name);
              setEditBalance(String(Math.round(data.currentBalance)));
              setEditSales(String(Math.round(business.simulation.monthlySales)));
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
                  onChange={(e) => setEditBalance(e.target.value.replace(/[^\d.,-]/g, ""))}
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

        {extraSources.csv && (
          <div className="mt-2 flex items-center justify-between gap-3 rounded-2xl bg-surface p-3">
            <div className="flex items-center gap-3">
              <span className="grid size-10 place-items-center rounded-xl bg-ok-soft text-ok">
                <CheckCircle2 className="size-5" aria-hidden />
              </span>
              <div>
                <p className="text-sm font-semibold text-ink">Planilha CSV de compromissos</p>
                <p className="text-xs font-medium text-ok">Importada · simulado</p>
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

        <button
          type="button"
          onClick={() => setShowAddSource((v) => !v)}
          className="mt-3 flex h-11 w-full items-center justify-center gap-1.5 rounded-full border border-primary/30 text-sm font-semibold text-primary hover:bg-surface-2"
        >
          <Plus className="size-4" aria-hidden />
          {showAddSource ? "Fechar opções de fonte" : "Adicionar fonte"}
        </button>

        {showAddSource && (
          <div className="mt-2.5 space-y-2 rounded-2xl border border-line bg-surface p-3">
            <p className="text-xs font-semibold text-ink">Conectar nova fonte (simulação):</p>
            <div className="grid grid-cols-1 gap-2">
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
              {!extraSources.csv && (
                <div>
                  <input
                    ref={csvFileRef}
                    type="file"
                    accept=".csv,text/csv,text/plain"
                    className="hidden"
                    onChange={handleCsvUpload}
                  />
                  <button
                    type="button"
                    onClick={() => {
                      csvFileRef.current?.click();
                      setShowAddSource(false);
                    }}
                    className="flex min-h-11 w-full items-center justify-between rounded-xl border border-line bg-white px-3 py-2 text-left text-xs font-semibold text-ink hover:border-primary"
                  >
                    <span>Planilha CSV de contas a pagar</span>
                    <span className="text-primary">Selecionar arquivo</span>
                  </button>
                </div>
              )}
              {extraSources.delivery && extraSources.csv && (
                <p className="text-xs text-muted">
                  Todas as fontes simuladas disponíveis já estão conectadas.
                </p>
              )}
            </div>
          </div>
        )}
      </Card>

      <Card labelledBy="privacy-profile">
        <Eyebrow>Privacidade</Eyebrow>
        <SectionTitle id="privacy-profile">Seus dados, sob seu controle</SectionTitle>
        <p className="mt-2 text-[13px] leading-relaxed text-muted">
          Seus dados são usados só para gerar a sua previsão. Você pode exportar a previsão em CSV ou
          restaurar os dados iniciais da demonstração a qualquer momento.
        </p>
        <div className="mt-3 grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={handleExportCSV}
            className="flex min-h-12 items-center justify-center gap-2 rounded-full border border-primary/30 text-xs font-semibold text-primary hover:bg-surface-2"
          >
            <Download className="size-4" aria-hidden /> Exportar dados
          </button>
          <button
            type="button"
            onClick={() => setConfirm(true)}
            className="flex min-h-12 items-center justify-center gap-2 rounded-full border border-risk/30 text-xs font-semibold text-risk hover:bg-risk-soft"
          >
            <Trash2 className="size-4" aria-hidden /> Apagar meus dados
          </button>
        </div>
        {exportedMsg && (
          <p
            role="status"
            className="mt-2.5 rounded-xl bg-ok-soft px-3 py-2 text-center text-xs font-semibold text-ok"
          >
            Arquivo CSV da previsão de 60 dias exportado com sucesso.
          </p>
        )}
      </Card>

      <Card labelledBy="about-profile">
        <Eyebrow>Sobre</Eyebrow>
        <SectionTitle id="about-profile">Preflux · startup independente</SectionTitle>
        <p className="mt-2 text-[13px] leading-relaxed text-muted">
          Protótipo acadêmico com dados sintéticos. Nenhuma ação financeira é executada ou
          contratada.
        </p>
        <p className="mt-3 text-xs font-semibold text-ink">Equipe · UFSCar Labs</p>
        <p className="mt-1 text-xs leading-relaxed text-muted">
          Rhédy Marques · Christian Hugo Cavalcante dos Santos · Otávio Martinez · Matheus Oliveira
        </p>
      </Card>

      <button
        type="button"
        onClick={onLogout}
        className="flex h-12 w-full items-center justify-center gap-2 rounded-full border border-line-strong text-sm font-semibold text-ink hover:bg-surface-2"
      >
        <LogOut className="size-4" aria-hidden /> Voltar ao início (Onboarding)
      </button>

      <SyntheticFooter />

      {confirm && (
        <div
          className="absolute inset-0 z-50 grid place-items-center bg-ink/45 p-5"
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-title"
        >
          <div className="w-full rounded-[24px] bg-white p-5 shadow-2xl">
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
              Apagar seus lançamentos e restaurar?
            </h2>
            <p className="mt-2 text-sm leading-relaxed text-muted">
              Esta ação remove lançamentos manuais, contas marcadas como pagas e o negócio
              personalizado criados nesta sessão, restaurando o estado inicial da demonstração.
            </p>
            <button
              type="button"
              onClick={() => {
                setConfirm(false);
                onResetData();
              }}
              className="mt-5 h-12 w-full rounded-full bg-risk text-sm font-semibold text-white"
            >
              Confirmar exclusão e restaurar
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
