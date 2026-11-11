"""
Servidor FastAPI do MVP Preflux (Fases 1 e 2 + Camada de IA/Outcomes).
Exponibiliza:
- Autenticação sem senha (OTP de 6 dígitos por e-mail/WhatsApp) e sessões multi-tenant;
- Gestão do perfil do negócio e compromissos fiscais brasileiros (MEI / Simples Nacional);
- Importação real de extratos bancários (.OFX) e planilhas (.CSV) com conciliação anti-dupla-contagem;
- Previsão de 60 dias com Calendário Bancário FEBRABAN e Cold-Start em 3 estágios;
- Registro de decisões no Data Flywheel (`action_outcomes`) para evolução rumo à IA própria.
"""

from __future__ import annotations

import os
import time
from datetime import date
import uuid
from typing import Any, Dict, List, Optional

from fastapi import Depends, FastAPI, Header, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

from .alerts import measure_d15_action_outcomes, run_morning_whatsapp_digest
from .calendar_br import build_regime_bills
from .db import (
    create_otp_code,
    get_company_state,
    get_connection,
    get_session_context,
    init_db,
    segment_outcome_stats,
    upsert_company_profile,
    upsert_history_daily,
    verify_otp_and_create_session,
)
from .engine import generate_mvp_forecast
from .parsers import parse_csv_backend, parse_ofx


