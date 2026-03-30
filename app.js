const DATA_FILE = "indicator_map_dual_mode_data.json";
const GEOJSON_FILE = "countries.geojson";

const COLORS = {
  // GREEN mode = decreasing + constant
  green: {
    "Decreasing (4)": "#0a7a3f",
    "Decreasing (3)": "#34a853",
    "Decreasing (2)": "#9be7a1",
    "Constant": "#ffd54f",
    "No Data": "#f2f2f2"
  },
  // RED mode = increasing
  red: {
    "Increasing (4)": "#8b0000",
    "Increasing (3)": "#d32f2f",
    "Increasing (2)": "#ff8a80",
    "No Data": "#f2f2f2"
  }
};

let appData = null;
let geoLayer = null;
let currentMode = "green";
let currentIndicator = null;
let selectedCluster = "Cluster_0";
let detectedIsoKey = null;

const map = L.map("map", { worldCopyJump: true }).setView([20, 0], 2);

L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
  maxZoom: 6,
  attribution: "&copy; OpenStreetMap"
}).addTo(map);

function escapeHtml(s) {
  return String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function normalizeIso3(v) {
  if (!v) return null;
  const s = String(v).trim().toUpperCase();
  if (/^[A-Z]{3}$/.test(s) && s !== "UNK" && s !== "-99") return s;
  return null;
}

function normalizeCluster(v) {
  if (v === null || v === undefined || v === "") return null;
  const s = String(v).trim();
  if (s.startsWith("Cluster_")) return s;
  if (/^\d+$/.test(s)) return `Cluster_${s}`;
  return s;
}

function cloneData(obj) {
  return JSON.parse(JSON.stringify(obj));
}

function detectISOKey(geo) {
  const counts = {};
  const features = geo && geo.features ? geo.features : [];

  for (let i = 0; i < Math.min(features.length, 300); i++) {
    const props = features[i].properties || {};
    for (const key in props) {
      if (normalizeIso3(props[key])) {
        counts[key] = (counts[key] || 0) + 1;
      }
    }
  }

  let bestKey = null;
  let bestCount = 0;
  for (const key in counts) {
    if (counts[key] > bestCount) {
      bestKey = key;
      bestCount = counts[key];
    }
  }
  return bestKey;
}

function getISO3(props) {
  if (detectedIsoKey) {
    const iso = normalizeIso3(props && props[detectedIsoKey]);
    if (iso) return iso;
  }

  const fallbackKeys = [
    "ISO3", "iso3",
    "ISO_A3", "iso_a3",
    "ADM0_A3", "adm0_a3",
    "SOV_A3", "sov_a3",
    "A3", "a3",
    "id"
  ];

  for (let i = 0; i < fallbackKeys.length; i++) {
    const iso = normalizeIso3(props && props[fallbackKeys[i]]);
    if (iso) return iso;
  }

  return null;
}

function getCountryName(props) {
  return (
    (props && props.ADMIN) ||
    (props && props.name) ||
    (props && props.NAME) ||
    (props && props.formal_en) ||
    (props && props.ADMIN_NAME) ||
    "Unknown country"
  );
}

async function loadJson(path) {
  const res = await fetch(path, { cache: "no-store" });
  if (!res.ok) throw new Error(`Failed to load ${path}`);
  return await res.json();
}

function normalizeData(rawData) {
  const out = cloneData(rawData);

  if (!out.indicators) out.indicators = {};
  if (!out.groups) out.groups = {};

  for (const indicatorName in out.indicators) {
    const indicator = out.indicators[indicatorName];
    const normalizedCountries = {};
    const countries = indicator.countries || {};

    for (const iso in countries) {
      const normIso = normalizeIso3(iso);
      if (!normIso) continue;

      normalizedCountries[normIso] = {
        ...countries[iso],
        cluster: normalizeCluster(countries[iso].cluster)
      };
    }

    indicator.countries = normalizedCountries;
  }

  return out;
}

function buildSidebar() {
  const container = document.getElementById("groupList");
  container.innerHTML = "";

  const groups = appData.groups || {};
  const sortedGroups = Object.keys(groups).sort();

  sortedGroups.forEach(groupName => {
    const indicators = groups[groupName];

    const card = document.createElement("div");
    card.className = "group-card";

    const header = document.createElement("button");
    header.className = "group-header";
    header.type = "button";
    header.textContent = `${groupName} (${indicators.length})`;
    header.addEventListener("click", function () {
      card.classList.toggle("open");
    });

    const content = document.createElement("div");
    content.className = "group-content";

    indicators.forEach(indicatorName => {
      const btn = document.createElement("button");
      btn.className = "indicator-btn";
      btn.type = "button";
      btn.textContent = indicatorName.replace(`${groupName} | `, "");
      btn.dataset.indicator = indicatorName;

      btn.addEventListener("click", function () {
        document.querySelectorAll(".indicator-btn").forEach(x => x.classList.remove("active"));
        btn.classList.add("active");
        selectIndicator(indicatorName);
      });

      content.appendChild(btn);
    });

    card.appendChild(header);
    card.appendChild(content);
    container.appendChild(card);
  });
}

function setupSearch() {
  const input = document.getElementById("searchInput");
  input.addEventListener("input", function () {
    const q = input.value.trim().toLowerCase();

    document.querySelectorAll(".group-card").forEach(card => {
      const buttons = Array.from(card.querySelectorAll(".indicator-btn"));
      let anyVisible = false;

      buttons.forEach(btn => {
        const visible = btn.dataset.indicator.toLowerCase().includes(q);
        btn.style.display = visible ? "block" : "none";
        if (visible) anyVisible = true;
      });

      card.style.display = anyVisible ? "block" : "none";
      if (q && anyVisible) card.classList.add("open");
    });
  });
}

function setupModeButtons() {
  const greenBtn = document.getElementById("greenBtn");
  const redBtn = document.getElementById("redBtn");

  function refreshButtons() {
    greenBtn.classList.toggle("active", currentMode === "green");
    redBtn.classList.toggle("active", currentMode === "red");
  }

  greenBtn.addEventListener("click", function () {
    currentMode = "green";
    refreshButtons();
    resetGeoLayer();
    if (currentIndicator) renderIndicatorSummary(currentIndicator);
  });

  redBtn.addEventListener("click", function () {
    currentMode = "red";
    refreshButtons();
    resetGeoLayer();
    if (currentIndicator) renderIndicatorSummary(currentIndicator);
  });

  refreshButtons();
}

function setupClusterDropdown() {
  const dropdown = document.getElementById("clusterSelect");
  dropdown.addEventListener("change", function () {
    selectedCluster = dropdown.value;
    resetGeoLayer();
    if (currentIndicator) renderIndicatorSummary(currentIndicator);
  });
}

function statusMatchesMode(status) {
  if (!status) return false;

  // GREEN mode = decreasing + constant
  if (currentMode === "green") {
    return status.indexOf("Decreasing") === 0 || status === "Constant";
  }

  // RED mode = increasing
  return status.indexOf("Increasing") === 0;
}

function clusterMatches(entry) {
  return normalizeCluster(entry.cluster) === selectedCluster;
}

function getIndicatorEntry(indicatorName, iso3) {
  const indicator = appData.indicators && appData.indicators[indicatorName];
  if (!indicator || !iso3) return null;
  return indicator.countries && indicator.countries[iso3] ? indicator.countries[iso3] : null;
}

function getIndicatorColor(indicatorName, iso3) {
  const entry = getIndicatorEntry(indicatorName, iso3);
  if (!entry) return COLORS[currentMode]["No Data"];
  if (!statusMatchesMode(entry.status)) return COLORS[currentMode]["No Data"];
  if (!clusterMatches(entry)) return COLORS[currentMode]["No Data"];
  return COLORS[currentMode][entry.status] || COLORS[currentMode]["No Data"];
}

function styleFeature(feature) {
  const iso3 = getISO3(feature.properties || {});
  return {
    weight: 1,
    color: "#999",
    fillColor: currentIndicator ? getIndicatorColor(currentIndicator, iso3) : COLORS[currentMode]["No Data"],
    fillOpacity: 0.8
  };
}

function resetGeoLayer() {
  if (geoLayer) geoLayer.setStyle(styleFeature);
}

function renderLegend() {
  if (currentMode === "green") {
    return `
      <div class="legend">
        <div class="legend-item"><span class="swatch" style="background:${COLORS.green["Decreasing (4)"]}"></span> Decreasing (4)</div>
        <div class="legend-item"><span class="swatch" style="background:${COLORS.green["Decreasing (3)"]}"></span> Decreasing (3)</div>
        <div class="legend-item"><span class="swatch" style="background:${COLORS.green["Decreasing (2)"]}"></span> Decreasing (2)</div>
        <div class="legend-item"><span class="swatch" style="background:${COLORS.green["Constant"]}"></span> Constant</div>
        <div class="legend-item"><span class="swatch" style="background:${COLORS.green["No Data"]}"></span> No Data</div>
      </div>
    `;
  }

  return `
    <div class="legend">
      <div class="legend-item"><span class="swatch" style="background:${COLORS.red["Increasing (4)"]}"></span> Increasing (4)</div>
      <div class="legend-item"><span class="swatch" style="background:${COLORS.red["Increasing (3)"]}"></span> Increasing (3)</div>
      <div class="legend-item"><span class="swatch" style="background:${COLORS.red["Increasing (2)"]}"></span> Increasing (2)</div>
      <div class="legend-item"><span class="swatch" style="background:${COLORS.red["No Data"]}"></span> No Data</div>
    `;
}

function renderIndicatorSummary(indicatorName) {
  const panelTitle = document.getElementById("panelTitle");
  const panelSubtitle = document.getElementById("panelSubtitle");
  const panelBody = document.getElementById("panelBody");

  const indicator = appData.indicators && appData.indicators[indicatorName];

  if (!indicator) {
    panelTitle.textContent = "No indicator data";
    panelSubtitle.textContent = "";
    panelBody.innerHTML = `<div class="muted">This indicator was not found.</div>`;
    return;
  }

  const filteredEntries = Object.values(indicator.countries || {}).filter(
    entry => statusMatchesMode(entry.status) && clusterMatches(entry)
  );

  const summary = {
    "Increasing (4)": 0,
    "Increasing (3)": 0,
    "Increasing (2)": 0,
    "Decreasing (4)": 0,
    "Decreasing (3)": 0,
    "Decreasing (2)": 0,
    "Constant": 0
  };

  filteredEntries.forEach(entry => {
    if (Object.prototype.hasOwnProperty.call(summary, entry.status)) {
      summary[entry.status]++;
    }
  });

  panelTitle.textContent = indicatorName;
  panelSubtitle.textContent =
  `Cluster: ${selectedCluster} | Mode: ${currentMode.toUpperCase()}`;

  let summaryRows = "";

  if (currentMode === "green") {
    summaryRows = `
      <div class="row"><span>Decreasing (4)</span><span class="bold">${summary["Decreasing (4)"]}</span></div>
      <div class="row"><span>Decreasing (3)</span><span class="bold">${summary["Decreasing (3)"]}</span></div>
      <div class="row"><span>Decreasing (2)</span><span class="bold">${summary["Decreasing (2)"]}</span></div>
      <div class="row"><span>Constant</span><span class="bold">${summary["Constant"]}</span></div>
      <div class="row"><span>Total</span><span class="bold">${filteredEntries.length}</span></div>
    `;
  } else {
    summaryRows = `
      <div class="row"><span>Increasing (4)</span><span class="bold">${summary["Increasing (4)"]}</span></div>
      <div class="row"><span>Increasing (3)</span><span class="bold">${summary["Increasing (3)"]}</span></div>
      <div class="row"><span>Increasing (2)</span><span class="bold">${summary["Increasing (2)"]}</span></div>
      <div class="row"><span>Total</span><span class="bold">${filteredEntries.length}</span></div>
    `;
  }

  panelBody.innerHTML = `
    <div class="card">
      <div class="card-title">Indicator Summary</div>
      ${summaryRows}
      <div class="row"><span>Countries shown</span><span class="bold">${filteredEntries.length}</span></div>
    </div>

    <div class="card">
      <div class="card-title">Legend</div>
      ${renderLegend()}
    </div>

    <div class="card">
      <div class="card-title">Hover a country</div>
      <div class="muted">You will see that country's result for this selected indicator and cluster.</div>
    </div>
  `;
}

function renderCountryDetails(indicatorName, feature) {
  const props = feature.properties || {};
  const iso3 = getISO3(props);
  const countryName = getCountryName(props);
  const entry = getIndicatorEntry(indicatorName, iso3);

  const panelTitle = document.getElementById("panelTitle");
  const panelSubtitle = document.getElementById("panelSubtitle");
  const panelBody = document.getElementById("panelBody");

  panelTitle.textContent = `${countryName} (${iso3 || "UNK"})`;
  panelSubtitle.textContent = indicatorName;

  if (!entry || !statusMatchesMode(entry.status) || !clusterMatches(entry)) {
    panelBody.innerHTML = `
      <div class="card">
        <div class="card-title">Finding</div>
        <div class="row"><span>Status</span><span class="bold">No Data</span></div>
        <div class="row"><span>Cluster</span><span class="bold">—</span></div>
      </div>
    `;
    return;
  }

  panelBody.innerHTML = `
    <div class="card">
      <div class="card-title">Finding</div>
      <div class="row"><span>Mode</span><span class="bold">${currentMode}</span></div>
      <div class="row"><span>Status</span><span class="bold">${entry.status}</span></div>
      <div class="row"><span>Cluster</span><span class="bold">${normalizeCluster(entry.cluster) || "—"}</span></div>
    </div>
  `;
}

function onEachFeature(feature, layer) {
  layer.on({
    mouseover: function (e) {
      if (!currentIndicator) return;

      e.target.setStyle({
        weight: 2,
        color: "#333",
        fillOpacity: 0.95
      });

      renderCountryDetails(currentIndicator, feature);
    },
    mouseout: function () {
      if (!currentIndicator) return;
      resetGeoLayer();
      renderIndicatorSummary(currentIndicator);
    }
  });
}

function selectIndicator(indicatorName) {
  currentIndicator = indicatorName;
  resetGeoLayer();
  renderIndicatorSummary(indicatorName);
}

async function init() {
  try {
    const [geoJson, rawData] = await Promise.all([
      loadJson(GEOJSON_FILE),
      loadJson(DATA_FILE)
    ]);

    appData = normalizeData(rawData);
    detectedIsoKey = detectISOKey(geoJson);

    buildSidebar();
    setupSearch();
    setupModeButtons();
    setupClusterDropdown();

    geoLayer = L.geoJSON(geoJson, {
      style: styleFeature,
      onEachFeature: onEachFeature
    }).addTo(map);

    const sortedGroups = Object.keys(appData.groups || {}).sort();
    if (!sortedGroups.length) return;

    const firstGroup = sortedGroups[0];
    const firstIndicator = appData.groups[firstGroup][0];

    document.querySelectorAll(".group-card").forEach(card => card.classList.remove("open"));

    const firstBtn = document.querySelector(
      `.indicator-btn[data-indicator="${CSS.escape(firstIndicator)}"]`
    );

    if (firstBtn) {
      firstBtn.classList.add("active");
      const parentCard = firstBtn.closest(".group-card");
      if (parentCard) parentCard.classList.add("open");
    }

    selectIndicator(firstIndicator);
  } catch (err) {
    console.error(err);
    document.getElementById("panelTitle").textContent = "Error";
    document.getElementById("panelBody").innerHTML =
      `<div class="muted">${escapeHtml(err.message || String(err))}</div>`;
  }
}

init();