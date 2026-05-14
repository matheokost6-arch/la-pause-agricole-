// Clé admin par défaut (changeable depuis l'app)
const DEFAULT_ADMIN_KEY = "Le7gKCRHvMbA25yr";

// === GLOBAL ERROR HANDLER ===
window.addEventListener("error", (e) => {
  const err = document.getElementById("loginError");
  if (err) err.textContent = "❌ JS Error: " + (e.message || e.error?.message || e);
  console.error("[FS25 error]", e);
});
window.addEventListener("unhandledrejection", (e) => {
  const err = document.getElementById("loginError");
  if (err) err.textContent = "❌ Promise rejected: " + (e.reason?.message || e.reason);
  console.error("[FS25 promise error]", e);
});

// === STATE ===
const state = {
  user: null,
  isAdmin: false,
  myPlayer: null,
  myFarm: null,
  players: [],
  farms: [],
  parcels: [],
  journal: [],
  tasks: [],
  inventory: [],
  adminHash: null,
  editingParcelId: null,
  editingFarmId: null,
  editingPlayerId: null,
  editingTaskId: null,
  editingInventoryId: null,
  pendingPosition: null,
  ghSha: null,
  taskFilter: "all",
};

// === UTILS ===
async function sha256(str) {
  const buf = new TextEncoder().encode(str);
  const hash = await crypto.subtle.digest("SHA-256", buf);
  return Array.from(new Uint8Array(hash))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function toast(msg, type = "success") {
  const el = document.getElementById("toast");
  el.textContent = msg;
  el.className = `toast ${type}`;
  setTimeout(() => el.classList.add("hidden"), 2500);
}

function fmtMoney(n) {
  return new Intl.NumberFormat("fr-FR").format(Math.round(n)) + " €";
}

function fmtNum(n, dec = 2) {
  return new Intl.NumberFormat("fr-FR", {
    minimumFractionDigits: dec,
    maximumFractionDigits: dec,
  }).format(n);
}

function fmtDate(d) {
  if (!d) return "";
  const date = typeof d === "number" ? new Date(d) : new Date(d);
  return date.toLocaleDateString("fr-FR", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
}

function $(sel) { return document.querySelector(sel); }
function $$(sel) { return [...document.querySelectorAll(sel)]; }

function escapeHtml(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  }[c]));
}

function uid() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

// === LOCAL STORAGE ===
const LS_KEY = "fs25_state_v5";
const LS_GH = "fs25_gh_config";

function loadLocal() {
  try {
    const raw = localStorage.getItem(LS_KEY);
    if (!raw) return null;
    return JSON.parse(raw);
  } catch { return null; }
}

function saveLocal() {
  const data = {
    players: state.players,
    farms: state.farms,
    parcels: state.parcels,
    journal: state.journal,
    tasks: state.tasks,
    inventory: state.inventory,
    adminHash: state.adminHash,
  };
  localStorage.setItem(LS_KEY, JSON.stringify(data));
}

function applyData(data) {
  state.players = data.players || [];
  state.farms = data.farms || [];
  state.parcels = data.parcels || [];
  state.journal = data.journal || [];
  state.tasks = data.tasks || [];
  state.inventory = data.inventory || [];
  if (data.adminHash) state.adminHash = data.adminHash;
}

// === GITHUB SYNC ===
function loadGhConfig() {
  try {
    const raw = localStorage.getItem(LS_GH);
    return raw ? JSON.parse(raw) : null;
  } catch { return null; }
}

function saveGhConfig(cfg) {
  if (cfg) localStorage.setItem(LS_GH, JSON.stringify(cfg));
  else localStorage.removeItem(LS_GH);
}

function isGhConfigured() {
  const c = loadGhConfig();
  return c && c.owner && c.repo && c.token;
}

function b64encode(str) { return btoa(unescape(encodeURIComponent(str))); }
function b64decode(str) { return decodeURIComponent(escape(atob(str))); }

async function ghFetchState() {
  const c = loadGhConfig();
  if (!c) return null;
  const url = `https://api.github.com/repos/${c.owner}/${c.repo}/contents/data/state.json?ref=${encodeURIComponent(c.branch || "main")}`;
  const r = await fetch(url, {
    headers: { "Authorization": `Bearer ${c.token}`, "Accept": "application/vnd.github+json" },
  });
  if (r.status === 404) { state.ghSha = null; return { players: [], farms: [], parcels: [], journal: [], tasks: [], inventory: [] }; }
  if (!r.ok) throw new Error(`GitHub GET ${r.status}`);
  const j = await r.json();
  state.ghSha = j.sha;
  return JSON.parse(b64decode(j.content));
}

