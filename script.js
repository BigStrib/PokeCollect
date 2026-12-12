/* ==========================================================================
   1. Configuration & State
   ========================================================================== */
const TOTAL_POKEMON = 1025;
const POCKETS_PER_PAGE = 16;
const TOTAL_BINDER_PAGES = Math.ceil(TOTAL_POKEMON / POCKETS_PER_PAGE); // 65
const POKEMON_JSON_URL = "pokemon.json";

const config = window.SUPABASE_CONFIG || {};
const USERNAME_DOMAIN = config.USERNAME_EMAIL_DOMAIN || "binder.local";

if (!window.supabase || !config.SUPABASE_URL || !config.SUPABASE_PUBLISHABLE_KEY) {
  console.warn("Supabase config missing. Check supabase-config.js and the @supabase/supabase-js v2 CDN script.");
}

const supabaseClient =
  window.supabase && config.SUPABASE_URL && config.SUPABASE_PUBLISHABLE_KEY
    ? window.supabase.createClient(config.SUPABASE_URL, config.SUPABASE_PUBLISHABLE_KEY)
    : null;

const state = {
  catalog: [],              // Array of { id, name, slug, image, collected }
  collectedSet: new Set(),  // O(1) lookup of collected pokemon_id integers
  user: null,               // Current Supabase Auth user object or null
  activeView: "list",       // "list" | "binder"
  searchQuery: "",          // Live search string
  statusFilter: "all",      // "all" | "collected" | "missing"
  currentBinderPage: 1,     // 1..65
  isSyncing: false,
  hasSyncError: false
};

/* ==========================================================================
   2. DOM References
   ========================================================================== */
const dom = {
  syncIndicator: document.getElementById("sync-indicator"),
  usernameDisplay: document.getElementById("username-display"),
  openAuthBtn: document.getElementById("open-auth-btn"),
  signOutBtn: document.getElementById("sign-out-btn"),
  readonlyBanner: document.getElementById("readonly-banner"),
  bannerSigninBtn: document.getElementById("banner-signin-btn"),

  progressText: document.getElementById("progress-text"),
  progressFill: document.getElementById("progress-fill"),
  progressBarContainer: document.getElementById("progress-bar-container"),

  exportJsonBtn: document.getElementById("export-json-btn"),
  importJsonInput: document.getElementById("import-json-input"),

  tabListView: document.getElementById("tab-list-view"),
  tabBinderView: document.getElementById("tab-binder-view"),
  viewList: document.getElementById("view-list"),
  viewBinder: document.getElementById("view-binder"),
  listFilters: document.getElementById("list-filters"),

  searchInput: document.getElementById("search-input"),
  statusPills: document.querySelectorAll(".pill-btn"),
  resultsCount: document.getElementById("results-count"),
  pokemonGrid: document.getElementById("pokemon-grid"),

  prevPageBtn: document.getElementById("prev-page-btn"),
  nextPageBtn: document.getElementById("next-page-btn"),
  pageSelect: document.getElementById("page-select"),
  binderGrid: document.getElementById("binder-grid"),

  authModal: document.getElementById("auth-modal"),
  closeAuthBtn: document.getElementById("close-auth-btn"),
  authForm: document.getElementById("auth-form"),
  authUsername: document.getElementById("auth-username"),
  authPassword: document.getElementById("auth-password"),
  authFeedback: document.getElementById("auth-feedback"),
  authSubmitBtn: document.getElementById("auth-submit-btn"),

  toastContainer: document.getElementById("toast-container")
};

/* ==========================================================================
   3. Core Binder Math Engine (4x4 Grid Logic)
   ========================================================================== */
/**
 * Calculates physical 16-pocket 4x4 binder placement for Pokédex IDs 1..1025.
 * Page 65 holds #1025 Pecharunt at Row 1, Slot 1.
 */
function getBinderPlacement(id) {
  const page = Math.ceil(id / POCKETS_PER_PAGE);
  const row = ((Math.ceil(id / 4) - 1) % 4) + 1;
  const slot = ((id - 1) % 4) + 1;
  return {
    page,
    row,
    slot,
    label: `Page ${page} • Row ${row} • Slot ${slot}`,
    shortLabel: `P${page} | R${row}-C${slot}`
  };
}

