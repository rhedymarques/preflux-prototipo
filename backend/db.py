"""
Camada de Persistência Multi-Tenant do MVP Preflux.
Opera por padrão com SQLite local (`backend/preflux_mvp.db`) sem necessidade de chaves externas,
mantendo isolamento estrito por `company_id` e `owner_user_id` equivalente às políticas RLS do Supabase.
"""

from __future__ import annotations

import hashlib
import hmac
import json
import os
import re
import secrets
import sqlite3
import time
import uuid
from pathlib import Path
from typing import Any, Dict, List, Optional, Sequence

from .calendar_br import current_reference_date


DEFAULT_DB_PATH = os.environ.get(
    "PREFLUX_SQLITE_PATH",
    str(Path(__file__).resolve().parent / "preflux_mvp.db"),
)
DEV_AUTH_SECRET = "preflux-ufscar-dev-secret-2026"
AUTH_SECRET = os.environ.get("PREFLUX_AUTH_SECRET", DEV_AUTH_SECRET)

# Proteção do login por código: tentativas erradas por código e intervalo mínimo entre pedidos.
OTP_MAX_ATTEMPTS = 5
OTP_MIN_INTERVAL_S = 30


class OtpCooldownError(Exception):
    """Pedido de novo código antes do intervalo mínimo (`retry_after` em segundos)."""

    def __init__(self, retry_after: int) -> None:
        super().__init__(f"Aguarde {retry_after} s para pedir um novo código.")
        self.retry_after = retry_after


def is_production() -> bool:
    return os.environ.get("PREFLUX_ENV", "development").strip().lower() == "production"


