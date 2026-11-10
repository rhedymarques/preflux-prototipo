"""
CLI de Jobs Agendados (Cron) da Preflux:
- `python3 -m backend.jobs morning-digest` -> executa alertas matinais de WhatsApp (janela de 15 dias)
- `python3 -m backend.jobs measure-outcomes` -> executa aferição empírica D+15 do Data Flywheel
"""

from __future__ import annotations

import json
import sys

from .alerts import measure_d15_action_outcomes, run_morning_whatsapp_digest
from .db import init_db


def main(argv: list[str]) -> int:
    init_db()
    cmd = argv[1] if len(argv) > 1 else "morning-digest"
    if cmd == "morning-digest":
        res = run_morning_whatsapp_digest()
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