function formatDexNumber(id) {
  return `#${String(id).padStart(4, "0")}`;
}

function getSpriteSrc(id) {
  return `icons/${Number(id)}.png`;
}

function createSpriteElement(id, altText, className, size) {
  const img = document.createElement("img");
  img.className = className;
  img.src = getSpriteSrc(id);
  img.alt = altText;
  img.loading = "lazy";
  img.width = size;
  img.height = size;
  img.addEventListener(
    "error",
    () => {
      img.style.visibility = "hidden";
    },
    { once: true }
  );
  return img;
}

function usernameToAuthEmail(rawUsername) {
  const cleaned = rawUsername.trim().toLowerCase();
  if (cleaned.includes("@")) {
    return cleaned;
  }
  return `${cleaned}@${USERNAME_DOMAIN}`;
}

function authEmailToUsername(email) {
  if (!email) return "";
  const suffix = `@${USERNAME_DOMAIN}`.toLowerCase();
  return email.toLowerCase().endsWith(suffix)
    ? email.slice(0, email.length - suffix.length)
    : email;
}

/* ==========================================================================
   4. UI Feedback & Sync Status
   ========================================================================== */
function showToast(message, type = "info") {
  const toast = document.createElement("div");
  toast.className = `toast ${type === "error" ? "toast--error" : ""}`;
  toast.textContent = message;
  dom.toastContainer.appendChild(toast);

  setTimeout(() => {
    toast.style.opacity = "0";
    toast.style.transition = "opacity 0.25s ease";
    setTimeout(() => toast.remove(), 260);
  }, 3400);
}

function setSyncState({ syncing = false, error = false }) {
  state.isSyncing = syncing;
  state.hasSyncError = error;

  dom.syncIndicator.className = "sync-badge";

  if (!state.user) {
    dom.syncIndicator.classList.add("sync-badge--idle");
    dom.syncIndicator.textContent = "Read-Only";
    return;
  }

  if (error) {
    dom.syncIndicator.classList.add("sync-badge--error");
    dom.syncIndicator.textContent = "Sync Error";
    return;
  }

  if (syncing) {
    dom.syncIndicator.classList.add("sync-badge--syncing");
    dom.syncIndicator.textContent = "Syncing...";
    return;
  }

  dom.syncIndicator.classList.add("sync-badge--saved");
  dom.syncIndicator.textContent = "Saved";
}

function updateAuthUI() {
  const isAuthenticated = Boolean(state.user);

  dom.readonlyBanner.classList.toggle("hidden", isAuthenticated);
  dom.openAuthBtn.classList.toggle("hidden", isAuthenticated);
  dom.signOutBtn.classList.toggle("hidden", !isAuthenticated);
  dom.usernameDisplay.classList.toggle("hidden", !isAuthenticated);

  if (isAuthenticated) {
    dom.usernameDisplay.textContent = authEmailToUsername(state.user.email);
  } else {
    dom.usernameDisplay.textContent = "";
  }

  setSyncState({ syncing: state.isSyncing, error: state.hasSyncError });
}

function updateProgressUI() {
  const collectedCount = state.collectedSet.size;
  const totalCount = state.catalog.length || TOTAL_POKEMON;
  const pct = ((collectedCount / totalCount) * 100).toFixed(1);

  dom.progressText.textContent = `${collectedCount.toLocaleString()} / ${totalCount.toLocaleString()} Collected — ${pct}%`;
  dom.progressFill.style.width = `${Math.min(100, (collectedCount / totalCount) * 100)}%`;
  dom.progressBarContainer.setAttribute("aria-valuenow", String(collectedCount));
}

/* ==========================================================================
   5. Static Catalog & Supabase Data Hydration
   ========================================================================== */
