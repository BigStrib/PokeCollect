const TOTAL_POKEMON = 1025;
const SLOTS_PER_PAGE = 16;
const TOTAL_PAGES = Math.ceil(TOTAL_POKEMON / SLOTS_PER_PAGE); // 65
const LOCAL_STORAGE_KEY = "pokedex_binder_caught_v1";

const config = window.SUPABASE_CONFIG || {};
const domainSuffix = config.USERNAME_EMAIL_DOMAIN || "binder.local";
const sb =
  window.supabase && config.SUPABASE_URL && config.SUPABASE_PUBLISHABLE_KEY
    ? window.supabase.createClient(config.SUPABASE_URL, config.SUPABASE_PUBLISHABLE_KEY)
    : null;

const appState = {
  dex: [],
  caughtSet: new Set(),
  page: 1,
  filter: "all", // "all" | "caught" | "uncaught"
  sideBySide: false, // true when viewing all caught/uncaught side-by-side in order
  searchQuery: "",
  session: null,
  activeTarget: null,
  pendingImportIds: null, // Holds imported IDs while waiting for override confirmation
  touchStartX: 0,
  touchStartY: 0
};

const dom = {
  pageMeta: document.getElementById("pageMeta"),
  syncPill: document.getElementById("syncPill"),
  syncLabel: document.getElementById("syncLabel"),
  userChip: document.getElementById("userChip"),
  authBtn: document.getElementById("authBtn"),
  totalCaughtStat: document.getElementById("totalCaughtStat"),
  pageCaughtStat: document.getElementById("pageCaughtStat"),
  completionPct: document.getElementById("completionPct"),
  completionBar: document.getElementById("completionBar"),
  quickSearchInput: document.getElementById("quickSearchInput"),
  clearSearchBtn: document.getElementById("clearSearchBtn"),
  filterAll: document.getElementById("filterAll"),
  filterCaught: document.getElementById("filterCaught"),
  filterUncaught: document.getElementById("filterUncaught"),
  prevBtn: document.getElementById("prevBtn"),
  nextBtn: document.getElementById("nextBtn"),
  pickerCurrentPage: document.getElementById("pickerCurrentPage"),
  pageDropdownBtn: document.getElementById("pageDropdownBtn"),
  pageDropdownMenu: document.getElementById("pageDropdownMenu"),
  pageDropdownList: document.getElementById("pageDropdownList"),
  binderStage: document.getElementById("binderStage"),
  binderGrid: document.getElementById("binderGrid"),
  confirmBackdrop: document.getElementById("confirmBackdrop"),
  confirmImg: document.getElementById("confirmImg"),
  confirmSub: document.getElementById("confirmSub"),
  confirmHeading: document.getElementById("confirmHeading"),
  confirmQuestion: document.getElementById("confirmQuestion"),
  confirmCancelBtn: document.getElementById("confirmCancelBtn"),
  confirmSubmitBtn: document.getElementById("confirmSubmitBtn"),
  authBackdrop: document.getElementById("authBackdrop"),
  authForm: document.getElementById("authForm"),
  authUsername: document.getElementById("authUsername"),
  authPassword: document.getElementById("authPassword"),
  authMessage: document.getElementById("authMessage"),
  authCancelBtn: document.getElementById("authCancelBtn"),
  authSubmitBtn: document.getElementById("authSubmitBtn")
};

function setPill(stateName, label) {
  if (!dom.syncPill || !dom.syncLabel) return;
  dom.syncPill.className = `sync-pill status-${stateName}`;
  dom.syncLabel.textContent = label;
}

function padDex(id) {
  return `#${String(id).padStart(4, "0")}`;
}

function titleCaseName(rawName) {
  if (!rawName) return "";
  return String(rawName)
    .split("-")
    .map((part) => (part ? part[0].toUpperCase() + part.slice(1) : ""))
    .join(" ");
}

function slotCoordinates(id) {
  const page = Math.ceil(id / SLOTS_PER_PAGE);
  const slot = ((id - 1) % SLOTS_PER_PAGE) + 1;
  return { page, slot };
}

function saveCaughtToLocal() {
  try {
    localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify([...appState.caughtSet]));
  } catch (e) {
    console.warn("Could not save to localStorage:", e);
  }
}

