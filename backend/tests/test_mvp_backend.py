"""
Suíte de Testes Automatizados do Backend do MVP Preflux (Fases 1 e 2 + IA/Data Flywheel).
Valida:
1. Calendário Bancário FEBRABAN (deslocamento de fim de semana e feriado 07/09, 12/10, 02/11 e 5º dia útil).
2. Parser Universal .OFX (leitura de LEDGERBAL, STMTTRN, higienização LGPD Zero-PII e detecção de liquidação Cielo/Stone/iFood).
3. Autenticação OTP sem senha + Isolamento Multi-Tenant estrito entre duas empresas diferentes.
4. Motor de Previsão (Modo Parcial 'sales_only' vs. 'full_cash', Cold-Start em 3 estágios e geração de scripts WhatsApp / Outcomes).
"""

from __future__ import annotations

import json
import os
import tempfile
import time
import unittest
from datetime import date, timedelta

from backend.calendar_br import build_regime_bills, current_reference_date, is_business_day, next_business_day, nth_business_day
from backend.db import (
    create_otp_code,
    get_company_state,
    init_db,
    upsert_company_profile,
    verify_otp_and_create_session,
)
from backend.engine import generate_mvp_forecast, resolve_cold_start_stage
from backend.parsers import parse_csv_backend, parse_ofx


SAMPLE_OFX = """OFXHEADER:100
DATA:OFXSGML
VERSION:102
<OFX>
<BANKMSGSRSV1>
<STMTTRNRS>
<STMTRS>
<BANKACCTFROM>
<BANKID>0341
<ACCTID>998877-5
<ACCTTYPE>CHECKING
</BANKACCTFROM>
<BANKTRANLIST>
<STMTTRN>
<TRNTYPE>CREDIT
<DTPOSTED>20260914120000[-3:BRT]
<TRNAMT>4850.00
<FITID>20260914001
<MEMO>LIQUIDACAO CIELO CREDITO
</STMTTRN>
<STMTTRN>
<TRNTYPE>CREDIT
<DTPOSTED>20260915120000[-3:BRT]
<TRNAMT>2100.50
<FITID>20260915002
<MEMO>PIX RECEBIDO CLIENTE CPF 123.456.789-00
</STMTTRN>
<STMTTRN>
<TRNTYPE>DEBIT
<DTPOSTED>20260905120000[-3:BRT]
<TRNAMT>-3400.00
<FITID>20260905003
<MEMO>PAGTO BOLETO ALUGUEL IMOVEL
</STMTTRN>
<STMTTRN>
<TRNTYPE>DEBIT
<DTPOSTED>20260910120000[-3:BRT]
<TRNAMT>-5100.00
<FITID>20260910004
<MEMO>BOLETO FORNECEDOR BEBIDAS
</STMTTRN>
</BANKTRANLIST>
<LEDGERBAL>
<BALAMT>6420.75
<DTASOF>20260915180000
</LEDGERBAL>
</STMTRS>
</STMTTRNRS>
</BANKMSGSRSV1>
</OFX>
"""


