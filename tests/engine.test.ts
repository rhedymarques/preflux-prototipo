import test from "node:test";
import assert from "node:assert/strict";
import { businesses, operationalData, START_DATE, isoAddDays, optionDelta } from "../src/data/mockData.ts";
import { summarize } from "../src/lib/forecast.ts";
import { applyLedger, entryArrivals, type LedgerEntry, type PaidRecord } from "../src/lib/ledger.ts";
import { paymentTerms, pendingFromWeek } from "../src/lib/receivables.ts";
import { pixDailyDelta, installmentDailyDelta } from "../src/lib/simulations.ts";
import { buildCustomBusiness, segmentDefaults } from "../src/lib/customBusiness.ts";

test("Todos os 4 negócios pré-configurados possuem 60 dias de previsão válida", () => {
  assert.equal(businesses.length, 4);
  for (const b of businesses) {
    assert.equal(b.forecast.length, 60, `Negócio ${b.id} deve ter 60 dias`);
    for (const p of b.forecast) {
      assert.ok(p.lower <= p.central, `lower <= central para ${b.id} em ${p.date}`);
      assert.ok(p.central <= p.upper, `central <= upper para ${b.id} em ${p.date}`);
    }
    const s = summarize(b.forecast);
    assert.ok(s.minIdx >= 0 && s.minIdx < 60);
    assert.ok(s.probNegativeAtMin >= 0 && s.probNegativeAtMin <= 1);
  }
});

test("Recebíveis por forma de pagamento somam 100% e incluem Delivery para bar/cafe", () => {
  for (const b of businesses) {
    const terms = paymentTerms(b.templateId, b.simulation);
    const sum = terms.reduce((acc, t) => acc + t.share, 0);
    assert.ok(Math.abs(sum - 1) < 1e-6, `Soma das fatias de ${b.id} deve ser 1, obtido ${sum}`);
    if (b.templateId === "bar" || b.templateId === "cafe") {
      assert.ok(
        terms.some((t) => t.method === "Delivery (app)"),
        `${b.id} deve incluir Delivery (app)`,
      );
    }
  }
  const barTerms = paymentTerms("bar", businesses[0].simulation);
  const pending = pendingFromWeek(operationalData.bar.dailySales, barTerms);
  assert.ok(pending.within30 > 0);
});

test("Ledger: entrada em Pix hoje aumenta saldo hoje e desloca a previsão de 60 dias", () => {
  const baseBiz = businesses[0];
  const baseData = operationalData.bar;
  const entry: LedgerEntry = {
    id: "bar-manual-1",
    businessId: "bar",
    kind: "in",
    amount: 1000,
    date: START_DATE,
    description: "Evento corporativo",
    category: "Vendas",
    payment: "Pix",
    installments: 1,
    future: false,
  };
  const next = applyLedger(baseBiz, baseData, [entry], []);
  assert.equal(next.data.currentBalance, baseData.currentBalance + 1000);
  assert.equal(next.business.forecast[0].central, baseBiz.forecast[0].central + 1000);
  assert.equal(next.business.forecast[59].central, baseBiz.forecast[59].central + 1000);

  // Desfazer (remover lançamento) restaura exatamente a curva original
  const restored = applyLedger(baseBiz, baseData, [], []);
  assert.equal(restored.data.currentBalance, baseData.currentBalance);
  assert.equal(restored.business.forecast[0].central, baseBiz.forecast[0].central);
});

test("Ledger: venda por Delivery (app) respeita defasagem de repasse (D+30 no bar e D+7 no café) e taxa", () => {
  const arrivalsBar = entryArrivals(
    {
      kind: "in",
      amount: 1000,
      date: START_DATE,
      description: "Pedidos fim de semana",
      category: "Vendas",
      payment: "Delivery (app)",
      installments: 1,
      future: false,
    },
    "bar",
  );
  assert.equal(arrivalsBar.length, 1);
  assert.equal(arrivalsBar[0].date, isoAddDays(START_DATE, 30));
  assert.ok(arrivalsBar[0].amount > 0 && arrivalsBar[0].amount < 1000);

  const arrivalsCafe = entryArrivals(
    {
      kind: "in",
      amount: 1000,
      date: START_DATE,
      description: "Encomenda app",
      category: "Vendas",
      payment: "Delivery (app)",
      installments: 1,
      future: false,
    },
    "cafe",
  );
  assert.equal(arrivalsCafe.length, 1);
  assert.equal(arrivalsCafe[0].date, isoAddDays(START_DATE, 7));
  assert.ok(arrivalsCafe[0].amount > 0 && arrivalsCafe[0].amount < 1000);
});

test("Ledger: marcar conta futura como paga reduz saldo hoje mas evita a saída no vencimento", () => {
  const baseBiz = businesses[0];
  const baseData = operationalData.bar;
  const upcoming = baseData.payables.find((p) => p.status === "upcoming")!;
  const paidRec: PaidRecord = {
    payableId: upcoming.id,
    businessId: "bar",
    paidDate: START_DATE,
  };
  const afterPaid = applyLedger(baseBiz, baseData, [], [paidRec]);
  // Hoje o saldo cai pelo pagamento antecipado
  assert.equal(afterPaid.data.currentBalance, baseData.currentBalance - upcoming.amount);
  // Ao final de 60 dias (após o vencimento original), o saldo converge para o mesmo patamar
  assert.equal(afterPaid.business.forecast[59].central, baseBiz.forecast[59].central);
});

test("Simuladores de Pix e Parcelamento geram deltas de 30 e 60 dias coerentes", () => {
  const sim = businesses.find((b) => b.id === "loja")!.simulation;
  const pix30 = pixDailyDelta(sim, 2, 30);
  const pix60 = pixDailyDelta(sim, 2, 60);
  assert.equal(pix30.length, 30);
  assert.equal(pix60.length, 60);
  assert.ok(pix60[29] > 0, "Migração para Pix na loja de roupas melhora o caixa em 30 dias");

  const inst60 = installmentDailyDelta(sim, 3, 60);
  assert.equal(inst60.length, 60);
  assert.equal(inst60[29], 0, "Antes de D+30 a 1ª parcela ainda não caiu");
  assert.ok(inst60[59] > 0, "Reduzir parcelas máximas de 6x para 3x antecipa caixa entre D+30 e D+60");
});

test("Negócio personalizado escala saldo inicial e faturamento mensal corretamente", () => {
  const defaults = segmentDefaults("Bar e restaurante");
  const customDefault = buildCustomBusiness({
    name: "Bar Padrão",
    segment: "Bar e restaurante",
    tenure: "De 6 meses a 2 anos",
    initialBalance: defaults.initialBalance,
    monthlySales: defaults.monthlySales,
    bills: [],
  });
  const customHigherStart = buildCustomBusiness({
    name: "Bar Com Mais Caixa",
    segment: "Bar e restaurante",
    tenure: "De 6 meses a 2 anos",
    initialBalance: defaults.initialBalance + 5000,
    monthlySales: defaults.monthlySales,
    bills: [],
  });
  assert.equal(
    customHigherStart.data.currentBalance,
    customDefault.data.currentBalance + 5000,
  );

  const customScaled = buildCustomBusiness({
    name: "Bar Dobrado",
    segment: "Bar e restaurante",
    tenure: "Menos de 6 meses",
    initialBalance: defaults.initialBalance + 5000,
    monthlySales: defaults.monthlySales * 1.5,
    bills: [{ id: "b1", label: "Aluguel extra", amount: 2000, day: 10 }],
  });

  assert.equal(customScaled.business.lowHistory, true);
  assert.equal(
    customScaled.business.simulation.monthlySales,
    Math.round(defaults.monthlySales * 1.5),
  );
});

test("Parser client-side de CSV extrai lançamentos, contas a pagar e valores corretamente", async () => {
  const { parseCustomCSV, parseNumericValue } = await import("../src/lib/csvParser.ts");

  // Testa conversão de valores BRL e numéricos
  assert.equal(parseNumericValue("1240.00"), 1240);
  assert.equal(parseNumericValue("1.250,50"), 1250.5);
  assert.equal(parseNumericValue("R$ 3.500,00"), 3500);

  // Testa CSV padrão do modelo
  const csvSample = [
    "data,descricao,tipo,categoria,forma_pagamento,valor_brl",
    "2026-09-15,Vendas do dia no Pix,entrada,Vendas,Pix,890.00",
    "2026-09-15,Vendas no cartao de credito,entrada,Vendas,Credito a vista,1240.00",
    "2026-09-20,Fornecedor de bebidas,saida,Fornecedor,Boleto,3200.00",
    "2026-10-05,Aluguel do imovel,saida,Aluguel,Boleto,3500.00",
  ].join("\n");

  const res = parseCustomCSV(csvSample, "caixa.csv");
  assert.equal(res.success, true);
  assert.equal(res.validRows, 4);
  assert.equal(res.totalInflow, 890 + 1240);
  assert.equal(res.totalOutflow, 3200 + 3500);
  assert.equal(res.bills.length, 2);
  assert.ok(res.bills.some((b) => b.label.includes("Aluguel") && b.amount === 3500 && b.day === 5));
  assert.ok(res.bills.some((b) => b.label.includes("Fornecedor") && b.amount === 3200 && b.day === 20));

  // Testa CSV com delimitador ponto-e-vírgula e formato brasileiro
  const csvBR = [
    "data;descricao;tipo;valor",
    "10/09/2026;Taxa de maquininha;saida;150,50",
    "12/09/2026;Venda balcão;entrada;450,00",
  ].join("\n");
  const resBR = parseCustomCSV(csvBR, "extrato.csv");
  assert.equal(resBR.success, true);
  assert.equal(resBR.validRows, 2);
  assert.equal(resBR.totalInflow, 450);
  assert.equal(resBR.totalOutflow, 151); // 150.5 arredondado
  assert.equal(resBR.bills[0].day, 10);

  // Testa CSV vazio
  const resEmpty = parseCustomCSV("");
  assert.equal(resEmpty.success, false);
});

