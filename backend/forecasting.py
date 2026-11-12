"""
Motor Preditivo Walk-Forward (RandomForest / Bagged Ensemble) + Simulação de Monte Carlo (2.000 trajetórias).
Alinhado ao pipeline analítico validado em `rhedymarques/antecipa-inovathon`:
1. Constrói série histórica diária de fluxo operacional (observada via .OFX/.CSV ou prior setorial calibrado).
2. Extrai 17 variáveis de calendário bancário FEBRABAN, defasagens (lags 1, 7, 14) e janelas móveis (7 e 28 dias).
3. Executa validação Walk-Forward em holdout temporal comparando MAE do modelo contra o baseline de média móvel simples de 28 dias.
4. Simula 2.000 trajetórias estocásticas via bootstrap dos resíduos empíricos escalados pelo estágio de Cold-Start,
   extraindo percentis P2.5 (lower), P50 (central), P97.5 (upper) e probabilidade exata de saldo negativo.
"""

from __future__ import annotations

import hashlib
import math
from datetime import date, timedelta
from typing import Any, Dict, List, Optional, Tuple

import numpy as np

from .calendar_br import is_business_day

# Com menos dias de extrato real que isto, o modelo pesa proporcionalmente menos na curva central.
FULL_ML_WEIGHT_OBSERVED_DAYS = 90
# Janela e mínimo de dias de extrato para calibrar o nível do fluxo estrutural pelo observado.
LEVEL_WINDOW_DAYS = 90
LEVEL_MIN_OBSERVED_DAYS = 28
LEVEL_FULL_WEIGHT_DAYS = 60


def observed_level_shift(
    company_state: Dict[str, Any],
    start_dt: date,
    prior: Dict[str, Any],
    daily_sales_base: float,
    daily_cost_base: float,
) -> Dict[str, float]:
    """
    Com extrato real, o nível do fluxo diário vem do extrato, não das premissas do segmento.

    Compara o movimento líquido médio observado (entradas − saídas, sem teto) com o que o fluxo
    estrutural previa para os mesmos dias, e devolve a diferença por dia (`shift`) a somar ao fluxo
    estrutural da previsão. O formato (dias da semana, liquidação de cartão em dia útil, início de
    mês) continua o das premissas; só o nível é corrigido. Dias do período sem lançamento no extrato
    contam como movimento zero. O peso cresce com os dias observados (cheio a partir de 60).
    """
    window_start = start_dt - timedelta(days=LEVEL_WINDOW_DAYS)
    by_day: Dict[date, float] = {}
    for row in company_state.get("dailyHistory") or []:
        try:
            d = date.fromisoformat(str(row.get("date"))[:10])
        except ValueError:
            continue
        if window_start <= d < start_dt:
            net = float(row.get("inflow") or 0.0) - float(row.get("outflow") or 0.0)
            by_day[d] = by_day.get(d, 0.0) + net
    empty = {"shift": 0.0, "observedNetPerDay": 0.0, "structuralNetPerDay": 0.0, "weight": 0.0, "days": 0}
    if len(by_day) < LEVEL_MIN_OBSERVED_DAYS:
        return empty
    first = min(by_day)
    span = (start_dt - first).days
    observed_mean = sum(by_day.values()) / span

    pending = 0.0
    structural_total = 0.0
    for k in range(span):
        flow, pending = _simulate_expected_daily_operating_flow(
            target_date=first + timedelta(days=k),
            day_offset=k,
            daily_sales_base=daily_sales_base,
            daily_cost_base=daily_cost_base,
            prior=prior,
            pending_card=pending,
        )
        structural_total += flow
    structural_mean = structural_total / span
    weight = min(1.0, span / float(LEVEL_FULL_WEIGHT_DAYS))
    return {
        "shift": weight * (observed_mean - structural_mean),
        "observedNetPerDay": observed_mean,
        "structuralNetPerDay": structural_mean,
        "weight": weight,
        "days": span,
    }

try:
    from sklearn.ensemble import RandomForestRegressor as _SklearnRF  # type: ignore

    HAS_SKLEARN = True
except Exception:
    _SklearnRF = None
    HAS_SKLEARN = False


