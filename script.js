const TOTAL_POKEMON = 1025;
const SLOTS_PER_PAGE = 16;
const TOTAL_PAGES = Math.ceil(TOTAL_POKEMON / SLOTS_PER_PAGE); // 65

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
  searchQuery: "",
  session: null,
  activeTarget: null,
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
    setPill("idle", "Read-Only");
  }
}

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
    renderBinder();
    return;
  }

  for (const row of data || []) {
    appState.caughtSet.add(Number(row.pokemon_id));
  }

  setPill("saved", "Caught Synced");
  renderBinder();
}

function buildPageDropdownOptions() {
  if (!dom.pageDropdownList) return;
  dom.pageDropdownList.innerHTML = "";

  for (let p = 1; p <= TOTAL_PAGES; p++) {
    const startId = (p - 1) * SLOTS_PER_PAGE + 1;
    const endId = Math.min(p * SLOTS_PER_PAGE, TOTAL_POKEMON);
    const slotCount = endId - startId + 1;

    let caughtOnPage = 0;
    for (let id = startId; id <= endId; id++) {
      if (appState.caughtSet.has(id)) caughtOnPage++;
    }

    const opt = document.createElement("button");
    opt.type = "button";
    opt.role = "option";
    opt.setAttribute("aria-selected", String(p === appState.page));
    opt.className = `page-option${p === appState.page ? " is-selected" : ""}`;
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

function openConfirmSheet(mon) {
  if (!appState.session || !appState.session.user) {
    openAuthSheet();
    return;
  }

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
  dom.confirmBackdrop.classList.add("hidden");
}

async function commitCaughtToggle(mon) {
  if (!sb || !appState.session || !appState.session.user) {
    openAuthSheet();
    return;
  }

  const uid = appState.session.user.id;
  const pid = mon.id;
  const wasCaught = appState.caughtSet.has(pid);

  if (wasCaught) {
    appState.caughtSet.delete(pid);
  } else {
    appState.caughtSet.add(pid);
  }

  setPill("syncing", "Syncing...");
  renderBinder();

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
    setPill("error", "Sync Error");
    renderBinder();
    return;
  }

  setPill("saved", "Caught Synced");
  renderBinder();
}

function renderBinder() {
  const start = (appState.page - 1) * SLOTS_PER_PAGE;
  const slice = appState.dex.slice(start, start + SLOTS_PER_PAGE);
  const firstId = start + 1;
  const lastId = Math.min(start + SLOTS_PER_PAGE, TOTAL_POKEMON);

  dom.pageMeta.textContent = `Binder Page ${appState.page} / ${TOTAL_PAGES} · ${padDex(firstId)}–${padDex(lastId)}`;
  dom.pickerCurrentPage.textContent = String(appState.page);
  dom.prevBtn.disabled = appState.page <= 1;
  dom.nextBtn.disabled = appState.page >= TOTAL_PAGES;

  const totalCaught = appState.caughtSet.size;
  const pct = ((totalCaught / TOTAL_POKEMON) * 100).toFixed(1);
  dom.totalCaughtStat.textContent = `${totalCaught} / ${TOTAL_POKEMON}`;
  dom.completionPct.textContent = `${pct}%`;
  dom.completionBar.style.width = `${pct}%`;

  if (!dom.pageDropdownMenu.classList.contains("hidden")) {
    buildPageDropdownOptions();
  }

  const q = appState.searchQuery.trim().toLowerCase();
  let pageCaught = 0;
  dom.binderGrid.innerHTML = "";

  for (const mon of slice) {
    const isCaught = appState.caughtSet.has(mon.id);
    if (isCaught) pageCaught++;

    const matchesStatus =
      appState.filter === "all" ||
      (appState.filter === "caught" && isCaught) ||
      (appState.filter === "uncaught" && !isCaught);

    const matchesSearch =
      !q ||
      String(mon.id) === q.replace(/^#/, "") ||
      padDex(mon.id).toLowerCase().includes(q) ||
      mon.displayName.toLowerCase().includes(q) ||
      mon.rawName.toLowerCase().includes(q);

    const card = document.createElement("button");
    card.type = "button";
    card.className = `dex-card${isCaught ? " is-caught" : ""}${
      !matchesStatus || !matchesSearch ? " is-dimmed" : ""
    }`;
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
    dom.binderGrid.appendChild(card);
  }

  dom.pageCaughtStat.textContent = `${pageCaught} / ${slice.length}`;
}

function setPage(targetPage) {
  const safePage = Math.min(Math.max(Number(targetPage) || 1, 1), TOTAL_PAGES);
  appState.page = safePage;
  renderBinder();
}

function setFilterMode(nextFilter) {
  appState.filter = nextFilter;
  dom.filterAll.classList.toggle("active", nextFilter === "all");
  dom.filterCaught.classList.toggle("active", nextFilter === "caught");
  dom.filterUncaught.classList.toggle("active", nextFilter === "uncaught");
  renderBinder();
}

function handleSearchInput(rawValue) {
  appState.searchQuery = rawValue;
  dom.clearSearchBtn.classList.toggle("hidden", rawValue.length === 0);

  const cleaned = rawValue.trim().toLowerCase().replace(/^#/, "");
  if (/^\d+$/.test(cleaned)) {
    const num = Number(cleaned);
    if (num >= 1 && num <= TOTAL_POKEMON) {
      appState.page = Math.ceil(num / SLOTS_PER_PAGE);
    }
  } else if (cleaned.length >= 2) {
    const match = appState.dex.find(
      (item) =>
        item.displayName.toLowerCase().startsWith(cleaned) ||
        item.rawName.toLowerCase().startsWith(cleaned)
    );
    if (match) {
      appState.page = Math.ceil(match.id / SLOTS_PER_PAGE);
    }
  }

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

  // Mobile swipe navigation across binder grid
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
    const target = appState.activeTarget;
    closeConfirmSheet();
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
    renderBinder();
  }
}

boot().catch((err) => {
  console.error("Initialization error:", err);
  setPill("error", "Load Error");
});