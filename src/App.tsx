import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import {
  BatteryFull,
  Bell,
  ChartColumn,
  ChevronRight,
  House,
  ReceiptText,
  Signal,
  Wifi,
  X,
  type LucideIcon,
} from "lucide-react";
import { businesses, type BusinessId, type OptionId } from "./data/mockData";
import { PrefluxHome, type Horizon } from "./components/PrefluxHome";
import { OptionDetail } from "./components/OptionDetail";

type Tab = "inicio" | "vendas" | "caixa" | "preflux";

function Logo({ className = "" }: { className?: string }) {
  return (
    <span className={`font-bold tracking-tight text-primary ${className}`}>
      preflux<span className="text-accent">.</span>
    </span>
  );
}

export default function App() {
  const [businessId, setBusinessId] = useState<BusinessId>("bar");
  const [horizon, setHorizon] = useState<Horizon>(60);
  const [tab, setTab] = useState<Tab>("preflux");
  const [detail, setDetail] = useState<OptionId | null>(null);
  const [notifOpen, setNotifOpen] = useState(false);
  const [unread, setUnread] = useState(true);
  const [pendingScroll, setPendingScroll] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const homeScroll = useRef(0);

  const business = businesses.find((b) => b.id === businessId)!;
  const viewKey = tab !== "preflux" ? tab : detail ? `detail-${detail}` : "home";

  // Ao trocar de tela: detalhe começa no topo; voltar para a tela principal restaura a rolagem.
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTop = viewKey === "home" ? homeScroll.current : 0;
  }, [viewKey]);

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
    homeScroll.current = scrollRef.current?.scrollTop ?? 0;
    setDetail(id);
  };

  const toggleNotification = () => {
    setNotifOpen((v) => !v);
    setUnread(false);
  };

  return (
    <div className="min-h-[100dvh] bg-canvas sm:px-6 sm:py-10">
      <div className="mx-auto flex max-w-6xl items-center justify-center gap-16 xl:gap-24">
        <BrandPanel />

        <div className="flex w-full flex-col items-center sm:w-auto">
          {/* Moldura do celular */}
          <div className="w-full sm:w-auto sm:rounded-[58px] sm:bg-[#0E1C26] sm:p-[12px] sm:shadow-[0_40px_80px_-30px_rgba(14,28,38,0.55),inset_0_0_0_2px_#2A3A46]">
            <div className="relative flex h-[100dvh] w-full flex-col overflow-hidden bg-surface sm:h-[844px] sm:w-[390px] sm:rounded-[46px]">
              <StatusBar />

              {/* Cabeçalho do app */}
              <div className="relative z-20 flex h-14 shrink-0 items-center justify-between border-b border-line bg-white/90 px-4 backdrop-blur">
                <div className="flex items-center gap-2">
                  <span className="text-[17px] font-bold tracking-tight text-ink">
                    Preflux<span className="text-accent">.</span>
                  </span>
                  <span className="rounded-full border border-line-strong px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-muted">
                    protótipo
                  </span>
                </div>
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

              <NotificationBanner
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
                className="no-scrollbar relative flex-1 overflow-y-auto overscroll-contain"
              >
                <div key={viewKey} className="view-in">
                  {tab !== "preflux" ? (
                    <Placeholder tab={tab} onOpen={() => setTab("preflux")} />
                  ) : detail ? (
                    <OptionDetail
                      business={business}
                      optionId={detail}
                      onBack={() => setDetail(null)}
                      onTestOther={() => scrollTo("teste-pix")}
                    />
                  ) : (
                    <PrefluxHome
                      business={business}
                      onBusinessChange={setBusinessId}
                      horizon={horizon}
                      onHorizonChange={setHorizon}
                      onOpenOption={openOption}
                      scrollTo={scrollTo}
                    />
                  )}
                </div>
              </main>

              <TabBar
                tab={tab}
                onChange={(t) => {
                  if (t === "preflux" && tab === "preflux" && detail) setDetail(null);
                  if (tab === "preflux" && !detail && t !== "preflux")
                    homeScroll.current = scrollRef.current?.scrollTop ?? 0;
                  setTab(t);
                }}
              />
            </div>
          </div>

          <p className="mt-6 max-w-[390px] px-6 pb-8 text-center text-xs leading-relaxed text-muted sm:pb-0">
            Startup independente · Empreendedorismo — Rhédy Marques · Otávio Martinez · Matheus
            Oliveira
          </p>
        </div>
      </div>
    </div>
  );
}