async function loadCatalog() {
  const response = await fetch(POKEMON_JSON_URL, { cache: "no-store" });
  if (!response.ok) {
    throw new Error(`Failed to fetch ${POKEMON_JSON_URL} (${response.status})`);
  }
  const rawData = await response.json();
  if (!Array.isArray(rawData)) {
    throw new Error("pokemon.json must be an array of Pokémon objects.");
  }

  state.catalog = rawData.map((entry) => {
    const id = Number(entry.id);
    return {
      id,
      name: String(entry.name || `Pokemon #${id}`),
      slug: entry.slug ? String(entry.slug) : "",
      image: getSpriteSrc(id),
      collected: false
    };
  });

  applyCollectedSetToCatalog();
}

function applyCollectedSetToCatalog() {
  for (const item of state.catalog) {
    item.collected = state.collectedSet.has(item.id);
  }
}

async function hydrateUserCollection(userId) {
  if (!supabaseClient || !userId) {
    state.collectedSet = new Set();
    applyCollectedSetToCatalog();
    updateProgressUI();
    renderCurrentView();
    return;
  }

  setSyncState({ syncing: true, error: false });

  const { data, error } = await supabaseClient
    .from("user_collections")
    .select("pokemon_id")
    .eq("user_id", userId);

  if (error) {
    console.error("Error loading user_collections:", error);
    setSyncState({ syncing: false, error: true });
    showToast("Could not load collection from cloud.", "error");
    return;
  }

  state.collectedSet = new Set((data || []).map((row) => Number(row.pokemon_id)));
  applyCollectedSetToCatalog();
  setSyncState({ syncing: false, error: false });
  updateProgressUI();
  renderCurrentView();
}

/* ==========================================================================
   6. Optimistic UI Toggling & Supabase Persistence
   ========================================================================== */
async function toggleCollected(pokemonId) {
  const numericId = Number(pokemonId);
  const item = state.catalog.find((p) => p.id === numericId);
  if (!item) return;

  if (!state.user) {
    showToast("Sign in first to save changes to your binder.", "error");
    openAuthModal();
    return;
  }

  if (!supabaseClient) {
    showToast("Supabase client is not configured.", "error");
    return;
  }

  const previousState = item.collected;
  const nextState = !previousState;

  // 1. Optimistic UI update
  item.collected = nextState;
  if (nextState) {
    state.collectedSet.add(numericId);
  } else {
    state.collectedSet.delete(numericId);
  }
  updateProgressUI();
  renderCurrentView();
  setSyncState({ syncing: true, error: false });

  // 2. Persist to Supabase
  let dbError = null;

  if (nextState) {
    const { error } = await supabaseClient
      .from("user_collections")
      .upsert(
        { user_id: state.user.id, pokemon_id: numericId },
        { onConflict: "user_id,pokemon_id" }
      );
    dbError = error;
  } else {
    const { error } = await supabaseClient
      .from("user_collections")
      .delete()
      .match({ user_id: state.user.id, pokemon_id: numericId });
    dbError = error;
  }

  // 3. Rollback on failure
  if (dbError) {
    console.error("Supabase toggle error:", dbError);
    item.collected = previousState;
    if (previousState) {
      state.collectedSet.add(numericId);
    } else {
      state.collectedSet.delete(numericId);
    }
    updateProgressUI();
    renderCurrentView();
    setSyncState({ syncing: false, error: true });
    showToast(`Failed to save #${numericId} (${item.name}). Reverted change.`, "error");
    return;
  }

  setSyncState({ syncing: false, error: false });
}

/* ==========================================================================
   7. Rendering: View A (List/Grid) & View B (4x4 Binder Simulator)
   ========================================================================== */
function getFilteredCatalog() {
  const query = state.searchQuery.trim().toLowerCase();
  const normalizedIdQuery = query.startsWith("#") ? query.slice(1) : query;

  return state.catalog.filter((item) => {
    if (state.statusFilter === "collected" && !item.collected) return false;
    if (state.statusFilter === "missing" && item.collected) return false;

    if (!query) return true;

    const idMatches = String(item.id).includes(normalizedIdQuery);
    const paddedMatches = formatDexNumber(item.id).toLowerCase().includes(query);
    const nameMatches = item.name.toLowerCase().includes(query);
    const slugMatches = item.slug && item.slug.toLowerCase().includes(query);

    return idMatches || paddedMatches || nameMatches || slugMatches;
  });
}