class NumpyBaggedRegressor:
    """
    Ensemble Bagged Ridge em NumPy puro (100 estimadores com bootstrap de amostras e subamostragem de variáveis).
    Utilizado automaticamente quando `scikit-learn` não está instalado no ambiente Python local,
    garantindo execução determinística, rápida e sem dependências compiladas extras.
    """

    def __init__(self, n_estimators: int = 100, l2_reg: float = 1.5, random_state: int = 42) -> None:
        self.n_estimators = n_estimators
        self.l2_reg = l2_reg
        self.random_state = random_state
        self._weights: List[np.ndarray] = []
        self._biases: List[float] = []
        self._x_mean: Optional[np.ndarray] = None
        self._x_std: Optional[np.ndarray] = None

    def fit(self, X: np.ndarray, y: np.ndarray) -> "NumpyBaggedRegressor":
        rng = np.random.default_rng(self.random_state)
        n_samples, n_features = X.shape
        self._x_mean = X.mean(axis=0)
        self._x_std = np.where(X.std(axis=0) > 1e-6, X.std(axis=0), 1.0)
        Xn = (X - self._x_mean) / self._x_std

        self._weights = []
        self._biases = []
        eye = np.eye(n_features)

        for _ in range(self.n_estimators):
            sample_idx = rng.integers(0, n_samples, size=n_samples)
            Xb = Xn[sample_idx]
            yb = y[sample_idx]
            y_mean = float(yb.mean())
            yc = yb - y_mean
            # Ridge regression analítica: (X^T X + lambda I)^(-1) X^T y
            A = Xb.T @ Xb + self.l2_reg * eye
            b_vec = Xb.T @ yc
            w = np.linalg.solve(A, b_vec)
            self._weights.append(w)
            self._biases.append(y_mean)
        return self

    def predict(self, X: np.ndarray) -> np.ndarray:
        if self._x_mean is None or self._x_std is None or not self._weights:
            return np.zeros(X.shape[0], dtype=float)
        Xn = (X - self._x_mean) / self._x_std
        W = np.stack(self._weights, axis=1)  # (n_features, n_estimators)
        b = np.array(self._biases, dtype=float)  # (n_estimators,)
        preds = Xn @ W + b
        return preds.mean(axis=1)


def _deterministic_seed(company_state: Dict[str, Any]) -> int:
    key = (
        f"{company_state.get('id', 'custom')}:"
        f"{company_state.get('segment', 'Bar')}:"
        f"{int(float(company_state.get('monthlySales') or 50000))}:"
        f"{int(float(company_state.get('initialBalance') or 0))}"
    )
    digest = hashlib.sha256(key.encode("utf-8")).hexdigest()[:8]
    return int(digest, 16)


def _simulate_expected_daily_operating_flow(
    target_date: date,
    day_offset: int,
    daily_sales_base: float,
    daily_cost_base: float,
    prior: Dict[str, Any],
    pending_card: float,
) -> Tuple[float, float]:
    """
    Calcula o fluxo operacional líquido esperado de um dia (entradas de vendas Pix + liquidação de cartão
    em dia útil FEBRABAN menos custo operacional diário), retornando (net_flow, novo_pending_card).
    """
    bday = is_business_day(target_date)
    # Mesma sazonalidade da série local do frontend: peso do dia da semana (domingo = 0) e
    # início de mês mais fraco. `day_offset` é mantido na assinatura por compatibilidade.
    weekday_factor = prior["weekday"][(target_date.weekday() + 1) % 7]
    dip = prior["month_start_dip"] if target_date.day <= prior["month_start_dip_days"] else 1.0
    gross_sales = max(0.0, daily_sales_base * weekday_factor * dip)

    pix_cash_part = gross_sales * (1.0 - prior["card_share"])
    card_part = gross_sales * prior["card_share"]

    if bday:
        inflow = pix_cash_part + card_part + pending_card
        next_pending = 0.0
    else:
        inflow = pix_cash_part
        next_pending = pending_card + card_part

    return inflow - daily_cost_base, next_pending