def get_connection(db_path: Optional[str] = None) -> sqlite3.Connection:
    path = db_path or DEFAULT_DB_PATH
    conn = sqlite3.connect(path, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON;")
    return conn


def init_db(db_path: Optional[str] = None) -> None:
    conn = get_connection(db_path)
    with conn:
        conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS users (
                id TEXT PRIMARY KEY,
                contact TEXT UNIQUE NOT NULL,
                name TEXT NOT NULL DEFAULT '',
                created_at INTEGER NOT NULL
            );

            CREATE TABLE IF NOT EXISTS auth_codes (
                contact TEXT PRIMARY KEY,
                code TEXT NOT NULL,
                expires_at INTEGER NOT NULL,
                issued_at INTEGER NOT NULL DEFAULT 0,
                attempts INTEGER NOT NULL DEFAULT 0
            );

            CREATE TABLE IF NOT EXISTS sessions (
                token TEXT PRIMARY KEY,
                user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                company_id TEXT NOT NULL,
                created_at INTEGER NOT NULL,
                expires_at INTEGER NOT NULL
            );

            CREATE TABLE IF NOT EXISTS companies (
                id TEXT PRIMARY KEY,
                owner_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                name TEXT NOT NULL,
                cnpj TEXT NOT NULL DEFAULT '',
                segment TEXT NOT NULL DEFAULT 'Bar e restaurante',
                tax_regime TEXT NOT NULL DEFAULT 'Simples Nacional',
                tenure TEXT NOT NULL DEFAULT 'Mais de 2 anos',
                initial_balance REAL NOT NULL DEFAULT 4200.0,
                monthly_sales REAL NOT NULL DEFAULT 62000.0,
                source TEXT NOT NULL DEFAULT 'connect',
                coverage_mode TEXT NOT NULL DEFAULT 'full_cash',
                encumbered_receivables_pct REAL NOT NULL DEFAULT 0.0,
                history_days INTEGER NOT NULL DEFAULT 14,
                balance_date TEXT,
                gross_margin_pct REAL,
                fixed_costs_complete INTEGER NOT NULL DEFAULT 0,
                updated_at INTEGER NOT NULL
            );

            CREATE TABLE IF NOT EXISTS bills (
                id TEXT NOT NULL,
                company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
                label TEXT NOT NULL,
                amount REAL NOT NULL,
                day INTEGER NOT NULL,
                category TEXT NOT NULL DEFAULT 'Fixo',
                PRIMARY KEY (company_id, id)
            );

            CREATE TABLE IF NOT EXISTS ledger_entries (
                id TEXT NOT NULL,
                company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
                kind TEXT NOT NULL,
                amount REAL NOT NULL,
                method TEXT NOT NULL,
                description TEXT NOT NULL,
                category TEXT NOT NULL DEFAULT 'Geral',
                date TEXT NOT NULL,
                future INTEGER NOT NULL DEFAULT 0,
                due_date TEXT,
                installments INTEGER NOT NULL DEFAULT 1,
                reconciled_acquirer INTEGER NOT NULL DEFAULT 0,
                created_at INTEGER NOT NULL,
                PRIMARY KEY (company_id, id)
            );

            CREATE TABLE IF NOT EXISTS paid_records (
                company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
                payable_id TEXT NOT NULL,
                paid_date TEXT NOT NULL,
                marked_at INTEGER NOT NULL DEFAULT 0,
                PRIMARY KEY (company_id, payable_id)
            );

            -- Exclusões do caixa manual (lançamentos excluídos e baixas desfeitas), para a mescla
            -- entre dispositivos não ressuscitar o que já foi apagado em outro aparelho.
            CREATE TABLE IF NOT EXISTS ledger_tombstones (
                company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
                kind TEXT NOT NULL,
                item_id TEXT NOT NULL,
                deleted_at INTEGER NOT NULL,
                PRIMARY KEY (company_id, kind, item_id)
            );

            CREATE TABLE IF NOT EXISTS action_outcomes (
                id TEXT PRIMARY KEY,
                company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
                segment TEXT NOT NULL,
                diagnosis_cause TEXT NOT NULL,
                option_id TEXT NOT NULL,
                min_balance_before REAL NOT NULL,
                estimated_effect REAL NOT NULL,
                realized_balance_d15 REAL,
                status TEXT NOT NULL DEFAULT 'committed',
                notes TEXT NOT NULL DEFAULT '',
                created_at INTEGER NOT NULL
            );

            CREATE TABLE IF NOT EXISTS history_daily (
                company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
                day_date TEXT NOT NULL,
                inflow REAL NOT NULL DEFAULT 0.0,
                outflow REAL NOT NULL DEFAULT 0.0,
                net_flow REAL NOT NULL DEFAULT 0.0,
                PRIMARY KEY (company_id, day_date)
            );

            CREATE TABLE IF NOT EXISTS alert_log (
                company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
                alert_date TEXT NOT NULL,
                min_date TEXT NOT NULL,
                min_balance REAL NOT NULL,
                channel TEXT NOT NULL DEFAULT 'whatsapp',
                status TEXT NOT NULL DEFAULT 'dry_run',
                created_at INTEGER NOT NULL,
                PRIMARY KEY (company_id, alert_date)
            );
            """
        )
        # Migração de bancos criados antes da data do saldo existir.
        columns = {row["name"] for row in conn.execute("PRAGMA table_info(companies)").fetchall()}
        if "balance_date" not in columns:
            conn.execute("ALTER TABLE companies ADD COLUMN balance_date TEXT")
        if "gross_margin_pct" not in columns:
            conn.execute("ALTER TABLE companies ADD COLUMN gross_margin_pct REAL")
        code_columns = {row["name"] for row in conn.execute("PRAGMA table_info(auth_codes)").fetchall()}
        if "issued_at" not in code_columns:
            conn.execute("ALTER TABLE auth_codes ADD COLUMN issued_at INTEGER NOT NULL DEFAULT 0")
        if "attempts" not in code_columns:
            conn.execute("ALTER TABLE auth_codes ADD COLUMN attempts INTEGER NOT NULL DEFAULT 0")
        paid_columns = {row["name"] for row in conn.execute("PRAGMA table_info(paid_records)").fetchall()}
        if "marked_at" not in paid_columns:
            conn.execute("ALTER TABLE paid_records ADD COLUMN marked_at INTEGER NOT NULL DEFAULT 0")
        if "fixed_costs_complete" not in columns:
            conn.execute(
                "ALTER TABLE companies ADD COLUMN fixed_costs_complete INTEGER NOT NULL DEFAULT 0"
            )
    conn.close()


def create_otp_code(contact: str, db_path: Optional[str] = None) -> str:
    """
    Gera código OTP de 6 dígitos para login sem senha (e-mail ou WhatsApp). Recusa um novo pedido
    para o mesmo contato antes de `OTP_MIN_INTERVAL_S` (`OtpCooldownError`): sem isso, pedir código
    novo a cada 5 tentativas erradas zeraria o limite de tentativas.
    """
    clean_contact = contact.strip().lower()
    now = int(time.time())
    conn = get_connection(db_path)
    last = conn.execute(
        "SELECT issued_at FROM auth_codes WHERE contact = ?", (clean_contact,)
    ).fetchone()
    if last and now - int(last["issued_at"]) < OTP_MIN_INTERVAL_S:
        conn.close()
        raise OtpCooldownError(OTP_MIN_INTERVAL_S - (now - int(last["issued_at"])))
    code = f"{secrets.randbelow(900000) + 100000}"
    expires = now + 600  # 10 minutos
    with conn:
        conn.execute(
            """
            INSERT INTO auth_codes (contact, code, expires_at, issued_at, attempts)
            VALUES (?, ?, ?, ?, 0)
            ON CONFLICT(contact) DO UPDATE SET
                code = excluded.code, expires_at = excluded.expires_at,
                issued_at = excluded.issued_at, attempts = 0
            """,
            (clean_contact, code, expires, now),
        )
    conn.close()
    if not is_production():
        print(f"[PREFLUX AUTH] Código de acesso para {clean_contact}: {code} (válido por 10 min)")
    return code


def verify_otp_and_create_session(
    contact: str,
    code: str,
    business_name: str = "Meu Negócio",
    db_path: Optional[str] = None,
) -> Optional[Dict[str, Any]]:
    clean_contact = contact.strip().lower()
    now = int(time.time())
    conn = get_connection(db_path)
    row = conn.execute(
        "SELECT code, expires_at, attempts FROM auth_codes WHERE contact = ?",
        (clean_contact,),
    ).fetchone()

    if not row or row["expires_at"] < now:
        conn.close()
        return None
    if not hmac.compare_digest(str(row["code"]), str(code).strip()):
        # Tentativa errada: conta; na 5ª o código é descartado e é preciso pedir outro.
        with conn:
            if int(row["attempts"]) + 1 >= OTP_MAX_ATTEMPTS:
                conn.execute("DELETE FROM auth_codes WHERE contact = ?", (clean_contact,))
            else:
                conn.execute(
                    "UPDATE auth_codes SET attempts = attempts + 1 WHERE contact = ?",
                    (clean_contact,),
                )
        conn.close()
        return None

    with conn:
        conn.execute("DELETE FROM auth_codes WHERE contact = ?", (clean_contact,))
        user = conn.execute("SELECT * FROM users WHERE contact = ?", (clean_contact,)).fetchone()
        if not user:
            user_id = str(uuid.uuid4())
            conn.execute(
                "INSERT INTO users (id, contact, name, created_at) VALUES (?, ?, ?, ?)",
                (user_id, clean_contact, business_name, now),
            )
        else:
            user_id = user["id"]

        company = conn.execute(
            "SELECT * FROM companies WHERE owner_user_id = ? ORDER BY updated_at DESC LIMIT 1",
            (user_id,),
        ).fetchone()

        if not company:
            company_id = str(uuid.uuid4())
            conn.execute(
                """
                INSERT INTO companies (
                    id, owner_user_id, name, segment, tax_regime, tenure,
                    initial_balance, monthly_sales, source, coverage_mode,
                    encumbered_receivables_pct, history_days, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    company_id,
                    user_id,
                    business_name or "Meu Negócio",
                    "Bar e restaurante",
                    "Simples Nacional",
                    "Mais de 2 anos",
                    4200.0,
                    62000.0,
                    "connect",
                    "full_cash",
                    0.0,
                    14,
                    now,
                ),
            )
            default_bills = [
                ("aluguel", "Aluguel comercial", 3200.0, 5, "Ocupação"),
                ("folha", "Folha de pagamento (5º dia útil)", 5500.0, 7, "Folha"),
                ("fornecedor", "Fornecedor principal", 4800.0, 10, "Fornecedor"),
                ("das", "DAS Simples Nacional", 1950.0, 20, "Impostos"),
            ]
            for b_id, label, amount, day, cat in default_bills:
                conn.execute(
                    "INSERT INTO bills (id, company_id, label, amount, day, category) VALUES (?, ?, ?, ?, ?, ?)",
                    (b_id, company_id, label, amount, day, cat),
                )
        else:
            company_id = company["id"]

        raw_token = f"{user_id}:{company_id}:{secrets.token_hex(16)}"
        sig = hmac.new(AUTH_SECRET.encode(), raw_token.encode(), hashlib.sha256).hexdigest()[:24]
        token = f"pfx_{raw_token}_{sig}"
        conn.execute(
            "INSERT INTO sessions (token, user_id, company_id, created_at, expires_at) VALUES (?, ?, ?, ?, ?)",
            (token, user_id, company_id, now, now + 86400 * 30),
        )

    state = get_company_state(company_id, user_id, db_path=db_path)
    conn.close()
    return {
        "token": token,
        "user": {"id": user_id, "contact": clean_contact},
        "company": state,
    }