function renderListView() {
  const matches = getFilteredCatalog();
  dom.resultsCount.textContent = `Showing ${matches.length.toLocaleString()} of ${state.catalog.length.toLocaleString()} Pokémon`;

  const fragment = document.createDocumentFragment();

  for (const item of matches) {
    const placement = getBinderPlacement(item.id);
    const card = document.createElement("article");
    card.className = `poke-card ${item.collected ? "collected" : ""}`;
    card.dataset.id = String(item.id);

    const topRow = document.createElement("div");
    topRow.className = "poke-card__top";

    const dexSpan = document.createElement("span");
    dexSpan.className = "dex-number";
    dexSpan.textContent = formatDexNumber(item.id);

    const badgeSpan = document.createElement("span");
    badgeSpan.className = "binder-badge";
    badgeSpan.title = placement.label;
    badgeSpan.textContent = placement.label;

    topRow.append(dexSpan, badgeSpan);

    const body = document.createElement("div");
    body.className = "poke-card__body";

    const img = createSpriteElement(item.id, item.name, "poke-sprite", 64);

    const nameEl = document.createElement("div");
    nameEl.className = "poke-name";
    nameEl.textContent = item.name;

    body.append(img, nameEl);

    const toggleBtn = document.createElement("button");
    toggleBtn.type = "button";
    toggleBtn.className = "toggle-collected-btn";
    toggleBtn.setAttribute("aria-pressed", String(item.collected));
    toggleBtn.textContent = item.collected ? "✓ Collected" : "Mark Collected";
    toggleBtn.addEventListener("click", () => toggleCollected(item.id));

    card.append(topRow, body, toggleBtn);
    fragment.appendChild(card);
  }

  dom.pokemonGrid.replaceChildren(fragment);
}

function renderBinderPage(pageNum = state.currentBinderPage) {
  const clampedPage = Math.max(1, Math.min(TOTAL_BINDER_PAGES, Number(pageNum) || 1));
  state.currentBinderPage = clampedPage;
  dom.pageSelect.value = String(clampedPage);
  dom.prevPageBtn.disabled = clampedPage <= 1;
  dom.nextPageBtn.disabled = clampedPage >= TOTAL_BINDER_PAGES;

  const startId = (clampedPage - 1) * POCKETS_PER_PAGE + 1;
  const fragment = document.createDocumentFragment();

  for (let offset = 0; offset < POCKETS_PER_PAGE; offset++) {
    const slotId = startId + offset;
    const item = state.catalog.find((p) => p.id === slotId);

    if (!item) {
      const emptyPocket = document.createElement("div");
      emptyPocket.className = "binder-pocket binder-pocket--empty";
      emptyPocket.textContent = "Empty Slot";
      fragment.appendChild(emptyPocket);
      continue;
    }

    const placement = getBinderPlacement(item.id);
    const pocket = document.createElement("button");
    pocket.type = "button";
    pocket.className = `binder-pocket ${item.collected ? "collected" : ""}`;
    pocket.setAttribute("aria-pressed", String(item.collected));
    pocket.setAttribute(
      "aria-label",
      `${formatDexNumber(item.id)} ${item.name}, ${placement.label}, ${item.collected ? "Collected" : "Missing"}`
    );

    const header = document.createElement("div");
    header.className = "pocket-header";

    const dexText = document.createElement("span");
    dexText.textContent = `${formatDexNumber(item.id)} · R${placement.row}-S${placement.slot}`;

    const checkCircle = document.createElement("span");
    checkCircle.className = "pocket-check";
    checkCircle.textContent = item.collected ? "✓" : "";

    header.append(dexText, checkCircle);

    const img = createSpriteElement(item.id, item.name, "pocket-sprite", 58);

    const nameEl = document.createElement("span");
    nameEl.className = "pocket-name";
    nameEl.textContent = item.name;

    pocket.append(header, img, nameEl);
    pocket.addEventListener("click", () => toggleCollected(item.id));
    fragment.appendChild(pocket);
  }

  dom.binderGrid.replaceChildren(fragment);
}