class TestPrefluxMvpBackend(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp_db = tempfile.NamedTemporaryFile(suffix=".db", delete=False)
        self.tmp_db.close()
        init_db(self.tmp_db.name)

    def tearDown(self) -> None:
        if os.path.exists(self.tmp_db.name):
            os.unlink(self.tmp_db.name)

    def test_febraban_banking_calendar(self) -> None:
        # 07/09/2026 é segunda-feira (Independência do Brasil) -> deve deslocar para 08/09/2026 (terça)
        indep = date(2026, 9, 7)
        self.assertFalse(is_business_day(indep))
        self.assertEqual(next_business_day(indep), date(2026, 9, 8))

        # Sábado 05/09/2026 -> como segunda 07/09 é feriado, o próximo dia útil bancário é terça 08/09!
        sat = date(2026, 9, 5)
        self.assertEqual(next_business_day(sat), date(2026, 9, 8))

        # 5º dia útil de setembro/2026 (01 ter, 02 qua, 03 qui, 04 sex, 07 feriado, 08 ter = 5º dia útil)
        self.assertEqual(nth_business_day(2026, 9, 5), date(2026, 9, 8))

        # Templates fiscais MEI e Simples Nacional
        mei_bills = build_regime_bills("MEI", 12000)
        simples_bills = build_regime_bills("Simples Nacional", 65000)
        self.assertGreaterEqual(len(mei_bills), 4)
        self.assertGreaterEqual(len(simples_bills), 6)

    def test_ofx_parser_and_acquirer_deduplication_and_lgpd(self) -> None:
        res = parse_ofx(SAMPLE_OFX, "itau_setembro.ofx")
        self.assertTrue(res["success"])
        self.assertEqual(res["bankId"], "0341")
        self.assertAlmostEqual(res["ledgerBalance"], 6420.75)
        self.assertEqual(res["validRows"], 4)
        # Deve detectar a liquidação Cielo para evitar dupla contagem
        self.assertEqual(res["acquirerSettlementCount"], 1)
        self.assertEqual(res["acquirerSettlementTotal"], 4850)
        # Deve mascarar o CPF na descrição (LGPD Zero-PII)
        descriptions = " | ".join(e["desc"] for e in res["sampleEntries"])
        self.assertNotIn("123.456.789-00", descriptions)
        self.assertIn("[DOC-OCULTO]", descriptions)
        self.assertEqual(res["coverageMode"], "full_cash")
        self.assertEqual(len(res["bills"]), 2)

    def test_multi_tenant_isolation_and_otp_auth(self) -> None:
        code_a = create_otp_code("ana@padaria.com.br", db_path=self.tmp_db.name)
        sess_a = verify_otp_and_create_session(
            "ana@padaria.com.br",
            code_a,
            business_name="Padaria da Ana",
            db_path=self.tmp_db.name,
        )
        self.assertIsNotNone(sess_a)

        code_b = create_otp_code("leo@bardoleo.com.br", db_path=self.tmp_db.name)
        sess_b = verify_otp_and_create_session(
            "leo@bardoleo.com.br",
            code_b,
            business_name="Bar do Léo",
            db_path=self.tmp_db.name,
        )
        self.assertIsNotNone(sess_b)

        comp_a_id = sess_a["company"]["id"]
        user_a_id = sess_a["user"]["id"]
        comp_b_id = sess_b["company"]["id"]
        user_b_id = sess_b["user"]["id"]

        # Usuário A não consegue ler nem alterar a empresa do Usuário B (Isolamento Multi-Tenant)
        cross_read = get_company_state(comp_b_id, user_a_id, db_path=self.tmp_db.name)
        self.assertIsNone(cross_read)
        cross_write = upsert_company_profile(
            comp_b_id,
            user_a_id,
            {"name": "Invasão"},
            db_path=self.tmp_db.name,
        )
        self.assertIsNone(cross_write)

        # Usuário B mantém seus próprios dados intactos
        own_read = get_company_state(comp_b_id, user_b_id, db_path=self.tmp_db.name)
        self.assertEqual(own_read["name"], "Bar do Léo")

    def test_forecast_engine_sales_only_guardrail_and_cold_start(self) -> None:
        stage0 = resolve_cold_start_stage(7, "Menos de 6 meses")
        stage1 = resolve_cold_start_stage(45, "De 6 meses a 2 anos")
        stage2 = resolve_cold_start_stage(120, "Mais de 2 anos")
        self.assertEqual(stage0["stage"], "stage_0_cold_start")
        self.assertEqual(stage1["stage"], "stage_1_warmup")
        self.assertEqual(stage2["stage"], "stage_2_mature")
        self.assertGreater(stage0["dispersionMultiplier"], stage1["dispersionMultiplier"])
        self.assertGreater(stage1["dispersionMultiplier"], stage2["dispersionMultiplier"])

        # Modo Somente Vendas (sem contas fixas): deve acionar trava de segurança
        sales_only_state = {
            "name": "Loja Teste",
            "segment": "Loja de roupas",
            "tenure": "Mais de 2 anos",
            "initialBalance": 5000.0,
            "monthlySales": 60000.0,
            "historyDays": 30,
            "bills": [],
            "entries": [],
            "paid": [],
        }
        res_partial = generate_mvp_forecast(sales_only_state)
        self.assertEqual(res_partial["coverageMode"], "sales_only")
        self.assertTrue(res_partial["diagnosis"]["marginLocked"])

        # Modo Caixa Completo: gera 60 dias e scripts de WhatsApp acionáveis
        full_state = {
            **sales_only_state,
            "bills": [
                {"id": "aluguel", "label": "Aluguel", "amount": 4000.0, "day": 5},
                {"id": "forn", "label": "Fornecedor Tecidos", "amount": 18000.0, "day": 7},
            ],
        }
        res_full = generate_mvp_forecast(full_state)
        self.assertEqual(res_full["coverageMode"], "full_cash")
        self.assertEqual(len(res_full["forecast"]), 60)
        self.assertIn("fornecedor", res_full["recommendations"]["whatsappScripts"])

    def test_csv_parser_backend(self) -> None:
        csv_text = "\n".join(
            [
                "data;descricao;tipo;valor_brl",
                "15/09/2026;Liquidacao Stone Débito;entrada;R$ 1.800,00",
                "20/09/2026;Boleto Fornecedor;saida;R$ 2.500,00",
            ]
        )
        parsed = parse_csv_backend(csv_text, "setembro.csv")
        self.assertTrue(parsed["success"])
        self.assertEqual(parsed["acquirerSettlementCount"], 1)
        self.assertEqual(parsed["coverageMode"], "full_cash")

    def test_fastapi_route_handlers_flow(self) -> None:
        os.environ["PREFLUX_SQLITE_PATH"] = self.tmp_db.name
        import backend.db as db_mod
        db_mod.DEFAULT_DB_PATH = self.tmp_db.name
        from backend.app import (
            AuthCodeRequest,
            AuthVerifyRequest,
            FileImportRequest,
            OutcomeCreate,
            health_check,
            import_ofx_statement,
            record_action_outcome,
            request_login_code,
            verify_login_code,
        )

        h = health_check()
        self.assertEqual(h["status"], "ok")

        req_res = request_login_code(AuthCodeRequest(contact="contato@preflux.com.br", businessName="Cafeteria Sol"))
        self.assertTrue(req_res["ok"])
        self.assertIsNotNone(req_res["devCode"])

        ver_res = verify_login_code(
            AuthVerifyRequest(
                contact="contato@preflux.com.br",
                code=req_res["devCode"],
                businessName="Cafeteria Sol",
            )
        )
        self.assertTrue(ver_res["ok"])
        token = ver_res["token"]

        ofx_res = import_ofx_statement(
            FileImportRequest(fileName="itau.ofx", content=SAMPLE_OFX, persistToCompany=True),
            authorization=f"Bearer {token}",
        )
        self.assertTrue(ofx_res["ok"])
        self.assertAlmostEqual(ofx_res["company"]["initialBalance"], 6420.75)
        # O saldo vale para o fim de 15/09 (DTASOF): a data do saldo é o dia seguinte, limitada a hoje.
        self.assertEqual(ofx_res["parsed"]["ledgerBalanceDate"], "2026-09-15")
        self.assertEqual(
            ofx_res["company"]["balanceDate"],
            min(date(2026, 9, 16), current_reference_date()).isoformat(),
        )

        out_res = record_action_outcome(
            OutcomeCreate(
                segment="Bar e restaurante",
                diagnosisCause="timing",
                optionId="fornecedor",
                minBalanceBefore=-1200.0,
                estimatedEffect=2400.0,
                notes="Renegociação via WhatsApp",
            ),
            authorization=f"Bearer {token}",
        )
        self.assertTrue(out_res["ok"])

    def test_walk_forward_model_and_monte_carlo_2000_paths(self) -> None:
        from datetime import timedelta

        start_dt = date(2026, 9, 15)
        daily_history = []
        for idx in range(35):
            d_curr = start_dt - timedelta(days=35 - idx)
            inflow = (
                2200.0
                + (550.0 if d_curr.weekday() in (4, 5) else 0.0)
                + (380.0 if not is_business_day(d_curr - timedelta(days=1)) and is_business_day(d_curr) else 0.0)
                + (idx * 12.5)
            )
            outflow = 920.0 + (410.0 if d_curr.day in (5, 10, 15, 20) else 0.0)
            daily_history.append(
                {
                    "date": d_curr.isoformat(),
                    "inflow": inflow,
                    "outflow": outflow,
                    "netFlow": inflow - outflow,
                }
            )
        state = {
            "id": "comp-rf-test",
            "name": "Restaurante Sabor Real",
            "segment": "Bar e restaurante",
            "tenure": "Mais de 2 anos",
            "initialBalance": 3800.0,
            "monthlySales": 64000.0,
            "historyDays": 95,
            "bills": [
                {"id": "aluguel", "label": "Aluguel", "amount": 4500.0, "day": 5},
                {"id": "forn", "label": "Fornecedor Carnes", "amount": 6800.0, "day": 10},
            ],
            "entries": [],
            "paid": [],
            "dailyHistory": daily_history,
        }
        res = generate_mvp_forecast(state, base_date=start_dt)
        self.assertEqual(res["monteCarlo"]["paths"], 2000)
        self.assertEqual(res["model"]["historySource"], "observed_statement")
        self.assertEqual(res["model"]["trees"], 100)
        self.assertGreater(res["model"]["baselineMae"], 0.0)
        self.assertLessEqual(res["model"]["mae"], res["model"]["baselineMae"] * 1.05)

        for pt in res["forecast"]:
            self.assertLessEqual(pt["lower"], pt["central"])
            self.assertLessEqual(pt["central"], pt["upper"])

        self.assertGreaterEqual(res["monteCarlo"]["probNegativeAtMin"], 0.0)
        self.assertLessEqual(res["monteCarlo"]["probNegativeAtMin"], 1.0)

    def test_llm_http_connector_zero_pii_and_guardrail_fallback(self) -> None:
        import json
        from backend.ai_client import contains_pii_leak

        captured_payloads: list[str] = []

        def fake_gemini_valid(url: str, body: bytes, headers: dict, timeout: float) -> bytes:
            body_str = body.decode("utf-8")
            captured_payloads.append(body_str)
            llm_json = {
                "recommendedOptionId": "fornecedor",
                "headline": "Renegociar boleto principal do {{NEGOCIO}}",
                "why": "O {{NEGOCIO}} tem faturamento saudável, mas precisa alinhar vencimento.",
                "whatsappScripts": {
                    "fornecedor": "Olá fornecedor, aqui é do {{NEGOCIO}}, podemos dividir em 2x?",
                    "pixParcelas": "Desconto no Pix hoje no {{NEGOCIO}}!",
                    "promocao": "Semana especial no {{NEGOCIO}}.",
                    "antecipar": "Antecipar só o estritamente necessário no {{NEGOCIO}}.",
                    "gastos": "Segurar compras extras no {{NEGOCIO}}.",
                },
            }
            envelope = {
                "candidates": [
                    {"content": {"parts": [{"text": json.dumps(llm_json, ensure_ascii=False)}]}}
                ]
            }
            return json.dumps(envelope).encode("utf-8")

        def fake_gemini_violates_guardrail(url: str, body: bytes, headers: dict, timeout: float) -> bytes:
            # Tenta recomendar 'promocao' quando marginLocked=True -> deve ser rejeitado!
            llm_json = {
                "recommendedOptionId": "promocao",
                "headline": "Queima de estoque no {{NEGOCIO}}",
                "why": "Desconto agressivo.",
                "whatsappScripts": {
                    "fornecedor": "a",
                    "pixParcelas": "b",
                    "promocao": "c",
                    "antecipar": "d",
                    "gastos": "e",
                },
            }
            envelope = {"candidates": [{"content": {"parts": [{"text": json.dumps(llm_json)}]}}]}
            return json.dumps(envelope).encode("utf-8")

        state = {
            "id": "comp-pii-test",
            "name": "Empório Segredo Paulista LTDA",
            "cnpj": "12.345.678/0001-99",
            "segment": "Mercado de bairro",  # gross_margin 0.24 -> aciona marginLocked=True
            "tenure": "Mais de 2 anos",
            "initialBalance": 1200.0,
            "monthlySales": 80000.0,
            "historyDays": 45,
            "bills": [{"id": "forn", "label": "Atacadista Central", "amount": 9500.0, "day": 18}],
            "entries": [],
            "paid": [],
        }

        old_key = os.environ.get("GEMINI_API_KEY")
        try:
            os.environ["GEMINI_API_KEY"] = "test-gemini-key"
            res_ok = generate_mvp_forecast(state, llm_transport=fake_gemini_valid)
            self.assertEqual(res_ok["recommendations"]["engineMode"], "gemini-2.5-flash")
            self.assertEqual(res_ok["recommendations"]["recommendedOptionId"], "fornecedor")
            # Confirma hidratação local do marcador {{NEGOCIO}}
            self.assertIn("Empório Segredo Paulista LTDA", res_ok["recommendations"]["headline"])
            # Confirma que o payload enviado ao provedor externo NÃO contém razão social nem CNPJ (Zero-PII)
            self.assertEqual(len(captured_payloads), 1)
            self.assertFalse(
                contains_pii_leak(
                    captured_payloads[0],
                    ["Empório Segredo Paulista LTDA", "12.345.678/0001-99"],
                )
            )

            # Agora testa rejeição de resposta que viola a trava de margem (tentando sugerir 'promocao')
            res_blocked = generate_mvp_forecast(state, llm_transport=fake_gemini_violates_guardrail)
            self.assertEqual(
                res_blocked["recommendations"]["engineMode"],
                "fallback-after-gemini-validation-error",
            )
            self.assertNotIn(res_blocked["recommendations"]["recommendedOptionId"], ("promocao", "antecipar"))
        finally:
            if old_key is None:
                os.environ.pop("GEMINI_API_KEY", None)
            else:
                os.environ["GEMINI_API_KEY"] = old_key

    def test_morning_whatsapp_digest_and_d15_outcome_flywheel(self) -> None:
        from backend.alerts import measure_d15_action_outcomes, run_morning_whatsapp_digest
        from backend.db import get_connection, segment_outcome_stats

        code = create_otp_code("dono@baralerta.com.br", db_path=self.tmp_db.name)
        sess = verify_otp_and_create_session(
            "dono@baralerta.com.br",
            code,
            business_name="Bar do Alerta",
            db_path=self.tmp_db.name,
        )
        comp_id = sess["company"]["id"]
        user_id = sess["user"]["id"]

        # Configura saldo baixo e boleto alto nos próximos 15 dias para acionar o alerta matinal
        upsert_company_profile(
            comp_id,
            user_id,
            {
                "initialBalance": 500.0,
                "monthlySales": 35000.0,
                "bills": [{"id": "forn", "label": "Distribuidora Bebidas", "amount": 9200.0, "day": 20}],
            },
            db_path=self.tmp_db.name,
        )

        digest_1 = run_morning_whatsapp_digest(db_path=self.tmp_db.name, base_date=date(2026, 9, 15))
        self.assertTrue(digest_1["ok"])
        self.assertEqual(digest_1["alertsTriggered"], 1)
        self.assertIn("Bar do Alerta", digest_1["alerts"][0]["message"])

        # Segunda execução no mesmo dia deve deduplicar via tabela alert_log
        digest_2 = run_morning_whatsapp_digest(db_path=self.tmp_db.name, base_date=date(2026, 9, 15))
        self.assertEqual(digest_2["alertsTriggered"], 0)
        self.assertEqual(digest_2["skippedAlreadySentToday"], 1)

        # Testa aferição D+15 do Data Flywheel
        t0 = 1_700_000_000
        conn = get_connection(self.tmp_db.name)
        with conn:
            conn.execute(
                """
                INSERT INTO action_outcomes (
                    id, company_id, segment, diagnosis_cause, option_id,
                    min_balance_before, estimated_effect, status, notes, created_at
                ) VALUES ('out-d15-1', ?, 'Bar e restaurante', 'timing', 'fornecedor', -1500.0, 2200.0, 'committed', '', ?)
                """,
                (comp_id, t0),
            )
            # Atualiza empresa em D+16 com saldo positivo de R$ 1.850
            conn.execute(
                "UPDATE companies SET initial_balance = 1850.0, updated_at = ? WHERE id = ?",
                (t0 + 16 * 86400, comp_id),
            )
        conn.close()

        measured = measure_d15_action_outcomes(
            db_path=self.tmp_db.name,
            now_ts=t0 + 16 * 86400,
        )
        self.assertTrue(measured["ok"])
        self.assertEqual(measured["measuredSuccess"], 1)

        stats = segment_outcome_stats("Bar e restaurante", db_path=self.tmp_db.name)
        self.assertEqual(stats["byOption"]["fornecedor"]["measuredCount"], 1)
        self.assertEqual(stats["byOption"]["fornecedor"]["successRate"], 1.0)


    def test_cost_structure_shared_priors_and_calibration(self) -> None:
        """Premissas compartilhadas com o frontend: sem dupla contagem, sem salto e total coerente."""
        from backend.engine import DAYS_PER_MONTH, SEGMENT_PRIORS, resolve_cost_structure

        prior = SEGMENT_PRIORS["Alimentação"]
        monthly = 30000.0
        # Mesmos números esperados no teste do frontend (tests/engine.test.ts): paridade entre os motores.
        none = resolve_cost_structure(monthly, prior, 0.0)
        self.assertAlmostEqual(none["typicalMonthlyOverhead"], 11700.0, places=2)
        self.assertAlmostEqual(none["variableDailyCost"] * DAYS_PER_MONTH, 15600.0, places=2)
        self.assertAlmostEqual(none["dailyCost"] * DAYS_PER_MONTH, 27300.0, places=2)

        # Contas abaixo do típico substituem a estimativa: o total mensal de custos não muda.
        partial = resolve_cost_structure(monthly, prior, 5000.0)
        self.assertAlmostEqual(partial["dailyCost"] * DAYS_PER_MONTH + 5000.0, 27300.0, places=2)
        # Contas acima do típico: nada fica diluído e o total cresce com o que foi cadastrado.
        heavy = resolve_cost_structure(monthly, prior, 15000.0)
        self.assertAlmostEqual(heavy["unlistedOverheadDaily"], 0.0)
        self.assertAlmostEqual(heavy["dailyCost"] * DAYS_PER_MONTH + 15000.0, 30600.0, places=2)

        # A curva de 60 dias respeita o faturamento informado: sem contas, o saldo sobe perto da
        # sobra típica do segmento (9% de 2 meses = R$ 5.400), e não o faturamento inteiro.
        base = {
            "name": "Padaria Teste", "segment": "Alimentação", "tenure": "Mais de 2 anos",
            "initialBalance": 5000.0, "monthlySales": monthly, "historyDays": 120, "bills": [],
        }
        res = generate_mvp_forecast(base, base_date=date(2026, 9, 15))
        self.assertEqual(res["coverageMode"], "sales_only")
        gain = res["forecast"][-1]["central"] - 5000.0
        self.assertGreater(gain, 0.0)
        self.assertLess(gain, monthly * 2 * 0.2)

        # Cadastrar contas dentro do típico muda o formato da curva, não o patamar final.
        with_bills = dict(base, bills=[
            {"id": "b1", "label": "Aluguel", "amount": 3000.0, "day": 5},
            {"id": "b2", "label": "Folha de pagamento", "amount": 4000.0, "day": 5},
        ])
        res_bills = generate_mvp_forecast(with_bills, base_date=date(2026, 9, 15))
        self.assertEqual(res_bills["coverageMode"], "full_cash")
        diff = abs(res_bills["forecast"][-1]["central"] - res["forecast"][-1]["central"])
        self.assertLess(diff, monthly * 2 * 0.06)


    def test_client_base_date_is_validated_and_shifts_forecast_window(self) -> None:
        """A data que o cliente trata como hoje é aceita quando legível e plausível."""
        from backend.app import _parse_base_date

        self.assertEqual(_parse_base_date("2026-11-11"), date(2026, 11, 11))
        # O calendário bancário é calculado para qualquer ano, então não há mais janela 2025–2027.
        self.assertEqual(_parse_base_date("2031-01-01"), date(2031, 1, 1))
        self.assertIsNone(_parse_base_date(None))
        self.assertIsNone(_parse_base_date("ontem"))
        self.assertIsNone(_parse_base_date("1890-05-05"))
        self.assertIsNone(_parse_base_date("2500-01-01"))

        state = {
            "name": "Padaria Teste", "segment": "Alimentação", "tenure": "Mais de 2 anos",
            "initialBalance": 5000.0, "monthlySales": 30000.0, "historyDays": 120,
            "bills": [{"id": "b1", "label": "Aluguel", "amount": 3000.0, "day": 5}],
        }
        res = generate_mvp_forecast(state, base_date=_parse_base_date("2026-11-11"))
        self.assertEqual(res["forecast"][0]["date"], "2026-11-11")
        self.assertEqual(len(res["forecast"]), 60)
        # Sem data do cliente, permanece a data de referência das demonstrações.
        self.assertEqual(generate_mvp_forecast(state)["forecast"][0]["date"], "2026-09-15")


    def test_structural_parity_with_frontend(self) -> None:
        """
        Sem extrato real o modelo não pesa na curva (mlWeight 0) e a curva central é o fluxo
        estrutural — os mesmos valores afirmados em tests/engine.test.ts para a série local.
        """
        padaria = {
            "name": "Paridade", "segment": "Alimentação", "tenure": "Mais de 2 anos",
            "initialBalance": 20000.0, "monthlySales": 30000.0, "historyDays": 120,
            "bills": [
                {"id": "b1", "label": "Aluguel", "amount": 3000.0, "day": 5},
                {"id": "b2", "label": "Fornecedor", "amount": 12000.0, "day": 10},
            ],
        }
        res = generate_mvp_forecast(padaria)
        self.assertEqual(res["model"]["observedDays"], 0)
        self.assertEqual(res["model"]["mlWeight"], 0.0)
        expected = {0: 20000, 1: 20531, 10: 25256, 20: 26586, 28: 18219, 45: 26930, 59: 18245}
        for idx, value in expected.items():
            self.assertAlmostEqual(res["forecast"][idx]["central"], value, delta=1)

        mercado = {
            "name": "Paridade", "segment": "Mercado de bairro", "tenure": "Mais de 2 anos",
            "initialBalance": 14200.0, "monthlySales": 210000.0, "historyDays": 120,
            "encumberedReceivablesPct": 30,
            "bills": [
                {"id": "b1", "label": "Aluguel", "amount": 15750.0, "day": 5},
                {"id": "b2", "label": "Fornecedor", "amount": 21000.0, "day": 10},
                {"id": "b3", "label": "Folha de pagamento", "amount": 15750.0, "day": 5},
            ],
        }
        res_m = generate_mvp_forecast(mercado)
        expected_m = {0: 14200, 1: 14488, 10: 24161, 20: 1144, 28: -17026, 45: 184, 59: -45079}
        for idx, value in expected_m.items():
            self.assertAlmostEqual(res_m["forecast"][idx]["central"], value, delta=1)

        # Com extrato real, o modelo ganha peso proporcional aos dias observados.
        history = [
            {"date": (date(2026, 9, 15) - timedelta(days=k)).isoformat(), "inflow": 1100.0, "outflow": 900.0}
            for k in range(1, 46)
        ]
        res_obs = generate_mvp_forecast(dict(padaria, dailyHistory=history))
        self.assertEqual(res_obs["model"]["observedDays"], 45)
        self.assertAlmostEqual(res_obs["model"]["mlWeight"], 0.8 * 45 / 90, places=3)


    def test_calendar_any_year_and_server_reference_date(self) -> None:
        """Feriados móveis calculados (sem tabela com validade) e data de referência do servidor."""
        from backend.calendar_br import current_reference_date, easter_sunday, movable_holidays

        self.assertEqual(
            movable_holidays(2026),
            frozenset({date(2026, 2, 16), date(2026, 2, 17), date(2026, 4, 3), date(2026, 6, 4)}),
        )
        self.assertEqual(easter_sunday(2028), date(2028, 4, 16))
        self.assertEqual(
            movable_holidays(2028),
            frozenset({date(2028, 2, 28), date(2028, 2, 29), date(2028, 4, 14), date(2028, 6, 15)}),
        )
        self.assertFalse(is_business_day(date(2028, 4, 14)))
        self.assertEqual(next_business_day(date(2028, 4, 14)), date(2028, 4, 17))
        self.assertEqual(nth_business_day(2026, 11, 5), date(2026, 11, 9))

        previous = os.environ.get("PREFLUX_REFERENCE_DATE")
        try:
            os.environ["PREFLUX_REFERENCE_DATE"] = "2026-09-15"
            self.assertEqual(current_reference_date(), date(2026, 9, 15))
            os.environ["PREFLUX_REFERENCE_DATE"] = "não é data"
            self.assertIsInstance(current_reference_date(), date)
        finally:
            if previous is None:
                os.environ.pop("PREFLUX_REFERENCE_DATE", None)
            else:
                os.environ["PREFLUX_REFERENCE_DATE"] = previous

    def _ledger_scenario(self) -> dict:
        def entry(n, kind, amount, method, when, **extra):
            base = {
                "id": f"custom-manual-{n}", "kind": kind, "amount": amount, "method": method,
                "date": when, "description": f"Lançamento {n}", "category": "Vendas",
                "installments": 1, "future": False,
            }
            base.update(extra)
            return base

        return {
            "name": "Caixa Teste", "segment": "Alimentação", "tenure": "Mais de 2 anos",
            "initialBalance": 10000.0, "monthlySales": 30000.0, "historyDays": 120,
            "balanceDate": "2026-11-01",
            "bills": [
                {"id": "b1", "label": "Aluguel", "amount": 3000.0, "day": 5},
                {"id": "b2", "label": "Fornecedor", "amount": 4000.0, "day": 10},
                {"id": "b3", "label": "Folha de pagamento (5º dia útil)", "amount": 2500.0, "day": 8},
            ],
            "entries": [
                entry(1, "in", 500, "Pix", "2026-10-30"),
                entry(2, "in", 1200, "Crédito à vista", "2026-11-03"),
                entry(3, "in", 900, "Crédito parcelado", "2026-11-04", installments=3),
                entry(4, "out", 250, "Pix", "2026-11-06"),
                entry(5, "out", 800, "Boleto", "2026-11-02", future=True, dueDate="2026-11-08"),
                entry(6, "out", 600, "Boleto", "2026-11-02", future=True, dueDate="2026-11-20"),
                entry(7, "in", 400, "Delivery (app)", "2026-11-09"),
                entry(8, "in", 350, "Débito", "2026-11-10"),
                entry(9, "out", 700, "Boleto", "2026-11-02", future=True, dueDate="2026-11-25"),
            ],
            "paid": [
                {"payableId": "custom-aluguel-2026-11-05", "paidDate": "2026-11-06"},
                {"payableId": "custom-aluguel-2026-12-07", "paidDate": "2026-11-10"},
                {"payableId": "custom-manual-9", "paidDate": "2026-11-09"},
            ],
        }

    def test_ledger_semantics_mirror_app(self) -> None:
        """Mesmo cenário e mesmos valores de tests/engine.test.ts ("Paridade do caixa com o servidor")."""
        from backend.engine import entry_arrivals, payable_slug

        self.assertEqual(payable_slug("Folha de pagamento (5º dia útil)"), "folha-de-pagamento-5-dia-u-til-")
        self.assertEqual(
            entry_arrivals({"kind": "in", "amount": 900, "method": "Crédito parcelado", "date": "2026-11-04", "installments": 3}, "cafe"),
            [(date(2026, 12, 4), 300.0), (date(2027, 1, 3), 300.0), (date(2027, 2, 2), 300.0)],
        )
        self.assertEqual(
            entry_arrivals({"kind": "in", "amount": 400, "method": "Delivery (app)", "date": "2026-11-09"}, "cafe"),
            [(date(2026, 11, 16), 328.0)],
        )

        state = self._ledger_scenario()
        res = generate_mvp_forecast(state, base_date=date(2026, 11, 11))
        # 10.000 − 3.000 (aluguel de nov.) − 3.000 (aluguel de dez. adiantado) − 250 + 350 − 700
        self.assertAlmostEqual(res["summary"]["currentBalance"], 3400.0)
        expected = {0: -3900, 1: -3444, 5: -1595, 9: -693, 22: 6170, 26: 5297, 40: 6925, 59: 9184}
        for idx, value in expected.items():
            self.assertAlmostEqual(res["forecast"][idx]["central"], value, delta=1)

        # A curva-base pedida pelo app ignora lançamentos, baixas e contas vencidas.
        base = generate_mvp_forecast(state, base_date=date(2026, 11, 11), apply_ledger=False)
        self.assertEqual(base["forecast"][0]["central"], 10000)
        self.assertAlmostEqual(base["summary"]["currentBalance"], 10000.0)

    def test_ledger_sync_route_and_balance_date_persistence(self) -> None:
        """PUT /api/ledger substitui o caixa manual; a data do saldo é guardada e migrada."""
        import sqlite3

        os.environ["PREFLUX_SQLITE_PATH"] = self.tmp_db.name
        import backend.db as db_mod

        db_mod.DEFAULT_DB_PATH = self.tmp_db.name
        from backend.app import (
            AuthCodeRequest, AuthVerifyRequest, CompanyProfileUpdate, LedgerEntryCreate,
            LedgerSyncRequest, PaidRecordCreate, read_company, request_login_code, sync_ledger,
            update_company, verify_login_code,
        )

        code = request_login_code(AuthCodeRequest(contact="caixa@preflux.com.br"))["devCode"]
        session = verify_login_code(AuthVerifyRequest(contact="caixa@preflux.com.br", code=code))
        ctx = {"company_id": session["company"]["id"], "user_id": session["user"]["id"]}

        scenario = self._ledger_scenario()
        update_company(
            CompanyProfileUpdate(
                name="Caixa Teste", segment="Alimentação", tenure="Mais de 2 anos",
                initialBalance=10000.0, monthlySales=30000.0, historyDays=120,
                balanceDate="2026-11-01", bills=scenario["bills"],
            ),
            ctx=ctx,
        )
        synced = sync_ledger(
            LedgerSyncRequest(
                entries=[LedgerEntryCreate(**e) for e in scenario["entries"]],
                paid=[PaidRecordCreate(**p) for p in scenario["paid"]],
            ),
            baseDate="2026-11-11",
            ctx=ctx,
        )
        self.assertEqual(synced["company"]["balanceDate"], "2026-11-01")
        self.assertEqual(len(synced["company"]["entries"]), 9)
        self.assertEqual(len(synced["company"]["paid"]), 3)
        # A ordem enviada (mais recente primeiro) é preservada na leitura.
        self.assertEqual(synced["company"]["entries"][0]["id"], "custom-manual-1")
        self.assertAlmostEqual(synced["mvpForecast"]["summary"]["currentBalance"], 3400.0)
        self.assertAlmostEqual(synced["mvpForecast"]["forecast"][59]["central"], 9184, delta=1)

        # O app pede a curva-base e aplica o próprio caixa por cima.
        base = read_company(baseDate="2026-11-11", ledger="exclude", ctx=ctx)
        self.assertEqual(base["mvpForecast"]["forecast"][0]["central"], 10000)

        # Reenviar um conjunto menor substitui o anterior (sem lançamentos-fantasma).
        again = sync_ledger(LedgerSyncRequest(entries=[], paid=[]), baseDate="2026-11-11", ctx=ctx)
        self.assertEqual(again["company"]["entries"], [])
        self.assertEqual(again["company"]["paid"], [])

        # Mudar só o saldo (ex.: importação de extrato) carimba a data corrente do servidor.
        os.environ["PREFLUX_REFERENCE_DATE"] = "2026-11-20"
        try:
            bumped = update_company(CompanyProfileUpdate(initialBalance=12345.0), ctx=ctx)
        finally:
            os.environ.pop("PREFLUX_REFERENCE_DATE", None)
        self.assertEqual(bumped["company"]["balanceDate"], "2026-11-20")

        # Banco criado antes da coluna existir é migrado ao iniciar.
        legacy = tempfile.NamedTemporaryFile(suffix=".db", delete=False)
        legacy.close()
        try:
            conn = sqlite3.connect(legacy.name)
            conn.execute(
                "CREATE TABLE companies (id TEXT PRIMARY KEY, owner_user_id TEXT NOT NULL, name TEXT NOT NULL, "
                "cnpj TEXT NOT NULL DEFAULT '', segment TEXT NOT NULL DEFAULT 'x', tax_regime TEXT NOT NULL DEFAULT 'x', "
                "tenure TEXT NOT NULL DEFAULT 'x', initial_balance REAL NOT NULL DEFAULT 0, monthly_sales REAL NOT NULL DEFAULT 0, "
                "source TEXT NOT NULL DEFAULT 'x', coverage_mode TEXT NOT NULL DEFAULT 'x', "
                "encumbered_receivables_pct REAL NOT NULL DEFAULT 0, history_days INTEGER NOT NULL DEFAULT 14, updated_at INTEGER NOT NULL)"
            )
            conn.commit()
            conn.close()
            init_db(legacy.name)
            conn = sqlite3.connect(legacy.name)
            cols = [row[1] for row in conn.execute("PRAGMA table_info(companies)").fetchall()]
            conn.close()
            self.assertIn("balance_date", cols)
        finally:
            os.unlink(legacy.name)


    def test_imported_history_trains_model_without_double_counting_bills(self) -> None:
        """Totais diários do extrato chegam ao modelo sem as saídas que viraram contas fixas."""
        parsed = parse_ofx(SAMPLE_OFX, "itau.ofx")
        self.assertTrue(parsed["success"])
        history = parsed["dailyHistory"]
        bill_out = sum(d["billOutflow"] for d in history)
        operating_out = sum(d["outflow"] for d in history)
        self.assertAlmostEqual(bill_out + operating_out, parsed["totalOutflow"], delta=1.0)
        self.assertAlmostEqual(bill_out, sum(b["amount"] for b in parsed["bills"]), delta=len(parsed["bills"]))
        for d in history:
            self.assertAlmostEqual(d["netFlow"], d["inflow"] - d["outflow"], places=2)

        os.environ["PREFLUX_SQLITE_PATH"] = self.tmp_db.name
        import backend.db as db_mod

        db_mod.DEFAULT_DB_PATH = self.tmp_db.name
        from backend.app import (
            AuthCodeRequest, AuthVerifyRequest, CompanyProfileUpdate, DailyHistoryInput,
            read_company, request_login_code, update_company, verify_login_code,
        )

        code = request_login_code(AuthCodeRequest(contact="extrato@preflux.com.br"))["devCode"]
        session = verify_login_code(AuthVerifyRequest(contact="extrato@preflux.com.br", code=code))
        ctx = {"company_id": session["company"]["id"], "user_id": session["user"]["id"]}

        # O app envia só os totais diários da importação (60 dias antes de 11/11/2026).
        rows = [
            DailyHistoryInput(date=(date(2026, 11, 11) - timedelta(days=k)).isoformat(), inflow=1100.0, outflow=820.0)
            for k in range(1, 61)
        ]
        update_company(
            CompanyProfileUpdate(segment="Alimentação", monthlySales=30000.0, historyDays=60, dailyHistory=rows),
            ctx=ctx,
        )
        res = read_company(baseDate="2026-11-11", ledger="exclude", ctx=ctx)
        self.assertEqual(len(res["company"]["dailyHistory"]), 60)
        self.assertEqual(res["mvpForecast"]["model"]["observedDays"], 60)
        self.assertEqual(res["mvpForecast"]["model"]["historySource"], "observed_statement")
        self.assertGreater(res["mvpForecast"]["model"]["mlWeight"], 0.0)

        # Uma nova importação substitui a anterior (não acumula dias antigos); datas ilegíveis caem fora.
        update_company(
            CompanyProfileUpdate(dailyHistory=[
                DailyHistoryInput(date="2026-11-10", inflow=500.0, outflow=100.0),
                DailyHistoryInput(date="sem data", inflow=1.0, outflow=1.0),
            ]),
            ctx=ctx,
        )
        again = read_company(baseDate="2026-11-11", ledger="exclude", ctx=ctx)
        self.assertEqual([d["date"] for d in again["company"]["dailyHistory"]], ["2026-11-10"])
        self.assertEqual(again["mvpForecast"]["model"]["observedDays"], 1)


    def test_merchant_margin_and_fixed_costs_overrides(self) -> None:
        """Mesmos valores de tests/engine.test.ts ("Margem e despesas fixas informadas pelo lojista")."""
        base = {
            "name": "Margem", "segment": "Alimentação", "tenure": "Mais de 2 anos",
            "initialBalance": 20000.0, "monthlySales": 30000.0, "historyDays": 120,
            "bills": [{"id": "b1", "label": "Aluguel", "amount": 3000.0, "day": 5}],
        }
        cases = [
            ({}, [20245, 20862, 25360], "saudavel"),
            ({"grossMarginPct": 35.0}, [20116, 18296, 17791], "margem"),
            ({"fixedCostsComplete": True}, [20531, 26586, 42245], "saudavel"),
            ({"grossMarginPct": 35.0, "fixedCostsComplete": True}, [20403, 24020, 34676], "saudavel"),
        ]
        for extra, expected, cause in cases:
            res = generate_mvp_forecast(dict(base, **extra))
            for idx, value in zip((1, 20, 59), expected):
                self.assertAlmostEqual(res["forecast"][idx]["central"], value, delta=1, msg=str(extra))
            self.assertEqual(res["diagnosis"]["cause"], cause, msg=str(extra))
        locked = generate_mvp_forecast(dict(base, grossMarginPct=22.0))
        self.assertTrue(locked["diagnosis"]["marginLocked"])

        # Persistência: salva, devolve e `None` volta à premissa do segmento.
        os.environ["PREFLUX_SQLITE_PATH"] = self.tmp_db.name
        import backend.db as db_mod

        db_mod.DEFAULT_DB_PATH = self.tmp_db.name
        from backend.app import AuthCodeRequest, AuthVerifyRequest, CompanyProfileUpdate, request_login_code, update_company, verify_login_code

        code = request_login_code(AuthCodeRequest(contact="margem@preflux.com.br"))["devCode"]
        session = verify_login_code(AuthVerifyRequest(contact="margem@preflux.com.br", code=code))
        ctx = {"company_id": session["company"]["id"], "user_id": session["user"]["id"]}
        saved = update_company(CompanyProfileUpdate(grossMarginPct=35.0, fixedCostsComplete=True), ctx=ctx)
        self.assertEqual(saved["company"]["grossMarginPct"], 35.0)
        self.assertTrue(saved["company"]["fixedCostsComplete"])
        kept = update_company(CompanyProfileUpdate(name="Outro nome"), ctx=ctx)
        self.assertEqual(kept["company"]["grossMarginPct"], 35.0)
        cleared = update_company(CompanyProfileUpdate(grossMarginPct=None, fixedCostsComplete=False), ctx=ctx)
        self.assertIsNone(cleared["company"]["grossMarginPct"])
        self.assertFalse(cleared["company"]["fixedCostsComplete"])


    def test_ledger_merge_between_two_devices(self) -> None:
        """Dois aparelhos lançando e excluindo: nada se perde e nada excluído volta."""
        from backend.db import merge_company_ledger

        os.environ["PREFLUX_SQLITE_PATH"] = self.tmp_db.name
        import backend.db as db_mod

        db_mod.DEFAULT_DB_PATH = self.tmp_db.name
        from backend.app import AuthCodeRequest, AuthVerifyRequest, request_login_code, verify_login_code

        code = request_login_code(AuthCodeRequest(contact="mescla@preflux.com.br"))["devCode"]
        session = verify_login_code(AuthVerifyRequest(contact="mescla@preflux.com.br", code=code))
        cid, uid = session["company"]["id"], session["user"]["id"]

        def entry(n: int, amount: float) -> dict:
            return {
                "id": f"custom-manual-17940000000{n:02d}", "kind": "in", "amount": amount,
                "method": "Pix", "description": f"Venda {n}", "category": "Vendas",
                "date": "2026-11-10", "future": False, "dueDate": None, "installments": 1,
            }

        def merge(**kw):
            args = {"entries": [], "paid": [], "deleted_entry_ids": [], "unpaid": []}
            args.update(kw)
            return merge_company_ledger(cid, uid, db_path=self.tmp_db.name, **args)

        ids = lambda state: sorted(e["id"] for e in state["entries"])  # noqa: E731

        # Aparelho A lança 1 e 2; aparelho B, sem ver A, lança 3: os três ficam.
        merge(entries=[entry(1, 100), entry(2, 200)])
        state = merge(entries=[entry(3, 300)])
        self.assertEqual(ids(state), [entry(1, 0)["id"], entry(2, 0)["id"], entry(3, 0)["id"]])

        # A exclui o 2; B, desatualizado, ainda manda o 2: ele não volta.
        merge(entries=[entry(1, 100), entry(3, 300)], deleted_entry_ids=[entry(2, 0)["id"]])
        state = merge(entries=[entry(1, 100), entry(2, 200), entry(3, 300)])
        self.assertEqual(ids(state), [entry(1, 0)["id"], entry(3, 0)["id"]])

        # Edição de valor chega pela mescla.
        state = merge(entries=[entry(1, 150)])
        self.assertEqual([e["amount"] for e in state["entries"] if e["id"] == entry(1, 0)["id"]], [150.0])

        # Baixas: vale a ação que o servidor recebeu por último, e o relógio do aparelho é
        # ignorado (um celular com a hora errada não decide mais o conflito).
        payable = "custom-aluguel-2026-11-05"
        paid_item = {"payableId": payable, "paidDate": "2026-11-06", "markedAt": 10_000_000_000_000}
        merge(paid=[paid_item], newly_paid_ids=[payable])
        state = merge(unpaid=[{"payableId": payable, "at": 1}])  # A desfaz depois; "at" absurdo é ignorado
        self.assertEqual(state["paid"], [])
        # B, desatualizado, reenvia a baixa a cada mescla: ela não ressuscita.
        for _ in range(3):
            state = merge(paid=[paid_item])
        self.assertEqual(state["paid"], [], "reenvio do estado antigo não desfaz o 'desfazer'")
        # Só uma baixa feita agora (newlyPaid) volta a valer, e limpa o registro de exclusão.
        state = merge(paid=[{"payableId": payable, "paidDate": "2026-11-12"}], newly_paid_ids=[payable])
        self.assertEqual([(p["payableId"], p["paidDate"]) for p in state["paid"]], [(payable, "2026-11-12")])
        # Reenviar essa baixa conhecida não muda nada (nem o carimbo).
        stamp = state["paid"][0]["markedAt"]
        state = merge(paid=[{"payableId": payable, "paidDate": "2026-11-12"}])
        self.assertEqual(state["paid"][0]["markedAt"], stamp)
        # Carimbos são estritamente crescentes por empresa (não dependem do relógio do aparelho).
        merge(unpaid=[{"payableId": payable}])
        state = merge(paid=[{"payableId": payable, "paidDate": "2026-11-13"}], newly_paid_ids=[payable])
        self.assertGreater(state["paid"][0]["markedAt"], stamp)

        # Isolamento: outra empresa não é afetada nem acessível.
        self.assertIsNone(merge_company_ledger(cid, "outro-usuario", [], [], [], [], db_path=self.tmp_db.name))


    def test_login_code_protection_and_production_config(self) -> None:
        """Limite de tentativas, intervalo entre pedidos e exigências para rodar em produção."""
        from unittest import mock

        from backend.db import OTP_MAX_ATTEMPTS, OtpCooldownError

        code = create_otp_code("tentativas@preflux.com.br", db_path=self.tmp_db.name)
        wrong = "000000" if code != "000000" else "111111"
        # Pedir outro código logo em seguida é recusado (não zera o limite de tentativas).
        with self.assertRaises(OtpCooldownError):
            create_otp_code("tentativas@preflux.com.br", db_path=self.tmp_db.name)
        for _ in range(OTP_MAX_ATTEMPTS - 1):
            self.assertIsNone(verify_otp_and_create_session("tentativas@preflux.com.br", wrong, db_path=self.tmp_db.name))
        # Ainda dentro do limite, o código certo funciona…
        self.assertIsNotNone(verify_otp_and_create_session("tentativas@preflux.com.br", code, db_path=self.tmp_db.name))

        # …mas na 5ª tentativa errada o código é descartado e nem o certo entra mais.
        with mock.patch("backend.db.time.time", return_value=time.time() + 60):
            code2 = create_otp_code("tentativas@preflux.com.br", db_path=self.tmp_db.name)
            for _ in range(OTP_MAX_ATTEMPTS):
                verify_otp_and_create_session("tentativas@preflux.com.br", wrong if code2 != wrong else "222222", db_path=self.tmp_db.name)
            self.assertIsNone(verify_otp_and_create_session("tentativas@preflux.com.br", code2, db_path=self.tmp_db.name))

        # Produção: não sobe com segredo de desenvolvimento, sem origens, sem canal do código ou sem cron.
        from backend.app import allowed_origins, check_production_config, deliver_login_code

        with mock.patch.dict(os.environ, {"PREFLUX_ENV": "production"}, clear=False):
            for key in ("PREFLUX_AUTH_SECRET", "PREFLUX_CORS_ORIGINS", "WHATSAPP_API_URL", "PREFLUX_CRON_SECRET"):
                os.environ.pop(key, None)
            for key in ("PREFLUX_SMTP_HOST", "PREFLUX_SMTP_FROM"):
                os.environ.pop(key, None)
            self.assertEqual(len(check_production_config()), 4)
            os.environ.update({
                "PREFLUX_AUTH_SECRET": "um-segredo-de-verdade",
                "PREFLUX_CORS_ORIGINS": "https://app.preflux.com.br, https://preflux.com.br",
                "WHATSAPP_API_URL": "https://whatsapp.example/api",
                "PREFLUX_CRON_SECRET": "cron",
            })
            try:
                self.assertEqual(check_production_config(), [])
                self.assertEqual(allowed_origins(), ["https://app.preflux.com.br", "https://preflux.com.br"])
                sent = []
                channel = deliver_login_code("+5516999990000", "123456", transport=lambda url, body, headers, timeout: sent.append(json.loads(body)))
                self.assertEqual(channel, "whatsapp")
                self.assertEqual(sent[0]["to"], "+5516999990000")
                self.assertIn("123456", sent[0]["message"])
                # E-mail sem SMTP configurado: recusa clara (422), sem tentar enviar.
                from fastapi import HTTPException

                with self.assertRaises(HTTPException) as ctx:
                    deliver_login_code("ana@padaria.com.br", "123456")
                self.assertEqual(ctx.exception.status_code, 422)
                # Só e-mail configurado também satisfaz a exigência de canal.
                os.environ.pop("WHATSAPP_API_URL")
                os.environ.update({"PREFLUX_SMTP_HOST": "smtp.example", "PREFLUX_SMTP_FROM": "Preflux <nao-responda@preflux.com.br>"})
                self.assertEqual(check_production_config(), [])
                mails = []
                self.assertEqual(deliver_login_code("ana@padaria.com.br", "654321", smtp_send=mails.append), "email")
                self.assertEqual(mails[0]["To"], "ana@padaria.com.br")
                self.assertIn("654321", mails[0].get_content())
                with self.assertRaises(HTTPException) as ctx:
                    deliver_login_code("+5516999990000", "123456")
                self.assertEqual(ctx.exception.status_code, 422)
            finally:
                for key in ("PREFLUX_AUTH_SECRET", "PREFLUX_CORS_ORIGINS", "WHATSAPP_API_URL", "PREFLUX_CRON_SECRET", "PREFLUX_SMTP_HOST", "PREFLUX_SMTP_FROM"):
                    os.environ.pop(key, None)
        # Desenvolvimento: só localhost e o arquivo aberto do disco (origem "null"), nunca "*".
        self.assertNotIn("*", allowed_origins())
        self.assertIn("null", allowed_origins())


    def test_backtest_metrics_and_no_future_leakage(self) -> None:
        """Backtest: métricas conferíveis à mão e a previsão só vê o passado de cada data de corte."""
        from backend.backtest import DayFlow, daily_flows_from_rows, run_backtest

        # Dias sem movimento no arquivo entram com zero; contas fixas somam na saída total.
        flows = daily_flows_from_rows([
            {"date": "2026-01-01", "inflow": 100.0, "outflow": 20.0, "billOutflow": 30.0},
            {"date": "2026-01-03", "inflow": 50.0, "outflow": 0.0},
        ])
        self.assertEqual([(f.day.isoformat(), f.net) for f in flows], [("2026-01-01", 50.0), ("2026-01-02", 0.0), ("2026-01-03", 50.0)])

        # Movimento líquido constante de R$ 100/dia: a média de 28 dias acerta em cheio e
        # "saldo não muda" erra 100 × h. A previsão de teste devolve sempre +R$ 90/dia.
        start = date(2026, 1, 1)
        series = [DayFlow(start + timedelta(days=k), 1100.0, 1000.0) for k in range(130)]
        seen_last_day = []

        def fake_forecast(state, cut):
            days = [r["date"] for r in state["dailyHistory"]]
            seen_last_day.append((max(days), cut.isoformat()))
            return [90.0 * k for k in range(60)]

        res = run_backtest(series, "Alimentação", min_history=60, step=7, forecast_fn=fake_forecast)
        self.assertEqual(res["cuts"], len(range(60, 130 - 30, 7)))
        for h in (7, 15, 30):
            s = res["summary"][str(h)]
            self.assertEqual(s["media28"]["mae"], 0.0)
            self.assertEqual(s["semMudanca"]["mae"], 100.0 * h)
            self.assertEqual(s["preflux"]["mae"], 10.0 * h)
            self.assertAlmostEqual(s["preflux"]["wape"], 0.1, places=4)
            self.assertEqual(s["prefluxBeatsMedia28"], 0)
        # Nenhuma previsão viu o próprio dia de corte nem depois.
        self.assertTrue(all(last < cut for last, cut in seen_last_day))

        with self.assertRaises(ValueError):
            run_backtest(series[:80], "Alimentação", forecast_fn=fake_forecast)
        with self.assertRaises(ValueError):
            run_backtest(series, "Segmento inexistente", forecast_fn=fake_forecast)

        # Com o motor de verdade (poucas datas de corte, para o teste ser rápido).
        real = run_backtest(series, "Alimentação", min_history=90, step=30)
        self.assertGreaterEqual(real["cuts"], 1)
        self.assertIn("preflux", real["summary"]["30"])


    def test_observed_statement_sets_flow_level(self) -> None:
        """
        Com extrato, o nível do fluxo vem do extrato: um histórico estável de +R$ 500/dia deve
        gerar uma curva que sobe ~R$ 500/dia, não os ~R$ 89/dia das premissas do segmento.
        Também protege contra o defeito antigo em que o cartão retido no fim de semana sumia
        da previsão quando o modelo pesava nos dias úteis.
        """
        start = date(2026, 11, 11)
        history = [
            {"date": (start - timedelta(days=k)).isoformat(), "inflow": 1500.0, "outflow": 1000.0}
            for k in range(1, 91)
        ]
        state = {
            "name": "Nível", "segment": "Alimentação", "tenure": "Mais de 2 anos",
            "initialBalance": 0.0, "monthlySales": 30000.0, "historyDays": 90, "bills": [],
            "dailyHistory": history,
        }
        res = generate_mvp_forecast(state, base_date=start)
        cal = res["model"]["levelCalibration"]
        self.assertAlmostEqual(cal["observedNetPerDay"], 500.0, places=2)
        self.assertEqual(cal["weight"], 1.0)
        slope = (res["forecast"][59]["central"] - res["forecast"][0]["central"]) / 59
        self.assertGreater(slope, 450.0)
        self.assertLess(slope, 550.0)

        # Pouco extrato (menos de 28 dias): sem calibração, valem as premissas.
        few = generate_mvp_forecast(dict(state, dailyHistory=history[:20]), base_date=start)
        self.assertEqual(few["model"]["levelCalibration"]["weight"], 0.0)
        self.assertEqual(few["model"]["levelCalibration"]["shiftPerDay"], 0.0)


    def test_backtest_observed_priors_report(self) -> None:
        """Premissas medidas no extrato, com valores conferíveis à mão."""
        from backend.backtest import DayFlow, format_priors, observed_priors

        start = date(2026, 3, 1)  # domingo
        flows = []
        for k in range(28):
            d = start + timedelta(days=k)
            inflow = 2000.0 if d.weekday() == 5 else 1000.0  # sábado vale o dobro
            flows.append(DayFlow(d, inflow, inflow * 0.8))
        obs = observed_priors(flows, acquirer_share=0.4)
        self.assertAlmostEqual(obs["typicalNetMargin"], 0.2, places=4)
        # Média semanal = 8000/7; sábado = 2000 ÷ (8000/7) = 1,75; demais = 0,875.
        self.assertEqual(obs["weekday"], [0.88, 0.88, 0.88, 0.88, 0.88, 0.88, 1.75])
        self.assertEqual(obs["cardShare"], 0.4)
        self.assertGreater(obs["sigmaRatio"], 0.0)
        text = format_priors(obs, "Bar e restaurante")
        self.assertIn("20.0% × 10.0%", text)
        self.assertIn("Margem bruta não é mensurável", text)
        self.assertEqual(observed_priors([]), {})


    def test_delete_account_removes_everything(self) -> None:
        """Direito ao esquecimento: a conta e tudo o que depende dela somem, e o token deixa de valer."""
        import sqlite3

        from backend.db import get_session_context, merge_company_ledger, upsert_history_daily

        code = create_otp_code("apagar@preflux.com.br", db_path=self.tmp_db.name)
        sess = verify_otp_and_create_session("apagar@preflux.com.br", code, db_path=self.tmp_db.name)
        cid, uid, token = sess["company"]["id"], sess["user"]["id"], sess["token"]
        merge_company_ledger(
            cid, uid,
            [{"id": "custom-manual-1794000000000", "kind": "in", "amount": 10.0, "method": "Pix", "date": "2026-11-10"}],
            [{"payableId": "x", "paidDate": "2026-11-10", "markedAt": 1}], ["custom-manual-1"], [],
            db_path=self.tmp_db.name,
        )
        upsert_history_daily(cid, [{"date": "2026-11-01", "inflow": 1.0, "outflow": 1.0}], db_path=self.tmp_db.name)
        other = verify_otp_and_create_session(
            "outro@preflux.com.br", create_otp_code("outro@preflux.com.br", db_path=self.tmp_db.name), db_path=self.tmp_db.name
        )

        os.environ["PREFLUX_SQLITE_PATH"] = self.tmp_db.name
        import backend.db as db_mod

        db_mod.DEFAULT_DB_PATH = self.tmp_db.name
        from backend.app import delete_account

        self.assertTrue(delete_account(ctx={"company_id": cid, "user_id": uid})["ok"])
        self.assertIsNone(get_session_context(f"Bearer {token}", db_path=self.tmp_db.name))
        conn = sqlite3.connect(self.tmp_db.name)
        for table in ("companies", "bills", "ledger_entries", "paid_records", "ledger_tombstones", "history_daily", "sessions"):
            col = "owner_user_id" if table == "companies" else ("user_id" if table == "sessions" else "company_id")
            key = uid if table in ("companies", "sessions") else cid
            self.assertEqual(conn.execute(f"SELECT COUNT(*) FROM {table} WHERE {col} = ?", (key,)).fetchone()[0], 0, table)
        self.assertEqual(conn.execute("SELECT COUNT(*) FROM users WHERE id = ?", (uid,)).fetchone()[0], 0)
        # Outro usuário intacto.
        self.assertEqual(conn.execute("SELECT COUNT(*) FROM users WHERE id = ?", (other["user"]["id"],)).fetchone()[0], 1)
        conn.close()


    def test_input_validation_rejects_values_the_app_never_sends(self) -> None:
        """Valores impossíveis viravam dados guardados (e uma data inválida derrubava o app na sincronização)."""
        from pydantic import ValidationError

        from backend.app import CompanyProfileUpdate, LedgerEntryCreate

        bad_profiles = [
            {"monthlySales": -5000}, {"monthlySales": 1e15}, {"encumberedReceivablesPct": 500},
            {"historyDays": -10}, {"balanceDate": "ontem"}, {"balanceDate": "2026-13-40"},
            {"segment": "Pet shop"}, {"tenure": "Desde sempre"}, {"taxRegime": "Lucro Real"},
            {"bills": [{"label": "A", "amount": 100, "day": 0}]},
            {"bills": [{"label": "A", "amount": 100, "day": 40}]},
            {"bills": [{"label": "A", "amount": -100, "day": 5}]},
        ]
        for body in bad_profiles:
            with self.assertRaises(ValidationError, msg=body):
                CompanyProfileUpdate(**body)
        # O que o app envia continua aceito, inclusive saldo negativo (cheque especial).
        ok = CompanyProfileUpdate(
            name="Boteco da Vila", segment="Bar e restaurante", taxRegime="Simples Nacional",
            tenure="Mais de 2 anos", initialBalance=-1234.56, monthlySales=38000, encumberedReceivablesPct=0,
            historyDays=0, balanceDate="2026-11-12", bills=[{"label": "Aluguel", "amount": 2500, "day": 5}],
        )
        self.assertEqual(ok.initialBalance, -1234.56)
        self.assertEqual(CompanyProfileUpdate(balanceDate=None).balanceDate, None)

        good = {"id": "custom-manual-1", "kind": "in", "amount": 100, "method": "Pix", "description": "x", "date": "2026-11-12"}
        for patch in ({"date": "abc"}, {"date": "2026-02-30"}, {"dueDate": "amanhã"}, {"kind": "talvez"},
                      {"installments": 0}, {"installments": 1000}):
            with self.assertRaises(ValidationError, msg=patch):
                LedgerEntryCreate(**{**good, **patch})
        self.assertEqual(LedgerEntryCreate(**good).date, "2026-11-12")
        self.assertIsNone(LedgerEntryCreate(**{k: v for k, v in good.items() if k != "date"}).date)
        self.assertEqual(LedgerEntryCreate(**{**good, "future": True, "dueDate": "2026-12-01", "installments": 12}).installments, 12)

    def test_statement_balance_date_follows_dtasof(self) -> None:
        """O saldo do extrato vale para o fim do dia do <DTASOF>, não para "hoje" à força."""
        from backend.app import _statement_balance_date

        old = os.environ.get("PREFLUX_REFERENCE_DATE")
        os.environ["PREFLUX_REFERENCE_DATE"] = "2026-11-20"
        try:
            self.assertEqual(_statement_balance_date("2026-11-17"), "2026-11-18")
            self.assertEqual(_statement_balance_date("2026-11-19"), "2026-11-20")
            self.assertEqual(_statement_balance_date("2026-11-20"), "2026-11-20", "extrato de hoje: hoje")
            self.assertEqual(_statement_balance_date(None), "2026-11-20")
            self.assertEqual(_statement_balance_date("lixo"), "2026-11-20")
        finally:
            if old is None:
                os.environ.pop("PREFLUX_REFERENCE_DATE", None)
            else:
                os.environ["PREFLUX_REFERENCE_DATE"] = old
        no_date = SAMPLE_OFX.replace("<DTASOF>20260915180000", "")
        self.assertIsNone(parse_ofx(no_date, "x.ofx")["ledgerBalanceDate"])


if __name__ == "__main__":
    unittest.main()
