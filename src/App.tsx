import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  BatteryFull,
  Bell,
  ChartColumn,
  ChevronRight,
  House,
  Monitor,
  ReceiptText,
  Signal,
  Smartphone,
  TrendingUp,
  Wifi,
  X,
  type LucideIcon,
} from "lucide-react";
import {
  businesses,
  operationalData,
  businessToday,
  localISODate,
  type Business,
  type BusinessId,
  type OptionId,
  type Payable,
} from "./data/mockData";
import { PrefluxHome, type Horizon } from "./components/PrefluxHome";
import { OptionDetail } from "./components/OptionDetail";
import { DesktopLayout } from "./components/DesktopLayout";
import {
  CashScreen,
  DashboardScreen,
  SalesScreen,
  type EntryPreset,
} from "./components/AppScreens";
import { BusinessListContext } from "./components/BusinessSelect";
import { DataOriginContext, DemoNotice } from "./components/ui";
import { buildCustomBusiness, type CustomProfile } from "./lib/customBusiness";
import {
  applyLedger,
  entryArrivals,
  type LedgerDraft,
  type LedgerEntry,
  type PaidRecord,
} from "./lib/ledger";
import { summarize } from "./lib/forecast";
import { formatBRL, formatShortDate } from "./lib/format";
import { Onboarding } from "./components/Onboarding";
import { ProfileScreen } from "./components/ProfileScreen";
import { PrefluxBrand, PrefluxIcon } from "./components/PrefluxBrand";
import {
  SESSION_CHANGED_EVENT,
  checkApiHealth,
  deleteServerAccount,
  saveMvpSession,
  fetchServerForecast,
  mergeServerLedger,
  realSessionToken,
  syncCompanyToBackend,
  type ServerForecast,
} from "./lib/apiClient";
import { HOTKEY_HELP, isTypingTarget, resolveHotkey } from "./lib/hotkeys";
import { wipeBrowserData } from "./lib/lgpd";
import { FORECAST_LOG_KEY, parseForecastLog, recordSnapshot } from "./lib/forecastLog";
import {
  anchorStatementBalance,
  anchorTypedBalance as anchorTypedBalanceTo,
} from "./lib/balanceAnchor";
import {
  EMPTY_PENDING,
  adoptMerged,
  hasPendingOps,
  sameCustomLedger,
  normalizePending,
  withDeletedEntry,
  withNewlyPaid,
  withUnpaid,
  withoutSent,
  type PendingLedgerOps,
} from "./lib/ledgerSync";
import { printExecutivePdfReport } from "./lib/report";

type Tab = "inicio" | "vendas" | "caixa" | "preflux";
type DemoScreen = "onboarding" | Tab;

