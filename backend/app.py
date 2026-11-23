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

import hmac
import json
import os
import smtplib
import time
from email.message import EmailMessage
from datetime import date, timedelta
import uuid
from typing import Any, Callable, Dict, List, Literal, Optional

from fastapi import Depends, FastAPI, Header, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field, field_validator

from .alerts import _default_whatsapp_transport, measure_d15_action_outcomes, run_morning_whatsapp_digest
from .calendar_br import build_regime_bills, current_reference_date
from .db import (
    DEV_AUTH_SECRET,
    OtpCooldownError,
    create_otp_code,
    delete_user_account,
    is_production,
    get_company_state,
    get_connection,
    get_session_context,
    init_db,
    merge_company_ledger,
    replace_company_ledger,
    segment_outcome_stats,
    upsert_company_profile,
    upsert_history_daily,
    verify_otp_and_create_session,
)
from .engine import SEGMENT_PRIORS, generate_mvp_forecast
from .parsers import parse_csv_backend, parse_ofx


app = FastAPI(
    title="Preflux MVP API",
    version="2.2.0",
    description="Backend Multi-Tenant FastAPI + Walk-Forward RF / Monte Carlo (2.000) + Copiloto Híbrido IA + Alertas WhatsApp",
)

# Origens liberadas por padrão no desenvolvimento: Vite (dev e preview) e o preflux_app.html
# aberto direto do disco (o navegador envia a origem "null").
DEV_CORS_ORIGINS = [
    "http://localhost:5173",
    "http://127.0.0.1:5173",
    "http://localhost:4173",
    "http://127.0.0.1:4173",
    "null",
]


def check_production_config() -> List[str]:
    """
    Problemas que impedem rodar com PREFLUX_ENV=production. Em produção o servidor não sobe com
    o segredo de sessão de desenvolvimento, sem a lista de origens permitidas ou sem um canal
    para entregar o código de login (que nunca é devolvido na resposta).
    """
    problems: List[str] = []
    if os.environ.get("PREFLUX_AUTH_SECRET", "").strip() in ("", DEV_AUTH_SECRET):
        problems.append("Defina PREFLUX_AUTH_SECRET (o valor de desenvolvimento não é aceito).")
    if not os.environ.get("PREFLUX_CORS_ORIGINS", "").strip():
        problems.append("Defina PREFLUX_CORS_ORIGINS com as origens do app (separadas por vírgula).")
    if not (whatsapp_configured() or smtp_configured()):
        problems.append(
            "Configure um canal para o código de login: WHATSAPP_API_URL e/ou "
            "PREFLUX_SMTP_HOST + PREFLUX_SMTP_FROM (e-mail)."
        )
    if os.environ.get("PREFLUX_CRON_SECRET", "").strip() == "":
        problems.append("Defina PREFLUX_CRON_SECRET para proteger as rotas agendadas.")
    return problems


def allowed_origins() -> List[str]:
    raw = os.environ.get("PREFLUX_CORS_ORIGINS", "").strip()
    return [o.strip() for o in raw.split(",") if o.strip()] if raw else DEV_CORS_ORIGINS


if is_production():
    _problems = check_production_config()
    if _problems:
        raise RuntimeError("Configuração de produção incompleta: " + " ".join(_problems))