test("Plano combinado de múltiplas medidas soma deltas e melhora o saldo no dia mais apertado", () => {
  const loja = businesses.find((b) => b.id === "loja")!;
  const points = loja.forecast;
  const summary = summarize(points);
  const minIdx = summary.minIdx;

  const optGastos = loja.options.find((o) => o.id === "gastos")!;
  const optFornecedor = loja.options.find((o) => o.id === "fornecedor")!;

  assert.ok(optGastos.effect > 0);
  assert.ok(optFornecedor.effect > 0);

  const deltaGastos = optionDelta("gastos", minIdx, optGastos.effect, minIdx, points.length);
  const deltaFornecedor = optionDelta("fornecedor", minIdx, optFornecedor.effect, minIdx, points.length);

  assert.equal(deltaGastos, optGastos.effect);
  assert.equal(deltaFornecedor, optFornecedor.effect);

  const combinedAtMin = points[minIdx].central + deltaGastos + deltaFornecedor;
  assert.equal(
    combinedAtMin,
    points[minIdx].central + optGastos.effect + optFornecedor.effect,
    "Soma dos deltas no dia mais apertado deve ser exatamente aditiva",
  );
  assert.ok(combinedAtMin > points[minIdx].central);
});

test("Parser client-side de .OFX lê LEDGERBAL, concilia liquidações de maquininha e higieniza CPFs (LGPD)", async () => {
  const { parseCustomOFX, SAMPLE_OFX_STATEMENT, sanitizeLgpdDescription } = await import(
    "../src/lib/ofxParser.ts"
  );

  assert.equal(
    sanitizeLgpdDescription("PIX RECEBIDO CPF 123.456.789-00"),
    "PIX RECEBIDO CPF [DOC-OCULTO]",
  );

  const res = parseCustomOFX(SAMPLE_OFX_STATEMENT, "itau_setembro.ofx");
  assert.equal(res.success, true);
  assert.equal(res.bankId, "0341");
  assert.equal(res.ledgerBalance, 5480);
  assert.equal(res.validRows, 7);
  assert.equal(res.acquirerSettlementCount, 2); // Cielo + iFood
  assert.equal(res.coverageMode, "full_cash");
  assert.ok(res.bills.length >= 3);
});

test("Calendário Bancário FEBRABAN desloca feriados/fins de semana e gera templates MEI e Simples Nacional", async () => {
  const {
    isBusinessDayISO,
    nextBusinessDayISO,
    fifthBusinessDayOfMonth,
    getBrazilBillTemplates,
  } = await import("../src/lib/brazilCalendar.ts");

  // 07/09/2026 (Independência) não é dia útil; 05/09 (sábado) avança para terça 08/09
  assert.equal(isBusinessDayISO("2026-09-07"), false);
  assert.equal(nextBusinessDayISO("2026-09-05"), "2026-09-08");
  assert.equal(fifthBusinessDayOfMonth(2026, 9), 8);

  const simples = getBrazilBillTemplates("Simples Nacional", 60000);
  const mei = getBrazilBillTemplates("MEI", 12000);
  assert.equal(simples.length, 6);
  assert.equal(mei.length, 4);
  assert.ok(simples.some((b) => b.label.includes("5º dia útil")));
});

test("Gerador de Relatório Executivo de Caixa (PDF/HTML 1 página) inclui gráfico SVG, plano combinado e aviso de dados sintéticos", async () => {
  const { buildExecutiveReportHtml } = await import("../src/lib/report.ts");
  const bar = businesses.find((b) => b.id === "bar")!;

  const html = buildExecutiveReportHtml({
    business: bar,
    horizon: 60,
    activeOptionOverlays: ["fornecedor", "pixParcelas"],
  });

  assert.ok(html.includes("<!DOCTYPE html>"));
  assert.ok(html.includes(bar.name));
  assert.ok(html.includes("<svg"));
  assert.ok(html.includes("Plano Combinado Simulado (2 medidas)"));
  assert.ok(html.includes("dados sintéticos"));
  assert.ok(html.includes("disciplina de Empreendedorismo"));
});

test("Atalhos de teclado: teclas mapeiam para ações e respeitam modificadores e campos de texto", async () => {
  const { resolveHotkey, isTypingTarget, HOTKEY_HELP } = await import("../src/lib/hotkeys.ts");

  assert.deepEqual(resolveHotkey({ key: "n" }), { type: "new-entry", preset: "entry" });
  assert.deepEqual(resolveHotkey({ key: "N" }), { type: "new-entry", preset: "entry" });
  assert.deepEqual(resolveHotkey({ key: "v" }), { type: "new-entry", preset: "sale" });
  assert.deepEqual(resolveHotkey({ key: "c" }), { type: "new-entry", preset: "bill" });
  assert.deepEqual(resolveHotkey({ key: "2" }), { type: "tab", tab: "preflux" });
  assert.deepEqual(resolveHotkey({ key: "4" }), { type: "tab", tab: "caixa" });
  assert.deepEqual(resolveHotkey({ key: "Escape" }), { type: "escape" });
  assert.deepEqual(resolveHotkey({ key: "?" }), { type: "help" });

  // Ctrl/Cmd/Alt nunca são sequestrados (Ctrl+N, Ctrl+P, Ctrl+C continuam do navegador).
  assert.equal(resolveHotkey({ key: "n", ctrlKey: true }), null);
  assert.equal(resolveHotkey({ key: "p", metaKey: true }), null);
  assert.equal(resolveHotkey({ key: "c", altKey: true }), null);
  assert.equal(resolveHotkey({ key: "x" }), null);

  assert.equal(isTypingTarget({ tagName: "INPUT" }), true);
  assert.equal(isTypingTarget({ tagName: "SELECT" }), true);
  assert.equal(isTypingTarget({ tagName: "DIV", isContentEditable: true }), true);
  assert.equal(isTypingTarget({ tagName: "BUTTON" }), false);
  assert.equal(isTypingTarget(null), false);

  assert.ok(HOTKEY_HELP.length >= 10);
});

test("Curva do servidor: resposta da API vira a curva do negócio personalizado e respostas inválidas são ignoradas", async () => {
  const { parseServerForecast } = await import("../src/lib/apiClient.ts");
  const { isUsableForecast } = await import("../src/lib/customBusiness.ts");

  const serverPoints = Array.from({ length: 60 }, (_, i) => ({
    day: i + 1,
    date: isoAddDays(START_DATE, i),
    central: 5000 + i * 100,
    lower: 4000 + i * 100,
    upper: 6000 + i * 100,
    isBusinessDay: true,
    scheduledBills: [],
  }));
  const bundle = {
    forecast: serverPoints,
    model: { name: "RandomForestRegressor (teste)", mae: 500, baselineMae: 800, improvementPct: 37.5, historySource: "observed_statement" },
    monteCarlo: { paths: 2000 },
  };

  const parsed = parseServerForecast(bundle);
  assert.ok(parsed);
  assert.equal(parsed.points.length, 60);
  assert.deepEqual(Object.keys(parsed.points[0]).sort(), ["central", "date", "lower", "upper"]);
  assert.equal(parsed.source.monteCarloPaths, 2000);
  assert.ok(isUsableForecast(parsed.points));

  const profile = {
    name: "Padaria Teste",
    segment: "Alimentação" as const,
    tenure: "Mais de 2 anos" as const,
    source: "manual" as const,
    bills: [],
    initialBalance: 5000,
    monthlySales: 30000,
  };
  const withServer = buildCustomBusiness(profile, parsed);
  assert.equal(withServer.business.forecast[10].central, 6000);
  assert.equal(withServer.business.forecastSource?.modelName, "RandomForestRegressor (teste)");
  assert.equal(withServer.business.status.level, "positive");

  // Lançamentos locais continuam deslocando a curva vinda do servidor.
  const entry: LedgerEntry = {
    id: "custom-manual-1", businessId: "custom", kind: "out", amount: 1000, date: START_DATE,
    description: "Teste", category: "Fornecedor", payment: "Pix", installments: 1, future: false,
  };
  const shifted = applyLedger(withServer.business, withServer.data, [entry], []);
  assert.equal(shifted.business.forecast[10].central, 5000);
  assert.ok(shifted.business.forecastSource);

  // Curva curta, fora da data de referência ou malformada: volta para a série local.
  assert.equal(isUsableForecast(parsed.points.slice(0, 30)), false);
  assert.equal(isUsableForecast(parsed.points.map((p) => ({ ...p, date: isoAddDays(p.date, 5) }))), false);
  const local = buildCustomBusiness(profile, { points: parsed.points.slice(0, 30), source: parsed.source });
  assert.equal(local.business.forecastSource, undefined);
  assert.equal(local.business.forecast.length, 60);
  assert.equal(parseServerForecast({ forecast: [{ date: "x", central: "abc" }], model: {} }), null);
  assert.equal(parseServerForecast(null), null);
});

