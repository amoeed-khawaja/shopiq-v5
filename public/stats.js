const tabUser = document.getElementById("tabUser");
const tabAd = document.getElementById("tabAd");
const presetEl = document.getElementById("preset");
const timezoneEl = document.getElementById("timezone");
const dayEl = document.getElementById("day");
const fromEl = document.getElementById("from");
const toEl = document.getElementById("to");
const applyBtn = document.getElementById("applyBtn");

const kpiUsers = document.getElementById("kpiUsers");
const kpiVisits = document.getElementById("kpiVisits");
const kpiImpressions = document.getElementById("kpiImpressions");
const kpiUniqueAds = document.getElementById("kpiUniqueAds");
const detailBody = document.getElementById("detailBody");
const detailTitle = document.getElementById("detailTitle");
const trendTitle = document.getElementById("trendTitle");
const trendSubtitle = document.getElementById("trendSubtitle");
const trendChartCard = document.getElementById("trendChartCard");
const breakdownTitle = document.getElementById("breakdownTitle");
const breakdownSubtitle = document.getElementById("breakdownSubtitle");
const trendCanvas = document.getElementById("trendChart");
const breakdownCanvas = document.getElementById("breakdownChart");
const breakdownChartWrap = document.getElementById("breakdownChartWrap");
const breakdownTooltipEl = document.getElementById("breakdownTooltip");
const breakdownLegendEl = document.getElementById("breakdownLegend");
let breakdownEntriesCache = [];
let breakdownTooltipTimer = null;
let breakdownHoverIndex = -1;

function hexToRgba(hex, alpha) {
  const h = String(hex || "").replace("#", "");
  if (h.length !== 6) return hex;
  const n = parseInt(h, 16);
  const r = (n >> 16) & 255;
  const g = (n >> 8) & 255;
  const b = n & 255;
  return `rgba(${r},${g},${b},${alpha})`;
}

function breakdownSliceColor(index, chart) {
  const base = BREAKDOWN_COLORS[index % BREAKDOWN_COLORS.length];
  const active = chart?.getActiveElements?.() || [];
  if (!active.length) return base;
  return active[0].index === index ? base : hexToRgba(base, 0.38);
}
const BREAKDOWN_COLORS = [
  "#38bdf8",
  "#22c55e",
  "#f59e0b",
  "#a78bfa",
  "#f43f5e",
  "#06b6d4",
  "#84cc16",
  "#eab308",
];

let mode = "user";
let trendChartInstance = null;
let breakdownChartInstance = null;

const CHART_FONT = { family: "Inter, Segoe UI, sans-serif", size: 11 };
const CHART_TOOLTIP = {
  backgroundColor: "rgba(8, 14, 26, 0.96)",
  titleColor: "#f8fafc",
  bodyColor: "#cbd5e1",
  borderColor: "rgba(71, 85, 105, 0.55)",
  borderWidth: 1,
  padding: 12,
  cornerRadius: 10,
  titleFont: { size: 12, weight: "600" },
  bodyFont: { size: 11 },
  displayColors: true,
  boxPadding: 6,
};

const trendAreaGradient = {
  id: "trendAreaGradient",
  beforeDatasetsDraw(chart, _args, opts) {
    const { ctx, chartArea } = chart;
    const dataset = chart.data.datasets[0];
    if (!chartArea || !dataset) return;
    const isUser = opts?.variant === "user";
    const gradient = ctx.createLinearGradient(0, chartArea.top, 0, chartArea.bottom);
    if (isUser) {
      gradient.addColorStop(0, "rgba(56, 189, 248, 0.38)");
      gradient.addColorStop(1, "rgba(56, 189, 248, 0.02)");
    } else {
      gradient.addColorStop(0, "rgba(251, 191, 36, 0.36)");
      gradient.addColorStop(1, "rgba(251, 191, 36, 0.02)");
    }
    dataset.backgroundColor = gradient;
  },
};
function initTimezones() {
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  const options = ["UTC", tz, "Africa/Lagos", "Europe/London", "America/New_York"];
  const unique = [...new Set(options)];
  timezoneEl.innerHTML = unique
    .map((z) => `<option value="${z}" ${z === tz ? "selected" : ""}>${z}</option>`)
    .join("");
}

