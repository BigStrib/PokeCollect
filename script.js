const CSV_PATH = "./dex-collection.csv";

let cards = [];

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

function getImageCandidates(id) {
  if (!id || !id.includes("-")) return [];
  const dashIdx = id.lastIndexOf("-");
  const setCode = id.slice(0, dashIdx);
  const cardNum = id.slice(dashIdx + 1);

  return [
    `https://images.pokemontcg.io/${setCode}/${cardNum}_hires.png`,
    `https://images.pokemontcg.io/${setCode}/${cardNum}.png`
  ];
}

function createArtElement(card, highPriority = false) {
  const candidates = getImageCandidates(card.Id);
  let idx = 0;

  const img = document.createElement("img");
  img.alt = `${card.Name} (${card.Variant || "Normal"})`;
  img.loading = highPriority ? "eager" : "lazy";

  function renderFallback() {
    const fallback = document.createElement("div");
    fallback.className = "art-fallback";
    fallback.innerHTML = `
      <div class="fb-name">${escapeHtml(card.Name)}</div>
      <div class="fb-set">${escapeHtml(card.Set)} &bull; ${escapeHtml(card.Number)}</div>
      <div class="fb-id">${escapeHtml(card.Id)}</div>
    `;
    img.replaceWith(fallback);
  }

  img.onerror = () => {
    idx += 1;
    if (idx < candidates.length) {
      img.src = candidates[idx];
    } else {
      renderFallback();
    }
  };

  if (candidates.length > 0) {
    img.src = candidates[0];
  } else {
    setTimeout(renderFallback, 0);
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
  modalArtWrap.appendChild(createArtElement(card, true));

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
    artFrame.appendChild(createArtElement(card, false));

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
  } catch (err) {
    grid.innerHTML = "";
    countBadge.innerHTML = `<strong>0</strong> cards`;
    statusBox.hidden = false;
    statusBox.innerHTML = `
      <h2>Unable to Read <code>dex-collection.csv</code></h2>
      <p>Make sure <code>dex-collection.csv</code> is in the same folder as <code>index.html</code> and served over HTTP/HTTPS (GitHub Pages, Cloudflare Pages, or a local dev server).</p>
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