test("Premissas compartilhadas: custos sem dupla contagem e série local no patamar do faturamento informado", async () => {
  const { resolveCostStructure, segmentPrior, DAYS_PER_MONTH } = await import("../src/lib/segmentPriors.ts");

  const prior = segmentPrior("Alimentação");
  const monthly = 30000;
  // Mesmos números esperados no teste do backend (test_cost_structure_shared_priors_and_calibration).
  const none = resolveCostStructure(monthly, prior, 0);
  assert.ok(Math.abs(none.typicalMonthlyOverhead - 11700) < 0.01);
  assert.ok(Math.abs(none.variableDailyCost * DAYS_PER_MONTH - 15600) < 0.01);
  assert.ok(Math.abs(none.dailyCost * DAYS_PER_MONTH - 27300) < 0.01);

  const partial = resolveCostStructure(monthly, prior, 5000);
  assert.ok(Math.abs(partial.dailyCost * DAYS_PER_MONTH + 5000 - 27300) < 0.01);
  const heavy = resolveCostStructure(monthly, prior, 15000);
  assert.equal(heavy.unlistedOverheadDaily, 0);
  assert.ok(Math.abs(heavy.dailyCost * DAYS_PER_MONTH + 15000 - 30600) < 0.01);
  assert.equal(segmentPrior("Segmento inexistente").templateId, "bar");

  const profile = {
    name: "Padaria Teste",
    segment: "Alimentação" as const,
    tenure: "Mais de 2 anos" as const,
    source: "manual" as const,
    bills: [] as { id: string; label: string; amount: number; day: number }[],
    initialBalance: 5000,
    monthlySales: monthly,
  };
  const end = (p: typeof profile) => buildCustomBusiness(p).business.forecast[59].central;

  // Sem contas: o saldo sobe perto da sobra típica (9% de 2 meses), não o faturamento inteiro.
  const gain = end(profile) - 5000;
  assert.ok(gain > 0 && gain < monthly * 2 * 0.2, `ganho de 60 dias fora do esperado: ${gain}`);

  // Contas dentro do típico mudam o formato, não o patamar; contas acima do típico derrubam o saldo.
  const typicalBills = [
    { id: "b1", label: "Aluguel", amount: 3000, day: 5 },
    { id: "b2", label: "Folha de pagamento", amount: 4000, day: 5 },
  ];
  assert.ok(Math.abs(end({ ...profile, bills: typicalBills }) - end(profile)) < monthly * 2 * 0.06);
  const heavyBills = [...typicalBills, { id: "b3", label: "Fornecedor", amount: 12000, day: 10 }];
  assert.ok(end({ ...profile, bills: heavyBills }) < end(profile) - 8000);
});

test("Calendário bancário na série local: boleto de sábado/feriado sai no próximo dia útil e bate com o Caixa", () => {
  // 10/10/2026 é sábado e 12/10 é feriado nacional: o vencimento efetivo é terça, 13/10.
  const profile = {
    name: "Mercadinho Teste",
    segment: "Alimentação" as const,
    tenure: "Mais de 2 anos" as const,
    source: "manual" as const,
    bills: [{ id: "b1", label: "Fornecedor", amount: 12000, day: 10 }],
    initialBalance: 20000,
    monthlySales: 30000,
  };
  const { business, data } = buildCustomBusiness(profile);
  const at = (iso: string) => business.forecast.find((p) => p.date === iso)!.central;
  const delta = (iso: string) => at(iso) - at(isoAddDays(iso, -1));

  assert.ok(delta("2026-10-10") > -3000, "o boleto não pode sair no sábado");
  assert.ok(delta("2026-10-13") < -9000, "o boleto deve sair na terça, depois do feriado");

  // A lista de contas a pagar mostra a mesma data em que a curva desconta.
  const october = data.payables.filter((p) => p.description === "Fornecedor" && p.dueDate.startsWith("2026-10"));
  assert.deepEqual(october.map((p) => p.dueDate), ["2026-10-13"]);

  // Pagar a conta hoje tira a saída do dia 13/10 (sem deixar resíduo na curva).
  const paid: PaidRecord[] = [{ payableId: october[0].id, businessId: "custom", paidDate: START_DATE }];
  const after = applyLedger(business, data, [], paid).business.forecast;
  const afterAt = (iso: string) => after.find((p) => p.date === iso)!.central;
  assert.equal(afterAt("2026-10-12") - at("2026-10-12"), -12000);
  assert.equal(afterAt("2026-10-13") - at("2026-10-13"), 0);

  // Os negócios de demonstração não usam o calendário bancário (curvas calibradas à mão).
  const bar = businesses.find((b) => b.id === "bar")!;
  assert.equal(summarize(bar.forecast).min.date, "2026-10-13");
});

test("Data real no negócio personalizado: saldo datado, contas vencidas e lançamentos anteriores ao saldo", async () => {
  const { businessToday, localISODate } = await import("../src/data/mockData.ts");
  const { isUsableForecast } = await import("../src/lib/customBusiness.ts");

  // A data local não sofre deslocamento de fuso perto da meia-noite.
  assert.equal(localISODate(new Date(2026, 10, 11, 23, 30)), "2026-11-11");
  assert.equal(localISODate(new Date(2026, 0, 5, 0, 10)), "2026-01-05");

  const today = "2026-11-11";
  const profile = {
    name: "Padaria Teste",
    segment: "Alimentação" as const,
    tenure: "Mais de 2 anos" as const,
    source: "manual" as const,
    bills: [{ id: "b1", label: "Aluguel", amount: 3000, day: 5 }],
    initialBalance: 10000,
    monthlySales: 30000,
    balanceDate: "2026-11-01",
  };
  const { business, data } = buildCustomBusiness(profile, null, today);

  assert.equal(business.today, today);
  assert.equal(businessToday(business), today);
  assert.equal(business.balanceDate, "2026-11-01");
  assert.equal(business.forecast.length, 60);
  assert.equal(business.forecast[0].date, today);
  assert.ok(isUsableForecast(business.forecast, today));
  assert.equal(isUsableForecast(business.forecast), false, "curva da data real não vale na data de referência");

  // O aluguel de 05/11 venceu depois do saldo informado: fica atrasado (não é dado como pago),
  // a previsão já desconta e o saldo de hoje ainda não.
  const rent = data.payables.find((p) => p.description === "Aluguel" && p.dueDate === "2026-11-05")!;
  assert.equal(rent.status, "overdue");
  const noBills = buildCustomBusiness({ ...profile, bills: [] }, null, today);
  assert.ok(
    Math.abs(data.currentBalance - noBills.data.currentBalance) < 600,
    "o saldo de hoje não deve cair pela conta ainda não paga",
  );
  // Sem a conta atrasada (saldo informado hoje), a mesma curva começa R$ 3.000 acima.
  const fresh = buildCustomBusiness({ ...profile, balanceDate: today }, null, today);
  assert.equal(fresh.business.forecast[0].central - business.forecast[0].central, 3000);
  assert.equal(
    fresh.data.payables.find((p) => p.dueDate === "2026-11-05")?.status,
    "paid",
    "conta anterior ao saldo informado já está embutida nele",
  );

  // Pagar hoje: o saldo cai e a curva não muda (ela já contava com a saída).
  const paid: PaidRecord[] = [{ payableId: rent.id, businessId: "custom", paidDate: today }];
  const afterPay = applyLedger(business, data, [], paid);
  assert.equal(afterPay.data.currentBalance - data.currentBalance, -3000);
  assert.equal(afterPay.business.forecast[10].central, business.forecast[10].central);
  // No dia seguinte o pagamento continua valendo, sem devolver o dinheiro ao saldo.
  const tomorrow = buildCustomBusiness(profile, null, "2026-11-12");
  const tomorrowPaid = applyLedger(tomorrow.business, tomorrow.data, [], paid);
  assert.equal(tomorrowPaid.data.currentBalance - tomorrow.data.currentBalance, -3000);
  assert.equal(tomorrowPaid.data.payables.find((p) => p.id === rent.id)?.status, "paid");

  // Lançamento anterior à data do saldo já está no saldo informado; depois dela, conta.
  const entry = (id: string, date: string): LedgerEntry => ({
    id, businessId: "custom", kind: "in", amount: 500, date,
    description: "Venda", category: "Vendas", payment: "Pix", installments: 1, future: false,
  });
  const before = applyLedger(business, data, [entry("custom-manual-1", "2026-10-30")], []);
  assert.equal(before.data.currentBalance, data.currentBalance);
  const after = applyLedger(business, data, [entry("custom-manual-2", "2026-11-03")], []);
  assert.equal(after.data.currentBalance - data.currentBalance, 500);
  assert.equal(after.business.forecast[0].central - business.forecast[0].central, 500);

  // As demonstrações continuam na data de referência fixa.
  const bar = businesses.find((b) => b.id === "bar")!;
  assert.equal(businessToday(bar), START_DATE);
  assert.equal(bar.forecast[0].date, START_DATE);
});

test("Negócio personalizado: o saldo de hoje é exatamente o saldo informado", () => {
  const profile = {
    name: "Padaria Teste",
    segment: "Alimentação" as const,
    tenure: "Mais de 2 anos" as const,
    source: "manual" as const,
    bills: [{ id: "b1", label: "Aluguel", amount: 3000, day: 5 }],
    initialBalance: 4800,
    monthlySales: 30000,
  };
  assert.equal(buildCustomBusiness(profile).data.currentBalance, 4800);
  assert.equal(buildCustomBusiness(profile, null, "2026-11-11").data.currentBalance, 4800);
  // Mesmo com conta vencida desde a data do saldo: só cai quando a conta é baixada.
  const stale = buildCustomBusiness({ ...profile, balanceDate: "2026-11-01" }, null, "2026-11-11");
  assert.equal(stale.data.currentBalance, 4800);
});

