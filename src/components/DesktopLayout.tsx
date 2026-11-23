import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  Bell,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock3,
  FileText,
  House,
  LogOut,
  Monitor,
  Plus,
  ReceiptText,
  RefreshCw,
  Settings,
  ShoppingBag,
  Smartphone,
  Sparkles,
  TrendingUp,
  WalletCards,
  X,
  type LucideIcon,
} from "lucide-react";
import {
  formatBRL,
  formatShortDate,
} from "../lib/format";
import { summarize } from "../lib/forecast";
import { printExecutivePdfReport } from "../lib/report";
import { businessToday, type Business, type BusinessId, type OptionId, type Payable } from "../data/mockData";
import type { CustomProfile } from "../lib/customBusiness";
import { PrefluxBrand, PrefluxIcon } from "./PrefluxBrand";

export type DesktopTab = "inicio" | "vendas" | "caixa" | "preflux";

interface DesktopLayoutProps {
  currentTab: DesktopTab;
  onTabChange: (tab: DesktopTab) => void;
  profileOpen: boolean;
  onProfileOpen: (open: boolean) => void;
  onboarding: boolean;
  onOpenOnboarding: () => void;
  business: Business;
  businessOptions: Business[];
  onBusinessChange: (id: BusinessId) => void;
  apiOnline: boolean;
  unread: boolean;
  notifOpen: boolean;
  onToggleNotif: () => void;
  notificationMessage: string;
  onGoNotification: () => void;
  onOpenCashEntry: (preset: "entry" | "sale" | "bill") => void;
  hasUserModifications: boolean;
  onResetDemo: () => void;
  onToggleViewMode: () => void;
  currentBalance: number;
  payables: Payable[];
  activeOptionOverlays?: OptionId[];
  customProfile?: CustomProfile | null;
  onOpenShortcuts?: () => void;
  children: ReactNode;
}

const navItems: {
  id: DesktopTab;
  label: string;
  sublabel: string;
  icon: LucideIcon;
}[] = [
  {
    id: "inicio",
    label: "Início / Dashboard",
    sublabel: "Resumo do dia e atalhos",
    icon: House,
  },
  {
    id: "preflux",
    label: "Previsão de Caixa",
    sublabel: "Projeção 30/60d e medidas",
    icon: TrendingUp,
  },
  {
    id: "vendas",
    label: "Vendas & Recebíveis",
    sublabel: "Prazos, cartões e ritmo",
    icon: ShoppingBag,
  },
  {
    id: "caixa",
    label: "Caixa Diário & Contas",
    sublabel: "Entradas, saídas e boletos",
    icon: ReceiptText,
  },
];

