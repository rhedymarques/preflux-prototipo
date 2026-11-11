"""
Motor de Retenção Diária e Ciclo de Aprendizado Empírico (Fase 4 do PLANO_MVP.md):
1. Alertas Matinais Proativos via WhatsApp (`run_morning_whatsapp_digest`):
   - Varre empresas ativas, projeta os próximos 15 dias com o motor Walk-Forward + Monte Carlo
   - Detecta risco de vale negativo (`min_15 < 0` ou `P(negativo) >= 35%`)
   - Deduplica envios diários na tabela `alert_log` (`PRIMARY KEY (company_id, alert_date)`)
   - Dispara via gateway WhatsApp Cloud API / Evolution API se `WHATSAPP_API_URL` estiver configurada,
     ou registra em modo `dry_run` auditável localmente.
2. Job de Aferição D+15 do Data Flywheel (`measure_d15_action_outcomes`):
   - Avalia decisões com status `'committed'` tomadas há >= 15 dias cujo saldo bancário foi atualizado
     pós-D+15 (`company.updated_at >= outcome.created_at + 15 dias`), classificando em
     `'measured_success'` ou `'measured_neutral'` para retroalimentar o RAG Setorial.
"""

from __future__ import annotations

import json
import os
import time
import urllib.request
from datetime import date
from typing import Any, Callable, Dict, List, Optional

from .calendar_br import current_reference_date
from .db import (
    get_company_state,
    get_connection,
    list_all_companies_for_jobs,
    segment_outcome_stats,
)
from .engine import generate_mvp_forecast

WhatsappTransport = Callable[[str, bytes, Dict[str, str], float], bytes]


def _default_whatsapp_transport(
    url: str,
    body_bytes: bytes,
    headers: Dict[str, str],
    timeout: float,
) -> bytes:
    req = urllib.request.Request(url, data=body_bytes, headers=headers, method="POST")
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return resp.read()


def format_morning_whatsapp_alert(
    company_name: str,
    current_balance: float,
    min_15_balance: float,
    min_15_date: str,
    prob_negative: float,
    headline: str,
) -> str:
    min_date_br = "/".join(reversed(min_15_date.split("-")[1:]))
    prob_pct = round(prob_negative * 100)
    return (
        f"☀️ *Bom dia, {company_name}! Resumo Preflux*\n"
        f"• Saldo hoje: R$ {current_balance:,.0f}\n"
        f"• Menor saldo nos próximos 15 dias: *R$ {min_15_balance:,.0f}* em *{min_date_br}* "
        f"(risco de negativo: {prob_pct}%)\n"
        f"💡 *Ação recomendada hoje:* {headline}"
    )


def run_morning_whatsapp_digest(
    db_path: Optional[str] = None,
    base_date: Optional[date] = None,
    transport: Optional[WhatsappTransport] = None,
) -> Dict[str, Any]:
    """
    Executa a varredura matinal de alertas de caixa para os próximos 15 dias,
    com deduplicação diária na tabela `alert_log`.
    """
    ref_date = base_date or current_reference_date()
    alert_date_iso = ref_date.isoformat()
    companies = list_all_companies_for_jobs(db_path=db_path)

    api_url = os.environ.get("WHATSAPP_API_URL", "").strip()
    api_token = os.environ.get("WHATSAPP_API_TOKEN", "").strip()
    http_fn = transport or _default_whatsapp_transport

    conn = get_connection(db_path)
    sent_alerts: List[Dict[str, Any]] = []
    skipped_dedup = 0
    healthy_skipped = 0

    for item in companies:
        comp_id = item["company_id"]
        user_id = item["user_id"]
        contact = item["contact"]

        existing = conn.execute(
            "SELECT 1 FROM alert_log WHERE company_id = ? AND alert_date = ?",
            (comp_id, alert_date_iso),
        ).fetchone()
        if existing:
            skipped_dedup += 1
            continue

        state = get_company_state(comp_id, user_id, db_path=db_path)
        if not state:
            continue

        rag = segment_outcome_stats(state.get("segment"), db_path=db_path)
        forecast_bundle = generate_mvp_forecast(state, base_date=ref_date, rag_stats=rag)
        points_15 = forecast_bundle["forecast"][:15]
        min_15 = min(points_15, key=lambda p: p["central"])
        prob_neg = float(forecast_bundle["monteCarlo"]["probNegativeAtMin"])

        if min_15["central"] >= 0 and prob_neg < 0.35:
            healthy_skipped += 1
            continue

        msg = format_morning_whatsapp_alert(
            company_name=state["name"],
            current_balance=float(forecast_bundle["summary"]["currentBalance"]),
            min_15_balance=float(min_15["central"]),
            min_15_date=str(min_15["date"]),
            prob_negative=prob_neg,
            headline=str(forecast_bundle["recommendations"]["headline"]),
        )

        dispatch_status = "dry_run"
        if api_url:
            headers = {"Content-Type": "application/json"}
            if api_token:
                headers["Authorization"] = f"Bearer {api_token}"
            payload = json.dumps({"to": contact, "message": msg}).encode("utf-8")
            try:
                http_fn(api_url, payload, headers, 3.0)
                dispatch_status = "sent"
            except Exception:
                dispatch_status = "failed_fallback_logged"

        with conn:
            conn.execute(
                """
                INSERT INTO alert_log (
                    company_id, alert_date, min_date, min_balance, channel, status, created_at
                ) VALUES (?, ?, ?, ?, 'whatsapp', ?, ?)
                """,
                (
                    comp_id,
                    alert_date_iso,
                    str(min_15["date"]),
                    float(min_15["central"]),
                    dispatch_status,
                    int(time.time()),
                ),
            )

        sent_alerts.append(
            {
                "companyId": comp_id,
                "companyName": state["name"],
                "contact": contact,
                "minDate15d": str(min_15["date"]),
                "minBalance15d": round(float(min_15["central"]), 2),
                "probNegativeAtMin": prob_neg,
                "status": dispatch_status,
                "message": msg,
            }
        )

    conn.close()
    return {
        "ok": True,
        "alertDate": alert_date_iso,
        "companiesChecked": len(companies),
        "alertsTriggered": len(sent_alerts),
        "skippedAlreadySentToday": skipped_dedup,
        "skippedHealthyCash": healthy_skipped,
        "alerts": sent_alerts,
    }


