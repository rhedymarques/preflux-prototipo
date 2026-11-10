"""
Conector Híbrido de IA (Gemini 2.5 Flash / OpenAI GPT-4o-mini) + RAG Setorial + Validador JSON Schema.
Implementa a Arquitetura em 3 Camadas da Seção 5 do `PLANO_MVP.md`:
1. Zero-PII Payload: nunca envia razão social, CNPJ, telefone ou e-mail ao provedor de LLM externo;
   utiliza o marcador `{{NEGOCIO}}` e hidrata o nome localmente após o retorno.
2. Trava Determinística de Segurança: quando `marginLocked=True` (causa 'margem' ou modo 'sales_only'),
   bloqueia recomendações primárias de `'promocao'` (desconto) e `'antecipar'` (crédito), rejeitando
   qualquer resposta da LLM que viole a trava.
3. RAG Setorial (Data Flywheel): injeta as taxas reais de sucesso em D+15 (`segment_outcome_stats`)
   no prompt e no ranqueamento determinístico de fallback (< 3 segundos).
"""

from __future__ import annotations

import json
import os
import re
import urllib.request
from typing import Any, Callable, Dict, List, Optional, Tuple


ALL_OPTION_IDS = ("fornecedor", "pixParcelas", "promocao", "antecipar", "gastos")
MARGIN_SAFE_OPTION_IDS = ("fornecedor", "gastos", "pixParcelas")

COPILOT_JSON_SCHEMA: Dict[str, Any] = {
    "type": "OBJECT",
    "required": ["recommendedOptionId", "headline", "why", "whatsappScripts"],
    "properties": {
        "recommendedOptionId": {
            "type": "STRING",
            "enum": list(ALL_OPTION_IDS),
        },
        "headline": {"type": "STRING"},
        "why": {"type": "STRING"},
        "whatsappScripts": {
            "type": "OBJECT",
            "required": list(ALL_OPTION_IDS),
            "properties": {
                "fornecedor": {"type": "STRING"},
                "pixParcelas": {"type": "STRING"},
                "promocao": {"type": "STRING"},
                "antecipar": {"type": "STRING"},
                "gastos": {"type": "STRING"},
            },
        },
    },
}

HttpTransport = Callable[[str, bytes, Dict[str, str], float], bytes]


def _default_http_transport(
    url: str,
    body_bytes: bytes,
    headers: Dict[str, str],
    timeout: float,
) -> bytes:
    req = urllib.request.Request(url, data=body_bytes, headers=headers, method="POST")
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return resp.read()


def get_allowed_options(margin_locked: bool) -> List[str]:
    """Retorna os IDs de opções permitidos pelas travas determinísticas de segurança."""
    return list(MARGIN_SAFE_OPTION_IDS) if margin_locked else list(ALL_OPTION_IDS)


