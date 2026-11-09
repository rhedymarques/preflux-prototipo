import { useState } from "react";
import {
  ArrowLeft,
  CheckCircle2,
  ChevronRight,
  Download,
  LogOut,
  RefreshCw,
  Shield,
  Trash2,
  Unplug,
  X,
} from "lucide-react";
import type { Business } from "../data/mockData";
import { Card, Eyebrow, SectionTitle } from "./ui";

export function ProfileScreen({ business, onBack }: { business: Business; onBack: () => void }) {
  const [confirm, setConfirm] = useState(false);
  const [synced, setSynced] = useState(false);
  return (
    <div className="space-y-4 px-4 pb-8 pt-3">
      <button
        onClick={onBack}
        className="-ml-2 inline-flex h-11 items-center gap-2 rounded-full px-2 text-sm font-semibold text-primary"
      >
        <ArrowLeft className="size-4" /> Voltar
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
          </div>
          <button className="min-h-11 px-2 text-sm font-semibold text-primary">Editar</button>
        </div>
      </Card>
      <Card labelledBy="fontes-profile">
        <Eyebrow>Fontes de dados</Eyebrow>
        <SectionTitle id="fontes-profile">Conexões</SectionTitle>
        <div className="mt-3 rounded-2xl bg-surface p-3">
          <div className="flex gap-3">
            <span className="grid size-10 place-items-center rounded-xl bg-ok-soft text-ok">
              <CheckCircle2 className="size-5" />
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
            onClick={() => setSynced(true)}
            className="mt-2 flex min-h-11 items-center gap-2 text-xs font-semibold text-primary"
          >
            <RefreshCw className="size-4" /> Sincronizar agora
          </button>
        </div>
        <div className="mt-2 flex items-center gap-3 rounded-2xl border border-line p-3">
          <span className="grid size-10 place-items-center rounded-xl bg-surface-2 text-muted">
            <Unplug className="size-5" />
          </span>
          <div className="flex-1">
            <p className="text-sm font-semibold">Banco</p>
            <p className="text-xs text-muted">Não conectado</p>
          </div>
          <ChevronRight className="size-5 text-muted" />
        </div>
        <button className="mt-3 h-11 w-full rounded-full border border-primary/30 text-sm font-semibold text-primary">
          Adicionar fonte
        </button>
      </Card>
      <Card labelledBy="privacy-profile">
        <Eyebrow>Privacidade</Eyebrow>
        <SectionTitle id="privacy-profile">Seus dados, sob seu controle</SectionTitle>
        <p className="mt-2 text-[13px] leading-relaxed text-muted">
          Seus dados são usados só para gerar a sua previsão. Você pode exportar ou apagar tudo a
          qualquer momento.
        </p>
        <div className="mt-3 grid grid-cols-2 gap-2">
          <button className="flex min-h-12 items-center justify-center gap-2 rounded-full border border-primary/30 text-xs font-semibold text-primary">
            <Download className="size-4" /> Exportar dados
          </button>
          <button
            onClick={() => setConfirm(true)}
            className="flex min-h-12 items-center justify-center gap-2 rounded-full border border-risk/30 text-xs font-semibold text-risk"
          >
            <Trash2 className="size-4" /> Apagar meus dados
          </button>
        </div>
      </Card>
      <Card labelledBy="about-profile">
        <Eyebrow>Sobre</Eyebrow>
        <SectionTitle id="about-profile">Preflux · startup independente</SectionTitle>
        <p className="mt-2 text-[13px] leading-relaxed text-muted">
          Protótipo acadêmico com dados sintéticos. Nenhuma ação financeira é executada ou
          contratada.
        </p>
        <p className="mt-3 text-xs font-semibold text-ink">Equipe</p>
        <p className="mt-1 text-xs leading-relaxed text-muted">
          Rhédy Marques e Christian Hugo Cavalcante dos Santos.
        </p>
      </Card>
      <button className="flex h-12 w-full items-center justify-center gap-2 rounded-full border border-line-strong text-sm font-semibold text-ink">
        <LogOut className="size-4" /> Sair
      </button>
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
                <Shield className="size-5" />
              </span>
              <button
                onClick={() => setConfirm(false)}
                className="grid size-11 place-items-center rounded-full bg-surface-2"
                aria-label="Fechar"
              >
                <X className="size-5" />
              </button>
            </div>
            <h2 id="delete-title" className="mt-4 text-xl font-bold">
              Apagar todos os dados?
            </h2>
            <p className="mt-2 text-sm leading-relaxed text-muted">
              Esta ação removeria vendas, contas e previsões. Neste protótipo, nada será realmente
              apagado.
            </p>
            <button
              onClick={() => setConfirm(false)}
              className="mt-5 h-12 w-full rounded-full bg-risk text-sm font-semibold text-white"
            >
              Confirmar exclusão
            </button>
            <button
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
