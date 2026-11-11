"""
Motor Analítico e Orquestrador de Decisão do MVP Preflux (Fases 1, 2 e Ponte de IA/Data Flywheel).
Implementa:
1. Previsão de 60 dias com deslocamento de vencimentos e liquidações pelo Calendário Bancário FEBRABAN.
2. Pipeline de Maturidade Progressiva (Cold-Start Estágios 0, 1 e 2) calibrando a largura do IC 95%.
3. Trava de Segurança de Cobertura ('sales_only' vs. 'full_cash').
4. Diagnóstico de Causa-Raiz ('timing', 'margem', 'saudavel', 'historico') e Travas de Margem.
5. Orquestrador Híbrido de Sugestões (Motor Determinístico + Hook pronto para Gemini/OpenAI + RAG de Action Outcomes).
"""

from __future__ import annotations

import json
from datetime import date, timedelta
from pathlib import Path
from typing import Any, Dict, List, Optional

from .ai_client import (
    HttpTransport,
    build_zero_pii_prompt_payload,
    call_external_llm_copilot,
    get_allowed_options,
    select_best_option_with_rag,
)
from .calendar_br import next_business_day, nth_business_day
from .forecasting import fit_and_simulate_forecast


_PRIORS_PATH = Path(__file__).resolve().parent.parent / "shared" / "segment_priors.json"
_PRIORS_FILE: Dict[str, Any] = json.loads(_PRIORS_PATH.read_text(encoding="utf-8"))
DAYS_PER_MONTH: float = float(_PRIORS_FILE["daysPerMonth"])
MONDAY_FACTOR: float = float(_PRIORS_FILE["mondayFactor"])

# Premissas por segmento — fonte única em shared/segment_priors.json, a mesma lida pelo frontend
# (src/lib/segmentPriors.ts), para que a série local e o motor do servidor partam dos mesmos números.
SEGMENT_PRIORS: Dict[str, Dict[str, Any]] = {
    name: {
        "template_id": cfg["templateId"],
        "weekend_boost": float(cfg["weekendBoost"]),
        "card_share": float(cfg["cardShare"]),
        "gross_margin": float(cfg["grossMargin"]),
        "typical_net_margin": float(cfg["typicalNetMargin"]),
        "sigma_ratio": float(cfg["sigmaRatio"]),
    }
    for name, cfg in _PRIORS_FILE["segments"].items()
}


def resolve_cost_structure(
    monthly_sales: float, prior: Dict[str, Any], total_monthly_bills: float
) -> Dict[str, float]:
    """
    Converte faturamento mensal + contas fixas informadas em bases diárias coerentes:
    - vendas: a soma esperada de 30,4 dias é igual ao faturamento informado (a sazonalidade semanal
      redistribui as vendas entre os dias, sem inflar o total do mês);
    - custo variável: (1 - margem bruta) das vendas;
    - despesas fixas não informadas: o segmento tem uma despesa fixa típica (margem bruta menos a
      sobra típica). O que o lojista cadastra como conta substitui essa estimativa e passa a cair
      na data de vencimento; só o que falta para o típico continua diluído por dia. Assim não há
      dupla contagem e cadastrar uma conta nunca muda o total de custos de forma abrupta.
    """
    avg_season = (2.0 * prior["weekend_boost"] + MONDAY_FACTOR + 4.0) / 7.0
    daily_sales = monthly_sales / DAYS_PER_MONTH / avg_season
    variable_daily = monthly_sales * (1.0 - prior["gross_margin"]) / DAYS_PER_MONTH
    typical_overhead = monthly_sales * max(0.0, prior["gross_margin"] - prior["typical_net_margin"])
    unlisted_overhead = max(0.0, typical_overhead - max(0.0, total_monthly_bills))
    return {
        "dailySales": daily_sales,
        "variableDailyCost": variable_daily,
        "unlistedOverheadDaily": unlisted_overhead / DAYS_PER_MONTH,
        "dailyCost": variable_daily + unlisted_overhead / DAYS_PER_MONTH,
        "typicalMonthlyOverhead": typical_overhead,
    }


def resolve_cold_start_stage(history_days: int, tenure: str) -> Dict[str, Any]:
    """Classifica o estágio de maturidade do modelo preditivo conforme o volume de histórico."""
    days = max(0, int(history_days or 0))
    if tenure == "Menos de 6 meses" and days < 30:
        days = min(days, 14)

    if days <= 14:
        return {
            "stage": "stage_0_cold_start",
            "label": "Estágio 0 · Cold-Start Setorial",
            "historyDays": days,
            "dispersionMultiplier": 1.45,
            "description": "Pouco histórico próprio (0–14 dias). Utiliza curva sazonal do ramo + incerteza ampliada (+45%).",
        }
    if days < 90:
        return {
            "stage": "stage_1_warmup",
            "label": "Estágio 1 · Híbrido (Setorial + Extrato)",
            "historyDays": days,
            "dispersionMultiplier": 1.12,
            "description": f"Histórico em aquecimento ({days} dias). Combina padrão do setor com sazonalidade semanal observada.",
        }
    return {
        "stage": "stage_2_mature",
        "label": "Estágio 2 · Modelo Individual Calibrado",
        "historyDays": days,
        "dispersionMultiplier": 0.90,
        "description": f"Histórico consolidado ({days}+ dias). Intervalo de 95% calibrado nos resíduos empíricos do CNPJ.",
    }


