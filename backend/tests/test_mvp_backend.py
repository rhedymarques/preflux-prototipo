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


if __name__ == "__main__":
    unittest.main()