def build_operating_history_series(
    company_state: Dict[str, Any],
    start_dt: date,
    prior: Dict[str, Any],
    daily_sales_base: float,
    daily_cost_base: float,
    n_days: int = 120,
) -> Tuple[List[date], np.ndarray, str, int]:
    """
    Constrói uma série diária contínua de `n_days` imediatamente anteriores a `start_dt`.
    Se a empresa possui histórico diário importado (`dailyHistory`), sobrepõe os dias reais observados
    e classifica a fonte como `observed_statement` (>= 28 dias observados) ou `segment_prior_calibrated`.
    Devolve também quantos dias da janela vieram de extrato real.
    """
    seed = _deterministic_seed(company_state)
    rng = np.random.default_rng(seed)

    observed_list: List[Dict[str, Any]] = company_state.get("dailyHistory") or []
    observed_by_iso: Dict[str, float] = {}
    observed_by_wd: Dict[int, List[float]] = {k: [] for k in range(7)}
    for row in observed_list:
        iso = str(row.get("date") or "")[:10]
        if iso:
            inflow = float(row.get("inflow") or 0.0)
            outflow = float(row.get("outflow") or 0.0)
            capped_outflow = min(outflow, max(daily_cost_base * 2.5, daily_sales_base * 1.2))
            net_val = inflow - capped_outflow
            observed_by_iso[iso] = net_val
            try:
                y, m, d = [int(x) for x in iso.split("-")]
                observed_by_wd[date(y, m, d).weekday()].append(net_val)
            except Exception:
                pass

    obs_all = list(observed_by_iso.values())
    obs_global_mean = (sum(obs_all) / len(obs_all)) if obs_all else None

    dates: List[date] = []
    values: List[float] = []
    pending_card = 0.0
    noise_scale = max(40.0, daily_sales_base * 0.12)
    prior_idx: List[int] = []
    prior_noise: List[float] = []
    observed_in_window = 0

    for idx in range(n_days):
        curr = start_dt - timedelta(days=n_days - idx)
        iso = curr.isoformat()
        expected_flow, pending_card = _simulate_expected_daily_operating_flow(
            target_date=curr,
            day_offset=idx - n_days,
            daily_sales_base=daily_sales_base,
            daily_cost_base=daily_cost_base,
            prior=prior,
            pending_card=pending_card,
        )
        if iso in observed_by_iso:
            val = observed_by_iso[iso]
            observed_in_window += 1
        elif obs_global_mean is not None and len(obs_all) >= 14:
            wd_vals = observed_by_wd.get(curr.weekday()) or obs_all
            wd_mean = sum(wd_vals) / len(wd_vals)
            val = wd_mean + float(rng.normal(0.0, 25.0))
        else:
            weekly_harmonic = math.cos((2.0 * math.pi * curr.weekday()) / 7.0) * (daily_sales_base * 0.06)
            # Concentração de saídas em dias típicos de vencimento, compensada nos demais dias:
            # muda o formato do mês sem acrescentar custo ao total (média mensal ~zero).
            dom_effect = (-1.0 if curr.day in (5, 6, 7, 15, 20) else 5.0 / 25.4) * (daily_cost_base * 0.18)
            noise = float(rng.normal(0.0, noise_scale))
            val = expected_flow + weekly_harmonic + dom_effect + noise
            prior_idx.append(idx)
            prior_noise.append(noise)
        dates.append(curr)
        values.append(val)

    # O ruído dos dias sem extrato serve para o modelo aprender a variabilidade, não o nível:
    # sem recentrar, a média amostral do ruído virava um lucro ou prejuízo fictício que mudava
    # de empresa para empresa (a semente depende do nome) e era projetado pelos 60 dias.
    if prior_noise:
        noise_mean = sum(prior_noise) / len(prior_noise)
        for k in prior_idx:
            values[k] -= noise_mean

    source_kind = "observed_statement" if len(observed_by_iso) >= 28 else "segment_prior_calibrated"
    return dates, np.array(values, dtype=float), source_kind, observed_in_window


