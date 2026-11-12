"""
Backtest da previsão de caixa com dados reais (rolling origin).

Para cada data de corte `t` do passado, a previsão é refeita usando **só** o que se sabia até `t`
(histórico diário anterior a `t`), e comparada com o que de fato aconteceu nos dias seguintes.
A mesma comparação é feita para dois métodos simples, que a Preflux precisa superar para que o
modelo valha a pena:

- **média de 28 dias**: o saldo anda, por dia, a média do movimento líquido dos 28 dias anteriores;
- **saldo não muda**: o saldo daqui a `h` dias é o de hoje.

O que se compara é a variação do saldo de `t` até `t + h` (h = 7, 15 e 30 dias), o que dispensa
saber o saldo absoluto. Métricas por horizonte: erro médio absoluto (MAE, em R$), WAPE
(soma dos erros ÷ soma das variações reais) e em quantas datas de corte a Preflux errou menos que
a média de 28 dias.

Para não vazar informação do futuro, o backtest não usa as contas fixas detectadas no arquivo
(a detecção olha o arquivo inteiro): as saídas dessas contas entram no histórico como despesas
do dia em que ocorreram, e a previsão roda no modo "somente vendas" com a despesa típica do
segmento. Isso tende a ser pessimista para a Preflux — é um piso, não um teto.

Uso:
    python3 -m backend.backtest --file extrato.ofx --segment "Bar e restaurante"
    python3 -m backend.backtest --file planilha.csv --segment "Alimentação" --json resultado.json
"""

from __future__ import annotations

import argparse
import json
import sys
from dataclasses import dataclass
from datetime import date, timedelta
from typing import Any, Callable, Dict, List, Optional, Sequence, Tuple

from .engine import SEGMENT_PRIORS, generate_mvp_forecast

HORIZONS = (7, 15, 30)


@dataclass(frozen=True)
class DayFlow:
    day: date
    inflow: float
    outflow: float  # todas as saídas do dia, inclusive contas fixas

    @property
    def net(self) -> float:
        return self.inflow - self.outflow


def daily_flows_from_rows(rows: Sequence[Dict[str, Any]]) -> List[DayFlow]:
    """
    Converte os totais diários de `parse_ofx`/`parse_csv_backend` em uma série contínua: dias sem
    movimento no arquivo entram com zero (no extrato, ausência de lançamento é movimento zero).
    """
    by_day: Dict[date, DayFlow] = {}
    for r in rows:
        try:
            d = date.fromisoformat(str(r.get("date"))[:10])
        except ValueError:
            continue
        outflow = float(r.get("outflow") or 0.0) + float(r.get("billOutflow") or 0.0)
        prev = by_day.get(d)
        inflow = float(r.get("inflow") or 0.0)
        by_day[d] = DayFlow(d, inflow + (prev.inflow if prev else 0.0), outflow + (prev.outflow if prev else 0.0))
    if not by_day:
        return []
    first, last = min(by_day), max(by_day)
    out: List[DayFlow] = []
    d = first
    while d <= last:
        out.append(by_day.get(d, DayFlow(d, 0.0, 0.0)))
        d += timedelta(days=1)
    return out


WEEKDAY_NAMES = ("dom", "seg", "ter", "qua", "qui", "sex", "sáb")


def observed_priors(flows: Sequence[DayFlow], acquirer_share: Optional[float] = None) -> Dict[str, Any]:
    """
    Premissas medidas no extrato, no mesmo formato de `shared/segment_priors.json`, para revisar as
    premissas sintéticas com dados reais. A margem bruta não é mensurável num extrato (ele não
    separa custo de mercadoria de despesa fixa); a "sobra" é (entradas − saídas) ÷ entradas.
    `weekday` usa as entradas do banco, que já incluem o atraso de liquidação do cartão.
    """
    if not flows:
        return {}
    inflow_total = sum(f.inflow for f in flows)
    outflow_total = sum(f.outflow for f in flows)
    by_wd: Dict[int, List[float]] = {k: [] for k in range(7)}
    early: List[float] = []
    late: List[float] = []
    for f in flows:
        by_wd[(f.day.weekday() + 1) % 7].append(f.inflow)  # domingo = 0, como no arquivo de premissas
        (early if f.day.day <= 12 else late).append(f.inflow)
    wd_means = [sum(v) / len(v) if v else 0.0 for _, v in sorted(by_wd.items())]
    overall = sum(wd_means) / 7 if any(wd_means) else 0.0
    nets = [f.net for f in flows]
    mean_net = sum(nets) / len(nets)
    std_net = (sum((x - mean_net) ** 2 for x in nets) / len(nets)) ** 0.5
    monthly_inflow = inflow_total * 30.4 / len(flows)
    return {
        "typicalNetMargin": round((inflow_total - outflow_total) / inflow_total, 4) if inflow_total else None,
        "weekday": [round(m / overall, 2) for m in wd_means] if overall else None,
        "monthStartDip": (
            round((sum(early) / len(early)) / (sum(late) / len(late)), 2) if early and late and sum(late) else None
        ),
        "sigmaRatio": round(std_net / monthly_inflow, 4) if monthly_inflow else None,
        "cardShare": round(acquirer_share, 2) if acquirer_share is not None else None,
        "monthlyInflow": round(monthly_inflow, 2),
    }


