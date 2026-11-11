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
import math
import re
import unicodedata
from datetime import date, timedelta
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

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
MONTH_START_DIP_DAYS: int = int(_PRIORS_FILE["monthStartDipDays"])
DELIVERY_PLANS: Dict[str, Dict[str, float]] = dict(_PRIORS_FILE["deliveryPlans"])
DEFAULT_DELIVERY_PLAN: Dict[str, float] = dict(_PRIORS_FILE["defaultDeliveryPlan"])
OVERDUE_LOOKBACK_DAYS: int = int(_PRIORS_FILE["overdueLookbackDays"])
FORECAST_DAYS = 60

# Data de referência dos dados de demonstração. Só vale quando quem chama não informa a data;
# as rotas da API e os jobs agendados passam a data corrente (calendar_br.current_reference_date).
DEMO_REFERENCE_DATE = date(2026, 9, 15)

# Premissas por segmento — fonte única em shared/segment_priors.json, a mesma lida pelo frontend
# (src/lib/segmentPriors.ts), para que a série local e o motor do servidor partam dos mesmos números.
SEGMENT_PRIORS: Dict[str, Dict[str, Any]] = {
    name: {
        "template_id": cfg["templateId"],
        # Peso das vendas por dia da semana, de domingo (0) a sábado (6), e fator do início do mês.
        "weekday": [float(w) for w in cfg["weekday"]],
        "month_start_dip": float(cfg["monthStartDip"]),
        "month_start_dip_days": MONTH_START_DIP_DAYS,
        "card_share": float(cfg["cardShare"]),
        "gross_margin": float(cfg["grossMargin"]),
        "typical_net_margin": float(cfg["typicalNetMargin"]),
        "sigma_ratio": float(cfg["sigmaRatio"]),
    }
    for name, cfg in _PRIORS_FILE["segments"].items()
}


def effective_gross_margin(prior: Dict[str, Any], gross_margin_pct: Optional[float] = None) -> float:
    """Margem bruta efetiva (fração): a informada pelo lojista, se houver, ou a do segmento."""
    if gross_margin_pct is not None and math.isfinite(float(gross_margin_pct)):
        return min(0.95, max(0.02, float(gross_margin_pct) / 100.0))
    return float(prior["gross_margin"])