const filtersForm = document.getElementById("filtersForm");

function activeTab() {
  const isUser = mode === "user";
  tabUser.classList.toggle("active", isUser);
  tabAd.classList.toggle("active", !isUser);
  tabUser.setAttribute("aria-selected", isUser ? "true" : "false");
  tabAd.setAttribute("aria-selected", !isUser ? "true" : "false");
}

function syncFiltersLayout() {
  if (!filtersForm || !presetEl) return;
  filtersForm.classList.toggle("filters--custom", presetEl.value === "custom");
}

function initFiltersUI() {
  syncFiltersLayout();
  presetEl?.addEventListener("change", syncFiltersLayout);
}

function toIso(localValue) {
  if (!localValue) return "";
  const d = new Date(localValue);
  return Number.isNaN(d.getTime()) ? "" : d.toISOString();
}

function buildQuery() {
  const p = new URLSearchParams();
  const preset = presetEl.value;
  if (preset && preset !== "custom") p.set("preset", preset);
  if (preset === "custom") {
    const from = toIso(fromEl.value);
    const to = toIso(toEl.value);
    if (from && to) {
      p.set("from", from);
      p.set("to", to);
    }
  }
  if (dayEl.value) p.set("date", dayEl.value);
  p.set("timezone", timezoneEl.value || "UTC");
  return p.toString();
}

const detailHead = document.getElementById("detailHead");

function setTableHeaders(headers) {
  if (!detailHead) return;
  detailHead.innerHTML = `<tr>${headers.map((h) => `<th>${h}</th>`).join("")}</tr>`;
}

function setKpiVisibility(isUserMode) {
  const show = (el, visible) => {
    if (el?.parentElement) el.parentElement.style.display = visible ? "" : "none";
  };
  show(kpiUsers, true);
  show(kpiVisits, true);
  show(kpiImpressions, !isUserMode);
  show(kpiUniqueAds, !isUserMode);
}

function renderTableRows(rows, columns) {
  detailBody.innerHTML = "";
  const colCount = columns.length;
  if (!rows || rows.length === 0) {
    const tr = document.createElement("tr");
    tr.innerHTML = `<td colspan="${colCount}">No data for selected filters</td>`;
    detailBody.appendChild(tr);
    return;
  }
  rows.forEach((r) => {
    const tr = document.createElement("tr");
    tr.innerHTML = columns
      .map((col) => {
        const val = r[col.key];
        return `<td>${val ?? "-"}</td>`;
      })
      .join("");
    detailBody.appendChild(tr);
  });
}

function destroyCharts() {
  if (trendChartInstance) {
    trendChartInstance.destroy();
    trendChartInstance = null;
  }
  if (breakdownChartInstance) {
    breakdownChartInstance.destroy();
    breakdownChartInstance = null;
  }
  if (breakdownLegendEl) breakdownLegendEl.innerHTML = "";
  hideBreakdownTooltip();
}

function shortAdLabel(adPath, maxLen = 32) {
  const full = adPath || "Unknown";
  const name = full.split("/").pop() || full;
  return name.length > maxLen ? `${name.slice(0, maxLen)}…` : name;
}

