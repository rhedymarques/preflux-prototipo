/**
 * Backup dos dados guardados neste navegador (piloto sem servidor).
 *
 * Sem login, tudo o que o lojista cadastra fica só no `localStorage` deste navegador: limpar o
 * histórico, trocar de computador ou reinstalar o sistema apagaria o negócio e o caixa. O backup é
 * um arquivo .json com essas chaves, que ele guarda (ou envia para a equipe) e restaura depois.
 */

/** Chaves com dados do negócio, guardadas e restauradas pelo backup. */
export const BACKUP_KEYS = [
  "preflux-custom-profile",
  "preflux-entries",
  "preflux-paid",
  "preflux-mvp-outcomes",
  "preflux-onboarding",
  "preflux-forecast-log",
] as const;

/**
 * Fora do backup: a sessão de login (`preflux-mvp-session`, um token não deve circular num arquivo;
 * restaurar a mantém como está) e as alterações ainda não sincronizadas, que pertencem à conta do
 * servidor deste navegador e por isso são apagadas ao restaurar.
 */
const CLEARED_ON_RESTORE = ["preflux-ledger-pending"] as const;

/** Data do último backup salvo neste navegador (para lembrar o lojista). */
export const LAST_BACKUP_KEY = "preflux-last-backup";

const JSON_ARRAY_KEYS = new Set([
  "preflux-entries",
  "preflux-paid",
  "preflux-mvp-outcomes",
  "preflux-forecast-log",
]);

export interface PrefluxBackup {
  app: "preflux";
  kind: "backup";
  version: 1;
  exportedAt: string;
  data: Partial<Record<(typeof BACKUP_KEYS)[number], string>>;
}

export interface BackupSummary {
  exportedAt: string;
  businessName: string | null;
  entries: number;
  paid: number;
}

type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem">;

/** Monta o backup com o que está guardado agora (valores exatamente como estão no navegador). */
export function buildBackup(storage: StorageLike, now: Date = new Date()): PrefluxBackup {
  const data: PrefluxBackup["data"] = {};
  for (const key of BACKUP_KEYS) {
    const value = storage.getItem(key);
    if (value !== null) data[key] = value;
  }
  return { app: "preflux", kind: "backup", version: 1, exportedAt: now.toISOString(), data };
}

/** Nome do arquivo: `preflux-backup-<negócio>-AAAA-MM-DD.json`, sem acentos nem espaços. */
export function backupFileName(businessName: string | null | undefined, now: Date = new Date()) {
  const slug = (businessName || "meu-negocio")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40) || "meu-negocio";
  const day = new Date(now.getTime() - now.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
  return `preflux-backup-${slug}-${day}.json`;
}

function countArray(value: string | undefined) {
  if (!value) return 0;
  const parsed = JSON.parse(value);
  return Array.isArray(parsed) ? parsed.length : 0;
}

/**
 * Lê e confere um arquivo de backup. Recusa qualquer arquivo que não seja um backup da Preflux
 * ou que tenha um valor corrompido, para nunca gravar lixo no lugar dos dados atuais.
 */
export function parseBackup(
  text: string,
): { ok: true; backup: PrefluxBackup; summary: BackupSummary } | { ok: false; error: string } {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { ok: false, error: "Este arquivo não é um backup da Preflux (não é um .json válido)." };
  }
  const obj = raw as Partial<PrefluxBackup> | null;
  if (!obj || typeof obj !== "object" || obj.app !== "preflux" || obj.kind !== "backup") {
    return { ok: false, error: "Este arquivo não é um backup da Preflux." };
  }
  if (obj.version !== 1) {
    return { ok: false, error: "Backup de uma versão mais nova da Preflux. Atualize o arquivo do app." };
  }
  if (!obj.data || typeof obj.data !== "object") {
    return { ok: false, error: "Backup vazio ou corrompido." };
  }
  const data: PrefluxBackup["data"] = {};
  for (const key of BACKUP_KEYS) {
    const value = (obj.data as Record<string, unknown>)[key];
    if (value === undefined) continue;
    if (typeof value !== "string") return { ok: false, error: "Backup corrompido." };
    if (key !== "preflux-onboarding") {
      try {
        const parsed = JSON.parse(value);
        if (JSON_ARRAY_KEYS.has(key) ? !Array.isArray(parsed) : parsed !== null && typeof parsed !== "object") {
          return { ok: false, error: "Backup corrompido." };
        }
      } catch {
        return { ok: false, error: "Backup corrompido." };
      }
    }
    data[key] = value;
  }
  if (Object.keys(data).length === 0) return { ok: false, error: "Backup sem dados para restaurar." };

  let businessName: string | null = null;
  try {
    const profile = data["preflux-custom-profile"] ? JSON.parse(data["preflux-custom-profile"]) : null;
    businessName = typeof profile?.name === "string" && profile.name.trim() ? profile.name.trim() : null;
  } catch {
    businessName = null;
  }
  const exportedAt = typeof obj.exportedAt === "string" ? obj.exportedAt : "";
  const backup: PrefluxBackup = { app: "preflux", kind: "backup", version: 1, exportedAt, data };
  return {
    ok: true,
    backup,
    summary: {
      exportedAt,
      businessName,
      entries: countArray(data["preflux-entries"]),
      paid: countArray(data["preflux-paid"]),
    },
  };
}

/** Substitui os dados deste navegador pelos do backup (a tela deve ser recarregada em seguida). */
export function restoreBackup(storage: StorageLike, backup: PrefluxBackup) {
  for (const key of [...BACKUP_KEYS, ...CLEARED_ON_RESTORE]) storage.removeItem(key);
  for (const key of BACKUP_KEYS) {
    const value = backup.data[key];
    if (value !== undefined) storage.setItem(key, value);
  }
}