function loadCaughtFromLocal() {
  try {
    const raw = localStorage.getItem(LOCAL_STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      for (const id of parsed) {
        const num = Number(id);
        if (num >= 1 && num <= TOTAL_POKEMON) {
          appState.caughtSet.add(num);
        }
      }
    }
  } catch (e) {
    console.warn("Could not read localStorage:", e);
  }
}

function syncAccountHeader() {
  if (appState.session && appState.session.user) {
    const email = appState.session.user.email || "";
    const username = email.endsWith(`@${domainSuffix}`)
      ? email.slice(0, -(domainSuffix.length + 1))
      : email;
    dom.userChip.textContent = username || "Signed In";
    dom.authBtn.textContent = "Sign Out";
    setPill("saved", "Caught Synced");
  } else {
    dom.userChip.textContent = "Guest";
    dom.authBtn.textContent = "Sign In";
    setPill("idle", "Local Mode");
  }
}

/* ==========================================================================
   Export & Import Setup (With Override Confirmation)
   ========================================================================== */

function setupImportExportUI() {
  const cluster = dom.authBtn ? dom.authBtn.parentElement : null;
  if (!cluster) return;

  // Create Export Button if not present
  if (!document.getElementById("exportDataBtn")) {
    const exportBtn = document.createElement("button");
    exportBtn.type = "button";
    exportBtn.id = "exportDataBtn";
    exportBtn.className = "btn btn-surface btn-data";
    exportBtn.textContent = "Export";
    exportBtn.title = "Export caught Pokémon data";
    exportBtn.addEventListener("click", handleExportData);
    cluster.insertBefore(exportBtn, dom.authBtn);
  }

  // Create Import Button & Hidden File Input if not present
  if (!document.getElementById("importDataBtn")) {
    const importBtn = document.createElement("button");
    importBtn.type = "button";
    importBtn.id = "importDataBtn";
    importBtn.className = "btn btn-surface btn-data";
    importBtn.textContent = "Import";
    importBtn.title = "Import caught Pokémon data";

    const fileInput = document.createElement("input");
    fileInput.type = "file";
    fileInput.id = "importFileInput";
    fileInput.accept = ".json,application/json";
    fileInput.className = "hidden";

    importBtn.addEventListener("click", () => {
      fileInput.value = "";
      fileInput.click();
    });

    fileInput.addEventListener("change", handleImportFileSelect);

    cluster.insertBefore(importBtn, dom.authBtn);
    cluster.appendChild(fileInput);
  }
}

