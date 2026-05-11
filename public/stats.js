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
const breakdownTitle = document.getElementById("breakdownTitle");
const trendCanvas = document.getElementById("trendChart");
const breakdownCanvas = document.getElementById("breakdownChart");

let mode = "user";
let trendChartInstance = null;
let breakdownChartInstance = null;
const ALL_TIME_FROM = "2000-01-01T00:00:00.000Z";

function initTimezones() {
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  const options = ["UTC", tz, "Africa/Lagos", "Europe/London", "America/New_York"];
  const unique = [...new Set(options)];
  timezoneEl.innerHTML = unique
    .map((z) => `<option value="${z}" ${z === tz ? "selected" : ""}>${z}</option>`)
    .join("");
}

function activeTab() {
  tabUser.classList.toggle("active", mode === "user");
  tabAd.classList.toggle("active", mode === "ad");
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

function renderTableRows(rows, type) {
  detailBody.innerHTML = "";
  if (!rows || rows.length === 0) {
    const tr = document.createElement("tr");
    tr.innerHTML = `<td colspan="4">No data for selected filters</td>`;
    detailBody.appendChild(tr);
    return;
  }
  rows.forEach((r) => {
    const tr = document.createElement("tr");
    tr.innerHTML = `
      <td>${r.bucket || r.name || "-"}</td>
      <td>${r.visits ?? "-"}</td>
      <td>${r.activeUsers ?? "-"}</td>
      <td>${r.impressions ?? "-"}</td>
    `;
    detailBody.appendChild(tr);
  });
}

function renderTopAdsAsRows(rows) {
  const mapped = (rows || []).map((row) => ({
    name: row.adPath,
    visits: "-",
    activeUsers: "-",
    impressions: row.impressions,
  }));
  renderTableRows(mapped, "ad");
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
}

function createTrendChart(rows, type) {
  if (!trendCanvas || typeof Chart === "undefined") return;
  const safeRows = rows && rows.length ? rows : [{ bucket: "No data", visits: 0, activeUsers: 0, impressions: 0 }];
  const labels =
    type === "ads"
      ? safeRows.map((r) => r.adLabel || r.name || "-")
      : safeRows.map((r) => r.bucket || r.name || "-");
  const datasets =
    type === "ads"
      ? [
          {
            label: "Ad Runs",
            data: safeRows.map((r) => Number(r.impressions) || 0),
            borderColor: "#f59e0b",
            backgroundColor: "rgba(245, 158, 11, 0.45)",
            borderWidth: 1,
            borderRadius: 6,
          },
        ]
      : [
          {
            label: "Impressions",
            data: safeRows.map((r) => Number(r.impressions) || 0),
            borderColor: "#f59e0b",
            backgroundColor: "rgba(245, 158, 11, 0.25)",
            fill: true,
            tension: 0.35,
          },
        ];

  trendChartInstance = new Chart(trendCanvas, {
    type: type === "ads" ? "bar" : "line",
    data: { labels, datasets },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      layout: { padding: { top: 12, right: 10, bottom: 4, left: 6 } },
      interaction: { mode: "index", intersect: false },
      plugins: {
        legend: {
          position: "bottom",
          align: "start",
          labels: {
            color: "#cbd5e1",
            boxWidth: 10,
            boxHeight: 6,
            padding: 8,
            usePointStyle: true,
            pointStyle: "circle",
            font: { size: 11 },
          },
        },
        tooltip: {
          enabled: true,
          callbacks: {
            label(context) {
              const value =
                typeof context.parsed?.y === "number"
                  ? context.parsed.y
                  : context.parsed;
              return `${context.dataset.label}: ${value}`;
            },
          },
        },
      },
      scales: {
        x: {
          ticks: {
            color: "#94a3b8",
            maxRotation: type === "ads" ? 25 : 0,
            minRotation: 0,
            autoSkip: true,
            maxTicksLimit: type === "ads" ? 10 : 5,
            font: { size: 10 },
          },
          grid: { color: "rgba(148,163,184,0.15)" },
        },
        y: {
          beginAtZero: true,
          ticks: { color: "#94a3b8", precision: 0, font: { size: 10 } },
          grid: { color: "rgba(148,163,184,0.15)" },
        },
      },
    },
  });
}

