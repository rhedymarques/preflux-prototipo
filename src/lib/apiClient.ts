import type { CustomProfile } from "./customBusiness";
import type { ForecastPoint, ForecastSource } from "../data/mockData";

export interface MvpSession {
  token: string;
  user: {
    id: string;
    contact: string;
  };
  companyId?: string;
}

export interface ActionOutcomeRecord {
  id: string;
  optionId: string;
  segment: string;
  diagnosisCause: string;
  minBalanceBefore: number;
  estimatedEffect: number;
  createdAt: string;
}

const SESSION_STORAGE_KEY = "preflux-mvp-session";
const OUTCOMES_STORAGE_KEY = "preflux-mvp-outcomes";

const API_BASE =
  typeof import.meta !== "undefined" && (import.meta as unknown as { env?: Record<string, string> }).env?.VITE_API_URL
    ? (import.meta as unknown as { env: Record<string, string> }).env.VITE_API_URL
    : "http://127.0.0.1:8000";

export function loadMvpSession(): MvpSession | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = localStorage.getItem(SESSION_STORAGE_KEY);
    return raw ? (JSON.parse(raw) as MvpSession) : null;
  } catch {
    return null;
  }
}

/** Evento disparado quando a sessão do MVP muda (login/logout), para recarregar a previsão do servidor. */
export const SESSION_CHANGED_EVENT = "preflux-session-changed";

export function saveMvpSession(session: MvpSession | null): void {
  if (typeof window === "undefined") return;
  try {
    if (session) {
      localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(session));
    } else {
      localStorage.removeItem(SESSION_STORAGE_KEY);
    }
  } catch {
    // Ignora storage bloqueado
  }
  try {
    window.dispatchEvent(new Event(SESSION_CHANGED_EVENT));
  } catch {
    // Ambiente sem eventos de janela
  }
}

export function loadLocalOutcomes(): ActionOutcomeRecord[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = localStorage.getItem(OUTCOMES_STORAGE_KEY);
    return raw ? (JSON.parse(raw) as ActionOutcomeRecord[]) : [];
  } catch {
    return [];
  }
}

async function fetchWithTimeout(
  path: string,
  options: RequestInit = {},
  timeoutMs = 2500,
): Promise<Response> {
  const controller = new AbortController();
  const id = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`${API_BASE}${path}`, {
      ...options,
      signal: controller.signal,
    });
    return res;
  } finally {
    clearTimeout(id);
  }
}

export async function checkApiHealth(): Promise<boolean> {
  try {
    const res = await fetchWithTimeout("/api/health", {}, 1500);
    return res.ok;
  } catch {
    return false;
  }
}

export async function requestOtpCode(
  contact: string,
  businessName = "Meu Negócio",
): Promise<{ ok: boolean; devCode?: string; message: string; isOfflineFallback?: boolean }> {
  try {
    const res = await fetchWithTimeout("/api/auth/request-code", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ contact, businessName }),
    });
    if (res.ok) {
      const data = await res.json();
      return {
        ok: true,
        devCode: data.devCode,
        message: data.message,
      };
    }
  } catch {
    // Fallback local quando rodando sem servidor Python ativo
  }
  const fallbackCode = String(Math.floor(100000 + Math.random() * 900000));
  if (typeof window !== "undefined") {
    try {
      sessionStorage.setItem(`preflux-otp-${contact.trim().toLowerCase()}`, fallbackCode);
    } catch {
      // ignora
    }
  }
  console.info(`[PREFLUX AUTH LOCAL] Código de acesso para ${contact}: ${fallbackCode}`);
  return {
    ok: true,
    devCode: fallbackCode,
    isOfflineFallback: true,
    message: "Código gerado localmente (exibido abaixo e no console).",
  };
}

export async function verifyOtpCode(
  contact: string,
  code: string,
  businessName = "Meu Negócio",
): Promise<{ ok: boolean; session?: MvpSession; error?: string }> {
  try {
    const res = await fetchWithTimeout("/api/auth/verify-code", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ contact, code, businessName }),
    });
    if (res.ok) {
      const data = await res.json();
      const session: MvpSession = {
        token: data.token,
        user: data.user,
        companyId: data.company?.id,
      };
      saveMvpSession(session);
      return { ok: true, session };
    }
    const err = await res.json().catch(() => ({}));
    return { ok: false, error: err.detail || "Código inválido ou expirado." };
  } catch {
    // Verifica código no fallback local
    const clean = contact.trim().toLowerCase();
    const expected =
      typeof window !== "undefined" ? sessionStorage.getItem(`preflux-otp-${clean}`) : null;
    if (expected && expected === code.trim()) {
      const session: MvpSession = {
        token: `local_token_${Date.now()}`,
        user: { id: `user_${Date.now()}`, contact: clean },
        companyId: `comp_${Date.now()}`,
      };
      saveMvpSession(session);
      return { ok: true, session };
    }
    return { ok: false, error: "Código inválido." };
  }
}