def get_session_context(token: Optional[str], db_path: Optional[str] = None) -> Optional[Dict[str, str]]:
    if not token:
        return None
    clean = token.replace("Bearer ", "").strip()
    now = int(time.time())
    conn = get_connection(db_path)
    row = conn.execute(
        "SELECT s.user_id, s.company_id, u.contact FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token = ? AND s.expires_at > ?",
        (clean, now),
    ).fetchone()
    conn.close()
    if not row:
        return None
    return {
        "user_id": row["user_id"],
        "company_id": row["company_id"],
        "contact": row["contact"],
        "token": clean,
    }


def get_company_state(company_id: str, user_id: str, db_path: Optional[str] = None) -> Optional[Dict[str, Any]]:
    """Retorna o estado completo do negócio garantindo isolamento multi-tenant (owner_user_id == user_id)."""
    conn = get_connection(db_path)
    comp = conn.execute(
        "SELECT * FROM companies WHERE id = ? AND owner_user_id = ?",
        (company_id, user_id),
    ).fetchone()
    if not comp:
        conn.close()
        return None

    bills = [
        dict(r)
        for r in conn.execute(
            "SELECT id, label, amount, day, category FROM bills WHERE company_id = ? ORDER BY day ASC",
            (company_id,),
        ).fetchall()
    ]
    entries = [
        {
            "id": r["id"],
            "businessId": "custom",
            "kind": r["kind"],
            "amount": r["amount"],
            "method": r["method"],
            "description": r["description"],
            "category": r["category"],
            "date": r["date"],
            "future": bool(r["future"]),
            "dueDate": r["due_date"],
            "installments": r["installments"],
            "reconciledAcquirer": bool(r["reconciled_acquirer"]),
        }
        for r in conn.execute(
            "SELECT * FROM ledger_entries WHERE company_id = ? ORDER BY created_at DESC",
            (company_id,),
        ).fetchall()
    ]
    paid = [
        {
            "payableId": r["payable_id"],
            "businessId": "custom",
            "paidDate": r["paid_date"],
            "markedAt": r["marked_at"],
        }
        for r in conn.execute(
            "SELECT * FROM paid_records WHERE company_id = ?",
            (company_id,),
        ).fetchall()
    ]
    outcomes = [
        dict(r)
        for r in conn.execute(
            "SELECT * FROM action_outcomes WHERE company_id = ? ORDER BY created_at DESC LIMIT 20",
            (company_id,),
        ).fetchall()
    ]
    daily_history = [
        {
            "date": r["day_date"],
            "inflow": r["inflow"],
            "outflow": r["outflow"],
            "netFlow": r["net_flow"],
        }
        for r in conn.execute(
            "SELECT day_date, inflow, outflow, net_flow FROM history_daily WHERE company_id = ? ORDER BY day_date ASC",
            (company_id,),
        ).fetchall()
    ]
    conn.close()

    coverage_mode = "full_cash" if len(bills) > 0 else "sales_only"
    return {
        "id": comp["id"],
        "name": comp["name"],
        "cnpj": comp["cnpj"],
        "segment": comp["segment"],
        "taxRegime": comp["tax_regime"],
        "tenure": comp["tenure"],
        "initialBalance": comp["initial_balance"],
        "monthlySales": comp["monthly_sales"],
        "source": comp["source"],
        "coverageMode": coverage_mode,
        "encumberedReceivablesPct": comp["encumbered_receivables_pct"],
        "historyDays": comp["history_days"],
        # Data em que `initialBalance` foi informado; lançamentos anteriores já estão nesse saldo.
        "balanceDate": comp["balance_date"],
        # Margem bruta informada pelo lojista (%); None = premissa do segmento.
        "grossMarginPct": comp["gross_margin_pct"],
        "fixedCostsComplete": bool(comp["fixed_costs_complete"]),
        "bills": bills,
        "entries": entries,
        "paid": paid,
        "outcomes": outcomes,
        "dailyHistory": daily_history,
    }


