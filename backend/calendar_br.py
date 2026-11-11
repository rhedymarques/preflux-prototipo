"""
Calendário Bancário Brasileiro (FEBRABAN) e Templates de Obrigações Fiscais (MEI / Simples Nacional).
Desloca vencimentos de boletos e liquidações de recebíveis (D+1, D+7, D+30) que caem em fins de semana
ou feriados nacionais para o próximo dia útil bancário, e calcula o 5º dia útil do mês.
"""

from __future__ import annotations

import os
from datetime import date, datetime, timedelta, timezone
from typing import Dict, List, TypedDict


# Feriados nacionais fixos (mês, dia)
FIXED_HOLIDAYS = {
    (1, 1),    # Confraternização Universal
    (4, 21),   # Tiradentes
    (5, 1),    # Dia do Trabalhador
    (9, 7),    # Independência do Brasil
    (10, 12),  # Nossa Senhora Aparecida
    (11, 2),   # Finados
    (11, 15),  # Proclamação da República
    (11, 20),  # Dia Nacional de Zumbi e da Consciência Negra
    (12, 25),  # Natal
}

def easter_sunday(year: int) -> date:
    """Domingo de Páscoa pelo algoritmo gregoriano anônimo (Meeus/Jones/Butcher)."""
    a = year % 19
    b, c = divmod(year, 100)
    d, e = divmod(b, 4)
    f = (b + 8) // 25
    g = (b - f + 1) // 3
    h = (19 * a + b - d - g + 15) % 30
    i, k = divmod(c, 4)
    l = (32 + 2 * e + 2 * i - h - k) % 7
    m = (a + 11 * h + 22 * l) // 451
    month, day = divmod(h + l - 7 * m + 114, 31)
    return date(year, month, day + 1)


_MOVABLE_CACHE: Dict[int, frozenset] = {}


def movable_holidays(year: int) -> frozenset:
    """
    Feriados bancários móveis FEBRABAN de um ano, derivados da Páscoa: segunda e terça de
    Carnaval (48 e 47 dias antes), Sexta-Feira Santa (2 dias antes) e Corpus Christi (60 dias depois).
    Calculados para qualquer ano, em vez de uma tabela com validade.
    """
    cached = _MOVABLE_CACHE.get(year)
    if cached is None:
        easter = easter_sunday(year)
        cached = frozenset(
            {
                easter - timedelta(days=48),
                easter - timedelta(days=47),
                easter - timedelta(days=2),
                easter + timedelta(days=60),
            }
        )
        _MOVABLE_CACHE[year] = cached
    return cached


def current_reference_date() -> date:
    """
    Data que o servidor trata como "hoje": o dia corrente no fuso de Brasília. A variável de
    ambiente PREFLUX_REFERENCE_DATE (YYYY-MM-DD) fixa a data, para demonstrações e testes reprodutíveis.
    """
    raw = os.environ.get("PREFLUX_REFERENCE_DATE", "").strip()
    if raw:
        try:
            return date.fromisoformat(raw[:10])
        except ValueError:
            pass
    try:
        from zoneinfo import ZoneInfo

        return datetime.now(ZoneInfo("America/Sao_Paulo")).date()
    except Exception:
        # Sem base de fusos instalada: Brasília é UTC-3 o ano todo (sem horário de verão desde 2019).
        return (datetime.now(timezone.utc) - timedelta(hours=3)).date()


def is_holiday(d: date) -> bool:
    """Retorna True se a data for feriado nacional fixo ou móvel FEBRABAN."""
    if (d.month, d.day) in FIXED_HOLIDAYS:
        return True
    return d in movable_holidays(d.year)


def is_business_day(d: date) -> bool:
    """Retorna True se for dia útil bancário (segunda a sexta, exceto feriados)."""
    if d.weekday() >= 5:  # 5 = Sábado, 6 = Domingo
        return False
    return not is_holiday(d)


def next_business_day(d: date) -> date:
    """
    Se a data cair em sábado, domingo ou feriado bancário, avança para o próximo dia útil.
    Captura o 'efeito segunda-feira' no fluxo de caixa.
    """
    curr = d
    while not is_business_day(curr):
        curr += timedelta(days=1)
    return curr


def add_business_days(d: date, num_days: int) -> date:
    """Soma `num_days` dias úteis bancários a partir de `d`."""
    curr = d
    remaining = max(0, num_days)
    while remaining > 0:
        curr += timedelta(days=1)
        if is_business_day(curr):
            remaining -= 1
    return next_business_day(curr)