test("Paridade com o motor do servidor: sem extrato real, a série local dá a mesma curva central", () => {
  // Os valores abaixo são os mesmos afirmados em backend/tests (test_structural_parity_with_frontend).
  // Se um lado mudar a conta sem o outro, um dos dois testes quebra.
  const near = (actual: number, expected: number) =>
    assert.ok(Math.abs(actual - expected) <= 1, `esperado ${expected}, obtido ${actual}`);

  const padaria = buildCustomBusiness({
    name: "Paridade",
    segment: "Alimentação",
    tenure: "Mais de 2 anos",
    source: "manual" as never,
    bills: [
      { id: "b1", label: "Aluguel", amount: 3000, day: 5 },
      { id: "b2", label: "Fornecedor", amount: 12000, day: 10 },
    ],
    initialBalance: 20000,
    monthlySales: 30000,
  }).business.forecast;
  const expectedPadaria: [number, number][] = [
    [0, 20000], [1, 20531], [10, 25256], [20, 26586], [28, 18219], [45, 26930], [59, 18245],
  ];
  expectedPadaria.forEach(([i, v]) => near(padaria[i].central, v));

  // Margem estreita, contas grandes e agenda de cartão parcialmente comprometida.
  const mercado = buildCustomBusiness({
    name: "Paridade",
    segment: "Mercado de bairro",
    tenure: "Mais de 2 anos",
    source: "manual" as never,
    bills: [
      { id: "b1", label: "Aluguel", amount: 15750, day: 5 },
      { id: "b2", label: "Fornecedor", amount: 21000, day: 10 },
      { id: "b3", label: "Folha de pagamento", amount: 15750, day: 5 },
    ],
    initialBalance: 14200,
    monthlySales: 210000,
    encumberedReceivablesPct: 30,
  }).business.forecast;
  const expectedMercado: [number, number][] = [
    [0, 14200], [1, 14488], [10, 24161], [20, 1144], [28, -17026], [45, 184], [59, -45079],
  ];
  expectedMercado.forEach(([i, v]) => near(mercado[i].central, v));
});

test("Paridade do caixa com o servidor: saldo datado, prazos por forma de pagamento, vencidas e baixas", () => {
  // Mesmo cenário e mesmos valores de backend/tests (test_ledger_semantics_mirror_app).
  const today = "2026-11-11";
  const { business, data } = buildCustomBusiness(
    {
      name: "Caixa Teste",
      segment: "Alimentação",
      tenure: "Mais de 2 anos",
      source: "manual" as never,
      initialBalance: 10000,
      monthlySales: 30000,
      balanceDate: "2026-11-01",
      bills: [
        { id: "b1", label: "Aluguel", amount: 3000, day: 5 },
        { id: "b2", label: "Fornecedor", amount: 4000, day: 10 },
        { id: "b3", label: "Folha de pagamento (5º dia útil)", amount: 2500, day: 8 },
      ],
    },
    null,
    today,
  );
  const mk = (
    n: number, kind: "in" | "out", amount: number, payment: string, date: string,
    extra: Partial<LedgerEntry> = {},
  ): LedgerEntry => ({
    id: `custom-manual-${n}`, businessId: "custom", kind, amount, date, payment,
    description: `Lançamento ${n}`, category: "Vendas", installments: 1, future: false, ...extra,
  });
  const entries: LedgerEntry[] = [
    mk(1, "in", 500, "Pix", "2026-10-30"), // anterior ao saldo informado: já está nele
    mk(2, "in", 1200, "Crédito à vista", "2026-11-03"), // entra em D+30
    mk(3, "in", 900, "Crédito parcelado", "2026-11-04", { installments: 3 }),
    mk(4, "out", 250, "Pix", "2026-11-06"),
    mk(5, "out", 800, "Boleto", "2026-11-02", { future: true, dueDate: "2026-11-08" }), // vencido
    mk(6, "out", 600, "Boleto", "2026-11-02", { future: true, dueDate: "2026-11-20" }),
    mk(7, "in", 400, "Delivery (app)", "2026-11-09"), // D+7, líquido de 18%
    mk(8, "in", 350, "Débito", "2026-11-10"), // D+1 = hoje
    mk(9, "out", 700, "Boleto", "2026-11-02", { future: true, dueDate: "2026-11-25" }), // pago antes
  ];
  const paid: PaidRecord[] = [
    { payableId: "custom-aluguel-2026-11-05", businessId: "custom", paidDate: "2026-11-06" },
    { payableId: "custom-aluguel-2026-12-07", businessId: "custom", paidDate: "2026-11-10" },
    { payableId: "custom-manual-9", businessId: "custom", paidDate: "2026-11-09" },
  ];
  const out = applyLedger(business, data, entries, paid);

  // 10.000 − 3.000 (aluguel de nov.) − 3.000 (aluguel de dez. adiantado) − 250 + 350 − 700
  assert.equal(out.data.currentBalance, 3400);
  const expected: [number, number][] = [
    [0, -3900], [1, -3444], [5, -1595], [9, -693], [22, 6170], [26, 5297], [40, 6925], [59, 9184],
  ];
  expected.forEach(([i, v]) =>
    assert.ok(
      Math.abs(out.business.forecast[i].central - v) <= 1,
      `dia ${i}: esperado ${v}, obtido ${out.business.forecast[i].central}`,
    ),
  );

  // Folha no 5º dia útil: 02/11 é feriado, então em novembro de 2026 cai em 09/11 (e não no dia 8).
  const open = out.data.payables.filter((p) => p.status !== "paid");
  const folha = open.find((p) => p.description.startsWith("Folha"))!;
  assert.equal(folha.dueDate, "2026-11-09");
  assert.equal(folha.status, "overdue");
  assert.equal(open.find((p) => p.id === "custom-fornecedor-2026-11-10")?.status, "overdue");
});

test("Calendário bancário: feriados móveis calculados para qualquer ano", async () => {
  const { isBusinessDayISO, movableHolidaysISO, nextBusinessDayISO, fifthBusinessDayOfMonth } =
    await import("../src/lib/brazilCalendar.ts");
  // Reproduz a tabela antiga (2025–2027)…
  assert.deepEqual([...movableHolidaysISO(2026)].sort(), ["2026-02-16", "2026-02-17", "2026-04-03", "2026-06-04"]);
  assert.deepEqual([...movableHolidaysISO(2025)].sort(), ["2025-03-03", "2025-03-04", "2025-04-18", "2025-06-19"]);
  // …e continua valendo depois dela: Páscoa de 2028 é 16/04.
  assert.deepEqual([...movableHolidaysISO(2028)].sort(), ["2028-02-28", "2028-02-29", "2028-04-14", "2028-06-15"]);
  assert.equal(isBusinessDayISO("2028-04-14"), false);
  assert.equal(nextBusinessDayISO("2028-04-14"), "2028-04-17");
  assert.equal(fifthBusinessDayOfMonth(2026, 11), 9);
});

test("Sincronização do caixa: o formato do servidor vira lançamentos e baixas do app", async () => {
  const { parseServerLedger } = await import("../src/lib/apiClient.ts");
  const parsed = parseServerLedger({
    entries: [
      { id: "custom-manual-1", kind: "in", amount: 900, method: "Crédito parcelado", description: "Venda",
        category: "Vendas", date: "2026-11-04", future: false, dueDate: null, installments: 3, reconciledAcquirer: false },
      { id: "custom-manual-2", kind: "out", amount: 600, method: "Boleto", description: "Boleto",
        category: "Fornecedor", date: "2026-11-02", future: true, dueDate: "2026-11-20", installments: 1 },
      // Liquidação conciliada de extrato: fica só no servidor.
      { id: "ofx-1", kind: "in", amount: 1500, method: "Pix", description: "CIELO", category: "Vendas",
        date: "2026-11-05", future: false, installments: 1, reconciledAcquirer: true },
      // Linhas inválidas são descartadas, não quebram a leitura.
      { id: "ruim", kind: "in", amount: 0, method: "Pix", date: "2026-11-05" },
      { kind: "in", amount: 10, date: "2026-11-05" },
    ],
    paid: [{ payableId: "custom-aluguel-2026-11-05", businessId: "custom", paidDate: "2026-11-06" }, { payableId: 3 }],
  });
  assert.ok(parsed);
  assert.deepEqual(parsed.entries.map((e) => e.id), ["custom-manual-1", "custom-manual-2"]);
  assert.equal(parsed.entries[0].payment, "Crédito parcelado");
  assert.equal(parsed.entries[0].installments, 3);
  assert.equal(parsed.entries[0].businessId, "custom");
  assert.equal(parsed.entries[0].dueDate, undefined);
  assert.equal(parsed.entries[1].dueDate, "2026-11-20");
  assert.equal(parsed.entries[1].future, true);
  assert.deepEqual(parsed.paid, [
    { payableId: "custom-aluguel-2026-11-05", businessId: "custom", paidDate: "2026-11-06" },
  ]);
  assert.equal(parseServerLedger(null), null);
  assert.equal(parseServerLedger({ entries: "x" }), null);

  // Ida e volta: o que o app envia e o servidor devolve produz o mesmo efeito no caixa.
  const { business, data } = buildCustomBusiness(
    { name: "T", segment: "Alimentação", tenure: "Mais de 2 anos", source: "manual" as never, bills: [],
      initialBalance: 5000, monthlySales: 30000 },
    null,
    "2026-11-11",
  );
  const viaServer = applyLedger(business, data, parsed.entries, parsed.paid);
  const shift = (i: number) => viaServer.business.forecast[i].central - business.forecast[i].central;
  // Venda de 900 em 3x: parcelas de 300 em 04/12, 03/01 e 02/02 (a última fora dos 60 dias).
  // Boleto de 600 vence em 20/11.
  assert.equal(shift(8), 0); // 19/11: nada ainda
  assert.equal(shift(9), -600); // 20/11: sai o boleto
  assert.equal(shift(23), -300); // 04/12: primeira parcela
  assert.equal(shift(59), 0); // 09/01: duas parcelas recebidas compensam o boleto
});