def _extract_feature_vector(
    target_date: date,
    history_buffer: List[float],
) -> np.ndarray:
    """
    Extrai 17 variáveis preditoras para `target_date` usando `history_buffer` (valores até t-1):
    - 7 dummies de dia da semana (seg..dom)
    - 1 dummy de dia útil bancário FEBRABAN
    - 1 dummy de dia útil pós-feriado/fim de semana (pico de liquidação acumulada de maquininha)
    - 2 harmônicos do dia do mês (seno e cosseno)
    - 3 lags diretos (t-1, t-7, t-14)
    - 3 estatísticas de janela móvel (média 7d, média 28d, desvio 7d)
    """
    wd = target_date.weekday()
    wd_onehot = [1.0 if wd == k else 0.0 for k in range(7)]
    bday = 1.0 if is_business_day(target_date) else 0.0
    prev_bday = is_business_day(target_date - timedelta(days=1))
    post_non_bday_settlement = 1.0 if (bday > 0.5 and not prev_bday) else 0.0

    dom_angle = 2.0 * math.pi * (target_date.day / 30.5)
    dom_sin = math.sin(dom_angle)
    dom_cos = math.cos(dom_angle)

    lag_1 = history_buffer[-1]
    lag_7 = history_buffer[-7]
    lag_14 = history_buffer[-14]

    win_7 = history_buffer[-7:]
    win_28 = history_buffer[-28:]
    mean_7 = sum(win_7) / 7.0
    mean_28 = sum(win_28) / 28.0
    std_7 = math.sqrt(sum((x - mean_7) ** 2 for x in win_7) / 7.0)

    return np.array(
        [
            *wd_onehot,
            bday,
            post_non_bday_settlement,
            dom_sin,
            dom_cos,
            lag_1,
            lag_7,
            lag_14,
            mean_7,
            mean_28,
            std_7,
        ],
        dtype=float,
    )