def upsert_company_profile(
    company_id: str,
    user_id: str,
    payload: Dict[str, Any],
    db_path: Optional[str] = None,
) -> Optional[Dict[str, Any]]:
    conn = get_connection(db_path)
    comp = conn.execute(
        "SELECT * FROM companies WHERE id = ? AND owner_user_id = ?",
        (company_id, user_id),
    ).fetchone()
    if not comp:
        conn.close()
        return None

    bills = payload.get("bills")
    coverage_mode = payload.get("coverageMode")
    if bills is not None:
        coverage_mode = "full_cash" if len([b for b in bills if float(b.get("amount", 0)) > 0]) > 0 else "sales_only"
    elif not coverage_mode:
        coverage_mode = comp["coverage_mode"]

    # A data do saldo acompanha o saldo: vem do cliente quando informada; se só o saldo mudou
    # (ex.: importação de extrato), passa a ser a data corrente do servidor.
    balance_date = comp["balance_date"]
    if payload.get("balanceDate"):
        balance_date = str(payload["balanceDate"])[:10]
    elif "initialBalance" in payload and float(payload["initialBalance"]) != float(comp["initial_balance"]):
        balance_date = current_reference_date().isoformat()

    # Margem informada: `None` explícito limpa (volta à premissa do segmento); ausente mantém.
    gross_margin_pct = comp["gross_margin_pct"]
    if "grossMarginPct" in payload:
        raw = payload["grossMarginPct"]
        gross_margin_pct = None if raw is None else min(95.0, max(2.0, float(raw)))
    fixed_costs_complete = int(
        bool(payload.get("fixedCostsComplete", bool(comp["fixed_costs_complete"])))
    )

    with conn:
        conn.execute(
            """
            UPDATE companies
            SET name = ?,
                segment = ?,
                tax_regime = ?,
                tenure = ?,
                initial_balance = ?,
                monthly_sales = ?,
                source = ?,
                coverage_mode = ?,
                encumbered_receivables_pct = ?,
                history_days = ?,
                balance_date = ?,
                gross_margin_pct = ?,
                fixed_costs_complete = ?,
                updated_at = ?
            WHERE id = ? AND owner_user_id = ?
            """,
            (
                payload.get("name", comp["name"]),
                payload.get("segment", comp["segment"]),
                payload.get("taxRegime", comp["tax_regime"]),
                payload.get("tenure", comp["tenure"]),
                float(payload.get("initialBalance", comp["initial_balance"])),
                float(payload.get("monthlySales", comp["monthly_sales"])),
                payload.get("source", comp["source"]),
                coverage_mode,
                float(payload.get("encumberedReceivablesPct", comp["encumbered_receivables_pct"])),
                int(payload.get("historyDays", comp["history_days"])),
                balance_date,
                gross_margin_pct,
                fixed_costs_complete,
                int(time.time()),
                company_id,
                user_id,
            ),
        )
        if bills is not None:
            conn.execute("DELETE FROM bills WHERE company_id = ?", (company_id,))
            for idx, b in enumerate(bills):
                amt = float(b.get("amount", 0))
                if amt <= 0:
                    continue
                b_id = str(b.get("id") or f"bill-{idx + 1}")
                conn.execute(
                    "INSERT INTO bills (id, company_id, label, amount, day, category) VALUES (?, ?, ?, ?, ?, ?)",
                    (
                        b_id,
                        company_id,
                        str(b.get("label") or "Conta fixa"),
                        amt,
                        min(28, max(1, int(b.get("day", 10)))),
                        str(b.get("category") or "Fixo"),
                    ),
                )
    conn.close()
    return get_company_state(company_id, user_id, db_path=db_path)