def generate_mvp_forecast(
    company_state: Dict[str, Any],
    base_date: Optional[date] = None,
    rag_stats: Optional[Dict[str, Any]] = None,
    llm_transport: Optional[HttpTransport] = None,
) -> Dict[str, Any]:
    """
    Executa a projeção de 60 dias aplicando:
    - Calendário Bancário FEBRABAN (deslocamento de vencimentos e liquidação de cartões);
    - Treinamento Walk-Forward (RandomForest / Bagged Ensemble) + 2.000 trajetórias de Monte Carlo;
    - Conciliação de lançamentos manuais/importados, estágios de Cold-Start e diagnóstico;
    - Orquestrador Híbrido de Sugestões (Gemini/OpenAI Zero-PII + RAG setorial + fallback determinístico).
    """
    start_dt = base_date or date(2026, 9, 15)
    segment = company_state.get("segment") or "Bar e restaurante"
    prior = SEGMENT_PRIORS.get(segment, SEGMENT_PRIORS["Bar e restaurante"])

    monthly_sales = max(1000.0, float(company_state.get("monthlySales") or 50000.0))
    initial_balance = float(company_state.get("initialBalance") or 0.0)
    encumbered_pct = min(90.0, max(0.0, float(company_state.get("encumberedReceivablesPct") or 0.0)))
    free_receivables_factor = 1.0 - (encumbered_pct / 100.0) * prior["card_share"]

    bills: List[Dict[str, Any]] = company_state.get("bills") or []
    entries: List[Dict[str, Any]] = company_state.get("entries") or []
    paid_records: List[Dict[str, Any]] = company_state.get("paid") or []
    paid_ids = {p.get("payableId") for p in paid_records}

    coverage_mode = "full_cash" if len(bills) > 0 else "sales_only"
    cold_start = resolve_cold_start_stage(
        int(company_state.get("historyDays") or 14),
        str(company_state.get("tenure") or "Mais de 2 anos"),
    )

    total_monthly_bills = sum(max(0.0, float(b.get("amount") or 0.0)) for b in bills)
    costs = resolve_cost_structure(monthly_sales, prior, total_monthly_bills)
    daily_sales_base = costs["dailySales"] * free_receivables_factor
    # No modo "somente vendas" as despesas fixas ainda não foram informadas: a curva usa a despesa
    # típica do segmento (em vez de custo zero) e as conclusões seguem travadas pelo diagnóstico.
    daily_cost_base = costs["dailyCost"]
    sigma_base = monthly_sales * prior["sigma_ratio"] * cold_start["dispersionMultiplier"]

    # Pré-calcula deslocamento de boletos recorrentes para dias úteis FEBRABAN em cada mês da janela
    scheduled_by_date: Dict[str, List[Dict[str, Any]]] = {}
    months_in_horizon = {(start_dt + timedelta(days=i)).replace(day=1) for i in range(65)}
    for m_start in months_in_horizon:
        y, m = m_start.year, m_start.month
        fifth_bday = nth_business_day(y, m, 5)
        for idx, b in enumerate(bills):
            b_id = str(b.get("id") or f"bill-{idx}")
            if b_id in paid_ids:
                continue
            amt = float(b.get("amount") or 0.0)
            if amt <= 0:
                continue
            label = str(b.get("label") or "Conta fixa")
            if "5º dia" in label.lower() or "quinto dia" in label.lower():
                raw_due = fifth_bday
            else:
                day_num = min(28, max(1, int(b.get("day") or 10)))
                raw_due = date(y, m, day_num)
            effective_due = next_business_day(raw_due)
            iso_due = effective_due.isoformat()
            scheduled_by_date.setdefault(iso_due, []).append(
                {
                    "id": b_id,
                    "label": label,
                    "amount": amt,
                    "originalDate": raw_due.isoformat(),
                    "shiftedByHolidayOrWeekend": effective_due != raw_due,
                }
            )

    # Mapeia lançamentos manuais/importados evitando dupla contagem de liquidação de maquininha
    manual_by_date: Dict[str, float] = {}
    immediate_delta = 0.0
    start_iso = start_dt.isoformat()
    for e in entries:
        if e.get("reconciledAcquirer"):
            # Liquidação de maquininha no extrato OFX já compõe o saldo bancário atual; não duplica previsão
            continue
        amt = float(e.get("amount") or 0.0)
        if amt <= 0:
            continue
        kind = e.get("kind", "in")
        sign = 1.0 if kind == "in" else -1.0
        target_date_str = str(e.get("dueDate") or e.get("date") or start_iso)
        try:
            y, m, d = [int(x) for x in target_date_str[:10].split("-")]
            eff_dt = next_business_day(date(y, m, d))
            eff_iso = eff_dt.isoformat()
        except Exception:
            eff_iso = start_iso

        if eff_iso <= start_iso and not e.get("future"):
            immediate_delta += sign * amt
        else:
            manual_by_date[eff_iso] = manual_by_date.get(eff_iso, 0.0) + sign * amt

    sim_bundle = fit_and_simulate_forecast(
        company_state=company_state,
        start_dt=start_dt,
        prior=prior,
        daily_sales_base=daily_sales_base,
        daily_cost_base=daily_cost_base,
        sigma_base=sigma_base,
        cold_start=cold_start,
        initial_balance_effective=initial_balance + immediate_delta,
        scheduled_by_date=scheduled_by_date,
        manual_by_date=manual_by_date,
        n_paths=2000,
    )

    points = sim_bundle["points"]
    min_pt = min(points, key=lambda p: p["central"])
    end_pt = points[-1]
    neg_days = sum(1 for p in points if p["central"] < 0)

    # Diagnóstico de Causa-Raiz e Travas Determinísticas
    structural_outflow = total_monthly_bills + (daily_cost_base * DAYS_PER_MONTH)

    if coverage_mode == "sales_only":
        diagnosis = {
            "cause": "historico",
            "badge": "Modo parcial · Somente vendas (faltam contas fixas)",
            "detail": "Você importou entradas, mas ainda não cadastrou compromissos fixos (aluguel, folha, DAS, fornecedores). Conclusões sobre insolvência ou tomada de crédito estão travadas por segurança.",
            "marginLocked": True,
        }
    elif prior["gross_margin"] <= 0.28 or structural_outflow > monthly_sales * 0.96:
        diagnosis = {
            "cause": "margem",
            "badge": "Pressão de margem e saídas concentradas",
            "detail": "As saídas operacionais consomem quase toda a margem bruta. Promover descontos agressivos ou contratar crédito caro agravaria o caixa no mês seguinte.",
            "marginLocked": True,
        }
    elif min_pt["central"] < 0 and end_pt["central"] > 0:
        diagnosis = {
            "cause": "timing",
            "badge": "Descasamento de prazo (timing)",
            "detail": f"O negócio é viável no fim de 60 dias (R$ {end_pt['central']:,.0f}), mas os boletos vencem antes da compensação dos cartões perto de {min_pt['date']}.",
            "marginLocked": False,
        }
    elif min_pt["central"] < 0:
        diagnosis = {
            "cause": "timing",
            "badge": "Aperto de liquidez na janela de boletos",
            "detail": f"Concentração de vencimentos leva o saldo previsto para R$ {min_pt['central']:,.0f} em {min_pt['date']}.",
            "marginLocked": False,
        }
    else:
        diagnosis = {
            "cause": "saudavel",
            "badge": "Caixa saudável no horizonte de 60 dias",
            "detail": "As entradas cobrem os compromissos previstos com folga no caminho central.",
            "marginLocked": False,
        }

    recommendations = build_ai_or_deterministic_recommendations(
        company_state=company_state,
        min_point=min_pt,
        end_point=end_pt,
        diagnosis=diagnosis,
        rag_stats=rag_stats,
        llm_transport=llm_transport,
    )

    return {
        "coverageMode": coverage_mode,
        "coldStart": cold_start,
        "diagnosis": diagnosis,
        "model": sim_bundle["model"],
        "monteCarlo": sim_bundle["monteCarlo"],
        "summary": {
            "currentBalance": points[0]["central"],
            "minBalance": min_pt["central"],
            "minDate": min_pt["date"],
            "endBalance60d": end_pt["central"],
            "negativeDays": neg_days,
            "probNegativeAtMin": sim_bundle["monteCarlo"]["probNegativeAtMin"],
            "probAnyNegative": sim_bundle["monteCarlo"]["probAnyNegative"],
        },
        "recommendations": recommendations,
        "forecast": points,
    }