ForecastFn = Callable[[Dict[str, Any], date], List[float]]


def engine_forecast(state: Dict[str, Any], base_date: date) -> List[float]:
    """Curva central (60 dias) do motor da Preflux a partir de `base_date`."""
    res = generate_mvp_forecast(state, base_date=base_date, apply_ledger=False)
    return [float(p["central"]) for p in res["forecast"]]


def run_backtest(
    flows: Sequence[DayFlow],
    segment: str,
    min_history: int = 60,
    step: int = 7,
    horizons: Sequence[int] = HORIZONS,
    forecast_fn: ForecastFn = engine_forecast,
) -> Dict[str, Any]:
    """
    Executa o backtest. `forecast_fn(estado, data_de_corte)` devolve a curva central; o estado só
    contém dias anteriores à data de corte. Devolve as métricas por horizonte e o detalhe por data.
    """
    if segment not in SEGMENT_PRIORS:
        raise ValueError(f"Segmento desconhecido: {segment}. Opções: {', '.join(SEGMENT_PRIORS)}")
    max_h = max(horizons)
    n = len(flows)
    origins = list(range(min_history, n - max_h, step))
    if not origins:
        need = min_history + max_h + 1
        raise ValueError(
            f"Histórico curto demais: {n} dias. São necessários pelo menos {need} dias "
            f"({min_history} de histórico antes da primeira data de corte + {max_h} para conferir)."
        )

    details: List[Dict[str, Any]] = []
    for i in origins:
        cut = flows[i].day
        history = flows[:i]  # só o passado: nada de `cut` em diante
        last30 = history[-30:]
        monthly_sales = max(1000.0, sum(f.inflow for f in last30) * 30.0 / len(last30))
        state = {
            "name": "backtest",
            "segment": segment,
            "tenure": "Mais de 2 anos",
            "initialBalance": 0.0,
            "balanceDate": cut.isoformat(),
            "monthlySales": monthly_sales,
            "historyDays": len(history),
            "bills": [],
            "dailyHistory": [
                {"date": f.day.isoformat(), "inflow": f.inflow, "outflow": f.outflow} for f in history
            ],
        }
        central = forecast_fn(state, cut)
        ma28 = sum(f.net for f in history[-28:]) / min(28, len(history))
        row: Dict[str, Any] = {"cutDate": cut.isoformat()}
        for h in horizons:
            actual = sum(f.net for f in flows[i + 1 : i + 1 + h])
            row[str(h)] = {
                "actual": round(actual, 2),
                "preflux": round(central[h], 2),
                "media28": round(ma28 * h, 2),
                "semMudanca": 0.0,
            }
        details.append(row)

    summary: Dict[str, Any] = {}
    for h in horizons:
        key = str(h)
        actuals = [d[key]["actual"] for d in details]
        denom = sum(abs(a) for a in actuals)
        methods: Dict[str, Any] = {}
        for m in ("preflux", "media28", "semMudanca"):
            errors = [abs(d[key][m] - d[key]["actual"]) for d in details]
            methods[m] = {
                "mae": round(sum(errors) / len(errors), 2),
                "wape": round(sum(errors) / denom, 4) if denom > 0 else None,
            }
        wins = sum(
            1 for d in details if abs(d[key]["preflux"] - d[key]["actual"]) < abs(d[key]["media28"] - d[key]["actual"])
        )
        summary[key] = {**methods, "prefluxBeatsMedia28": wins, "cuts": len(details)}

    return {
        "segment": segment,
        "days": n,
        "from": flows[0].day.isoformat(),
        "to": flows[-1].day.isoformat(),
        "cuts": len(details),
        "summary": summary,
        "details": details,
    }


