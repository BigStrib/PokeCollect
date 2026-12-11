// ==========================================
// 1. SUPABASE CONFIGURATION
// ==========================================
const SUPABASE_URL = "YOUR_SUPABASE_URL";
const SUPABASE_ANON_KEY = "YOUR_SUPABASE_ANON_KEY";

const useSupabase = SUPABASE_URL.startsWith("http") && SUPABASE_ANON_KEY.length > 20;
const sb = useSupabase ? window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY) : null;

// ==========================================
// 2. BINDER CONSTANTS & STATE
// ==========================================
const SLOTS_PER_PAGE = 16; // 4x4 Binder Layout
let allPokemon = [];
let caughtIds = new Set();
let currentView = "all"; // "all" | "missing" | "caught"
let currentPage = 1;
let searchQuery = "";
let pendingAction = null; // Stores { pokemon, willBeCaught } while modal is open

// Free inline Pokéball SVG icon
const POKEBALL_SVG = `
  <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
    <circle cx="12" cy="12" r="10" fill="none" stroke="currentColor" stroke-width="2.2"/>
    <path d="M2.5 12h6.2m6.6 0h6.2" stroke="currentColor" stroke-width="2.2"/>
    <circle cx="12" cy="12" r="3.2" fill="currentColor"/>
  </svg>
`;

// ==========================================
// 3. CALCULATE PHYSICAL BINDER PAGE & SLOT
// ==========================================
function getBinderLocation(dexId) {
  const page = Math.ceil(dexId / SLOTS_PER_PAGE);
  const slot = ((dexId - 1) % SLOTS_PER_PAGE) + 1;
  return { page, slot };
}

// ==========================================
// 4. INITIALIZATION
// ==========================================
async function init() {
  const syncEl = document.getElementById("syncStatus");

  try {
    const res = await fetch("pokemon.json");
    allPokemon = await res.json();
  } catch (err) {
    const emptyEl = document.getElementById("emptyState");
    emptyEl.hidden = false;
    emptyEl.textContent = "Failed to load pokemon.json. Ensure it sits beside index.html.";
    return;
  }

  if (useSupabase) {
    const { data, error } = await sb.from("caught_pokemon").select("id");
    if (!error && data) {
      caughtIds = new Set(data.map(row => row.id));
      syncEl.textContent = "Supabase Connected";
    } else {
      console.error(error);
      syncEl.textContent = "Local Backup Mode";
      loadLocalStorage();
    }
  } else {
    syncEl.textContent = "Local Storage Mode";
    loadLocalStorage();
  }

  bindEvents();
  updateStats();
  renderBinder();
}

function loadLocalStorage() {
  const saved = JSON.parse(localStorage.getItem("dex_caught_ids") || "[]");
  caughtIds = new Set(saved);
}

function saveLocalStorage() {
  localStorage.setItem("dex_caught_ids", JSON.stringify([...caughtIds]));
}

// ==========================================
// 5. CONFIRMATION MODAL WORKFLOW
// ==========================================
function openConfirmModal(pokemon) {
  const isCaught = caughtIds.has(pokemon.id);
  const willBeCaught = !isCaught;
  const { page, slot } = getBinderLocation(pokemon.id);

  pendingAction = { pokemon, willBeCaught };

  document.getElementById("modalSprite").src = pokemon.image;
  document.getElementById("modalSprite").alt = pokemon.name;
  document.getElementById("modalDex").textContent = `#${String(pokemon.id).padStart(4, "0")}`;
  document.getElementById("modalName").textContent = pokemon.name;
  document.getElementById("modalLocation").textContent = `Binder Page ${page} • Slot ${slot}`;

  const titleEl = document.getElementById("modalTitle");
  const msgEl = document.getElementById("modalMessage");
  const confirmBtn = document.getElementById("confirmModalBtn");

  if (willBeCaught) {
    titleEl.textContent = "Add Card to Caught Collection?";
    msgEl.textContent = `Confirm that you have placed ${pokemon.name} into Page ${page}, Slot ${slot} of your binder.`;
    confirmBtn.textContent = "Yes, Mark Caught";
    confirmBtn.classList.remove("danger");
  } else {
    titleEl.textContent = "Remove Card from Caught Collection?";
    msgEl.textContent = `Are you sure you want to remove ${pokemon.name} (Page ${page}, Slot ${slot}) from your caught list?`;
    confirmBtn.textContent = "Yes, Remove Card";
    confirmBtn.classList.add("danger");
  }

  document.getElementById("confirmModal").hidden = false;
}