def nth_business_day(year: int, month: int, n: int = 5) -> date:
    """
    Retorna o n-ésimo dia útil bancário do mês (ex.: 5º dia útil para pagamento de folha).
    Observação trabalhista/bancária: contamos de segunda a sexta-feira exceto feriados.
    """
    curr = date(year, month, 1)
    count = 0
    while True:
        if is_business_day(curr):
            count += 1
            if count == n:
                return curr
        curr += timedelta(days=1)


class BillTemplateItem(TypedDict):
    id: str
    label: str
    day: int
    default_pct_of_sales: float
    min_amount: float
    category: str
    description: str


BRAZIL_BILL_TEMPLATES: Dict[str, List[BillTemplateItem]] = {
    "MEI": [
        {
            "id": "das-mei",
            "label": "Guia DAS-MEI",
            "day": 20,
            "default_pct_of_sales": 0.0,
            "min_amount": 81.0,
            "category": "Impostos",
            "description": "Documento de Arrecadação do Simples Nacional para MEI (vence dia 20).",
        },
        {
            "id": "aluguel-comercial",
            "label": "Aluguel comercial",
            "day": 5,
            "default_pct_of_sales": 0.08,
            "min_amount": 1500.0,
            "category": "Ocupação",
            "description": "Locação e condomínio do ponto comercial.",
        },
        {
            "id": "reposicao-fornecedor",
            "label": "Fornecedor principal (insumos)",
            "day": 10,
            "default_pct_of_sales": 0.22,
            "min_amount": 1800.0,
            "category": "Fornecedor",
            "description": "Boleto quinzenal/mensal de reposição de mercadorias.",
        },
        {
            "id": "energia-internet",
            "label": "Energia elétrica, água e internet",
            "day": 15,
            "default_pct_of_sales": 0.03,
            "min_amount": 450.0,
            "category": "Utilidades",
            "description": "Contas de consumo essencial do estabelecimento.",
        },
    ],
    "Simples Nacional": [
        {
            "id": "folha-quinto-dia",
            "label": "Folha de pagamento (5º dia útil)",
            "day": 7,
            "default_pct_of_sales": 0.14,
            "min_amount": 4200.0,
            "category": "Folha",
            "description": "Salários e pró-labore concentrados no 5º dia útil do mês.",
        },
        {
            "id": "fgts-esocial",
            "label": "FGTS Digital / eSocial",
            "day": 7,
            "default_pct_of_sales": 0.015,
            "min_amount": 520.0,
            "category": "Encargos",
            "description": "Recolhimento mensal do FGTS até o dia 07.",
        },
        {
            "id": "aluguel-comercial",
            "label": "Aluguel do ponto comercial",
            "day": 5,
            "default_pct_of_sales": 0.07,
            "min_amount": 3200.0,
            "category": "Ocupação",
            "description": "Aluguel e IPTU do imóvel comercial.",
        },
        {
            "id": "fornecedor-mercadorias",
            "label": "Fornecedores (boletos de estoque)",
            "day": 10,
            "default_pct_of_sales": 0.18,
            "min_amount": 4800.0,
            "category": "Fornecedor",
            "description": "Faturas de distribuidores e atacadistas.",
        },
        {
            "id": "energia-contador",
            "label": "Energia elétrica, internet e contabilidade",
            "day": 15,
            "default_pct_of_sales": 0.03,
            "min_amount": 1350.0,
            "category": "Operacional",
            "description": "Contas fixas de infraestrutura e assessoria contábil.",
        },
        {
            "id": "das-simples",
            "label": "DAS Simples Nacional",
            "day": 20,
            "default_pct_of_sales": 0.06,
            "min_amount": 1800.0,
            "category": "Impostos",
            "description": "Imposto unificado do Simples Nacional (vencimento dia 20).",
        },
    ],
}


def build_regime_bills(regime: str, monthly_sales: float) -> List[Dict[str, object]]:
    """Calcula a lista sugerida de compromissos conforme o regime tributário e porte."""
    templates = BRAZIL_BILL_TEMPLATES.get(regime, BRAZIL_BILL_TEMPLATES["Simples Nacional"])
    sales = max(5000.0, float(monthly_sales or 50000.0))
    result: List[Dict[str, object]] = []
    for item in templates:
        if item["default_pct_of_sales"] <= 0:
            val = item["min_amount"]
        else:
            val = max(item["min_amount"], round((sales * item["default_pct_of_sales"]) / 50.0) * 50.0)
        result.append(
            {
                "id": item["id"],
                "label": item["label"],
                "amount": float(val),
                "day": item["day"],
                "category": item["category"],
                "description": item["description"],
            }
        )
    return result
