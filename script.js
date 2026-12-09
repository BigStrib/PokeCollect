const CSV_PATH = "./dex-collection.csv";
const TCG_API_BASE = "https://api.pokemontcg.io/v2";
const CACHE_STORAGE_KEY = "tcgApiFrontArtCacheV1";

// Optional: paste a free API key from dev.pokemontcg.io for 20,000 req/day instead of 1,000/day
const OPTIONAL_API_KEY = "";

let cards = [];
let apiImageCache = loadCache();

const grid = document.getElementById("cardGrid");
const statusBox = document.getElementById("statusBox");
const countBadge = document.getElementById("countBadge");
const searchInput = document.getElementById("searchInput");
const clearSearch = document.getElementById("clearSearch");
const seriesSelect = document.getElementById("seriesSelect");
const variantSelect = document.getElementById("variantSelect");
const sortSelect = document.getElementById("sortSelect");

const modalBackdrop = document.getElementById("modalBackdrop");
const modalDialog = document.getElementById("modalDialog");
const modalCloseBtn = document.getElementById("modalCloseBtn");
const modalMedia = document.getElementById("modalMedia");
const modalArtWrap = document.getElementById("modalArtWrap");
const zoomHint = document.getElementById("zoomHint");
const modalBody = document.getElementById("modalBody");

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function loadCache() {
  try {
    const raw = localStorage.getItem(CACHE_STORAGE_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch (_) {
    return {};
  }
}

function saveCache() {
  try {
    localStorage.setItem(CACHE_STORAGE_KEY, JSON.stringify(apiImageCache));
  } catch (_) {
    // Ignore storage quota issues
  }
}

function getApiHeaders() {
  const headers = {};
  if (OPTIONAL_API_KEY) {
    headers["X-Api-Key"] = OPTIONAL_API_KEY;
  }
  return headers;
}

function extractCardNumber(numStr) {
  return String(numStr || "").split("/")[0].trim();
}

function stripLeadingZeros(numStr) {
  const clean = extractCardNumber(numStr);
  return /^\d+$/.test(clean) ? String(parseInt(clean, 10)) : clean;
}

// Query Pokémon TCG API v2 for a single card ID
async function fetchCardById(cardId) {
  const url = `${TCG_API_BASE}/cards/${encodeURIComponent(cardId)}?select=id,name,number,images`;
  const res = await fetch(url, { headers: getApiHeaders() });
  if (!res.ok) return null;
  const json = await res.json();
  const item = json && json.data;
  if (!item || !item.images) return null;
  return item.images.large || item.images.small || null;
}

// Secondary API search by name + card number when Dex ID differs from API ID
async function fetchCardByNameAndNumber(card) {
  const cleanName = String(card.Name || "").replace(/"/g, "").trim();
  const numNoZero = stripLeadingZeros(card.Number || card.Id.split("-")[1] || "");
  if (!cleanName) return null;

  const qParts = [`name:"${cleanName}"`];
  if (numNoZero) {
    qParts.push(`number:${numNoZero}`);
  }
  const q = encodeURIComponent(qParts.join(" "));
  const url = `${TCG_API_BASE}/cards?q=${q}&select=id,name,number,images&pageSize=10`;

  const res = await fetch(url, { headers: getApiHeaders() });
  if (!res.ok) return null;
  const json = await res.json();
  const list = Array.isArray(json && json.data) ? json.data : [];
  if (list.length === 0) return null;

  const exactNum = list.find(c => stripLeadingZeros(c.number) === numNoZero) || list[0];
  return (exactNum.images && (exactNum.images.large || exactNum.images.small)) || null;
}

// Resolve front card art via Pokémon TCG API v2 with local caching & polite pacing
async function resolveMissingCardImages(cardList) {
  const uniqueByKey = new Map();
  for (const c of cardList) {
    const cacheKey = `${c.Id}|${c.Name}|${c.Number}`;
    if (!apiImageCache[cacheKey] && !uniqueByKey.has(cacheKey)) {
      uniqueByKey.set(cacheKey, c);
    }
  }

  const queue = [...uniqueByKey.entries()];
  const concurrency = 4;
  let index = 0;

  async function worker() {
    while (index < queue.length) {
      const current = queue[index++];
      if (!current) break;
      const [cacheKey, card] = current;

      let imgUrl = null;
      if (card.Id && !card.Id.startsWith("jpn_") && !card.Id.startsWith("scn_")) {
        imgUrl = await fetchCardById(card.Id);
      }
      if (!imgUrl) {
        imgUrl = await fetchCardByNameAndNumber(card);
      }

      if (imgUrl) {
        apiImageCache[cacheKey] = imgUrl;
      }
    }
  }

  const workers = Array.from({ length: Math.min(concurrency, queue.length) }, worker);
  await Promise.all(workers);
  saveCache();
}

function getFrontArtCandidates(card) {
  const urls = [];
  const cacheKey = `${card.Id}|${card.Name}|${card.Number}`;

  if (apiImageCache[cacheKey]) {
    urls.push(apiImageCache[cacheKey]);
  }

  if (card.Id && card.Id.includes("-") && !card.Id.startsWith("jpn_") && !card.Id.startsWith("scn_")) {
    const dashIdx = card.Id.lastIndexOf("-");
    const setCode = card.Id.slice(0, dashIdx).trim();
    const numRaw = card.Id.slice(dashIdx + 1).trim();
    const numClean = stripLeadingZeros(numRaw);

    for (const n of new Set([numRaw, numClean])) {
      if (!n) continue;
      urls.push(`https://images.pokemontcg.io/${setCode}/${n}_hires.png`);
      urls.push(`https://images.pokemontcg.io/${setCode}/${n}.png`);
    }
  }

  return [...new Set(urls)];
}

function createFrontArtElement(card, highPriority = false) {
  const candidates = getFrontArtCandidates(card);
  let attempt = 0;

  const img = document.createElement("img");
  img.alt = `${card.Name} card front (${card.Variant || "Normal"})`;
  img.loading = highPriority ? "eager" : "lazy";
  img.decoding = "async";
  img.referrerPolicy = "no-referrer";

  function renderFrontCardFrame() {
    const frame = document.createElement("div");
    frame.className = "art-fallback";
    frame.innerHTML = `
      <span class="fb-front-tag">FRONT ART</span>
      <div class="fb-name">${escapeHtml(card.Name)}</div>
      <div class="fb-set">${escapeHtml(card.Set)} &bull; ${escapeHtml(card.Number)}</div>
      <div class="fb-variant">${escapeHtml(card.Variant || "Normal")} &bull; ${escapeHtml(card.Rarity || "Card")}</div>
      <div class="fb-id">${escapeHtml(card.Id)}</div>
    `;
    img.replaceWith(frame);
  }

  img.onerror = () => {
    attempt += 1;
    if (attempt < candidates.length) {
      img.src = candidates[attempt];
    } else {
      renderFrontCardFrame();
    }
  };

  if (candidates.length > 0) {
    img.src = candidates[0];
  } else {
    setTimeout(renderFrontCardFrame, 0);
  }

  return img;
}

function parseDexCsv(text) {
  const clean = text.replace(/^\uFEFF/, "");
  const lines = clean.split(/\r?\n/).filter(line => line.trim().length > 0);
  if (lines.length < 2) return [];

  const delimiter = lines[0].includes(";") ? ";" : ",";
  const headers = lines[0].split(delimiter).map(h => h.trim());

  const parsed = [];
  for (let i = 1; i < lines.length; i++) {
    const cols = lines[i].split(delimiter);
    const record = {};

    headers.forEach((header, index) => {
      record[header] = (cols[index] ?? "").trim();
    });

    const qty = parseInt(record.Quantity || "0", 10);
    if (!Number.isFinite(qty) || qty <= 0) continue;

    record._qty = qty;
    record._searchBlob = Object.values(record).join(" ").toLowerCase();
    parsed.push(record);
  }

  return parsed;
}

function populateDropdowns(list) {
  const currentSeries = seriesSelect.value;
  const currentVariant = variantSelect.value;

  const seriesValues = [...new Set(list.map(c => c.Series).filter(Boolean))].sort((a, b) =>
    a.localeCompare(b)
  );
  const variantValues = [...new Set(list.map(c => c.Variant).filter(Boolean))].sort((a, b) =>
    a.localeCompare(b)
  );

  seriesSelect.innerHTML =
    `<option value="">All Series</option>` +
    seriesValues.map(s => `<option value="${escapeHtml(s)}">${escapeHtml(s)}</option>`).join("");

  variantSelect.innerHTML =
    `<option value="">All Variants</option>` +
    variantValues.map(v => `<option value="${escapeHtml(v)}">${escapeHtml(v)}</option>`).join("");

  if (seriesValues.includes(currentSeries)) seriesSelect.value = currentSeries;
  if (variantValues.includes(currentVariant)) variantSelect.value = currentVariant;
}

function openCardModal(card) {
  modalDialog.classList.remove("zoomed");
  zoomHint.textContent = "Click card to enlarge photo";

  modalArtWrap.innerHTML = "";
  modalArtWrap.appendChild(createFrontArtElement(card, true));

  const orderedKeys = [
    "Series",
    "Set",
    "Number",
    "Id",
    "Variant",
    "Rarity",
    "Illustrator",
    "Quantity",
    "Folder Quantity",
    "Position",
    "Category",
    "Type",
    "Locale",
    "Note 1",
    "Note 2",
    "Note 3",
    "Note 4",
    "Note 5",
    "Placeholder",
    "Placeholder Kind",
    "Rules"
  ];

  const rowsHtml = orderedKeys
    .filter(key => card[key] !== undefined && card[key] !== "")
    .map(key => {
      const monoClass = key === "Id" || key === "Number" ? " mono" : "";
      return `
        <div class="detail-row">
          <div class="detail-key">${escapeHtml(key)}</div>
          <div class="detail-val${monoClass}">${escapeHtml(card[key])}</div>
        </div>
      `;
    })
    .join("");

  modalBody.innerHTML = `
    <div class="modal-header">
      <h2 class="modal-title" id="modalTitle">${escapeHtml(card.Name)}</h2>
      <div class="modal-subtitle">${escapeHtml(card.Set)} &bull; ${escapeHtml(card.Number)}</div>
      <div class="pill-row">
        <span class="mini-pill variant-pill">${escapeHtml(card.Variant || "Normal")}</span>
        <span class="mini-pill">${escapeHtml(card.Rarity || "Unknown Rarity")}</span>
        <span class="mini-pill">Owned: ${card._qty}</span>
      </div>
    </div>
    <div class="detail-table">${rowsHtml}</div>
  `;

  modalBackdrop.classList.add("open");
}

function closeCardModal() {
  modalBackdrop.classList.remove("open");
  modalDialog.classList.remove("zoomed");
}

function renderGrid() {
  const terms = searchInput.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const selectedSeries = seriesSelect.value;
  const selectedVariant = variantSelect.value;
  const sortMode = sortSelect.value;

  clearSearch.style.display = searchInput.value.length > 0 ? "flex" : "none";

  const filtered = cards.filter(card => {
    if (selectedSeries && card.Series !== selectedSeries) return false;
    if (selectedVariant && card.Variant !== selectedVariant) return false;
    if (terms.length === 0) return true;
    return terms.every(term => card._searchBlob.includes(term));
  });

  filtered.sort((a, b) => {
    if (sortMode === "name-asc") return a.Name.localeCompare(b.Name) || a.Set.localeCompare(b.Set);
    if (sortMode === "name-desc") return b.Name.localeCompare(a.Name) || a.Set.localeCompare(b.Set);
    if (sortMode === "set-asc") return a.Set.localeCompare(b.Set) || a.Name.localeCompare(b.Name);
    if (sortMode === "qty-desc") return b._qty - a._qty || a.Name.localeCompare(b.Name);
    return 0;
  });

  const totalCopies = filtered.reduce((sum, c) => sum + c._qty, 0);
  countBadge.innerHTML = `<strong>${filtered.length}</strong> entries &bull; <strong>${totalCopies}</strong> cards`;

  grid.innerHTML = "";
  if (filtered.length === 0) {
    statusBox.hidden = false;
    statusBox.innerHTML = `
      <h2>No Matching Cards</h2>
      <p>No cards in <code>dex-collection.csv</code> match your current search or filter settings.</p>
    `;
    return;
  }

  statusBox.hidden = true;
  const fragment = document.createDocumentFragment();

  for (const card of filtered) {
    const el = document.createElement("article");
    el.className = "card";
    el.addEventListener("click", () => openCardModal(card));

    const artFrame = document.createElement("div");
    artFrame.className = "art-frame";

    const qtyPill = document.createElement("span");
    qtyPill.className = "qty-pill";
    qtyPill.textContent = `x${card._qty}`;

    artFrame.appendChild(qtyPill);
    artFrame.appendChild(createFrontArtElement(card, false));

    const info = document.createElement("div");
    info.className = "card-info";
    info.innerHTML = `
      <div class="card-name" title="${escapeHtml(card.Name)}">${escapeHtml(card.Name)}</div>
      <div class="card-sub" title="${escapeHtml(card.Set)}">${escapeHtml(card.Set)} &bull; ${escapeHtml(card.Number)}</div>
      <div class="pill-row">
        <span class="mini-pill variant-pill">${escapeHtml(card.Variant || "Normal")}</span>
        <span class="mini-pill">${escapeHtml(card.Rarity || "Card")}</span>
      </div>
      <div class="card-artist">Art: ${escapeHtml(card.Illustrator || "Unknown")}</div>
    `;

    el.appendChild(artFrame);
    el.appendChild(info);
    fragment.appendChild(el);
  }

  grid.appendChild(fragment);
}

async function loadCsv() {
  countBadge.textContent = "Reading dex-collection.csv...";
  try {
    const response = await fetch(`${CSV_PATH}?t=${Date.now()}`, { cache: "no-store" });
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }

    const buffer = await response.arrayBuffer();
    const bytes = new Uint8Array(buffer);
    const isUtf16LE = bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe;
    const text = new TextDecoder(isUtf16LE ? "utf-16le" : "utf-8").decode(buffer);

    cards = parseDexCsv(text);
    populateDropdowns(cards);
    renderGrid();

    // Resolve front card art via Pokémon TCG API v2 and re-render as URLs populate
    await resolveMissingCardImages(cards);
    renderGrid();
  } catch (err) {
    grid.innerHTML = "";
    countBadge.innerHTML = `<strong>0</strong> cards`;
    statusBox.hidden = false;
    statusBox.innerHTML = `
      <h2>Unable to Read <code>dex-collection.csv</code></h2>
      <p>Make sure <code>dex-collection.csv</code> is in the same folder as <code>index.html</code>.</p>
      <p style="margin-top:8px;font-size:0.8rem;color:#f87171;">Details: ${escapeHtml(err.message)}</p>
    `;
  }
}

searchInput.addEventListener("input", renderGrid);
clearSearch.addEventListener("click", () => {
  searchInput.value = "";
  renderGrid();
  searchInput.focus();
});
seriesSelect.addEventListener("change", renderGrid);
variantSelect.addEventListener("change", renderGrid);
sortSelect.addEventListener("change", renderGrid);

modalMedia.addEventListener("click", () => {
  const isZoomed = modalDialog.classList.toggle("zoomed");
  zoomHint.textContent = isZoomed ? "Click card to show details" : "Click card to enlarge photo";
});

modalCloseBtn.addEventListener("click", closeCardModal);
modalBackdrop.addEventListener("click", (e) => {
  if (e.target === modalBackdrop) closeCardModal();
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") closeCardModal();
});

loadCsv();