test("Importação de extrato: totais diários sem as contas fixas e linhas reais no Caixa", async () => {
  const { parseCustomOFX, SAMPLE_OFX_STATEMENT } = await import("../src/lib/ofxParser.ts");
  const { parseCustomCSV, toISODate } = await import("../src/lib/csvParser.ts");
  const { aggregateDailyHistory } = await import("../src/lib/customBusiness.ts");

  // As saídas que viraram contas fixas não entram no histórico operacional (evita dupla contagem).
  const agg = aggregateDailyHistory(
    [
      { date: "2026-11-03", amount: 1000, isOut: false },
      { date: "2026-11-03", amount: 300, isOut: true, billKey: "Aluguel-3" },
      { date: "2026-11-03", amount: 80, isOut: true, billKey: "Padaria-3" },
      { date: "2026-11-02", amount: 50, isOut: true },
      { date: "data ruim", amount: 999, isOut: false },
    ],
    new Set(["Aluguel-3"]),
  );
  assert.deepEqual(agg, [
    { date: "2026-11-02", inflow: 0, outflow: 50, rawOutflow: 50 },
    {
      date: "2026-11-03", inflow: 1000, outflow: 80, rawOutflow: 380,
      billOutflows: { "Aluguel-3": 300 },
    },
  ]);

  const ofx = parseCustomOFX(SAMPLE_OFX_STATEMENT, "exemplo.ofx");
  assert.ok(ofx.success);
  assert.equal(ofx.transactions.length, ofx.validRows);
  assert.equal(ofx.dailyHistory.length, ofx.historyDaysObserved);
  const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
  assert.ok(Math.abs(sum(ofx.dailyHistory.map((d) => d.inflow)) - ofx.totalInflow) <= 1);
  // Todas as saídas do exemplo viraram contas fixas (até 6): o histórico operacional não as repete.
  const billsTotal = sum(ofx.bills.map((b) => b.amount));
  assert.ok(Math.abs(sum(ofx.dailyHistory.map((d) => d.outflow)) + billsTotal - ofx.totalOutflow) <= ofx.bills.length);
  assert.ok(ofx.transactions.every((t) => t.origin === "extrato" && /^\d{4}-\d{2}-\d{2}$/.test(t.date)));
  assert.ok(ofx.transactions[0].date >= ofx.transactions.at(-1)!.date, "mais recentes primeiro");

  assert.equal(toISODate("05/11/2026"), "2026-11-05");
  assert.equal(toISODate("2026-11-05"), "2026-11-05");
  assert.equal(toISODate("dia 5"), null);
  const csv = parseCustomCSV(
    "data;descricao;tipo;categoria;forma;valor\n" +
      "03/11/2026;Vendas do dia;entrada;Vendas;Pix;1.200,50\n" +
      "04/11/2026;Vendas do dia;entrada;Vendas;Débito;800,00\n" +
      "05/11/2026;Aluguel;saida;Aluguel;Boleto;3.000,00\n",
    "caixa.csv",
  );
  assert.ok(csv.success);
  assert.equal(csv.transactions.length, 3);
  assert.equal(csv.transactions[0].date, "2026-11-05");
  assert.equal(csv.transactions[0].amount, -3000);
  assert.equal(csv.transactions[2].payment, "Pix");
  assert.deepEqual(
    csv.dailyHistory.map(({ date, inflow, outflow }) => ({ date, inflow, outflow })),
    [
      { date: "2026-11-03", inflow: 1200.5, outflow: 0 },
      { date: "2026-11-04", inflow: 800, outflow: 0 },
      { date: "2026-11-05", inflow: 0, outflow: 0 }, // o aluguel virou conta fixa
    ],
  );
  assert.deepEqual(csv.importedBillKeys, { "csv-bill-1": "Aluguel-5" });

  // No Caixa aparecem as linhas reais (até hoje) e elas não mexem no saldo nem na curva.
  const profile = {
    name: "Importado", segment: "Alimentação" as const, tenure: "Mais de 2 anos" as const,
    source: "file" as const, bills: [], initialBalance: 5000, monthlySales: 30000,
  };
  const plain = buildCustomBusiness(profile, null, "2026-11-04");
  const withImport = buildCustomBusiness(
    { ...profile, importedTransactions: csv.transactions, dailyHistory: csv.dailyHistory },
    null,
    "2026-11-04",
  );
  assert.equal(plain.data.importedHistory, undefined);
  assert.deepEqual(withImport.data.importedHistory, { from: "2026-11-03", count: 2 });
  assert.deepEqual(withImport.data.transactions.map((t) => t.date), ["2026-11-04", "2026-11-03"]);
  assert.equal(withImport.data.currentBalance, plain.data.currentBalance);
  assert.deepEqual(withImport.business.forecast, plain.business.forecast);
});

test("Margem e despesas fixas informadas pelo lojista: mesmos valores do servidor", () => {
  // Mesmos valores de backend/tests (test_merchant_margin_and_fixed_costs_overrides).
  const base = {
    name: "Margem",
    segment: "Alimentação" as const,
    tenure: "Mais de 2 anos" as const,
    source: "manual" as never,
    bills: [{ id: "b1", label: "Aluguel", amount: 3000, day: 5 }],
    initialBalance: 20000,
    monthlySales: 30000,
  };
  const pick = (p: object) => {
    const f = buildCustomBusiness({ ...base, ...p }).business.forecast;
    return [1, 20, 59].map((i) => f[i].central);
  };
  const near = (actual: number[], expected: number[]) =>
    actual.forEach((v, k) => assert.ok(Math.abs(v - expected[k]) <= 1, `esperado ${expected[k]}, obtido ${v}`));

  near(pick({}), [20245, 20862, 25360]); // premissas do segmento
  near(pick({ grossMarginPct: 35 }), [20116, 18296, 17791]); // margem menor que a típica (48%)
  near(pick({ fixedCostsComplete: true }), [20531, 26586, 42245]); // sem despesas estimadas além das contas
  near(pick({ grossMarginPct: 35, fixedCostsComplete: true }), [20403, 24020, 34676]);

  // Margem curta informada bloqueia promoção, como no diagnóstico do servidor.
  const curta = buildCustomBusiness({ ...base, grossMarginPct: 22 }).business;
  assert.equal(curta.promotion.status, "blocked");
  assert.match(curta.promotion.blockedReason ?? "", /22%/);
  assert.equal(buildCustomBusiness(base).business.promotion.status, "possible");
});

test("Mescla do caixa entre dispositivos: pendências e adoção do resultado", async () => {
  const sync = await import("../src/lib/ledgerSync.ts");
  let pending = sync.EMPTY_PENDING;
  assert.equal(sync.hasPendingOps(pending), false);

  pending = sync.withDeletedEntry(pending, "custom-manual-1", true, 100);
  pending = sync.withDeletedEntry(pending, "custom-manual-1", true, 150); // repetido não duplica
  assert.deepEqual(pending.deletedEntryIds, ["custom-manual-1"]);
  assert.deepEqual(pending.unpaid, [{ payableId: "custom-manual-1", at: 150 }]);

  const aluguel = "custom-aluguel-2026-11-05";
  pending = sync.withUnpaid(pending, aluguel, 200);
  pending = sync.withUnpaid(pending, aluguel, 300); // fica só o mais recente
  assert.equal(pending.unpaid.filter((u) => u.payableId === aluguel).length, 1);

  // Marcar de novo antes de enviar anula o "desfazer" e registra a baixa como nova (é o que
  // permite ao servidor distinguir uma baixa feita agora de um reenvio do estado antigo).
  const remarked = sync.withNewlyPaid(pending, aluguel);
  assert.equal(remarked.unpaid.some((u) => u.payableId === aluguel), false);
  assert.deepEqual(remarked.newlyPaid, [aluguel]);
  assert.deepEqual(sync.withNewlyPaid(remarked, aluguel).newlyPaid, [aluguel], "não duplica");
  // E desfazer de novo tira a baixa da lista de novas.
  assert.deepEqual(sync.withUnpaid(remarked, aluguel, 500).newlyPaid, []);

  // O que entrou enquanto a mescla estava no ar sobrevive à limpeza do que foi enviado.
  const sent = sync.withNewlyPaid(pending, aluguel);
  const during = sync.withDeletedEntry(sent, "custom-manual-9", false, 400);
  assert.deepEqual(sync.withoutSent(during, sent), {
    deletedEntryIds: ["custom-manual-9"],
    unpaid: [],
    newlyPaid: [],
  });

  // Pendente gravado no formato anterior (sem newlyPaid) é lido sem quebrar.
  assert.deepEqual(sync.normalizePending({ deletedEntryIds: ["a"], unpaid: [] }), {
    deletedEntryIds: ["a"],
    unpaid: [],
    newlyPaid: [],
  });
  assert.deepEqual(sync.normalizePending(null), sync.EMPTY_PENDING);

  const e = (id: string, businessId: LedgerEntry["businessId"], amount = 100): LedgerEntry => ({
    id, businessId, kind: "in", amount, date: "2026-11-10", description: "x", category: "Vendas",
    payment: "Pix", installments: 1, future: false,
  });
  const local = { entries: [e("custom-manual-2", "custom"), e("bar-manual-1", "bar")], paid: [] as PaidRecord[] };
  const merged = {
    entries: [e("custom-manual-3", "custom"), e("custom-manual-2", "custom")],
    paid: [{ payableId: "custom-aluguel-2026-11-05", businessId: "custom" as const, paidDate: "2026-11-06" }],
  };
  const next = sync.adoptMerged(local.entries, local.paid, merged);
  assert.deepEqual(next.entries.map((x) => x.id), ["custom-manual-3", "custom-manual-2", "bar-manual-1"]);
  assert.equal(next.paid.length, 1);

  // Mesmo conteúdo em outra ordem não dispara nova adoção; valor diferente dispara.
  assert.ok(sync.sameCustomLedger({ entries: [...merged.entries].reverse(), paid: merged.paid }, merged));
  assert.equal(
    sync.sameCustomLedger({ entries: [e("custom-manual-3", "custom", 999), e("custom-manual-2", "custom")], paid: merged.paid }, merged),
    false,
  );
});