function createBreakdownChart(mapObj) {
  if (!breakdownCanvas || typeof Chart === "undefined") return;
  const rawEntries = Object.entries(mapObj || {}).sort((a, b) => b[1] - a[1]).slice(0, 8);
  const entries = rawEntries.length ? rawEntries : [["No Data", 1]];
  const labels = entries.map((e) => e[0]);
  const values = entries.map((e) => e[1]);

  breakdownChartInstance = new Chart(breakdownCanvas, {
    type: "doughnut",
    data: {
      labels,
      datasets: [
        {
          data: values,
          backgroundColor: ["#38bdf8", "#22c55e", "#f59e0b", "#a78bfa", "#f43f5e", "#06b6d4", "#84cc16", "#eab308"],
          borderColor: "#0b1220",
          borderWidth: 2,
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      radius: "78%",
      cutout: "64%",
      layout: { padding: { top: 12, right: 8, bottom: 2, left: 8 } },
      interaction: { mode: "nearest", intersect: true },
      plugins: {
        legend: {
          position: "bottom",
          align: "start",
          labels: {
            color: "#cbd5e1",
            boxWidth: 10,
            boxHeight: 6,
            padding: 8,
            usePointStyle: true,
            pointStyle: "circle",
            font: { size: 11 },
          },
        },
        tooltip: {
          enabled: true,
          callbacks: {
            label(context) {
              const label = context.label || "Category";
              const value = context.parsed || 0;
              return `${label}: ${value}`;
            },
          },
        },
      },
    },
  });
}

async function fetchOverallTrend(type) {
  const params = new URLSearchParams({
    preset: "month",
    from: ALL_TIME_FROM,
    to: new Date().toISOString(),
    timezone: timezoneEl.value || "UTC",
  });
  const endpoint =
    type === "user"
      ? `/api/stats/user-activity?${params.toString()}`
      : `/api/stats/ad-wise?${params.toString()}`;
  const response = await fetch(endpoint);
  if (!response.ok) {
    throw new Error(`Failed to load ${type} overall trend`);
  }
  const data = await response.json();
  return data.trend || [];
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

async function loadUserActivity() {
  const qs = buildQuery();
  const response = await fetch(`/api/stats/user-activity?${qs}`);
  if (!response.ok) throw new Error("Failed to load user activity");
  const data = await response.json();
  const adResponse = await fetch(`/api/stats/ad-wise?${qs}`);
  if (!adResponse.ok) throw new Error("Failed to load ad-wise stats for ad run graph");
  const adData = await adResponse.json();
  kpiUsers.textContent = data.totals?.totalActiveUsers || 0;
  kpiVisits.textContent = data.totals?.totalVisits || 0;
  kpiImpressions.textContent = adData.totals?.totalImpressions || 0;
  kpiUniqueAds.textContent = adData.totals?.uniqueAds || 0;
  detailTitle.textContent = "User Activity Trends";
  trendTitle.innerHTML = "Ad Runs by Ad (Selected Timeframe)<br>";
  breakdownTitle.innerHTML = "Ad Category Distribution<br>";
  const trendRows = (data.trend || []).map((row) => ({
    bucket: row.bucket,
    visits: row.visits ?? 0,
    activeUsers: row.activeUsers ?? 0,
    impressions: "-",
  }));
  renderTableRows(trendRows, "user");
  const adRuns = (adData.topAds || []).slice(0, 12).map((row) => {
    const fullPath = row.adPath || "Unknown";
    const shortName = fullPath.split("/").pop() || fullPath;
    return {
      adLabel: shortName.length > 18 ? `${shortName.slice(0, 18)}...` : shortName,
      impressions: row.impressions ?? 0,
    };
  });
  createTrendChart(adRuns, "ads");
  createBreakdownChart(adData.byCategory || {});
}

async function loadAdWise() {
  const qs = buildQuery();
  const response = await fetch(`/api/stats/ad-wise?${qs}`);
  if (!response.ok) throw new Error("Failed to load ad-wise stats");
  const data = await response.json();
  kpiUsers.textContent = "0";
  kpiVisits.textContent = "0";
  kpiImpressions.textContent = data.totals?.totalImpressions || 0;
  kpiUniqueAds.textContent = data.totals?.uniqueAds || 0;
  detailTitle.textContent = "Top Ads";
  trendTitle.innerHTML = "Ad Impressions Trend<br>";
  breakdownTitle.innerHTML = "Ad Category Split<br>";
  renderTopAdsAsRows(data.topAds || []);
  let trendRows = (data.trend || []).map((row) => ({
    bucket: row.bucket,
    impressions: row.impressions ?? 0,
  }));
  try {
    const overallTrend = await fetchOverallTrend("ad");
    trendRows = (overallTrend || []).map((row) => ({
      bucket: row.bucket,
      impressions: row.impressions ?? 0,
    }));
  } catch (err) {
    console.warn("Using filtered trend fallback for ad chart", err);
  }
  createTrendChart(trendRows, "ad");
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
activeTab();
refresh();