def resolve_cost_structure(
    monthly_sales: float,
    prior: Dict[str, Any],
    total_monthly_bills: float,
    gross_margin_pct: Optional[float] = None,
    fixed_costs_complete: bool = False,
) -> Dict[str, float]:
    """
    Converte faturamento mensal + contas fixas informadas em bases diárias coerentes:
    - vendas: a soma esperada de 30,4 dias é igual ao faturamento informado (o peso de cada dia da
      semana e o início de mês mais fraco redistribuem as vendas, sem inflar o total do mês);
    - custo variável: (1 - margem bruta) das vendas;
    - despesas fixas não informadas: o segmento tem uma despesa fixa típica (margem bruta menos a
      sobra típica). O que o lojista cadastra como conta substitui essa estimativa e passa a cair
      na data de vencimento; só o que falta para o típico continua diluído por dia. Assim não há
      dupla contagem e cadastrar uma conta nunca muda o total de custos de forma abrupta.
    """
    weekday_avg = sum(prior["weekday"]) / len(prior["weekday"])
    dip_avg = (
        MONTH_START_DIP_DAYS * prior["month_start_dip"] + (DAYS_PER_MONTH - MONTH_START_DIP_DAYS)
    ) / DAYS_PER_MONTH
    daily_sales = monthly_sales / DAYS_PER_MONTH / weekday_avg / dip_avg
    gross_margin = effective_gross_margin(prior, gross_margin_pct)
    variable_daily = monthly_sales * (1.0 - gross_margin) / DAYS_PER_MONTH
    # A despesa fixa típica é própria do segmento e não muda com a margem informada; se o lojista
    # declarou que as contas cadastradas são todas as despesas fixas, nada é estimado além delas.
    typical_overhead = monthly_sales * max(0.0, prior["gross_margin"] - prior["typical_net_margin"])
    unlisted_overhead = (
        0.0 if fixed_costs_complete else max(0.0, typical_overhead - max(0.0, total_monthly_bills))
    )
    return {
        "grossMargin": gross_margin,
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


def payable_slug(text: str) -> str:
    """Mesmo identificador usado pelo frontend (`slug` em src/data/mockData.ts) para contas da agenda."""
    return re.sub(r"[^a-zA-Z0-9]+", "-", unicodedata.normalize("NFD", text)).lower()


def _parse_iso(raw: Any, fallback: date) -> date:
    try:
        return date.fromisoformat(str(raw)[:10])
    except (TypeError, ValueError):
        return fallback


def bill_due_date(bill: Dict[str, Any], year: int, month: int) -> date:
    """
    Dia em que uma conta fixa efetivamente sai do caixa em um mês: o dia cadastrado (ou o 5º dia
    útil, para contas com esse rótulo) deslocado para o próximo dia útil bancário.
    """
    label = str(bill.get("label") or "").lower()
    if "5º dia" in label or "quinto dia" in label:
        return nth_business_day(year, month, 5)
    day_num = min(28, max(1, int(bill.get("day") or 10)))
    return next_business_day(date(year, month, day_num))


def bill_occurrences(bills: List[Dict[str, Any]], first: date, last: date) -> List[Dict[str, Any]]:
    """Ocorrências das contas fixas com saída efetiva entre `first` e `last` (inclusive)."""
    out: List[Dict[str, Any]] = []
    cursor = (first - timedelta(days=10)).replace(day=1)
    while cursor <= last:
        for idx, b in enumerate(bills):
            amt = float(b.get("amount") or 0.0)
            if amt <= 0:
                continue
            due = bill_due_date(b, cursor.year, cursor.month)
            if first <= due <= last:
                label = str(b.get("label") or "Conta fixa")
                out.append(
                    {
                        "id": f"custom-{payable_slug(label)}-{due.isoformat()}",
                        "billId": str(b.get("id") or f"bill-{idx}"),
                        "label": label,
                        "amount": amt,
                        "date": due,
                    }
                )
        cursor = (cursor.replace(day=28) + timedelta(days=4)).replace(day=1)
    return sorted(out, key=lambda o: o["date"])


def entry_arrivals(entry: Dict[str, Any], template_id: str) -> List[Tuple[date, float]]:
    """
    Datas e valores em que um lançamento de fato entra ou sai do caixa — mesma regra de
    `entryArrivals` no frontend: Pix/dinheiro no dia, débito em D+1, crédito à vista em D+30,
    parcelado a cada 30 dias e delivery no prazo do plano, líquido da taxa do app.
    """
    amount = float(entry.get("amount") or 0.0)
    when = _parse_iso(entry.get("date"), DEMO_REFERENCE_DATE)
    if entry.get("kind", "in") == "out":
        return [] if entry.get("future") else [(when, -amount)]
    method = str(entry.get("method") or entry.get("payment") or "Pix")
    if method == "Delivery (app)":
        plan = DELIVERY_PLANS.get(template_id, DEFAULT_DELIVERY_PLAN)
        net = math.floor(amount * (1.0 - float(plan["fee"])) * 100.0 + 0.5) / 100.0
        return [(when + timedelta(days=int(plan["lagDays"])), net)]
    if method.startswith("Crédito parcelado"):
        n = max(2, int(entry.get("installments") or 2))
        parcel = math.floor((amount / n) * 100.0) / 100.0
        return [
            (
                when + timedelta(days=30 * (k + 1)),
                round(amount - parcel * (n - 1), 2) if k == n - 1 else parcel,
            )
            for k in range(n)
        ]
    lag = 1 if method == "Débito" else (30 if method == "Crédito à vista" else 0)
    return [(when + timedelta(days=lag), amount)]


def generate_mvp_forecast(
    company_state: Dict[str, Any],
    base_date: Optional[date] = None,
    rag_stats: Optional[Dict[str, Any]] = None,
    llm_transport: Optional[HttpTransport] = None,
    apply_ledger: bool = True,
) -> Dict[str, Any]:
    """
    Executa a projeção de 60 dias aplicando:
    - Calendário Bancário FEBRABAN (deslocamento de vencimentos e liquidação de cartões);
    - Treinamento Walk-Forward (RandomForest / Bagged Ensemble) + 2.000 trajetórias de Monte Carlo;
    - Conciliação de lançamentos manuais/importados, estágios de Cold-Start e diagnóstico;
    - Orquestrador Híbrido de Sugestões (Gemini/OpenAI Zero-PII + RAG setorial + fallback determinístico).
    """
    start_dt = base_date or DEMO_REFERENCE_DATE
    segment = company_state.get("segment") or "Bar e restaurante"
    prior = SEGMENT_PRIORS.get(segment, SEGMENT_PRIORS["Bar e restaurante"])

    monthly_sales = max(1000.0, float(company_state.get("monthlySales") or 50000.0))
    initial_balance = float(company_state.get("initialBalance") or 0.0)
    encumbered_pct = min(90.0, max(0.0, float(company_state.get("encumberedReceivablesPct") or 0.0)))
    free_receivables_factor = 1.0 - (encumbered_pct / 100.0) * prior["card_share"]

    bills: List[Dict[str, Any]] = company_state.get("bills") or []
    # `apply_ledger=False` devolve a curva-base (sem lançamentos, baixas nem contas vencidas): é o
    # que o app pede, porque ele aplica o próprio caixa por cima com as mesmas regras.
    entries: List[Dict[str, Any]] = (company_state.get("entries") or []) if apply_ledger else []
    paid_records: List[Dict[str, Any]] = (company_state.get("paid") or []) if apply_ledger else []
    paid_by_id: Dict[str, date] = {
        str(p.get("payableId")): _parse_iso(p.get("paidDate"), start_dt) for p in paid_records
    }
    # O saldo informado vale para `balanceDate`: o que aconteceu antes já está nele.
    balance_date = min(start_dt, _parse_iso(company_state.get("balanceDate"), start_dt))

    coverage_mode = "full_cash" if len(bills) > 0 else "sales_only"
    cold_start = resolve_cold_start_stage(
        int(company_state.get("historyDays") or 14),
        str(company_state.get("tenure") or "Mais de 2 anos"),
    )

    total_monthly_bills = sum(max(0.0, float(b.get("amount") or 0.0)) for b in bills)
    raw_margin = company_state.get("grossMarginPct")
    costs = resolve_cost_structure(
        monthly_sales,
        prior,
        total_monthly_bills,
        gross_margin_pct=float(raw_margin) if raw_margin is not None else None,
        fixed_costs_complete=bool(company_state.get("fixedCostsComplete")),
    )
    daily_sales_base = costs["dailySales"] * free_receivables_factor
    # No modo "somente vendas" as despesas fixas ainda não foram informadas: a curva usa a despesa
    # típica do segmento (em vez de custo zero) e as conclusões seguem travadas pelo diagnóstico.
    daily_cost_base = costs["dailyCost"]
    sigma_base = monthly_sales * prior["sigma_ratio"] * cold_start["dispersionMultiplier"]

    horizon_end = start_dt + timedelta(days=FORECAST_DAYS - 1)
    start_iso = start_dt.isoformat()
    scheduled_by_date: Dict[str, List[Dict[str, Any]]] = {}
    manual_by_date: Dict[str, float] = {}
    realized_delta = 0.0  # já entrou ou saiu de fato: altera o saldo de hoje
    assumed_today = 0.0  # ainda não aconteceu, mas a previsão considera que sai hoje

    def add_event(when: date, amount: float, actual: bool) -> None:
        nonlocal realized_delta, assumed_today
        if when <= start_dt:
            if actual:
                realized_delta += amount
            else:
                assumed_today += amount
        elif when <= horizon_end:
            iso = when.isoformat()
            manual_by_date[iso] = manual_by_date.get(iso, 0.0) + amount

    # Contas fixas: as futuras saem no vencimento efetivo; as vencidas desde a data do saldo e
    # ainda não baixadas saem "hoje" (mesma convenção do Caixa do app). Uma baixa registrada
    # troca a saída prevista pela saída real na data do pagamento.
    overdue_from = max(balance_date, start_dt - timedelta(days=OVERDUE_LOOKBACK_DAYS))
    first_occurrence = overdue_from if (apply_ledger and balance_date < start_dt) else start_dt
    overdue_bills: List[Dict[str, Any]] = []
    for occ in bill_occurrences(bills, first_occurrence, horizon_end):
        paid_on = paid_by_id.get(occ["id"])
        if paid_on is not None:
            if paid_on >= balance_date:
                add_event(paid_on, -occ["amount"], actual=True)
            continue
        item = {
            "id": occ["id"],
            "label": occ["label"],
            "amount": occ["amount"],
            "originalDate": occ["date"].isoformat(),
            "overdue": occ["date"] < start_dt,
        }
        if occ["date"] < start_dt:
            overdue_bills.append(item)
            add_event(start_dt, -occ["amount"], actual=False)
        else:
            scheduled_by_date.setdefault(occ["date"].isoformat(), []).append(item)

    # Lançamentos manuais/importados, com o prazo de cada forma de pagamento.
    for e in entries:
        if e.get("reconciledAcquirer"):
            # Liquidação de maquininha no extrato OFX já compõe o saldo bancário atual; não duplica previsão
            continue
        amt = float(e.get("amount") or 0.0)
        if amt <= 0:
            continue
        if e.get("kind", "in") == "out" and e.get("future") and e.get("dueDate"):
            # Conta a pagar cadastrada à mão: sai no vencimento (ou hoje, se já venceu) até ser baixada.
            paid_on = paid_by_id.get(str(e.get("id")))
            if paid_on is None:
                add_event(max(_parse_iso(e.get("dueDate"), start_dt), start_dt), -amt, actual=False)
            elif paid_on >= balance_date:
                add_event(paid_on, -amt, actual=True)
            continue
        for when, value in entry_arrivals(e, prior["template_id"]):
            if when >= balance_date:
                add_event(when, value, actual=True)

    sim_bundle = fit_and_simulate_forecast(
        company_state=company_state,
        start_dt=start_dt,
        prior=prior,
        daily_sales_base=daily_sales_base,
        daily_cost_base=daily_cost_base,
        sigma_base=sigma_base,
        cold_start=cold_start,
        initial_balance_effective=initial_balance + realized_delta + assumed_today,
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
    elif costs["grossMargin"] <= 0.28 or structural_outflow > monthly_sales * 0.96:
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
            "currentBalance": round(initial_balance + realized_delta, 2),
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