function createAdRunsChart(topAds) {
  if (!trendCanvas || typeof Chart === "undefined") return;
  const rows = (topAds || []).slice(0, 12);
  const safeRows = rows.length ? rows : [{ adPath: "No ads", impressions: 0 }];
  const labels = safeRows.map((r) => shortAdLabel(r.adPath));
  const values = safeRows.map((r) => Number(r.impressions) || 0);
  const barColors = safeRows.map((_, i) => {
    const base = BREAKDOWN_COLORS[i % BREAKDOWN_COLORS.length];
    return hexToRgba(base, 0.88);
  });

  trendChartInstance = new Chart(trendCanvas, {
    type: "bar",
    data: {
      labels,
      datasets: [
        {
          label: "Times run",
          data: values,
          backgroundColor: barColors,
          borderColor: barColors.map((c) => c.replace("0.88", "1")),
          borderWidth: 1,
          borderRadius: 6,
          borderSkipped: false,
          maxBarThickness: 22,
        },
      ],
    },
    options: {
      indexAxis: "y",
      responsive: true,
      maintainAspectRatio: false,
      layout: { padding: { top: 4, right: 16, bottom: 4, left: 4 } },
      interaction: { mode: "nearest", intersect: false, axis: "y" },
      animation: { duration: 420, easing: "easeOutQuart" },
      plugins: {
        legend: { display: false },
        tooltip: {
          ...CHART_TOOLTIP,
          callbacks: {
            title(items) {
              const idx = items[0]?.dataIndex ?? 0;
              const row = safeRows[idx];
              return row?.adPath ? shortAdLabel(row.adPath, 48) : "Ad";
            },
            label(context) {
              const value =
                typeof context.parsed?.x === "number"
                  ? context.parsed.x
                  : Number(context.raw) || 0;
              return ` Times run: ${value.toLocaleString()}`;
            },
          },
        },
      },
      scales: {
        x: {
          beginAtZero: true,
          border: { display: false },
          grid: { color: "rgba(51, 65, 85, 0.35)", drawTicks: false },
          ticks: {
            color: "#64748b",
            precision: 0,
            font: CHART_FONT,
            padding: 6,
          },
          title: {
            display: true,
            text: "Times run",
            color: "#64748b",
            font: { size: 10, weight: "500" },
          },
        },
        y: {
          border: { display: false },
          grid: { display: false },
          ticks: {
            color: "#cbd5e1",
            font: { size: 10 },
            autoSkip: false,
          },
        },
      },
    },
  });
  requestAnimationFrame(() => trendChartInstance?.resize());
}

function createTrendChart(rows, type) {
  if (!trendCanvas || typeof Chart === "undefined") return;
  const isUserTrend = type === "user";
  const accent = isUserTrend ? "#38bdf8" : "#fbbf24";
  const safeRows =
    rows && rows.length
      ? rows
      : [{ bucket: "No data", visits: 0, impressions: 0 }];
  const labels = safeRows.map((r) => r.bucket || r.name || "-");
  const datasets = [
    {
      label: isUserTrend ? "Zone Visits" : "Impressions",
      data: safeRows.map((r) =>
        Number(isUserTrend ? r.visits : r.impressions) || 0
      ),
      borderColor: accent,
      backgroundColor: "rgba(56, 189, 248, 0.2)",
      fill: true,
      tension: 0.4,
      borderWidth: 2.5,
      pointRadius: 0,
      pointHoverRadius: 6,
      pointHitRadius: 18,
      pointBackgroundColor: accent,
      pointBorderColor: "#0f172a",
      pointBorderWidth: 2,
      pointHoverBorderWidth: 2,
      pointHoverBackgroundColor: "#fff",
    },
  ];

  trendChartInstance = new Chart(trendCanvas, {
    type: "line",
    data: { labels, datasets },
    plugins: [trendAreaGradient],
    options: {
      responsive: true,
      maintainAspectRatio: false,
      layout: { padding: { top: 8, right: 12, bottom: 0, left: 4 } },
      interaction: { mode: "index", intersect: false },
      animation: { duration: 480, easing: "easeOutQuart" },
      plugins: {
        trendAreaGradient: { variant: isUserTrend ? "user" : "ad" },
        legend: {
          display: true,
          position: "bottom",
          align: "start",
          labels: {
            color: "#94a3b8",
            boxWidth: 8,
            boxHeight: 8,
            padding: 14,
            usePointStyle: true,
            pointStyle: "circle",
            font: CHART_FONT,
          },
        },
        tooltip: {
          ...CHART_TOOLTIP,
          callbacks: {
            title(items) {
              return items[0]?.label || "";
            },
            label(context) {
              const value =
                typeof context.parsed?.y === "number"
                  ? context.parsed.y
                  : context.parsed;
              return ` ${context.dataset.label}: ${value.toLocaleString()}`;
            },
          },
        },
      },
      scales: {
        x: {
          border: { display: false },
          grid: { display: false },
          ticks: {
            color: "#64748b",
            maxRotation: 0,
            autoSkip: true,
            maxTicksLimit: 7,
            font: CHART_FONT,
            padding: 6,
          },
        },
        y: {
          beginAtZero: true,
          border: { display: false },
          grid: { color: "rgba(51, 65, 85, 0.35)", drawTicks: false },
          ticks: {
            color: "#64748b",
            precision: 0,
            font: CHART_FONT,
            padding: 8,
          },
        },
      },
    },
  });
  requestAnimationFrame(() => trendChartInstance?.resize());
}