test("Histórico importado acompanha as contas atuais: remover uma conta devolve as saídas dela ao dia a dia", async () => {
  const { dailyHistoryForBills } = await import("../src/lib/customBusiness.ts");
  const history = [
    { date: "2026-11-02", inflow: 900, outflow: 50, rawOutflow: 50 },
    {
      date: "2026-11-05", inflow: 0, outflow: 0, rawOutflow: 3400,
      billOutflows: { "Aluguel-5": 3000, "Internet-5": 400 },
    },
    { date: "2026-11-06", inflow: 700, outflow: 120 }, // linha antiga, sem detalhamento
  ];
  const keys = { "csv-bill-1": "Aluguel-5", "csv-bill-2": "Internet-5" };
  const bills = [
    { id: "csv-bill-1", label: "Aluguel", amount: 3000, day: 5 },
    { id: "csv-bill-2", label: "Internet", amount: 400, day: 5 },
  ];
  // As duas contas cadastradas: nenhuma das duas saídas conta como despesa do dia.
  assert.deepEqual(dailyHistoryForBills(history, keys, bills)?.map((r) => r.outflow), [50, 0, 120]);
  // Internet removida (ou zerada) no assistente: os R$ 400 voltam ao histórico operacional.
  assert.deepEqual(dailyHistoryForBills(history, keys, [bills[0]])?.map((r) => r.outflow), [50, 400, 120]);
  assert.deepEqual(
    dailyHistoryForBills(history, keys, [bills[0], { ...bills[1], amount: 0 }])?.map((r) => r.outflow),
    [50, 400, 120],
  );
  // Sem contas: tudo é despesa do dia a dia. Sem histórico: nada a enviar.
  assert.deepEqual(dailyHistoryForBills(history, keys, [])?.map((r) => r.outflow), [50, 3400, 120]);
  assert.equal(dailyHistoryForBills(undefined, keys, bills), undefined);
  // O que segue para o servidor é só data, entradas e saídas.
  assert.deepEqual(Object.keys(dailyHistoryForBills(history, keys, bills)![1]).sort(), ["date", "inflow", "outflow"]);
});

test("Aba Vendas com planilha importada: vendas por dia reais, só linhas de venda", async () => {
  const { importedDailySales } = await import("../src/lib/customBusiness.ts");
  const line = (date: string, amount: number, category: string, origin: "planilha" | "extrato" = "planilha") => ({
    id: `${date}-${amount}`, date, description: "Movimento", category, payment: "Pix", amount, origin,
  });
  const today = "2026-11-11";
  const rows = [
    line("2026-11-02", 800, "Vendas"),
    line("2026-11-02", 200, "Vendas"),
    line("2026-11-04", 650, "Venda balcão"),
    line("2026-11-06", 900, "Vendas"),
    line("2026-11-06", 5000, "Aporte do sócio"), // entrada que não é venda
    line("2026-11-07", -3000, "Aluguel"), // saída
    line("2026-11-08", 1500, "Vendas", "extrato"), // recebimento do extrato, não venda do dia
    line("2026-11-20", 999, "Vendas"), // depois de hoje: fora
  ];
  const sales = importedDailySales(rows, today)!;
  assert.ok(sales);
  assert.equal(sales[0].date, "2026-11-02");
  assert.equal(sales.at(-1)!.date, today);
  assert.equal(sales.length, 10);
  assert.deepEqual(sales.slice(0, 5).map((d) => [d.total, d.count]), [[1000, 2], [0, 0], [650, 1], [0, 0], [900, 1]]);
  assert.equal(sales.reduce((s, d) => s + d.total, 0), 2550);

  // Vendas antigas (fora dos últimos 30 dias) não viram 30 dias zerados.
  const old = ["2026-09-15", "2026-09-16", "2026-09-17", "2026-09-18"].map((d) => line(d, 500, "Vendas"));
  assert.equal(importedDailySales(old, today), null);

  // Poucos dias com venda ou cobertura curta: mantém a simulação (sinalizada na tela).
  assert.equal(importedDailySales(rows.slice(0, 3), today), null);
  assert.equal(importedDailySales([line("2026-11-08", 1, "Vendas"), line("2026-11-09", 1, "Vendas"), line("2026-11-10", 1, "Vendas")], today), null);

  const profile = {
    name: "Vendas", segment: "Alimentação" as const, tenure: "Mais de 2 anos" as const,
    source: "file" as const, bills: [], initialBalance: 5000, monthlySales: 30000,
    importedTransactions: rows,
  };
  const { data } = buildCustomBusiness(profile, null, today);
  assert.deepEqual(data.importedSales, { from: "2026-11-02", days: 10 });
  assert.equal(data.dailySales.length, 10);
});

test("LGPD: planilha importada mascara CPF/CNPJ de terceiros nas linhas e nas contas", async () => {
  const { parseCustomCSV } = await import("../src/lib/csvParser.ts");
  const csv = parseCustomCSV(
    "data;descricao;tipo;valor\n" +
      "03/11/2026;PIX RECEBIDO DE JOAO CPF 123.456.789-00;entrada;150,00\n" +
      "04/11/2026;Venda balcão;entrada;200,00\n" +
      "05/11/2026;Boleto FORNECEDOR LTDA 12.345.678/0001-90;saida;900,00\n",
    "caixa.csv",
  );
  assert.ok(csv.success);
  const texts = [...csv.transactions.map((t) => t.description), ...csv.bills.map((b) => b.label)].join(" | ");
  assert.doesNotMatch(texts, /123\.456\.789-00|12\.345\.678\/0001-90/);
  assert.match(texts, /\[DOC-OCULTO\]/);
  assert.match(texts, /\[CNPJ-OCULTO\]/);
});

test("Formas de pagamento medidas na planilha importada substituem as do segmento", async () => {
  const { matchPaymentMethod, observedPaymentMix, simulationFromMix, MIX_MIN_COVERAGE } =
    await import("../src/lib/paymentMix.ts");
  const { paymentTerms } = await import("../src/lib/receivables.ts");

  assert.equal(matchPaymentMethod("PIX"), "Pix");
  assert.equal(matchPaymentMethod("Cartão de Crédito 3x"), "Crédito parcelado");
  assert.equal(matchPaymentMethod("credito a vista"), "Crédito à vista");
  assert.equal(matchPaymentMethod("Cartão de débito"), "Débito");
  assert.equal(matchPaymentMethod("Dinheiro / espécie"), "Dinheiro");
  assert.equal(matchPaymentMethod("iFood"), "Delivery (app)");
  // "Cartão" sem dizer qual fica de fora: débito e crédito têm prazos muito diferentes.
  assert.equal(matchPaymentMethod("Cartão"), null);
  assert.equal(matchPaymentMethod(""), null);

  const line = (date: string, amount: number, payment: string, origin: "planilha" | "extrato" = "planilha") => ({
    id: `${date}-${payment}`, date, description: "Venda", category: "Vendas", payment, amount, origin,
  });
  const days = ["01", "02", "03", "04", "05", "06", "07"].map((d) => `2026-11-${d}`);
  const rows = [
    ...days.map((d) => line(d, 600, "Pix")),
    ...days.map((d) => line(d, 300, "Crédito 2x")),
    ...days.map((d) => line(d, 100, "Dinheiro")),
    line("2026-11-03", 5000, "Pix", "extrato"), // recebimento do banco: fora da conta
  ];
  const mix = observedPaymentMix(rows, () => true)!;
  assert.ok(mix);
  assert.deepEqual(mix.shares, { Pix: 0.6, "Crédito parcelado": 0.3, Dinheiro: 0.1 });
  assert.equal(mix.coverage, 1);
  assert.equal(mix.days, 7);

  // Os termos exibidos passam a usar as participações medidas (e só as formas que existem).
  const sim = { monthlySales: 30000, pixShare: 0.2, cardFee: 0.034, pixElasticity: 3, installmentShare: 0.1, currentMaxInstallments: 3 as const, lossPerInstallmentRemoved: 0.1, margin: 0.4 };
  const terms = paymentTerms("cafe", sim, mix.shares);
  assert.deepEqual(terms.map((t) => [t.method, t.share]), [["Pix", 0.6], ["Dinheiro", 0.1], ["Crédito parcelado", 0.3]]);
  assert.notDeepEqual(paymentTerms("cafe", sim).map((t) => t.share), terms.map((t) => t.share));

  // Simulador do Pix: pode migrar crédito + dinheiro (40%), e desse grupo 75% é crédito.
  const fromMix = simulationFromMix(mix.shares);
  assert.equal(fromMix.pixShare, 0.6);
  assert.equal(fromMix.installmentShare, 0.3);
  assert.ok(Math.abs(fromMix.migratablePool - 0.4) < 1e-9);
  assert.ok(Math.abs(fromMix.creditPortion - 0.75) < 1e-9);

  // Dados fracos mantêm a estimativa do segmento: poucos dias, ou forma de pagamento ilegível.
  assert.equal(observedPaymentMix(rows.filter((r) => r.date <= "2026-11-04"), () => true), null);
  const vague = days.flatMap((d) => [line(d, 900, "Cartão"), line(d, 100, "Pix")]);
  assert.equal(observedPaymentMix(vague, () => true), null, `cobertura abaixo de ${MIX_MIN_COVERAGE}`);
  assert.equal(observedPaymentMix([], () => true), null);

  // No negócio personalizado, a planilha alimenta a tela e o simulador.
  const profile = {
    name: "Mix", segment: "Alimentação" as const, tenure: "Mais de 2 anos" as const,
    source: "file" as const, bills: [], initialBalance: 5000, monthlySales: 30000,
    importedTransactions: rows,
  };
  const { business, data } = buildCustomBusiness(profile, null, "2026-11-08");
  assert.deepEqual(business.paymentShares, mix.shares);
  assert.deepEqual(data.importedPaymentMix, { coverage: 1, days: 7 });
  assert.equal(business.simulation.pixShare, 0.6);
  assert.ok(Math.abs((business.simulation.migratablePool ?? 0) - 0.4) < 1e-9);
  // Sem planilha, tudo segue as premissas do segmento.
  const plain = buildCustomBusiness({ ...profile, importedTransactions: [] }, null, "2026-11-08");
  assert.equal(plain.business.paymentShares, undefined);
  assert.equal(plain.data.importedPaymentMix, undefined);
});

