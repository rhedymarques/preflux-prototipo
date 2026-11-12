"""
Avaliação de regressão do motor em cenários GERADOS (não são dados reais).

Roda o backtest (backend/backtest.py) em 8 séries sintéticas com margens, ruído, tendência,
contas mensais e liquidação de cartão diferentes, e compara o erro da Preflux com o da média
de 28 dias. Serve para conferir se uma mudança no motor piorou o acerto — NÃO serve como
evidência de precisão para apresentar: as séries são geradas por regras escolhidas por nós.

Uso: python3 scripts/avaliar_cenarios.py [saida.json]
"""
import json, os, random, sys
from datetime import date, timedelta
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from backend.backtest import DayFlow, run_backtest

def gen(seed, days=210, base=2000, cost_ratio=0.5, noise=0.25, trend=0.0, rent=6000, supplier=9000, weekday=(0.8,0.9,0.95,1.0,1.3,1.5,1.1), card_lag=False):
    rnd = random.Random(seed); start = date(2026, 2, 1); flows = []
    pending = 0.0
    for k in range(days):
        d = start + timedelta(days=k); wd = d.weekday()
        sales = base * (1 + trend * k / days) * weekday[wd] * rnd.uniform(1 - noise, 1 + noise)
        inflow = sales
        if card_lag:  # metade das vendas entra só em dia útil (acumula no fim de semana)
            card = sales * 0.5
            if wd >= 5: pending += card; inflow = sales - card
            else: inflow = sales + pending; pending = 0.0
        out = sales * cost_ratio * rnd.uniform(0.8, 1.2)
        if d.day == 5: out += rent
        if d.day == 10: out += supplier
        flows.append(DayFlow(d, inflow, out))
    return flows

scen = {
  "bar margem alta":       dict(seed=1, cost_ratio=0.45),
  "bar margem baixa":      dict(seed=2, cost_ratio=0.62),
  "mercado margem fina":   dict(seed=3, base=7000, cost_ratio=0.78, rent=9000, supplier=40000),
  "loja em queda":         dict(seed=4, trend=-0.35),
  "café crescendo":        dict(seed=5, base=900, trend=0.4, rent=2600, supplier=900),
  "ruído alto":            dict(seed=6, noise=0.5),
  "sem contas mensais":    dict(seed=7, rent=0, supplier=0),
  "cartão em dia útil":    dict(seed=8, card_lag=True),
}
segs = {"mercado margem fina": "Mercado de bairro", "café crescendo": "Alimentação", "loja em queda": "Loja de roupas"}
out = {}
for name, kw in scen.items():
    r = run_backtest(gen(**kw), segs.get(name, "Bar e restaurante"), min_history=60, step=10)
    out[name] = {h: (r["summary"][h]["preflux"]["mae"], r["summary"][h]["media28"]["mae"]) for h in ("7", "15", "30")}
rel = []
wins = 0
print(f"{'cenário':22} {'h':>3} {'Preflux':>9} {'média28':>9}")
for name, hs in out.items():
    for h, (pf, m28) in hs.items():
        print(f"{name:22} {h:>3} {pf:>9.0f} {m28:>9.0f}")
        rel.append(pf / m28 if m28 else 0.0)
        wins += pf < m28
print(f"Erro da Preflux relativo à média de 28 dias: {sum(rel) / len(rel):.2f} (1,00 = empate). "
      f"Preflux melhor em {wins} de {len(rel)} combinações. Dados GERADOS, não reais.")
if len(sys.argv) > 1:
    json.dump(out, open(sys.argv[1], "w"), ensure_ascii=False)