function breakdownPercent(value, total) {
  if (!total) return "0%";
  return `${((value / total) * 100).toFixed(1)}%`;
}

function hideBreakdownTooltip() {
  clearTimeout(breakdownTooltipTimer);
  breakdownTooltipTimer = null;
  breakdownHoverIndex = -1;
  if (!breakdownTooltipEl) return;
  breakdownTooltipEl.classList.remove("visible");
  breakdownTooltipEl.setAttribute("aria-hidden", "true");
}

function showBreakdownTooltipAtSlice(index) {
  if (!breakdownChartInstance || index < 0) return;
  const meta = breakdownChartInstance.getDatasetMeta(0);
  const arc = meta?.data?.[index];
  const pos = arc?.tooltipPosition?.() || { x: 110, y: 110 };
  showBreakdownTooltip({ x: pos.x, y: pos.y }, [{ index }]);
}

function scheduleBreakdownTooltip(index) {
  clearTimeout(breakdownTooltipTimer);
  breakdownTooltipEl?.classList.remove("visible");
  breakdownTooltipTimer = setTimeout(() => {
    showBreakdownTooltipAtSlice(index);
  }, 220);
}

function showBreakdownTooltip(event, activeElements) {
  if (!breakdownTooltipEl || !breakdownChartWrap) return;
  if (!activeElements?.length) {
    hideBreakdownTooltip();
    return;
  }
  const idx = activeElements[0].index;
  const entry = breakdownEntriesCache[idx];
  if (!entry) {
    hideBreakdownTooltip();
    return;
  }
  const [label, rawValue] = entry;
  const value = Number(rawValue) || 0;
  const sum = breakdownEntriesCache.reduce((s, [, v]) => s + Number(v || 0), 0);
  breakdownTooltipEl.innerHTML = `
    <div class="breakdown-tooltip-title">${label}</div>
    <div>Count: ${value}</div>
    <div>Share: ${breakdownPercent(value, sum)}</div>
  `;
  const x = typeof event.x === "number" ? event.x : 0;
  const y = typeof event.y === "number" ? event.y : 0;
  const wrapWidth = breakdownChartWrap.clientWidth || 220;
  const wrapHeight = breakdownChartWrap.clientHeight || 220;
  const pad = 12;
  const maxLeft = Math.max(8, wrapWidth - 150);
  breakdownTooltipEl.style.left = `${Math.min(Math.max(x + pad, 8), maxLeft)}px`;
  breakdownTooltipEl.style.top = `${Math.min(Math.max(y - 8, 8), wrapHeight - 72)}px`;
  breakdownTooltipEl.classList.add("visible");
  breakdownTooltipEl.setAttribute("aria-hidden", "false");
}

