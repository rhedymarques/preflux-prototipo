import test from "node:test";
import assert from "node:assert/strict";
import { businesses, operationalData, START_DATE, isoAddDays } from "../src/data/mockData.ts";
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