def delete_user_account(user_id: str, db_path: Optional[str] = None) -> bool:
    """
    Direito ao esquecimento (LGPD): apaga o usuário e, em cascata, suas empresas, contas,
    lançamentos, baixas, histórico importado, decisões registradas, alertas e sessões, além de
    códigos de login pendentes do mesmo contato.
    """
    conn = get_connection(db_path)
    user = conn.execute("SELECT contact FROM users WHERE id = ?", (user_id,)).fetchone()
    if not user:
        conn.close()
        return False
    with conn:
        conn.execute("DELETE FROM auth_codes WHERE contact = ?", (user["contact"],))
        conn.execute("DELETE FROM sessions WHERE user_id = ?", (user_id,))
        conn.execute("DELETE FROM users WHERE id = ?", (user_id,))
    conn.close()
    return True


def replace_company_ledger(
    company_id: str,
    user_id: str,
    entries: List[Dict[str, Any]],
    paid: List[Dict[str, Any]],
    db_path: Optional[str] = None,
) -> Optional[Dict[str, Any]]:
    """
    Substitui os lançamentos manuais e as baixas de uma empresa pelo conjunto enviado pelo app
    (o app é a fonte da verdade do caixa manual). Lançamentos conciliados de importação
    (`reconciled_acquirer = 1`) são preservados.
    """
    conn = get_connection(db_path)
    owned = conn.execute(
        "SELECT 1 FROM companies WHERE id = ? AND owner_user_id = ?",
        (company_id, user_id),
    ).fetchone()
    if not owned:
        conn.close()
        return None
    now = int(time.time())
    with conn:
        conn.execute(
            "DELETE FROM ledger_entries WHERE company_id = ? AND reconciled_acquirer = 0",
            (company_id,),
        )
        conn.execute("DELETE FROM paid_records WHERE company_id = ?", (company_id,))
        for offset, e in enumerate(entries):
            conn.execute(
                """
                INSERT OR REPLACE INTO ledger_entries (
                    id, company_id, kind, amount, method, description, category,
                    date, future, due_date, installments, reconciled_acquirer, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)
                """,
                (
                    str(e["id"]),
                    company_id,
                    "out" if e.get("kind") == "out" else "in",
                    float(e.get("amount") or 0.0),
                    str(e.get("method") or "Pix"),
                    str(e.get("description") or ""),
                    str(e.get("category") or "Geral"),
                    str(e.get("date"))[:10],
                    1 if e.get("future") else 0,
                    (str(e["dueDate"])[:10] if e.get("dueDate") else None),
                    max(1, int(e.get("installments") or 1)),
                    # Preserva a ordem enviada (mais recente primeiro) na leitura por created_at DESC.
                    now - offset,
                ),
            )
        for p in paid:
            conn.execute(
                "INSERT OR REPLACE INTO paid_records (company_id, payable_id, paid_date) VALUES (?, ?, ?)",
                (company_id, str(p["payableId"]), str(p.get("paidDate"))[:10]),
            )
    conn.close()
    return get_company_state(company_id, user_id, db_path=db_path)