function renderBreakdownLegend(entries) {
  if (!breakdownLegendEl) return;
  const sum = entries.reduce((acc, [, value]) => acc + Number(value || 0), 0);
  breakdownLegendEl.innerHTML = entries
    .map(([label, value], i) => {
      const count = Number(value || 0);
      const color = BREAKDOWN_COLORS[i % BREAKDOWN_COLORS.length];
      return `
        <div class="breakdown-legend-item" data-slice-index="${i}">
          <span class="breakdown-legend-swatch" style="background:${color}"></span>
          <span class="breakdown-legend-label">${label}</span>
          <span class="breakdown-legend-meta">${breakdownPercent(count, sum)} · ${count.toLocaleString()}</span>
        </div>
      `;
    })
    .join("");

  breakdownLegendEl.querySelectorAll(".breakdown-legend-item").forEach((el) => {
    const index = Number(el.dataset.sliceIndex);
    el.addEventListener("mouseenter", () => {
      if (!breakdownChartInstance || Number.isNaN(index)) return;
      breakdownHoverIndex = index;
      breakdownChartInstance.setActiveElements([{ datasetIndex: 0, index }]);
      breakdownChartInstance.update("active");
      scheduleBreakdownTooltip(index);
      el.classList.add("is-hovered");
    });
    el.addEventListener("mouseleave", () => {
      el.classList.remove("is-hovered");
      if (!breakdownChartInstance) return;
      breakdownChartInstance.setActiveElements([]);
      breakdownChartInstance.update("active");
      hideBreakdownTooltip();
    });
  });
}