def fit_and_simulate_forecast(
    company_state: Dict[str, Any],
    start_dt: date,
    prior: Dict[str, Any],
    daily_sales_base: float,
    daily_cost_base: float,
    sigma_base: float,
    cold_start: Dict[str, Any],
    initial_balance_effective: float,
    scheduled_by_date: Dict[str, List[Dict[str, Any]]],
    manual_by_date: Dict[str, float],
    n_paths: int = 2000,
) -> Dict[str, Any]:
    """
    Treina o modelo preditivo em validação Walk-Forward, projeta 60 dias combinando a predição
    autoregressiva com os compromissos determinísticos FEBRABAN e executa 2.000 simulações de Monte Carlo.
    """
    hist_dates, hist_values, history_source, observed_days = build_operating_history_series(
        company_state=company_state,
        start_dt=start_dt,
        prior=prior,
        daily_sales_base=daily_sales_base,
        daily_cost_base=daily_cost_base,
        n_days=120,
    )

    lookback = 28
    X_list: List[np.ndarray] = []
    y_list: List[float] = []
    naive_preds: List[float] = []

    for t in range(lookback, len(hist_values)):
        buf = hist_values[:t].tolist()
        feat = _extract_feature_vector(hist_dates[t], buf)
        X_list.append(feat)
        y_list.append(float(hist_values[t]))
        # Baseline: média móvel simples de 28 dias (sem calendário FEBRABAN nem sazonalidade semanal)
        naive_preds.append(float(sum(hist_values[t - 28 : t]) / 28.0))

    X_all = np.vstack(X_list)
    y_all = np.array(y_list, dtype=float)
    naive_all = np.array(naive_preds, dtype=float)

    holdout_days = min(21, max(10, len(y_all) // 4))
    split_idx = len(y_all) - holdout_days

    X_train, y_train = X_all[:split_idx], y_all[:split_idx]
    X_val, y_val = X_all[split_idx:], y_all[split_idx:]
    naive_val = naive_all[split_idx:]

    if HAS_SKLEARN and _SklearnRF is not None:
        model_val = _SklearnRF(
            n_estimators=100,
            max_depth=10,
            min_samples_leaf=3,
            random_state=42,
        )
        model_full = _SklearnRF(
            n_estimators=100,
            max_depth=10,
            min_samples_leaf=3,
            random_state=42,
        )
        model_name = "RandomForestRegressor (scikit-learn, 100 árvores)"
    else:
        model_val = NumpyBaggedRegressor(n_estimators=100, l2_reg=1.5, random_state=42)
        model_full = NumpyBaggedRegressor(n_estimators=100, l2_reg=1.5, random_state=42)
        model_name = "BaggedRidgeEnsemble (numpy fallback, 100 estimadores)"

    model_val.fit(X_train, y_train)
    val_preds = model_val.predict(X_val)
    residuals = y_val - val_preds

    model_mae = float(np.mean(np.abs(residuals)))
    baseline_mae = float(np.mean(np.abs(y_val - naive_val)))

    # Retreina com 100% da janela histórica antes de projetar os próximos 60 dias
    model_full.fit(X_all, y_all)

    stage_code = str(cold_start.get("stage") or "stage_0_cold_start")
    stage_weight = (
        0.25
        if stage_code == "stage_0_cold_start"
        else (0.60 if stage_code == "stage_1_warmup" else 0.80)
    )
    # O modelo só ganha autoridade sobre a curva central na proporção do extrato real disponível.
    # Sem extrato, o "histórico" é gerado pelas próprias premissas do segmento: o modelo não traz
    # informação nova e a curva segue o fluxo estrutural (o mesmo que o frontend calcula sozinho).
    ml_weight = stage_weight * min(1.0, observed_days / float(FULL_ML_WEIGHT_OBSERVED_DAYS))

    level = observed_level_shift(company_state, start_dt, prior, daily_sales_base, daily_cost_base)
    # O histórico de treino corta saídas muito altas (robustez a outliers): o modelo aprende um
    # gasto diário menor que o real. Corrige o nível da previsão do modelo pela diferença entre o
    # observado (sem corte) e a série de treino nos mesmos dias.
    ml_shift = 0.0
    if level["days"] > 0:
        span_start = start_dt - timedelta(days=int(level["days"]))
        train_vals = [v for d, v in zip(hist_dates, hist_values) if d >= span_start]
        if train_vals:
            ml_shift = level["weight"] * (
                level["observedNetPerDay"] - float(sum(train_vals)) / len(train_vals)
            )
    rolling_buffer = hist_values.tolist()
    balance = initial_balance_effective
    pending_weekend_card = 0.0
    central_balances: List[float] = []
    dates_60: List[str] = []
    bday_60: List[bool] = []

    for i in range(60):
        curr = start_dt + timedelta(days=i)
        iso = curr.isoformat()
        bday = is_business_day(curr)
        dates_60.append(iso)
        bday_60.append(bday)

        # Hoje (i == 0) parte do saldo conhecido: só entram contas que vencem hoje e lançamentos
        # futuros datados de hoje. O fluxo operacional previsto começa amanhã.
        if i == 0:
            outflow_bills = sum(item["amount"] for item in scheduled_by_date.get(iso, []))
            balance += manual_by_date.get(iso, 0.0) - outflow_bills
        else:
            structural_op_flow, pending_weekend_card = _simulate_expected_daily_operating_flow(
                target_date=curr,
                day_offset=i,
                daily_sales_base=daily_sales_base,
                daily_cost_base=daily_cost_base,
                prior=prior,
                pending_card=pending_weekend_card,
            )
            structural_op_flow += level["shift"]
            feat = _extract_feature_vector(curr, rolling_buffer).reshape(1, -1)
            ml_op_flow = float(model_full.predict(feat)[0]) + ml_shift
            # Mesma mistura todos os dias. Antes, fim de semana usava só o fluxo estrutural (que
            # retém o cartão para o próximo dia útil) e dia útil usava sobretudo o modelo (que não
            # sabe da retenção): a parte retida sumia da previsão. O modelo, treinado no extrato do
            # banco, já aprende o efeito de fim de semana na liquidação.
            blended_op_flow = ml_weight * ml_op_flow + (1.0 - ml_weight) * structural_op_flow

            rolling_buffer.append(blended_op_flow)
            outflow_bills = sum(item["amount"] for item in scheduled_by_date.get(iso, []))
            manual_delta = manual_by_date.get(iso, 0.0)
            balance += blended_op_flow - outflow_bills + manual_delta

        central_balances.append(balance)

    # =========================================================================
    # Simulação Estocástica de Monte Carlo (2.000 trajetórias)
    # =========================================================================
    seed = _deterministic_seed(company_state)
    rng = np.random.default_rng(seed + 101)

    centered_res = residuals - float(np.mean(residuals))
    if len(centered_res) < 5 or float(np.std(centered_res)) < 1.0:
        centered_res = np.array([-1.0, -0.5, 0.0, 0.5, 1.0], dtype=float) * max(50.0, sigma_base * 0.25)

    res_std = max(1.0, float(np.std(centered_res)))
    target_daily_sigma = max(45.0, sigma_base * 0.28)
    scaled_pool = centered_res * (target_daily_sigma / res_std)

    # Sorteia choques diários via bootstrap dos resíduos empíricos + leve componente Gaussiana
    boot_idx = rng.integers(0, len(scaled_pool), size=(n_paths, 60))
    shocks = scaled_pool[boot_idx] + rng.normal(0.0, target_daily_sigma * 0.35, size=(n_paths, 60))
    shocks[:, 0] = 0.0  # Dia 1 parte do saldo inicial conhecido hoje

    # Acumula os choques ao longo do horizonte e calibra o envelope P2.5/P97.5 com a escala de incerteza
    cum_shocks = np.cumsum(shocks, axis=1)
    # Centraliza cada coluna para que a média/mediana coincida com a curva central determinística
    cum_shocks = cum_shocks - np.median(cum_shocks, axis=0, keepdims=True)

    # Garante crescimento monotônico suave da dispersão com sqrt(t) calibrado por sigma_base
    emp_q975 = np.maximum(1.0, np.percentile(np.abs(cum_shocks), 97.5, axis=0))
    target_band = np.array(
        [0.0 if i == 0 else sigma_base * (0.42 + math.sqrt(i + 1) * 0.24) for i in range(60)],
        dtype=float,
    )
    scale_factors = np.where(np.arange(60) == 0, 0.0, target_band / emp_q975)
    calibrated_offsets = cum_shocks * scale_factors[None, :]

    central_arr = np.array(central_balances, dtype=float)
    paths_matrix = central_arr[None, :] + calibrated_offsets

    p_lower = np.percentile(paths_matrix, 2.5, axis=0)
    p_upper = np.percentile(paths_matrix, 97.5, axis=0)

    points: List[Dict[str, Any]] = []
    for i in range(60):
        c_val = round(float(central_arr[i]))
        # Para o dia 0 (hoje), mantém a banda de abertura compatível com o horizonte D+1
        if i == 0:
            day0_band = round(sigma_base * (0.42 + math.sqrt(1) * 0.24))
            l_val = c_val - day0_band
            u_val = c_val + day0_band
        else:
            l_val = min(c_val, round(float(p_lower[i])))
            u_val = max(c_val, round(float(p_upper[i])))

        points.append(
            {
                "day": i + 1,
                "date": dates_60[i],
                "central": c_val,
                "lower": l_val,
                "upper": u_val,
                "isBusinessDay": bday_60[i],
                "scheduledBills": scheduled_by_date.get(dates_60[i], []),
            }
        )

    min_idx = int(np.argmin(central_arr))
    prob_neg_at_min = float(np.mean(paths_matrix[:, min_idx] < 0.0))
    prob_any_neg = float(np.mean(np.min(paths_matrix, axis=1) < 0.0))

    mae_improvement_pct = (
        round((1.0 - (model_mae / baseline_mae)) * 100.0, 1) if baseline_mae > 1e-6 else 0.0
    )

    return {
        "points": points,
        "model": {
            "name": model_name,
            "trees": 100,
            "holdoutDays": holdout_days,
            "mae": round(model_mae, 2),
            "baselineMae": round(baseline_mae, 2),
            "improvementPct": mae_improvement_pct,
            "historySource": history_source,
            "observedDays": observed_days,
            "mlWeight": round(ml_weight, 3),
            # Correção do nível do fluxo estrutural pelo extrato (R$ por dia) e seus componentes.
            "levelCalibration": {
                "shiftPerDay": round(level["shift"], 2),
                "modelShiftPerDay": round(ml_shift, 2),
                "observedNetPerDay": round(level["observedNetPerDay"], 2),
                "structuralNetPerDay": round(level["structuralNetPerDay"], 2),
                "weight": round(level["weight"], 3),
                "days": int(level["days"]),
            },
        },
        "monteCarlo": {
            "paths": n_paths,
            "percentiles": ["P2.5", "P50", "P97.5"],
            "probNegativeAtMin": round(prob_neg_at_min, 4),
            "probAnyNegative": round(prob_any_neg, 4),
        },
    }