function handleExportData() {
  const sortedIds = [...appState.caughtSet].sort((a, b) => a - b);
  const payload = {
    app: "pokedex-binder",
    version: 1,
    exportedAt: new Date().toISOString(),
    totalCaught: sortedIds.length,
    caughtIds: sortedIds
  };

  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  const datePart = new Date().toISOString().slice(0, 10);
  a.href = url;
  a.download = `pokedex-backup-${datePart}.json`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function handleImportFileSelect(e) {
  const file = e.target.files && e.target.files[0];
  if (!file) return;

  const reader = new FileReader();
  reader.onload = (event) => {
    try {
      const parsed = JSON.parse(String(event.target.result || ""));
      const rawList = Array.isArray(parsed)
        ? parsed
        : Array.isArray(parsed.caughtIds)
        ? parsed.caughtIds
        : Array.isArray(parsed.caught)
        ? parsed.caught
        : null;

      if (!rawList) {
        alert("Invalid backup file format. Could not find a list of caught Pokémon IDs.");
        return;
      }

      const validIds = [];
      for (const item of rawList) {
        const id = Number(typeof item === "object" && item !== null ? item.id || item.pokemon_id : item);
        if (Number.isInteger(id) && id >= 1 && id <= TOTAL_POKEMON) {
          validIds.push(id);
        }
      }

      const uniqueIds = [...new Set(validIds)].sort((a, b) => a - b);
      openImportOverrideConfirm(uniqueIds);
    } catch (err) {
      console.error("Import parse error:", err);
      alert("Could not read backup file. Please make sure it is a valid JSON export.");
    }
  };
  reader.readAsText(file);
}

function openImportOverrideConfirm(importedIds) {
  appState.activeTarget = null;
  appState.pendingImportIds = importedIds;

  const previewId = importedIds[0] || 1;
  dom.confirmImg.src = `icons/${previewId}.png`;
  dom.confirmImg.alt = "Import Backup";
  dom.confirmSub.textContent = `Backup File · ${importedIds.length} Caught Pokémon`;
  dom.confirmHeading.textContent = "Override Existing Data?";
  dom.confirmQuestion.textContent =
    `Warning: Importing this file (${importedIds.length} caught Pokémon) will override any existing data. Are you sure you want to continue?`;
  dom.confirmSubmitBtn.textContent = "Override & Import";
  dom.confirmBackdrop.classList.remove("hidden");
}

async function commitImportOverride(importedIds) {
  appState.caughtSet = new Set(importedIds);
  saveCaughtToLocal();
  renderBinder();

  if (sb && appState.session && appState.session.user) {
    const uid = appState.session.user.id;
    setPill("syncing", "Syncing Import...");

    const delRes = await sb.from("user_collections").delete().eq("user_id", uid);
    if (delRes.error) {
      console.error("Supabase clear error during import:", delRes.error);
      setPill("error", "Sync Error");
      return;
    }

    if (importedIds.length > 0) {
      const rows = importedIds.map((pid) => ({ user_id: uid, pokemon_id: pid }));
      const insRes = await sb
        .from("user_collections")
        .upsert(rows, { onConflict: "user_id,pokemon_id" });
      if (insRes.error) {
        console.error("Supabase insert error during import:", insRes.error);
        setPill("error", "Sync Error");
        return;
      }
    }
    setPill("saved", "Caught Synced");
  }
}

/* ==========================================================================
   Data Fetching & Supabase Sync
   ========================================================================== */

async function fetchDexDataset() {
  const resp = await fetch("pokemon.json");
  if (!resp.ok) {
    throw new Error(`Could not load pokemon.json (${resp.status})`);
  }
  const source = await resp.json();
  const entries = [];
  for (let id = 1; id <= TOTAL_POKEMON; id++) {
    const record = Array.isArray(source)
      ? source.find((row) => Number(row.id) === id)
      : source[String(id)];
    entries.push({
      id,
      rawName: record && record.name ? String(record.name) : `pokemon-${id}`,
      displayName: titleCaseName(record && record.name ? record.name : `Pokemon ${id}`),
      sprite: `icons/${id}.png`
    });
  }
  appState.dex = entries;
}

async function loadCaughtFromSupabase() {
  appState.caughtSet.clear();
  if (!sb || !appState.session || !appState.session.user) {
    loadCaughtFromLocal();
    renderBinder();
    return;
  }
  setPill("syncing", "Syncing...");
  const { data, error } = await sb
    .from("user_collections")
    .select("pokemon_id")
    .eq("user_id", appState.session.user.id);
  if (error) {
    console.error("Supabase load error:", error);
    setPill("error", "Sync Error");
    loadCaughtFromLocal();
    renderBinder();
    return;
  }
  for (const row of data || []) {
    appState.caughtSet.add(Number(row.pokemon_id));
  }
  saveCaughtToLocal();
  setPill("saved", "Caught Synced");
  renderBinder();
}

/* ==========================================================================
   Page Dropdown (Includes "Side by Side" Option for Caught & Uncaught)
   ========================================================================== */

function buildPageDropdownOptions() {
  if (!dom.pageDropdownList) return;
  dom.pageDropdownList.innerHTML = "";

  // Show "Side by Side" option ONLY when in Caught or Uncaught tab
  if (appState.filter === "caught" || appState.filter === "uncaught") {
    const isCaughtTab = appState.filter === "caught";
    const totalCount = isCaughtTab
      ? appState.caughtSet.size
      : TOTAL_POKEMON - appState.caughtSet.size;

    const sbsOpt = document.createElement("button");
    sbsOpt.type = "button";
    sbsOpt.role = "option";
    sbsOpt.setAttribute("aria-selected", String(appState.sideBySide));
    sbsOpt.className = `page-option page-option-sbs${appState.sideBySide ? " is-selected" : ""}`;
    sbsOpt.innerHTML = `
      <span class="page-option-main">
        <span class="page-option-num">Side by Side</span>
        <span class="page-option-range">All ${isCaughtTab ? "Caught" : "Uncaught"} in Order</span>
      </span>
      <span class="page-option-caught has-caught">
        ${totalCount} Total
      </span>
    `;
    sbsOpt.addEventListener("click", () => {
      appState.sideBySide = true;
      renderBinder();
      closePageDropdown();
    });
    dom.pageDropdownList.appendChild(sbsOpt);
  }

  // Build Page 1..65 options
  for (let p = 1; p <= TOTAL_PAGES; p++) {
    const startId = (p - 1) * SLOTS_PER_PAGE + 1;
    const endId = Math.min(p * SLOTS_PER_PAGE, TOTAL_POKEMON);
    const slotCount = endId - startId + 1;
    let caughtOnPage = 0;
    for (let id = startId; id <= endId; id++) {
      if (appState.caughtSet.has(id)) caughtOnPage++;
    }

    const isPageSelected = !appState.sideBySide && p === appState.page;
    const opt = document.createElement("button");
    opt.type = "button";
    opt.role = "option";
    opt.setAttribute("aria-selected", String(isPageSelected));
    opt.className = `page-option${isPageSelected ? " is-selected" : ""}`;
    opt.dataset.page = String(p);
    opt.innerHTML = `
      <span class="page-option-main">
        <span class="page-option-num">Page ${p}</span>
        <span class="page-option-range">${padDex(startId)}–${padDex(endId)}</span>
      </span>
      <span class="page-option-caught${caughtOnPage > 0 ? " has-caught" : ""}">
        ${caughtOnPage}/${slotCount} Caught
      </span>
    `;
    opt.addEventListener("click", () => {
      appState.sideBySide = false;
      setPage(p);
      closePageDropdown();
    });
    dom.pageDropdownList.appendChild(opt);
  }
}

function openPageDropdown() {
  buildPageDropdownOptions();
  dom.pageDropdownMenu.classList.remove("hidden");
  dom.pageDropdownBtn.setAttribute("aria-expanded", "true");
  const activeEl = dom.pageDropdownList.querySelector(".page-option.is-selected");
  if (activeEl) {
    activeEl.scrollIntoView({ block: "nearest" });
  }
}

function closePageDropdown() {
  dom.pageDropdownMenu.classList.add("hidden");
  dom.pageDropdownBtn.setAttribute("aria-expanded", "false");
}

function togglePageDropdown() {
  const isOpen = !dom.pageDropdownMenu.classList.contains("hidden");
  if (isOpen) {
    closePageDropdown();
  } else {
    openPageDropdown();
  }
}

/* ==========================================================================
   Catch Confirmation Modal
   ========================================================================== */

function openConfirmSheet(mon) {
  appState.pendingImportIds = null;
  appState.activeTarget = mon;
  const alreadyCaught = appState.caughtSet.has(mon.id);
  const { page, slot } = slotCoordinates(mon.id);
  dom.confirmImg.src = mon.sprite;
  dom.confirmImg.alt = mon.displayName;
  dom.confirmSub.textContent = `${padDex(mon.id)} · Page ${page} · Slot ${slot}`;
  if (alreadyCaught) {
    dom.confirmHeading.textContent = `Uncatch ${mon.displayName}?`;
    dom.confirmQuestion.textContent = `Are you sure you want to unmark ${mon.displayName} as caught?`;
    dom.confirmSubmitBtn.textContent = "Remove Caught";
  } else {
    dom.confirmHeading.textContent = `Catch ${mon.displayName}?`;
    dom.confirmQuestion.textContent = `Are you sure you want to catch ${mon.displayName}?`;
    dom.confirmSubmitBtn.textContent = "Mark Caught";
  }
  dom.confirmBackdrop.classList.remove("hidden");
}

function closeConfirmSheet() {
  appState.activeTarget = null;
  appState.pendingImportIds = null;
  dom.confirmBackdrop.classList.add("hidden");
}

async function commitCaughtToggle(mon) {
  const pid = mon.id;
  const wasCaught = appState.caughtSet.has(pid);
  if (wasCaught) {
    appState.caughtSet.delete(pid);
  } else {
    appState.caughtSet.add(pid);
  }
  saveCaughtToLocal();
  renderBinder();

  if (!sb || !appState.session || !appState.session.user) {
    return;
  }

  const uid = appState.session.user.id;
  setPill("syncing", "Syncing...");
  let err = null;
  if (wasCaught) {
    const res = await sb
      .from("user_collections")
      .delete()
      .eq("user_id", uid)
      .eq("pokemon_id", pid);
    err = res.error;
  } else {
    const res = await sb
      .from("user_collections")
      .upsert(
        { user_id: uid, pokemon_id: pid },
        { onConflict: "user_id,pokemon_id" }
      );
    err = res.error;
  }
  if (err) {
    console.error("Supabase toggle error:", err);
    if (wasCaught) {
      appState.caughtSet.add(pid);
    } else {
      appState.caughtSet.delete(pid);
    }
    saveCaughtToLocal();
    setPill("error", "Sync Error");
    renderBinder();
    return;
  }
  setPill("saved", "Caught Synced");
  renderBinder();
}

/* ==========================================================================
   Binder Rendering (Handles Search, Side-by-Side, and Page Views)
   ========================================================================== */

function createDexCard(mon, isCaught) {
  const card = document.createElement("button");
  card.type = "button";
  card.className = `dex-card${isCaught ? " is-caught" : ""}`;
  card.setAttribute(
    "aria-label",
    `${padDex(mon.id)} ${mon.displayName}, ${isCaught ? "Caught" : "Uncaught"}`
  );
  card.innerHTML = `
    <span class="dex-num">${padDex(mon.id)}</span>
    <img class="dex-sprite" src="${mon.sprite}" alt="${mon.displayName}" loading="lazy" />
    <span class="dex-name">${mon.displayName}</span>
    <span class="dex-tag">${isCaught ? "Caught" : "Uncaught"}</span>
  `;
  card.addEventListener("click", () => openConfirmSheet(mon));
  return card;
}

function renderBinder() {
  const totalCaught = appState.caughtSet.size;
  const pct = ((totalCaught / TOTAL_POKEMON) * 100).toFixed(1);
  dom.totalCaughtStat.textContent = `${totalCaught} / ${TOTAL_POKEMON}`;
  dom.completionPct.textContent = `${pct}%`;
  dom.completionBar.style.width = `${pct}%`;

  if (!dom.pageDropdownMenu.classList.contains("hidden")) {
    buildPageDropdownOptions();
  }

  const q = appState.searchQuery.trim().toLowerCase();
  const cleanNumQuery = q.replace(/^#/, "");
  dom.binderGrid.innerHTML = "";

  // Calculate current page stats
  const pageStart = (appState.page - 1) * SLOTS_PER_PAGE;
  const pageSlice = appState.dex.slice(pageStart, pageStart + SLOTS_PER_PAGE);
  let pageCaught = 0;
  for (const mon of pageSlice) {
    if (appState.caughtSet.has(mon.id)) pageCaught++;
  }
  dom.pageCaughtStat.textContent = `${pageCaught} / ${pageSlice.length}`;

  // 1. GLOBAL SEARCH MODE: Show all matching Pokémon across the entire Pokédex side-by-side
  if (q.length > 0) {
    const matches = appState.dex.filter((mon) => {
      const isCaught = appState.caughtSet.has(mon.id);
      const matchesFilter =
        appState.filter === "all" ||
        (appState.filter === "caught" && isCaught) ||
        (appState.filter === "uncaught" && !isCaught);
      if (!matchesFilter) return false;

      return (
        String(mon.id) === cleanNumQuery ||
        padDex(mon.id).toLowerCase().includes(q) ||
        mon.displayName.toLowerCase().includes(q) ||
        mon.rawName.toLowerCase().includes(q)
      );
    });

    dom.pageMeta.textContent = `Search Results · ${matches.length} Found`;
    dom.pickerCurrentPage.textContent = String(appState.page);
    dom.prevBtn.disabled = true;
    dom.nextBtn.disabled = true;

    if (matches.length === 0) {
      dom.binderGrid.innerHTML = `<div class="empty-grid-msg">No Pokémon found matching "${appState.searchQuery}".</div>`;
      return;
    }

    const frag = document.createDocumentFragment();
    for (const mon of matches) {
      frag.appendChild(createDexCard(mon, appState.caughtSet.has(mon.id)));
    }
    dom.binderGrid.appendChild(frag);
    return;
  }

  // 2. SIDE BY SIDE MODE (For Caught & Uncaught tabs)
  if (appState.sideBySide && (appState.filter === "caught" || appState.filter === "uncaught")) {
    const isCaughtMode = appState.filter === "caught";
    const list = appState.dex.filter((mon) =>
      isCaughtMode ? appState.caughtSet.has(mon.id) : !appState.caughtSet.has(mon.id)
    );

    dom.pageMeta.textContent = `${
      isCaughtMode ? "All Caught" : "All Uncaught"
    } · Side by Side (${list.length})`;
    dom.pickerCurrentPage.textContent = "Side by Side";
    dom.prevBtn.disabled = true;
    dom.nextBtn.disabled = true;

    if (list.length === 0) {
      dom.binderGrid.innerHTML = `<div class="empty-grid-msg">No ${
        isCaughtMode ? "caught" : "uncaught"
      } Pokémon yet.</div>`;
      return;
    }

    const frag = document.createDocumentFragment();
    for (const mon of list) {
      frag.appendChild(createDexCard(mon, isCaughtMode));
    }
    dom.binderGrid.appendChild(frag);
    return;
  }

  // 3. STANDARD PAGE VIEW (All tab, or when a user selects a specific Page in Caught/Uncaught)
  const firstId = pageStart + 1;
  const lastId = Math.min(pageStart + SLOTS_PER_PAGE, TOTAL_POKEMON);
  dom.pageMeta.textContent = `Binder Page ${appState.page} / ${TOTAL_PAGES} · ${padDex(firstId)}–${padDex(lastId)}`;
  dom.pickerCurrentPage.textContent = String(appState.page);
  dom.prevBtn.disabled = appState.page <= 1;
  dom.nextBtn.disabled = appState.page >= TOTAL_PAGES;

  const visibleOnPage = pageSlice.filter((mon) => {
    const isCaught = appState.caughtSet.has(mon.id);
    if (appState.filter === "caught") return isCaught;
    if (appState.filter === "uncaught") return !isCaught;
    return true;
  });

  if (visibleOnPage.length === 0) {
    const modeLabel = appState.filter === "caught" ? "caught" : "uncaught";
    const emptyWrap = document.createElement("div");
    emptyWrap.className = "empty-grid-msg";
    emptyWrap.innerHTML = `
      <span>No ${modeLabel} Pokémon on Page ${appState.page}.</span>
      <button type="button" class="btn btn-surface empty-sbs-btn">View All Side by Side</button>
    `;
    emptyWrap.querySelector(".empty-sbs-btn").addEventListener("click", () => {
      appState.sideBySide = true;
      renderBinder();
    });
    dom.binderGrid.appendChild(emptyWrap);
    return;
  }

  const frag = document.createDocumentFragment();
  for (const mon of visibleOnPage) {
    frag.appendChild(createDexCard(mon, appState.caughtSet.has(mon.id)));
  }
  dom.binderGrid.appendChild(frag);
}

function setPage(targetPage) {
  const safePage = Math.min(Math.max(Number(targetPage) || 1, 1), TOTAL_PAGES);
  appState.page = safePage;
  appState.sideBySide = false;
  renderBinder();
}

function setFilterMode(nextFilter) {
  appState.filter = nextFilter;
  // Automatically enable Side-by-Side order when pressing Caught or Uncaught
  appState.sideBySide = nextFilter === "caught" || nextFilter === "uncaught";
  dom.filterAll.classList.toggle("active", nextFilter === "all");
  dom.filterCaught.classList.toggle("active", nextFilter === "caught");
  dom.filterUncaught.classList.toggle("active", nextFilter === "uncaught");
  renderBinder();
}

function handleSearchInput(rawValue) {
  appState.searchQuery = rawValue;
  dom.clearSearchBtn.classList.toggle("hidden", rawValue.length === 0);
  renderBinder();
}

function openAuthSheet() {
  dom.authMessage.textContent = "";
  dom.authMessage.classList.add("hidden");
  dom.authForm.reset();
  dom.authBackdrop.classList.remove("hidden");
  dom.authUsername.focus();
}

function closeAuthSheet() {
  dom.authBackdrop.classList.add("hidden");
}

function attachListeners() {
  dom.prevBtn.addEventListener("click", () => setPage(appState.page - 1));
  dom.nextBtn.addEventListener("click", () => setPage(appState.page + 1));

  dom.pageDropdownBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    togglePageDropdown();
  });

  document.addEventListener("click", (e) => {
    if (
      !dom.pageDropdownMenu.classList.contains("hidden") &&
      !dom.pageDropdownMenu.contains(e.target) &&
      !dom.pageDropdownBtn.contains(e.target)
    ) {
      closePageDropdown();
    }
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !dom.pageDropdownMenu.classList.contains("hidden")) {
      closePageDropdown();
    }
  });

  dom.filterAll.addEventListener("click", () => setFilterMode("all"));
  dom.filterCaught.addEventListener("click", () => setFilterMode("caught"));
  dom.filterUncaught.addEventListener("click", () => setFilterMode("uncaught"));

  dom.quickSearchInput.addEventListener("input", (e) => handleSearchInput(e.target.value));
  dom.clearSearchBtn.addEventListener("click", () => {
    dom.quickSearchInput.value = "";
    handleSearchInput("");
    dom.quickSearchInput.focus();
  });

  // Mobile swipe navigation across binder grid (only when viewing pages)
  dom.binderStage.addEventListener(
    "touchstart",
    (e) => {
      if (!e.touches || e.touches.length === 0) return;
      appState.touchStartX = e.touches[0].clientX;
      appState.touchStartY = e.touches[0].clientY;
    },
    { passive: true }
  );

  dom.binderStage.addEventListener(
    "touchend",
    (e) => {
      if (appState.sideBySide || appState.searchQuery.trim().length > 0) return;
      if (!e.changedTouches || e.changedTouches.length === 0) return;
      const dx = e.changedTouches[0].clientX - appState.touchStartX;
      const dy = e.changedTouches[0].clientY - appState.touchStartY;
      if (Math.abs(dx) > 55 && Math.abs(dx) > Math.abs(dy) * 1.4) {
        if (dx < 0 && appState.page < TOTAL_PAGES) {
          setPage(appState.page + 1);
        } else if (dx > 0 && appState.page > 1) {
          setPage(appState.page - 1);
        }
      }
    },
    { passive: true }
  );

  dom.confirmCancelBtn.addEventListener("click", closeConfirmSheet);
  dom.confirmBackdrop.addEventListener("click", (e) => {
    if (e.target === dom.confirmBackdrop) closeConfirmSheet();
  });

  dom.confirmSubmitBtn.addEventListener("click", async () => {
    const importList = appState.pendingImportIds;
    const target = appState.activeTarget;
    closeConfirmSheet();

    if (Array.isArray(importList)) {
      await commitImportOverride(importList);
      return;
    }
    if (target) {
      await commitCaughtToggle(target);
    }
  });

  dom.authBtn.addEventListener("click", async () => {
    if (appState.session && sb) {
      await sb.auth.signOut();
      return;
    }
    openAuthSheet();
  });

  dom.authCancelBtn.addEventListener("click", closeAuthSheet);
  dom.authBackdrop.addEventListener("click", (e) => {
    if (e.target === dom.authBackdrop) closeAuthSheet();
  });

  dom.authForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!sb) {
      dom.authMessage.textContent = "Supabase configuration is missing.";
      dom.authMessage.classList.remove("hidden");
      return;
    }
    const rawUser = dom.authUsername.value.trim().toLowerCase();
    const password = dom.authPassword.value;
    if (!rawUser) return;
    const email = rawUser.includes("@") ? rawUser : `${rawUser}@${domainSuffix}`;
    dom.authSubmitBtn.disabled = true;
    dom.authSubmitBtn.textContent = "Signing In...";
    dom.authMessage.classList.add("hidden");
    const { error } = await sb.auth.signInWithPassword({ email, password });
    dom.authSubmitBtn.disabled = false;
    dom.authSubmitBtn.textContent = "Sign In";
    if (error) {
      dom.authMessage.textContent = error.message || "Authentication failed.";
      dom.authMessage.classList.remove("hidden");
      return;
    }
    closeAuthSheet();
  });
}

async function boot() {
  setupImportExportUI();
  attachListeners();
  await fetchDexDataset();
  if (sb) {
    const { data } = await sb.auth.getSession();
    appState.session = data.session || null;
    syncAccountHeader();
    await loadCaughtFromSupabase();
    sb.auth.onAuthStateChange(async (_event, session) => {
      appState.session = session || null;
      syncAccountHeader();
      await loadCaughtFromSupabase();
    });
  } else {
    syncAccountHeader();
    loadCaughtFromLocal();
    renderBinder();
  }
}

boot().catch((err) => {
  console.error("Initialization error:", err);
  setPill("error", "Load Error");
});