def measure_d15_action_outcomes(
    db_path: Optional[str] = None,
    now_ts: Optional[int] = None,
    horizon_days: int = 15,
) -> Dict[str, Any]:
    """
    Job de aferição empírica D+15 do Data Flywheel:
    Avalia registros `'committed'` em `action_outcomes` criados há pelo menos `horizon_days` dias.
    Exige que a empresa tenha atualizado seu saldo (`companies.updated_at >= outcome.created_at + 15d`)
    para não medir falso sucesso sobre saldo estático antigo.
    """
    eval_ts = int(now_ts if now_ts is not None else time.time())
    min_age_seconds = horizon_days * 86400
    cutoff_created = eval_ts - min_age_seconds

    conn = get_connection(db_path)
    rows = conn.execute(
        """
        SELECT
            o.id,
            o.company_id,
            o.segment,
            o.option_id,
            o.min_balance_before,
            o.estimated_effect,
            o.created_at,
            c.initial_balance AS current_company_balance,
            c.updated_at AS company_updated_at
        FROM action_outcomes o
        JOIN companies c ON c.id = o.company_id
        WHERE o.status = 'committed' AND o.created_at <= ?
        """,
        (cutoff_created,),
    ).fetchall()

    measured_success = 0
    measured_neutral = 0
    skipped_stale = 0
    details: List[Dict[str, Any]] = []

    with conn:
        for r in rows:
            created_at = int(r["created_at"])
            comp_updated = int(r["company_updated_at"])
            if comp_updated < created_at + min_age_seconds:
                skipped_stale += 1
                continue

            realized = float(r["current_company_balance"])
            before = float(r["min_balance_before"])
            est = float(r["estimated_effect"])
            delta = realized - before

            is_success = realized >= 0.0 or (est > 0.0 and delta >= 0.5 * est)
            new_status = "measured_success" if is_success else "measured_neutral"
            if is_success:
                measured_success += 1
            else:
                measured_neutral += 1

            conn.execute(
                """
                UPDATE action_outcomes
                SET realized_balance_d15 = ?, status = ?
                WHERE id = ?
                """,
                (realized, new_status, r["id"]),
            )
            details.append(
                {
                    "outcomeId": r["id"],
                    "companyId": r["company_id"],
                    "optionId": r["option_id"],
                    "minBalanceBefore": before,
                    "realizedBalanceD15": realized,
                    "status": new_status,
                }
            )

    conn.close()
    return {
        "ok": True,
        "evaluatedAt": eval_ts,
        "candidatesFound": len(rows),
        "measuredSuccess": measured_success,
        "measuredNeutral": measured_neutral,
        "skippedAwaitingFreshStatement": skipped_stale,
        "details": details,
    }
