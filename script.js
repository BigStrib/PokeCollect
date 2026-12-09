const CSV_PATH = "./dex-collection.csv";
const TCG_API_BASE = "https://api.pokemontcg.io/v2";
const TCGDEX_EN_API = "https://api.tcgdex.net/v2/en";
const TCGDEX_JA_API = "https://api.tcgdex.net/v2/ja";
const POKEAPI_BASE = "https://pokeapi.co/api/v2";
const HYBRID_RAW_BASE = "https://raw.githubusercontent.com/HybridShivam/Pokemon/master/assets/images";
const POKEAPI_ART_RAW_BASE = "https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/other/official-artwork";

const CACHE_KEY = "collectionVaultResolvedImagesV2";
const OPTIONAL_API_KEY = ""; // Optional free key from dev.pokemontcg.io

let cards = [];
let resolvedCache = loadCache();
let tcgdexById = new Map();
let tcgdexBySetNum = new Map();
let pokeApiNameToId = new Map();
let catalogsReady = false;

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
    const raw = localStorage.getItem(CACHE_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch (_) {
    return {};
  }
}

function saveCache() {
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify(resolvedCache));
  } catch (_) {
    // Ignore storage limits
  }
}

function normalizeAlphaNum(str) {
  return String(str || "").toLowerCase().replace(/[^a-z0-9]/g, "");
}

function stripLeadingZeros(numStr) {
  const part = String(numStr || "").split("/")[0].trim();
  return /^\d+$/.test(part) ? String(parseInt(part, 10)) : part.toLowerCase();
}