async function ghPushState(retryCount = 0) {
  const c = loadGhConfig();
  if (!c) return;
  const url = `https://api.github.com/repos/${c.owner}/${c.repo}/contents/data/state.json`;
  const payload = {
    players: state.players,
    farms: state.farms,
    parcels: state.parcels,
    journal: state.journal,
    tasks: state.tasks,
    inventory: state.inventory,
    adminHash: state.adminHash,
  };
  const body = {
    message: `Update by ${state.user || "app"} @ ${new Date().toISOString()}`,
    content: b64encode(JSON.stringify(payload, null, 2)),
    branch: c.branch || "main",
  };
  if (state.ghSha) body.sha = state.ghSha;

  const r = await fetch(url, {
    method: "PUT",
    headers: {
      "Authorization": `Bearer ${c.token}`,
      "Accept": "application/vnd.github+json",
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });

  // Conflit (quelqu'un d'autre a écrit entretemps) : on récupère le sha et on merge intelligemment
  if (r.status === 409 || r.status === 422) {
    if (retryCount >= 2) throw new Error("Conflit persistant après 2 tentatives");
    const remote = await ghFetchState();
    if (remote) {
      // Merge : on garde tout ce qu'on a ajouté localement + le remote
      state.players = mergeById(remote.players || [], state.players);
      state.farms = mergeById(remote.farms || [], state.farms);
      state.parcels = mergeById(remote.parcels || [], state.parcels);
      state.journal = mergeById(remote.journal || [], state.journal);
      state.tasks = mergeById(remote.tasks || [], state.tasks);
      state.inventory = mergeById(remote.inventory || [], state.inventory);
      saveLocal();
      renderAll();
    }
    return ghPushState(retryCount + 1);
  }

  if (!r.ok) throw new Error(`GitHub PUT ${r.status}: ${(await r.text()).slice(0, 200)}`);
  const j = await r.json();
  state.ghSha = j.content.sha;
  updateSyncBadge("ok");
}

// Merge deux listes par id, la version locale a priorité (édition la plus récente)
function mergeById(remote, local) {
  const map = new Map();
  remote.forEach((item) => map.set(item.id, item));
  local.forEach((item) => {
    const existing = map.get(item.id);
    // Si on a une version locale plus récente, on la garde
    if (!existing || (item.updatedAt || item.createdAt || 0) >= (existing.updatedAt || existing.createdAt || 0)) {
      map.set(item.id, item);
    }
  });
  return Array.from(map.values());
}

let pushDebounce = null;
async function persist() {
  saveLocal();
  if (!isGhConfigured()) return;
  if (pushDebounce) clearTimeout(pushDebounce);
  updateSyncBadge("pending");
  pushDebounce = setTimeout(async () => {
    try { await ghPushState(); }
    catch (e) { updateSyncBadge("error"); toast("Sync : " + e.message, "error"); }
  }, 800);
}

function updateSyncBadge(status) {
  const b = $("#syncBadge");
  if (!b) return;
  if (!isGhConfigured()) { b.textContent = "💾 Local"; b.className = "sync-badge local"; b.title = "Pas de sync"; return; }
  const map = {
    ok: { text: "☁️ Sync", cls: "ok" },
    pending: { text: "⏳ Sync...", cls: "pending" },
    error: { text: "⚠️ Erreur", cls: "error" },
  };
  const s = map[status] || map.ok;
  b.textContent = s.text;
  b.className = "sync-badge clickable " + s.cls;
  b.title = "Clique pour synchroniser maintenant";
}

async function manualSync() {
  if (!isGhConfigured()) {
    toast("Sync non configurée. Va dans Admin pour activer ou utilise un code d'invitation.", "error");
    return;
  }
  updateSyncBadge("pending");
  try {
    const remote = await ghFetchState();
    if (remote) { applyData(remote); saveLocal(); resolveMyContext(); renderAll(); }
    await ghPushState();
    toast("Synchronisé !");
  } catch (e) {
    updateSyncBadge("error");
    toast("Erreur : " + e.message, "error");
  }
}

// === DIAGNOSTIC SYNC ===
async function runDiagnostic() {
  const out = $("#diagOutput");
  out.classList.remove("hidden");
  const log = [];
  const c = loadGhConfig();
  log.push("=== DIAGNOSTIC SYNC FS25 ===");
  log.push(`Date : ${new Date().toLocaleString("fr-FR")}`);
  log.push(`URL courante : ${location.href}`);
  log.push("");
  log.push("--- Config GitHub ---");
  if (!c) {
    log.push("❌ AUCUNE CONFIG GITHUB. Tu es en mode local — tes amis ne peuvent rien voir.");
    log.push("→ Active la sync GitHub dans la card ci-dessous.");
    out.textContent = log.join("\n");
    return;
  }
  log.push(`✅ Owner: ${c.owner}`);
  log.push(`✅ Repo: ${c.repo}`);
  log.push(`✅ Branch: ${c.branch || "main"}`);
  log.push(`✅ Token: ${c.token ? c.token.slice(0, 8) + "... (masqué)" : "MANQUANT"}`);
  log.push("");

  log.push("--- Test 1 : LECTURE de data/state.json ---");
  try {
    const url = `https://api.github.com/repos/${c.owner}/${c.repo}/contents/data/state.json?ref=${c.branch || "main"}`;
    const r = await fetch(url, { headers: { "Authorization": `Bearer ${c.token}`, "Accept": "application/vnd.github+json" } });
    log.push(`Status HTTP : ${r.status}`);
    if (r.status === 401) log.push("❌ Token invalide ou expiré. Régénère un nouveau token.");
    else if (r.status === 403) log.push("❌ Pas la permission. Vérifie que le token a le scope 'repo'.");
    else if (r.status === 404) {
      log.push("⚠️ Fichier data/state.json n'existe pas encore (normal au premier lancement). Test 2 va le créer.");
    }
    else if (r.ok) {
      const j = await r.json();
      const decoded = JSON.parse(b64decode(j.content));
      log.push("✅ Lecture OK.");
      log.push(`   Joueurs sur GitHub : ${decoded.players?.length || 0}`);
      log.push(`   Fermes sur GitHub : ${decoded.farms?.length || 0}`);
      log.push(`   Parcelles sur GitHub : ${decoded.parcels?.length || 0}`);
      if (decoded.players?.length) {
        log.push(`   Pseudos vus : ${decoded.players.map(p => p.pseudo).join(", ")}`);
      }
    } else {
      log.push(`❌ Erreur HTTP ${r.status}`);
      log.push(`Réponse : ${(await r.text()).slice(0, 200)}`);
    }
  } catch (e) { log.push(`❌ Erreur réseau : ${e.message}`); }
  log.push("");

  log.push("--- Test 2 : ÉCRITURE (push de l'état actuel) ---");
  try {
    await ghPushState();
    log.push("✅ Écriture OK. L'état est maintenant sur GitHub.");
  } catch (e) { log.push(`❌ Échec écriture : ${e.message}`); }
  log.push("");

  log.push("--- État local ---");
  log.push(`Joueurs (local) : ${state.players.length} → ${state.players.map(p => p.pseudo).join(", ") || "aucun"}`);
  log.push(`Fermes (local) : ${state.farms.length}`);
  log.push(`Parcelles (local) : ${state.parcels.length}`);
  log.push("");

  log.push("--- Lien d'invitation ---");
  const link = generateInviteLink();
  if (link) {
    if (link.includes("localhost") || link.includes("127.0.0.1")) {
      log.push("⚠️ ATTENTION : tu es sur localhost. Le lien contient 'localhost' donc tes amis NE POURRONT PAS l'ouvrir.");
      log.push("→ Déploie l'app sur GitHub Pages puis régénère le lien depuis l'URL publique.");
    } else {
      log.push(`✅ Lien public : ${link.slice(0, 80)}...`);
    }
  } else {
    log.push("❌ Pas de lien — config GitHub manquante");
  }

  out.textContent = log.join("\n");
}

let pollInterval = null;
function startPolling() {
  if (pollInterval) clearInterval(pollInterval);
  if (!isGhConfigured()) return;
  pollInterval = setInterval(async () => {
    if (pushDebounce) return;
    try {
      const remote = await ghFetchState();
      if (remote) { applyData(remote); saveLocal(); resolveMyContext(); renderAll(); }
    } catch (e) { console.warn("poll error:", e); }
  }, 10000);
}

// === INVITE CODES ===
function generateInviteCode() {
  const c = loadGhConfig();
  if (!c) return null;
  const payload = JSON.stringify({ owner: c.owner, repo: c.repo, branch: c.branch || "main", token: c.token });
  return "FS25-" + b64encode(payload);
}

function generateInviteLink() {
  const code = generateInviteCode();
  if (!code) return null;
  const baseUrl = location.origin + location.pathname;
  return `${baseUrl}?join=${encodeURIComponent(code)}`;
}

function applyInviteCode(code) {
  const trimmed = (code || "").trim();
  if (!trimmed.startsWith("FS25-")) throw new Error("Code invalide (doit commencer par FS25-)");
  try {
    const decoded = JSON.parse(b64decode(trimmed.slice(5)));
    if (!decoded.owner || !decoded.repo || !decoded.token) throw new Error("Code incomplet");
    saveGhConfig(decoded);
    return decoded;
  } catch (e) {
    throw new Error("Code corrompu : " + e.message);
  }
}

// Détecte un code dans l'URL (?join=FS25-xxx) et l'applique automatiquement
async function checkUrlForInviteCode() {
  const params = new URLSearchParams(location.search);
  const joinCode = params.get("join");
  if (!joinCode) return false;
  try {
    const cfg = applyInviteCode(joinCode);
    const remote = await ghFetchState();
    if (remote) { applyData(remote); saveLocal(); }
    // Nettoie l'URL pour ne pas garder le token dans l'historique
    window.history.replaceState({}, "", location.pathname);
    const status = $("#syncStatus");
    if (status) {
      status.classList.remove("hidden");
      status.textContent = `✅ Connecté à ${cfg.owner}/${cfg.repo}. Entre ton pseudo pour rejoindre.`;
      status.style.borderColor = "var(--primary)";
      status.style.color = "var(--primary)";
    }
    return true;
  } catch (e) {
    const err = $("#loginError");
    if (err) err.textContent = "❌ Code invalide : " + e.message;
    return false;
  }
}

// === ADMIN KEY ===
async function checkAdminKey(key) {
  if (!key) return false;
  if (!state.adminHash) {
    state.adminHash = await sha256(DEFAULT_ADMIN_KEY);
    saveLocal();
  }
  return (await sha256(key)) === state.adminHash;
}

async function changeAdminKey(newKey) {
  if (!newKey || newKey.length < 4) throw new Error("Clé trop courte (min 4 caractères)");
  state.adminHash = await sha256(newKey);
  await persist();
}

// === PLAYERS ===
function findPlayerByPseudo(pseudo) {
  const norm = pseudo.toLowerCase().trim();
  return state.players.find((p) => p.pseudo.toLowerCase() === norm);
}

async function findOrCreatePlayer(pseudo) {
  let p = findPlayerByPseudo(pseudo);
  if (p) {
    p.lastSeen = Date.now();
  } else {
    p = { id: uid(), pseudo, farmId: "", notes: "", createdAt: Date.now(), lastSeen: Date.now() };
    state.players.push(p);
  }
  await persist();
  return p;
}

function resolveMyContext() {
  if (!state.user) return;
  state.myPlayer = findPlayerByPseudo(state.user);
  state.myFarm = state.myPlayer && state.myPlayer.farmId
    ? state.farms.find((f) => f.id === state.myPlayer.farmId)
    : null;
}

// === LOGIN ===
async function handleLogin() {
  console.log("[FS25] handleLogin clicked");
  const pseudo = $("#pseudoInput").value.trim();
  const adminKey = $("#adminKeyInput").value;
  const errEl = $("#loginError");
  errEl.textContent = "";

  if (!pseudo) { errEl.textContent = "Entre un pseudo."; return; }
  console.log("[FS25] login with pseudo:", pseudo);

  if (isGhConfigured()) {
    $("#syncStatus").classList.remove("hidden");
    $("#syncStatus").textContent = "Chargement depuis GitHub...";
    try {
      const remote = await ghFetchState();
      if (remote) { applyData(remote); saveLocal(); }
      $("#syncStatus").classList.add("hidden");
    } catch (e) {
      $("#syncStatus").textContent = "⚠️ Erreur GitHub. Cache local utilisé.";
    }
  }

  let isAdmin = false;
  if (adminKey) {
    try {
      isAdmin = await checkAdminKey(adminKey);
      if (!isAdmin) { errEl.textContent = "Clé admin incorrecte."; return; }
    } catch (e) { errEl.textContent = "Erreur : " + e.message; return; }
  }

  try {
    state.user = pseudo;
    state.isAdmin = isAdmin;
    await findOrCreatePlayer(pseudo);
    resolveMyContext();
    localStorage.setItem("fs25_user", pseudo);
    localStorage.setItem("fs25_admin", isAdmin ? "1" : "0");
    console.log("[FS25] entering app, isAdmin:", isAdmin);

    // Force une sync IMMÉDIATE (pas de debounce) pour que le pseudo remonte vite
    if (isGhConfigured()) {
      try {
        if (pushDebounce) { clearTimeout(pushDebounce); pushDebounce = null; }
        await ghPushState();
        console.log("[FS25] pseudo poussé sur GitHub immédiatement");
      } catch (e) {
        console.error("[FS25] échec push immédiat:", e);
        toast("Sync au login : " + e.message, "error");
      }
    }

    enterApp();
  } catch (e) {
    console.error("[FS25] login error:", e);
    errEl.textContent = "❌ " + (e.message || e);
  }
}

function enterApp() {
  $("#loginScreen").classList.add("hidden");
  $("#app").classList.remove("hidden");
  const badge = $("#userBadge");
  badge.textContent = (state.isAdmin ? "👑 " : "👤 ") + state.user;
  badge.classList.toggle("admin", state.isAdmin);

  $$(".admin-only").forEach((el) => el.classList.toggle("hidden", !state.isAdmin));

  updateSyncBadge("ok");
  populateGhForm();
  renderAll();
  startPolling();
}

function logout() {
  localStorage.removeItem("fs25_user");
  localStorage.removeItem("fs25_admin");
  if (pollInterval) clearInterval(pollInterval);
  location.reload();
}

// === RENDER ALL ===
function renderAll() {
  resolveMyContext();
  renderFarms();
  renderFarmSelects();
  renderParcels();
  renderMap();
  renderStats();
  renderMyFarm();
  renderPlayers();
}

// === TABS ===
function setupTabs() {
  $$(".tab").forEach((btn) => {
    btn.addEventListener("click", () => {
      const tab = btn.dataset.tab;
      $$(".tab").forEach((b) => b.classList.toggle("active", b === btn));
      $$(".tab-content").forEach((c) => c.classList.toggle("active", c.id === `tab-${tab}`));
    });
  });

  $$(".subtab").forEach((btn) => {
    btn.addEventListener("click", () => {
      const sub = btn.dataset.subtab;
      $$(".subtab").forEach((b) => b.classList.toggle("active", b === btn));
      $$(".subtab-content").forEach((c) => c.classList.toggle("active", c.id === `subtab-${sub}`));
    });
  });
}

// === FARMS ===
function getFarm(id) { return state.farms.find((f) => f.id === id); }

function renderFarmSelects() {
  const selects = [
    { el: $("#filterFarm"), placeholder: "Toutes les fermes" },
    { el: $("#pFarm"), placeholder: "— Aucune —" },
    { el: $("#plFarm"), placeholder: "— Aucune —" },
  ];
  selects.forEach(({ el, placeholder }) => {
    if (!el) return;
    const cur = el.value;
    el.innerHTML = `<option value="">${placeholder}</option>` +
      state.farms.map((f) => `<option value="${f.id}">${escapeHtml(f.name)}</option>`).join("");
    el.value = cur;
  });
}

function renderFarms() {
  const grid = $("#farmsGrid");
  if (state.farms.length === 0) {
    grid.innerHTML = `<div class="hint" style="grid-column: 1/-1; padding: 40px; text-align: center;">
      ${state.isAdmin ? "Aucune ferme pour l'instant. Clique sur <b>+ Nouvelle ferme</b>." : "Aucune ferme créée."}
    </div>`;
    return;
  }
  grid.innerHTML = state.farms.map((f) => {
    const parcels = state.parcels.filter((p) => p.farmId === f.id);
    const players = state.players.filter((pl) => pl.farmId === f.id);
    const totalHa = parcels.reduce((s, p) => s + (Number(p.hectares) || 0), 0);
    const totalPrice = parcels.reduce((s, p) => s + (Number(p.price) || 0), 0);
    return `
      <div class="farm-card" style="border-top-color: ${f.color || "#22c55e"}">
        ${state.isAdmin ? `<div class="farm-actions"><button data-edit-farm="${f.id}">Modifier</button></div>` : ""}
        <h3>${escapeHtml(f.name)}</h3>
        <div class="owner">👥 ${players.length > 0 ? players.map(p => escapeHtml(p.pseudo)).join(", ") : "personne assigné"}</div>
        ${f.notes ? `<div class="hint" style="text-align:left; margin-top:8px;">${escapeHtml(f.notes)}</div>` : ""}
        <div class="farm-stats">
          <div class="farm-stat"><div class="num">${parcels.length}</div><div class="lbl">Parcelles</div></div>
          <div class="farm-stat"><div class="num">${fmtNum(totalHa, 1)}</div><div class="lbl">Hectares</div></div>
          <div class="farm-stat"><div class="num">${fmtMoney(totalPrice)}</div><div class="lbl">Investi</div></div>
        </div>
      </div>`;
  }).join("");

  $$("[data-edit-farm]").forEach((b) =>
    b.addEventListener("click", () => openFarmModal(b.dataset.editFarm))
  );
}

function openFarmModal(id = null) {
  if (!state.isAdmin) return;
  state.editingFarmId = id;
  const f = id ? getFarm(id) : null;
  $("#farmModalTitle").textContent = f ? "Modifier la ferme" : "Nouvelle ferme";
  $("#fName").value = f?.name || "";
  $("#fOwner").value = f?.owner || "";
  $("#fColor").value = f?.color || "#22c55e";
  $("#fNotes").value = f?.notes || "";
  $("#deleteFarmBtn").classList.toggle("hidden", !f);
  $("#farmModal").classList.remove("hidden");
}

async function saveFarm() {
  const data = {
    name: $("#fName").value.trim(),
    owner: $("#fOwner").value.trim(),
    color: $("#fColor").value,
    notes: $("#fNotes").value.trim(),
  };
  if (!data.name) { toast("Nom requis", "error"); return; }

  if (state.editingFarmId) {
    const i = state.farms.findIndex((f) => f.id === state.editingFarmId);
    if (i >= 0) state.farms[i] = { ...state.farms[i], ...data };
    toast("Ferme modifiée");
  } else {
    state.farms.push({ id: uid(), ...data, createdAt: Date.now() });
    toast("Ferme créée");
  }
  state.farms.sort((a, b) => (a.name || "").localeCompare(b.name || ""));
  await persist();
  renderAll();
  $("#farmModal").classList.add("hidden");
}

async function deleteFarm() {
  if (!state.editingFarmId) return;
  const linked = state.parcels.filter((p) => p.farmId === state.editingFarmId).length;
  const players = state.players.filter((p) => p.farmId === state.editingFarmId).length;
  const msg = `Supprimer cette ferme ?\n${linked} parcelle(s) seront désassignées.\n${players} joueur(s) seront désassignés.`;
  if (!confirm(msg)) return;
  state.parcels.forEach((p) => { if (p.farmId === state.editingFarmId) p.farmId = ""; });
  state.players.forEach((p) => { if (p.farmId === state.editingFarmId) p.farmId = ""; });
  state.journal = state.journal.filter((j) => j.farmId !== state.editingFarmId);
  state.tasks = state.tasks.filter((t) => t.farmId !== state.editingFarmId);
  state.inventory = state.inventory.filter((i) => i.farmId !== state.editingFarmId);
  state.farms = state.farms.filter((f) => f.id !== state.editingFarmId);
  await persist();
  renderAll();
  toast("Ferme supprimée");
  $("#farmModal").classList.add("hidden");
}

// === PLAYERS (ADMIN) ===
function renderPlayers() {
  const list = $("#playersList");
  if (!list) return;
  if (state.players.length === 0) {
    list.innerHTML = `<p class="hint">Aucun joueur connecté pour l'instant.</p>`;
    return;
  }
  list.innerHTML = state.players.map((p) => {
    const farm = p.farmId ? getFarm(p.farmId) : null;
    return `
      <div class="player-row" data-edit-player="${p.id}">
        <div class="player-info">
          <strong>${escapeHtml(p.pseudo)}</strong>
          <span class="hint">Dernière co : ${fmtDate(p.lastSeen)}</span>
        </div>
        <div class="player-farm">
          ${farm ? `<span class="farm-tag"><span class="dot" style="background:${farm.color}"></span>${escapeHtml(farm.name)}</span>` : '<span class="hint">— pas assigné —</span>'}
        </div>
        <button class="btn-secondary">Modifier</button>
      </div>`;
  }).join("");
  $$("[data-edit-player]").forEach((el) => el.addEventListener("click", () => openPlayerModal(el.dataset.editPlayer)));
}

function openPlayerModal(id) {
  state.editingPlayerId = id;
  const p = state.players.find((x) => x.id === id);
  if (!p) return;
  $("#playerModalTitle").textContent = `Joueur : ${p.pseudo}`;
  $("#plPseudo").value = p.pseudo;
  $("#plFarm").value = p.farmId || "";
  $("#plNotes").value = p.notes || "";
  $("#playerModal").classList.remove("hidden");
}

async function savePlayer() {
  if (!state.editingPlayerId) return;
  const i = state.players.findIndex((p) => p.id === state.editingPlayerId);
  if (i < 0) return;
  state.players[i] = {
    ...state.players[i],
    pseudo: $("#plPseudo").value.trim() || state.players[i].pseudo,
    farmId: $("#plFarm").value,
    notes: $("#plNotes").value.trim(),
  };
  await persist();
  renderAll();
  toast("Joueur mis à jour");
  $("#playerModal").classList.add("hidden");
}

async function deletePlayer() {
  if (!state.editingPlayerId) return;
  if (!confirm("Supprimer ce joueur ? Ses publications de journal resteront.")) return;
  state.players = state.players.filter((p) => p.id !== state.editingPlayerId);
  await persist();
  renderAll();
  toast("Joueur supprimé");
  $("#playerModal").classList.add("hidden");
}

// === MA FERME ===
function renderMyFarm() {
  if (!state.myFarm) {
    $("#myfarmEmpty").classList.remove("hidden");
    $("#myfarmContent").classList.add("hidden");
    return;
  }
  $("#myfarmEmpty").classList.add("hidden");
  $("#myfarmContent").classList.remove("hidden");

  const f = state.myFarm;
  $("#myfarmName").innerHTML = `<span style="color:${f.color}">●</span> ${escapeHtml(f.name)}`;
  const teammates = state.players.filter((p) => p.farmId === f.id);
  $("#myfarmInfo").textContent = `Équipe : ${teammates.map(p => p.pseudo).join(", ") || "toi seul"}`;

  const parcels = state.parcels.filter((p) => p.farmId === f.id);
  const totalHa = parcels.reduce((s, p) => s + (Number(p.hectares) || 0), 0);
  const totalPrice = parcels.reduce((s, p) => s + (Number(p.price) || 0), 0);
  $("#myfarmStats").innerHTML = `
    <div class="big-stat"><div class="num">${parcels.length}</div><div class="lbl">Parcelles</div></div>
    <div class="big-stat"><div class="num">${fmtNum(totalHa, 1)}</div><div class="lbl">Ha</div></div>
    <div class="big-stat"><div class="num">${fmtMoney(totalPrice)}</div><div class="lbl">Investi</div></div>
  `;

  // Parcels list
  if (parcels.length === 0) {
    $("#myfarmParcels").innerHTML = `<p class="hint">Aucune parcelle achetée. Va sur la carte pour en ajouter.</p>`;
  } else {
    $("#myfarmParcels").innerHTML = parcels.map((p) => `
      <div class="parcel-card" data-edit-parcel-from-myfarm="${p.id}">
        <div><strong>#${escapeHtml(String(p.number))}</strong> · ${fmtNum(p.hectares || 0, 2)} ha</div>
        <div class="hint">${fmtMoney(p.price || 0)} · ${escapeHtml(p.culture || "—")}</div>
      </div>
    `).join("");
    $$("[data-edit-parcel-from-myfarm]").forEach((el) =>
      el.addEventListener("click", () => openParcelModal(el.dataset.editParcelFromMyfarm))
    );
  }

  renderJournal();
  renderTasks();
  renderInventory();
}

// === JOURNAL ===
function renderJournal() {
  if (!state.myFarm) return;
  const entries = state.journal
    .filter((e) => e.farmId === state.myFarm.id)
    .sort((a, b) => b.createdAt - a.createdAt);
  const list = $("#journalList");
  if (entries.length === 0) {
    list.innerHTML = `<p class="hint">Aucune entrée dans le journal. Publie la première !</p>`;
    return;
  }
  list.innerHTML = entries.map((e) => `
    <div class="journal-entry">
      <div class="journal-meta">
        <strong>${escapeHtml(e.author)}</strong>
        <span class="hint">${fmtDate(e.createdAt)}</span>
        ${(e.author === state.user || state.isAdmin) ? `<button class="link-btn" data-del-journal="${e.id}">supprimer</button>` : ""}
      </div>
      <div class="journal-text">${escapeHtml(e.text)}</div>
    </div>
  `).join("");
  $$("[data-del-journal]").forEach((b) =>
    b.addEventListener("click", () => deleteJournalEntry(b.dataset.delJournal))
  );
}

async function postJournalEntry() {
  if (!state.myFarm) { toast("Pas de ferme assignée", "error"); return; }
  const text = $("#journalText").value.trim();
  if (!text) { toast("Écris quelque chose", "error"); return; }
  state.journal.push({
    id: uid(),
    farmId: state.myFarm.id,
    author: state.user,
    text,
    createdAt: Date.now(),
  });
  $("#journalText").value = "";
  await persist();
  renderJournal();
  toast("Entrée publiée");
}

async function deleteJournalEntry(id) {
  if (!confirm("Supprimer cette entrée ?")) return;
  state.journal = state.journal.filter((e) => e.id !== id);
  await persist();
  renderJournal();
}

// === TASKS ===
function renderTasks() {
  if (!state.myFarm) return;
  const all = state.tasks.filter((t) => t.farmId === state.myFarm.id);
  const filtered = state.taskFilter === "all" ? all : all.filter((t) => t.status === state.taskFilter);
  filtered.sort((a, b) => {
    const order = { todo: 0, doing: 1, done: 2 };
    if (order[a.status] !== order[b.status]) return order[a.status] - order[b.status];
    const prio = { high: 0, med: 1, low: 2 };
    return prio[a.priority] - prio[b.priority];
  });
  const list = $("#tasksList");
  if (filtered.length === 0) {
    list.innerHTML = `<p class="hint">Aucune tâche${state.taskFilter !== "all" ? " dans cette catégorie" : ""}. Crée la première !</p>`;
    return;
  }
  const statusLabel = { todo: "À faire", doing: "En cours", done: "Faite" };
  const prioIcon = { high: "🔴", med: "🟡", low: "⚪" };
  list.innerHTML = filtered.map((t) => `
    <div class="task-card status-${t.status}" data-edit-task="${t.id}">
      <div class="task-check">
        <input type="checkbox" ${t.status === "done" ? "checked" : ""} data-toggle-task="${t.id}" onclick="event.stopPropagation()" />
      </div>
      <div class="task-body">
        <div class="task-title ${t.status === "done" ? "done" : ""}">${prioIcon[t.priority] || ""} ${escapeHtml(t.title)}</div>
        ${t.description ? `<div class="task-desc">${escapeHtml(t.description)}</div>` : ""}
        <div class="task-meta">
          <span class="task-status status-${t.status}">${statusLabel[t.status]}</span>
          ${t.assignee ? `<span class="hint">👤 ${escapeHtml(t.assignee)}</span>` : ""}
        </div>
      </div>
    </div>
  `).join("");
  $$("[data-edit-task]").forEach((el) =>
    el.addEventListener("click", () => openTaskModal(el.dataset.editTask))
  );
  $$("[data-toggle-task]").forEach((el) =>
    el.addEventListener("change", async () => {
      const t = state.tasks.find((x) => x.id === el.dataset.toggleTask);
      if (t) {
        t.status = el.checked ? "done" : "todo";
        await persist();
        renderTasks();
      }
    })
  );
}

function openTaskModal(id = null) {
  if (!state.myFarm) return;
  state.editingTaskId = id;
  const t = id ? state.tasks.find((x) => x.id === id) : null;
  $("#taskModalTitle").textContent = t ? "Modifier la tâche" : "Nouvelle tâche";
  $("#tTitle").value = t?.title || "";
  $("#tDesc").value = t?.description || "";
  $("#tStatus").value = t?.status || "todo";
  $("#tPriority").value = t?.priority || "med";
  $("#tAssignee").value = t?.assignee || "";
  $("#deleteTaskBtn").classList.toggle("hidden", !t);
  $("#taskModal").classList.remove("hidden");
}

async function saveTask() {
  if (!state.myFarm) return;
  const data = {
    title: $("#tTitle").value.trim(),
    description: $("#tDesc").value.trim(),
    status: $("#tStatus").value,
    priority: $("#tPriority").value,
    assignee: $("#tAssignee").value.trim(),
  };
  if (!data.title) { toast("Titre requis", "error"); return; }
  if (state.editingTaskId) {
    const i = state.tasks.findIndex((t) => t.id === state.editingTaskId);
    if (i >= 0) state.tasks[i] = { ...state.tasks[i], ...data };
    toast("Tâche modifiée");
  } else {
    state.tasks.push({
      id: uid(),
      farmId: state.myFarm.id,
      ...data,
      createdBy: state.user,
      createdAt: Date.now(),
    });
    toast("Tâche créée");
  }
  await persist();
  renderTasks();
  $("#taskModal").classList.add("hidden");
}

async function deleteTask() {
  if (!state.editingTaskId) return;
  if (!confirm("Supprimer cette tâche ?")) return;
  state.tasks = state.tasks.filter((t) => t.id !== state.editingTaskId);
  await persist();
  renderTasks();
  toast("Tâche supprimée");
  $("#taskModal").classList.add("hidden");
}

// === INVENTORY ===
const CAT_LABELS = {
  recolte: "🌾 Récolte",
  palette: "📦 Palettes",
  balle_ronde: "🌀 Balles rondes",
  balle_carree: "🟥 Balles carrées",
  materiel: "🚜 Matériel",
  autre: "📋 Autre",
};

function renderInventory() {
  if (!state.myFarm) return;
  const items = state.inventory.filter((i) => i.farmId === state.myFarm.id);
  const list = $("#inventoryList");
  if (items.length === 0) {
    list.innerHTML = `<p class="hint">Inventaire vide. Ajoute des articles (céréales, palettes, balles...).</p>`;
    return;
  }
  const grouped = {};
  items.forEach((i) => {
    if (!grouped[i.category]) grouped[i.category] = [];
    grouped[i.category].push(i);
  });
  list.innerHTML = Object.keys(CAT_LABELS).filter((k) => grouped[k])
    .map((cat) => {
      const its = grouped[cat].sort((a, b) => (a.name || "").localeCompare(b.name || ""));
      return `
        <div class="inventory-group">
          <h4>${CAT_LABELS[cat]}</h4>
          <div class="inventory-items">
            ${its.map((it) => `
              <div class="inventory-item" data-edit-inv="${it.id}">
                <div class="inv-main">
                  <div class="inv-name">${escapeHtml(it.name)}</div>
                  <div class="inv-qty">${fmtNum(it.quantity || 0, 2).replace(/[,.]00$/, "")} ${escapeHtml(it.unit || "")}</div>
                </div>
                ${(it.location || it.notes) ? `<div class="inv-meta">
                  ${it.location ? `<span>📍 ${escapeHtml(it.location)}</span>` : ""}
                  ${it.notes ? `<span class="hint">${escapeHtml(it.notes)}</span>` : ""}
                </div>` : ""}
              </div>
            `).join("")}
          </div>
        </div>
      `;
    }).join("");
  $$("[data-edit-inv]").forEach((el) =>
    el.addEventListener("click", () => openInventoryModal(el.dataset.editInv))
  );
}

function openInventoryModal(id = null) {
  if (!state.myFarm) return;
  state.editingInventoryId = id;
  const it = id ? state.inventory.find((x) => x.id === id) : null;
  $("#inventoryModalTitle").textContent = it ? "Modifier l'article" : "Nouvel article";
  $("#iCategory").value = it?.category || "recolte";
  $("#iName").value = it?.name || "";
  $("#iQty").value = it?.quantity ?? "";
  $("#iUnit").value = it?.unit || "";
  $("#iLocation").value = it?.location || "";
  $("#iNotes").value = it?.notes || "";
  $("#deleteInventoryBtn").classList.toggle("hidden", !it);
  $("#inventoryModal").classList.remove("hidden");
}

async function saveInventory() {
  if (!state.myFarm) return;
  const data = {
    category: $("#iCategory").value,
    name: $("#iName").value.trim(),
    quantity: parseFloat($("#iQty").value) || 0,
    unit: $("#iUnit").value.trim(),
    location: $("#iLocation").value.trim(),
    notes: $("#iNotes").value.trim(),
  };
  if (!data.name) { toast("Nom requis", "error"); return; }
  if (state.editingInventoryId) {
    const i = state.inventory.findIndex((x) => x.id === state.editingInventoryId);
    if (i >= 0) state.inventory[i] = { ...state.inventory[i], ...data, updatedAt: Date.now() };
    toast("Article modifié");
  } else {
    state.inventory.push({
      id: uid(),
      farmId: state.myFarm.id,
      ...data,
      createdBy: state.user,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    });
    toast("Article ajouté");
  }
  await persist();
  renderInventory();
  $("#inventoryModal").classList.add("hidden");
}

async function deleteInventory() {
  if (!state.editingInventoryId) return;
  if (!confirm("Supprimer cet article ?")) return;
  state.inventory = state.inventory.filter((i) => i.id !== state.editingInventoryId);
  await persist();
  renderInventory();
  toast("Article supprimé");
  $("#inventoryModal").classList.add("hidden");
}

// === PARCELS ===
function getParcel(id) { return state.parcels.find((p) => p.id === id); }

function renderParcels() {
  const filterFarm = $("#filterFarm").value;
  const search = $("#searchParcel").value.toLowerCase().trim();
  const filtered = state.parcels.filter((p) => {
    if (filterFarm && p.farmId !== filterFarm) return false;
    if (search) {
      const hay = `${p.number} ${p.culture || ""} ${p.notes || ""}`.toLowerCase();
      if (!hay.includes(search)) return false;
    }
    return true;
  });

  const tbody = $("#parcelsTbody");
  if (filtered.length === 0) {
    tbody.innerHTML = `<tr><td colspan="9" style="text-align:center; padding:40px; color:var(--text-muted);">
      Aucune parcelle.${state.parcels.length === 0 ? " Clique sur <b>+ Ajouter parcelle</b>." : ""}
    </td></tr>`;
  } else {
    tbody.innerHTML = filtered.map((p) => {
      const farm = p.farmId ? getFarm(p.farmId) : null;
      const ha = Number(p.hectares) || 0;
      const price = Number(p.price) || 0;
      const perHa = ha > 0 ? price / ha : 0;
      return `<tr>
        <td data-label="N°"><strong>#${escapeHtml(String(p.number))}</strong></td>
        <td data-label="Ferme">${farm ? `<span class="farm-tag"><span class="dot" style="background:${farm.color}"></span>${escapeHtml(farm.name)}</span>` : '<span class="hint">—</span>'}</td>
        <td data-label="Hectares">${fmtNum(ha, 2)} ha</td>
        <td data-label="Prix">${fmtMoney(price)}</td>
        <td data-label="€/ha">${perHa > 0 ? fmtMoney(perHa) : "—"}</td>
        <td data-label="Culture">${escapeHtml(p.culture || "—")}</td>
        <td data-label="Date">${p.purchasedAt || "—"}</td>
        <td data-label="Notes">${escapeHtml((p.notes || "").slice(0, 40))}${(p.notes || "").length > 40 ? "…" : ""}</td>
        <td data-label="">
          <div class="row-actions">
            <button data-edit-parcel="${p.id}">✏️</button>
            ${state.isAdmin ? `<button class="del" data-del-parcel="${p.id}">🗑️</button>` : ""}
          </div>
        </td>
      </tr>`;
    }).join("");
  }

  $$("[data-edit-parcel]").forEach((b) =>
    b.addEventListener("click", () => openParcelModal(b.dataset.editParcel))
  );
  $$("[data-del-parcel]").forEach((b) =>
    b.addEventListener("click", () => deleteParcelDirect(b.dataset.delParcel))
  );
}

function renderStats() {
  const total = state.parcels.length;
  const totalHa = state.parcels.reduce((s, p) => s + (Number(p.hectares) || 0), 0);
  const totalPrice = state.parcels.reduce((s, p) => s + (Number(p.price) || 0), 0);
  const perHa = totalHa > 0 ? totalPrice / totalHa : 0;

  $("#parcelStats").innerHTML = `
    <div class="stat-chip">Parcelles <strong>${total}</strong></div>
    <div class="stat-chip">Hectares <strong>${fmtNum(totalHa, 1)}</strong></div>
    <div class="stat-chip">Total <strong>${fmtMoney(totalPrice)}</strong></div>
    <div class="stat-chip">Moyenne <strong>${perHa > 0 ? fmtMoney(perHa) + "/ha" : "—"}</strong></div>
  `;

  if (state.isAdmin && $("#globalStats")) {
    $("#globalStats").innerHTML = `
      <div class="big-stat"><div class="num">${state.players.length}</div><div class="lbl">Joueurs</div></div>
      <div class="big-stat"><div class="num">${state.farms.length}</div><div class="lbl">Fermes</div></div>
      <div class="big-stat"><div class="num">${total}</div><div class="lbl">Parcelles</div></div>
      <div class="big-stat"><div class="num">${fmtMoney(totalPrice)}</div><div class="lbl">Total investi</div></div>
    `;
  }
}

function openParcelModal(id = null, position = null) {
  state.editingParcelId = id;
  state.pendingPosition = position;
  const p = id ? getParcel(id) : null;
  $("#parcelModalTitle").textContent = p ? `Parcelle #${p.number}` : "Nouvelle parcelle";
  $("#pNumber").value = p?.number || "";
  $("#pHectares").value = p?.hectares ?? "";
  $("#pPrice").value = p?.price ?? "";
  $("#pFarm").value = p?.farmId || (state.myFarm?.id || "");
  $("#pCulture").value = p?.culture || "";
  $("#pDate").value = p?.purchasedAt || new Date().toISOString().slice(0, 10);
  $("#pNotes").value = p?.notes || "";

  const pos = p ? { x: p.x, y: p.y } : position;
  if (pos && pos.x != null) {
    $("#positionInfo").classList.remove("hidden");
    $("#positionText").textContent = `X: ${(pos.x * 100).toFixed(1)}%, Y: ${(pos.y * 100).toFixed(1)}%`;
  } else {
    $("#positionInfo").classList.add("hidden");
  }

  $("#deleteParcelBtn").classList.toggle("hidden", !p || !state.isAdmin);
  $("#parcelModal").classList.remove("hidden");
}

async function saveParcel() {
  const number = $("#pNumber").value.trim();
  const hectares = parseFloat($("#pHectares").value);
  const price = parseFloat($("#pPrice").value);
  if (!number) { toast("Numéro requis", "error"); return; }
  if (isNaN(hectares) || hectares <= 0) { toast("Hectares invalides", "error"); return; }
  if (isNaN(price) || price < 0) { toast("Prix invalide", "error"); return; }

  const data = {
    number, hectares, price,
    farmId: $("#pFarm").value,
    culture: $("#pCulture").value.trim(),
    purchasedAt: $("#pDate").value,
    notes: $("#pNotes").value.trim(),
    addedBy: state.user,
  };

  if (state.editingParcelId) {
    const i = state.parcels.findIndex((p) => p.id === state.editingParcelId);
    if (i >= 0) state.parcels[i] = { ...state.parcels[i], ...data };
    toast("Parcelle modifiée");
  } else {
    const newP = { id: uid(), ...data, createdAt: Date.now() };
    if (state.pendingPosition) { newP.x = state.pendingPosition.x; newP.y = state.pendingPosition.y; }
    state.parcels.push(newP);
    toast("Parcelle ajoutée");
  }
  state.parcels.sort((a, b) => String(a.number).localeCompare(String(b.number), undefined, { numeric: true }));
  await persist();
  renderAll();
  $("#parcelModal").classList.add("hidden");
  state.pendingPosition = null;
}

async function deleteParcelDirect(id) {
  if (!confirm("Supprimer cette parcelle ?")) return;
  state.parcels = state.parcels.filter((p) => p.id !== id);
  await persist();
  renderAll();
  toast("Parcelle supprimée");
}

async function deleteParcel() {
  if (!state.editingParcelId) return;
  if (!confirm("Supprimer cette parcelle ?")) return;
  state.parcels = state.parcels.filter((p) => p.id !== state.editingParcelId);
  await persist();
  renderAll();
  toast("Parcelle supprimée");
  $("#parcelModal").classList.add("hidden");
}

// === MAP ===
function renderMap() {
  const layer = $("#parcelsLayer");
  const placed = state.parcels.filter((p) => p.x != null && p.y != null);
  layer.innerHTML = placed.map((p) => {
    const farm = p.farmId ? getFarm(p.farmId) : null;
    const color = farm?.color || "#888";
    return `<div class="parcel-marker" data-pid="${p.id}"
      style="left:${p.x * 100}%; top:${p.y * 100}%; background:${color}"
      title="Parcelle #${escapeHtml(String(p.number))} - ${farm ? escapeHtml(farm.name) : "non assignée"}">${escapeHtml(String(p.number))}</div>`;
  }).join("");

  $$(".parcel-marker").forEach((m) =>
    m.addEventListener("click", (e) => { e.stopPropagation(); openParcelModal(m.dataset.pid); })
  );

  const legend = $("#mapLegend");
  legend.innerHTML = state.farms.map((f) =>
    `<div class="legend-item"><div class="legend-dot" style="background:${f.color}"></div>${escapeHtml(f.name)}</div>`
  ).join("");
}

function setupMapClick() {
  const layer = $("#parcelsLayer");
  layer.addEventListener("click", (e) => {
    if (e.target !== layer) return;
    const rect = layer.getBoundingClientRect();
    const x = (e.clientX - rect.left) / rect.width;
    const y = (e.clientY - rect.top) / rect.height;
    openParcelModal(null, { x, y });
  });
}

// === GITHUB FORM ===
function populateGhForm() {
  const c = loadGhConfig();
  if (!$("#ghStatus")) return;
  if (!c) { $("#ghStatus").textContent = "Aucune sync configurée — les données sont seulement sur ce navigateur."; return; }
  $("#ghOwner").value = c.owner || "";
  $("#ghRepo").value = c.repo || "";
  $("#ghBranch").value = c.branch || "main";
  $("#ghToken").value = c.token || "";
  $("#ghStatus").textContent = `✅ Sync active : ${c.owner}/${c.repo} (${c.branch || "main"})`;
}

async function saveGhConfigAndSync() {
  const cfg = {
    owner: $("#ghOwner").value.trim(),
    repo: $("#ghRepo").value.trim(),
    branch: $("#ghBranch").value.trim() || "main",
    token: $("#ghToken").value.trim(),
  };
  if (!cfg.owner || !cfg.repo || !cfg.token) { $("#ghStatus").textContent = "⚠️ Remplis tous les champs."; return; }
  saveGhConfig(cfg);
  $("#ghStatus").textContent = "Test de connexion...";
  try {
    const remote = await ghFetchState();
    if (remote && ((remote.farms?.length || 0) + (remote.parcels?.length || 0) + (remote.players?.length || 0)) > 0) {
      if (confirm(`Le dépôt contient déjà des données. Charger ces données (écrase tes données locales) ?`)) {
        applyData(remote); saveLocal(); resolveMyContext(); renderAll();
        toast("Données chargées depuis GitHub");
      } else {
        await ghPushState();
        toast("Tes données locales ont été poussées");
      }
    } else {
      await ghPushState();
      toast("Sync GitHub activée");
    }
    $("#ghStatus").textContent = `✅ Sync active : ${cfg.owner}/${cfg.repo} (${cfg.branch})`;
    updateSyncBadge("ok");
    startPolling();
  } catch (e) {
    $("#ghStatus").textContent = "❌ Erreur : " + e.message;
    updateSyncBadge("error");
  }
}

function disableGh() {
  if (!confirm("Désactiver la sync GitHub ? Les données restent en local.")) return;
  saveGhConfig(null);
  if (pollInterval) clearInterval(pollInterval);
  $("#ghStatus").textContent = "Sync désactivée.";
  $("#ghOwner").value = ""; $("#ghRepo").value = ""; $("#ghToken").value = "";
  updateSyncBadge();
}

// === EXPORT / IMPORT ===
function doExport() {
  const data = {
    exportedAt: new Date().toISOString(),
    players: state.players,
    farms: state.farms,
    parcels: state.parcels,
    journal: state.journal,
    tasks: state.tasks,
    inventory: state.inventory,
  };
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `fs25-parcelles-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  URL.revokeObjectURL(url);
  toast("Export téléchargé");
}

function doImport(file) {
  const reader = new FileReader();
  reader.onload = async (e) => {
    try {
      const data = JSON.parse(e.target.result);
      if (!Array.isArray(data.farms) || !Array.isArray(data.parcels)) throw new Error("Fichier invalide");
      if (!confirm(`Importer (remplace les données actuelles) ?\nFermes: ${data.farms.length}, Parcelles: ${data.parcels.length}, Joueurs: ${data.players?.length || 0}`)) return;
      applyData(data);
      await persist();
      resolveMyContext();
      renderAll();
      toast("Import réussi");
    } catch (err) { toast("Erreur import : " + err.message, "error"); }
  };
  reader.readAsText(file);
}

// === EVENTS ===
function setupEvents() {
  $("#loginBtn").addEventListener("click", handleLogin);
  $("#adminKeyInput").addEventListener("keypress", (e) => { if (e.key === "Enter") handleLogin(); });
  $("#pseudoInput").addEventListener("keypress", (e) => { if (e.key === "Enter") handleLogin(); });
  $("#logoutBtn").addEventListener("click", logout);

  $("#addParcelBtn").addEventListener("click", () => openParcelModal());
  $("#saveParcelBtn").addEventListener("click", saveParcel);
  $("#deleteParcelBtn").addEventListener("click", deleteParcel);

  $("#addFarmBtn").addEventListener("click", () => openFarmModal());
  $("#saveFarmBtn").addEventListener("click", saveFarm);
  $("#deleteFarmBtn").addEventListener("click", deleteFarm);

  $("#savePlayerBtn").addEventListener("click", savePlayer);
  $("#deletePlayerBtn").addEventListener("click", deletePlayer);

  $("#postJournalBtn").addEventListener("click", postJournalEntry);

  $("#addTaskBtn").addEventListener("click", () => openTaskModal());
  $("#saveTaskBtn").addEventListener("click", saveTask);
  $("#deleteTaskBtn").addEventListener("click", deleteTask);
  $$(".task-filter").forEach((b) =>
    b.addEventListener("click", () => {
      state.taskFilter = b.dataset.filter;
      $$(".task-filter").forEach((x) => x.classList.toggle("active", x === b));
      renderTasks();
    })
  );

  $("#addInventoryBtn").addEventListener("click", () => openInventoryModal());
  $("#saveInventoryBtn").addEventListener("click", saveInventory);
  $("#deleteInventoryBtn").addEventListener("click", deleteInventory);

  $$("[data-close]").forEach((b) =>
    b.addEventListener("click", () => $(`#${b.dataset.close}`).classList.add("hidden"))
  );

  $("#filterFarm").addEventListener("change", renderParcels);
  $("#searchParcel").addEventListener("input", renderParcels);

  $("#saveGhConfigBtn").addEventListener("click", saveGhConfigAndSync);
  $("#disableGhBtn").addEventListener("click", disableGh);

  // Sync badge clickable
  $("#syncBadge").addEventListener("click", manualSync);

  // Diagnostic
  $("#runDiagBtn").addEventListener("click", runDiagnostic);

  // Generate invite link (auto-config)
  $("#generateInviteBtn").addEventListener("click", () => {
    const link = generateInviteLink();
    const code = generateInviteCode();
    if (!link) { toast("Active d'abord la sync GitHub", "error"); return; }
    const ta = $("#inviteCode");
    ta.classList.remove("hidden");
    ta.value = `🔗 LIEN MAGIQUE (envoie ça à tes amis) :\n${link}\n\n📋 Ou code à coller manuellement :\n${code}`;
    ta.select();
    try { navigator.clipboard.writeText(link); toast("Lien copié ! Envoie-le à tes amis."); }
    catch { toast("Lien généré (sélectionne-le pour le copier)"); }
  });

  // Join via invite code
  $("#joinBtn").addEventListener("click", () => {
    $("#joinModal").classList.remove("hidden");
    $("#joinError").textContent = "";
    $("#joinCodeInput").value = "";
  });

  $("#applyJoinBtn").addEventListener("click", async () => {
    const code = $("#joinCodeInput").value;
    const errEl = $("#joinError");
    errEl.textContent = "";
    try {
      const cfg = applyInviteCode(code);
      errEl.textContent = "Test de la connexion...";
      // Try to fetch to validate
      const remote = await ghFetchState();
      if (remote) { applyData(remote); saveLocal(); }
      $("#joinModal").classList.add("hidden");
      toast(`Rejoint ${cfg.owner}/${cfg.repo} !`);
      updateSyncBadge("ok");
    } catch (e) {
      errEl.textContent = "❌ " + e.message;
    }
  });

  $("#exportBtn").addEventListener("click", doExport);
  $("#importBtn").addEventListener("click", () => $("#importFile").click());
  $("#importFile").addEventListener("change", (e) => {
    if (e.target.files[0]) doImport(e.target.files[0]);
    e.target.value = "";
  });

  $("#changeAdminKeyBtn").addEventListener("click", async () => {
    const newKey = $("#newAdminKey").value;
    try {
      await changeAdminKey(newKey);
      $("#newAdminKey").value = "";
      $("#adminKeyMsg").textContent = "✅ Clé admin changée.";
      toast("Clé admin changée");
    } catch (e) { $("#adminKeyMsg").textContent = "❌ " + e.message; }
  });

  $("#resetAllBtn").addEventListener("click", async () => {
    if (!confirm("Tout supprimer ? Irréversible.")) return;
    if (!confirm("Vraiment sûr ?")) return;
    state.farms = []; state.parcels = []; state.players = [];
    state.journal = []; state.tasks = []; state.inventory = [];
    await persist();
    renderAll();
    toast("Tout supprimé");
  });
}