export function DesktopLayout({
  currentTab,
  onTabChange,
  profileOpen,
  onProfileOpen,
  onboarding,
  onOpenOnboarding,
  business,
  businessOptions,
  onBusinessChange,
  apiOnline,
  unread,
  notifOpen,
  onToggleNotif,
  notificationMessage,
  onGoNotification,
  onOpenCashEntry,
  hasUserModifications,
  onResetDemo,
  onToggleViewMode,
  currentBalance,
  payables,
  activeOptionOverlays = [],
  customProfile = null,
  onOpenShortcuts,
  children,
}: DesktopLayoutProps) {
  const [businessMenuOpen, setBusinessMenuOpen] = useState(false);
  const businessMenuRef = useRef<HTMLDivElement>(null);
  const notifRef = useRef<HTMLDivElement>(null);

  // Menus suspensos fecham com Esc ou com um clique fora deles.
  useEffect(() => {
    if (!businessMenuOpen && !notifOpen) return;
    const onPointer = (e: PointerEvent) => {
      const target = e.target as Node;
      if (businessMenuOpen && !businessMenuRef.current?.contains(target))
        setBusinessMenuOpen(false);
      if (notifOpen && !notifRef.current?.contains(target)) onToggleNotif();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && businessMenuOpen) {
        e.preventDefault();
        setBusinessMenuOpen(false);
      }
    };
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [businessMenuOpen, notifOpen, onToggleNotif]);

  // Contas a pagar abertas
  const pendingBillsCount = payables.filter((p) => p.status === "today" || p.status === "overdue")
    .length;

  const summary = summarize(business.forecast);
  const minDateStr = formatShortDate(summary.min.date);

  const getPageTitle = () => {
    if (onboarding) return "Configuração do Negócio";
    if (profileOpen) return "Configurações & Perfil";
    if (currentTab === "inicio") return `Visão Geral · ${business.name}`;
    if (currentTab === "preflux") return "Previsão de Caixa";
    if (currentTab === "vendas") return "Vendas & Recebíveis";
    if (currentTab === "caixa") return "Caixa Diário & Contas";
    return business.name;
  };

  const handlePrintReport = () => {
    printExecutivePdfReport({
      business,
      horizon: 60,
      activeOptionOverlays,
      customProfile,
    });
  };

  return (
    <div className="pf-desktop flex min-h-screen bg-canvas font-sans text-ink">
      {/* 1. SIDEBAR DESKTOP */}
      <aside className="sticky top-0 flex h-screen w-64 shrink-0 flex-col border-r border-line bg-white shadow-sm xl:w-72">
        {/* Topo da barra lateral com marca Preflux */}
        <div className="border-b border-line px-5 py-4">
          <div className="flex items-center justify-between">
            <PrefluxBrand iconClassName="size-8" textClassName="text-[20px] font-bold" />
            <span
              className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${
                apiOnline
                  ? "border-ok/40 bg-ok-soft text-ok"
                  : "border-line-strong text-muted"
              }`}
            >
              {apiOnline ? "MVP Ativo" : "Local"}
            </span>
          </div>
          <p className="mt-1 text-[11px] text-muted">Previsão de caixa para pequenos negócios</p>
          <p
            className="mt-1.5 inline-flex items-center gap-1.5 rounded-full bg-surface-2 px-2 py-0.5 text-[10px] font-semibold text-muted"
            title={
              business.today
                ? "Este negócio usa a data real do seu dispositivo. As vendas e movimentações exibidas continuam sendo simuladas a partir do que você informou."
                : "A demonstração usa dados sintéticos ancorados em uma data de referência fixa. Todas as telas tratam esse dia como “hoje”."
            }
          >
            <span aria-hidden className="size-1.5 rounded-full bg-accent" />
            {business.today ? "Data real" : "Dados sintéticos"} · hoje ={" "}
            {formatShortDate(businessToday(business))}/{businessToday(business).slice(0, 4)}
          </p>
        </div>

        {/* Seletor de negócio no menu */}
        <div ref={businessMenuRef} className="relative border-b border-line p-3">
          <button
            type="button"
            onClick={() => setBusinessMenuOpen((v) => !v)}
            aria-expanded={businessMenuOpen}
            className="flex w-full items-center justify-between rounded-xl border border-line bg-surface p-2.5 text-left transition hover:border-primary/40 hover:bg-surface-2"
          >
            <div className="min-w-0 flex-1">
              <p className="text-[10px] font-semibold uppercase tracking-wider text-muted">
                Empresa Ativa
              </p>
              <p className="truncate text-sm font-bold text-ink">{business.name}</p>
              <div className="mt-0.5 flex items-center gap-1.5 text-xs">
                <span className="text-muted">{business.segment}</span>
                <span className="text-line-strong">·</span>
                <span
                  className={`font-semibold tabular-nums ${
                    currentBalance < 0 ? "text-risk" : "text-ok"
                  }`}
                >
                  {formatBRL(currentBalance)}
                </span>
              </div>
            </div>
            <ChevronDown
              className={`size-4 text-muted transition-transform ${
                businessMenuOpen ? "rotate-180" : ""
              }`}
              aria-hidden
            />
          </button>

          {/* Dropdown de negócios */}
          {businessMenuOpen && (
            <div className="absolute left-3 right-3 top-[calc(100%+4px)] z-50 rounded-2xl border border-line bg-white p-1.5 shadow-xl">
              <p className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-muted">
                Trocar negócio demonstrado
              </p>
              <div className="space-y-0.5">
                {businessOptions.map((opt) => {
                  const active = opt.id === business.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => {
                        onBusinessChange(opt.id);
                        setBusinessMenuOpen(false);
                      }}
                      className={`flex w-full items-center justify-between rounded-xl px-2.5 py-2 text-left text-xs font-semibold transition ${
                        active
                          ? "bg-surface-2 text-primary"
                          : "text-ink hover:bg-surface-2"
                      }`}
                    >
                      <div className="min-w-0">
                        <p className="truncate font-semibold">{opt.name}</p>
                        <p className="text-[10px] text-muted">{opt.segment}</p>
                      </div>
                      {active && <CheckCircle2 className="size-4 shrink-0 text-primary" />}
                    </button>
                  );
                })}
              </div>
              <div className="mt-1.5 border-t border-line pt-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setBusinessMenuOpen(false);
                    onOpenOnboarding();
                  }}
                  className="flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-xs font-semibold text-primary hover:bg-surface-2"
                >
                  <Sparkles className="size-3.5" />
                  Cadastrar / Conectar outro negócio
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Links principais de navegação */}
        <nav className="flex-1 space-y-1 overflow-y-auto p-3" aria-label="Navegação desktop">
          {navItems.map((item) => {
            const active = !profileOpen && !onboarding && currentTab === item.id;
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  onProfileOpen(false);
                  onTabChange(item.id);
                }}
                className={`group flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-left transition ${
                  active
                    ? "bg-primary text-white shadow-sm"
                    : "text-ink hover:bg-surface-2"
                }`}
              >
                <div className="flex items-center gap-3 min-w-0">
                  <Icon
                    className={`size-5 shrink-0 ${
                      active ? "text-white" : "text-primary group-hover:text-primary-strong"
                    }`}
                    aria-hidden
                  />
                  <div className="min-w-0">
                    <p className="truncate text-xs font-semibold leading-tight">{item.label}</p>
                    <p
                      className={`truncate text-[11px] leading-tight ${
                        active ? "text-white/80" : "text-muted"
                      }`}
                    >
                      {item.sublabel}
                    </p>
                  </div>
                </div>

                {item.id === "caixa" && pendingBillsCount > 0 && (
                  <span
                    className={`ml-1.5 rounded-full px-2 py-0.5 text-[10px] font-bold ${
                      active ? "bg-white text-primary" : "bg-warn-soft text-warn ring-1 ring-warn/30"
                    }`}
                  >
                    {pendingBillsCount}
                  </span>
                )}
              </button>
            );
          })}

          <div className="my-2 border-t border-line" />

          {/* Atalho para configurações / perfil */}
          <button
            type="button"
            onClick={() => onProfileOpen(true)}
            className={`flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-xs font-semibold transition ${
              profileOpen && !onboarding
                ? "bg-primary text-white shadow-sm"
                : "text-ink hover:bg-surface-2"
            }`}
          >
            <Settings
              className={`size-5 shrink-0 ${
                profileOpen && !onboarding ? "text-white" : "text-muted"
              }`}
              aria-hidden
            />
            <div className="min-w-0 flex-1">
              <p className="truncate text-xs font-semibold leading-tight">Configurações & Perfil</p>
              <p
                className={`truncate text-[11px] leading-tight ${
                  profileOpen && !onboarding ? "text-white/80" : "text-muted"
                }`}
              >
                OFX, IA e parâmetros
              </p>
            </div>
          </button>

          {/* Atalho para assistente / onboarding */}
          <button
            type="button"
            onClick={onOpenOnboarding}
            className={`flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-xs font-semibold transition ${
              onboarding
                ? "bg-primary text-white shadow-sm"
                : "text-ink hover:bg-surface-2"
            }`}
          >
            <Sparkles
              className={`size-5 shrink-0 ${onboarding ? "text-white" : "text-accent"}`}
              aria-hidden
            />
            <div className="min-w-0 flex-1">
              <p className="truncate text-xs font-semibold leading-tight">Conexão Bancária</p>
              <p
                className={`truncate text-[11px] leading-tight ${
                  onboarding ? "text-white/80" : "text-muted"
                }`}
              >
                Extrato OFX / CSV
              </p>
            </div>
          </button>
        </nav>

        {/* Bloco de Ações Rápidas da Sidebar */}
        <div className="border-t border-line bg-surface/50 p-3 space-y-2">
          <button
            type="button"
            onClick={() => {
              onProfileOpen(false);
              onOpenCashEntry("entry");
            }}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-primary px-3 py-2.5 text-xs font-semibold text-white shadow-sm hover:bg-primary-strong transition"
          >
            <Plus className="size-4" />
            Novo Lançamento
            <kbd className="ml-1 rounded border border-white/40 px-1.5 text-[10px] font-semibold leading-4 text-white/90">
              N
            </kbd>
          </button>

          <button
            type="button"
            onClick={handlePrintReport}
            className="flex w-full items-center justify-center gap-2 rounded-xl border border-line bg-white px-3 py-2 text-xs font-semibold text-ink hover:border-primary/40 hover:bg-surface-2 transition"
          >
            <FileText className="size-4 text-primary" />
            Relatório PDF Executivo
            <kbd className="ml-1 rounded border border-line-strong px-1.5 text-[10px] font-semibold leading-4 text-muted">
              P
            </kbd>
          </button>
        </div>

        {/* Rodapé da Sidebar */}
        <div className="border-t border-line p-3 bg-white">
          <div className="flex items-center justify-between gap-1">
            <button
              type="button"
              onClick={onToggleViewMode}
              className="flex items-center gap-1.5 rounded-lg border border-line bg-surface px-2.5 py-1.5 text-[11px] font-semibold text-ink hover:bg-surface-2 transition"
              title="Alternar para a visualização em formato de celular"
            >
              <Smartphone className="size-3.5 text-accent" />
              <span>Modo Celular</span>
            </button>

            {hasUserModifications && (
              <button
                type="button"
                onClick={onResetDemo}
                className="flex items-center gap-1 rounded-lg px-2 py-1.5 text-[11px] font-semibold text-primary hover:bg-surface-2 transition"
                title="Limpar o que foi lançado nos negócios de exemplo (seu negócio não é alterado)"
              >
                <RefreshCw className="size-3" />
                <span>Restaurar exemplos</span>
              </button>
            )}
          </div>

          {onOpenShortcuts && (
            <button
              type="button"
              onClick={onOpenShortcuts}
              className="mt-2 flex w-full items-center justify-between rounded-lg px-2 py-1.5 text-[11px] font-semibold text-muted transition hover:bg-surface-2 hover:text-ink"
            >
              <span>Atalhos de teclado</span>
              <kbd className="rounded border border-line-strong px-1.5 text-[10px] font-semibold leading-4">
                ?
              </kbd>
            </button>
          )}

          <p className="mt-2 text-[10px] leading-snug text-muted">
            Empreendedorismo · Rhédy Marques e Otávio Martinez
          </p>
        </div>
      </aside>

      {/* 2. ÁREA PRINCIPAL DESKTOP */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Barra de Cabeçalho Superior Desktop */}
        <header className="sticky top-0 z-30 flex h-16 shrink-0 items-center justify-between border-b border-line bg-white/90 px-6 backdrop-blur lg:px-8">
          <div className="flex min-w-0 items-center gap-3">
            <h1 className="truncate text-lg font-bold text-ink">{getPageTitle()}</h1>
            <span className="hidden shrink-0 items-center gap-1 whitespace-nowrap rounded-full bg-surface-2 px-2.5 py-1 text-xs font-medium text-muted xl:inline-flex">
              <span className="size-1.5 rounded-full bg-primary" />
              {business.segment}
            </span>
          </div>

          <div className="flex shrink-0 items-center gap-3">
            {/* Indicador de Saúde do Caixa */}
            <div className="hidden items-center gap-2 whitespace-nowrap rounded-full border border-line bg-surface px-3 py-1.5 text-xs lg:flex">
              <span className="text-muted">Status do Caixa:</span>
              <span
                className={`font-semibold ${
                  business.status.level === "positive"
                    ? "text-ok"
                    : business.status.level === "risk"
                    ? "text-risk"
                    : "text-warn"
                }`}
              >
                {business.status.level === "positive"
                  ? "Saudável (60d)"
                  : `Atenção perto de ${minDateStr}`}
              </span>
            </div>

            {/* Alternador de visualização rápido no header */}
            <button
              type="button"
              onClick={onToggleViewMode}
              className="flex items-center gap-1.5 whitespace-nowrap rounded-full border border-line-strong bg-white px-3 py-1.5 text-xs font-semibold text-ink shadow-sm hover:border-primary hover:text-primary transition"
              title="Ver protótipo na moldura de celular"
            >
              <Smartphone className="size-3.5 text-accent" />
              <span className="hidden sm:inline">Ver no Celular</span>
            </button>

            {/* Botão de Notificações */}
            <div ref={notifRef} className="relative">
              <button
                type="button"
                onClick={onToggleNotif}
                aria-expanded={notifOpen}
                aria-label={unread ? "Notificações, 1 novo alerta" : "Notificações"}
                className="relative grid size-10 place-items-center rounded-full text-ink transition hover:bg-surface-2"
              >
                <Bell className="size-5" />
                {unread && (
                  <span className="absolute right-2 top-2 size-2.5 rounded-full bg-accent ring-2 ring-white" />
                )}
              </button>

              {/* Popover de Notificação no Desktop */}
              {notifOpen && (
                <div className="absolute right-0 top-12 z-50 w-80 rounded-2xl border border-line bg-white p-4 shadow-xl">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <PrefluxIcon className="size-6 shrink-0" />
                      <p className="text-xs font-semibold text-primary">Preflux Alerta</p>
                    </div>
                    <button
                      type="button"
                      onClick={onToggleNotif}
                      className="text-muted hover:text-ink"
                    >
                      <X className="size-4" />
                    </button>
                  </div>
                  <p className="mt-2 text-xs leading-relaxed text-ink">{notificationMessage}</p>
                  <button
                    type="button"
                    onClick={() => {
                      onToggleNotif();
                      onGoNotification();
                    }}
                    className="mt-3 flex w-full items-center justify-center gap-1 rounded-xl bg-primary py-2 text-xs font-semibold text-white hover:bg-primary-strong"
                  >
                    Ver medida sugerida <ChevronRight className="size-3.5" />
                  </button>
                </div>
              )}
            </div>

            {/* Avatar do Negócio / Usuário */}
            <button
              type="button"
              onClick={() => onProfileOpen(!profileOpen)}
              aria-label="Abrir perfil da empresa"
              className="grid size-10 place-items-center rounded-full bg-primary text-xs font-bold text-white shadow-sm hover:bg-primary-strong transition"
            >
              {business.name
                .split(" ")
                .filter((word) => !["do", "da", "de", "&"].includes(word.toLowerCase()))
                .slice(0, 2)
                .map((word) => word[0])
                .join("")}
            </button>
          </div>
        </header>

        {/* Conteúdo Renderizado da Tela Atual */}
        <main className="flex-1 px-6 py-6 lg:px-10 lg:py-8">
          <div className="mx-auto w-full max-w-7xl">{children}</div>
        </main>
      </div>
    </div>
  );
}