test("Saldo com sinal: valores negativos (cheque especial) não viram positivos", async () => {
  const { parseSignedBRL, parseBRL } = await import("../src/lib/format.ts");
  assert.equal(parseSignedBRL("-2.500,00"), -2500);
  assert.equal(parseSignedBRL("−1.234,56"), -1234.56);
  assert.equal(parseSignedBRL("R$ -800"), -800);
  assert.equal(parseSignedBRL("(300,00)"), -300);
  assert.equal(parseSignedBRL("4.000"), 4000);
  assert.equal(parseSignedBRL("-0"), 0);
  assert.ok(!Object.is(parseSignedBRL("-0"), -0));
  // Venda, conta e lançamento continuam sem sinal.
  assert.equal(parseBRL("-2.500,00"), 2500);
});

test("Sincronização do caixa: datas inválidas vindas do servidor são descartadas sem derrubar o app", async () => {
  const { parseServerLedger, isISODate } = await import("../src/lib/apiClient.ts");
  assert.ok(isISODate("2026-11-12"));
  for (const bad of ["abc", "2026-13-01", "2026-02-30", "12/11/2026", "2026-11-12T00:00:00Z", null, 20261112]) {
    assert.equal(isISODate(bad), false, String(bad));
  }
  const parsed = parseServerLedger({
    entries: [
      { id: "ok", kind: "in", amount: 100, method: "Pix", description: "x", category: "Vendas", date: "2026-11-10", installments: 1 },
      { id: "data-ruim", kind: "in", amount: 100, method: "Pix", description: "x", category: "Vendas", date: "abc", installments: 1 },
      { id: "venc-ruim", kind: "out", amount: 50, method: "Boleto", description: "x", category: "Fornecedor",
        date: "2026-11-10", future: true, dueDate: "2026-02-30", installments: 1 },
    ],
    paid: [{ payableId: "a", paidDate: "ontem" }, { payableId: "b", paidDate: "2026-11-11" }],
  });
  assert.ok(parsed);
  assert.deepEqual(parsed.entries.map((e) => e.id), ["ok"]);
  assert.deepEqual(parsed.paid.map((p) => p.payableId), ["b"]);
});

test("Backup do piloto: salva e restaura os dados do navegador e recusa arquivos estranhos", async () => {
  const { buildBackup, parseBackup, restoreBackup, backupFileName, BACKUP_KEYS } = await import("../src/lib/backup.ts");
  const mem = (init: Record<string, string>) => {
    const m = new Map(Object.entries(init));
    return {
      getItem: (k: string) => (m.has(k) ? m.get(k)! : null),
      setItem: (k: string, v: string) => void m.set(k, v),
      removeItem: (k: string) => void m.delete(k),
      dump: () => Object.fromEntries(m),
    };
  };
  const original = mem({
    "preflux-custom-profile": JSON.stringify({ name: "Bar Teste", segment: "Bar e restaurante", initialBalance: -1500 }),
    "preflux-entries": JSON.stringify([{ id: "a" }, { id: "b" }]),
    "preflux-paid": JSON.stringify([{ payableId: "x" }]),
    "preflux-onboarding": "done",
    "preflux-mvp-session": JSON.stringify({ token: "segredo" }),
    "preflux-ledger-pending": JSON.stringify({ deletedIds: ["z"] }),
  });
  const backup = buildBackup(original, new Date("2026-11-13T15:00:00Z"));
  assert.equal(backup.app, "preflux");
  assert.ok(!("preflux-mvp-session" in backup.data), "o token de login não vai para o arquivo");
  assert.ok(!("preflux-ledger-pending" in backup.data));

  const parsed = parseBackup(JSON.stringify(backup));
  assert.ok(parsed.ok);
  if (!parsed.ok) return;
  assert.deepEqual(parsed.summary, { exportedAt: "2026-11-13T15:00:00.000Z", businessName: "Bar Teste", entries: 2, paid: 1 });

  // Outro computador, com dados diferentes: a restauração substitui tudo e limpa as pendências.
  const other = mem({ "preflux-entries": "[]", "preflux-custom-profile": JSON.stringify({ name: "Outro" }),
    "preflux-ledger-pending": "{}", "preflux-view-mode": "desktop" });
  restoreBackup(other, parsed.backup);
  const after = other.dump();
  for (const key of BACKUP_KEYS) assert.equal(after[key], original.getItem(key) ?? undefined, key);
  assert.equal(after["preflux-ledger-pending"], undefined);
  assert.equal(after["preflux-view-mode"], "desktop", "preferência de exibição fica");
  assert.equal(JSON.parse(after["preflux-custom-profile"]).initialBalance, -1500);

  for (const bad of ["isto não é json", "{}", JSON.stringify({ app: "outro", kind: "backup", version: 1, data: {} }),
    JSON.stringify({ ...backup, version: 2 }), JSON.stringify({ ...backup, data: {} }),
    JSON.stringify({ ...backup, data: { "preflux-entries": "{quebrado" } }),
    JSON.stringify({ ...backup, data: { "preflux-entries": JSON.stringify({ nao: "lista" }) } }),
    JSON.stringify({ ...backup, data: { "preflux-entries": 42 } })]) {
    assert.equal(parseBackup(bad).ok, false, bad.slice(0, 60));
  }
  // Chaves desconhecidas no arquivo são ignoradas, nunca gravadas.
  const extra = parseBackup(JSON.stringify({ ...backup, data: { ...backup.data, "preflux-mvp-session": "x", "outra": "y" } }));
  assert.ok(extra.ok && !("preflux-mvp-session" in extra.backup.data));

  assert.equal(backupFileName("Quiosque Açaí & Cia", new Date(2026, 10, 13, 12)), "preflux-backup-quiosque-acai-cia-2026-11-13.json");
  assert.equal(backupFileName(null, new Date(2026, 10, 13, 12)), "preflux-backup-meu-negocio-2026-11-13.json");
});