// === INIT ===
async function init() {
  try {
    console.log("[FS25] init v7 - magic link support");
    setupTabs();
    setupEvents();
    setupMapClick();

    // Reset button on login
    const resetBtn = document.getElementById("resetLocalBtn");
    if (resetBtn) {
      resetBtn.addEventListener("click", (e) => {
        e.preventDefault();
        if (confirm("Effacer toutes les données locales et recharger ?")) {
          localStorage.clear();
          location.reload();
        }
      });
    }

    const local = loadLocal();
    if (local) applyData(local);

    // Vérifie si l'URL contient un lien magique (?join=FS25-xxx)
    const fromLink = await checkUrlForInviteCode();

    // Affiche le statut de sync sur le login
    const status = $("#syncStatus");
    if (status && !fromLink) {
      status.classList.remove("hidden");
      if (isGhConfigured()) {
        const c = loadGhConfig();
        status.textContent = `☁️ Connecté au serveur ${c.owner}/${c.repo}`;
        status.style.borderColor = "var(--primary)";
        status.style.color = "var(--primary)";
      } else {
        status.textContent = "💾 Mode local — utilise un lien d'invitation pour partager avec tes amis";
        status.style.borderColor = "var(--accent)";
        status.style.color = "var(--accent)";
      }
    }

    const savedUser = localStorage.getItem("fs25_user");
    const savedAdmin = localStorage.getItem("fs25_admin") === "1";
    if (savedUser) {
      state.user = savedUser;
      state.isAdmin = savedAdmin;
      resolveMyContext();
      enterApp();
    }
    console.log("[FS25] init terminé OK");
  } catch (e) {
    console.error("[FS25] init failed:", e);
    const err = document.getElementById("loginError");
    if (err) err.textContent = "❌ Erreur init : " + (e.message || e);
  }
}

// Wait for DOM ready (script is at bottom of body so should be fine)
if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", init);
} else {
  init();
}