app.add_middleware(
    CORSMiddleware,
    allow_origins=allowed_origins(),
    # O app autentica por cabeçalho Authorization (Bearer), não por cookie.
    allow_credentials=False,
    allow_methods=["GET", "POST", "PUT", "DELETE", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type", "X-Cron-Secret"],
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


MAX_MONEY = 1e10  # R$ 10 bilhões: acima disso é erro de digitação, não um pequeno negócio
TENURES = ("Menos de 6 meses", "De 6 meses a 2 anos", "Mais de 2 anos")


def _iso_date_or_none(value: Optional[str]) -> Optional[str]:
    """Aceita só datas reais no formato AAAA-MM-DD. Antes, "abc" era guardado e, ao voltar para o
    app na sincronização, derrubava a tela com `RangeError: Invalid time value`."""
    if value is None:
        return None
    try:
        return date.fromisoformat(str(value)[:10]).isoformat() if len(str(value)) == 10 else _bad_date(value)
    except ValueError:
        return _bad_date(value)


def _bad_date(value: Any) -> str:
    raise ValueError(f"Data inválida: {value!r}. Use AAAA-MM-DD.")


class BillInput(BaseModel):
    id: Optional[str] = Field(default=None, max_length=80)
    label: str = Field(max_length=120)
    amount: float = Field(ge=0, le=MAX_MONEY)
    day: int = Field(default=10, ge=1, le=31)
    category: Optional[str] = Field(default="Fixo", max_length=60)


class DailyHistoryInput(BaseModel):
    """Total de um dia do extrato importado no app (as linhas do extrato não são enviadas)."""

    date: str
    inflow: float = Field(default=0.0, ge=0, le=MAX_MONEY)
    outflow: float = Field(default=0.0, ge=0, le=MAX_MONEY)


class CompanyProfileUpdate(BaseModel):
    name: Optional[str] = Field(default=None, max_length=120)
    cnpj: Optional[str] = Field(default=None, max_length=20)
    segment: Optional[str] = None
    taxRegime: Optional[Literal["MEI", "Simples Nacional"]] = None
    tenure: Optional[str] = None
    # O saldo pode ser negativo (cheque especial); faturamento e percentuais não.
    initialBalance: Optional[float] = Field(default=None, ge=-MAX_MONEY, le=MAX_MONEY)
    monthlySales: Optional[float] = Field(default=None, ge=0, le=MAX_MONEY)
    source: Optional[str] = Field(default=None, max_length=20)
    encumberedReceivablesPct: Optional[float] = Field(default=None, ge=0, le=100)
    historyDays: Optional[int] = Field(default=None, ge=0, le=3650)
    balanceDate: Optional[str] = None
    grossMarginPct: Optional[float] = Field(default=None, ge=0, le=100)
    fixedCostsComplete: Optional[bool] = None
    dailyHistory: Optional[List["DailyHistoryInput"]] = Field(default=None, max_length=400)
    bills: Optional[List[BillInput]] = Field(default=None, max_length=50)

    @field_validator("segment")
    @classmethod
    def _known_segment(cls, v: Optional[str]) -> Optional[str]:
        if v is not None and v not in SEGMENT_PRIORS:
            raise ValueError(f"Segmento desconhecido. Opções: {', '.join(SEGMENT_PRIORS)}.")
        return v

    @field_validator("tenure")
    @classmethod
    def _known_tenure(cls, v: Optional[str]) -> Optional[str]:
        if v is not None and v not in TENURES:
            raise ValueError(f"Tempo de operação desconhecido. Opções: {', '.join(TENURES)}.")
        return v

    @field_validator("balanceDate")
    @classmethod
    def _balance_date(cls, v: Optional[str]) -> Optional[str]:
        return _iso_date_or_none(v)


class FileImportRequest(BaseModel):
    fileName: str
    content: str
    persistToCompany: bool = True


class LedgerEntryCreate(BaseModel):
    id: Optional[str] = Field(default=None, max_length=80)
    kind: Literal["in", "out"]
    amount: float
    method: str = Field(max_length=40)
    description: str = Field(max_length=200)
    category: str = Field(default="Geral", max_length=60)
    date: Optional[str] = None  # ausente = data corrente do servidor
    future: bool = False
    dueDate: Optional[str] = None
    installments: int = Field(default=1, ge=1, le=24)

    @field_validator("date", "dueDate")
    @classmethod
    def _iso(cls, v: Optional[str]) -> Optional[str]:
        return _iso_date_or_none(v)


class PaidRecordCreate(BaseModel):
    payableId: str
    paidDate: Optional[str] = None  # ausente = data corrente do servidor


class PaidMergeItem(BaseModel):
    payableId: str
    paidDate: str
    # Aceito por compatibilidade e ignorado: a ordem entre aparelhos usa o carimbo do servidor.
    markedAt: Optional[int] = None


class UnpaidMergeItem(BaseModel):
    payableId: str
    at: Optional[int] = None  # aceito por compatibilidade e ignorado (ver PaidMergeItem)


class LedgerMergeRequest(BaseModel):
    """Caixa manual de um dispositivo, mais o que ele excluiu/desfez desde a última mescla."""

    entries: List[LedgerEntryCreate] = Field(default_factory=list, max_length=5000)
    paid: List[PaidMergeItem] = Field(default_factory=list, max_length=5000)
    deletedEntryIds: List[str] = Field(default_factory=list, max_length=5000)
    unpaid: List[UnpaidMergeItem] = Field(default_factory=list, max_length=5000)
    # Contas marcadas como pagas neste aparelho desde a última mescla. Só elas podem reverter um
    # "desfazer" feito em outro aparelho; as demais são reenvio do estado já conhecido.
    newlyPaid: List[str] = Field(default_factory=list, max_length=5000)


class LedgerSyncRequest(BaseModel):
    """Conjunto completo de lançamentos manuais e baixas do app (substitui o que está no servidor)."""

    entries: List[LedgerEntryCreate] = Field(default_factory=list, max_length=5000)
    paid: List[PaidRecordCreate] = Field(default_factory=list, max_length=5000)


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
    if expected and not hmac.compare_digest((x_cron_secret or "").strip(), expected):
        raise HTTPException(status_code=403, detail="Chave PREFLUX_CRON_SECRET inválida para job agendado.")


def _parse_base_date(raw: Optional[str]) -> Optional[date]:
    """
    Data que o cliente trata como "hoje" (YYYY-MM-DD). Valores ilegíveis ou absurdos são
    ignorados e a projeção usa a data corrente do servidor.
    """
    if not raw:
        return None
    try:
        parsed = date.fromisoformat(str(raw)[:10])
    except ValueError:
        return None
    return parsed if date(2000, 1, 1) <= parsed <= date(2100, 12, 31) else None


def _forecast_with_rag(
    state: Dict[str, Any], base_date: Optional[date] = None, apply_ledger: bool = True
) -> Dict[str, Any]:
    """Projeção de 60 dias a partir da data do cliente ou, na falta dela, da data corrente."""
    rag = segment_outcome_stats(state.get("segment"))
    return generate_mvp_forecast(
        state,
        base_date=base_date or current_reference_date(),
        rag_stats=rag,
        apply_ledger=apply_ledger,
    )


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
def whatsapp_configured() -> bool:
    return bool(os.environ.get("WHATSAPP_API_URL", "").strip())


def smtp_configured() -> bool:
    return bool(os.environ.get("PREFLUX_SMTP_HOST", "").strip() and os.environ.get("PREFLUX_SMTP_FROM", "").strip())


def _default_smtp_send(message: EmailMessage) -> None:
    host = os.environ["PREFLUX_SMTP_HOST"].strip()
    port = int(os.environ.get("PREFLUX_SMTP_PORT", "587"))
    user = os.environ.get("PREFLUX_SMTP_USER", "").strip()
    password = os.environ.get("PREFLUX_SMTP_PASSWORD", "")
    use_ssl = port == 465
    with (smtplib.SMTP_SSL(host, port, timeout=10) if use_ssl else smtplib.SMTP(host, port, timeout=10)) as server:
        if not use_ssl and os.environ.get("PREFLUX_SMTP_STARTTLS", "true").strip().lower() != "false":
            server.starttls()
        if user:
            server.login(user, password)
        server.send_message(message)


def deliver_login_code(
    contact: str,
    code: str,
    transport: Optional[Any] = None,
    smtp_send: Optional[Callable[[EmailMessage], None]] = None,
) -> str:
    """
    Envia o código de login (produção): e-mail por SMTP quando o contato é um e-mail, WhatsApp
    caso contrário. Devolve o canal usado. Canal não configurado vira 422; falha de envio, 502.
    """
    text = f"Seu código de acesso à Preflux é {code}. Ele vale por 10 minutos. Não compartilhe."
    if "@" in contact:
        if not smtp_configured():
            raise HTTPException(status_code=422, detail="Login por e-mail indisponível. Use seu WhatsApp.")
        message = EmailMessage()
        message["Subject"] = "Seu código de acesso à Preflux"
        message["From"] = os.environ["PREFLUX_SMTP_FROM"].strip()
        message["To"] = contact
        message.set_content(text)
        try:
            (smtp_send or _default_smtp_send)(message)
        except Exception as exc:  # noqa: BLE001 - qualquer falha de envio vira 502 para o app
            raise HTTPException(status_code=502, detail="Não foi possível enviar o código agora.") from exc
        return "email"
    if not whatsapp_configured():
        raise HTTPException(status_code=422, detail="Login por WhatsApp indisponível. Use seu e-mail.")
    url = os.environ.get("WHATSAPP_API_URL", "").strip()
    token = os.environ.get("WHATSAPP_API_TOKEN", "").strip()
    headers = {"Content-Type": "application/json"}
    if token:
        headers["Authorization"] = f"Bearer {token}"
    payload = json.dumps({"to": contact, "message": text}).encode("utf-8")
    try:
        (transport or _default_whatsapp_transport)(url, payload, headers, 5.0)
    except Exception as exc:  # noqa: BLE001 - qualquer falha de rede vira 502 para o app
        raise HTTPException(status_code=502, detail="Não foi possível enviar o código agora.") from exc
    return "whatsapp"


@app.post("/api/auth/request-code")
def request_login_code(body: AuthCodeRequest) -> Dict[str, Any]:
    try:
        code = create_otp_code(body.contact)
    except OtpCooldownError as exc:
        raise HTTPException(
            status_code=429,
            detail=str(exc),
            headers={"Retry-After": str(exc.retry_after)},
        ) from exc
    if is_production():
        channel = deliver_login_code(body.contact.strip(), code)
        return {
            "ok": True,
            "contact": body.contact.strip().lower(),
            "message": "Enviamos um código de 6 dígitos para o seu "
            + ("e-mail." if channel == "email" else "WhatsApp."),
            "devCode": None,
        }
    return {
        "ok": True,
        "contact": body.contact.strip().lower(),
        "message": "Código de 6 dígitos gerado. No modo local, ele é exibido abaixo e no console do servidor.",
        "devCode": code,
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
    baseDate: Optional[str] = None,
    ledger: Optional[str] = None,
    ctx: Dict[str, str] = Depends(require_auth),
) -> Dict[str, Any]:
    """
    `ledger=exclude` devolve a curva-base, sem lançamentos, baixas nem contas vencidas: o app
    aplica o próprio caixa por cima. Sem o parâmetro, a curva já vem com tudo aplicado.
    """
    state = get_company_state(ctx["company_id"], ctx["user_id"])
    if not state:
        raise HTTPException(status_code=404, detail="Empresa não encontrada.")
    return {
        "company": state,
        "mvpForecast": _forecast_with_rag(
            state, _parse_base_date(baseDate), apply_ledger=(ledger != "exclude")
        ),
    }


@app.put("/api/company")
def update_company(
    body: CompanyProfileUpdate,
    ctx: Dict[str, str] = Depends(require_auth),
) -> Dict[str, Any]:
    payload = body.dict(exclude_unset=True)
    if "bills" in payload and payload["bills"] is not None:
        payload["bills"] = [b.dict() if hasattr(b, "dict") else b for b in payload["bills"]]
    daily_history = payload.pop("dailyHistory", None)
    state = upsert_company_profile(ctx["company_id"], ctx["user_id"], payload)
    if not state:
        raise HTTPException(status_code=404, detail="Empresa não encontrada.")
    if daily_history is not None:
        rows = [
            {"date": r["date"], "inflow": max(0.0, r["inflow"]), "outflow": max(0.0, r["outflow"])}
            for r in (h.dict() if hasattr(h, "dict") else h for h in daily_history)
            if _parse_base_date(r.get("date")) is not None
        ]
        upsert_history_daily(ctx["company_id"], rows, replace=True)
        state = get_company_state(ctx["company_id"], ctx["user_id"]) or state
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
        conn.execute("DELETE FROM ledger_tombstones WHERE company_id = ?", (ctx["company_id"],))
        conn.execute("DELETE FROM action_outcomes WHERE company_id = ?", (ctx["company_id"],))
        conn.execute("DELETE FROM history_daily WHERE company_id = ?", (ctx["company_id"],))
        conn.execute("DELETE FROM alert_log WHERE company_id = ?", (ctx["company_id"],))
    conn.close()
    state = get_company_state(ctx["company_id"], ctx["user_id"])
    return {"ok": True, "company": state}


@app.delete("/api/account")
def delete_account(ctx: Dict[str, str] = Depends(require_auth)) -> Dict[str, Any]:
    """
    Direito ao esquecimento (LGPD): apaga a conta inteira — contato, empresas, contas, lançamentos,
    histórico importado, decisões registradas, alertas e sessões. Não há como desfazer.
    """
    if not delete_user_account(ctx["user_id"]):
        raise HTTPException(status_code=404, detail="Conta não encontrada.")
    return {"ok": True}


# =============================================================================
# Rotas de Ingestão (.OFX e .CSV) com Conciliação Anti-Dupla-Contagem
# =============================================================================
def _statement_balance_date(as_of: Optional[str]) -> str:
    """O saldo do extrato vale para o fim do dia `as_of`: a data do saldo é o dia seguinte (os
    lançamentos dali em diante entram por cima), limitada a hoje. Mesma regra do app
    (`anchorStatementBalance`); sem data no arquivo, vale hoje."""
    today = current_reference_date()
    try:
        nxt = date.fromisoformat(str(as_of)[:10]) + timedelta(days=1) if as_of else today
    except ValueError:
        nxt = today
    return min(nxt, today).isoformat()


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
                update_payload["balanceDate"] = _statement_balance_date(parsed.get("ledgerBalanceDate"))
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
                body.date or current_reference_date().isoformat(),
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


@app.put("/api/ledger")
def sync_ledger(
    body: LedgerSyncRequest,
    baseDate: Optional[str] = None,
    ctx: Dict[str, str] = Depends(require_auth),
) -> Dict[str, Any]:
    """
    Recebe o caixa manual completo do app (lançamentos e baixas) e substitui o do servidor.
    É o que mantém os alertas agendados coerentes com o que o lojista vê no app.
    """
    today_iso = current_reference_date().isoformat()
    entries: List[Dict[str, Any]] = []
    for idx, e in enumerate(body.entries):
        if not (e.amount > 0 and e.amount < 1e12):
            raise HTTPException(status_code=422, detail="Lançamento com valor inválido.")
        entries.append(
            {
                "id": e.id or f"entry-{int(time.time() * 1000)}-{idx}",
                "kind": e.kind,
                "amount": e.amount,
                "method": e.method,
                "description": e.description,
                "category": e.category,
                "date": e.date or today_iso,
                "future": e.future,
                "dueDate": e.dueDate,
                "installments": e.installments,
            }
        )
    paid = [{"payableId": p.payableId, "paidDate": p.paidDate or today_iso} for p in body.paid]
    state = replace_company_ledger(ctx["company_id"], ctx["user_id"], entries, paid)
    if not state:
        raise HTTPException(status_code=404, detail="Empresa não encontrada.")
    return {
        "ok": True,
        "company": state,
        "mvpForecast": _forecast_with_rag(state, _parse_base_date(baseDate)),
    }


@app.post("/api/ledger/merge")
def merge_ledger(
    body: LedgerMergeRequest,
    baseDate: Optional[str] = None,
    forecast: Optional[str] = None,
    ctx: Dict[str, str] = Depends(require_auth),
) -> Dict[str, Any]:
    """
    Mescla o caixa manual de um dispositivo com o do servidor e devolve o resultado, que o app
    adota. Diferente de `PUT /api/ledger`, não apaga o que outro aparelho lançou.

    A previsão só é recalculada com `?forecast=include`. O app aplica o caixa mesclado sobre a
    curva-base que já tem, então recalcular em toda mescla seria trabalho jogado fora (a mescla
    roda a cada alteração do caixa e a cada minuto, em todos os aparelhos abertos).
    """
    today_iso = current_reference_date().isoformat()
    entries: List[Dict[str, Any]] = []
    for e in body.entries:
        if not e.id:
            raise HTTPException(status_code=422, detail="Lançamento sem identificador.")
        if not (e.amount > 0 and e.amount < 1e12):
            raise HTTPException(status_code=422, detail="Lançamento com valor inválido.")
        entries.append(
            {
                "id": e.id, "kind": e.kind, "amount": e.amount, "method": e.method,
                "description": e.description, "category": e.category,
                "date": e.date or today_iso, "future": e.future, "dueDate": e.dueDate,
                "installments": e.installments,
            }
        )
    state = merge_company_ledger(
        ctx["company_id"],
        ctx["user_id"],
        entries,
        [p.dict() for p in body.paid],
        list(body.deletedEntryIds),
        [u.dict() for u in body.unpaid],
        newly_paid_ids=list(body.newlyPaid),
    )
    if not state:
        raise HTTPException(status_code=404, detail="Empresa não encontrada.")
    return {
        "ok": True,
        "company": state,
        "mvpForecast": (
            _forecast_with_rag(state, _parse_base_date(baseDate))
            if forecast == "include"
            else None
        ),
    }


@app.post("/api/ledger/paid")
def mark_payable_paid(
    body: PaidRecordCreate,
    ctx: Dict[str, str] = Depends(require_auth),
) -> Dict[str, Any]:
    conn = get_connection()
    with conn:
        conn.execute(
            "INSERT OR REPLACE INTO paid_records (company_id, payable_id, paid_date) VALUES (?, ?, ?)",
            (
                ctx["company_id"],
                body.payableId,
                body.paidDate or current_reference_date().isoformat(),
            ),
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