export async function syncCompanyToBackend(profile: CustomProfile): Promise<void> {
  const session = loadMvpSession();
  if (!session || session.token.startsWith("local_token_")) return;
  try {
    await fetchWithTimeout("/api/company", {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${session.token}`,
      },
      body: JSON.stringify({
        name: profile.name,
        segment: profile.segment,
        taxRegime: profile.taxRegime || "Simples Nacional",
        tenure: profile.tenure,
        initialBalance: profile.initialBalance,
        monthlySales: profile.monthlySales,
        source: profile.source,
        encumberedReceivablesPct: profile.encumberedReceivablesPct ?? 0,
        historyDays: profile.historyDays ?? 14,
        bills: profile.bills,
      }),
    });
  } catch {
    // Mantém sincronia local em caso de queda de rede
  }
}

export interface ServerForecastMeta {
  modelName: string;
  mae: number;
  baselineMae: number;
  improvementPct: number;
  historySource: string;
  monteCarloPaths: number;
  probNegativeAtMin: number;
  probAnyNegative: number;
  engineMode: string;
}

export async function fetchServerForecastMeta(): Promise<ServerForecastMeta | null> {
  const session = loadMvpSession();
  if (!session || session.token.startsWith("local_token_")) return null;
  try {
    const res = await fetchWithTimeout("/api/company", {
      method: "GET",
      headers: {
        Authorization: `Bearer ${session.token}`,
      },
    });
    if (!res.ok) return null;
    const data = await res.json();
    const f = data?.mvpForecast;
    if (!f?.model || !f?.monteCarlo) return null;
    return {
      modelName: String(f.model.name || "RandomForestRegressor"),
      mae: Number(f.model.mae || 0),
      baselineMae: Number(f.model.baselineMae || 0),
      improvementPct: Number(f.model.improvementPct || 0),
      historySource: String(f.model.historySource || "segment_prior_calibrated"),
      monteCarloPaths: Number(f.monteCarlo.paths || 2000),
      probNegativeAtMin: Number(f.monteCarlo.probNegativeAtMin || 0),
      probAnyNegative: Number(f.monteCarlo.probAnyNegative || 0),
      engineMode: String(f.recommendations?.engineMode || "deterministic-local-copilot"),
    };
  } catch {
    return null;
  }
}

export interface ServerForecast {
  points: ForecastPoint[];
  source: ForecastSource;
}

/** Converte o `mvpForecast` da API na curva usada pelo gráfico; `null` se o formato não servir. */
export function parseServerForecast(bundle: unknown): ServerForecast | null {
  const f = bundle as {
    forecast?: unknown;
    model?: Record<string, unknown>;
    monteCarlo?: Record<string, unknown>;
  } | null;
  if (!f || !Array.isArray(f.forecast) || !f.model) return null;
  const points: ForecastPoint[] = [];
  for (const raw of f.forecast as Record<string, unknown>[]) {
    const central = Number(raw?.central);
    const lower = Number(raw?.lower);
    const upper = Number(raw?.upper);
    if (typeof raw?.date !== "string" || ![central, lower, upper].every(Number.isFinite))
      return null;
    points.push({
      date: raw.date,
      central: Math.round(central),
      lower: Math.round(Math.min(lower, central)),
      upper: Math.round(Math.max(upper, central)),
    });
  }
  if (!points.length) return null;
  return {
    points,
    source: {
      modelName: String(f.model.name || "RandomForestRegressor"),
      mae: Number(f.model.mae || 0),
      baselineMae: Number(f.model.baselineMae || 0),
      improvementPct: Number(f.model.improvementPct || 0),
      historySource: String(f.model.historySource || "segment_prior_calibrated"),
      monteCarloPaths: Number(f.monteCarlo?.paths || 2000),
    },
  };
}

/**
 * Busca a curva de 60 dias calculada pelo backend (Walk-Forward + Monte Carlo) para a empresa
 * da sessão. Retorna `null` sem sessão real, com a API fora do ar ou com resposta inesperada.
 */
export async function fetchServerForecast(baseDate?: string): Promise<ServerForecast | null> {
  const session = loadMvpSession();
  if (!session || session.token.startsWith("local_token_")) return null;
  try {
    const query = baseDate ? `?baseDate=${encodeURIComponent(baseDate)}` : "";
    const res = await fetchWithTimeout(
      `/api/company${query}`,
      { method: "GET", headers: { Authorization: `Bearer ${session.token}` } },
      6000,
    );
    if (!res.ok) return null;
    const data = await res.json();
    return parseServerForecast(data?.mvpForecast);
  } catch {
    return null;
  }
}

export async function recordActionOutcome(params: {
  optionId: string;
  segment: string;
  diagnosisCause: string;
  minBalanceBefore: number;
  estimatedEffect: number;
}): Promise<ActionOutcomeRecord> {
  const record: ActionOutcomeRecord = {
    id: `outcome-${Date.now()}`,
    optionId: params.optionId,
    segment: params.segment,
    diagnosisCause: params.diagnosisCause,
    minBalanceBefore: params.minBalanceBefore,
    estimatedEffect: params.estimatedEffect,
    createdAt: new Date().toISOString(),
  };

  if (typeof window !== "undefined") {
    try {
      const prev = loadLocalOutcomes();
      const next = [record, ...prev.filter((r) => r.optionId !== params.optionId)].slice(0, 30);
      localStorage.setItem(OUTCOMES_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // ignora
    }
  }

  const session = loadMvpSession();
  try {
    await fetchWithTimeout("/api/outcomes", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(session ? { Authorization: `Bearer ${session.token}` } : {}),
      },
      body: JSON.stringify(params),
    });
  } catch {
    // Persistido localmente quando API está offline
  }

  return record;
}
