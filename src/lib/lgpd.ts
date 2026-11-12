/**
 * Mascara CPFs e CNPJs de terceiros em descrições de extrato ou planilha antes de guardar ou
 * exibir (o app guarda as linhas importadas no navegador). Mesmo critério do backend
 * (`sanitize_description_lgpd`).
 */
export function sanitizeLgpdDescription(raw: string): string {
  if (!raw) return "Lançamento";
  return raw
    .trim()
    .replace(/\b\d{3}\.?\d{3}\.?\d{3}-?\d{2}\b/g, "[DOC-OCULTO]")
    .replace(/\b\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2}\b/g, "[CNPJ-OCULTO]")
    .slice(0, 80);
}

/** Chaves do navegador que guardam dados do usuário (tudo o que "Apagar meus dados" remove). */
export const PERSONAL_STORAGE_PREFIX = "preflux-";
/** Preferências sem dado pessoal, preservadas ao apagar. */
export const KEPT_PREFERENCE_KEYS = new Set(["preflux-view-mode"]);

/** Remove deste navegador todos os dados da Preflux (exceto preferências de exibição). */
export function wipeBrowserData(): number {
  let removed = 0;
  for (const storage of [localStorage, sessionStorage]) {
    try {
      const keys: string[] = [];
      for (let i = 0; i < storage.length; i++) {
        const key = storage.key(i);
        if (key && key.startsWith(PERSONAL_STORAGE_PREFIX) && !KEPT_PREFERENCE_KEYS.has(key))
          keys.push(key);
      }
      keys.forEach((key) => storage.removeItem(key));
      removed += keys.length;
    } catch {
      // Storage bloqueado: nada a remover.
    }
  }
  return removed;
}
