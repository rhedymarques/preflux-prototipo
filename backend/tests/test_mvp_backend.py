"""
Suíte de Testes Automatizados do Backend do MVP Preflux (Fases 1 e 2 + IA/Data Flywheel).
Valida:
1. Calendário Bancário FEBRABAN (deslocamento de fim de semana e feriado 07/09, 12/10, 02/11 e 5º dia útil).
2. Parser Universal .OFX (leitura de LEDGERBAL, STMTTRN, higienização LGPD Zero-PII e detecção de liquidação Cielo/Stone/iFood).
3. Autenticação OTP sem senha + Isolamento Multi-Tenant estrito entre duas empresas diferentes.
4. Motor de Previsão (Modo Parcial 'sales_only' vs. 'full_cash', Cold-Start em 3 estágios e geração de scripts WhatsApp / Outcomes).
"""

from __future__ import annotations

import os
import tempfile
import unittest
from datetime import date

from backend.calendar_br import build_regime_bills, is_business_day, next_business_day, nth_business_day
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
        """A data que o cliente trata como hoje é aceita só na janela do calendário bancário."""
        from backend.app import _parse_base_date

        self.assertEqual(_parse_base_date("2026-11-11"), date(2026, 11, 11))
        self.assertIsNone(_parse_base_date(None))
        self.assertIsNone(_parse_base_date("ontem"))
        self.assertIsNone(_parse_base_date("2031-01-01"))
        self.assertIsNone(_parse_base_date("2019-05-05"))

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


if __name__ == "__main__":
    unittest.main()