// Extract base Pokémon species name from CSV card Name (e.g. "Team Rocket's Koffing" -> "koffing")
function extractBaseSpeciesName(cardName) {
  let s = String(cardName || "").trim();
  s = s.replace(/^[^']+'s\s+/i, "");
  s = s.replace(/^(Alolan|Galarian|Hisuian|Paldean|Origin|Therrian|Radiant|Dark|Light|Shadow)\s+/i, "");
  s = s.replace(/\s+(ex|EX|GX|V|VMAX|VSTAR|lv\.?\s*\d+|δ)$/i, "");
  s = s.replace(/♀/g, "-f").replace(/♂/g, "-m");
  s = s.replace(/[.’']/g, "").replace(/\s+/g, "-").toLowerCase();
  return s;
}

// Method 1 & Method 4 catalogs: TCGdex (EN + JA) and PokéAPI species index
async function loadExternalCatalogs() {
  if (catalogsReady) return;

  const [tcgEn, tcgJa, pokeList] = await Promise.allSettled([
    fetch(`${TCGDEX_EN_API}/cards`).then(r => (r.ok ? r.json() : null)),
    fetch(`${TCGDEX_JA_API}/cards`).then(r => (r.ok ? r.json() : null)),
    fetch(`${POKEAPI_BASE}/pokemon?limit=2000`).then(r => (r.ok ? r.json() : null))
  ]);

  const ingestTcg = (arr) => {
    if (!Array.isArray(arr)) return;
    for (const item of arr) {
      if (!item || !item.id || !item.image) continue;
      tcgdexById.set(item.id.toLowerCase(), item.image);

      const dashIdx = item.id.lastIndexOf("-");
      if (dashIdx > 0) {
        const prefix = normalizeAlphaNum(item.id.slice(0, dashIdx));
        const num = stripLeadingZeros(item.localId || item.id.slice(dashIdx + 1));
        if (prefix && num) {
          tcgdexBySetNum.set(`${prefix}:${num}`, item.image);
        }
      }
    }
  };

  if (tcgEn.status === "fulfilled") ingestTcg(tcgEn.value);
  if (tcgJa.status === "fulfilled") ingestTcg(tcgJa.value);

  if (pokeList.status === "fulfilled" && pokeList.value && Array.isArray(pokeList.value.results)) {
    for (const p of pokeList.value.results) {
      const match = p.url && p.url.match(/\/pokemon\/(\d+)\/?$/);
      if (match && p.name) {
        pokeApiNameToId.set(p.name.toLowerCase(), Number(match[1]));
      }
    }
  }

  catalogsReady = true;
}

function getApiHeaders() {
  return OPTIONAL_API_KEY ? { "X-Api-Key": OPTIONAL_API_KEY } : {};
}

// Method 2: Pokémon TCG API v2 lookup by ID, then Name + Number, then Name + Set
async function lookupViaPokemonTcgApi(card) {
  const id = String(card.Id || "").trim();
  const cleanName = String(card.Name || "").replace(/"/g, "").trim();
  const numNoZero = stripLeadingZeros(card.Number || (id.includes("-") ? id.split("-").pop() : ""));

  if (id && !id.startsWith("jpn_") && !id.startsWith("scn_")) {
    try {
      const r = await fetch(`${TCG_API_BASE}/cards/${encodeURIComponent(id)}?select=images`, {
        headers: getApiHeaders()
      });
      if (r.ok) {
        const j = await r.json();
        const url = j?.data?.images?.large || j?.data?.images?.small;
        if (url) return url;
      }
    } catch (_) {}
  }

  if (cleanName && numNoZero) {
    try {
      const q = encodeURIComponent(`name:"${cleanName}" number:${numNoZero}`);
      const r = await fetch(`${TCG_API_BASE}/cards?q=${q}&select=number,images&pageSize=8`, {
        headers: getApiHeaders()
      });
      if (r.ok) {
        const j = await r.json();
        const list = Array.isArray(j?.data) ? j.data : [];
        const match = list.find(c => stripLeadingZeros(c.number) === numNoZero) || list[0];
        const url = match?.images?.large || match?.images?.small;
        if (url) return url;
      }
    } catch (_) {}
  }

  if (cleanName) {
    try {
      const q = encodeURIComponent(`name:"${cleanName}"`);
      const r = await fetch(`${TCG_API_BASE}/cards?q=${q}&select=set,images&pageSize=10`, {
        headers: getApiHeaders()
      });
      if (r.ok) {
        const j = await r.json();
        const list = Array.isArray(j?.data) ? j.data : [];
        const targetSet = normalizeAlphaNum(card.Set);
        const match =
          list.find(c => normalizeAlphaNum(c?.set?.name) === targetSet) || list[0];
        const url = match?.images?.large || match?.images?.small;
        if (url) return url;
      }
    } catch (_) {}
  }

  return null;
}

// Resolve every unique card in the CSV using all lookup methods and cache results
async function resolveAllCards(cardList) {
  const uniqueEntries = new Map();
  for (const c of cardList) {
    const key = `${c.Id}|${c.Name}|${c.Number}|${c.Set}`;
    if (!resolvedCache[key] && !uniqueEntries.has(key)) {
      uniqueEntries.set(key, c);
    }
  }

  const queue = [...uniqueEntries.entries()];
  const concurrency = 5;
  let pointer = 0;

  async function worker() {
    while (pointer < queue.length) {
      const item = queue[pointer++];
      if (!item) break;
      const [key, card] = item;

      const candidates = buildCandidateUrls(card);
      let chosen = candidates[0] || null;

      if (!chosen) {
        chosen = await lookupViaPokemonTcgApi(card);
      }

      if (chosen) {
        resolvedCache[key] = chosen;
      }
    }
  }

  const workers = Array.from({ length: Math.min(concurrency, queue.length) }, worker);
  await Promise.all(workers);
  saveCache();
}

// Build ordered list of front-image URLs (TCGdex -> Cached/API -> pokemontcg.io -> GitHub species art)
function buildCandidateUrls(card) {
  const urls = [];
  const cacheKey = `${card.Id}|${card.Name}|${card.Number}|${card.Set}`;

  if (resolvedCache[cacheKey]) {
    urls.push(resolvedCache[cacheKey]);
  }

  const rawId = String(card.Id || "").trim();
  const lowerId = rawId.toLowerCase();
  const numNoZero = stripLeadingZeros(card.Number || (rawId.includes("-") ? rawId.split("-").pop() : ""));

  // 1. TCGdex exact ID & set:number match
  const tcgBase = tcgdexById.get(lowerId);
  if (tcgBase) {
    urls.push(`${tcgBase}/high.webp`, `${tcgBase}/high.png`, `${tcgBase}/low.webp`);
  }

  if (rawId.includes("-")) {
    const dashIdx = rawId.lastIndexOf("-");
    const rawSet = rawId.slice(0, dashIdx).trim();
    const rawNum = rawId.slice(dashIdx + 1).trim();
    const altBase = tcgdexBySetNum.get(`${normalizeAlphaNum(rawSet)}:${numNoZero}`);
    if (altBase) {
      urls.push(`${altBase}/high.webp`, `${altBase}/high.png`);
    }

    // 3. Direct pokemontcg.io set & number variations
    if (!rawSet.startsWith("jpn_") && !rawSet.startsWith("scn_")) {
      const setForms = new Set([
        rawSet,
        rawSet.replace(/([a-z]+)(\d+)pt(\d+)/i, "$1$2.$3"),
        rawSet.replace(/([a-z]+)(\d+)\.(\d+)/i, "$1$2pt$3")
      ]);
      const numForms = new Set([rawNum, numNoZero]);

      for (const s of setForms) {
        for (const n of numForms) {
          if (!n) continue;
          urls.push(`https://images.pokemontcg.io/${s}/${n}_hires.png`);
          urls.push(`https://images.pokemontcg.io/${s}/${n}.png`);
        }
      }
    }
  }

  // 4. GitHub species artwork fallback (PokeAPI sprites + HybridShivam/Pokemon)
  const speciesSlug = extractBaseSpeciesName(card.Name);
  const dexNum = pokeApiNameToId.get(speciesSlug);
  if (dexNum) {
    const padded4 = String(dexNum).padStart(4, "0");
    urls.push(`${POKEAPI_ART_RAW_BASE}/${dexNum}.png`);
    urls.push(`${HYBRID_RAW_BASE}/${padded4}.png`);
  }

  return [...new Set(urls)];
}

function createFrontArtElement(card, highPriority = false) {
  const candidates = buildCandidateUrls(card);
  let attempt = 0;

  const img = document.createElement("img");
  img.alt = `${card.Name} front display (${card.Variant || "Normal"})`;
  img.loading = highPriority ? "eager" : "lazy";
  img.decoding = "async";
  img.referrerPolicy = "no-referrer";

  function renderFrontCardDisplay() {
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

  img.onerror = async () => {
    attempt += 1;
    if (attempt < candidates.length) {
      img.src = candidates[attempt];
      return;
    }

    // Last-chance live Pokémon TCG API v2 lookup if not yet cached
    const cacheKey = `${card.Id}|${card.Name}|${card.Number}|${card.Set}`;
    if (!resolvedCache[cacheKey]) {
      const apiUrl = await lookupViaPokemonTcgApi(card);
      if (apiUrl) {
        resolvedCache[cacheKey] = apiUrl;
        saveCache();
        img.onerror = renderFrontCardDisplay;
        img.src = apiUrl;
        return;
      }
    }

    renderFrontCardDisplay();
  };

  if (candidates.length > 0) {
    img.src = candidates[0];
  } else {
    setTimeout(renderFrontCardDisplay, 0);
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
    const [response] = await Promise.all([
      fetch(`${CSV_PATH}?t=${Date.now()}`, { cache: "no-store" }),
      loadExternalCatalogs()
    ]);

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

    await resolveAllCards(cards);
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