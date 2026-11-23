import { createContext, useContext, type ReactNode } from "react";
import {
  Calendar,
  CircleAlert,
  CircleCheck,
  CreditCard,
  Package,
  Sprout,
  Sun,
  TrendingDown,
  TriangleAlert,
  Users,
  Banknote,
  QrCode,
  Megaphone,
  Handshake,
  Scissors,
  CircleSlash,
} from "lucide-react";
import type { OptionId, ReasonIcon, StatusLevel } from "../data/mockData";

export function Card({
  children,
  className = "",
  id,
  as: Tag = "section",
  labelledBy,
}: {
  children: ReactNode;
  className?: string;
  id?: string;
  as?: "section" | "div" | "article";
  labelledBy?: string;
}) {
  return (
    <Tag
      id={id}
      aria-labelledby={labelledBy}
      className={`scroll-mt-3 rounded-[20px] border border-line bg-white p-4 shadow-card ${className}`}
    >
      {children}
    </Tag>
  );
}

export function Eyebrow({ children, className = "" }: { children: ReactNode; className?: string }) {
  return (
    <p
      className={`text-[11px] font-semibold uppercase tracking-[0.12em] text-primary ${className}`}
    >
      {children}
    </p>
  );
}

export function SectionTitle({ id, children }: { id?: string; children: ReactNode }) {
  return (
    <h2 id={id} className="mt-1 text-[19px] font-semibold leading-snug tracking-tight text-ink">
      {children}
    </h2>
  );
}

export const statusStyles: Record<
  StatusLevel,
  { label: string; bg: string; text: string; ring: string; Icon: typeof CircleCheck }
> = {
  risk: {
    label: "Risco",
    bg: "bg-risk-soft",
    text: "text-risk",
    ring: "border-risk/20",
    Icon: TriangleAlert,
  },
  attention: {
    label: "Atenção",
    bg: "bg-warn-soft",
    text: "text-warn",
    ring: "border-warn/20",
    Icon: CircleAlert,
  },
  positive: {
    label: "Positivo",
    bg: "bg-ok-soft",
    text: "text-ok",
    ring: "border-ok/20",
    Icon: CircleCheck,
  },
};