app = FastAPI(
    title="Preflux MVP API",
    version="2.2.0",
    description="Backend Multi-Tenant FastAPI + Walk-Forward RF / Monte Carlo (2.000) + Copiloto Híbrido IA + Alertas WhatsApp",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.on_event("startup")
def on_startup() -> None:
    init_db()


# =============================================================================
# Modelos Pydantic
# =============================================================================
class AuthCodeRequest(BaseModel):
    contact: str = Field(..., min_length=3, description="E-mail ou WhatsApp do empreendedor")
    businessName: Optional[str] = "Meu Negócio"


class AuthVerifyRequest(BaseModel):
    contact: str
    code: str
    businessName: Optional[str] = "Meu Negócio"


class BillInput(BaseModel):
    id: Optional[str] = None
    label: str
    amount: float
    day: int = 10
    category: Optional[str] = "Fixo"


class CompanyProfileUpdate(BaseModel):
    name: Optional[str] = None
    cnpj: Optional[str] = None
    segment: Optional[str] = None
    taxRegime: Optional[str] = None
    tenure: Optional[str] = None
    initialBalance: Optional[float] = None
    monthlySales: Optional[float] = None
    source: Optional[str] = None
    encumberedReceivablesPct: Optional[float] = None
    historyDays: Optional[int] = None
    bills: Optional[List[BillInput]] = None


class FileImportRequest(BaseModel):
    fileName: str
    content: str
    persistToCompany: bool = True


class LedgerEntryCreate(BaseModel):
    id: Optional[str] = None
    kind: str  # 'in' | 'out'
    amount: float
    method: str
    description: str
    category: str = "Geral"
    date: str = "2026-09-15"
    future: bool = False
    dueDate: Optional[str] = None
    installments: int = 1


class PaidRecordCreate(BaseModel):
    payableId: str
    paidDate: str = "2026-09-15"


class OutcomeCreate(BaseModel):
    segment: str
    diagnosisCause: str
    optionId: str
    minBalanceBefore: float
    estimatedEffect: float
    notes: Optional[str] = ""


class OutcomeMeasureRequest(BaseModel):
    nowTimestamp: Optional[int] = None
    horizonDays: int = 15


# =============================================================================
# Dependência de Autenticação Multi-Tenant e Helpers
# =============================================================================
def require_auth(authorization: Optional[str] = Header(default=None)) -> Dict[str, str]:
    ctx = get_session_context(authorization)
    if not ctx:
        raise HTTPException(status_code=401, detail="Sessão inválida ou expirada. Faça login novamente.")
    return ctx


def _verify_cron_secret(x_cron_secret: Optional[str]) -> None:
    expected = os.environ.get("PREFLUX_CRON_SECRET", "").strip()
    if expected and (x_cron_secret or "").strip() != expected:
        raise HTTPException(status_code=403, detail="Chave PREFLUX_CRON_SECRET inválida para job agendado.")


def _parse_base_date(raw: Optional[str]) -> Optional[date]:
    """
    Data que o cliente trata como "hoje" (YYYY-MM-DD). Só é aceita dentro da janela coberta pelo
    calendário bancário (2025–2027); qualquer outro valor cai na data de referência padrão.
    """
    if not raw:
        return None
    try:
        parsed = date.fromisoformat(str(raw)[:10])
    except ValueError:
        return None
    return parsed if date(2025, 1, 1) <= parsed <= date(2027, 10, 31) else None


def _forecast_with_rag(state: Dict[str, Any], base_date: Optional[date] = None) -> Dict[str, Any]:
    rag = segment_outcome_stats(state.get("segment"))
    return generate_mvp_forecast(state, base_date=base_date, rag_stats=rag)


# =============================================================================
# Rotas Públicas e de Saúde
# =============================================================================
@app.get("/api/health")
def health_check() -> Dict[str, Any]:
    return {
        "status": "ok",
        "service": "preflux-mvp-api",
        "version": "2.2.0",
        "database": "sqlite-local-rls-ready",
        "aiStage": "stage_1_hybrid_copilot",
        "monteCarloPaths": 2000,
    }


@app.get("/api/templates/brazil-bills")
def get_brazil_bill_templates(regime: str = "Simples Nacional", monthly_sales: float = 50000.0) -> Dict[str, Any]:
    bills = build_regime_bills(regime, monthly_sales)
    return {
        "regime": regime,
        "monthlySales": monthly_sales,
        "bills": bills,
    }


# =============================================================================
# Rotas de Autenticação (Magic Link / Código OTP)
# =============================================================================
@app.post("/api/auth/request-code")
def request_login_code(body: AuthCodeRequest) -> Dict[str, Any]:
    code = create_otp_code(body.contact)
    dev_mode = os.environ.get("PREFLUX_ENV", "development") != "production"
    return {
        "ok": True,
        "contact": body.contact.strip().lower(),
        "message": "Código de 6 dígitos gerado. No modo local, ele é exibido abaixo e no console do servidor.",
        "devCode": code if dev_mode else None,
    }


@app.post("/api/auth/verify-code")
def verify_login_code(body: AuthVerifyRequest) -> Dict[str, Any]:
    session = verify_otp_and_create_session(
        contact=body.contact,
        code=body.code,
        business_name=body.businessName or "Meu Negócio",
    )
    if not session:
        raise HTTPException(status_code=400, detail="Código inválido ou expirado.")
    forecast_bundle = _forecast_with_rag(session["company"])
    return {
        "ok": True,
        "token": session["token"],
        "user": session["user"],
        "company": session["company"],
        "mvpForecast": forecast_bundle,
    }


@app.get("/api/auth/me")
def get_current_session(ctx: Dict[str, str] = Depends(require_auth)) -> Dict[str, Any]:
    state = get_company_state(ctx["company_id"], ctx["user_id"])
    if not state:
        raise HTTPException(status_code=404, detail="Empresa não encontrada.")
    return {
        "ok": True,
        "user": {"id": ctx["user_id"], "contact": ctx["contact"]},
        "company": state,
        "mvpForecast": _forecast_with_rag(state),
    }


@app.post("/api/auth/logout")
def logout_session(ctx: Dict[str, str] = Depends(require_auth)) -> Dict[str, Any]:
    conn = get_connection()
    with conn:
        conn.execute("DELETE FROM sessions WHERE token = ?", (ctx["token"],))
    conn.close()
    return {"ok": True}


# =============================================================================
# Rotas Multi-Tenant da Empresa e Previsão
# =============================================================================
@app.get("/api/company")
def read_company(
    baseDate: Optional[str] = None, ctx: Dict[str, str] = Depends(require_auth)
) -> Dict[str, Any]:
    state = get_company_state(ctx["company_id"], ctx["user_id"])
    if not state:
        raise HTTPException(status_code=404, detail="Empresa não encontrada.")
    return {
        "company": state,
        "mvpForecast": _forecast_with_rag(state, _parse_base_date(baseDate)),
    }


@app.put("/api/company")
def update_company(
    body: CompanyProfileUpdate,
    ctx: Dict[str, str] = Depends(require_auth),
) -> Dict[str, Any]:
    payload = body.dict(exclude_unset=True)
    if "bills" in payload and payload["bills"] is not None:
        payload["bills"] = [b.dict() if hasattr(b, "dict") else b for b in payload["bills"]]
    state = upsert_company_profile(ctx["company_id"], ctx["user_id"], payload)
    if not state:
        raise HTTPException(status_code=404, detail="Empresa não encontrada.")
    return {
        "ok": True,
        "company": state,
        "mvpForecast": _forecast_with_rag(state),
    }


@app.delete("/api/company")
def wipe_company_data(ctx: Dict[str, str] = Depends(require_auth)) -> Dict[str, Any]:
    """Direito ao esquecimento (LGPD): apaga todos os lançamentos, contas e histórico da empresa."""
    conn = get_connection()
    with conn:
        conn.execute("DELETE FROM ledger_entries WHERE company_id = ?", (ctx["company_id"],))
        conn.execute("DELETE FROM paid_records WHERE company_id = ?", (ctx["company_id"],))
        conn.execute("DELETE FROM action_outcomes WHERE company_id = ?", (ctx["company_id"],))
        conn.execute("DELETE FROM history_daily WHERE company_id = ?", (ctx["company_id"],))
        conn.execute("DELETE FROM alert_log WHERE company_id = ?", (ctx["company_id"],))
    conn.close()
    state = get_company_state(ctx["company_id"], ctx["user_id"])
    return {"ok": True, "company": state}


# =============================================================================
# Rotas de Ingestão (.OFX e .CSV) com Conciliação Anti-Dupla-Contagem
# =============================================================================
@app.post("/api/import/ofx")
def import_ofx_statement(
    body: FileImportRequest,
    authorization: Optional[str] = Header(default=None),
) -> Dict[str, Any]:
    parsed = parse_ofx(body.content, body.fileName)
    if not parsed.get("success"):
        raise HTTPException(status_code=400, detail=parsed.get("error", "Arquivo OFX inválido."))

    ctx = get_session_context(authorization)
    updated_state = None
    if ctx and body.persistToCompany:
        current = get_company_state(ctx["company_id"], ctx["user_id"])
        if current:
            if parsed.get("dailyHistory"):
                upsert_history_daily(ctx["company_id"], parsed["dailyHistory"])
            update_payload: Dict[str, Any] = {
                "source": "file",
                "historyDays": max(int(current.get("historyDays", 14)), int(parsed.get("historyDaysObserved", 14))),
            }
            if parsed.get("ledgerBalance") is not None:
                update_payload["initialBalance"] = parsed["ledgerBalance"]
            if parsed.get("estimatedMonthlySales", 0) > 0:
                update_payload["monthlySales"] = parsed["estimatedMonthlySales"]
            if parsed.get("bills"):
                update_payload["bills"] = parsed["bills"]
            updated_state = upsert_company_profile(ctx["company_id"], ctx["user_id"], update_payload)

    return {
        "ok": True,
        "parsed": parsed,
        "company": updated_state,
        "mvpForecast": _forecast_with_rag(updated_state) if updated_state else None,
    }


@app.post("/api/import/csv")
def import_csv_sheet(
    body: FileImportRequest,
    authorization: Optional[str] = Header(default=None),
) -> Dict[str, Any]:
    parsed = parse_csv_backend(body.content, body.fileName)
    if not parsed.get("success"):
        raise HTTPException(status_code=400, detail=parsed.get("error", "Planilha CSV inválida."))

    ctx = get_session_context(authorization)
    updated_state = None
    if ctx and body.persistToCompany:
        current = get_company_state(ctx["company_id"], ctx["user_id"])
        if current:
            if parsed.get("dailyHistory"):
                upsert_history_daily(ctx["company_id"], parsed["dailyHistory"])
            update_payload: Dict[str, Any] = {
                "source": "file",
                "historyDays": max(int(current.get("historyDays", 14)), int(parsed.get("historyDaysObserved", 14))),
            }
            if parsed.get("estimatedMonthlySales", 0) > 0:
                update_payload["monthlySales"] = parsed["estimatedMonthlySales"]
            if parsed.get("bills"):
                update_payload["bills"] = parsed["bills"]
            updated_state = upsert_company_profile(ctx["company_id"], ctx["user_id"], update_payload)

    return {
        "ok": True,
        "parsed": parsed,
        "company": updated_state,
        "mvpForecast": _forecast_with_rag(updated_state) if updated_state else None,
    }


# =============================================================================
# Rotas do Caixa Diário (Lançamentos e Baixa de Contas)
# =============================================================================
@app.post("/api/ledger/entries")
def add_ledger_entry(
    body: LedgerEntryCreate,
    ctx: Dict[str, str] = Depends(require_auth),
) -> Dict[str, Any]:
    entry_id = body.id or f"entry-{int(time.time() * 1000)}"
    conn = get_connection()
    with conn:
        conn.execute(
            """
            INSERT OR REPLACE INTO ledger_entries (
                id, company_id, kind, amount, method, description, category,
                date, future, due_date, installments, reconciled_acquirer, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)
            """,
            (
                entry_id,
                ctx["company_id"],
                body.kind,
                body.amount,
                body.method,
                body.description,
                body.category,
                body.date,
                1 if body.future else 0,
                body.dueDate,
                body.installments,
                int(time.time()),
            ),
        )
    conn.close()
    state = get_company_state(ctx["company_id"], ctx["user_id"])
    return {"ok": True, "company": state, "mvpForecast": _forecast_with_rag(state) if state else None}


@app.delete("/api/ledger/entries/{entry_id}")
def remove_ledger_entry(
    entry_id: str,
    ctx: Dict[str, str] = Depends(require_auth),
) -> Dict[str, Any]:
    conn = get_connection()
    with conn:
        conn.execute(
            "DELETE FROM ledger_entries WHERE company_id = ? AND id = ?",
            (ctx["company_id"], entry_id),
        )
    conn.close()
    state = get_company_state(ctx["company_id"], ctx["user_id"])
    return {"ok": True, "company": state, "mvpForecast": _forecast_with_rag(state) if state else None}


@app.post("/api/ledger/paid")
def mark_payable_paid(
    body: PaidRecordCreate,
    ctx: Dict[str, str] = Depends(require_auth),
) -> Dict[str, Any]:
    conn = get_connection()
    with conn:
        conn.execute(
            "INSERT OR REPLACE INTO paid_records (company_id, payable_id, paid_date) VALUES (?, ?, ?)",
            (ctx["company_id"], body.payableId, body.paidDate),
        )
    conn.close()
    state = get_company_state(ctx["company_id"], ctx["user_id"])
    return {"ok": True, "company": state, "mvpForecast": _forecast_with_rag(state) if state else None}


@app.delete("/api/ledger/paid/{payable_id}")
def unmark_payable_paid(
    payable_id: str,
    ctx: Dict[str, str] = Depends(require_auth),
) -> Dict[str, Any]:
    conn = get_connection()
    with conn:
        conn.execute(
            "DELETE FROM paid_records WHERE company_id = ? AND payable_id = ?",
            (ctx["company_id"], payable_id),
        )
    conn.close()
    state = get_company_state(ctx["company_id"], ctx["user_id"])
    return {"ok": True, "company": state, "mvpForecast": _forecast_with_rag(state) if state else None}


# =============================================================================
# Rotas do Data Flywheel (Feedback de Recomendações, Aferição D+15 e Alertas)
# =============================================================================
@app.post("/api/outcomes")
def record_action_outcome(
    body: OutcomeCreate,
    authorization: Optional[str] = Header(default=None),
) -> Dict[str, Any]:
    """
    Registra a decisão tomada pelo empreendedor (Contexto -> Ação escolhida -> Efeito esperado)
    na base que alimenta o RAG setorial e o futuro treinamento da IA interna da Preflux.
    """
    ctx = get_session_context(authorization)
    outcome_id = str(uuid.uuid4())
    now = int(time.time())
    if ctx:
        conn = get_connection()
        with conn:
            conn.execute(
                """
                INSERT INTO action_outcomes (
                    id, company_id, segment, diagnosis_cause, option_id,
                    min_balance_before, estimated_effect, status, notes, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, 'committed', ?, ?)
                """,
                (
                    outcome_id,
                    ctx["company_id"],
                    body.segment,
                    body.diagnosisCause,
                    body.optionId,
                    body.minBalanceBefore,
                    body.estimatedEffect,
                    body.notes or "",
                    now,
                ),
            )
        conn.close()
    return {
        "ok": True,
        "outcomeId": outcome_id,
        "status": "committed",
        "message": "Decisão registrada no ciclo de aprendizado da Preflux (Data Flywheel).",
    }


@app.get("/api/outcomes/stats")
def get_outcome_stats(segment: Optional[str] = None) -> Dict[str, Any]:
    """Retorna estatísticas agregadas e anonimizadas (Zero-PII) de eficácia em D+15 por segmento."""
    return segment_outcome_stats(segment=segment)


@app.post("/api/outcomes/measure")
def trigger_d15_outcome_measurement(
    body: Optional[OutcomeMeasureRequest] = None,
    x_cron_secret: Optional[str] = Header(default=None),
) -> Dict[str, Any]:
    """Job agendado para aferição empírica D+15 das decisões tomadas (`measured_success` vs `measured_neutral`)."""
    _verify_cron_secret(x_cron_secret)
    req = body or OutcomeMeasureRequest()
    return measure_d15_action_outcomes(now_ts=req.nowTimestamp, horizon_days=req.horizonDays)


@app.post("/api/alerts/morning-digest")
def trigger_morning_whatsapp_digest(
    x_cron_secret: Optional[str] = Header(default=None),
) -> Dict[str, Any]:
    """Job agendado matinal para disparo de alertas proativos de caixa via WhatsApp (janela de 15 dias)."""
    _verify_cron_secret(x_cron_secret)
    return run_morning_whatsapp_digest()