function closeConfirmModal() {
  document.getElementById("confirmModal").hidden = true;
  pendingAction = null;
}

async function executePendingAction() {
  if (!pendingAction) return;

  const { pokemon, willBeCaught } = pendingAction;
  closeConfirmModal();

  if (willBeCaught) {
    caughtIds.add(pokemon.id);
  } else {
    caughtIds.delete(pokemon.id);
  }

  updateStats();
  renderBinder();

  const syncEl = document.getElementById("syncStatus");
  if (useSupabase) {
    syncEl.textContent = "Syncing...";
    if (willBeCaught) {
      const { error } = await sb
        .from("caught_pokemon")
        .upsert({ id: pokemon.id, name: pokemon.name });
      syncEl.textContent = error ? "Sync Error" : "Supabase Connected";
    } else {
      const { error } = await sb
        .from("caught_pokemon")
        .delete()
        .eq("id", pokemon.id);
      syncEl.textContent = error ? "Sync Error" : "Supabase Connected";
    }
  } else {
    saveLocalStorage();
  }
}

// ==========================================
// 6. FILTERING & 4x4 BINDER RENDERING
// ==========================================
function getFilteredPokemon() {
  const q = searchQuery.toLowerCase().trim().replace(/^#/, "");

  return allPokemon.filter(p => {
    const isCaught = caughtIds.has(p.id);

    // Search overrides view filtering or respects current tab while always showing status
    if (q) {
      const matchesName = p.name.toLowerCase().includes(q);
      const matchesId = String(p.id) === q || String(p.id).padStart(4, "0") === q;
      return matchesName || matchesId;
    }

    if (currentView === "missing" && isCaught) return false;
    if (currentView === "caught" && !isCaught) return false;
    return true;
  });
}

function renderBinder() {
  const filtered = getFilteredPokemon();
  const totalPages = Math.max(1, Math.ceil(filtered.length / SLOTS_PER_PAGE));
  if (currentPage > totalPages) currentPage = totalPages;

  const startIdx = (currentPage - 1) * SLOTS_PER_PAGE;
  const pageItems = filtered.slice(startIdx, startIdx + SLOTS_PER_PAGE);

  const gridEl = document.getElementById("binderGrid");
  const emptyEl = document.getElementById("emptyState");
  gridEl.innerHTML = "";

  // Update binder header details
  const pageTitleEl = document.getElementById("binderPageTitle");
  const pageRangeEl = document.getElementById("binderPageRange");

  if (searchQuery.trim()) {
    pageTitleEl.textContent = `Search Results (${filtered.length} found)`;
    pageRangeEl.textContent = "Showing physical binder Page & Slot for each match";
  } else if (currentView === "all") {
    const firstDex = startIdx + 1;
    const lastDex = Math.min(startIdx + SLOTS_PER_PAGE, allPokemon.length);
    pageTitleEl.textContent = `Binder Page ${currentPage}`;
    pageRangeEl.textContent = `Dex #${String(firstDex).padStart(4, "0")} – #${String(lastDex).padStart(4, "0")}`;
  } else {
    pageTitleEl.textContent = currentView === "caught" ? `Caught Collection • Page ${currentPage}` : `Needed Cards • Page ${currentPage}`;
    pageRangeEl.textContent = `${filtered.length} Pokémon in this view`;
  }

  if (pageItems.length === 0) {
    emptyEl.hidden = false;
    emptyEl.textContent = searchQuery.trim()
      ? `No Pokémon matched "${searchQuery}".`
      : currentView === "caught"
      ? "You haven't marked any Pokémon as caught yet."
      : "Every Pokémon is caught!";
  } else {
    emptyEl.hidden = true;
  }

  pageItems.forEach(pokemon => {
    const isCaught = caughtIds.has(pokemon.id);
    const { page, slot } = getBinderLocation(pokemon.id);

    const card = document.createElement("article");
    card.className = `tcg-card ${isCaught ? "is-caught" : ""}`;

    card.innerHTML = `
      <div class="card-top-bar">
        <span class="dex-tag">#${String(pokemon.id).padStart(4, "0")}</span>
        <span class="slot-tag">P${page} • S${slot}</span>
      </div>

      <div class="card-art-box">
        ${isCaught ? `<div class="pokeball-badge" title="Caught">${POKEBALL_SVG}</div>` : ""}
        <img src="${pokemon.image}" alt="${pokemon.name}" loading="lazy" />
        ${isCaught ? `<span class="caught-ribbon">CAUGHT</span>` : ""}
      </div>

      <div class="card-footer">
        <div class="card-name" title="${pokemon.name}">${pokemon.name}</div>
        <button class="card-action-btn" type="button">
          ${isCaught ? `${POKEBALL_SVG} Caught` : `+ Mark Caught`}
        </button>
      </div>
    `;

    card.querySelector(".card-action-btn").addEventListener("click", () => {
      openConfirmModal(pokemon);
    });

    gridEl.appendChild(card);
  });

  // Update pagination controls
  document.getElementById("pageIndicator").textContent = `Page ${currentPage} of ${totalPages}`;
  document.getElementById("pageJumpInput").max = totalPages;
  document.getElementById("pageJumpInput").value = currentPage;
  document.getElementById("totalPagesLabel").textContent = `/ ${totalPages}`;

  document.getElementById("firstPageBtn").disabled = currentPage <= 1;
  document.getElementById("prevPageBtn").disabled = currentPage <= 1;
  document.getElementById("nextPageBtn").disabled = currentPage >= totalPages;
  document.getElementById("lastPageBtn").disabled = currentPage >= totalPages;
}

function updateStats() {
  const total = allPokemon.length;
  const caught = caughtIds.size;
  const missing = total - caught;
  const pct = total > 0 ? ((caught / total) * 100).toFixed(1) : 0;

  document.getElementById("progressText").textContent = `${caught.toLocaleString()} / ${total.toLocaleString()} (${pct}%)`;
  document.getElementById("progressFill").style.width = `${pct}%`;

  document.getElementById("countAll").textContent = total;
  document.getElementById("countMissing").textContent = missing;
  document.getElementById("countCaught").textContent = caught;
}

// ==========================================
// 7. EVENT LISTENERS
// ==========================================
function bindEvents() {
  document.querySelectorAll(".tab-btn").forEach(btn => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".tab-btn").forEach(b => b.classList.remove("active"));
      btn.classList.add("active");
      currentView = btn.dataset.view;
      currentPage = 1;
      renderBinder();
    });
  });

  document.getElementById("searchInput").addEventListener("input", e => {
    searchQuery = e.target.value;
    currentPage = 1;
    renderBinder();
  });

  document.getElementById("pageJumpInput").addEventListener("change", e => {
    const target = parseInt(e.target.value, 10);
    if (!isNaN(target) && target >= 1) {
      currentPage = target;
      renderBinder();
    }
  });

  document.getElementById("firstPageBtn").addEventListener("click", () => { currentPage = 1; renderBinder(); });
  document.getElementById("prevPageBtn").addEventListener("click", () => { currentPage--; renderBinder(); });
  document.getElementById("nextPageBtn").addEventListener("click", () => { currentPage++; renderBinder(); });
  document.getElementById("lastPageBtn").addEventListener("click", () => {
    const filtered = getFilteredPokemon();
    currentPage = Math.max(1, Math.ceil(filtered.length / SLOTS_PER_PAGE));
    renderBinder();
  });

  // Modal controls
  document.getElementById("confirmModalBtn").addEventListener("click", executePendingAction);
  document.getElementById("cancelModalBtn").addEventListener("click", closeConfirmModal);
  document.getElementById("closeModalBtn").addEventListener("click", closeConfirmModal);
  document.getElementById("confirmModal").addEventListener("click", e => {
    if (e.target.id === "confirmModal") closeConfirmModal();
  });
}

init();