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
  assert.ok(html.includes("UFSCar Labs"));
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
