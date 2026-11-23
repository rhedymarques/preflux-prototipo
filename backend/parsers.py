"""
Parsers de Ingestão Real (.OFX e .CSV), Higienização LGPD (Zero-PII) e
Motor de Conciliação Anti-Dupla-Contagem (Extrato Bancário vs. Liquidação de Maquininhas).
"""

from __future__ import annotations

import re
from datetime import date
from typing import Any, Dict, List, Optional


# Rubricas típicas de liquidação de adquirentes e apps de delivery em extratos bancários brasileiros
ACQUIRER_KEYWORDS = (
    "CIELO",
    "REDE",
    "REDECARD",
    "STONE",
    "PAGSEGURO",
    "PAGBANK",
    "GETNET",
    "SAFRAPAY",
    "INFINITEPAY",
    "MERCADOPAGO",
    "MERCADO PAGO",
    "SUMUP",
    "SIPAG",
    "VERO",
    "IFOOD",
    "99FOOD",
    "RAPPI",
)


def sanitize_description_lgpd(raw_desc: str) -> str:
    """
    Higieniza descrições de extratos bancários removendo CPFs, CNPJs e dados sensíveis de terceiros
    no momento da ingestão (Conformidade LGPD Zero-PII).
    """
    if not raw_desc:
        return "Lançamento"
    text = raw_desc.strip()
    # Mascara padrões de CPF (000.000.000-00) e CNPJ (00.000.000/0000-00) ou sequências de 11/14 dígitos
    text = re.sub(r"\b\d{3}\.?\d{3}\.?\d{3}-?\d{2}\b", "[DOC-OCULTO]", text)
    text = re.sub(r"\b\d{2}\.?\d{3}\.?\d{3}/?\d{4}-?\d{2}\b", "[CNPJ-OCULTO]", text)
    return text[:80]


def is_acquirer_settlement(description: str) -> bool:
    """
    Detecta se uma entrada de extrato bancário é uma liquidação de vendas de maquininha/delivery.
    Usado pelo Motor de Conciliação para atualizar o saldo bancário sem contar vendas duas vezes.
    """
    upper = (description or "").upper()
    return any(kw in upper for kw in ACQUIRER_KEYWORDS)


def _extract_ofx_tag(block: str, tag: str) -> Optional[str]:
    """Extrai o valor de uma tag OFX tanto no formato SGML (OFX 1.x) quanto XML (OFX 2.x)."""
    pattern = rf"<{tag}>\s*([^<\r\n]+)"
    match = re.search(pattern, block, flags=re.IGNORECASE)
    if match:
        return match.group(1).strip()
    return None


def _parse_ofx_date(raw: Optional[str]) -> str:
    """Converte data OFX (YYYYMMDDHHMMSS...) para YYYY-MM-DD."""
    if not raw:
        return "2026-09-15"
    digits = re.sub(r"\D", "", raw)
    if len(digits) >= 8:
        y, m, d = digits[:4], digits[4:6], digits[6:8]
        try:
            date(int(y), int(m), int(d))
            return f"{y}-{m}-{d}"
        except ValueError:
            pass
    return "2026-09-15"


def parse_Numeric_brl(raw: str) -> float:
    """Converte string numérica em formato BRL ('1.250,50') ou internacional ('1250.50') para float."""
    if not raw:
        return 0.0
    clean = re.sub(r"^R\$\s*", "", raw.strip(), flags=re.IGNORECASE)
    sign = -1.0 if clean.startswith("-") else 1.0
    if "," in clean and "." in clean:
        # Decide se o último separador é vírgula (BR) ou ponto (US)
        if clean.rfind(",") > clean.rfind("."):
            clean = clean.replace(".", "").replace(",", ".")
        else:
            clean = clean.replace(",", "")
    elif "," in clean:
        clean = clean.replace(",", ".")
    clean = re.sub(r"[^\d.]", "", clean)
    try:
        return sign * float(clean)
    except ValueError:
        return 0.0


def _normalize_iso_date(raw: str) -> str:
    """Normaliza datas 'YYYY-MM-DD' ou 'DD/MM/YYYY' para 'YYYY-MM-DD'."""
    s = (raw or "").strip()
    m_iso = re.match(r"^(\d{4})-(\d{2})-(\d{2})", s)
    if m_iso:
        return f"{m_iso.group(1)}-{m_iso.group(2)}-{m_iso.group(3)}"
    m_br = re.match(r"^(\d{2})/(\d{2})/(\d{4})", s)
    if m_br:
        return f"{m_br.group(3)}-{m_br.group(2)}-{m_br.group(1)}"
    return "2026-09-15"