def _entry_created_at(entry_id: str, fallback: int) -> int:
    """Ordem de criação: o id do app termina no instante (ms) em que o lançamento foi feito."""
    digits = re.search(r"(\d{12,})$", entry_id)
    return int(digits.group(1)) // 1000 if digits else fallback


def merge_company_ledger(
    company_id: str,
    user_id: str,
    entries: List[Dict[str, Any]],
    paid: List[Dict[str, Any]],
    deleted_entry_ids: List[str],
    unpaid: List[Dict[str, Any]],
    db_path: Optional[str] = None,
    newly_paid_ids: Optional[Sequence[str]] = None,
) -> Optional[Dict[str, Any]]:
    """
    Mescla o caixa manual enviado por um dispositivo com o que já está no servidor, em vez de
    substituir (dois aparelhos podem lançar ao mesmo tempo sem um apagar o outro):
    - lançamentos: união por id; um id excluído em qualquer aparelho fica registrado
      (`ledger_tombstones`) e nunca volta;
    - baixas: por conta a pagar, vale a ação que **o servidor recebeu por último**.

    O desempate usa um carimbo do servidor, estritamente crescente por empresa, e não o relógio do
    aparelho: um celular com a hora errada podia fazer uma ação antiga vencer uma nova. Com os
    envios acontecendo menos de um segundo depois de cada ação, a ordem de chegada é a ordem real.
    O efeito colateral conhecido é o aparelho que fica offline: ao sincronizar depois, a ação
    guardada nele vence a de quem agiu enquanto isso.
    Lançamentos conciliados de importação (`reconciled_acquirer = 1`) não são tocados.
    """
    conn = get_connection(db_path)
    owned = conn.execute(
        "SELECT 1 FROM companies WHERE id = ? AND owner_user_id = ?",
        (company_id, user_id),
    ).fetchone()
    if not owned:
        conn.close()
        return None
    now_s = int(time.time())
    # Carimbo do servidor, estritamente crescente mesmo se o relógio da máquina voltar atrás.
    highest = conn.execute(
        """
        SELECT MAX(v) AS v FROM (
            SELECT MAX(marked_at) AS v FROM paid_records WHERE company_id = ?
            UNION ALL
            SELECT MAX(deleted_at) AS v FROM ledger_tombstones WHERE company_id = ? AND kind = 'paid'
        )
        """,
        (company_id, company_id),
    ).fetchone()["v"]
    stamp = max(int(time.time() * 1000), int(highest or 0) + 1)
    fresh_paid = {str(x) for x in (newly_paid_ids or ())}
    with conn:
        for entry_id in deleted_entry_ids:
            conn.execute(
                "DELETE FROM ledger_entries WHERE company_id = ? AND id = ? AND reconciled_acquirer = 0",
                (company_id, entry_id),
            )
            conn.execute(
                """
                INSERT INTO ledger_tombstones (company_id, kind, item_id, deleted_at)
                VALUES (?, 'entry', ?, ?)
                ON CONFLICT(company_id, kind, item_id) DO NOTHING
                """,
                (company_id, entry_id, stamp),
            )
        dead_entries = {
            r["item_id"]
            for r in conn.execute(
                "SELECT item_id FROM ledger_tombstones WHERE company_id = ? AND kind = 'entry'",
                (company_id,),
            ).fetchall()
        }
        for e in entries:
            entry_id = str(e["id"])
            if entry_id in dead_entries:
                continue
            conn.execute(
                """
                INSERT INTO ledger_entries (
                    id, company_id, kind, amount, method, description, category,
                    date, future, due_date, installments, reconciled_acquirer, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)
                ON CONFLICT(company_id, id) DO UPDATE SET
                    kind = excluded.kind, amount = excluded.amount, method = excluded.method,
                    description = excluded.description, category = excluded.category,
                    date = excluded.date, future = excluded.future, due_date = excluded.due_date,
                    installments = excluded.installments
                WHERE ledger_entries.reconciled_acquirer = 0
                """,
                (
                    entry_id,
                    company_id,
                    "out" if e.get("kind") == "out" else "in",
                    float(e.get("amount") or 0.0),
                    str(e.get("method") or "Pix"),
                    str(e.get("description") or ""),
                    str(e.get("category") or "Geral"),
                    str(e.get("date"))[:10],
                    1 if e.get("future") else 0,
                    (str(e["dueDate"])[:10] if e.get("dueDate") else None),
                    max(1, int(e.get("installments") or 1)),
                    _entry_created_at(entry_id, now_s),
                ),
            )

        def paid_state(payable_id: str) -> tuple:
            row = conn.execute(
                "SELECT marked_at FROM paid_records WHERE company_id = ? AND payable_id = ?",
                (company_id, payable_id),
            ).fetchone()
            tomb = conn.execute(
                "SELECT deleted_at FROM ledger_tombstones WHERE company_id = ? AND kind = 'paid' AND item_id = ?",
                (company_id, payable_id),
            ).fetchone()
            return (
                int(row["marked_at"]) if row else None,
                int(tomb["deleted_at"]) if tomb else None,
            )

        # Cada conta aparece em `unpaid` ou em `paid` neste pedido, nunca nos dois (o app anula o
        # "desfazer" pendente quando a conta é marcada como paga de novo antes do envio).
        for u in unpaid:
            payable_id = str(u["payableId"])
            conn.execute(
                "DELETE FROM paid_records WHERE company_id = ? AND payable_id = ?",
                (company_id, payable_id),
            )
            conn.execute(
                """
                INSERT INTO ledger_tombstones (company_id, kind, item_id, deleted_at)
                VALUES (?, 'paid', ?, ?)
                ON CONFLICT(company_id, kind, item_id) DO UPDATE SET
                    deleted_at = MAX(deleted_at, excluded.deleted_at)
                """,
                (company_id, payable_id, stamp),
            )
        for p in paid:
            payable_id = str(p["payableId"])
            marked_at, deleted_at = paid_state(payable_id)
            # Baixa já conhecida pelo servidor: nada muda (reenvio do mesmo estado a cada mescla).
            if marked_at is not None:
                continue
            # Desfeita em outro aparelho depois de este ter enviado a baixa pela última vez:
            # o reenvio não a ressuscita; só uma baixa feita agora (`newly_paid_ids`) volta a valer.
            if deleted_at is not None and payable_id not in fresh_paid:
                continue
            conn.execute(
                """
                INSERT INTO paid_records (company_id, payable_id, paid_date, marked_at)
                VALUES (?, ?, ?, ?)
                ON CONFLICT(company_id, payable_id) DO UPDATE SET
                    paid_date = excluded.paid_date, marked_at = excluded.marked_at
                """,
                (company_id, payable_id, str(p.get("paidDate"))[:10], stamp),
            )
            if deleted_at is not None:
                conn.execute(
                    "DELETE FROM ledger_tombstones WHERE company_id = ? AND kind = 'paid' AND item_id = ?",
                    (company_id, payable_id),
                )
    conn.close()
    return get_company_state(company_id, user_id, db_path=db_path)