function loadJSON<T>(key: string, fallback: T): T {
  if (typeof window === "undefined") return fallback;
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

export default function App() {
  const [customProfile, setCustomProfile] = useState<CustomProfile | null>(() =>
    loadJSON<CustomProfile | null>("preflux-custom-profile", null),
  );
  const [businessId, setBusinessId] = useState<BusinessId>(() =>
    loadJSON<CustomProfile | null>("preflux-custom-profile", null) ? "custom" : "bar",
  );
  const [horizon, setHorizon] = useState<Horizon>(60);
  const [tab, setTab] = useState<Tab>("inicio");
  const [detail, setDetail] = useState<OptionId | null>(null);
  const [activeOptionOverlays, setActiveOptionOverlays] = useState<OptionId[]>([]);
  const [profileOpen, setProfileOpen] = useState(false);
  const [onboarding, setOnboarding] = useState(
    () => typeof window !== "undefined" && localStorage.getItem("preflux-onboarding") !== "done",
  );
  const [onboardingKey, setOnboardingKey] = useState(0);
  const [entries, setEntries] = useState<LedgerEntry[]>(() =>
    loadJSON<LedgerEntry[]>("preflux-entries", []),
  );
  const [paid, setPaid] = useState<PaidRecord[]>(() =>
    loadJSON<PaidRecord[]>("preflux-paid", []),
  );
  const [pendingOps, setPendingOps] = useState<PendingLedgerOps>(() =>
    normalizePending(loadJSON<Partial<PendingLedgerOps> | null>("preflux-ledger-pending", null)),
  );
  const [forecastLog, setForecastLog] = useState(() =>
    parseForecastLog(loadJSON<unknown>(FORECAST_LOG_KEY, [])),
  );
  const [cashOpenRequest, setCashOpenRequest] = useState(0);
  const [cashPreset, setCashPreset] = useState<EntryPreset>("entry");
  const [toast, setToast] = useState<{ title: string; detail: string } | null>(null);
  const toastTimer = useRef<number | undefined>(undefined);
  const [notifOpen, setNotifOpen] = useState(false);
  const [unread, setUnread] = useState(true);
  const [pendingScroll, setPendingScroll] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const homeScroll = useRef(0);
  const prevViewKey = useRef<string>("inicio");
  const [apiOnline, setApiOnline] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [serverForecast, setServerForecast] = useState<ServerForecast | null>(null);
  const [sessionTick, setSessionTick] = useState(0);
  // "Meu negócio" usa a data real do dispositivo; a conferência periódica cobre a virada do dia
  // com o app aberto. As demonstrações seguem na data de referência fixa.
  const [realToday, setRealToday] = useState(() => localISODate());
  useEffect(() => {
    const check = () => setRealToday((cur) => (cur === localISODate() ? cur : localISODate()));
    const id = window.setInterval(check, 60_000);
    document.addEventListener("visibilitychange", check);
    return () => {
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", check);
    };
  }, []);
  const [viewMode, setViewMode] = useState<"desktop" | "mobile">(() => {
    if (typeof window !== "undefined") {
      const saved = localStorage.getItem("preflux-view-mode");
      if (saved === "desktop" || saved === "mobile") return saved;
      return window.innerWidth >= 1024 ? "desktop" : "mobile";
    }
    return "desktop";
  });

  // Abaixo de 768 px o modo desktop não cabe (só a barra lateral tem 256 px): usa sempre o layout
  // de celular, sem apagar a preferência salva, que volta a valer quando a janela alarga.
  const [narrowScreen, setNarrowScreen] = useState(
    () => typeof window !== "undefined" && window.innerWidth < 768,
  );
  useEffect(() => {
    const onResize = () => setNarrowScreen(window.innerWidth < 768);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);
  const effectiveViewMode = narrowScreen ? "mobile" : viewMode;

  const toggleViewMode = () => {
    setViewMode((cur) => {
      const next = cur === "desktop" ? "mobile" : "desktop";
      try {
        localStorage.setItem("preflux-view-mode", next);
      } catch {
        // Ignora
      }
      return next;
    });
  };

  useEffect(() => {
    void checkApiHealth().then(setApiOnline);
  }, []);

  useEffect(() => {
    try {
      if (customProfile) {
        localStorage.setItem("preflux-custom-profile", JSON.stringify(customProfile));
      } else {
        localStorage.removeItem("preflux-custom-profile");
      }
    } catch {
      // Ignora indisponibilidade de storage
    }
  }, [customProfile]);

  useEffect(() => {
    try {
      localStorage.setItem("preflux-entries", JSON.stringify(entries));
    } catch {
      // Ignora indisponibilidade de storage
    }
  }, [entries]);

  useEffect(() => {
    try {
      localStorage.setItem("preflux-paid", JSON.stringify(paid));
    } catch {
      // Ignora indisponibilidade de storage
    }
  }, [paid]);

  useEffect(() => {
    try {
      localStorage.setItem("preflux-ledger-pending", JSON.stringify(pendingOps));
    } catch {
      // Ignora indisponibilidade de storage
    }
  }, [pendingOps]);

  // Com a API ativa e uma sessão real, a curva de "Meu negócio" vem do motor do servidor
  // (Walk-Forward + Monte Carlo). Sem isso, segue a série sintética local.
  useEffect(() => {
    const onSession = () => setSessionTick((n) => n + 1);
    window.addEventListener(SESSION_CHANGED_EVENT, onSession);
    return () => window.removeEventListener(SESSION_CHANGED_EVENT, onSession);
  }, []);
  useEffect(() => {
    if (!apiOnline || !customProfile) {
      setServerForecast(null);
      return;
    }
    let cancelled = false;
    void (async () => {
      await syncCompanyToBackend(customProfile);
      const next = await fetchServerForecast(realToday);
      if (!cancelled) setServerForecast(next);
    })();
    return () => {
      cancelled = true;
    };
  }, [apiOnline, customProfile, sessionTick, realToday]);

  // Caixa manual de "Meu negócio" no servidor, por mescla: a cada alteração (e ao entrar), o app
  // envia o que tem mais o que excluiu/desfez, e adota o resultado — que inclui o que outros
  // aparelhos lançaram e não traz de volta o que algum deles excluiu.
  const hasCustomProfile = customProfile !== null;
  const ledgerVersion = useRef(0);
  useEffect(() => {
    ledgerVersion.current += 1;
  }, [entries, paid]);
  // Sem alterações locais, a mescla também roda a cada minuto e ao voltar para a aba, para trazer
  // o que foi lançado em outro aparelho.
  const [ledgerPullTick, setLedgerPullTick] = useState(0);
  useEffect(() => {
    if (!apiOnline || !hasCustomProfile) return;
    const pull = () => {
      if (document.visibilityState === "visible") setLedgerPullTick((n) => n + 1);
    };
    const id = window.setInterval(pull, 60_000);
    document.addEventListener("visibilitychange", pull);
    return () => {
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", pull);
    };
  }, [apiOnline, hasCustomProfile]);
  useEffect(() => {
    const token = apiOnline && hasCustomProfile ? realSessionToken() : null;
    if (!token) return;
    const id = window.setTimeout(() => {
      const versionAtSend = ledgerVersion.current;
      const sentPending = pendingOps;
      const localCustom = {
        entries: entries.filter((e) => e.businessId === "custom"),
        paid: paid.filter((p) => p.businessId === "custom"),
      };
      void mergeServerLedger(localCustom.entries, localCustom.paid, sentPending, realToday).then(
        (merged) => {
          if (!merged) return;
          if (hasPendingOps(sentPending)) setPendingOps((prev) => withoutSent(prev, sentPending));
          // Se o usuário mexeu no caixa enquanto a mescla estava no ar, a próxima resolve.
          if (ledgerVersion.current !== versionAtSend || sameCustomLedger(localCustom, merged))
            return;
          const next = adoptMerged(entries, paid, merged);
          setEntries(next.entries);
          setPaid(next.paid);
        },
      );
    }, 800);
    return () => window.clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entries, paid, pendingOps, apiOnline, hasCustomProfile, sessionTick, realToday, ledgerPullTick]);

  const custom = useMemo(
    () => (customProfile ? buildCustomBusiness(customProfile, serverForecast, realToday) : null),
    [customProfile, serverForecast, realToday],
  );
  const allBusinesses = useMemo<Business[]>(
    () => (custom ? [...businesses, custom.business] : businesses),
    [custom],
  );
  const base = useMemo(() => {
    if (businessId === "custom" && custom) return custom;
    const id = businessId === "custom" ? "bar" : businessId;
    return { business: businesses.find((b) => b.id === id)!, data: operationalData[id] };
  }, [businessId, custom]);
  // Estado derivado único: Início, Caixa diário e Previsão leem os mesmos números.
  const effective = useMemo(
    () => applyLedger(base.business, base.data, entries, paid),
    [base, entries, paid],
  );
  const business = effective.business;
  const data = effective.data;
  const viewKey = profileOpen
    ? "profile"
    : tab !== "preflux"
      ? tab
      : detail
        ? `detail-${detail}`
        : "home";

  // Ao trocar de tela: só restaura rolagem ao voltar de um detalhe (detail-*) para Previsão (home).
  // No celular rola o <main> da moldura; no desktop rola a própria janela.
  useLayoutEffect(() => {
    const returningFromDetail =
      viewKey === "home" && prevViewKey.current.startsWith("detail-");
    const top = returningFromDetail ? homeScroll.current : 0;
    const el = scrollRef.current;
    if (el) el.scrollTop = top;
    else window.scrollTo(0, top);
    prevViewKey.current = viewKey;
  }, [viewKey, onboarding]);

  const currentScroll = () => scrollRef.current?.scrollTop ?? window.scrollY;

  useEffect(() => {
    if (!pendingScroll || viewKey !== "home") return;
    const target = document.getElementById(pendingScroll);
    target?.scrollIntoView({ behavior: "smooth", block: "start" });
    setPendingScroll(null);
  }, [pendingScroll, viewKey]);

  const scrollTo = (id: string) => {
    setTab("preflux");
    setDetail(null);
    setPendingScroll(id);
  };

  const openOption = (id: OptionId) => {
    homeScroll.current = currentScroll();
    setDetail(id);
  };

  const toggleOptionOverlay = (id: OptionId) => {
    setActiveOptionOverlays((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  };

  const clearOptionOverlays = () => {
    setActiveOptionOverlays([]);
  };

  const simulateOptionOnMain = (id: OptionId) => {
    setActiveOptionOverlays((prev) => (prev.includes(id) ? prev : [...prev, id]));
    homeScroll.current = 0;
    setDetail(null);
    setTab("preflux");
    setPendingScroll("previsao");
  };


  const toggleNotification = () => {
    setNotifOpen((v) => !v);
    setUnread(false);
  };

  const showToast = (title: string, detail: string) => {
    setToast({ title, detail });
    window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), 7000);
  };

  const showImpact = (
    title: string,
    nextEntries: LedgerEntry[],
    nextPaid: PaidRecord[],
    extra = "",
  ) => {
    const before = summarize(business.forecast);
    const next = applyLedger(base.business, base.data, nextEntries, nextPaid);
    const after = summarize(next.business.forecast);
    const same = (x: number, y: number) => Math.round(x) === Math.round(y);
    // Mostra o que de fato mudou, na ordem do que mais importa: o dia mais apertado, o saldo de
    // hoje e, por fim, o saldo no fim do horizonte. Antes, um lançamento que só entra depois do
    // dia mais apertado (ex.: crédito em D+30) gerava "Saldo hoje: R$ X → R$ X", sem informação.
    const detail = !same(before.min.central, after.min.central)
      ? `Menor saldo previsto: ${formatBRL(before.min.central)} → ${formatBRL(after.min.central)}`
      : !same(data.currentBalance, next.data.currentBalance)
        ? `Saldo hoje: ${formatBRL(data.currentBalance)} → ${formatBRL(next.data.currentBalance)}`
        : !same(before.end.central, after.end.central)
          ? `Saldo no fim de ${business.forecast.length} dias: ${formatBRL(before.end.central)} → ${formatBRL(after.end.central)}`
          : "Fora do horizonte de 60 dias: a previsão não muda.";
    showToast(title, extra ? `${extra} · ${detail}` : detail);
  };

  const saveEntry = (draft: LedgerDraft) => {
    const entry: LedgerEntry = { ...draft, id: `${businessId}-manual-${Date.now()}`, businessId };
    const nextEntries = [entry, ...entries];
    const arrivals = entryArrivals(draft, business.templateId);
    const later = arrivals.find((a) => a.date > businessToday(business));
    const extra = draft.future
      ? `Vence em ${formatShortDate(draft.dueDate!)}`
      : draft.kind === "in" && later
        ? `Entra no caixa a partir de ${formatShortDate(later.date)}`
        : "";
    setEntries(nextEntries);
    showImpact("Lançamento salvo · Previsão atualizada", nextEntries, paid, extra);
  };

  const deleteEntry = (id: string) => {
    const nextEntries = entries.filter((e) => e.id !== id);
    if (nextEntries.length === entries.length) return; // nada a remover: não anuncia o que não fez
    // Se era uma conta a pagar já baixada, a baixa sai junto (não fica registro órfão).
    const nextPaid = paid.filter((r) => !(r.payableId === id && r.businessId === businessId));
    setEntries(nextEntries);
    if (nextPaid.length !== paid.length) setPaid(nextPaid);
    if (businessId === "custom")
      setPendingOps((prev) => withDeletedEntry(prev, id, nextPaid.length !== paid.length, Date.now()));
    showImpact("Lançamento removido · Previsão atualizada", nextEntries, nextPaid);
  };

  const markPaid = (payable: Payable) => {
    const nextPaid = [
      ...paid,
      { payableId: payable.id, businessId, paidDate: businessToday(business), markedAt: Date.now() },
    ];
    setPaid(nextPaid);
    if (businessId === "custom") setPendingOps((prev) => withNewlyPaid(prev, payable.id));
    showImpact(`${payable.description} paga · Previsão atualizada`, entries, nextPaid);
  };

  const unmarkPaid = (payableId: string) => {
    const nextPaid = paid.filter(
      (r) => !(r.payableId === payableId && r.businessId === businessId),
    );
    setPaid(nextPaid);
    if (businessId === "custom") setPendingOps((prev) => withUnpaid(prev, payableId, Date.now()));
    showImpact("Pagamento desfeito · Previsão atualizada", entries, nextPaid);
  };

  /** Carimba a data do saldo: nova quando o saldo muda, preservada quando só o resto muda. */
  const withBalanceDate = (next: CustomProfile, previous: CustomProfile | null): CustomProfile => ({
    ...next,
    balanceDate:
      previous?.balanceDate && previous.initialBalance === next.initialBalance
        ? previous.balanceDate
        : localISODate(),
  });

  const anchorTypedBalance = (profile: CustomProfile) =>
    anchorTypedBalanceTo(profile, entries, paid, realToday);

  /** Perfil vindo do cadastro: saldo do extrato (não alterado) vale para a data do extrato. */
  const anchorOnboardingProfile = (profile: CustomProfile, opts?: { statementAsOf?: string }) =>
    opts?.statementAsOf && profile.initialBalance !== undefined
      ? anchorStatementBalance(profile, profile.initialBalance, opts.statementAsOf, entries, paid, realToday)
      : anchorTypedBalance(profile);

  const updateBusinessProfile = (
    rawProfile: CustomProfile,
    opts?: { balanceTyped?: boolean; statement?: { balance: number; asOf: string | null } },
  ) => {
    const nextProfile = opts?.statement
      ? anchorStatementBalance(
          rawProfile,
          opts.statement.balance,
          opts.statement.asOf,
          entries,
          paid,
          realToday,
        )
      : opts?.balanceTyped
        ? anchorTypedBalance(rawProfile)
        : withBalanceDate(rawProfile, customProfile);
    setCustomProfile(nextProfile);
    void syncCompanyToBackend(nextProfile);
    setBusinessId("custom");
    showToast(
      `Negócio atualizado: ${nextProfile.name}`,
      `${nextProfile.segment} · Previsão recalculada com os novos parâmetros.`,
    );
  };

  /**
   * "Apagar meus dados": apaga a conta no servidor (se houver login) e todos os dados da Preflux
   * deste navegador, além de restaurar a demonstração. Se o servidor não responder, apaga o local
   * mesmo assim e avisa que os dados do servidor continuam lá.
   */
  const wipeAllData = async () => {
    const server = await deleteServerAccount();
    wipeBrowserData();
    saveMvpSession(null);
    // Zera também o que está na memória do app. Antes chamava `resetAllData`, que passou a
    // preservar "Meu negócio": os lançamentos voltavam a ser gravados logo depois de apagados.
    setEntries([]);
    setPaid([]);
    setPendingOps(EMPTY_PENDING);
    setCustomProfile(null);
    setForecastLog([]);
    setActiveOptionOverlays([]);
    setBusinessId("bar");
    setProfileOpen(false);
    setDetail(null);
    showToast(
      server === "failed" ? "Dados apagados só deste navegador" : "Seus dados foram apagados",
      server === "deleted"
        ? "Conta, negócio, contas, lançamentos e histórico foram removidos do servidor e deste navegador."
        : server === "failed"
          ? "O servidor não respondeu: o que foi sincronizado continua lá. Tente de novo com a API ativa."
          : "Negócio, lançamentos, contas pagas e extratos importados foram removidos deste navegador.",
    );
  };

  // Limpa só o que foi lançado nos negócios de exemplo. Antes, este botão (um clique, sem
  // confirmação, ao lado de "Modo Celular") apagava também "Meu negócio" e todo o caixa dele; no
  // piloto isso perderia os dados reais do lojista. Apagar tudo fica em "Apagar meus dados" (Perfil).
  const resetAllData = () => {
    setEntries((list) => list.filter((e) => e.businessId === "custom"));
    setPaid((list) => list.filter((p) => p.businessId === "custom"));
    setActiveOptionOverlays([]);
    setProfileOpen(false);
    setDetail(null);
    showToast(
      "Exemplos restaurados",
      customProfile
        ? "Lançamentos feitos nos negócios de exemplo foram limpos. Seu negócio não foi alterado."
        : "Lançamentos e contas pagas dos negócios de exemplo foram limpos.",
    );
  };

  const viewImpact = () => {
    setToast(null);
    setProfileOpen(false);
    setDetail(null);
    homeScroll.current = 0;
    setTab("preflux");
    setPendingScroll("previsao");
  };

  const openCashEntry = (preset: EntryPreset) => {
    setCashPreset(preset);
    setCashOpenRequest((request) => request + 1);
    setTab("caixa");
  };

  const finishOnboarding = (nextTab: Tab) => {
    localStorage.setItem("preflux-onboarding", "done");
    setOnboarding(false);
    setProfileOpen(false);
    setDetail(null);
    setTab(nextTab);
  };

  const openDemoScreen = (screen: DemoScreen) => {
    setNotifOpen(false);
    setProfileOpen(false);
    setDetail(null);
    if (screen === "onboarding") {
      setOnboardingKey((key) => key + 1);
      setOnboarding(true);
      return;
    }
    setOnboarding(false);
    homeScroll.current = 0;
    setTab(screen);
  };

  // Atalhos de teclado globais (N, V, C, 1–4, H, P, vírgula, ?, Esc).
  const hotkeyHandler = useRef<(e: KeyboardEvent) => void>(() => {});
  hotkeyHandler.current = (e) => {
    const action = resolveHotkey(e);
    if (!action || e.defaultPrevented) return;
    if (action.type === "escape") {
      // Janelas modais (role="dialog") tratam o próprio Esc.
      if (helpOpen) setHelpOpen(false);
      else if (document.querySelector('[role="dialog"]')) return;
      else if (notifOpen) setNotifOpen(false);
      else if (toast) setToast(null);
      else if (profileOpen) setProfileOpen(false);
      else if (tab === "preflux" && detail) setDetail(null);
      return;
    }
    if (isTypingTarget(e.target) || e.repeat) return;
    if (action.type === "help") {
      e.preventDefault();
      setHelpOpen((v) => !v);
      return;
    }
    if (onboarding || helpOpen || document.querySelector('[role="dialog"]')) return;
    e.preventDefault();
    setNotifOpen(false);
    switch (action.type) {
      case "new-entry":
        setProfileOpen(false);
        openCashEntry(action.preset);
        break;
      case "tab":
        setProfileOpen(false);
        setDetail(null);
        homeScroll.current = 0;
        setTab(action.tab);
        break;
      case "toggle-horizon":
        if (tab === "preflux" && !profileOpen) setHorizon((h) => (h === 60 ? 30 : 60));
        break;
      case "report":
        printExecutivePdfReport({ business, horizon, activeOptionOverlays, customProfile });
        break;
      case "profile":
        setProfileOpen((v) => !v);
        break;
    }
  };
  useEffect(() => {
    const listener = (e: KeyboardEvent) => hotkeyHandler.current(e);
    window.addEventListener("keydown", listener);
    return () => window.removeEventListener("keydown", listener);
  }, []);

  const tightDate = formatShortDate(summarize(business.forecast).min.date);
  const notificationMessage =
    business.status.level === "positive"
      ? "Seu caixa segue saudável nos próximos 60 dias. Veja sugestões para o negócio."
      : `Seu caixa pode ficar apertado perto de ${tightDate}. Veja o que fazer.`;
  // Só os exemplos podem ser restaurados por esse atalho (ver `resetAllData`).
  const hasUserModifications =
    entries.some((e) => e.businessId !== "custom") || paid.some((p) => p.businessId !== "custom");

  const isCustomActive = businessId === "custom" && customProfile !== null;

  // Diário de previsões (src/lib/forecastLog.ts): um retrato por dia do negócio próprio, para medir
  // o acerto com os dados reais do piloto. Os exemplos ficam de fora (data de referência fixa).
  const snapshotToday = isCustomActive ? business.today : undefined;
  const snapshotBalance = data.currentBalance;
  // Conferido = o saldo foi digitado ou veio do extrato hoje (a data do saldo é carimbada quando muda).
  const snapshotConfirmed = !!snapshotToday && business.balanceDate === snapshotToday;
  const snapshotForecast = business.forecast;
  useEffect(() => {
    if (!snapshotToday || snapshotForecast.length === 0) return;
    setForecastLog((log) => {
      const next = recordSnapshot(log, {
        today: snapshotToday,
        balance: snapshotBalance,
        confirmed: snapshotConfirmed,
        forecast: snapshotForecast,
      });
      if (next !== log) {
        try {
          localStorage.setItem(FORECAST_LOG_KEY, JSON.stringify(next));
        } catch {
          // Navegador sem armazenamento: o diário fica só nesta sessão.
        }
      }
      return next;
    });
  }, [snapshotToday, snapshotBalance, snapshotConfirmed, snapshotForecast]);
  const renderActiveScreen = () => (
    <DataOriginContext.Provider value={isCustomActive ? "custom" : "demo"}>
      {!onboarding && !profileOpen && !isCustomActive && (
        <DemoNotice
          ownName={customProfile?.name?.trim() || (customProfile ? "Meu negócio" : null)}
          onStartOwn={() => openDemoScreen("onboarding")}
          onGoOwn={() => {
            clearOptionOverlays();
            setDetail(null);
            setBusinessId("custom");
          }}
        />
      )}
      {renderScreen()}
    </DataOriginContext.Provider>
  );

  const renderScreen = () => {
    if (onboarding) {
      return (
        <div className="mx-auto max-w-xl py-4 sm:py-8">
          <div className="rounded-3xl border border-line bg-surface p-4 shadow-card sm:p-6">
            <Onboarding
              key={onboardingKey}
              initialProfile={customProfile}
              onComplete={(profile, opts) => {
                const anchored = anchorOnboardingProfile(profile, opts);
                setCustomProfile(anchored);
                void syncCompanyToBackend(anchored);
                setPaid((records) => records.filter((r) => r.businessId !== "custom"));
                setBusinessId("custom");
                finishOnboarding("preflux");
              }}
              onSkip={() => finishOnboarding("inicio")}
            />
          </div>
        </div>
      );
    }

    return (
      <div key={viewKey} className="view-in">
        {profileOpen ? (
          <ProfileScreen
            business={business}
            data={data}
            customProfile={customProfile}
            forecastLog={forecastLog}
            onBack={() => setProfileOpen(false)}
            onUpdateProfile={updateBusinessProfile}
            onResetData={() => void wipeAllData()}
            onLogout={() => openDemoScreen("onboarding")}
          />
        ) : tab === "inicio" ? (
          <DashboardScreen
            business={business}
            data={data}
            onBusinessChange={setBusinessId}
            onForecast={() => setTab("preflux")}
            onRegister={openCashEntry}
          />
        ) : tab === "vendas" ? (
          <SalesScreen
            business={business}
            data={data}
            onBusinessChange={setBusinessId}
            onRegister={() => openCashEntry("sale")}
          />
        ) : tab === "caixa" ? (
          <CashScreen
            business={business}
            data={data}
            onBusinessChange={setBusinessId}
            onSave={saveEntry}
            onMarkPaid={markPaid}
            onDeleteEntry={deleteEntry}
            onUnmarkPaid={unmarkPaid}
            openRequest={cashOpenRequest}
            preset={cashPreset}
            onOpenHandled={() => setCashOpenRequest(0)}
          />
        ) : detail ? (
          <OptionDetail
            business={business}
            optionId={detail}
            horizon={horizon}
            onHorizonChange={setHorizon}
            onSimulateOnMain={simulateOptionOnMain}
            isProjected={activeOptionOverlays.includes(detail)}
            onToggleProject={(id) => {
              toggleOptionOverlay(id);
              homeScroll.current = 0;
              setDetail(null);
              setTab("preflux");
              setPendingScroll("previsao");
            }}
            onBack={() => setDetail(null)}
            onTestOther={() => scrollTo("teste-pix")}
          />
        ) : (
          <PrefluxHome
            business={business}
            onBusinessChange={(id) => {
              clearOptionOverlays();
              setBusinessId(id);
            }}
            horizon={horizon}
            onHorizonChange={setHorizon}
            onOpenOption={openOption}
            scrollTo={scrollTo}
            userChanges={effective.changes}
            activeOptionOverlays={activeOptionOverlays}
            onToggleOptionOverlay={toggleOptionOverlay}
            onClearOptionOverlays={clearOptionOverlays}
          />
        )}
      </div>
    );
  };

  if (effectiveViewMode === "desktop") {
    return (
      <BusinessListContext.Provider value={allBusinesses}>
        <DesktopLayout
          currentTab={tab}
          onTabChange={(t) => {
            if (t === "preflux" && tab === "preflux" && detail) setDetail(null);
            setProfileOpen(false);
            setOnboarding(false);
            setTab(t);
          }}
          profileOpen={profileOpen}
          onProfileOpen={setProfileOpen}
          onboarding={onboarding}
          onOpenOnboarding={() => openDemoScreen("onboarding")}
          business={business}
          businessOptions={allBusinesses}
          onBusinessChange={(id) => {
            setActiveOptionOverlays([]);
            setBusinessId(id);
          }}
          apiOnline={apiOnline}
          unread={unread}
          notifOpen={notifOpen}
          onToggleNotif={toggleNotification}
          notificationMessage={notificationMessage}
          onGoNotification={() => {
            setNotifOpen(false);
            setTab("preflux");
            scrollTo("sugestao");
          }}
          onOpenCashEntry={openCashEntry}
          hasUserModifications={hasUserModifications}
          onResetDemo={resetAllData}
          onToggleViewMode={toggleViewMode}
          currentBalance={data.currentBalance}
          payables={data.payables}
          activeOptionOverlays={activeOptionOverlays}
          customProfile={customProfile}
          onOpenShortcuts={() => setHelpOpen(true)}
        >
          {renderActiveScreen()}
        </DesktopLayout>
        {helpOpen && <ShortcutsHelp onClose={() => setHelpOpen(false)} />}
        {toast && (
          <div
            role="status"
            className="view-in fixed bottom-6 right-6 z-50 max-w-sm rounded-2xl bg-ink p-4 text-white shadow-2xl"
          >
            <div className="flex items-start gap-3">
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold leading-snug">{toast.title}</p>
                <p className="mt-1 text-xs leading-snug text-white/80">{toast.detail}</p>
              </div>
              <button
                type="button"
                onClick={() => setToast(null)}
                aria-label="Fechar aviso"
                className="-mr-1 -mt-1 grid size-8 shrink-0 place-items-center rounded-full text-white/80 hover:bg-white/10"
              >
                <X aria-hidden className="size-4" />
              </button>
            </div>
            {(tab !== "preflux" || detail || profileOpen) && (
              <button
                type="button"
                onClick={viewImpact}
                className="mt-3 inline-flex min-h-9 items-center gap-1 rounded-full bg-white px-3.5 text-xs font-semibold text-primary transition hover:bg-surface-2"
              >
                Ver impacto na previsão <ChevronRight aria-hidden className="size-4" />
              </button>
            )}
          </div>
        )}
      </BusinessListContext.Provider>
    );
  }

  return (
    <BusinessListContext.Provider value={allBusinesses}>
      <div className="min-h-[100dvh] bg-canvas sm:px-6 sm:py-6 lg:py-8">
        <div className="mx-auto flex max-w-6xl items-center justify-center gap-16 xl:gap-24">
          <BrandPanel
            activeScreen={onboarding ? "onboarding" : tab}
            businessId={businessId}
            businessOptions={allBusinesses}
            hasUserModifications={hasUserModifications}
            onScreenChange={openDemoScreen}
            onBusinessChange={(id) => {
              setActiveOptionOverlays([]);
              setBusinessId(id);
            }}
            onResetDemo={resetAllData}
            onToggleViewMode={narrowScreen ? undefined : toggleViewMode}
          />

          <div className="flex w-full flex-col items-center sm:w-auto">
            {helpOpen && <ShortcutsHelp onClose={() => setHelpOpen(false)} />}
            {/* Moldura do celular */}
            <div className="w-full sm:w-auto sm:rounded-[58px] sm:bg-[#0E1C26] sm:p-[12px] sm:shadow-[0_40px_80px_-30px_rgba(14,28,38,0.55),inset_0_0_0_2px_#2A3A46]">
              <div className="relative flex h-[100dvh] w-full flex-col overflow-hidden bg-surface sm:h-[clamp(560px,calc(100dvh-150px),780px)] sm:w-[390px] sm:rounded-[46px]">
                <StatusBar />

                {onboarding ? (
                  <Onboarding
                    key={onboardingKey}
                    initialProfile={customProfile}
                    onComplete={(profile, opts) => {
                      const anchored = anchorOnboardingProfile(profile, opts);
                      setCustomProfile(anchored);
                      void syncCompanyToBackend(anchored);
                      setPaid((records) => records.filter((r) => r.businessId !== "custom"));
                      setBusinessId("custom");
                      finishOnboarding("preflux");
                    }}
                    onSkip={() => finishOnboarding("inicio")}
                  />
                ) : (
                  <>
                    {/* Cabeçalho do app */}
                    <div className="relative z-20 flex h-14 shrink-0 items-center justify-between border-b border-line bg-white/90 px-4 backdrop-blur">
                      <div className="flex items-center gap-2">
                        <PrefluxBrand iconClassName="size-8" textClassName="text-[18px]" />
                        <span
                          className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${
                            apiOnline
                              ? "border-ok/40 bg-ok-soft text-ok"
                              : "border-line-strong text-muted"
                          }`}
                        >
                          {apiOnline ? "MVP · API ativa" : "protótipo"}
                        </span>
                      </div>
                      <div className="flex items-center">
                        {!narrowScreen && (
                          <button
                            type="button"
                            onClick={toggleViewMode}
                            title="Alternar para Modo Desktop (Tela Cheia)"
                            aria-label="Alternar para Modo Desktop (Tela Cheia)"
                            className="grid size-11 place-items-center rounded-full text-ink transition hover:bg-surface-2"
                          >
                            <Monitor aria-hidden className="size-5 text-primary" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            setProfileOpen(true);
                            setNotifOpen(false);
                          }}
                          aria-label={`Abrir perfil de ${business.name}`}
                          className="grid size-11 place-items-center rounded-full text-ink transition hover:bg-surface-2"
                        >
                          <span className="grid size-8 place-items-center rounded-full bg-primary text-[11px] font-bold text-white">
                            {business.name
                              .split(" ")
                              .filter(
                                (word) => !["do", "da", "de", "&"].includes(word.toLowerCase()),
                              )
                              .slice(0, 2)
                              .map((word) => word[0])
                              .join("")}
                          </span>
                        </button>
                        <button
                          type="button"
                          onClick={toggleNotification}
                          aria-expanded={notifOpen}
                          aria-controls="aviso-simulado"
                          aria-label={unread ? "Notificações, 1 aviso novo" : "Notificações"}
                          className="relative grid size-11 place-items-center rounded-full text-ink transition hover:bg-surface-2"
                        >
                          <Bell aria-hidden className="size-[22px]" />
                          {unread && (
                            <span
                              aria-hidden
                              className="absolute right-2.5 top-2.5 size-2.5 rounded-full bg-accent ring-2 ring-white"
                            />
                          )}
                        </button>
                      </div>
                    </div>

                    <NotificationBanner
                      message={notificationMessage}
                      open={notifOpen}
                      onClose={() => setNotifOpen(false)}
                      onGo={() => {
                        setNotifOpen(false);
                        scrollTo("sugestao");
                      }}
                    />

                    {/* Conteúdo rolável */}
                    <main
                      ref={scrollRef}
                      className="pf-phone no-scrollbar relative flex-1 overflow-y-auto overscroll-contain"
                    >
                      {renderActiveScreen()}
                    </main>

                    {!profileOpen && (
                      <TabBar
                        tab={tab}
                        onChange={(t) => {
                          if (t === "preflux" && tab === "preflux" && detail) setDetail(null);
                          homeScroll.current = 0;
                          setTab(t);
                        }}
                      />
                    )}
                    {toast && (
                      <div
                        role="status"
                        className="view-in absolute bottom-[92px] left-3 right-3 z-50 rounded-2xl bg-ink p-3 pl-4 text-white shadow-xl"
                      >
                        <div className="flex items-start gap-2">
                          <div className="min-w-0 flex-1">
                            <p className="text-sm font-semibold leading-snug">{toast.title}</p>
                            <p className="mt-0.5 text-xs leading-snug text-white/80">
                              {toast.detail}
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => setToast(null)}
                            aria-label="Fechar aviso"
                            className="-mr-1 -mt-1 grid size-11 shrink-0 place-items-center rounded-full text-white/80 hover:bg-white/10"
                          >
                            <X aria-hidden className="size-4" />
                          </button>
                        </div>
                        {(tab !== "preflux" || detail || profileOpen) && (
                          <button
                            type="button"
                            onClick={viewImpact}
                            className="mt-1 inline-flex min-h-11 items-center gap-1 rounded-full bg-white px-4 text-xs font-semibold text-primary"
                          >
                            Ver impacto na previsão <ChevronRight aria-hidden className="size-4" />
                          </button>
                        )}
                      </div>
                    )}
                  </>
                )}
              </div>
            </div>

            <p className="mt-4 max-w-md px-6 pb-8 text-center text-[11px] leading-5 text-muted sm:max-w-none sm:px-0 sm:pb-4">
              Startup independente · UFSCar Labs — Rhédy Marques · Christian Hugo Cavalcante dos
              Santos · Otávio Martinez · Matheus Oliveira
            </p>
          </div>
        </div>
      </div>
    </BusinessListContext.Provider>
  );
}

function BrandPanel({
  activeScreen,
  businessId,
  businessOptions,
  hasUserModifications,
  onScreenChange,
  onBusinessChange,
  onResetDemo,
  onToggleViewMode,
}: {
  activeScreen: DemoScreen;
  businessId: BusinessId;
  businessOptions: Business[];
  hasUserModifications: boolean;
  onScreenChange: (screen: DemoScreen) => void;
  onBusinessChange: (id: BusinessId) => void;
  onResetDemo: () => void;
  onToggleViewMode?: () => void;
}) {
  const screens: { id: DemoScreen; label: string }[] = [
    { id: "onboarding", label: "Onboarding" },
    { id: "inicio", label: "Início" },
    { id: "vendas", label: "Vendas" },
    { id: "caixa", label: "Caixa" },
    { id: "preflux", label: "Previsão" },
  ];

  return (
    <aside className="hidden max-w-sm lg:block">
      <PrefluxBrand
        className="gap-4"
        iconClassName="size-16"
        textClassName="text-[56px] leading-none"
      />
      <p className="mt-5 text-[26px] font-semibold leading-tight tracking-tight text-ink">
        Antecipe cenários.
        <br />
        Decida com clareza.
      </p>
      <p className="mt-3 text-[15px] leading-relaxed text-muted">
        Previsão de caixa para pequenos negócios: veja como o saldo pode ficar nos próximos 30 ou 60
        dias, entenda o motivo e compare medidas antes de agir.
      </p>

      {onToggleViewMode && (
        <div className="mt-4">
          <button
            type="button"
            onClick={onToggleViewMode}
            className="flex w-full items-center justify-center gap-2.5 rounded-2xl bg-primary px-4 py-3 text-sm font-semibold text-white shadow-md transition hover:bg-primary-strong active:scale-[0.99]"
          >
            <Monitor className="size-4.5" />
            <span>Alternar para Modo Desktop (Tela Cheia)</span>
          </button>
        </div>
      )}

      <ul className="mt-5 space-y-2.5 text-sm text-ink">
        {[
          ["30 ou 60 dias", "cenário central e variação possível"],
          ["Linguagem simples", "motivos que o dono do negócio reconhece"],
          ["Compare antes", "medidas com efeito estimado no saldo"],
        ].map(([title, text]) => (
          <li key={title} className="flex items-start gap-3">
            <span aria-hidden className="mt-2 size-1.5 shrink-0 rounded-full bg-accent" />
            <span>
              <span className="font-semibold">{title}</span>{" "}
              <span className="text-muted">· {text}</span>
            </span>
          </li>
        ))}
      </ul>
      <p className="mt-5 inline-flex items-center gap-2 rounded-full border border-line-strong bg-white px-3.5 py-1.5 text-xs font-medium text-muted">
        <span aria-hidden className="size-1.5 rounded-full bg-primary" />
        Protótipo acadêmico · dados sintéticos
      </p>

      <section
        aria-labelledby="demo-shortcuts-title"
        className="mt-4 rounded-[20px] border border-line bg-white p-3.5 shadow-card"
      >
        <div className="flex items-center justify-between gap-2">
          <h2
            id="demo-shortcuts-title"
            className="text-[11px] font-semibold uppercase tracking-[0.12em] text-primary"
          >
            Atalhos da demonstração
          </h2>
          {hasUserModifications && (
            <button
              type="button"
              onClick={onResetDemo}
              className="rounded-full bg-surface-2 px-2.5 py-1 text-[10px] font-semibold text-primary hover:bg-surface-3"
            >
              Restaurar exemplos
            </button>
          )}
        </div>
        <div className="mt-3 grid grid-cols-5 gap-1 rounded-2xl bg-surface-2 p-1">
          {screens.map((screen) => {
            const active = activeScreen === screen.id;
            return (
              <button
                key={screen.id}
                type="button"
                aria-pressed={active}
                onClick={() => onScreenChange(screen.id)}
                className={`min-h-11 rounded-xl px-1 text-[10px] font-semibold transition ${
                  active ? "bg-white text-primary shadow-sm" : "text-muted hover:text-ink"
                }`}
              >
                {screen.label}
              </button>
            );
          })}
        </div>
        <div className="mt-3 grid grid-cols-2 gap-1.5" role="radiogroup" aria-label="Negócio">
          {businessOptions.map((item) => {
            const active = item.id === businessId;
            return (
              <button
                key={item.id}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => onBusinessChange(item.id)}
                className={`min-h-11 rounded-xl border px-2.5 text-left text-xs font-semibold transition ${
                  active
                    ? "border-primary bg-surface-2 text-primary"
                    : "border-line text-ink hover:border-line-strong"
                }`}
              >
                {item.name}
                {item.custom && (
                  <span className="block text-[10px] font-medium text-muted">
                    Meu negócio (criado agora)
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </section>
    </aside>
  );
}

function ShortcutsHelp({ onClose }: { onClose: () => void }) {
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="atalhos-title"
      onClick={onClose}
      className="fixed inset-0 z-[60] flex items-center justify-center bg-ink/50 p-4 backdrop-blur-xs"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="view-in max-h-[90dvh] w-full max-w-lg overflow-y-auto rounded-3xl bg-white p-6 shadow-2xl"
      >
        <div className="flex items-center justify-between gap-3">
          <h2 id="atalhos-title" className="text-xl font-bold text-ink">
            Atalhos de teclado
          </h2>
          <button
            type="button"
            autoFocus
            onClick={onClose}
            aria-label="Fechar atalhos"
            className="grid size-10 place-items-center rounded-full bg-surface-2 text-ink hover:bg-surface-3"
          >
            <X aria-hidden className="size-5" />
          </button>
        </div>
        <p className="mt-1 text-sm text-muted">
          Funcionam em qualquer tela, desde que você não esteja digitando em um campo.
        </p>
        <dl className="mt-4 divide-y divide-line">
          {HOTKEY_HELP.map((item) => (
            <div key={item.label} className="flex items-center justify-between gap-4 py-2.5">
              <dt className="text-sm text-ink">{item.label}</dt>
              <dd className="flex shrink-0 items-center gap-1">
                {item.keys.map((k) => (
                  <kbd
                    key={k}
                    className="min-w-7 rounded-md border border-line-strong bg-surface px-2 py-1 text-center text-xs font-semibold text-ink shadow-[0_1px_0_var(--color-line-strong)]"
                  >
                    {k}
                  </kbd>
                ))}
              </dd>
            </div>
          ))}
        </dl>
      </div>
    </div>
  );
}

function StatusBar() {
  return (
    <div
      className="relative z-20 flex h-11 shrink-0 items-center justify-between bg-white px-7 text-ink"
      aria-hidden
    >
      <span className="text-[15px] font-semibold tabular-nums">9:41</span>
      <span className="absolute left-1/2 top-2 hidden h-[30px] w-[110px] -translate-x-1/2 rounded-full bg-[#0E1C26] sm:block" />
      <span className="flex items-center gap-1.5">
        <Signal className="size-4" strokeWidth={2.4} />
        <Wifi className="size-4" strokeWidth={2.4} />
        <BatteryFull className="size-5" strokeWidth={2} />
      </span>
    </div>
  );
}

function NotificationBanner({
  message,
  open,
  onClose,
  onGo,
}: {
  message: string;
  open: boolean;
  onClose: () => void;
  onGo: () => void;
}) {
  return (
    <>
      <p role="status" className="sr-only">
        {open ? `Preflux, aviso simulado: ${message}` : ""}
      </p>
      <div
        id="aviso-simulado"
        aria-hidden={!open}
        inert={!open}
        className={`absolute inset-x-2.5 top-12 z-40 transition-all duration-500 ease-[cubic-bezier(0.2,0.9,0.25,1.15)] ${
          open ? "translate-y-0 opacity-100" : "pointer-events-none -translate-y-[140%] opacity-0"
        }`}
      >
        <div className="flex items-center gap-1 rounded-[22px] border border-white/60 bg-white/90 py-2 pl-3 pr-1 shadow-[0_18px_40px_-16px_rgba(14,28,38,0.45)] backdrop-blur-xl">
          <PrefluxIcon className="size-10" />
          <div className="min-w-0 flex-1 px-2">
            <p className="text-[11px] font-semibold text-muted">Preflux · aviso simulado</p>
            <p className="text-[13px] leading-snug text-ink">{message}</p>
          </div>
          <button
            type="button"
            onClick={onGo}
            aria-label="Ver a sugestão para o seu caixa"
            className="grid size-11 shrink-0 place-items-center rounded-full text-primary hover:bg-surface-2"
          >
            <ChevronRight aria-hidden className="size-5" />
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar aviso"
            className="grid size-11 shrink-0 place-items-center rounded-full text-muted hover:bg-surface-2"
          >
            <X aria-hidden className="size-4" />
          </button>
        </div>
      </div>
    </>
  );
}

const tabs: { id: Tab; label: string; Icon?: LucideIcon }[] = [
  { id: "inicio", label: "Início", Icon: House },
  { id: "vendas", label: "Vendas", Icon: ChartColumn },
  { id: "caixa", label: "Caixa diário", Icon: ReceiptText },
  { id: "preflux", label: "Previsão", Icon: TrendingUp },
];

function TabBar({ tab, onChange }: { tab: Tab; onChange: (t: Tab) => void }) {
  return (
    <nav
      aria-label="Navegação do aplicativo"
      className="relative z-20 shrink-0 border-t border-line bg-white/95 backdrop-blur"
    >
      <ul className="grid grid-cols-4 px-2 pt-1.5">
        {tabs.map(({ id, label, Icon }) => {
          const active = tab === id;
          return (
            <li key={id}>
              <button
                type="button"
                onClick={() => onChange(id)}
                aria-current={active ? "page" : undefined}
                className="flex min-h-14 w-full flex-col items-center justify-center gap-1 rounded-xl"
              >
                <span
                  className={`grid h-8 w-14 place-items-center rounded-full transition ${
                    active ? "bg-surface-2" : ""
                  }`}
                >
                  {Icon && (
                    <Icon
                      aria-hidden
                      className={`size-[22px] ${active ? "text-primary" : "text-muted"}`}
                    />
                  )}
                </span>
                <span
                  className={`text-[11px] ${active ? "font-semibold text-primary" : "font-medium text-muted"}`}
                >
                  {label}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      <div className="flex h-6 items-center justify-center" aria-hidden>
        <span className="h-[5px] w-32 rounded-full bg-ink/85" />
      </div>
    </nav>
  );
}
