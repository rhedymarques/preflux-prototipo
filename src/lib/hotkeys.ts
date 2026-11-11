/** Atalhos de teclado globais do Preflux (pensados para o uso em computador). */
export type HotkeyAction =
  | { type: "new-entry"; preset: "entry" | "sale" | "bill" }
  | { type: "tab"; tab: "inicio" | "preflux" | "vendas" | "caixa" }
  | { type: "toggle-horizon" }
  | { type: "report" }
  | { type: "profile" }
  | { type: "help" }
  | { type: "escape" };

export interface HotkeyEventLike {
  key: string;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
}

/** Lista exibida no painel de ajuda (tecla `?`). */
export const HOTKEY_HELP: { keys: string[]; label: string }[] = [
  { keys: ["N"], label: "Novo lançamento" },
  { keys: ["V"], label: "Registrar venda" },
  { keys: ["C"], label: "Registrar conta a pagar" },
  { keys: ["1"], label: "Ir para Início" },
  { keys: ["2"], label: "Ir para Previsão de Caixa" },
  { keys: ["3"], label: "Ir para Vendas & Recebíveis" },
  { keys: ["4"], label: "Ir para Caixa Diário & Contas" },
  { keys: ["H"], label: "Alternar horizonte 30 / 60 dias (na Previsão)" },
  { keys: ["←", "→"], label: "Dia anterior / seguinte (no Caixa) ou percorrer o gráfico em foco" },
  { keys: ["T"], label: "Voltar para hoje (no Caixa)" },
  { keys: ["/"], label: "Buscar nas movimentações (no Caixa)" },
  { keys: ["P"], label: "Relatório executivo em PDF" },
  { keys: [","], label: "Configurações & Perfil" },
  { keys: ["Alt", "E"], label: "Lançamento aberto: marcar como Entrada" },
  { keys: ["Alt", "S"], label: "Lançamento aberto: marcar como Saída" },
  { keys: ["Enter"], label: "Salvar o lançamento aberto" },
  { keys: ["Esc"], label: "Fechar janela, menu ou aviso · voltar do detalhe" },
  { keys: ["?"], label: "Mostrar ou ocultar esta lista" },
];

/**
 * Traduz uma tecla em ação. Retorna `null` quando a tecla não é um atalho
 * ou quando vem acompanhada de Ctrl/Cmd/Alt (para não sequestrar atalhos do navegador).
 */
export function resolveHotkey(e: HotkeyEventLike): HotkeyAction | null {
  if (e.ctrlKey || e.metaKey || e.altKey) return null;
  if (e.key === "Escape") return { type: "escape" };
  if (e.key === "?") return { type: "help" };
  if (e.key === ",") return { type: "profile" };
  switch (e.key.toLowerCase()) {
    case "n":
      return { type: "new-entry", preset: "entry" };
    case "v":
      return { type: "new-entry", preset: "sale" };
    case "c":
      return { type: "new-entry", preset: "bill" };
    case "1":
      return { type: "tab", tab: "inicio" };
    case "2":
      return { type: "tab", tab: "preflux" };
    case "3":
      return { type: "tab", tab: "vendas" };
    case "4":
      return { type: "tab", tab: "caixa" };
    case "h":
      return { type: "toggle-horizon" };
    case "p":
      return { type: "report" };
    default:
      return null;
  }
}

/** Verdadeiro quando o foco está em um campo onde o usuário digita texto. */
export function isTypingTarget(target: unknown): boolean {
  const el = target as { tagName?: string; isContentEditable?: boolean } | null;
  if (!el || typeof el.tagName !== "string") return false;
  return (
    el.isContentEditable === true || ["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName)
  );
}
