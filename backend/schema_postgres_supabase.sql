-- =============================================================================
-- PREFLUX MVP — Schema PostgreSQL 16 + Row Level Security (Supabase Ready)
-- =============================================================================
-- Como usar no Supabase:
-- 1. Crie um novo projeto no Supabase.
-- 2. Abra o "SQL Editor" e execute este script inteiro.
-- 3. Configure DATABASE_URL e SUPABASE_JWT_SECRET nas variáveis de ambiente do backend.

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- 1. Tabela de Usuários
CREATE TABLE IF NOT EXISTS public.users (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    contact TEXT UNIQUE NOT NULL, -- E-mail ou WhatsApp normalizado
    name TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 2. Tabela de Empresas (Multi-Tenant por CNPJ / Negócio)
CREATE TABLE IF NOT EXISTS public.companies (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    cnpj TEXT DEFAULT '',
    segment TEXT NOT NULL DEFAULT 'Bar e restaurante',
    tax_regime TEXT NOT NULL DEFAULT 'Simples Nacional',
    tenure TEXT NOT NULL DEFAULT 'Mais de 2 anos',
    initial_balance NUMERIC(14, 2) NOT NULL DEFAULT 0,
    balance_date DATE, -- data em que initial_balance foi informado; lançamentos anteriores já estão nele
    gross_margin_pct NUMERIC(5, 2), -- margem bruta informada pelo lojista (%); NULL = premissa do segmento
    fixed_costs_complete BOOLEAN NOT NULL DEFAULT FALSE, -- contas cadastradas = todas as despesas fixas
    monthly_sales NUMERIC(14, 2) NOT NULL DEFAULT 50000,
    source TEXT NOT NULL DEFAULT 'connect',
    coverage_mode TEXT NOT NULL DEFAULT 'full_cash', -- 'sales_only' | 'full_cash'
    encumbered_receivables_pct NUMERIC(5, 2) NOT NULL DEFAULT 0,
    history_days INTEGER NOT NULL DEFAULT 14,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 3. Compromissos Fixos e Boletos Recorrentes
CREATE TABLE IF NOT EXISTS public.bills (
    id TEXT NOT NULL,
    company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
    label TEXT NOT NULL,
    amount NUMERIC(14, 2) NOT NULL,
    day_of_month INTEGER NOT NULL CHECK (day_of_month BETWEEN 1 AND 31),
    use_fifth_business_day BOOLEAN NOT NULL DEFAULT FALSE,
    category TEXT NOT NULL DEFAULT 'Fixo',
    PRIMARY KEY (company_id, id)
);

-- 4. Lançamentos do Caixa Diário e Transações Importadas (.OFX / .CSV)
CREATE TABLE IF NOT EXISTS public.ledger_entries (
    id TEXT NOT NULL,
    company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK (kind IN ('in', 'out')),
    amount NUMERIC(14, 2) NOT NULL,
    method TEXT NOT NULL,
    description TEXT NOT NULL,
    category TEXT NOT NULL DEFAULT 'Geral',
    entry_date DATE NOT NULL,
    future BOOLEAN NOT NULL DEFAULT FALSE,
    due_date DATE,
    installments INTEGER NOT NULL DEFAULT 1,
    fitid TEXT, -- Identificador único do extrato OFX para evitar duplicidade
    reconciled_acquirer BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (company_id, id)
);

-- 5. Registro de Contas Marcadas como Pagas
CREATE TABLE IF NOT EXISTS public.paid_records (
    company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
    payable_id TEXT NOT NULL,
    paid_date DATE NOT NULL,
    PRIMARY KEY (company_id, payable_id)
);

-- 6. Data Flywheel — Histórico de Sugestões de IA, Decisões e Resultado em D+15 / D+30
CREATE TABLE IF NOT EXISTS public.action_outcomes (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
    segment TEXT NOT NULL,
    diagnosis_cause TEXT NOT NULL, -- 'timing' | 'margem' | 'saudavel' | 'historico'
    option_id TEXT NOT NULL,
    min_balance_before NUMERIC(14, 2) NOT NULL,
    estimated_effect NUMERIC(14, 2) NOT NULL,
    realized_balance_d15 NUMERIC(14, 2),
    status TEXT NOT NULL DEFAULT 'committed', -- 'committed' | 'measured_success' | 'measured_neutral'
    notes TEXT DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 7. Histórico Diário Agregado (Treinamento Walk-Forward RandomForest + Resíduos Monte Carlo)
CREATE TABLE IF NOT EXISTS public.history_daily (
    company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
    day_date DATE NOT NULL,
    inflow NUMERIC(14, 2) NOT NULL DEFAULT 0,
    outflow NUMERIC(14, 2) NOT NULL DEFAULT 0,
    net_flow NUMERIC(14, 2) NOT NULL DEFAULT 0,
    PRIMARY KEY (company_id, day_date)
);

-- 8. Log de Alertas Proativos Matinais (Deduplicação Diária WhatsApp)
CREATE TABLE IF NOT EXISTS public.alert_log (
    company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
    alert_date DATE NOT NULL,
    min_date DATE NOT NULL,
    min_balance NUMERIC(14, 2) NOT NULL,
    channel TEXT NOT NULL DEFAULT 'whatsapp',
    status TEXT NOT NULL DEFAULT 'dry_run',
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (company_id, alert_date)
);

-- =============================================================================
-- HABILITAÇÃO DE ROW LEVEL SECURITY (RLS)
-- =============================================================================
ALTER TABLE public.companies ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bills ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ledger_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.paid_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.action_outcomes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.history_daily ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.alert_log ENABLE ROW LEVEL SECURITY;

-- Políticas de isolamento por proprietário (auth.uid())
CREATE POLICY tenant_isolation_companies ON public.companies
    FOR ALL USING (owner_user_id = auth.uid());

CREATE POLICY tenant_isolation_bills ON public.bills
    FOR ALL USING (
        company_id IN (SELECT id FROM public.companies WHERE owner_user_id = auth.uid())
    );

CREATE POLICY tenant_isolation_ledger ON public.ledger_entries
    FOR ALL USING (
        company_id IN (SELECT id FROM public.companies WHERE owner_user_id = auth.uid())
    );

CREATE POLICY tenant_isolation_paid ON public.paid_records
    FOR ALL USING (
        company_id IN (SELECT id FROM public.companies WHERE owner_user_id = auth.uid())
    );

CREATE POLICY tenant_isolation_outcomes ON public.action_outcomes
    FOR ALL USING (
        company_id IN (SELECT id FROM public.companies WHERE owner_user_id = auth.uid())
    );

CREATE POLICY tenant_isolation_history_daily ON public.history_daily
    FOR ALL USING (
        company_id IN (SELECT id FROM public.companies WHERE owner_user_id = auth.uid())
    );

CREATE POLICY tenant_isolation_alert_log ON public.alert_log
    FOR ALL USING (
        company_id IN (SELECT id FROM public.companies WHERE owner_user_id = auth.uid())
    );