function createBreakdownChart(mapObj) {
  if (!breakdownCanvas || typeof Chart === "undefined") return;
  hideBreakdownTooltip();
  const rawEntries = Object.entries(mapObj || {}).sort((a, b) => b[1] - a[1]).slice(0, 8);
  const entries = rawEntries.length ? rawEntries : [["No Data", 1]];
  breakdownEntriesCache = entries;
  const labels = entries.map((e) => e[0]);
  const values = entries.map((e) => Number(e[1]) || 0);
  renderBreakdownLegend(entries);

  breakdownChartInstance = new Chart(breakdownCanvas, {
    type: "doughnut",
    data: {
      labels,
      datasets: [
        {
          data: values,
          backgroundColor: (ctx) => breakdownSliceColor(ctx.dataIndex, ctx.chart),
          borderColor: "#0b1220",
          borderWidth: 2,
          hoverBorderWidth: 4,
          hoverBorderColor: "#ffffff",
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      radius: "88%",
      cutout: "50%",
      layout: { padding: 14 },
      interaction: { mode: "nearest", intersect: false },
      events: ["mousemove", "mouseout", "click", "touchstart", "touchmove"],
      animation: {
        duration: 280,
        easing: "easeOutQuart",
      },
      transitions: {
        active: {
          animation: {
            duration: 220,
            easing: "easeOutQuart",
          },
        },
        hide: {
          animation: {
            duration: 180,
            easing: "easeInQuart",
          },
        },
      },
      elements: {
        arc: {
          hoverOffset: 22,
          borderAlign: "center",
        },
      },
      onHover(event, activeElements) {
        if (!event.native || event.native.type === "mouseout" || !activeElements?.length) {
          if (breakdownChartInstance) {
            breakdownChartInstance.setActiveElements([]);
          }
          hideBreakdownTooltip();
          return;
        }
        const index = activeElements[0].index;
        if (index === breakdownHoverIndex) return;
        breakdownHoverIndex = index;
        scheduleBreakdownTooltip(index);
      },
      plugins: {
        legend: { display: false },
        tooltip: { enabled: false },
      },
    },
  });

  if (breakdownChartWrap && !breakdownChartWrap.dataset.hoverBound) {
    breakdownChartWrap.dataset.hoverBound = "1";
    breakdownChartWrap.addEventListener("mouseleave", () => {
      if (breakdownChartInstance) breakdownChartInstance.setActiveElements([]);
      hideBreakdownTooltip();
    });
  }
  requestAnimationFrame(() => {
    breakdownChartInstance?.resize();
    trendChartInstance?.resize();
  });
}

async function loadOverview() {
  const qs = buildQuery();
  const response = await fetch(`/api/stats/overview?${qs}`);
  if (!response.ok) throw new Error("Failed to load overview");
  const data = await response.json();
  kpiUsers.textContent = data.totals?.activeUsers || 0;
  kpiVisits.textContent = data.totals?.zoneVisits || 0;
  kpiImpressions.textContent = data.totals?.adImpressions || 0;
}

function setTrendChartMode(modeKind) {
  if (!trendChartCard) return;
  trendChartCard.classList.remove("chart-card--trend", "chart-card--ads");
  trendChartCard.classList.add(
    modeKind === "ads" ? "chart-card--ads" : "chart-card--trend"
  );
}

async function loadUserActivity() {
  setKpiVisibility(true);
  setTrendChartMode("trend");
  const qs = buildQuery();
  const response = await fetch(`/api/stats/user-activity?${qs}`);
  if (!response.ok) throw new Error("Failed to load user activity");
  const data = await response.json();
  kpiUsers.textContent = data.totals?.totalActiveUsers || 0;
  kpiVisits.textContent = data.totals?.totalVisits || 0;
  detailTitle.textContent = "User Activity Trends";
  if (trendTitle) trendTitle.textContent = "Zone Visits";
  if (trendSubtitle) trendSubtitle.textContent = "Foot traffic over selected period";
  if (breakdownTitle) breakdownTitle.textContent = "By Department";
  if (breakdownSubtitle) breakdownSubtitle.textContent = "Visit share · hover slice for details";
  setTableHeaders(["Time Bucket", "Visits", "Active Users"]);
  const trendRows = (data.trend || []).map((row) => ({
    bucket: row.bucket,
    visits: row.visits ?? 0,
    activeUsers: row.activeUsers ?? 0,
  }));
  renderTableRows(trendRows, [
    { key: "bucket" },
    { key: "visits" },
    { key: "activeUsers" },
  ]);
  createTrendChart(trendRows, "user");
  createBreakdownChart(data.categoryVisits || {});
}

async function loadAdWise() {
  setKpiVisibility(false);
  setTrendChartMode("ads");
  const qs = buildQuery();
  const response = await fetch(`/api/stats/ad-wise?${qs}`);
  if (!response.ok) throw new Error("Failed to load ad-wise stats");
  const data = await response.json();
  const topAds = data.topAds || [];
  kpiImpressions.textContent = data.totals?.totalImpressions || 0;
  kpiUniqueAds.textContent = data.totals?.uniqueAds || 0;
  detailTitle.textContent = "Ad Run Counts";
  if (trendTitle) trendTitle.textContent = "Runs per Ad";
  if (trendSubtitle)
    trendSubtitle.textContent = "How many times each creative was displayed";
  if (breakdownTitle) breakdownTitle.textContent = "By Category";
  if (breakdownSubtitle) breakdownSubtitle.textContent = "Impression share · hover slice for details";
  setTableHeaders(["Ad", "Times run"]);
  const adRows = topAds.map((row) => ({
    name: shortAdLabel(row.adPath, 56),
    impressions: row.impressions ?? 0,
  }));
  renderTableRows(
    adRows.length
      ? adRows
      : [{ name: "No ads in range", impressions: 0 }],
    [{ key: "name" }, { key: "impressions" }]
  );
  createAdRunsChart(topAds);
  createBreakdownChart(data.byCategory || {});
}

async function refresh() {
  try {
    destroyCharts();
    await loadOverview();
    if (mode === "user") {
      await loadUserActivity();
    } else {
      await loadAdWise();
    }
  } catch (e) {
    console.error(e);
  }
}

tabUser.addEventListener("click", () => {
  mode = "user";
  activeTab();
  refresh();
});
tabAd.addEventListener("click", () => {
  mode = "ad";
  activeTab();
  refresh();
});
applyBtn.addEventListener("click", refresh);

initTimezones();
initFiltersUI();
activeTab();
refresh();

if (!window.__statsChartResizeBound) {
  window.__statsChartResizeBound = true;
  window.addEventListener("resize", () => {
    trendChartInstance?.resize();
    breakdownChartInstance?.resize();
  });
}