function renderCurrentView() {
  if (state.activeView === "binder") {
    renderBinderPage(state.currentBinderPage);
  } else {
    renderListView();
  }
}

function switchView(viewName) {
  state.activeView = viewName;
  const isBinder = viewName === "binder";

  dom.tabListView.classList.toggle("active", !isBinder);
  dom.tabListView.setAttribute("aria-selected", String(!isBinder));

  dom.tabBinderView.classList.toggle("active", isBinder);
  dom.tabBinderView.setAttribute("aria-selected", String(isBinder));

  dom.viewList.classList.toggle("hidden", isBinder);
  dom.viewBinder.classList.toggle("hidden", !isBinder);
  dom.listFilters.classList.toggle("hidden", isBinder);

  renderCurrentView();
}

/* ==========================================================================
   8. JSON Backup Export & Batch Import
   ========================================================================== */
function exportCollectionJson() {
  const payload = state.catalog.map((item) => ({
    id: item.id,
    name: item.name,
    slug: item.slug,
    image: getSpriteSrc(item.id),
    collected: state.collectedSet.has(item.id)
  }));

  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  const dateStr = new Date().toISOString().slice(0, 10);
  link.href = url;
  link.download = `national-dex-binder-${dateStr}.json`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
  showToast("Exported binder backup JSON.");
}

async function handleImportJson(event) {
  const file = event.target.files && event.target.files[0];
  event.target.value = "";
  if (!file) return;

  if (!state.user || !supabaseClient) {
    showToast("Sign in before importing collection data to Supabase.", "error");
    openAuthModal();
    return;
  }

  try {
    const text = await file.text();
    const parsed = JSON.parse(text);
    if (!Array.isArray(parsed)) {
      throw new Error("JSON root must be an array.");
    }

    const collectedIds = parsed
      .filter((entry) => entry && entry.collected === true && Number.isInteger(Number(entry.id)))
      .map((entry) => Number(entry.id))
      .filter((id) => id >= 1 && id <= TOTAL_POKEMON);

    if (collectedIds.length === 0) {
      showToast("No collected: true entries found in JSON file.");
      return;
    }

    setSyncState({ syncing: true, error: false });

    const rows = collectedIds.map((pokemonId) => ({
      user_id: state.user.id,
      pokemon_id: pokemonId
    }));

    const { error } = await supabaseClient
      .from("user_collections")
      .upsert(rows, { onConflict: "user_id,pokemon_id" });

    if (error) {
      throw error;
    }

    for (const id of collectedIds) {
      state.collectedSet.add(id);
    }
    applyCollectedSetToCatalog();
    setSyncState({ syncing: false, error: false });
    updateProgressUI();
    renderCurrentView();
    showToast(`Imported ${collectedIds.length} collected Pokémon.`);
  } catch (err) {
    console.error("JSON import error:", err);
    setSyncState({ syncing: false, error: true });
    showToast(`Import failed: ${err.message || "Invalid JSON"}`, "error");
  }
}

/* ==========================================================================
   9. Authentication Lifecycle (Username + Password)
   ========================================================================== */
function openAuthModal() {
  dom.authFeedback.classList.add("hidden");
  dom.authFeedback.textContent = "";
  dom.authModal.classList.remove("hidden");
  dom.authUsername.focus();
}

function closeAuthModal() {
  dom.authModal.classList.add("hidden");
  dom.authForm.reset();
}

async function handleAuthSubmit(event) {
  event.preventDefault();
  if (!supabaseClient) {
    dom.authFeedback.textContent = "Supabase client is not initialized.";
    dom.authFeedback.classList.remove("hidden");
    return;
  }

  const username = dom.authUsername.value.trim();
  const password = dom.authPassword.value;
  const email = usernameToAuthEmail(username);

  dom.authSubmitBtn.disabled = true;
  dom.authSubmitBtn.textContent = "Signing In...";
  dom.authFeedback.classList.add("hidden");

  const { error } = await supabaseClient.auth.signInWithPassword({
    email,
    password
  });

  dom.authSubmitBtn.disabled = false;
  dom.authSubmitBtn.textContent = "Sign In";

  if (error) {
    dom.authFeedback.textContent = error.message || "Invalid username or password.";
    dom.authFeedback.classList.remove("hidden");
    return;
  }

  closeAuthModal();
  showToast(`Signed in as ${username}.`);
}