test("Diário de previsões: guarda um retrato por dia e mede o acerto só com saldos conferidos", async () => {
  const { recordSnapshot, evaluateForecastLog, parseForecastLog, forecastLogCsv } = await import("../src/lib/forecastLog.ts");
  const curve = (today: string, base: number) =>
    Array.from({ length: 60 }, (_, i) => {
      const date = isoAddDays(today, i + 1);
      const central = base + (i + 1) * 100;
      return { date, central, lower: central - 500, upper: central + 500 };
    });
  const snap = (log: any[], today: string, balance: number, confirmed: boolean) =>
    recordSnapshot(log, { today, balance, confirmed, forecast: curve(today, balance) });
  let log = snap([], "2026-11-01", 1000, true);
  assert.equal(log.length, 1);
  assert.deepEqual(log[0].targets.map((t) => [t.h, t.date, t.central]), [[7, "2026-11-08", 1700], [15, "2026-11-16", 2500], [30, "2026-12-01", 4000]]);
  // Mesmo dia, mesmo estado: não regrava. Mesmo dia com lançamento novo: substitui.
  assert.equal(snap(log, "2026-11-01", 1000, true), log);
  log = snap(log, "2026-11-01", 1200, true);
  assert.equal(log.length, 1);
  assert.equal(log[0].balance, 1200);
  assert.equal(evaluateForecastLog(log).length, 0, "sem data alvo alcançada, nada a comparar");

  // 2026-11-08 sem conferir o saldo: o saldo calculado pelo app não conta como real.
  log = snap(log, "2026-11-08", 9500, false);
  assert.equal(evaluateForecastLog(log).length, 0, "saldo não conferido não entra na medição");
  // No mesmo dia o lojista confere com o banco: 1.800 (previsto 1.900, faixa 1.400–2.400).
  log = snap(log, "2026-11-08", 1800, true);
  const [d7] = evaluateForecastLog(log);
  assert.equal(d7.h, 7);
  assert.equal(d7.n, 1);
  assert.equal(d7.meanAbsError, 100);
  assert.equal(d7.naiveMeanAbsError, 600, "saldo igual ao do dia: |1800 - 1200|");
  assert.equal(d7.insideBand, 1);

  // Relógio que volta atrás não bagunça a ordem.
  log = snap(log, "2026-11-05", 1500, false);
  assert.deepEqual(log.map((s) => s.date), ["2026-11-01", "2026-11-05", "2026-11-08"]);

  // Leitura defensiva e CSV.
  assert.deepEqual(parseForecastLog("lixo"), []);
  assert.equal(parseForecastLog([...log, { date: "ontem", balance: 1, targets: [] }, { date: "2026-11-09", balance: "x", targets: [] }]).length, 3);
  const csv = forecastLogCsv(log).split("\n");
  assert.equal(csv[0], "data_previsao,saldo_no_dia,saldo_conferido,horizonte_dias,data_alvo,previsto_central,faixa_min,faixa_max,saldo_real_na_data");
  assert.ok(csv.includes("2026-11-01,1200,sim,7,2026-11-08,1900,1400,2400,1800"));
  assert.ok(csv.includes("2026-11-05,1500,nao,7,2026-11-12,2200,1700,2700,"));
});

test("Saldo digitado no Perfil: vira o saldo de agora, sem contar duas vezes o que já foi lançado hoje", async () => {
  const { anchorTypedBalance } = await import("../src/lib/balanceAnchor.ts");
  const today = "2026-11-09";
  const profile = {
    name: "Bar Teste",
    segment: "Bar e restaurante" as const,
    tenure: "Mais de 2 anos" as const,
    source: "manual" as const,
    bills: [{ id: "b1", label: "Aluguel", amount: 3000, day: 20 }],
    initialBalance: 8000,
    balanceDate: "2026-11-02",
    monthlySales: 40000,
  };
  const sale = (id: string, date: string, amount: number): LedgerEntry => ({
    id, businessId: "custom", kind: "in", amount, date, description: "Venda", category: "Vendas",
    payment: "Pix", installments: 1, future: false,
  });
  const entries = [sale("custom-manual-1", "2026-11-05", 700), sale("custom-manual-2", today, 1500)];
  const current = (p: typeof profile) => {
    const b = buildCustomBusiness(p, null, today);
    return applyLedger(b.business, b.data, entries, []).data.currentBalance;
  };
  assert.equal(current(profile), 8000 + 700 + 1500, "antes: saldo-base + o que foi lançado desde a data dele");

  // O lojista confere no banco à tarde: R$ 900 (a venda de R$ 1.500 de hoje já está lá dentro).
  const anchored = anchorTypedBalance({ ...profile, initialBalance: 900 }, entries, [], today);
  assert.equal(anchored.balanceDate, today);
  assert.equal(anchored.initialBalance, 900 - 1500);
  assert.equal(current(anchored), 900, "o saldo de hoje é exatamente o digitado");

  // Sem lançamentos hoje, a base é o próprio valor digitado.
  assert.equal(anchorTypedBalance({ ...profile, initialBalance: 900 }, [entries[0]], [], today).initialBalance, 900);
  // Saldo negativo (cheque especial) também.
  assert.equal(current(anchorTypedBalance({ ...profile, initialBalance: -400 }, entries, [], today)), -400);
});

test("Saldo do extrato (.OFX): vale para a data do extrato, sem perder nem duplicar lançamentos", async () => {
  const { anchorStatementBalance } = await import("../src/lib/balanceAnchor.ts");
  const { parseCustomOFX, SAMPLE_OFX_STATEMENT } = await import("../src/lib/ofxParser.ts");
  const parsed = parseCustomOFX(SAMPLE_OFX_STATEMENT, "itau.ofx");
  assert.equal(parsed.ledgerBalanceDate, "2026-09-15", "data lida do <DTASOF>");
  assert.equal(parseCustomOFX(SAMPLE_OFX_STATEMENT.replace(/<DTASOF>\d+/, ""), "x.ofx").ledgerBalanceDate, null);

  const today = "2026-11-20";
  const profile = {
    name: "Bar Teste", segment: "Bar e restaurante" as const, tenure: "Mais de 2 anos" as const,
    source: "file" as const, bills: [], initialBalance: 1000, balanceDate: "2026-11-01", monthlySales: 40000,
  };
  const sale = (id: string, date: string, amount: number): LedgerEntry => ({
    id, businessId: "custom", kind: "in", amount, date, description: "Venda", category: "Vendas",
    payment: "Pix", installments: 1, future: false,
  });
  // Venda no dia do extrato (já está no saldo do banco), uma depois dele e uma hoje.
  const entries = [sale("custom-manual-1", "2026-11-17", 300), sale("custom-manual-2", "2026-11-18", 200), sale("custom-manual-3", today, 50)];
  const current = (p: typeof profile) => {
    const b = buildCustomBusiness(p, null, today);
    return applyLedger(b.business, b.data, entries, []).data.currentBalance;
  };

  // Extrato de 17/11 com R$ 5.000: entram por cima só as vendas de 18/11 e de hoje.
  const past = anchorStatementBalance(profile, 5000, "2026-11-17", entries, [], today);
  assert.equal(past.balanceDate, "2026-11-18");
  assert.equal(current(past), 5000 + 200 + 50);
  // Extrato de hoje: é o saldo de agora (a venda de hoje já está dentro).
  const now = anchorStatementBalance(profile, 5000, today, entries, [], today);
  assert.equal(now.balanceDate, today);
  assert.equal(current(now), 5000);
  // Sem data no arquivo: tratado como saldo de agora.
  assert.equal(current(anchorStatementBalance(profile, 5000, null, entries, [], today)), 5000);
});

test("Diagnóstico de margem no negócio próprio: segue a margem real, como o servidor", async () => {
  const { isMarginShort } = await import("../src/lib/forecast.ts");
  const base = {
    name: "Bar Teste", segment: "Bar e restaurante" as const, tenure: "Mais de 2 anos" as const,
    source: "manual" as const, initialBalance: -20000, monthlySales: 30000,
    bills: [{ id: "a", label: "Aluguel", amount: 4000, day: 5 }, { id: "f", label: "Fornecedor", amount: 9000, day: 10 }],
  };
  // Bar com margem de 15% e caixa negativo: é margem, não prazo.
  const thin = buildCustomBusiness({ ...base, grossMarginPct: 15 }, null, "2026-11-20").business;
  assert.equal(thin.marginShort, true);
  assert.equal(isMarginShort(thin), true);
  assert.notEqual(thin.status.level, "positive");
  assert.equal(thin.suggestion.optionId, "gastos", "prioriza despesas, não antecipação");
  assert.equal(thin.promotion.status, "blocked");
  assert.match(thin.options.find((o) => o.id === "antecipar")!.why, /margem curta/);
  // Mesmo bar com margem de 70%: o aperto é de prazo.
  const wide = buildCustomBusiness({ ...base, grossMarginPct: 70 }, null, "2026-11-20").business;
  assert.equal(wide.marginShort, false);
  assert.equal(isMarginShort(wide), false);
  assert.notEqual(wide.suggestion.optionId, "gastos");
  // Mercado de bairro que informa margem alta deixa de ser tratado como margem curta.
  const market = buildCustomBusiness({ ...base, segment: "Mercado de bairro", grossMarginPct: 60 }, null, "2026-11-20").business;
  assert.equal(isMarginShort(market), false);
  // Exemplos (sem o campo) mantêm o perfil do segmento.
  assert.equal(isMarginShort(businesses.find((b) => b.id === "mercado")!), true);
  assert.equal(isMarginShort(businesses.find((b) => b.id === "bar")!), false);
});

test("Faixa de incerteza: mesmos estágios de histórico do servidor (resolve_cold_start_stage)", async () => {
  const { coldStartDispersion } = await import("../src/lib/customBusiness.ts");
  assert.equal(coldStartDispersion(undefined, "Mais de 2 anos"), 1.45, "sem histórico = 14 dias");
  assert.equal(coldStartDispersion(0, "Mais de 2 anos"), 1.45);
  assert.equal(coldStartDispersion(14, "Mais de 2 anos"), 1.45);
  assert.equal(coldStartDispersion(15, "Mais de 2 anos"), 1.12);
  assert.equal(coldStartDispersion(89, "De 6 meses a 2 anos"), 1.12);
  assert.equal(coldStartDispersion(90, "Mais de 2 anos"), 0.9);
  assert.equal(coldStartDispersion(25, "Menos de 6 meses"), 1.45, "menos de 6 meses e < 30 dias: estágio inicial");
  assert.equal(coldStartDispersion(45, "Menos de 6 meses"), 1.12);
  // Mais histórico, faixa mais estreita.
  const width = (historyDays?: number) => {
    const b = buildCustomBusiness({ name: "F", segment: "Alimentação", tenure: "Mais de 2 anos", source: "manual" as never,
      bills: [], initialBalance: 5000, monthlySales: 30000, historyDays }, null, "2026-11-20").business.forecast;
    return b[30].upper - b[30].lower;
  };
  assert.ok(width(undefined) > width(60) && width(60) > width(200));
});
