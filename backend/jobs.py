"""
CLI de Jobs Agendados (Cron) da Preflux:
- `python3 -m backend.jobs morning-digest` -> executa alertas matinais de WhatsApp (janela de 15 dias)
- `python3 -m backend.jobs measure-outcomes` -> executa aferição empírica D+15 do Data Flywheel

Os alertas projetam a partir da data corrente (fuso de Brasília). Para reproduzir outro dia:
`python3 -m backend.jobs morning-digest --date=2026-09-15` ou a variável PREFLUX_REFERENCE_DATE.
"""

from __future__ import annotations

import json
import sys
from datetime import date

from .alerts import measure_d15_action_outcomes, run_morning_whatsapp_digest
from .db import init_db


def main(argv: list[str]) -> int:
    init_db()
    args = [a for a in argv[1:] if not a.startswith("--")]
    cmd = args[0] if args else "morning-digest"
    base_date = None
    for flag in argv[1:]:
        if flag.startswith("--date="):
            try:
                base_date = date.fromisoformat(flag.split("=", 1)[1])
            except ValueError:
                print("Data inválida em --date (use YYYY-MM-DD).", file=sys.stderr)
                return 1
    if cmd == "morning-digest":
        res = run_morning_whatsapp_digest(base_date=base_date)
        print(json.dumps(res, ensure_ascii=False, indent=2))
        return 0
    if cmd == "measure-outcomes":
        res = measure_d15_action_outcomes()
        print(json.dumps(res, ensure_ascii=False, indent=2))
        return 0
    print(f"Comando desconhecido: {cmd}. Use 'morning-digest' ou 'measure-outcomes'.", file=sys.stderr)
    return 1


if __name__ == "__main__":
    raise SystemExit(main(sys.argv))