async function handleSignOut() {
  if (!supabaseClient) return;
  const { error } = await supabaseClient.auth.signOut();
  if (error) {
    showToast("Error signing out.", "error");
    return;
  }
  showToast("Signed out.");
}

/* ==========================================================================
   10. Initialization & Event Listeners
   ========================================================================== */
function populatePageSelect() {
  const fragment = document.createDocumentFragment();
  for (let p = 1; p <= TOTAL_BINDER_PAGES; p++) {
    const startId = (p - 1) * POCKETS_PER_PAGE + 1;
    const endId = Math.min(TOTAL_POKEMON, p * POCKETS_PER_PAGE);
    const opt = document.createElement("option");
    opt.value = String(p);
    opt.textContent = `Page ${p} (#${String(startId).padStart(4, "0")}–#${String(endId).padStart(4, "0")})`;
    fragment.appendChild(opt);
  }
  dom.pageSelect.replaceChildren(fragment);
}

function bindEvents() {
  dom.tabListView.addEventListener("click", () => switchView("list"));
  dom.tabBinderView.addEventListener("click", () => switchView("binder"));

  dom.searchInput.addEventListener("input", (e) => {
    state.searchQuery = e.target.value;
    renderListView();
  });

  dom.statusPills.forEach((pill) => {
    pill.addEventListener("click", () => {
      state.statusFilter = pill.dataset.filter || "all";
      dom.statusPills.forEach((p) => p.classList.toggle("active", p === pill));
      renderListView();
    });
  });

  dom.prevPageBtn.addEventListener("click", () => {
    if (state.currentBinderPage > 1) {
      renderBinderPage(state.currentBinderPage - 1);
    }
  });

  dom.nextPageBtn.addEventListener("click", () => {
    if (state.currentBinderPage < TOTAL_BINDER_PAGES) {
      renderBinderPage(state.currentBinderPage + 1);
    }
  });

  dom.pageSelect.addEventListener("change", (e) => {
    renderBinderPage(Number(e.target.value));
  });

  dom.openAuthBtn.addEventListener("click", openAuthModal);
  dom.bannerSigninBtn.addEventListener("click", openAuthModal);
  dom.closeAuthBtn.addEventListener("click", closeAuthModal);
  dom.authModal.addEventListener("click", (e) => {
    if (e.target === dom.authModal) closeAuthModal();
  });
  dom.authForm.addEventListener("submit", handleAuthSubmit);
  dom.signOutBtn.addEventListener("click", handleSignOut);

  dom.exportJsonBtn.addEventListener("click", exportCollectionJson);
  dom.importJsonInput.addEventListener("change", handleImportJson);
}

async function initApp() {
  populatePageSelect();
  bindEvents();
  updateAuthUI();

  try {
    await loadCatalog();
    updateProgressUI();
    renderCurrentView();
  } catch (err) {
    console.error(err);
    dom.resultsCount.textContent = "Unable to load pokemon.json. Serve this folder over a local HTTP server.";
    showToast("Failed to load pokemon.json catalog.", "error");
  }

  if (supabaseClient) {
    const { data } = await supabaseClient.auth.getSession();
    state.user = data && data.session ? data.session.user : null;
    updateAuthUI();
    if (state.user) {
      await hydrateUserCollection(state.user.id);
    }

    supabaseClient.auth.onAuthStateChange(async (_event, session) => {
      const nextUser = session ? session.user : null;
      const changed = (state.user && state.user.id) !== (nextUser && nextUser.id);
      state.user = nextUser;
      updateAuthUI();

      if (changed) {
        if (state.user) {
          await hydrateUserCollection(state.user.id);
        } else {
          state.collectedSet = new Set();
          applyCollectedSetToCatalog();
          updateProgressUI();
          renderCurrentView();
        }
      }
    });
  }
}

document.addEventListener("DOMContentLoaded", initApp);