def build_zero_pii_prompt_payload(
    company_state: Dict[str, Any],
    min_point: Dict[str, Any],
    end_point: Dict[str, Any],
    diagnosis: Dict[str, Any],
    rag_stats: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    """
    Constrói o payload estritamente anonimizado (Zero-PII) para envio ao LLM externo.
    Remove nome da empresa, CNPJ, contatos e descrições brutas de terceiros.
    """
    margin_locked = bool(diagnosis.get("marginLocked"))
    allowed = get_allowed_options(margin_locked)

    bills = company_state.get("bills") or []
    largest_bill = max(bills, key=lambda b: float(b.get("amount") or 0.0)) if bills else None
    largest_category = str(largest_bill.get("category") or "Fornecedor") if largest_bill else "Fornecedor"
    largest_amount = round(float(largest_bill.get("amount") or 3500.0), 2) if largest_bill else 3500.0

    min_bal = float(min_point.get("central") or 0.0)
    end_bal = float(end_point.get("central") or 0.0)
    gap = round(abs(min(0.0, min_bal)), 2)

    return {
        "placeholderToken": "{{NEGOCIO}}",
        "segment": str(company_state.get("segment") or "Bar e restaurante"),
        "taxRegime": str(company_state.get("taxRegime") or "Simples Nacional"),
        "coverageMode": "full_cash" if len(bills) > 0 else "sales_only",
        "diagnosisCause": str(diagnosis.get("cause") or "timing"),
        "marginLocked": margin_locked,
        "allowedPrimaryOptions": allowed,
        "metrics": {
            "monthlySalesBrl": round(float(company_state.get("monthlySales") or 50000.0), 2),
            "minBalanceBrl": round(min_bal, 2),
            "minDateIso": str(min_point.get("date") or "2026-09-25"),
            "endBalance60dBrl": round(end_bal, 2),
            "cashGapBrl": gap,
            "largestCommitmentCategory": largest_category,
            "largestCommitmentBrl": largest_amount,
        },
        "sectorFlywheelStats": (rag_stats or {}).get("byOption", {}),
    }


def validate_and_hydrate_copilot_response(
    raw_obj: Any,
    margin_locked: bool,
    business_name: str,
) -> Optional[Dict[str, Any]]:
    """
    Valida se o JSON retornado pelo LLM respeita o JSON Schema e as travas determinísticas (`marginLocked`),
    e substitui localmente o marcador `{{NEGOCIO}}` pelo nome real do empreendimento.
    """
    if not isinstance(raw_obj, dict):
        return None

    allowed = set(get_allowed_options(margin_locked))
    rec_id = str(raw_obj.get("recommendedOptionId") or "").strip()
    if rec_id not in allowed:
        return None

    headline = str(raw_obj.get("headline") or "").strip()
    why = str(raw_obj.get("why") or "").strip()
    if not headline or len(headline) > 220 or not why or len(why) > 500:
        return None

    scripts_raw = raw_obj.get("whatsappScripts")
    if not isinstance(scripts_raw, dict):
        return None

    hydrated_scripts: Dict[str, str] = {}
    safe_name = (business_name or "seu negócio").strip()
    for oid in ALL_OPTION_IDS:
        val = scripts_raw.get(oid)
        if not isinstance(val, str) or not val.strip() or len(val.strip()) > 700:
            return None
        hydrated_scripts[oid] = val.strip().replace("{{NEGOCIO}}", safe_name)

    return {
        "recommendedOptionId": rec_id,
        "headline": headline.replace("{{NEGOCIO}}", safe_name),
        "why": why.replace("{{NEGOCIO}}", safe_name),
        "whatsappScripts": hydrated_scripts,
    }


def _build_system_instruction(zero_pii_payload: Dict[str, Any]) -> str:
    return (
        "Você é o Copiloto Financeiro da Preflux para micro e pequenas empresas brasileiras. "
        "Responda EXCLUSIVAMENTE em JSON válido seguindo o schema solicitado. "
        "NUNCA invente dados pessoais; use literalmente o marcador {{NEGOCIO}} onde o nome da empresa apareceria. "
        f"Contexto quantitativo anonimizado (Zero-PII): {json.dumps(zero_pii_payload, ensure_ascii=False)}"
    )


def call_external_llm_copilot(
    zero_pii_payload: Dict[str, Any],
    business_name: str,
    timeout: float = 3.0,
    transport: Optional[HttpTransport] = None,
) -> Tuple[Optional[Dict[str, Any]], str]:
    """
    Tenta consultar Gemini 2.5 Flash (se `GEMINI_API_KEY` definida) ou GPT-4o-mini (se `OPENAI_API_KEY` definida)
    com timeout rígido de 3 segundos e validação de JSON Schema + travas determinísticas.
    Retorna `(hydrated_result_or_None, provider_status)`.
    """
    http_fn = transport or _default_http_transport
    margin_locked = bool(zero_pii_payload.get("marginLocked"))
    gemini_key = os.environ.get("GEMINI_API_KEY", "").strip()
    openai_key = os.environ.get("OPENAI_API_KEY", "").strip()

    prompt_text = _build_system_instruction(zero_pii_payload)

    if gemini_key:
        url = (
            "https://generativelanguage.googleapis.com/v1beta/models/"
            f"gemini-2.5-flash:generateContent?key={gemini_key}"
        )
        body = {
            "contents": [{"role": "user", "parts": [{"text": prompt_text}]}],
            "generationConfig": {
                "temperature": 0.2,
                "responseMimeType": "application/json",
                "responseSchema": COPILOT_JSON_SCHEMA,
            },
        }
        try:
            raw_bytes = http_fn(
                url,
                json.dumps(body).encode("utf-8"),
                {"Content-Type": "application/json"},
                timeout,
            )
            envelope = json.loads(raw_bytes.decode("utf-8"))
            text_part = (
                envelope.get("candidates", [{}])[0]
                .get("content", {})
                .get("parts", [{}])[0]
                .get("text", "")
            )
            parsed = json.loads(text_part) if isinstance(text_part, str) else text_part
            validated = validate_and_hydrate_copilot_response(parsed, margin_locked, business_name)
            if validated:
                return validated, "gemini-2.5-flash"
            return None, "fallback-after-gemini-validation-error"
        except Exception:
            return None, "fallback-after-gemini-timeout-or-error"

    if openai_key:
        url = "https://api.openai.com/v1/chat/completions"
        body = {
            "model": "gpt-4o-mini",
            "temperature": 0.2,
            "messages": [
                {
                    "role": "system",
                    "content": "Responda apenas em JSON válido com as chaves recommendedOptionId, headline, why e whatsappScripts.",
                },
                {"role": "user", "content": prompt_text},
            ],
            "response_format": {"type": "json_object"},
        }
        try:
            raw_bytes = http_fn(
                url,
                json.dumps(body).encode("utf-8"),
                {
                    "Content-Type": "application/json",
                    "Authorization": f"Bearer {openai_key}",
                },
                timeout,
            )
            envelope = json.loads(raw_bytes.decode("utf-8"))
            content_str = (
                envelope.get("choices", [{}])[0]
                .get("message", {})
                .get("content", "")
            )
            parsed = json.loads(content_str) if isinstance(content_str, str) else content_str
            validated = validate_and_hydrate_copilot_response(parsed, margin_locked, business_name)
            if validated:
                return validated, "gpt-4o-mini"
            return None, "fallback-after-openai-validation-error"
        except Exception:
            return None, "fallback-after-openai-timeout-or-error"

    return None, "deterministic-local-copilot"


def select_best_option_with_rag(
    diagnosis: Dict[str, Any],
    min_balance: float,
    rag_stats: Optional[Dict[str, Any]] = None,
) -> Tuple[str, Optional[float]]:
    """
    Seleciona a melhor opção respeitando as travas determinísticas (`marginLocked`)
    e ponderando a taxa histórica de sucesso em D+15 (`sectorFlywheelStats`) quando disponível.
    """
    margin_locked = bool(diagnosis.get("marginLocked"))
    cause = str(diagnosis.get("cause") or "timing")
    allowed = get_allowed_options(margin_locked)

    # Prioridade base determinística segundo diagnóstico de causa-raiz
    if cause == "margem" or margin_locked:
        base_ranking = ["fornecedor", "gastos", "pixParcelas"]
    elif min_balance < 0:
        base_ranking = ["fornecedor", "pixParcelas", "promocao", "antecipar", "gastos"]
    else:
        base_ranking = ["pixParcelas", "fornecedor", "gastos", "promocao", "antecipar"]

    by_opt = (rag_stats or {}).get("byOption") or {}
    best_id = base_ranking[0]
    best_score = -1.0
    best_success_rate: Optional[float] = None

    for rank_idx, oid in enumerate(base_ranking):
        if oid not in allowed:
            continue
        prior_score = 1.0 - (rank_idx * 0.12)
        stat = by_opt.get(oid) or {}
        sr = stat.get("successRate")
        mc = int(stat.get("measuredCount") or 0)
        # Se houver casos medidos em D+15 no setor, combina prior determinístico com evidência empírica
        if sr is not None and mc >= 1:
            empirical_weight = min(0.65, 0.25 * mc)
            score = (1.0 - empirical_weight) * prior_score + empirical_weight * float(sr)
        else:
            score = prior_score

        if score > best_score:
            best_score = score
            best_id = oid
            best_success_rate = float(sr) if sr is not None else None

    return best_id, best_success_rate


def contains_pii_leak(payload_json: str, sensitive_values: List[str]) -> bool:
    """Utilitário de auditoria Zero-PII: verifica se algum valor sensível ou CPF/CNPJ vazou no payload."""
    for val in sensitive_values:
        clean = (val or "").strip()
        if len(clean) >= 3 and clean.lower() in payload_json.lower():
            return True
    if re.search(r"\b\d{3}\.\d{3}\.\d{3}-\d{2}\b", payload_json):
        return True
    if re.search(r"\b\d{2}\.\d{3}\.\d{3}/\d{4}-\d{2}\b", payload_json):
        return True
    return False