def upsert_history_daily(
    company_id: str,
    daily_rows: List[Dict[str, Any]],
    db_path: Optional[str] = None,
    replace: bool = False,
) -> int:
    """
    Persiste agregados diários de entradas/saídas importados (.OFX/.CSV) sem duplicar ledger_entries.
    Com `replace=True` o conjunto enviado substitui o histórico anterior da empresa (o app manda
    sempre a última importação inteira).
    """
    if not daily_rows and not replace:
        return 0
    conn = get_connection(db_path)
    count = 0
    with conn:
        if replace:
            conn.execute("DELETE FROM history_daily WHERE company_id = ?", (company_id,))
        for row in daily_rows:
            day_date = str(row.get("date") or "").strip()[:10]
            if not day_date:
                continue
            inflow = float(row.get("inflow") or 0.0)
            outflow = float(row.get("outflow") or 0.0)
            net_flow = float(row.get("netFlow", inflow - outflow))
            conn.execute(
                """
                INSERT INTO history_daily (company_id, day_date, inflow, outflow, net_flow)
                VALUES (?, ?, ?, ?, ?)
                ON CONFLICT(company_id, day_date) DO UPDATE SET
                    inflow = excluded.inflow,
                    outflow = excluded.outflow,
                    net_flow = excluded.net_flow
                """,
                (company_id, day_date, inflow, outflow, net_flow),
            )
            count += 1
    conn.close()
    return count