function BrandPanel() {
  return (
    <aside className="hidden max-w-sm lg:block">
      <Logo className="text-[64px] leading-none" />
      <p className="mt-6 text-[28px] font-semibold leading-tight tracking-tight text-ink">
        Antecipe cenários.
        <br />
        Decida com clareza.
      </p>
      <p className="mt-4 text-[15px] leading-relaxed text-muted">
        Previsão de caixa para pequenos negócios: veja como o saldo pode ficar nos próximos 30 ou 60
        dias, entenda o motivo e compare medidas antes de agir.
      </p>
      <ul className="mt-8 space-y-3 text-sm text-ink">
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
      <p className="mt-8 inline-flex items-center gap-2 rounded-full border border-line-strong bg-white px-3.5 py-1.5 text-xs font-medium text-muted">
        <span aria-hidden className="size-1.5 rounded-full bg-primary" />
        Protótipo acadêmico · dados sintéticos
      </p>
    </aside>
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
  open,
  onClose,
  onGo,
}: {
  open: boolean;
  onClose: () => void;
  onGo: () => void;
}) {
  const message = "Seu caixa pode ficar apertado perto do dia 10. Veja o que fazer.";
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
          <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-primary text-[15px] font-bold text-white">
            p<span className="text-accent">.</span>
          </span>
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

function PrefluxMark({ active }: { active: boolean }) {
  return (
    <span
      aria-hidden
      className={`grid size-6 place-items-center rounded-lg text-[13px] font-bold leading-none ${
        active ? "bg-primary text-white" : "bg-surface-3 text-primary"
      }`}
    >
      p<span className="text-accent">.</span>
    </span>
  );
}

const tabs: { id: Tab; label: string; Icon?: LucideIcon }[] = [
  { id: "inicio", label: "Início", Icon: House },
  { id: "vendas", label: "Vendas", Icon: ChartColumn },
  { id: "caixa", label: "Caixa diário", Icon: ReceiptText },
  { id: "preflux", label: "Preflux" },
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
                  {Icon ? (
                    <Icon
                      aria-hidden
                      className={`size-[22px] ${active ? "text-primary" : "text-muted"}`}
                    />
                  ) : (
                    <PrefluxMark active={active} />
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

function Placeholder({ tab, onOpen }: { tab: Exclude<Tab, "preflux">; onOpen: () => void }) {
  const meta: Record<typeof tab, { title: string; Icon: LucideIcon }> = {
    inicio: { title: "Início", Icon: House },
    vendas: { title: "Vendas", Icon: ChartColumn },
    caixa: { title: "Caixa diário", Icon: ReceiptText },
  };
  const { title, Icon } = meta[tab];
  return (
    <PlaceholderLayout>
      <span className="grid size-16 place-items-center rounded-3xl bg-surface-3 text-primary">
        <Icon aria-hidden className="size-8" />
      </span>
      <h1 className="mt-5 text-[22px] font-bold tracking-tight text-ink">{title}</h1>
      <p className="mt-2 max-w-[290px] text-sm leading-relaxed text-muted">
        Esta área representa a navegação já conhecida do aplicativo. A demonstração desenvolvida
        pela equipe está na aba Preflux.
      </p>
      <button
        type="button"
        onClick={onOpen}
        className="mt-6 inline-flex h-12 items-center gap-2 rounded-full bg-primary px-6 text-sm font-semibold text-white shadow-[0_10px_24px_-12px_rgba(8,119,183,0.8)] transition hover:bg-primary-strong"
      >
        Abrir Preflux <ChevronRight aria-hidden className="size-4" />
      </button>
    </PlaceholderLayout>
  );
}

function PlaceholderLayout({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-[560px] flex-col items-center justify-center px-8 py-16 text-center">
      {children}
    </div>
  );
}
