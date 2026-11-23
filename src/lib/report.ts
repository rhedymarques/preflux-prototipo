import {
  OPTION_ORDER,
  getOptionContent,
  optionDelta,
  type Business,
  type OptionId,
} from "../data/mockData";
import type { CustomProfile } from "./customBusiness";
import { isMarginShort, summarize } from "./forecast";
import {
  formatBRL,
  formatLongDate,
  formatPercent,
  formatShortDate,
  formatSignedBRL,
} from "./format";

export interface ExecutiveReportParams {
  business: Business;
  horizon?: 30 | 60;
  activeOptionOverlays?: OptionId[];
  customProfile?: CustomProfile | null;
}

function escapeHtml(raw: string): string {
  return String(raw ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function resolveDiagnosisSummary(business: Business): {
  causeLabel: string;
  explanation: string;
} {
  if (business.lowHistory) {
    return {
      causeLabel: "Histórico em formação (Cold-Start Setorial)",
      explanation:
        "Negócio com menos de 6 meses de histórico próprio. A projeção utiliza sazonalidade do ramo com faixa de incerteza ampliada.",
    };
  }
  if (isMarginShort(business)) {
    return {
      causeLabel: "Pressão de margem e saídas concentradas",
      explanation:
        "A margem operacional é estreita e os compromissos com fornecedores concentram-se antes da reposição de caixa. Descontos agressivos e crédito caro são bloqueados por segurança.",
    };
  }
  if (business.status.level === "positive") {
    return {
      causeLabel: "Caixa saudável no horizonte projetado",
      explanation:
        "As entradas previstas cobrem os compromissos recorrentes com folga no cenário central.",
    };
  }
  return {
    causeLabel: "Descasamento de prazo (Timing de recebíveis)",
    explanation:
      "O volume mensal de vendas cobre os custos, mas boletos de fornecedores, folha ou impostos vencem dias antes da liquidação das vendas em cartão.",
  };
}

function buildInlineSvgChart(
  points: Business["forecast"],
  overlayValues: number[] | null,
  minIdx: number,
): string {
  const width = 680;
  const height = 185;
  const padL = 56;
  const padR = 18;
  const padT = 16;
  const padB = 26;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const allVals: number[] = [];
  for (const p of points) {
    allVals.push(p.lower, p.central, p.upper);
  }
  if (overlayValues) {
    allVals.push(...overlayValues);
  }
  allVals.push(0);

  const minVal = Math.min(...allVals);
  const maxVal = Math.max(...allVals);
  const span = Math.max(1000, maxVal - minVal);
  const yMin = minVal - span * 0.08;
  const yMax = maxVal + span * 0.08;

  const n = Math.max(2, points.length);
  const xAt = (i: number) => padL + (i / (n - 1)) * plotW;
  const yAt = (v: number) => padT + (1 - (v - yMin) / (yMax - yMin)) * plotH;

  const upperCoords = points.map((p, i) => `${xAt(i).toFixed(1)},${yAt(p.upper).toFixed(1)}`);
  const lowerCoords = [...points]
    .reverse()
    .map((p, revIdx) => {
      const i = points.length - 1 - revIdx;
      return `${xAt(i).toFixed(1)},${yAt(p.lower).toFixed(1)}`;
    });
  const areaPoints = [...upperCoords, ...lowerCoords].join(" ");
  const centralPolyline = points
    .map((p, i) => `${xAt(i).toFixed(1)},${yAt(p.central).toFixed(1)}`)
    .join(" ");

  const overlayPolyline = overlayValues
    ? overlayValues.map((v, i) => `${xAt(i).toFixed(1)},${yAt(v).toFixed(1)}`).join(" ")
    : "";

  const zeroY = yAt(0);
  const minPt = points[minIdx] ?? points[0];
  const minX = xAt(minIdx);
  const minY = yAt(minPt.central);

  return `
    <svg viewBox="0 0 ${width} ${height}" width="100%" height="175" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Curva de previsão de caixa e faixa de incerteza IC 95%">
      <rect x="${padL}" y="${padT}" width="${plotW}" height="${plotH}" fill="#F8FAFC" rx="8" />
      <line x1="${padL}" x2="${width - padR}" y1="${zeroY.toFixed(1)}" y2="${zeroY.toFixed(1)}" stroke="#94A3B8" stroke-width="1.2" stroke-dasharray="4 3" />
      <text x="${padL - 6}" y="${(zeroY + 3).toFixed(1)}" text-anchor="end" font-size="10" fill="#475569" font-family="system-ui, sans-serif">R$ 0</text>
      <polygon points="${areaPoints}" fill="rgba(8, 119, 183, 0.16)" />
      <polyline fill="none" stroke="#0877B7" stroke-width="2.6" points="${centralPolyline}" />
      ${
        overlayPolyline
          ? `<polyline fill="none" stroke="#C2410C" stroke-width="2.4" stroke-dasharray="6 4" points="${overlayPolyline}" />`
          : ""
      }
      <circle cx="${minX.toFixed(1)}" cy="${minY.toFixed(1)}" r="4.5" fill="#FFFFFF" stroke="#C2410C" stroke-width="2.5" />
      <text x="${padL}" y="${height - 6}" font-size="10" fill="#64748B" font-family="system-ui, sans-serif">${escapeHtml(formatShortDate(points[0].date))}</text>
      <text x="${(width - padR).toFixed(1)}" y="${height - 6}" text-anchor="end" font-size="10" fill="#64748B" font-family="system-ui, sans-serif">${escapeHtml(formatShortDate(points[points.length - 1].date))}</text>
    </svg>
  `;
}

/**
 * Gera o HTML autocontido de 1 página A4 do Relatório Executivo de Caixa da Preflux.
 * Pode ser testado em Node.js e impresso/salvo como PDF diretamente pelo navegador.
 */
export function buildExecutiveReportHtml({
  business,
  horizon = 60,
  activeOptionOverlays = [],
  customProfile = null,
}: ExecutiveReportParams): string {
  const points30 = business.forecast.slice(0, 30);
  const points60 = business.forecast.slice(0, 60);
  const activePoints = horizon === 30 ? points30 : points60;

  const sum30 = summarize(points30);
  const sum60 = summarize(points60);
  const sumActive = summarize(activePoints);

  const activeList = activeOptionOverlays
    .map((id) => ({ id, opt: business.options.find((o) => o.id === id) }))
    .filter(
      (item): item is { id: OptionId; opt: (typeof business.options)[number] } =>
        !!item.opt && item.opt.effect !== 0,
    );

  let overlayValues: number[] | null = null;
  if (activeList.length > 0) {
    overlayValues = activePoints.map((p, i) => {
      let sumDelta = 0;
      for (const item of activeList) {
        sumDelta += optionDelta(item.id, i, item.opt.effect, sumActive.minIdx, activePoints.length);
      }
      return Math.round(p.central + sumDelta);
    });
  }

  const beforeMin = sumActive.min.central;
  const afterMin = overlayValues ? Math.min(...overlayValues) : null;
  const diag = resolveDiagnosisSummary(business);
  const taxRegime = customProfile?.taxRegime || "Simples Nacional";
  const encumberedPct = customProfile?.encumberedReceivablesPct ?? 0;

  const svgChart = buildInlineSvgChart(activePoints, overlayValues, sumActive.minIdx);

  const optionsRowsHtml = OPTION_ORDER.map((id) => {
    const opt = business.options.find((o) => o.id === id);
    if (!opt) return "";
    const content = getOptionContent(id, business);
    const blocked = id === "promocao" && business.promotion.status === "blocked";
    const inPlan = activeOptionOverlays.includes(id);
    const badge = inPlan
      ? "No plano combinado"
      : opt.recommended
        ? "Indicada"
        : blocked
          ? "Bloqueada (margem)"
          : "Alternativa";
    const effectText = opt.effect ? formatSignedBRL(opt.effect) : "Sem mudança";
    const reasonText = blocked ? business.promotion.blockedReason || opt.why : opt.why;
    return `
      <tr>
        <td><strong>${escapeHtml(content.title)}</strong></td>
        <td><span class="tag ${opt.recommended || inPlan ? "tag-rec" : blocked ? "tag-warn" : ""}">${escapeHtml(badge)}</span></td>
        <td class="num">${escapeHtml(effectText)}</td>
        <td>${escapeHtml(reasonText)}</td>
      </tr>
    `;
  }).join("");

  return `<!DOCTYPE html>
<html lang="pt-BR">
<head>
  <meta charset="utf-8" />
  <title>Relatório Executivo de Caixa — ${escapeHtml(business.name)} — Preflux</title>
  <style>
    @page { size: A4 portrait; margin: 12mm; }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 16px;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      color: #0F172A;
      background: #FFFFFF;
      font-size: 12px;
      line-height: 1.4;
    }
    .header {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      border-bottom: 2px solid #0877B7;
      padding-bottom: 10px;
      margin-bottom: 12px;
    }
    .brand {
      font-size: 18px;
      font-weight: 800;
      color: #0877B7;
      letter-spacing: -0.02em;
    }
    .subtitle { font-size: 11px; color: #475569; margin-top: 2px; }
    .meta { text-align: right; font-size: 11px; color: #334155; }
    .grid-4 {
      display: grid;
      grid-template-columns: repeat(4, 1fr);
      gap: 8px;
      margin-bottom: 12px;
    }
    .kpi {
      border: 1px solid #E2E8F0;
      border-radius: 8px;
      padding: 8px 10px;
      background: #F8FAFC;
    }
    .kpi-label { font-size: 10px; color: #64748B; text-transform: uppercase; font-weight: 600; }
    .kpi-val { font-size: 14px; font-weight: 700; margin-top: 3px; color: #0F172A; }
    .kpi-val.neg { color: #B91C1C; }
    .box {
      border: 1px solid #CBD5E1;
      border-radius: 10px;
      padding: 10px 12px;
      margin-bottom: 12px;
    }
    .box-title {
      font-size: 11px;
      font-weight: 700;
      text-transform: uppercase;
      color: #0877B7;
      margin: 0 0 4px 0;
    }
    .plan-banner {
      background: #FFF7ED;
      border: 1px solid #FDBA74;
      border-radius: 8px;
      padding: 8px 10px;
      margin-top: 6px;
      font-size: 11px;
    }
    table {
      width: 100%;
      border-collapse: collapse;
      font-size: 11px;
      margin-top: 6px;
    }
    th, td {
      border-bottom: 1px solid #E2E8F0;
      padding: 6px 6px;
      text-align: left;
      vertical-align: top;
    }
    th {
      font-size: 10px;
      text-transform: uppercase;
      color: #475569;
      background: #F1F5F9;
    }
    td.num, th.num { text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; }
    .tag {
      display: inline-block;
      padding: 1px 6px;
      border-radius: 99px;
      font-size: 9.5px;
      font-weight: 700;
      background: #E2E8F0;
      color: #334155;
      white-space: nowrap;
    }
    .tag-rec { background: #E0F2FE; color: #0369A1; }
    .tag-warn { background: #FEF3C7; color: #B45309; }
    .footer {
      margin-top: 12px;
      padding-top: 8px;
      border-top: 1px solid #E2E8F0;
      font-size: 10px;
      color: #64748B;
      display: flex;
      justify-content: space-between;
      gap: 12px;
    }
    @media print {
      body { padding: 0; }
      .no-print { display: none !important; }
    }
  </style>
</head>
<body>
  <header class="header">
    <div>
      <div class="brand">Preflux · Relatório Executivo de Previsibilidade de Caixa</div>
      <div class="subtitle">
        <strong>${escapeHtml(business.name)}</strong> · ${escapeHtml(business.segment)} · Regime: ${escapeHtml(taxRegime)}
        ${encumberedPct > 0 ? ` · Agenda gravada: ${encumberedPct}%` : ""}
      </div>
    </div>
    <div class="meta">
      <div>Horizonte analisado: <strong>${horizon} dias</strong></div>
      <div>${
        business.forecastSource
          ? business.forecastSource.observedDays > 0
            ? `Motor: premissas do negócio + modelo treinado em ${business.forecastSource.observedDays} dias de extrato (peso ${Math.round(business.forecastSource.mlWeight * 100)}%) · faixa de 95% por Monte Carlo`
            : "Motor: premissas do negócio (sem extrato importado) · faixa de 95% por Monte Carlo"
          : "Motor: premissas sintéticas do segmento · faixa de 95% (dados de demonstração)"
      }</div>
    </div>
  </header>

  <section class="grid-4" aria-label="Indicadores principais">
    <div class="kpi">
      <div class="kpi-label">Saldo Inicial (Hoje)</div>
      <div class="kpi-val ${ activePoints[0].central < 0 ? "neg" : "" }">${escapeHtml(formatBRL(activePoints[0].central))}</div>
    </div>
    <div class="kpi">
      <div class="kpi-label">Menor Saldo (${escapeHtml(formatShortDate(sumActive.min.date))})</div>
      <div class="kpi-val ${ sumActive.min.central < 0 ? "neg" : "" }">${escapeHtml(formatBRL(sumActive.min.central))}</div>
    </div>
    <div class="kpi">
      <div class="kpi-label">Saldo Final (30d / 60d)</div>
      <div class="kpi-val">${escapeHtml(formatBRL(sum30.end.central))} / ${escapeHtml(formatBRL(sum60.end.central))}</div>
    </div>
    <div class="kpi">
      <div class="kpi-label">Risco no Vale (${escapeHtml(formatShortDate(sumActive.min.date))})</div>
      <div class="kpi-val ${ sumActive.probNegativeAtMin >= 0.35 ? "neg" : "" }">${escapeHtml(formatPercent(sumActive.probNegativeAtMin))} (${sumActive.negativeDays}d neg.)</div>
    </div>
  </section>

  <section class="box">
    <h2 class="box-title">1. Diagnóstico de Causa-Raiz e Recomendação Principal</h2>
    <div><strong>${escapeHtml(business.status.title)} — ${escapeHtml(diag.causeLabel)}</strong></div>
    <div style="margin-top:3px;color:#334155;">${escapeHtml(diag.explanation)}</div>
    <div style="margin-top:6px;">
      <strong>Sugestão Prioritária:</strong> ${escapeHtml(business.suggestion.headline)} —
      <em>${escapeHtml(business.suggestion.why)}</em>
    </div>
    ${
      afterMin !== null
        ? `<div class="plan-banner">
            <strong>Plano Combinado Simulado (${activeList.length} ${activeList.length === 1 ? "medida" : "medidas"}):</strong>
            Menor saldo no dia crítico (${escapeHtml(formatLongDate(sumActive.min.date))}) passa de
            <strong>${escapeHtml(formatBRL(beforeMin))}</strong> para
            <strong>${escapeHtml(formatBRL(afterMin))}</strong>
            (${escapeHtml(formatSignedBRL(afterMin - beforeMin))}).
          </div>`
        : ""
    }
  </section>

  <section class="box">
    <h2 class="box-title">2. Curva de Caixa Projetada (${horizon} dias) e Intervalo de Confiança 95%</h2>
    ${svgChart}
  </section>

  <section class="box">
    <h2 class="box-title">3. Comparativo de Opções Táticas no Dia Mais Apertado</h2>
    <table>
      <thead>
        <tr>
          <th>Medida</th>
          <th>Status</th>
          <th class="num">Efeito no Vale</th>
          <th>Análise para o negócio</th>
        </tr>
      </thead>
      <tbody>
        ${optionsRowsHtml}
      </tbody>
    </table>
  </section>

  <footer class="footer">
    <div>
      <strong>Aviso de transparência (${business.id === "custom" ? "números informados pelo usuário" : "dados sintéticos / simulados"}):</strong> Protótipo acadêmico independente (disciplina de Empreendedorismo).
      Os valores e projeções são estimativas estatísticas de apoio à decisão; nenhuma transação bancária ou contratação de crédito é executada.
    </div>
    <div style="white-space:nowrap;">Preflux MVP v2.2</div>
  </footer>
</body>
</html>`;
}

/**
 * Abre o Relatório Executivo de 1 página em um iframe invisível (ou janela de impressão)
 * e aciona a caixa de diálogo nativa "Salvar como PDF" do navegador.
 */
export function printExecutivePdfReport(params: ExecutiveReportParams): boolean {
  if (typeof window === "undefined" || typeof document === "undefined") {
    return false;
  }
  const html = buildExecutiveReportHtml(params);
  try {
    const existing = document.getElementById("preflux-print-iframe");
    if (existing) {
      existing.remove();
    }
    const iframe = document.createElement("iframe");
    iframe.id = "preflux-print-iframe";
    iframe.style.position = "fixed";
    iframe.style.right = "0";
    iframe.style.bottom = "0";
    iframe.style.width = "0";
    iframe.style.height = "0";
    iframe.style.border = "0";
    document.body.appendChild(iframe);

    const doc = iframe.contentWindow?.document;
    if (!doc || !iframe.contentWindow) {
      return false;
    }
    doc.open();
    doc.write(html);
    doc.close();

    window.setTimeout(() => {
      iframe.contentWindow?.focus();
      iframe.contentWindow?.print();
    }, 180);
    return true;
  } catch {
    return false;
  }
}