def get_history_daily(company_id: str, db_path: Optional[str] = None) -> List[Dict[str, Any]]:
    conn = get_connection(db_path)
    rows = conn.execute(
        "SELECT day_date, inflow, outflow, net_flow FROM history_daily WHERE company_id = ? ORDER BY day_date ASC",
        (company_id,),
    ).fetchall()
    conn.close()
    return [
        {
            "date": r["day_date"],
            "inflow": r["inflow"],
            "outflow": r["outflow"],
            "netFlow": r["net_flow"],
        }
        for r in rows
    ]


def segment_outcome_stats(
    segment: Optional[str] = None,
    db_path: Optional[str] = None,
) -> Dict[str, Any]:
    """
    Calcula estatísticas agregadas e anonimizadas (Zero-PII) da tabela `action_outcomes`
    por opção de ação e segmento, alimentando o RAG Setorial do Copiloto Híbrido.
    """
    conn = get_connection(db_path)
    if segment:
        rows = conn.execute(
            "SELECT option_id, status, min_balance_before, estimated_effect, realized_balance_d15 FROM action_outcomes WHERE segment = ?",
            (segment,),
        ).fetchall()
    else:
        rows = conn.execute(
            "SELECT option_id, status, min_balance_before, estimated_effect, realized_balance_d15 FROM action_outcomes"
        ).fetchall()
    conn.close()

    by_opt: Dict[str, Dict[str, Any]] = {}
    for r in rows:
        oid = str(r["option_id"])
        bucket = by_opt.setdefault(
            oid,
            {
                "optionId": oid,
                "totalCommitted": 0,
                "measuredCount": 0,
                "successCount": 0,
                "sumEstimated": 0.0,
                "sumRealizedDelta": 0.0,
            },
        )
        bucket["totalCommitted"] += 1
        bucket["sumEstimated"] += float(r["estimated_effect"] or 0.0)
        st = str(r["status"] or "committed")
        if st in ("measured_success", "measured_neutral"):
            bucket["measuredCount"] += 1
            if st == "measured_success":
                bucket["successCount"] += 1
            if r["realized_balance_d15"] is not None:
                bucket["sumRealizedDelta"] += float(r["realized_balance_d15"]) - float(r["min_balance_before"] or 0.0)

    formatted: Dict[str, Dict[str, Any]] = {}
    for oid, b in by_opt.items():
        mc = b["measuredCount"]
        tc = b["totalCommitted"]
        formatted[oid] = {
            "optionId": oid,
            "totalCommitted": tc,
            "measuredCount": mc,
            "successCount": b["successCount"],
            "successRate": round(b["successCount"] / mc, 3) if mc > 0 else None,
            "avgEstimatedEffect": round(b["sumEstimated"] / tc, 2) if tc > 0 else 0.0,
            "avgRealizedDelta": round(b["sumRealizedDelta"] / mc, 2) if mc > 0 else None,
        }

    return {
        "segment": segment or "all",
        "totalRecords": len(rows),
        "byOption": formatted,
    }


def list_all_companies_for_jobs(db_path: Optional[str] = None) -> List[Dict[str, Any]]:
    """Lista empresas e contatos vinculados para execução dos jobs proativos (alertas matinais)."""
    conn = get_connection(db_path)
    rows = conn.execute(
        """
        SELECT c.id AS company_id, c.owner_user_id AS user_id, u.contact AS contact
        FROM companies c
        JOIN users u ON u.id = c.owner_user_id
        ORDER BY c.updated_at DESC
        """
    ).fetchall()
    conn.close()
    return [dict(r) for r in rows]