def _daily_history_without_bills(
    daily_agg: Dict[str, Dict[str, Any]], bill_keys: set
) -> List[Dict[str, Any]]:
    """
    Totais diários para o treino do modelo. As saídas atribuídas às contas fixas escolhidas ficam
    de fora de `outflow` (e aparecem em `billOutflow`): a previsão já desconta essas contas no
    vencimento, e mantê-las no histórico operacional seria contá-las duas vezes.
    """
    history: List[Dict[str, Any]] = []
    for d, vals in sorted(daily_agg.items()):
        bill_out = sum(v for k, v in (vals.get("byKey") or {}).items() if k in bill_keys)
        operating_out = max(0.0, vals["outflow"] - bill_out)
        history.append(
            {
                "date": d,
                "inflow": round(vals["inflow"], 2),
                "outflow": round(operating_out, 2),
                "billOutflow": round(bill_out, 2),
                "netFlow": round(vals["inflow"] - operating_out, 2),
            }
        )
    return history


def parse_ofx(content: str, file_name: str = "extrato.ofx") -> Dict[str, Any]:
    """
    Parser Universal de arquivos .OFX (Itaú, Bradesco, BB, Santander, Caixa, Nubank PJ, Inter, Cora, Sicredi, Stone).
    Extrai saldo final (<LEDGERBAL>), transações (<STMTTRN>), identifica liquidações de adquirentes
    para prevenção de dupla contagem, infere compromissos recorrentes e agrega histórico diário.
    """
    if not content or ("<OFX" not in content.upper() and "<STMTTRN>" not in content.upper()):
        return {
            "success": False,
            "error": "Arquivo .OFX inválido ou sem blocos <STMTTRN>.",
            "fileName": file_name,
        }

    bank_id = _extract_ofx_tag(content, "BANKID") or "BANCO-PJ"
    acct_id = _extract_ofx_tag(content, "ACCTID") or "CONTA-PJ"

    ledger_bal_val: Optional[float] = None
    ledger_bal_date: Optional[str] = None
    ledger_match = re.search(
        r"<LEDGERBAL>(.*?)(?:</LEDGERBAL>|<AVAILBAL>|</STMTRS>|$)",
        content,
        flags=re.IGNORECASE | re.DOTALL,
    )
    if ledger_match:
        balamt_raw = _extract_ofx_tag(ledger_match.group(1), "BALAMT")
        if balamt_raw is not None:
            ledger_bal_val = parse_Numeric_brl(balamt_raw)
        # Dia a que o saldo se refere (<DTASOF>), para a data do saldo não virar "hoje" à força.
        asof_raw = _extract_ofx_tag(ledger_match.group(1), "DTASOF") or ""
        asof_m = re.match(r"(\d{4})(\d{2})(\d{2})", asof_raw)
        if asof_m:
            try:
                ledger_bal_date = date(int(asof_m.group(1)), int(asof_m.group(2)), int(asof_m.group(3))).isoformat()
            except ValueError:
                ledger_bal_date = None

    # Extrai blocos <STMTTRN>
    trn_blocks = re.findall(
        r"<STMTTRN>(.*?)(?:</STMTTRN>|(?=<STMTTRN>)|(?=</BANKTRANLIST>)|$)",
        content,
        flags=re.IGNORECASE | re.DOTALL,
    )

    transactions: List[Dict[str, Any]] = []
    total_inflow = 0.0
    total_outflow = 0.0
    acquirer_settlement_total = 0.0
    acquirer_settlement_count = 0
    bills_map: Dict[str, Dict[str, Any]] = {}
    daily_agg: Dict[str, Dict[str, float]] = {}
    unique_dates = set()

    for idx, block in enumerate(trn_blocks):
        amt_raw = _extract_ofx_tag(block, "TRNAMT")
        if amt_raw is None:
            continue
        signed_amt = parse_Numeric_brl(amt_raw)
        if abs(signed_amt) < 0.01:
            continue

        trn_type = (_extract_ofx_tag(block, "TRNTYPE") or "").upper()
        dt_posted = _parse_ofx_date(_extract_ofx_tag(block, "DTPOSTED"))
        fitid = _extract_ofx_tag(block, "FITID") or f"ofx-{idx + 1}"
        memo = _extract_ofx_tag(block, "MEMO") or _extract_ofx_tag(block, "NAME") or f"Lançamento {idx + 1}"
        clean_desc = sanitize_description_lgpd(memo)

        is_out = signed_amt < 0 or trn_type in ("DEBIT", "PAYMENT", "FEE", "XFER_OUT")
        amount = abs(signed_amt)
        unique_dates.add(dt_posted)
        day_bucket = daily_agg.setdefault(dt_posted, {"inflow": 0.0, "outflow": 0.0})

        acquirer_flag = (not is_out) and is_acquirer_settlement(clean_desc)
        if is_out:
            total_outflow += amount
            day_bucket["outflow"] += amount
            day_num = int(dt_posted.split("-")[2])
            bill_label = re.sub(r"^(PAGTO|BOLETO|DEB\s*AUT|PIX\s*ENVIADO)\s*[-:]?\s*", "", clean_desc, flags=re.IGNORECASE).strip() or clean_desc
            bill_key = f"{bill_label[:28]}-{day_num}"
            by_key = day_bucket.setdefault("byKey", {})
            by_key[bill_key] = by_key.get(bill_key, 0.0) + amount
            if bill_key in bills_map:
                bills_map[bill_key]["amount"] += amount
            else:
                bills_map[bill_key] = {
                    "id": f"ofx-bill-{len(bills_map) + 1}",
                    "label": bill_label[:32],
                    "amount": amount,
                    "day": min(28, max(1, day_num)),
                }
        else:
            total_inflow += amount
            day_bucket["inflow"] += amount
            if acquirer_flag:
                acquirer_settlement_total += amount
                acquirer_settlement_count += 1

        transactions.append(
            {
                "id": fitid,
                "date": dt_posted,
                "desc": clean_desc,
                "type": "saida" if is_out else "entrada",
                "amount": round(amount, 2),
                "reconciledAcquirer": acquirer_flag,
            }
        )

    if not transactions:
        return {
            "success": False,
            "error": "Nenhuma transação financeira válida foi encontrada no arquivo .OFX.",
            "fileName": file_name,
        }

    top_bills = sorted(bills_map.items(), key=lambda kv: kv[1]["amount"], reverse=True)[:6]
    sorted_bills = [b for _, b in top_bills]
    for b in sorted_bills:
        b["amount"] = round(b["amount"])

    daily_history = _daily_history_without_bills(daily_agg, {key for key, _ in top_bills})

    # Estima faturamento mensal com base no horizonte de dias observado no extrato
    days_span = max(1, len(unique_dates))
    estimated_monthly_sales = round(total_inflow * (30.0 / min(30, max(7, days_span)))) if total_inflow > 0 else 0
    coverage_mode = "full_cash" if (total_outflow > 0 and len(sorted_bills) > 0) else "sales_only"

    return {
        "success": True,
        "fileName": file_name,
        "bankId": bank_id,
        "accountId": acct_id[-4:] if len(acct_id) >= 4 else acct_id,
        "ledgerBalance": round(ledger_bal_val, 2) if ledger_bal_val is not None else None,
        "ledgerBalanceDate": ledger_bal_date,
        "totalRows": len(trn_blocks),
        "validRows": len(transactions),
        "historyDaysObserved": len(unique_dates),
        "totalInflow": round(total_inflow),
        "totalOutflow": round(total_outflow),
        "acquirerSettlementTotal": round(acquirer_settlement_total),
        "acquirerSettlementCount": acquirer_settlement_count,
        "estimatedMonthlySales": estimated_monthly_sales,
        "coverageMode": coverage_mode,
        "bills": sorted_bills,
        "dailyHistory": daily_history,
        "sampleEntries": transactions[:8],
    }