def format_priors(observed: Dict[str, Any], segment: str) -> str:
    """Tabela "observado no extrato × premissa do segmento"."""
    prior = SEGMENT_PRIORS[segment]
    pct = lambda v: "—" if v is None else f"{v * 100:.1f}%"  # noqa: E731
    lines = [
        "",
        f"Premissas: observado neste extrato × segmento '{segment}' (shared/segment_priors.json)",
        f"  sobra (entradas − saídas ÷ entradas): {pct(observed.get('typicalNetMargin'))} × {pct(prior['typical_net_margin'])}",
        f"  dispersão diária ÷ faturamento mensal: {pct(observed.get('sigmaRatio'))} × {pct(prior['sigma_ratio'])}",
        f"  início do mês (dias 1–12 ÷ resto):     {observed.get('monthStartDip') or '—'} × {prior['month_start_dip']}",
        f"  entradas via maquininha/app:            {pct(observed.get('cardShare'))} × {pct(prior['card_share'])} (cartão no segmento)",
    ]
    if observed.get("weekday"):
        obs = " ".join(f"{n} {w:.2f}" for n, w in zip(WEEKDAY_NAMES, observed["weekday"]))
        seg = " ".join(f"{n} {w:.2f}" for n, w in zip(WEEKDAY_NAMES, prior["weekday"]))
        lines += [f"  peso por dia (observado): {obs}", f"  peso por dia (segmento):  {seg}"]
    lines.append("  Margem bruta não é mensurável no extrato. Um negócio só não recalibra um segmento:")
    lines.append("  junte vários do mesmo ramo antes de mudar o arquivo de premissas.")
    return "\n".join(lines)


def format_report(result: Dict[str, Any]) -> str:
    brl = lambda v: f"R$ {v:,.0f}".replace(",", ".")  # noqa: E731
    pct = lambda v: "—" if v is None else f"{v * 100:.0f}%"  # noqa: E731
    lines = [
        f"Backtest · {result['segment']} · {result['days']} dias ({result['from']} a {result['to']})",
        f"{result['cuts']} datas de corte. Erro na variação do saldo (quanto menor, melhor):",
        "",
        f"{'horizonte':>10} | {'Preflux':>17} | {'média 28 dias':>17} | {'saldo não muda':>17} | Preflux melhor",
    ]
    for h, s in result["summary"].items():
        cell = lambda m: f"{brl(s[m]['mae'])} ({pct(s[m]['wape'])})"  # noqa: E731
        lines.append(
            f"{h + ' dias':>10} | {cell('preflux'):>17} | {cell('media28'):>17} | {cell('semMudanca'):>17} | "
            f"{s['prefluxBeatsMedia28']} de {s['cuts']}"
        )
    worse = [h for h, s in result["summary"].items() if s["preflux"]["mae"] >= s["media28"]["mae"]]
    lines.append("")
    if worse:
        lines.append(
            "Atenção: nos horizontes de " + ", ".join(f"{h} dias" for h in worse)
            + " a Preflux NÃO superou a média de 28 dias. Não afirme ganho de precisão nesses horizontes."
        )
    else:
        lines.append("A Preflux errou menos que a média de 28 dias em todos os horizontes, nestes dados.")
    lines.append("Formato: MAE (WAPE). Um único arquivo não generaliza: repita com vários negócios.")
    if result.get("observedPriors"):
        lines.append(format_priors(result["observedPriors"], result["segment"]))
    return "\n".join(lines)


def load_file(path: str) -> Tuple[List[DayFlow], Optional[float]]:
    """Série diária do arquivo e a fração das entradas que veio de maquininha/app (se medida)."""
    from .parsers import parse_csv_backend, parse_ofx

    with open(path, encoding="utf-8", errors="replace") as fh:
        content = fh.read()
    parsed = parse_ofx(content, path) if path.lower().endswith(".ofx") else parse_csv_backend(content, path)
    if not parsed.get("success"):
        raise ValueError(parsed.get("error") or "Arquivo não reconhecido.")
    total_in = float(parsed.get("totalInflow") or 0.0)
    acquirer = parsed.get("acquirerSettlementTotal")
    share = (float(acquirer) / total_in) if (acquirer is not None and total_in > 0) else None
    return daily_flows_from_rows(parsed.get("dailyHistory") or []), share


def main(argv: Optional[List[str]] = None) -> int:
    parser = argparse.ArgumentParser(description="Backtest da previsão de caixa da Preflux com dados reais.")
    parser.add_argument("--file", required=True, help="Extrato .ofx ou planilha .csv (anonimizados).")
    parser.add_argument("--segment", required=True, choices=sorted(SEGMENT_PRIORS))
    parser.add_argument("--min-history", type=int, default=60, help="Dias de histórico antes da 1ª data de corte.")
    parser.add_argument("--step", type=int, default=7, help="Intervalo, em dias, entre as datas de corte.")
    parser.add_argument("--json", help="Também grava o resultado completo neste arquivo JSON.")
    args = parser.parse_args(argv)
    try:
        flows, acquirer_share = load_file(args.file)
        result = run_backtest(flows, args.segment, min_history=args.min_history, step=args.step)
        result["observedPriors"] = observed_priors(flows, acquirer_share)
    except (OSError, ValueError) as exc:
        print(f"Erro: {exc}", file=sys.stderr)
        return 1
    print(format_report(result))
    if args.json:
        with open(args.json, "w", encoding="utf-8") as fh:
            json.dump(result, fh, ensure_ascii=False, indent=2)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