def build_ai_or_deterministic_recommendations(
    company_state: Dict[str, Any],
    min_point: Dict[str, Any],
    end_point: Dict[str, Any],
    diagnosis: Dict[str, Any],
    rag_stats: Optional[Dict[str, Any]] = None,
    llm_transport: Optional[HttpTransport] = None,
) -> Dict[str, Any]:
    """
    Camada Híbrida de IA & Data Flywheel (Seção 5 do PLANO_MVP.md):
    - Etapa 1: Respeita as travas determinísticas (`marginLocked`, `coverageMode`).
    - Etapa 2: Monta payload Zero-PII (sem razão social/CNPJ) com estatísticas RAG do setor.
      Se `GEMINI_API_KEY` ou `OPENAI_API_KEY` estiver configurada, executa chamada HTTP real (< 3s)
      com validação de JSON Schema e hidrata `{{NEGOCIO}}` localmente; caso contrário (ou se o LLM
      exceder 3s ou violar travas), utiliza o gerador determinístico enriquecido pelo RAG.
    """
    name = str(company_state.get("name") or "seu negócio")
    bills = company_state.get("bills") or []
    largest_bill = max(bills, key=lambda b: float(b.get("amount") or 0.0)) if bills else None
    largest_label = str(largest_bill["label"]) if largest_bill else "Fornecedor principal"
    largest_amt = float(largest_bill["amount"]) if largest_bill else 3500.0
    gap = abs(min(0, int(min_point["central"])))
    min_date_br = "/".join(reversed(str(min_point["date"]).split("-")[1:]))

    outcomes = company_state.get("outcomes") or []
    margin_locked = bool(diagnosis.get("marginLocked"))
    allowed_options = get_allowed_options(margin_locked)

    zero_pii_payload = build_zero_pii_prompt_payload(
        company_state=company_state,
        min_point=min_point,
        end_point=end_point,
        diagnosis=diagnosis,
        rag_stats=rag_stats,
    )

    llm_result, provider_mode = call_external_llm_copilot(
        zero_pii_payload=zero_pii_payload,
        business_name=name,
        timeout=3.0,
        transport=llm_transport,
    )

    best_opt_id, best_success_rate = select_best_option_with_rag(
        diagnosis=diagnosis,
        min_balance=float(min_point["central"]),
        rag_stats=rag_stats,
    )

    default_scripts = {
        "fornecedor": (
            f"Olá, equipe de {largest_label}! Tudo bem? Aqui é do {name}. "
            f"Estamos organizando nosso calendário de recebíveis de cartão deste mês e gostaríamos de solicitar "
            f"a prorrogação/divisão do boleto de R$ {largest_amt:,.2f} (vencimento próximo a {min_date_br}) em 2 parcelas "
            f"para casar com a liquidação da nossa maquininha. Podemos confirmar essa condição?"
        ),
        "pixParcelas": (
            f"⚡ Condição especial no {name}: fechando seu pedido hoje no Pix, você garante 5% de desconto imediato! "
            f"Aproveite até sexta-feira."
        ),
        "promocao": (
            f"🔥 Semana de Giro Rápido no {name}: selecionamos itens em estoque pronta-entrega com condição especial "
            f"para pagamento via Pix ou Débito (recebimento D+1)."
        ),
        "antecipar": (
            f"Checklist antes de antecipar: (1) Antecipar apenas R$ {max(1000, gap):,.2f} líquidos para cobrir o dia {min_date_br}; "
            f"(2) Confirmar se a taxa efetiva mensal da maquininha é menor que a multa de 2% + mora dos boletos."
        ),
        "gastos": (
            f"Plano de contenção de 15 dias ({name}): adiar compras não urgentes e renegociar extras até passar o vale do dia {min_date_br}."
        ),
    }

    default_headlines = {
        "fornecedor": f"Renegociar {largest_label} antes de {min_date_br}",
        "pixParcelas": "Incentivar recebimento via Pix nas vendas da semana",
        "promocao": "Campanha pontual de giro rápido no Pix/Débito",
        "antecipar": f"Antecipar apenas R$ {max(1000, gap):,.0f} para cobrir o dia {min_date_br}",
        "gastos": f"Conter saídas não essenciais até {min_date_br}",
    }

    if llm_result:
        recommended_id = llm_result["recommendedOptionId"]
        headline = llm_result["headline"]
        why = llm_result["why"]
        whatsapp_scripts = llm_result["whatsappScripts"]
    else:
        recommended_id = best_opt_id
        headline = default_headlines.get(best_opt_id, default_headlines["fornecedor"])
        why = str(diagnosis.get("detail") or "")
        whatsapp_scripts = default_scripts

    return {
        "engineMode": provider_mode,
        "zeroPiiCompliant": True,
        "marginLocked": margin_locked,
        "allowedOptions": allowed_options,
        "recommendedOptionId": recommended_id,
        "headline": headline,
        "why": why,
        "sectorSuccessRate": best_success_rate,
        "flywheelOutcomesRecorded": len(outcomes),
        "whatsappScripts": whatsapp_scripts,
    }