def parse_csv_backend(text: str, file_name: str = "planilha.csv") -> Dict[str, Any]:
    """
    Parser de planilhas .CSV no backend com detecção automática de separador (',', ';', '\\t'),
    higienização LGPD, deduplicação de liquidações de maquininhas e classificação de cobertura.
    """
    if not text or not text.strip():
        return {"success": False, "error": "O arquivo CSV está vazio.", "fileName": file_name}

    lines = [ln.strip() for ln in text.splitlines() if ln.strip() and not ln.strip().startswith("#")]
    if not lines:
        return {"success": False, "error": "Nenhuma linha válida encontrada.", "fileName": file_name}

    first = lines[0]
    sep = ";" if first.count(";") > first.count(",") and first.count(";") >= first.count("\t") else ("\t" if first.count("\t") > first.count(",") else ",")

    def split_row(line: str) -> List[str]:
        parts: List[str] = []
        curr = ""
        in_q = False
        for ch in line:
            if ch == '"':
                in_q = not in_q
            elif ch == sep and not in_q:
                parts.append(curr.strip())
                curr = ""
            else:
                curr += ch
        parts.append(curr.strip())
        return parts

    headers = [re.sub(r"[^a-z0-9_]", "", h.lower()) for h in split_row(first)]
    date_idx = next((i for i, h in enumerate(headers) if h in ("data", "date", "dia", "vencimento")), 0)
    desc_idx = next((i for i, h in enumerate(headers) if h in ("descricao", "desc", "historico", "label", "titulo")), 1)
    type_idx = next((i for i, h in enumerate(headers) if h in ("tipo", "type", "natureza", "dc", "operacao")), 2)
    amt_idx = next((i for i, h in enumerate(headers) if h in ("valor", "valor_brl", "amount", "total", "saldo")), len(headers) - 1)

    start_row = 0 if (any(ch.isdigit() for ch in first) and "data" not in headers and "valor" not in headers) else 1

    total_inflow = 0.0
    total_outflow = 0.0
    valid_rows = 0
    acquirer_count = 0
    bills_map: Dict[str, Dict[str, Any]] = {}
    daily_agg: Dict[str, Dict[str, float]] = {}
    sample_entries: List[Dict[str, Any]] = []
    unique_dates = set()

    for idx in range(start_row, len(lines)):
        cells = split_row(lines[idx])
        if len(cells) < 2:
            continue
        raw_date = cells[date_idx] if date_idx < len(cells) else "2026-09-15"
        raw_desc = cells[desc_idx] if desc_idx < len(cells) else f"Lançamento {idx}"
        raw_type = (cells[type_idx] if type_idx < len(cells) else "").lower()
        raw_amt = cells[amt_idx] if amt_idx < len(cells) else ""

        signed = parse_Numeric_brl(raw_amt)
        amt = abs(signed)
        if amt <= 0:
            continue

        is_out = (
            signed < 0
            or "saida" in raw_type
            or "debito" in raw_type
            or "despesa" in raw_type
            or "pagamento" in raw_type
            or raw_type.startswith("d")
        )
        clean_desc = sanitize_description_lgpd(raw_desc)
        unique_dates.add(raw_date)
        iso_dt = _normalize_iso_date(raw_date)
        day_bucket = daily_agg.setdefault(iso_dt, {"inflow": 0.0, "outflow": 0.0})
        acquirer_flag = (not is_out) and is_acquirer_settlement(clean_desc)

        if is_out:
            total_outflow += amt
            day_bucket["outflow"] += amt
            m_iso = re.match(r"^\d{4}-\d{2}-(\d{2})$", raw_date.strip())
            m_br = re.match(r"^(\d{2})/\d{2}/\d{4}$", raw_date.strip())
            day_num = int(m_iso.group(1)) if m_iso else (int(m_br.group(1)) if m_br else 15)
            day_num = min(28, max(1, day_num))
            key = f"{clean_desc[:28]}-{day_num}"
            by_key = day_bucket.setdefault("byKey", {})
            by_key[key] = by_key.get(key, 0.0) + amt
            if key in bills_map:
                bills_map[key]["amount"] += amt
            else:
                bills_map[key] = {
                    "id": f"csv-bill-{len(bills_map) + 1}",
                    "label": clean_desc[:32],
                    "amount": amt,
                    "day": day_num,
                }
        else:
            total_inflow += amt
            day_bucket["inflow"] += amt
            if acquirer_flag:
                acquirer_count += 1

        valid_rows += 1
        if len(sample_entries) < 8:
            sample_entries.append(
                {
                    "date": raw_date,
                    "desc": clean_desc,
                    "type": "saida" if is_out else "entrada",
                    "amount": round(amt, 2),
                    "reconciledAcquirer": acquirer_flag,
                }
            )

    if valid_rows == 0:
        return {
            "success": False,
            "error": "Nenhum valor numérico válido identificado na planilha.",
            "fileName": file_name,
        }

    top_bills = sorted(bills_map.items(), key=lambda kv: kv[1]["amount"], reverse=True)[:6]
    sorted_bills = [b for _, b in top_bills]
    for b in sorted_bills:
        b["amount"] = round(b["amount"])

    daily_history = _daily_history_without_bills(daily_agg, {key for key, _ in top_bills})

    estimated_monthly_sales = round(total_inflow * 4.3) if (0 < valid_rows <= 7 and total_inflow > 0) else round(total_inflow)
    coverage_mode = "full_cash" if (total_outflow > 0 and len(sorted_bills) > 0) else "sales_only"

    return {
        "success": True,
        "fileName": file_name,
        "totalRows": len(lines) - start_row,
        "validRows": valid_rows,
        "historyDaysObserved": len(unique_dates),
        "totalInflow": round(total_inflow),
        "totalOutflow": round(total_outflow),
        "acquirerSettlementCount": acquirer_count,
        "estimatedMonthlySales": estimated_monthly_sales,
        "coverageMode": coverage_mode,
        "bills": sorted_bills,
        "dailyHistory": daily_history,
        "sampleEntries": sample_entries,
    }