export function StatusBadge({ level }: { level: StatusLevel }) {
  const s = statusStyles[level];
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-semibold ${s.bg} ${s.text} ${s.ring}`}
    >
      <s.Icon aria-hidden className="size-3.5" strokeWidth={2.4} />
      {s.label}
    </span>
  );
}

const reasonIcons: Record<ReasonIcon, typeof Calendar> = {
  trendDown: TrendingDown,
  calendar: Calendar,
  card: CreditCard,
  package: Package,
  sprout: Sprout,
  users: Users,
  sun: Sun,
};

export function ReasonGlyph({ icon, className }: { icon: ReasonIcon; className?: string }) {
  const I = reasonIcons[icon];
  return <I aria-hidden className={className} />;
}

const optionIcons: Record<OptionId, typeof Calendar> = {
  antecipar: Banknote,
  pixParcelas: QrCode,
  promocao: Megaphone,
  fornecedor: Handshake,
  gastos: Scissors,
  manter: CircleSlash,
};

export function OptionGlyph({ id, className }: { id: OptionId; className?: string }) {
  const I = optionIcons[id];
  return <I aria-hidden className={className} />;
}

export function DiagnosisBadge({
  templateId,
  level,
  lowHistory,
  marginShort,
}: {
  templateId: string;
  level: StatusLevel;
  lowHistory?: boolean;
  /** Causa-raiz de margem (ver `isMarginShort`); ausente = perfil do segmento. */
  marginShort?: boolean;
}) {
  const margin = marginShort ?? templateId === "mercado";
  const label = lowHistory
    ? "Diagnóstico: pouco histórico · incerteza alta"
    : level === "positive"
      ? templateId === "loja"
        ? "Diagnóstico: caixa saudável · capital em estoque"
        : "Diagnóstico: fluxo positivo no período"
      : margin
        ? "Diagnóstico: saída concentrada e margem curta"
        : "Diagnóstico: descasamento de prazo (timing)";

  return (
    <span className="inline-flex items-center gap-1.5 rounded-full bg-surface-2 px-2.5 py-1 text-[11px] font-semibold text-primary-strong">
      <span aria-hidden className="size-1.5 rounded-full bg-primary" />
      {label}
    </span>
  );
}

/**
 * De onde vêm os números da tela: um negócio de exemplo (sintético) ou "Meu negócio" (números
 * informados pelo lojista no piloto). O rodapé de transparência muda o texto, mas aparece sempre.
 */
export const DataOriginContext = createContext<"demo" | "custom">("demo");

export function SyntheticFooter({ className = "" }: { className?: string }) {
  const origin = useContext(DataOriginContext);
  return (
    <footer className={`px-2 pt-2 text-center text-xs leading-relaxed text-muted ${className}`}>
      {origin === "custom"
        ? "Previsão estimada com os números que você informou, não é garantia. Os negócios de exemplo usam dados sintéticos. Nenhuma ação financeira é executada ou contratada."
        : "Demonstração com dados sintéticos. Nenhuma ação financeira é executada ou contratada."}
    </footer>
  );
}

/**
 * Faixa no topo das telas quando um negócio de exemplo está aberto: deixa claro que os números
 * são fictícios e leva ao cadastro do negócio real (ou de volta a ele, se já existir).
 */
export function DemoNotice({
  ownName,
  onStartOwn,
  onGoOwn,
}: {
  ownName: string | null;
  onStartOwn: () => void;
  onGoOwn: () => void;
}) {
  return (
    <div
      role="note"
      className="mx-4 mb-3 mt-2 flex flex-wrap items-center justify-between gap-x-3 gap-y-2 rounded-2xl border border-warn/30 bg-warn-soft px-3.5 py-2.5 md:mx-0"
    >
      <p className="min-w-0 flex-1 text-xs leading-snug text-ink">
        <span className="font-semibold">Exemplo fictício.</span>{" "}
        <span className="text-muted">
          {ownName
            ? "Os números desta tela são sintéticos."
            : "Os números desta tela são sintéticos. Vai usar com o seu negócio?"}
        </span>
      </p>
      <button
        type="button"
        onClick={ownName ? onGoOwn : onStartOwn}
        className="inline-flex min-h-9 shrink-0 items-center rounded-full bg-primary px-3.5 text-xs font-semibold text-white hover:bg-primary-strong"
      >
        {ownName ? `Voltar para ${ownName}` : "Cadastrar meu negócio"}
      </button>
    </div>
  );
}


/**
 * Aviso do negócio personalizado quando o saldo informado está velho: sem extrato importado, o
 * saldo só avança pelos lançamentos registrados, então a previsão perde precisão com o tempo.
 */
export function StaleBalanceNotice({
  today,
  balanceDate,
}: {
  today?: string;
  balanceDate?: string;
}) {
  if (!today || !balanceDate) return null;
  const days = Math.round(
    (new Date(`${today}T12:00:00Z`).getTime() - new Date(`${balanceDate}T12:00:00Z`).getTime()) /
      86_400_000,
  );
  if (days < 7) return null;
  const [y, m, d] = balanceDate.split("-");
  return (
    <p
      role="status"
      className="rounded-xl border border-warn/25 bg-warn-soft px-3 py-2 text-[13px] leading-snug text-warn"
    >
      <strong>Saldo informado há {days} dias</strong> (em {d}/{m}/{y}). Desde então a previsão só
      considera os lançamentos que você registrou. Atualize o saldo em Configurações &amp; Perfil
      para manter a previsão fiel.
    </p>
  );
}

/**
 * No negócio personalizado só saldo, contas e lançamentos vêm do usuário; vendas e movimentações
 * do histórico são simuladas a partir do faturamento informado. O aviso evita que sejam lidas
 * como dados reais do negócio.
 */
export function SimulatedHistoryNotice({ custom, what }: { custom?: boolean; what: string }) {
  if (!custom) return null;
  return (
    <p className="rounded-xl border border-line-strong bg-surface-2 px-3 py-2 text-[13px] leading-snug text-ink">
      <strong>{what} de exemplo.</strong> São simuladas a partir do faturamento que você informou,
      para mostrar como a tela funciona. Do seu negócio, o app usa o saldo, as contas cadastradas e
      os lançamentos marcados como <em>manual</em>.
    </p>
  );
}
