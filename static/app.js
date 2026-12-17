/**
 * File: static/app.js
 * ComicForge Studio - Core Studio Shell & Tab 1 ("Cast & World") Controller.
 * Exposes window.ComicForge bridge so modular workflow tabs (Step 3 Storyboard,
 * Step 4 Panel Studio, Step 5 Page Layout) share project state cleanly.
 */

const STYLE_PRESETS = {
  modern_graphic: {
    art_style: "Modern Western graphic novel, crisp hand-inked contours, dynamic expressive cel-shading",
    color_palette: "Rich cinematic contrast with warm amber highlights and deep cool slate shadows",
    line_weight: "medium_ink",
    shading_style: "cel_shaded",
    lighting_mood: "Dramatic rim lighting with volumetric depth",
    negative_prompt: "photorealistic, 3d render, watermark, blurry, speech bubbles, captions, text labels, UI"
  },
  seinen_manga: {
    art_style: "High-detail Japanese seinen manga illustration, razor-sharp G-pen ink linework, monochrome screentone textures",
    color_palette: "Crisp black-and-white ink with high-contrast monochrome grayscale screentones",
    line_weight: "fine_line",
    shading_style: "screentone_bw",
    lighting_mood: "Stark chiaroscuro ink shadows and crisp white highlights",
    negative_prompt: "color, 3d render, photorealistic, blurry, speech bubbles, kanji text, captions, watermark"
  },
  ligne_claire: {
    art_style: "Classic Franco-Belgian Ligne Claire comic art, uniform clean continuous ink lines, flat vibrant gouache fills",
    color_palette: "Vibrant saturated primaries balanced with warm pastel architectural tones",
    line_weight: "fine_line",
    shading_style: "cel_shaded",
    lighting_mood: "Clear daylight readability with minimal clean cast shadows",
    negative_prompt: "photorealistic, messy sketch, heavy grunge, 3d render, speech bubbles, text labels, watermark"
  },
  cyberpunk_noir: {
    art_style: "Gritty cyberpunk noir comic art, heavy brush ink spot-blacks, atmospheric neon reflections and rain texture",
    color_palette: "Electric cyan, magenta, and sodium-vapor amber slicing through deep obsidian blacks",
    line_weight: "heavy_brush",
    shading_style: "crosshatching",
    lighting_mood: "High-contrast neon rim lighting in nocturnal rain haze",
    negative_prompt: "bright cheerful pastel, 3d render, photorealistic, speech bubbles, text labels, watermark"
  },
  indie_watercolor: {
    art_style: "European indie graphic novel, organic fountain-pen ink linework paired with textured watercolor washes",
    color_palette: "Earthy ochre, muted teal, dusty rose, and warm paper-grain ivory highlights",
    line_weight: "sketchy_graphite",
    shading_style: "painterly",
    lighting_mood: "Soft atmospheric golden-hour diffusion",
    negative_prompt: "3d CGI, plastic skin, neon oversaturation, speech bubbles, text labels, watermark"
  },
  non_photo_blue: {
    art_style: "Traditional comic book rough pencil layout, loose expressive non-photo blue col-erase pencil construction lines, faint anatomical guidelines and perspective grid, unfinished penciller stage ready for hand-inking",
    color_palette: "Monochrome light cyan-blue pencil (#5BA4E5) on pure stark white Bristol drawing paper (#FFFFFF), zero black ink, zero color fills",
    line_weight: "sketchy_graphite",
    shading_style: "flat_unshaded",
    fallback_shading_style: "crosshatching",
    lighting_mood: "Flat bright studio drawing board paper, minimal light construction hatching only, zero dark shadows or gradients",
    negative_prompt: "finished art, black ink, color fills, cel shading, photorealistic, painted, dark background, heavy shadows, screentones, grayscale washes, speech bubbles, text labels, watermark"
  },
  clean_graphite: {
    art_style: "Clean comic book graphite pencil lineart on pure white drawing paper, crisp delicate contour lines, clear character expressions and architectural linework, uncolored pencilled page ready for manual inking or coloring",
    color_palette: "Light-to-medium neutral graphite gray (#4A4A4A) on pure white paper (#FFFFFF), completely uncolored open white spaces",
    line_weight: "fine_line",
    shading_style: "flat_unshaded",
    fallback_shading_style: "crosshatching",
    lighting_mood: "Even flat white paper illumination, open unshaded forms with zero dark spot-blacks or gradients",
    negative_prompt: "color, painted, heavy black ink, spot blacks, heavy crosshatching, dark background, photorealistic, 3d render, gradients, screentones, speech bubbles, text labels, watermark"
  },
  pencil_draft: {
    art_style: "Authentic comic book penciller tight draft sketch on Bristol drawing paper ready to be inked manually, expressive varied-pressure 2H and 2B graphite pencil linework over faint non-photo blue underdrawing construction lines, anatomical roughs and light perspective guidelines visible, directional hand-drawn pencil hatching and soft graphite tonal modeling on foreground figures with lighter loose sketchy background lines",
    color_palette: "Uncolored graphite gray tones (#2E2E32 to #8A8A92) with subtle faint non-photo blue construction lines (#7CB9E8) on clean off-white drawing paper (#F6F6F3), zero black India ink fills and zero color",
    line_weight: "sketchy_graphite",
    shading_style: "crosshatching",
    fallback_shading_style: "crosshatching",
    lighting_mood: "Clear studio drawing-board illumination showing natural graphite tooth, directional pencil hatching for form volume, and unfinished draft immediacy",
    negative_prompt: "finished black ink, solid spot blacks, color fills, painted, watercolor, digital cel shading, screentones, photorealistic, 3d render, outer page border frame, crop marks, margin notes, handwritten annotations, arrows, speech bubbles, text labels, watermark"
  }
};

const state = {
  projects: [],
  project: null,
  activeTab: "cast-world",
  busyKeys: new Set(),
  charViewMode: {},
  backendOnline: true,
  aiReady: true,
  forceOffline: false,
  offlineReason: "",
  imageModel: "gemini-3.1-flash-image",
  textModel: "gemini-4-carbon",
  offlineBannerDismissed: false,
  styleFormDirty: false,
  selectedStyleHistoryPath: "",
  styleSync: null,
  rateLimit: {
    configured_rpm: 6,
    effective_rpm: 6,
    min_interval_sec: 10.0,
    next_slot_in_sec: 0.0,
    can_generate_now: true,
    waiting_reason: "",
    rate_limit_hits_429: 0
  },
  batchRestyling: false,
  cancelBatchRestyle: false,
  batchRestyleProgress: null
};

const projectRenderListeners = [];
const tabChangeListeners = [];
const connectivityListeners = [];
const styleSyncListeners = [];

// ---------------------------------------------------------------------------
// Utilities & API Client
// ---------------------------------------------------------------------------

function resolveCompatibleSelectValue(selectId, preferred, fallback) {
  const sel = document.getElementById(selectId);
  if (!sel) return fallback || preferred;
  const values = Array.from(sel.options).map((o) => o.value);
  if (values.includes(preferred)) return preferred;
  for (const candidate of ["flat_fill", "flat", "lineart_only", "none", "minimal", fallback]) {
    if (candidate && values.includes(candidate)) return candidate;
  }
  return values[0] || fallback || preferred;
}

function buildCleanStyleAnchorFromPreset(presetKey) {
  const rawPreset = STYLE_PRESETS[presetKey];
  if (!rawPreset) return null;
  const currentRatio =
    document.getElementById("style-aspect-ratio")?.value ||
    state.project?.style_anchor?.aspect_ratio_default ||
    "3:4";
  return {
    art_style: rawPreset.art_style,
    color_palette: rawPreset.color_palette,
    line_weight: resolveCompatibleSelectValue("style-line-weight", rawPreset.line_weight, "sketchy_graphite"),
    shading_style: resolveCompatibleSelectValue(
      "style-shading-style",
      rawPreset.shading_style,
      rawPreset.fallback_shading_style || "crosshatching"
    ),
    lighting_mood: rawPreset.lighting_mood,
    negative_prompt: rawPreset.negative_prompt,
    aspect_ratio_default: currentRatio,
    reference_image_paths: [],
    is_locked: false
  };
}

function escapeHtml(value) {
  const div = document.createElement("div");
  div.textContent = value ?? "";
  return div.innerHTML;
}

function showToast(message, type = "info") {
  const container = document.getElementById("toast-container");
  const colors = {
    info: "bg-zinc-900 border-zinc-700 text-zinc-100",
    success: "bg-emerald-950/95 border-emerald-700/80 text-emerald-200",
    error: "bg-rose-950/95 border-rose-700/80 text-rose-200"
  };
  const toast = document.createElement("div");
  toast.className = `pointer-events-auto border rounded-xl px-4 py-3 text-xs font-medium shadow-2xl transition-opacity duration-300 ${colors[type] || colors.info}`;
  toast.textContent = message;
  container.appendChild(toast);

  setTimeout(() => {
    toast.classList.add("opacity-0");
    setTimeout(() => toast.remove(), 300);
  }, 4200);
}

async function apiFetch(url, options = {}) {
  const fetchOpts = { ...options };
  if (fetchOpts.body && !(fetchOpts.body instanceof FormData) && typeof fetchOpts.body === "object") {
    fetchOpts.headers = { "Content-Type": "application/json", ...(fetchOpts.headers || {}) };
    fetchOpts.body = JSON.stringify(fetchOpts.body);
  }
  let response;
  try {
    response = await fetch(url, fetchOpts);
  } catch (netErr) {
    if (!url.startsWith("/api/health")) {
      state.backendOnline = false;
      renderConnectivityUI();
    }
    throw netErr;
  }
  if (!response.ok) {
    let detail = `HTTP ${response.status}`;
    try {
      const errJson = await response.json();
      detail = errJson.detail || JSON.stringify(errJson);
      if (errJson && errJson.offline_mode) {
        state.aiReady = false;
        state.offlineReason = detail;
        renderConnectivityUI();
      }
    } catch (_) {
      detail = await response.text();
    }
    throw new Error(detail);
  }
  return response.json();
}

// ---------------------------------------------------------------------------
// Cross-Module Bridge (window.ComicForge)
// ---------------------------------------------------------------------------

function setProject(updatedProject, options = { renderAll: true }) {
  state.project = updatedProject;
  window.currentProject = updatedProject || null;
  if (updatedProject && updatedProject.id) {
    localStorage.setItem("comicforge_active_project_id", updatedProject.id);
  }
  if (options.renderAll) {
    renderActiveProject();
  } else {
    renderProjectBanner();
  }
}

function updatePanelInProject(updatedPanel) {
  if (!state.project || !updatedPanel || !updatedPanel.id) return;
  const panels = state.project.panels || [];
  const exists = panels.some((p) => p.id === updatedPanel.id);
  state.project.panels = exists
    ? panels.map((p) => (p.id === updatedPanel.id ? updatedPanel : p))
    : [...panels, updatedPanel];
  renderProjectBanner();
}

window.ComicForge = {
  getProject: () => state.project,
  getActiveTab: () => state.activeTab,
  setProject,
  reloadSavedProject,
  openSaveAsModal: () => openSaveAsModal(),
  updatePanel: updatePanelInProject,
  refreshBanner: () => renderProjectBanner(),
  apiFetch,
  showToast,
  escapeHtml,
  openLightbox: (src, caption) => openLightbox(src, caption),
  switchStudioTab: (tabKey) => switchStudioTab(tabKey),
  onProjectRender: (fn) => {
    if (typeof fn === "function") projectRenderListeners.push(fn);
  },
  onTabChange: (fn) => {
    if (typeof fn === "function") tabChangeListeners.push(fn);
  },
  isAiReady: () => Boolean(state.backendOnline && state.aiReady),
  isBackendOnline: () => Boolean(state.backendOnline),
  getOfflineReason: () => state.offlineReason || "Google Cloud AI is unreachable — working in Local-Only Mode.",
  checkHealth: (forceRefresh = true) => checkHealth(forceRefresh),
  toggleOfflineMode: (enableOffline) => toggleOfflineMode(enableOffline),
  onConnectivityChange: (fn) => {
    if (typeof fn === "function") connectivityListeners.push(fn);
  },
  getStyleSync: () => state.styleSync,
  applyStyleSync: (rep) => applyStyleSyncReport(rep),
  getRateLimit: () => state.rateLimit,
  fetchRateLimitStatus: () => fetchRateLimitStatus(),
  setRateLimitRpm: (rpm) => setRateLimitRpm(rpm),
  waitForNextQuotaSlot: (onTick, shouldCancel) => waitForNextQuotaSlot(onTick, shouldCancel),
  refreshStyleSync: () => fetchStyleSyncStatus(),
  restylePanel: (panelId, candidatePath = null, extra = "") =>
    restyleSinglePanel(panelId, candidatePath, extra),
  runBatchRestyle: (forceAll = false) => runBatchRestyleCascade(forceAll),
  onStyleSyncChange: (fn) => {
    if (typeof fn === "function") styleSyncListeners.push(fn);
  }
};


function notifyStyleSyncListeners() {
  styleSyncListeners.forEach((fn) => {
    try {
      fn(state.styleSync);
    } catch (err) {
      console.error("StyleSync listener error:", err);
    }
  });
}

async function fetchRateLimitStatus() {
  if (!state.backendOnline) return state.rateLimit;
  try {
    const rl = await apiFetch("/api/system/rate-limit");
    if (rl && typeof rl === "object") {
      state.rateLimit = rl;
    }
  } catch (_) {}
  return state.rateLimit;
}

async function setRateLimitRpm(rpm) {
  const numRpm = Math.max(1, Math.min(60, parseInt(String(rpm || "6"), 10) || 6));
  try {
    const rl = await apiFetch("/api/system/rate-limit", {
      method: "POST",
      body: { rpm: numRpm, adaptive: true }
    });
    if (rl && typeof rl === "object") {
      state.rateLimit = rl;
    }
    if (state.project) renderStyleAnchorSection();
    showToast(
      `Image quota pacer set to ${state.rateLimit.effective_rpm} RPM (~${state.rateLimit.min_interval_sec}s cycle).`,
      "info"
    );
  } catch (err) {
    showToast(`Failed to update pacing: ${err.message}`, "error");
  }
}
window.setRateLimitRpm = setRateLimitRpm;

/**
 * Queries the backend's sliding-window quota pacer and counts down smoothly until
 * `next_slot_in_sec <= 0.1` (or `shouldCancel()` returns true).
 */
async function waitForNextQuotaSlot(onTick = null, shouldCancel = null) {
  const rl = await fetchRateLimitStatus();
  let remaining = Number(rl?.next_slot_in_sec || 0);
  if (remaining <= 0.25) return false;

  const endAt = Date.now() + remaining * 1000;
  while (true) {
    if (typeof shouldCancel === "function" && shouldCancel()) {
      return true;
    }
    const msLeft = endAt - Date.now();
    if (msLeft <= 120) break;
    const secLeft = Math.max(1, Math.ceil(msLeft / 1000));
    if (typeof onTick === "function") {
      onTick(secLeft, state.rateLimit);
    }
    await new Promise((resolve) => setTimeout(resolve, Math.min(250, msLeft)));
  }
  return Boolean(typeof shouldCancel === "function" && shouldCancel());
}

function applyStyleSyncReport(report) {
  if (report && report.rate_limit) {
    state.rateLimit = report.rate_limit;
  }
  state.styleSync = report || null;
  if (state.project) {
    renderProjectBanner();
    renderStyleAnchorSection();
    renderCharacterGrid();
    renderLocationGrid();
  }
  notifyStyleSyncListeners();
}

async function fetchStyleSyncStatus() {
  if (!state.project || !state.project.id) {
    state.styleSync = null;
    return null;
  }
  try {
    const report = await apiFetch(
      `/api/projects/${encodeURIComponent(state.project.id)}/style-sync`
    );
    applyStyleSyncReport(report);
    return report;
  } catch (err) {
    console.warn("Could not fetch style-sync status:", err);
    return null;
  }
}

async function acknowledgeCurrentStyleSync() {
  if (!state.project) return;
  try {
    const report = await apiFetch(
      `/api/projects/${encodeURIComponent(state.project.id)}/style-sync/acknowledge`,
      { method: "POST" }
    );
    applyStyleSyncReport(report);
    showToast("Marked all current artwork as matching the active Style Bible.", "info");
  } catch (err) {
    showToast(`Failed to update style flag: ${err.message}`, "error");
  }
}
window.acknowledgeCurrentStyleSync = acknowledgeCurrentStyleSync;

function jumpToStyleRestyleBar() {
  switchStudioTab("cast-world");
  setTimeout(() => {
    document.getElementById("style-sync-restyle-bar")?.scrollIntoView({
      behavior: "smooth",
      block: "center"
    });
  }, 60);
}
window.jumpToStyleRestyleBar = jumpToStyleRestyleBar;

async function flushPendingStyleFormIfDirty() {
  if (!state.project || state.project.style_anchor?.is_locked || !state.styleFormDirty) {
    return false;
  }
  const artEl = document.getElementById("style-art-style");
  if (!artEl) return false;
  const savedStyle = await apiFetch(
    `/api/projects/${encodeURIComponent(state.project.id)}/style`,
    { method: "PUT", body: collectStyleFormPayload(false) }
  );
  state.project.style_anchor = savedStyle;
  state.styleFormDirty = false;
  const hint = document.getElementById("style-save-hint");
  if (hint) hint.textContent = "Auto-saved Style Settings ✓";
  await fetchStyleSyncStatus();
  return true;
}

function formatVersionOptionLabel(v, totalCount) {
  const styleFlag = v.in_current_style === false ? " [Old Style]" : "";
  const activeFlag = v.is_active ? " ★ Active" : "";
  return `#${v.index}/${totalCount} • ${v.kind} (${v.created_label})${styleFlag}${activeFlag}`;
}

async function selectCharacterSheetVersion(characterId, view = "turnaround", targetPath = "") {
  if (!state.project || !targetPath) return;
  const busyKey = `char:${characterId}`;
  state.busyKeys.add(busyKey);
  renderCharacterGrid();
  try {
    const res = await apiFetch(
      `/api/projects/${encodeURIComponent(state.project.id)}/characters/${encodeURIComponent(characterId)}/select-sheet`,
      { method: "POST", body: { path: targetPath, view } }
    );
    replaceCharacterInState(res.character);
    if (res.style_sync) applyStyleSyncReport(res.style_sync);
    else renderCharacterGrid();
    notifyListeners();
  } catch (err) {
    showToast(`Could not switch ${view} image: ${err.message}`, "error");
  } finally {
    state.busyKeys.delete(busyKey);
    renderCharacterGrid();
  }
}
window.selectCharacterSheetVersion = selectCharacterSheetVersion;

async function stepCharacterSheetVersion(characterId, view = "turnaround", delta = -1) {
  const sc = (state.styleSync?.characters || []).find((c) => c.id === characterId);
  if (!sc) return;
  const versions = (view === "expressions" ? sc.expression_versions : sc.turnaround_versions) || [];
  if (!versions.length) return;
  const activeIdx = versions.findIndex((v) => v.is_active);
  let targetIdx = activeIdx >= 0 ? activeIdx + delta : versions.length - 1;
  targetIdx = Math.max(0, Math.min(versions.length - 1, targetIdx));
  if (targetIdx === activeIdx) return;
  await selectCharacterSheetVersion(characterId, view, versions[targetIdx].path);
}
window.stepCharacterSheetVersion = stepCharacterSheetVersion;

async function deleteCharacterSheetFromDisk(characterId, view = "turnaround", targetPath = "") {
  if (!state.project || !targetPath) return;
  const fname = targetPath.split("/").pop() || targetPath;
  if (
    !confirm(
      `Permanently delete "${fname}" from your hard drive?\n\nThis removes the image file from disk and cannot be undone.`
    )
  ) {
    return;
  }
  const busyKey = `char:${characterId}`;
  state.busyKeys.add(busyKey);
  renderCharacterGrid();
  try {
    const res = await apiFetch(
      `/api/projects/${encodeURIComponent(state.project.id)}/characters/${encodeURIComponent(characterId)}/sheet-file?path=${encodeURIComponent(targetPath)}&view=${encodeURIComponent(view)}`,
      { method: "DELETE" }
    );
    replaceCharacterInState(res.character);
    if (res.style_sync) applyStyleSyncReport(res.style_sync);
    else renderCharacterGrid();
    notifyListeners();
    showToast(`Permanently deleted "${fname}" from hard drive.`, "info");
  } catch (err) {
    showToast(`Delete from HD failed: ${err.message}`, "error");
  } finally {
    state.busyKeys.delete(busyKey);
    renderCharacterGrid();
  }
}
window.deleteCharacterSheetFromDisk = deleteCharacterSheetFromDisk;

async function selectLocationSheetVersion(locationId, targetPath = "") {
  if (!state.project || !targetPath) return;
  const busyKey = `loc:${locationId}`;
  state.busyKeys.add(busyKey);
  renderLocationGrid();
  try {
    const res = await apiFetch(
      `/api/projects/${encodeURIComponent(state.project.id)}/locations/${encodeURIComponent(locationId)}/select-sheet`,
      { method: "POST", body: { path: targetPath } }
    );
    replaceLocationInState(res.location);
    if (res.style_sync) applyStyleSyncReport(res.style_sync);
    else renderLocationGrid();
    notifyListeners();
  } catch (err) {
    showToast(`Could not switch location image: ${err.message}`, "error");
  } finally {
    state.busyKeys.delete(busyKey);
    renderLocationGrid();
  }
}
window.selectLocationSheetVersion = selectLocationSheetVersion;

async function stepLocationSheetVersion(locationId, delta = -1) {
  const sl = (state.styleSync?.locations || []).find((l) => l.id === locationId);
  const versions = sl?.reference_versions || [];
  if (!versions.length) return;
  const activeIdx = versions.findIndex((v) => v.is_active);
  let targetIdx = activeIdx >= 0 ? activeIdx + delta : versions.length - 1;
  targetIdx = Math.max(0, Math.min(versions.length - 1, targetIdx));
  if (targetIdx === activeIdx) return;
  await selectLocationSheetVersion(locationId, versions[targetIdx].path);
}
window.stepLocationSheetVersion = stepLocationSheetVersion;

async function deleteLocationSheetFromDisk(locationId, targetPath = "") {
  if (!state.project || !targetPath) return;
  const fname = targetPath.split("/").pop() || targetPath;
  if (
    !confirm(
      `Permanently delete "${fname}" from your hard drive?\n\nThis removes the image file from disk and cannot be undone.`
    )
  ) {
    return;
  }
  const busyKey = `loc:${locationId}`;
  state.busyKeys.add(busyKey);
  renderLocationGrid();
  try {
    const res = await apiFetch(
      `/api/projects/${encodeURIComponent(state.project.id)}/locations/${encodeURIComponent(locationId)}/sheet-file?path=${encodeURIComponent(targetPath)}`,
      { method: "DELETE" }
    );
    replaceLocationInState(res.location);
    if (res.style_sync) applyStyleSyncReport(res.style_sync);
    else renderLocationGrid();
    notifyListeners();
    showToast(`Permanently deleted "${fname}" from hard drive.`, "info");
  } catch (err) {
    showToast(`Delete from HD failed: ${err.message}`, "error");
  } finally {
    state.busyKeys.delete(busyKey);
    renderLocationGrid();
  }
}
window.deleteLocationSheetFromDisk = deleteLocationSheetFromDisk;

async function attachStyleRefFromHistory(targetPath = "") {
  const chosen = targetPath || document.getElementById("style-history-select")?.value || "";
  if (!state.project || !chosen) return;
  try {
    const res = await apiFetch(
      `/api/projects/${encodeURIComponent(state.project.id)}/style/select-reference`,
      { method: "POST", body: { path: chosen } }
    );
    state.project.style_anchor = res.style_anchor;
    state.selectedStyleHistoryPath = chosen;
    if (res.style_sync) applyStyleSyncReport(res.style_sync);
    else renderStyleAnchorSection();
    showToast("Attached style reference image from project history.", "success");
  } catch (err) {
    showToast(`Could not attach style image: ${err.message}`, "error");
  }
}
window.attachStyleRefFromHistory = attachStyleRefFromHistory;

async function deleteStyleRefFromDisk(targetPath = "") {
  const chosen = targetPath || document.getElementById("style-history-select")?.value || "";
  if (!state.project || !chosen) return;
  const fname = chosen.split("/").pop() || chosen;
  if (
    !confirm(
      `Permanently delete style image "${fname}" from your hard drive?\n\nThis removes the file from disk and cannot be undone.`
    )
  ) {
    return;
  }
  try {
    const res = await apiFetch(
      `/api/projects/${encodeURIComponent(state.project.id)}/style/reference-file?path=${encodeURIComponent(chosen)}`,
      { method: "DELETE" }
    );
    state.project.style_anchor = res.style_anchor;
    if (state.selectedStyleHistoryPath === chosen) {
      state.selectedStyleHistoryPath = "";
    }
    if (res.style_sync) applyStyleSyncReport(res.style_sync);
    else renderStyleAnchorSection();
    showToast(`Permanently deleted "${fname}" from hard drive.`, "info");
  } catch (err) {
    showToast(`Delete from HD failed: ${err.message}`, "error");
  }
}
window.deleteStyleRefFromDisk = deleteStyleRefFromDisk;

async function restyleCharacter(characterId, target = "both", silentToast = false) {
  if (!state.project) return;
  if (!state.aiReady) {
    showToast("Restyling requires Google Cloud connection.", "info");
    return;
  }
  await flushPendingStyleFormIfDirty();
  const busyKey = `char:${characterId}`;
  state.busyKeys.add(busyKey);
  renderCharacterGrid();

  try {
    const res = await apiFetch(
      `/api/projects/${encodeURIComponent(state.project.id)}/characters/${encodeURIComponent(characterId)}/restyle`,
      { method: "POST", body: { target } }
    );
    replaceCharacterInState(res.character);
    if (res.rate_limit) state.rateLimit = res.rate_limit;
    if (res.style_sync) state.styleSync = res.style_sync;
    renderProjectBanner();
    renderStyleAnchorSection();
    renderCharacterGrid();
    notifyListeners();
    notifyStyleSyncListeners();
    if (!silentToast) {
      showToast(`Restyled ${res.character.name} (poses preserved)!`, "success");
    }
  } catch (err) {
    if (!silentToast) showToast(`Character restyle failed: ${err.message}`, "error");
    throw err;
  } finally {
    state.busyKeys.delete(busyKey);
    renderCharacterGrid();
  }
}
window.restyleCharacter = restyleCharacter;

async function restyleLocation(locationId, silentToast = false) {
  if (!state.project) return;
  if (!state.aiReady) {
    showToast("Restyling requires Google Cloud connection.", "info");
    return;
  }
  await flushPendingStyleFormIfDirty();
  const busyKey = `loc:${locationId}`;
  state.busyKeys.add(busyKey);
  renderLocationGrid();

  try {
    const res = await apiFetch(
      `/api/projects/${encodeURIComponent(state.project.id)}/locations/${encodeURIComponent(locationId)}/restyle`,
      { method: "POST", body: {} }
    );
    replaceLocationInState(res.location);
    if (res.rate_limit) state.rateLimit = res.rate_limit;
    if (res.style_sync) state.styleSync = res.style_sync;
    renderProjectBanner();
    renderStyleAnchorSection();
    renderLocationGrid();
    notifyListeners();
    notifyStyleSyncListeners();
    if (!silentToast) {
      showToast(`Restyled location "${res.location.name}" (layout preserved)!`, "success");
    }
  } catch (err) {
    if (!silentToast) showToast(`Location restyle failed: ${err.message}`, "error");
    throw err;
  } finally {
    state.busyKeys.delete(busyKey);
    renderLocationGrid();
  }
}
window.restyleLocation = restyleLocation;

async function restyleSinglePanel(panelId, candidatePath = null, extraInstructions = "", silentToast = false) {
  if (!state.project) return null;
  if (!state.aiReady) {
    showToast("Restyling requires Google Cloud connection.", "info");
    return null;
  }
  await flushPendingStyleFormIfDirty();
  const res = await apiFetch(
    `/api/projects/${encodeURIComponent(state.project.id)}/panels/${encodeURIComponent(panelId)}/restyle`,
    {
      method: "POST",
      body: {
        candidate_path: candidatePath || null,
        auto_approve: true,
        extra_instructions: extraInstructions
      }
    }
  );
  updatePanelInProject(res.panel);
  (state.project.pages || []).forEach((pg) => {
    (pg.slots || []).forEach((slot) => {
      if (slot.panel_id === panelId && slot.image_path) {
        slot.image_path = null;
      }
    });
  });
  if (res.rate_limit) state.rateLimit = res.rate_limit;
  if (res.style_sync) state.styleSync = res.style_sync;
  renderProjectBanner();
  renderStyleAnchorSection();
  notifyListeners();
  notifyStyleSyncListeners();
  if (!silentToast) {
    showToast(
      `Restyled Panel ${res.panel.page_number}.${res.panel.panel_order} into new style (pose & framing locked)!`,
      "success"
    );
  }
  return res;
}

function stopBatchRestyleCascade() {
  if (state.batchRestyling) {
    state.cancelBatchRestyle = true;
    renderStyleAnchorSection();
    showToast("Stopping after current step...", "info");
  }
}
window.stopBatchRestyleCascade = stopBatchRestyleCascade;

async function runBatchRestyleCascade(forceAll = false) {
  if (!state.project || state.batchRestyling) return;
  if (!state.aiReady) {
    showToast("Connect to Google Cloud AI before running 1-Click Restyle.", "info");
    return;
  }

  if (!state.project.style_anchor?.is_locked) {
    try {
      const savedStyle = await apiFetch(
        `/api/projects/${encodeURIComponent(state.project.id)}/style`,
        { method: "PUT", body: collectStyleFormPayload(false) }
      );
      state.project.style_anchor = savedStyle;
      state.styleFormDirty = false;
      const hint = document.getElementById("style-save-hint");
      if (hint) hint.textContent = "";
    } catch (err) {
      showToast(`Could not save style settings: ${err.message}`, "error");
      return;
    }
  }

  const report = (await fetchStyleSyncStatus()) || state.styleSync;
  if (!report) return;

  const tasks = [];
  const staleStyleRefs = report.style_refs?.out_of_sync_paths?.length || 0;
  const totalStyleRefs = report.style_refs?.paths?.length || 0;
  if (forceAll ? totalStyleRefs > 0 : staleStyleRefs > 0) {
    tasks.push({
      kind: "style_refs",
      label: "Style Anchor Reference Frame(s)"
    });
  }

  for (const ch of report.characters || []) {
    const hasAny = ch.has_turnaround || ch.has_expressions;
    if (!hasAny) continue;
    if (forceAll || ch.any_out_of_sync) {
      let target = "both";
      if (!forceAll) {
        if (ch.turnaround_out_of_sync && !ch.expressions_out_of_sync) target = "turnaround";
        else if (!ch.turnaround_out_of_sync && ch.expressions_out_of_sync) target = "expressions";
      }
      tasks.push({
        kind: "character",
        id: ch.id,
        target,
        label: `Character Sheet: ${ch.name}`
      });
    }
  }

  for (const loc of report.locations || []) {
    if (!loc.has_reference) continue;
    if (forceAll || loc.reference_out_of_sync) {
      tasks.push({
        kind: "location",
        id: loc.id,
        label: `Location Sheet: ${loc.name}`
      });
    }
  }

  for (const pn of report.panels || []) {
    if (!pn.source_image_path) continue;
    if (forceAll || pn.out_of_sync) {
      tasks.push({
        kind: "panel",
        id: pn.id,
        sourcePath: pn.source_image_path,
        label: `Panel ${pn.page_number}.${pn.panel_order}`
      });
    }
  }

  if (!tasks.length) {
    showToast("All existing visual assets are already synced with the current Style Bible!", "info");
    return;
  }

  state.batchRestyling = true;
  state.cancelBatchRestyle = false;
  let completed = 0;
  let errors = 0;

  // Poll backend rate-limit telemetry every 1.5s while in-flight so any 429 retry wait is visible live!
  const pollTimer = setInterval(async () => {
    if (!state.batchRestyling) return;
    const rl = await fetchRateLimitStatus();
    if (state.batchRestyleProgress && rl) {
      if (rl.waiting_reason === "429_backoff" && rl.next_slot_in_sec > 0) {
        state.batchRestyleProgress.subStatus = `Vertex AI 429 limit hit — cooling down ${Math.ceil(rl.next_slot_in_sec)}s before automatic retry (adapted to ${rl.effective_rpm} RPM)...`;
        renderStyleAnchorSection();
      } else if (rl.waiting_reason === "pacing" && rl.next_slot_in_sec > 0) {
        state.batchRestyleProgress.subStatus = `Quota pacer waiting ${Math.ceil(rl.next_slot_in_sec)}s for safe image slot (${rl.effective_rpm} RPM)...`;
        renderStyleAnchorSection();
      } else if (state.batchRestyleProgress.phase === "rendering" && state.batchRestyleProgress.subStatus) {
        state.batchRestyleProgress.subStatus = "";
        renderStyleAnchorSection();
      }
    }
  }, 1500);

  try {
    for (let i = 0; i < tasks.length; i++) {
      if (state.cancelBatchRestyle) break;
      const t = tasks[i];

      // Pre-flight check & visual countdown until exact next safe quota slot opens
      const cancelledDuringWait = await waitForNextQuotaSlot(
        (secLeft, rlInfo) => {
          state.batchRestyleProgress = {
            current: i + 1,
            total: tasks.length,
            label: t.label,
            phase: "cooldown",
            subStatus: `Quota pacer cooldown: next slot opens in ${secLeft}s (${rlInfo?.effective_rpm || 6} RPM)...`
          };
          renderStyleAnchorSection();
        },
        () => state.cancelBatchRestyle
      );
      if (cancelledDuringWait || state.cancelBatchRestyle) break;

      state.batchRestyleProgress = {
        current: i + 1,
        total: tasks.length,
        label: t.label,
        phase: "rendering",
        subStatus: ""
      };
      renderStyleAnchorSection();
      notifyStyleSyncListeners();

      try {
        if (t.kind === "style_refs") {
          const res = await apiFetch(
            `/api/projects/${encodeURIComponent(state.project.id)}/style/restyle-references`,
            { method: "POST", body: { force: forceAll } }
          );
          state.project.style_anchor = res.style_anchor;
          if (res.rate_limit) state.rateLimit = res.rate_limit;
          if (res.style_sync) state.styleSync = res.style_sync;
        } else if (t.kind === "character") {
          await restyleCharacter(t.id, t.target, true);
        } else if (t.kind === "location") {
          await restyleLocation(t.id, true);
        } else if (t.kind === "panel") {
          await restyleSinglePanel(t.id, t.sourcePath, "", true);
        }
        completed++;
      } catch (stepErr) {
        errors++;
        console.error(`Restyle failed on ${t.label}:`, stepErr);
        showToast(`Failed on ${t.label}: ${stepErr.message}`, "error");
      }
    }
  } finally {
    clearInterval(pollTimer);
    const wasCancelled = state.cancelBatchRestyle;
    state.batchRestyling = false;
    state.cancelBatchRestyle = false;
    state.batchRestyleProgress = null;
    await fetchStyleSyncStatus();
    notifyListeners();

    if (wasCancelled) {
      showToast(
        `Paused restyle (${completed}/${tasks.length} saved). Click 1-Click Restyle anytime to resume remaining assets!`,
        "info"
      );
    } else if (errors === 0) {
      showToast(
        `Restyled all ${completed} asset(s) to the new style while preserving poses & layouts!`,
        "success"
      );
    } else {
      showToast(`Restyle finished: ${completed} saved, ${errors} failed (click again to retry remaining).`, "info");
    }
  }
}
window.runBatchRestyleCascade = runBatchRestyleCascade;

// ---------------------------------------------------------------------------
// Health & Project Lifecycle
// ---------------------------------------------------------------------------

function ensureOfflineBannerElement() {
  let banner = document.getElementById("local-offline-banner");
  if (banner) return banner;

  banner = document.createElement("div");
  banner.id = "local-offline-banner";
  banner.className = "hidden max-w-7xl mx-auto px-4 sm:px-6 pt-3";

  const studioView = document.getElementById("studio-workspace");
  const emptyView = document.getElementById("empty-workspace-view");
  const anchor = studioView || emptyView;
  if (anchor && anchor.parentNode) {
    anchor.parentNode.insertBefore(banner, anchor);
  } else {
    document.body.prepend(banner);
  }
  return banner;
}

function notifyConnectivityListeners() {
  const payload = {
    backendOnline: state.backendOnline,
    aiReady: state.aiReady,
    forceOffline: state.forceOffline,
    offlineReason: state.offlineReason
  };
  connectivityListeners.forEach((fn) => {
    try {
      fn(payload);
    } catch (err) {
      console.error("Connectivity listener error:", err);
    }
  });
}

function renderConnectivityUI() {
  const badge = document.getElementById("health-badge");
  const banner = ensureOfflineBannerElement();

  if (badge) {
    badge.style.cursor = "pointer";
    if (!state.backendOnline) {
      badge.textContent = "Backend Stopped • Click to Retry";
      badge.title = "Local FastAPI server is not responding. Start ./start_studio.sh and click to retry.";
      badge.className =
        "text-xs px-3 py-1.5 rounded-full bg-rose-950 text-rose-300 border border-rose-800 whitespace-nowrap select-none";
    } else if (state.aiReady) {
      badge.textContent = `API Ready • ${state.imageModel}`;
      badge.title = `Connected to Google Cloud AI (${state.imageModel} | ${state.textModel}). Click to switch to Local-Only (Offline) Mode.`;
      badge.className =
        "text-xs px-3 py-1.5 rounded-full bg-emerald-950/90 hover:bg-emerald-900/90 text-emerald-300 border border-emerald-800/80 whitespace-nowrap transition select-none";
    } else {
      badge.textContent = state.forceOffline ? "Local Mode (Offline Toggle)" : "Local Mode • No Cloud AI";
      badge.title = `${state.offlineReason || "Google Cloud AI unreachable."} Click to re-check connection or exit Offline Mode.`;
      badge.className =
        "text-xs px-3 py-1.5 rounded-full bg-amber-950/95 hover:bg-amber-900/90 text-amber-300 border border-amber-700/90 whitespace-nowrap transition select-none";
    }
  }

  if (banner) {
    if (!state.backendOnline) {
      banner.classList.remove("hidden");
      banner.innerHTML = `
        <div class="rounded-2xl bg-rose-950/80 border border-rose-700/80 px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs text-rose-100 shadow-lg">
          <div class="flex items-center gap-2.5">
            <span class="text-base">&#x26A0;</span>
            <div>
              <strong class="font-bold text-rose-200">Local FastAPI Backend Unreachable.</strong>
              <span class="text-rose-200/90 ml-1">Make sure <code class="px-1.5 py-0.5 rounded bg-black/40 font-mono">./start_studio.sh</code> is running locally, then retry.</span>
            </div>
          </div>
          <button type="button" onclick="window.ComicForge.checkHealth(true)"
            class="rounded-lg bg-rose-500 hover:bg-rose-400 text-zinc-950 font-bold px-3 py-1.5 text-xs transition">
            Retry Local Backend
          </button>
        </div>
      `;
    } else if (!state.aiReady && !state.offlineBannerDismissed) {
      const reasonText = escapeHtml(
        state.offlineReason || "Google Cloud Vertex AI / Gemini is currently unreachable."
      );
      const actionBtnHtml = state.forceOffline
        ? `<button type="button" onclick="window.ComicForge.toggleOfflineMode(false)"
             class="rounded-lg bg-amber-500 hover:bg-amber-400 text-zinc-950 font-bold px-3 py-1.5 text-xs transition">
             Reconnect Cloud AI
           </button>`
        : `<button type="button" onclick="window.ComicForge.checkHealth(true)"
             class="rounded-lg bg-amber-500 hover:bg-amber-400 text-zinc-950 font-bold px-3 py-1.5 text-xs transition">
             &#x21BB; Retry Cloud Connection
           </button>`;

      banner.classList.remove("hidden");
      banner.innerHTML = `
        <div class="rounded-2xl bg-amber-950/75 border border-amber-600/70 px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs text-amber-100 shadow-lg">
          <div class="space-y-0.5 max-w-4xl">
            <div class="font-bold text-amber-300 flex items-center gap-2">
              <span>&#x1F4BB; Working Locally (Offline Mode) — You can open &amp; edit saved projects locally</span>
            </div>
            <p class="text-amber-100/90 leading-relaxed">
              ${reasonText}
              <strong>Available offline:</strong> opening/creating projects, uploading PNGs, manual script &amp; storyboard editing, panel selection/approval, cached <code class="text-amber-300">rembg</code> cutouts, Page Layout &amp; Speech Bubbles, and <strong>300 DPI PDF/CBZ export</strong>. AI generation buttons are paused until Google Cloud reconnects.
            </p>
          </div>
          <div class="flex items-center gap-2 shrink-0">
            ${actionBtnHtml}
            <button type="button" id="dismiss-offline-banner-btn"
              title="Hide banner (status remains visible in top-right badge)"
              class="rounded-lg bg-zinc-900/90 hover:bg-zinc-800 text-zinc-300 border border-zinc-700 px-2.5 py-1.5 text-xs transition">
              Hide
            </button>
          </div>
        </div>
      `;
      document.getElementById("dismiss-offline-banner-btn")?.addEventListener("click", () => {
        state.offlineBannerDismissed = true;
        banner.classList.add("hidden");
      });
    } else {
      banner.classList.add("hidden");
    }
  }

  // Auto-uncheck auto-generate checkboxes when offline so creating characters/locations offline never errors
  const charAuto = document.getElementById("char-autogen-checkbox");
  if (charAuto && !state.aiReady) {
    charAuto.checked = false;
  }
  const locAuto = document.getElementById("loc-autogen-checkbox");
  if (locAuto && !state.aiReady) {
    locAuto.checked = false;
  }

  // Re-render active project controls so AI buttons reflect live online/offline availability
  if (state.project) {
    renderStyleAnchorSection();
    renderCharacterGrid();
    renderLocationGrid();
  }
  notifyConnectivityListeners();
}

async function toggleOfflineMode(enableOffline) {
  try {
    const data = await apiFetch("/api/system/offline-mode", {
      method: "POST",
      body: { offline: Boolean(enableOffline) }
    });
    const prevAiReady = state.aiReady;
    state.backendOnline = true;
    state.aiReady = Boolean(data.ai_ready ?? data.gemini_configured);
    state.forceOffline = Boolean(data.force_offline);
    state.offlineReason = data.offline_reason || "";
    state.imageModel = data.image_model || state.imageModel;
    state.textModel = data.text_model || state.textModel;
    if (data.rate_limit) state.rateLimit = data.rate_limit;
    if (!state.aiReady) state.offlineBannerDismissed = false;
    renderConnectivityUI();

    if (state.forceOffline) {
      showToast("Switched to Local-Only (Offline) Mode. You can safely edit & export saved projects locally.", "info");
    } else if (state.aiReady && !prevAiReady) {
      showToast("Reconnected to Google Cloud AI! AI generation unlocked.", "success");
    } else if (!state.aiReady) {
      showToast(state.offlineReason || "Still offline — continuing in Local Mode.", "info");
    }
  } catch (err) {
    showToast(`Could not toggle offline mode: ${err.message}`, "error");
  }
}

async function checkHealth(forceRefresh = false) {
  const prevBackend = state.backendOnline;
  const prevAiReady = state.aiReady;
  try {
    const url = forceRefresh ? "/api/health?refresh=true" : "/api/health";
    const data = await apiFetch(url);
    state.backendOnline = true;
    state.aiReady = Boolean(data.ai_ready !== undefined ? data.ai_ready : data.gemini_configured);
    state.forceOffline = Boolean(data.force_offline);
    state.offlineReason = data.offline_reason || "";
    state.imageModel = data.image_model || state.imageModel;
    state.textModel = data.text_model || state.textModel;

    if (prevAiReady && !state.aiReady) {
      state.offlineBannerDismissed = false;
    }
    renderConnectivityUI();

    // If backend just recovered from being stopped, automatically reload the user's saved projects!
    if (!prevBackend && state.backendOnline && !state.project) {
      await refreshProjectList();
    } else if (forceRefresh) {
      if (state.aiReady) {
        showToast(`Connected to Google Cloud AI (${state.imageModel}).`, "success");
      } else {
        state.offlineBannerDismissed = false;
        renderConnectivityUI();
        showToast("Working locally — Google Cloud AI is unreachable.", "info");
      }
    }
  } catch (_) {
    state.backendOnline = false;
    state.aiReady = false;
    renderConnectivityUI();
  }
}

async function refreshProjectList(preferredProjectId = null) {
  state.projects = await apiFetch("/api/projects");
  renderProjectSelector();

  const savedId = preferredProjectId || localStorage.getItem("comicforge_active_project_id");
  const target = state.projects.find((p) => p.id === savedId) || state.projects[0] || null;

  if (target) {
    await selectProject(target.id);
  } else {
    state.project = null;
    window.currentProject = null;
    localStorage.removeItem("comicforge_active_project_id");
    renderWorkspaceVisibility();
  }
}

async function selectProject(projectId) {
  if (!projectId) return;
  try {
    state.project = await apiFetch(`/api/projects/${encodeURIComponent(projectId)}`);
    window.currentProject = state.project;
    localStorage.setItem("comicforge_active_project_id", state.project.id);
    state.styleSync = null;
    state.styleFormDirty = false;
    const hintEl = document.getElementById("style-save-hint");
    if (hintEl) hintEl.textContent = "";
    renderProjectSelector();
    renderWorkspaceVisibility();
    renderActiveProject();
    await fetchStyleSyncStatus();
  } catch (err) {
    showToast(`Failed to load project: ${err.message}`, "error");
  }
}

async function reloadSavedProject(askConfirmation = true) {
  if (!state.project || !state.project.id) return null;
  if (
    askConfirmation &&
    !confirm(`Discard unsaved changes and restore "${state.project.title}" from the last saved version on disk?`)
  ) {
    return null;
  }
  try {
    const fresh = await apiFetch(`/api/projects/${encodeURIComponent(state.project.id)}`);
    state.project = fresh;
    window.currentProject = fresh;
    state.styleFormDirty = false;
    const hintEl = document.getElementById("style-save-hint");
    if (hintEl) hintEl.textContent = "";
    renderProjectSelector();
    renderActiveProject();
    await fetchStyleSyncStatus();
    showToast(`Restored "${fresh.title}" from saved project.`, "info");
    return fresh;
  } catch (err) {
    showToast(`Failed to reload saved project: ${err.message}`, "error");
    return null;
  }
}

function ensureDarkSelectDropdownStyles() {
  if (document.getElementById("cf-dark-select-fix")) return;
  const styleEl = document.createElement("style");
  styleEl.id = "cf-dark-select-fix";
  styleEl.textContent = `
    html, select {
      color-scheme: dark;
    }
    select option,
    select optgroup {
      background-color: #18181b !important;
      color: #f4f4f5 !important;
    }
    #project-selector {
      color-scheme: dark;
    }
    #project-selector option {
      background-color: #09090b !important;
      color: #f4f4f5 !important;
      font-weight: 600;
      padding: 6px 10px;
    }
  `;
  document.head.appendChild(styleEl);
}

function ensureGlobalRevertButton() {
  let revertBtn = document.getElementById("reload-saved-project-btn");
  if (revertBtn) return revertBtn;

  const deleteBtn = document.getElementById("delete-project-btn");
  const selector = document.getElementById("project-selector");
  const anchor = deleteBtn || selector;
  if (!anchor || !anchor.parentNode) return null;

  revertBtn = document.createElement("button");
  revertBtn.id = "reload-saved-project-btn";
  revertBtn.type = "button";
  revertBtn.title = "Discard unsaved edits and reload project from disk";
  revertBtn.className =
    "ml-1 px-2 py-0.5 rounded-md bg-zinc-800/90 hover:bg-amber-500/20 text-zinc-300 hover:text-amber-300 border border-zinc-700/80 text-[11px] font-semibold transition whitespace-nowrap";
  revertBtn.innerHTML = "&#x21BA; Revert";
  revertBtn.addEventListener("click", () => reloadSavedProject(true));

  anchor.parentNode.insertBefore(revertBtn, anchor.nextSibling);
  return revertBtn;
}

function ensureGlobalSaveAsButton() {
  let saveAsBtn = document.getElementById("save-as-project-btn");
  if (saveAsBtn) return saveAsBtn;

  const revertBtn = ensureGlobalRevertButton();
  const deleteBtn = document.getElementById("delete-project-btn");
  const selector = document.getElementById("project-selector");
  const anchor = revertBtn || deleteBtn || selector;
  if (!anchor || !anchor.parentNode) return null;

  saveAsBtn = document.createElement("button");
  saveAsBtn.id = "save-as-project-btn";
  saveAsBtn.type = "button";
  saveAsBtn.title = "Save As / Clone current project into a new workspace (Ctrl+Shift+S)";
  saveAsBtn.className =
    "ml-1 px-2.5 py-0.5 rounded-md bg-amber-500/15 hover:bg-amber-500 text-amber-300 hover:text-zinc-950 border border-amber-500/40 text-[11px] font-bold transition whitespace-nowrap";
  saveAsBtn.innerHTML = "&#x29C9; Save As...";
  saveAsBtn.addEventListener("click", () => openSaveAsModal());

  anchor.parentNode.insertBefore(saveAsBtn, anchor.nextSibling);
  return saveAsBtn;
}

function renderProjectSelector() {
  ensureDarkSelectDropdownStyles();
  const selector = document.getElementById("project-selector");
  const deleteBtn = document.getElementById("delete-project-btn");
  const revertBtn = ensureGlobalRevertButton();
  const saveAsBtn = ensureGlobalSaveAsButton();

  if (!state.projects.length) {
    selector.innerHTML = `<option value="" style="background-color:#18181b;color:#a1a1aa;">No projects yet</option>`;
    deleteBtn.classList.add("hidden");
    if (revertBtn) revertBtn.classList.add("hidden");
    if (saveAsBtn) saveAsBtn.classList.add("hidden");
    return;
  }

  selector.innerHTML = state.projects
    .map((p) => {
      const selected = state.project && state.project.id === p.id ? "selected" : "";
      return `<option value="${escapeHtml(p.id)}" style="background-color:#18181b;color:#f4f4f5;" ${selected}>${escapeHtml(p.title)}</option>`;
    })
    .join("");

  deleteBtn.classList.toggle("hidden", !state.project);
  if (revertBtn) revertBtn.classList.toggle("hidden", !state.project);
  if (saveAsBtn) saveAsBtn.classList.toggle("hidden", !state.project);
}

function renderWorkspaceVisibility() {
  const emptyView = document.getElementById("empty-workspace-view");
  const studioView = document.getElementById("studio-workspace");
  if (!state.project) {
    emptyView.classList.remove("hidden");
    studioView.classList.add("hidden");
  } else {
    emptyView.classList.add("hidden");
    studioView.classList.remove("hidden");
  }
}

// ---------------------------------------------------------------------------
// Tab Navigation
// ---------------------------------------------------------------------------

function switchStudioTab(tabKey) {
  const prevTab = state.activeTab;
  state.activeTab = tabKey;
  document.querySelectorAll(".workflow-tab").forEach((btn) => {
    const isActive = btn.dataset.tab === tabKey;
    btn.className = isActive
      ? "workflow-tab group relative flex items-center gap-2 px-4 py-3 text-xs sm:text-sm font-semibold border-b-2 border-amber-500 text-amber-400 whitespace-nowrap transition"
      : "workflow-tab group relative flex items-center gap-2 px-4 py-3 text-xs sm:text-sm font-medium border-b-2 border-transparent text-zinc-400 hover:text-zinc-200 whitespace-nowrap transition";
  });

  document.querySelectorAll(".tab-panel").forEach((panel) => {
    panel.classList.toggle("hidden", panel.id !== `tab-${tabKey}`);
  });

  tabChangeListeners.forEach((fn) => {
    try {
      fn(tabKey, prevTab);
    } catch (err) {
      console.error("Tab listener error:", err);
    }
  });
}
window.switchStudioTab = switchStudioTab;

// ---------------------------------------------------------------------------
// Master Render for Active Project
// ---------------------------------------------------------------------------

function renderActiveProject() {
  if (!state.project) return;
  renderProjectBanner();
  renderStyleAnchorSection();
  renderCharacterGrid();
  renderLocationGrid();

  projectRenderListeners.forEach((fn) => {
    try {
      fn(state.project);
    } catch (err) {
      console.error("Project render listener error:", err);
    }
  });
}

function renderProjectBanner() {
  const p = state.project;
  if (!p) return;

  document.getElementById("project-banner-title").textContent = p.title;
  document.getElementById("project-banner-id").textContent = p.id;
  document.getElementById("project-banner-synopsis").textContent =
    p.synopsis || "No synopsis set — lock your global style, characters, and recurring locations below.";

  const chars = p.characters || [];
  const locs = p.locations || [];
  const pages = p.pages || [];
  const panels = p.panels || [];

  const lockedChars = chars.filter((c) => c.is_locked).length;
  const lockedLocs = locs.filter((l) => l.is_locked).length;
  const styleLocked = Boolean(p.style_anchor?.is_locked);

  const approvedPanels = panels.filter((pn) => Boolean(pn.approved_image_path)).length;

  document.getElementById("badge-cast-count").textContent = `${chars.length}C • ${locs.length}L`;
  const sbBadge = document.getElementById("badge-storyboard-count");
  if (sbBadge) {
    sbBadge.textContent = `${pages.length}P • ${panels.length}Pn`;
  }
  const psBadge = document.getElementById("badge-panel-studio-count");
  if (psBadge) {
    psBadge.textContent = `${approvedPanels}/${panels.length} ✓`;
  }
  const plBadge = document.getElementById("badge-page-layout-count");
  if (plBadge) {
    const exportedPages = pages.filter((pg) => Boolean(pg.exported_image_path)).length;
    plBadge.textContent = exportedPages > 0 ? `${pages.length}P • PDF✓` : `${pages.length}P`;
  }

  const pillsEl = document.getElementById("readiness-pills");
  pillsEl.innerHTML = `
    <span class="px-2.5 py-1 rounded-full border text-[11px] font-semibold ${
      styleLocked
        ? "bg-emerald-950/70 border-emerald-800 text-emerald-300"
        : "bg-zinc-950 border-zinc-800 text-zinc-400"
    }">
      ${styleLocked ? "&#x1F512; Style Locked" : "Style Unlocked"}
    </span>
    <span class="px-2.5 py-1 rounded-full border text-[11px] font-semibold ${
      lockedChars > 0
        ? "bg-emerald-950/70 border-emerald-800 text-emerald-300"
        : "bg-zinc-950 border-zinc-800 text-zinc-400"
    }">
      Cast Locked: ${lockedChars}/${chars.length}
    </span>
    <span class="px-2.5 py-1 rounded-full border text-[11px] font-semibold ${
      lockedLocs > 0
        ? "bg-emerald-950/70 border-emerald-800 text-emerald-300"
        : "bg-zinc-950 border-zinc-800 text-zinc-400"
    }">
      Locations Locked: ${lockedLocs}/${locs.length}
    </span>
    <span class="px-2.5 py-1 rounded-full border text-[11px] font-semibold ${
      panels.length > 0
        ? "bg-amber-950/70 border-amber-800/80 text-amber-300"
        : "bg-zinc-950 border-zinc-800 text-zinc-500"
    }">
      Storyboard: ${panels.length} panel${panels.length === 1 ? "" : "s"}
    </span>
    <span class="px-2.5 py-1 rounded-full border text-[11px] font-semibold ${
      panels.length > 0 && approvedPanels === panels.length
        ? "bg-emerald-950/80 border-emerald-700 text-emerald-300"
        : approvedPanels > 0
        ? "bg-amber-950/70 border-amber-800/80 text-amber-300"
        : "bg-zinc-950 border-zinc-800 text-zinc-500"
    }">
      Panels Approved: ${approvedPanels}/${panels.length}
    </span>
    ${
      state.styleSync && state.styleSync.out_of_sync_count > 0
        ? `<button type="button" onclick="window.jumpToStyleRestyleBar()"
             class="px-2.5 py-1 rounded-full border text-[11px] font-bold bg-amber-500/20 hover:bg-amber-500/30 border-amber-500/70 text-amber-300 transition">
             &#x1F3A8; Style Changed: ${state.styleSync.out_of_sync_count} to restyle
           </button>`
        : ""
    }
  `;
}

// ---------------------------------------------------------------------------
// 1A. Global Style Anchor Section
// ---------------------------------------------------------------------------

function buildPacerSelectHtml() {
  const curRpm = Number(state.rateLimit?.effective_rpm || 6);
  const adapted =
    state.rateLimit &&
    state.rateLimit.configured_rpm &&
    state.rateLimit.effective_rpm < state.rateLimit.configured_rpm;
  const presets = [
    { rpm: 10, label: "10 RPM (~6s • Fast)" },
    { rpm: 6, label: "6 RPM (~10s • Balanced)" },
    { rpm: 4, label: "4 RPM (~15s • Safe)" },
    { rpm: 3, label: "3 RPM (~20s • Auto-Safe)" },
    { rpm: 2, label: "2 RPM (~30s • Strict Quota)" }
  ];
  const hasMatch = presets.some((p) => p.rpm === curRpm);
  const list = hasMatch
    ? presets
    : [{ rpm: curRpm, label: `${curRpm} RPM (~${Math.round(60 / Math.max(1, curRpm))}s)` }, ...presets];

  return `
    <label class="inline-flex items-center gap-1.5 text-[11px] text-zinc-300 bg-zinc-950/90 border border-zinc-800 rounded-xl px-2.5 py-1.5">
      <span class="font-mono text-[10px] uppercase tracking-wider text-zinc-400">${adapted ? "429 Adapted:" : "Quota Pacer:"}</span>
      <select onchange="window.setRateLimitRpm(this.value)"
        title="Automatic spacing between image generations to prevent Vertex AI 429 RESOURCE_EXHAUSTED errors"
        class="bg-transparent text-amber-300 font-semibold text-[11px] focus:outline-none cursor-pointer">
        ${list
          .map(
            (p) =>
              `<option value="${p.rpm}" style="background-color:#18181b;color:#f4f4f5;" ${
                p.rpm === curRpm ? "selected" : ""
              }>${escapeHtml(p.label)}</option>`
          )
          .join("")}
      </select>
    </label>
  `;
}

function renderStyleSyncActionBar() {
  const formEl = document.getElementById("style-form");
  if (!formEl || !formEl.parentNode) return;

  let bar = document.getElementById("style-sync-restyle-bar");
  if (!bar) {
    bar = document.createElement("div");
    bar.id = "style-sync-restyle-bar";
    bar.className = "col-span-full w-full mb-4";
    bar.style.gridColumn = "1 / -1";
    bar.style.width = "100%";
    formEl.parentNode.insertBefore(bar, formEl);
  }

  const sync = state.styleSync;
  if (!sync || sync.total_existing_assets === 0) {
    bar.innerHTML = `
      <div class="rounded-xl bg-zinc-950/70 border border-zinc-800/80 px-3.5 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
        <span class="text-zinc-400 text-[11px]">Automatic 429 Quota Pacer active for all image generations.</span>
        ${buildPacerSelectHtml()}
      </div>
    `;
    bar.classList.remove("hidden");
    return;
  }

  bar.classList.remove("hidden");
  const aiOffline = !state.aiReady;

  if (state.batchRestyling && state.batchRestyleProgress) {
    const { current, total, label, phase, subStatus } = state.batchRestyleProgress;
    const pct = Math.round((current / Math.max(1, total)) * 100);
    const isCooldown = phase === "cooldown";
    bar.innerHTML = `
      <div class="rounded-2xl bg-amber-950/75 border border-amber-500/70 p-4 space-y-2.5 shadow-lg">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="space-y-0.5">
            <div class="flex items-center gap-2.5 text-xs font-bold text-amber-200">
              <span class="w-4 h-4 border-2 border-amber-400 border-t-transparent rounded-full animate-spin shrink-0"></span>
              <span>${isCooldown ? "Preparing Next Slot" : "Restyling"} (${current}/${total}): ${escapeHtml(label)}</span>
            </div>
            ${
              subStatus
                ? `<div class="text-[11px] font-mono text-amber-300/95 pl-6">${escapeHtml(subStatus)}</div>`
                : `<div class="text-[11px] text-zinc-300/85 pl-6">Each completed image is saved immediately — safe to pause &amp; resume anytime.</div>`
            }
          </div>
          <div class="flex items-center gap-2">
            ${buildPacerSelectHtml()}
            <button type="button" onclick="window.stopBatchRestyleCascade()"
              ${state.cancelBatchRestyle ? "disabled" : ""}
              class="rounded-lg bg-zinc-900 hover:bg-rose-950 text-zinc-200 hover:text-rose-200 border border-zinc-700 px-3 py-1.5 text-xs font-semibold transition disabled:opacity-50">
              ${state.cancelBatchRestyle ? "Stopping..." : "Stop After Current"}
            </button>
          </div>
        </div>
        <div class="w-full h-2 rounded-full bg-zinc-950 overflow-hidden border border-zinc-800">
          <div class="h-full bg-gradient-to-r from-amber-500 to-emerald-400 transition-all duration-300" style="width:${pct}%"></div>
        </div>
      </div>
    `;
    return;
  }

  if (sync.out_of_sync_count > 0) {
    const c = sync.counts || {};
    const parts = [];
    if (c.style_refs?.out_of_sync) parts.push(`${c.style_refs.out_of_sync} Style Ref`);
    if (c.characters?.out_of_sync) parts.push(`${c.characters.out_of_sync} Character Sheet${c.characters.out_of_sync === 1 ? "" : "s"}`);
    if (c.locations?.out_of_sync) parts.push(`${c.locations.out_of_sync} Location${c.locations.out_of_sync === 1 ? "" : "s"}`);
    if (c.panels?.out_of_sync) parts.push(`${c.panels.out_of_sync} Panel${c.panels.out_of_sync === 1 ? "" : "s"}`);

    bar.innerHTML = `
      <div class="rounded-2xl bg-amber-950/65 border border-amber-500/70 p-4 flex flex-wrap items-center justify-between gap-3 shadow-lg">
        <div class="space-y-1 max-w-2xl text-xs">
          <div class="font-bold text-amber-300 flex items-center gap-2">
            <span>&#x1F3A8; Style Change Detected — ${sync.out_of_sync_count} Existing Asset${sync.out_of_sync_count === 1 ? "" : "s"} Rendered in Previous Style</span>
          </div>
          <p class="text-amber-100/90 leading-relaxed">
            Out of sync: <strong>${escapeHtml(parts.join(" • "))}</strong>.
            Converts in dependency order (Style &rarr; Cast &rarr; Locations &rarr; Panels) while preserving poses &amp; bubble alignment, auto-paced to avoid Vertex AI <code>429</code> errors.
          </p>
        </div>
        <div class="flex items-center gap-2 flex-wrap shrink-0">
          ${buildPacerSelectHtml()}
          <button type="button" onclick="window.runBatchRestyleCascade(false)"
            ${aiOffline ? "disabled" : ""}
            title="${aiOffline ? "Requires Google Cloud connection" : ""}"
            class="rounded-xl bg-gradient-to-r from-amber-500 to-amber-400 hover:from-amber-400 hover:to-amber-300 disabled:opacity-40 disabled:pointer-events-none text-zinc-950 font-bold px-4 py-2 text-xs shadow-md shadow-amber-500/15 transition">
            ${aiOffline ? "&#x1F4BB; Restyle Offline" : `&#x2728; 1-Click Restyle (${sync.out_of_sync_count})`}
          </button>
          <button type="button" onclick="window.acknowledgeCurrentStyleSync()"
            title="Clear the out-of-sync flag without re-rendering images"
            class="rounded-xl bg-zinc-900 hover:bg-zinc-800 text-zinc-300 border border-zinc-700 px-3 py-2 text-xs font-semibold transition">
            Mark as Synced
          </button>
        </div>
      </div>
    `;
  } else {
    bar.innerHTML = `
      <div class="rounded-xl bg-zinc-950/80 border border-zinc-800/90 px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
        <span class="text-emerald-300/90 font-medium">
          &#x2713; All ${sync.total_existing_assets} existing visual asset${sync.total_existing_assets === 1 ? "" : "s"} match the current Style Bible.
        </span>
        <div class="flex items-center gap-2 flex-wrap">
          ${buildPacerSelectHtml()}
          <button type="button" onclick="window.runBatchRestyleCascade(true)"
            ${aiOffline ? "disabled" : ""}
            title="Re-render all existing sheets & panels through the pose-preserving restyle pipeline"
            class="rounded-lg bg-zinc-900 hover:bg-zinc-800 disabled:opacity-40 text-amber-300 border border-zinc-700 px-3 py-1.5 text-[11px] font-semibold transition">
            &#x1F3A8; Re-Apply Style to All (${sync.total_existing_assets})
          </button>
        </div>
      </div>
    `;
  }
}

function renderStyleAnchorSection() {
  renderStyleSyncActionBar();
  const sa = state.project.style_anchor;
  const isLocked = Boolean(sa.is_locked);
  const isGenerating = state.busyKeys.has("style-gen");

  if (!state.styleFormDirty || isLocked) {
    document.getElementById("style-art-style").value = sa.art_style || "";
    document.getElementById("style-color-palette").value = sa.color_palette || "";
    document.getElementById("style-lighting-mood").value = sa.lighting_mood || "";
    document.getElementById("style-line-weight").value = sa.line_weight || "medium_ink";
    document.getElementById("style-shading-style").value = sa.shading_style || "cel_shaded";
    document.getElementById("style-aspect-ratio").value = sa.aspect_ratio_default || "3:4";
    document.getElementById("style-negative-prompt").value = sa.negative_prompt || "";
  }

  document.querySelectorAll(".style-input, .style-preset-btn").forEach((el) => {
    el.disabled = isLocked;
  });
  document.getElementById("save-style-btn").disabled = isLocked;
  document.getElementById("style-ref-controls").classList.toggle("opacity-50", isLocked);
  document.getElementById("style-ref-controls").classList.toggle("pointer-events-none", isLocked);

  const badge = document.getElementById("style-lock-badge");
  const lockBtn = document.getElementById("toggle-style-lock-btn");

  if (isLocked) {
    badge.innerHTML = `<span>&#x1F512;</span><span>STYLE LOCKED</span>`;
    badge.className = "inline-flex items-center gap-1.5 text-xs font-semibold px-3 py-1 rounded-full bg-emerald-950/90 text-emerald-300 border border-emerald-700/80";
    lockBtn.textContent = "Unlock Style";
    lockBtn.className = "px-3.5 py-1.5 rounded-lg text-xs font-semibold bg-zinc-800 hover:bg-zinc-700 text-zinc-200 border border-zinc-700 transition";
  } else {
    badge.innerHTML = `<span>&#x270E;</span><span>EDITABLE DRAFT</span>`;
    badge.className = "inline-flex items-center gap-1.5 text-xs font-semibold px-3 py-1 rounded-full bg-amber-950/60 text-amber-300 border border-amber-800/60";
    lockBtn.textContent = "Lock Global Style";
    lockBtn.className = "px-3.5 py-1.5 rounded-lg text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-zinc-950 border border-emerald-500 transition";
  }

  const genBtn = document.getElementById("generate-style-ref-btn");
  const aiOffline = !state.aiReady;
  genBtn.disabled = isLocked || isGenerating || aiOffline;
  genBtn.title = aiOffline ? "Unavailable in Local-Only (Offline) Mode — upload a PNG reference locally or reconnect to Google Cloud" : "";
  genBtn.innerHTML = isGenerating
    ? "Generating..."
    : aiOffline
    ? "&#x1F4BB; Generate Sample (Offline)"
    : "&#x2728; Generate Sample";

  const refs = sa.reference_image_paths || [];
  document.getElementById("style-ref-count").textContent = `${refs.length} ref${refs.length === 1 ? "" : "s"}`;

  const styleVersions = state.styleSync?.style_refs?.versions || [];
  let styleHistBar = document.getElementById("style-refs-history-bar");
  const grid = document.getElementById("style-refs-grid");
  if (grid && grid.parentNode && !styleHistBar) {
    styleHistBar = document.createElement("div");
    styleHistBar.id = "style-refs-history-bar";
    styleHistBar.className = "mt-2.5";
    grid.parentNode.insertBefore(styleHistBar, grid.nextSibling);
  }

  if (styleHistBar) {
    if (!styleVersions.length) {
      styleHistBar.innerHTML = "";
      styleHistBar.classList.add("hidden");
    } else {
      styleHistBar.classList.remove("hidden");
      const validSel = styleVersions.some((v) => v.path === state.selectedStyleHistoryPath)
        ? state.selectedStyleHistoryPath
        : styleVersions[styleVersions.length - 1].path;
      state.selectedStyleHistoryPath = validSel;
      const selObj = styleVersions.find((v) => v.path === validSel) || styleVersions[styleVersions.length - 1];
      const alreadyAttached = refs.includes(selObj.path);

      styleHistBar.innerHTML = `
        <div class="rounded-xl bg-zinc-950/85 border border-zinc-800/90 p-2 flex flex-wrap items-center gap-1.5 text-[11px]">
          <span class="text-[10px] font-mono uppercase tracking-wider text-zinc-400 px-1">Disk History (${styleVersions.length}):</span>
          <select id="style-history-select"
            onchange="window.onStyleHistorySelectChange(this.value)"
            class="flex-1 min-w-[170px] rounded-lg bg-zinc-900 border border-zinc-800 px-2 py-1 text-[11px] text-zinc-200 focus:outline-none focus:border-amber-500">
            ${styleVersions
              .map(
                (v) =>
                  `<option value="${escapeHtml(v.path)}" style="background-color:#18181b;color:#f4f4f5;" ${
                    v.path === validSel ? "selected" : ""
                  }>${escapeHtml(formatVersionOptionLabel(v, styleVersions.length))}</option>`
              )
              .join("")}
          </select>
          <button type="button"
            onclick="window.openLightbox('${escapeHtml(selObj.path)}', 'Style Reference Disk Version #${selObj.index}')"
            title="Preview selected style image"
            class="rounded-lg bg-zinc-900 hover:bg-zinc-800 text-zinc-300 border border-zinc-700 px-2 py-1 transition">
            &#x2922;
          </button>
          ${
            !alreadyAttached
              ? `<button type="button"
                   onclick="window.attachStyleRefFromHistory('${escapeHtml(selObj.path)}')"
                   ${isLocked ? "disabled" : ""}
                   title="Re-attach this style image from disk"
                   class="rounded-lg bg-amber-500/20 hover:bg-amber-500 text-amber-300 hover:text-zinc-950 border border-amber-500/40 disabled:opacity-40 px-2.5 py-1 font-bold transition">
                   + Attach
                 </button>`
              : ""
          }
          <button type="button"
            onclick="window.deleteStyleRefFromDisk('${escapeHtml(selObj.path)}')"
            title="Permanently delete this style image file from your hard drive"
            class="rounded-lg bg-rose-950/70 hover:bg-rose-600 text-rose-200 hover:text-white border border-rose-700/60 px-2 py-1 font-semibold transition">
            &#x1F5D1; HD
          </button>
        </div>
      `;
    }
  }

  if (!refs.length) {
    grid.innerHTML = `
      <div class="col-span-2 rounded-xl border border-dashed border-zinc-800 bg-studio-900/50 p-6 flex flex-col items-center justify-center text-center">
        <p class="text-xs text-zinc-500">No style reference images attached yet.</p>
        <p class="text-[11px] text-zinc-600 mt-1">Upload an example frame, click "Generate Sample", or re-attach from Disk History below.</p>
      </div>
    `;
    return;
  }

  grid.innerHTML = refs
    .map(
      (path, idx) => `
      <div class="group relative rounded-lg overflow-hidden border border-zinc-800 bg-zinc-900 aspect-video">
        <img src="${escapeHtml(path)}" alt="Style Ref ${idx + 1}"
          onclick="window.openLightbox('${escapeHtml(path)}', 'Global Style Reference #${idx + 1}')"
          class="w-full h-full object-cover cursor-zoom-in group-hover:scale-[1.02] transition" />
        <div class="absolute top-1.5 right-1.5 flex items-center gap-1 opacity-0 group-hover:opacity-100 transition">
          ${
            !isLocked
              ? `<button type="button" onclick="window.removeStyleRef('${escapeHtml(path)}')"
                  title="Detach reference (keeps file on disk)"
                  class="w-6 h-6 rounded-md bg-black/80 hover:bg-zinc-700 text-zinc-200 text-xs flex items-center justify-center transition">
                  &#x2715;
                </button>`
              : ""
          }
          <button type="button" onclick="window.deleteStyleRefFromDisk('${escapeHtml(path)}')"
            title="Permanently delete image file from hard drive"
            class="w-6 h-6 rounded-md bg-rose-950/90 hover:bg-rose-600 text-rose-200 hover:text-white text-xs flex items-center justify-center transition">
            &#x1F5D1;
          </button>
        </div>
      </div>
    `
    )
    .join("");
}

function collectStyleFormPayload(isLockedOverride = null) {
  const current = state.project.style_anchor;
  return {
    art_style: document.getElementById("style-art-style").value.trim(),
    color_palette: document.getElementById("style-color-palette").value.trim(),
    lighting_mood: document.getElementById("style-lighting-mood").value.trim(),
    line_weight: document.getElementById("style-line-weight").value,
    shading_style: document.getElementById("style-shading-style").value,
    aspect_ratio_default: document.getElementById("style-aspect-ratio").value,
    negative_prompt: document.getElementById("style-negative-prompt").value.trim(),
    reference_image_paths: current.reference_image_paths || [],
    is_locked: isLockedOverride !== null ? isLockedOverride : Boolean(current.is_locked)
  };
}

async function removeStyleRef(path) {
  if (!state.project) return;
  try {
    const updated = await apiFetch(
      `/api/projects/${encodeURIComponent(state.project.id)}/style/reference?path=${encodeURIComponent(path)}`,
      { method: "DELETE" }
    );
    state.project.style_anchor = updated;
    await fetchStyleSyncStatus();
    renderStyleAnchorSection();
    showToast("Detached style reference (still available in Disk History).", "info");
  } catch (err) {
    showToast(err.message, "error");
  }
}
window.removeStyleRef = removeStyleRef;

function onStyleHistorySelectChange(val) {
  state.selectedStyleHistoryPath = val || "";
  renderStyleAnchorSection();
}
window.onStyleHistorySelectChange = onStyleHistorySelectChange;

// ---------------------------------------------------------------------------
// 1B. Character Cast & 4-View Turnaround ("Soul ID") Grid
// ---------------------------------------------------------------------------

function renderCharacterGrid() {
  const chars = state.project.characters || [];
  const lockedCount = chars.filter((c) => c.is_locked).length;
  document.getElementById("cast-summary-pill").textContent = `${chars.length} total • ${lockedCount} locked`;

  const grid = document.getElementById("character-grid");
  if (!chars.length) {
    grid.innerHTML = `
      <div class="lg:col-span-2 bg-studio-900/60 border border-dashed border-zinc-800 rounded-2xl p-10 text-center">
        <p class="text-sm font-medium text-zinc-300 mb-1">No characters in cast yet</p>
        <p class="text-xs text-zinc-500 mb-4">Add your protagonists and recurring cast to generate 4-view turnaround Soul ID sheets.</p>
        <button type="button" onclick="document.getElementById('new-character-form').classList.remove('hidden')"
          class="rounded-xl bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 border border-amber-500/30 px-4 py-2 text-xs font-semibold transition">
          + Add First Character
        </button>
      </div>
    `;
    return;
  }

  grid.innerHTML = chars
    .map((char) => {
      const isBusy = state.busyKeys.has(`char:${char.id}`);
      const viewMode = state.charViewMode[char.id] || "turnaround";
      const activeImage =
        viewMode === "expressions" ? char.expression_sheet_path : char.turnaround_image_path;
      const charSyncRec = (state.styleSync?.characters || []).find((sc) => sc.id === char.id);
      const charVersions =
        (viewMode === "expressions"
          ? charSyncRec?.expression_versions
          : charSyncRec?.turnaround_versions) || [];
      const charActiveIdx = charVersions.findIndex((v) => v.is_active);
      const canCharPrev = charVersions.length > 0 && (charActiveIdx > 0 || (charActiveIdx === -1 && charVersions.length > 0));
      const canCharNext = charActiveIdx >= 0 && charActiveIdx < charVersions.length - 1;
      const charDeleteTarget = activeImage || (charVersions.length ? charVersions[charVersions.length - 1].path : "");

      const charVersionBarHtml = charVersions.length > 0
        ? `<div class="px-4 py-2 bg-zinc-950/90 border-b border-zinc-800/80 flex items-center gap-1.5 text-[11px]">
             <button type="button"
               onclick="window.stepCharacterSheetVersion('${escapeHtml(char.id)}', '${viewMode}', -1)"
               ${!canCharPrev || isBusy || state.batchRestyling ? "disabled" : ""}
               title="Previous / Undo (${viewMode})"
               class="rounded-md bg-zinc-900 hover:bg-zinc-800 disabled:opacity-35 disabled:pointer-events-none text-zinc-200 border border-zinc-800 px-2 py-1 font-bold transition">
               &#x25C0;
             </button>
             <select
               onchange="window.selectCharacterSheetVersion('${escapeHtml(char.id)}', '${viewMode}', this.value)"
               ${isBusy || state.batchRestyling ? "disabled" : ""}
               title="Ordered list of created ${viewMode} sheets on disk (#1 oldest to #${charVersions.length} newest)"
               class="flex-1 min-w-0 rounded-md bg-zinc-900 border border-zinc-800 px-2 py-1 text-[11px] text-zinc-200 focus:outline-none focus:border-amber-500">
               ${!activeImage ? `<option value="" selected style="background-color:#18181b;color:#a1a1aa;">-- Select saved sheet on disk (${charVersions.length}) --</option>` : ""}
               ${charVersions
                 .map(
                   (v) =>
                     `<option value="${escapeHtml(v.path)}" style="background-color:#18181b;color:#f4f4f5;" ${
                       v.is_active ? "selected" : ""
                     }>${escapeHtml(formatVersionOptionLabel(v, charVersions.length))}</option>`
                 )
                 .join("")}
             </select>
             <button type="button"
               onclick="window.stepCharacterSheetVersion('${escapeHtml(char.id)}', '${viewMode}', 1)"
               ${!canCharNext || isBusy || state.batchRestyling ? "disabled" : ""}
               title="Next / Redo (${viewMode})"
               class="rounded-md bg-zinc-900 hover:bg-zinc-800 disabled:opacity-35 disabled:pointer-events-none text-zinc-200 border border-zinc-800 px-2 py-1 font-bold transition">
               &#x25B6;
             </button>
             ${
               charDeleteTarget
                 ? `<button type="button"
                      onclick="window.deleteCharacterSheetFromDisk('${escapeHtml(char.id)}', '${viewMode}', '${escapeHtml(charDeleteTarget)}')"
                      ${isBusy || state.batchRestyling ? "disabled" : ""}
                      title="Permanently delete this image file from your hard drive"
                      class="rounded-md bg-rose-950/75 hover:bg-rose-600 disabled:opacity-35 text-rose-200 hover:text-white border border-rose-700/60 px-2 py-1 font-semibold transition whitespace-nowrap">
                      &#x1F5D1; HD
                    </button>`
                 : ""
             }
           </div>`
        : "";

      const lockBadge = char.is_locked
        ? `<span class="inline-flex items-center gap-1 text-[11px] font-bold px-2.5 py-1 rounded-full bg-emerald-950 text-emerald-300 border border-emerald-700/80">
             &#x1F512; SOUL ID LOCKED
           </span>`
        : `<span class="inline-flex items-center gap-1 text-[11px] font-semibold px-2.5 py-1 rounded-full bg-zinc-800 text-zinc-400 border border-zinc-700">
             UNLOCKED
           </span>`;

      return `
      <article class="bg-studio-900 border ${
        char.is_locked ? "border-emerald-800/60" : "border-zinc-800"
      } ${isBusy ? "generating-card" : ""} rounded-2xl overflow-hidden shadow-xl flex flex-col justify-between transition">
        <div>
          <div class="px-5 py-3.5 border-b border-zinc-800/90 flex items-center justify-between gap-2 bg-studio-850">
            <div class="min-w-0">
              <h4 class="text-base font-bold text-white truncate">${escapeHtml(char.name)}</h4>
              <span class="text-[11px] font-mono text-zinc-500">${escapeHtml(char.id)}</span>
            </div>
            <div class="flex items-center gap-1.5 flex-wrap shrink-0">
              ${
                (state.styleSync?.characters || []).some((sc) => sc.id === char.id && sc.any_out_of_sync)
                  ? `<span title="Rendered under previous Style Bible — click Restyle Pose to convert medium while keeping poses"
                       class="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-950 text-amber-300 border border-amber-600/80">
                       &#x1F3A8; OLD STYLE
                     </span>`
                  : ""
              }
              ${lockBadge}
            </div>
          </div>

          <div class="px-5 pt-2.5 flex items-center justify-between bg-zinc-950/50 border-b border-zinc-800/60 text-xs">
            <div class="flex items-center gap-4">
              <button type="button" onclick="window.setCharViewMode('${escapeHtml(char.id)}', 'turnaround')"
                class="pb-2 font-semibold border-b-2 transition ${
                  viewMode === "turnaround"
                    ? "border-amber-500 text-amber-400"
                    : "border-transparent text-zinc-500 hover:text-zinc-300"
                }">
                4-View Turnaround
              </button>
              <button type="button" onclick="window.setCharViewMode('${escapeHtml(char.id)}', 'expressions')"
                class="pb-2 font-semibold border-b-2 transition ${
                  viewMode === "expressions"
                    ? "border-amber-500 text-amber-400"
                    : "border-transparent text-zinc-500 hover:text-zinc-300"
                }">
                Expressions ${char.expression_sheet_path ? "&#x2713;" : ""}
              </button>
            </div>

            ${
              !char.is_locked
                ? `<label class="pb-2 text-[11px] text-zinc-400 hover:text-amber-300 cursor-pointer transition">
                     <span>Upload PNG</span>
                     <input type="file" accept="image/*" class="hidden"
                       onchange="window.uploadCharacterSheet('${escapeHtml(char.id)}', this)" />
                   </label>`
                : ""
            }
          </div>

          <div class="relative aspect-video bg-zinc-950 border-b border-zinc-800/80 flex items-center justify-center overflow-hidden">
            ${
              activeImage
                ? `<img src="${escapeHtml(activeImage)}" alt="${escapeHtml(char.name)} reference sheet"
                     onclick="window.openLightbox('${escapeHtml(activeImage)}', '${escapeHtml(char.name)} — ${
                    viewMode === "expressions" ? "Expression Sheet" : "4-View Turnaround Sheet"
                  }')"
                     class="w-full h-full object-contain cursor-zoom-in hover:scale-[1.01] transition" />`
                : `<div class="text-center px-6">
                     <p class="text-xs text-zinc-500 mb-1">${
                       viewMode === "expressions"
                         ? "No 6-Expression Sheet generated yet."
                         : "No 4-View Turnaround Sheet generated yet."
                     }</p>
                     <p class="text-[11px] text-zinc-600">Front &bull; 3/4 &bull; Side Profile &bull; Back on neutral studio background</p>
                   </div>`
            }

            ${
              isBusy
                ? `<div class="absolute inset-0 bg-zinc-950/85 backdrop-blur-sm flex flex-col items-center justify-center gap-3 px-6 text-center">
                     <div class="w-8 h-8 border-2 border-amber-400 border-t-transparent rounded-full animate-spin"></div>
                     <div class="text-xs font-semibold text-amber-300">Rendering Sheet with Gemini...</div>
                     <div class="text-[11px] text-zinc-400">Conditioned on Global Style Anchor &amp; Immutable Traits</div>
                   </div>`
                : ""
            }
          </div>

          ${charVersionBarHtml}

          <div class="p-5 space-y-3 text-xs">
            <div>
              <span class="uppercase tracking-wider text-[10px] font-bold text-zinc-500 block mb-0.5">Immutable Physical Traits</span>
              <p class="text-zinc-200 leading-relaxed">${escapeHtml(char.immutable_traits || "Not specified")}</p>
            </div>
            <div>
              <span class="uppercase tracking-wider text-[10px] font-bold text-zinc-500 block mb-0.5">Default Outfit &amp; Gear</span>
              <p class="text-zinc-300 leading-relaxed">${escapeHtml(char.default_outfit || "Not specified")}</p>
            </div>
          </div>
        </div>

        <div class="px-5 py-3.5 bg-zinc-950/60 border-t border-zinc-800/80 flex flex-wrap items-center justify-between gap-2">
          <div class="flex items-center gap-2 flex-wrap">
            ${
              viewMode === "turnaround"
                ? `<button type="button"
                     onclick="window.generateCharacterTurnaround('${escapeHtml(char.id)}')"
                     ${char.is_locked || isBusy || !state.aiReady ? "disabled" : ""}
                     title="${!state.aiReady ? "Requires Google Cloud connection (Upload PNG works offline)" : ""}"
                     class="rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-40 disabled:pointer-events-none text-zinc-950 font-semibold px-3.5 py-1.5 text-xs transition">
                     ${!state.aiReady ? "&#x1F4BB; AI Offline" : char.turnaround_image_path ? "&#x21BB; Regenerate Turnaround" : "&#x2728; Generate 4-View Sheet"}
                   </button>`
                : `<button type="button"
                     onclick="window.generateCharacterExpressions('${escapeHtml(char.id)}')"
                     ${char.is_locked || isBusy || !state.aiReady ? "disabled" : ""}
                     title="${!state.aiReady ? "Requires Google Cloud connection" : ""}"
                     class="rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-40 disabled:pointer-events-none text-zinc-950 font-semibold px-3.5 py-1.5 text-xs transition">
                     ${!state.aiReady ? "&#x1F4BB; AI Offline" : char.expression_sheet_path ? "&#x21BB; Regenerate Expressions" : "&#x2728; Generate Expressions"}
                   </button>`
            }

            ${
              activeImage
                ? `<button type="button"
                     onclick="window.restyleCharacter('${escapeHtml(char.id)}', '${viewMode === "expressions" ? "expressions" : "turnaround"}')"
                     ${isBusy || !state.aiReady || state.batchRestyling ? "disabled" : ""}
                     title="Convert existing sheet into current Style Bible while preserving poses (works even when Soul ID is locked)"
                     class="rounded-lg bg-amber-950/90 hover:bg-amber-500 text-amber-300 hover:text-zinc-950 border border-amber-500/50 disabled:opacity-40 disabled:pointer-events-none px-3 py-1.5 text-xs font-bold transition">
                     &#x1F3A8; Restyle Pose
                   </button>`
                : ""
            }


            <button type="button"
              onclick="window.openEditModal('character', '${escapeHtml(char.id)}')"
              ${char.is_locked || isBusy ? "disabled" : ""}
              class="rounded-lg bg-zinc-800 hover:bg-zinc-700 disabled:opacity-40 disabled:pointer-events-none text-zinc-200 px-3 py-1.5 text-xs font-medium transition">
              Edit Traits
            </button>
          </div>

          <div class="flex items-center gap-2">
            <button type="button"
              onclick="window.toggleCharacterLock('${escapeHtml(char.id)}', ${!char.is_locked})"
              ${isBusy ? "disabled" : ""}
              class="rounded-lg px-3 py-1.5 text-xs font-semibold border transition ${
                char.is_locked
                  ? "bg-zinc-800 hover:bg-zinc-700 text-zinc-200 border-zinc-700"
                  : "bg-emerald-600 hover:bg-emerald-500 text-zinc-950 border-emerald-500"
              }">
              ${char.is_locked ? "Unlock" : "Lock Character"}
            </button>

            ${
              !char.is_locked
                ? `<button type="button"
                     onclick="window.deleteCharacter('${escapeHtml(char.id)}')"
                     ${isBusy ? "disabled" : ""}
                     title="Delete Character"
                     class="rounded-lg bg-zinc-900 hover:bg-rose-950 text-zinc-400 hover:text-rose-300 border border-zinc-800 px-2.5 py-1.5 text-xs transition">
                     &#x1F5D1;
                   </button>`
                : ""
            }
          </div>
        </div>
      </article>
    `;
    })
    .join("");
}

function setCharViewMode(characterId, mode) {
  state.charViewMode[characterId] = mode;
  renderCharacterGrid();
}
window.setCharViewMode = setCharViewMode;

async function generateCharacterTurnaround(characterId, extraInstructions = "") {
  if (!state.project) return;
  await flushPendingStyleFormIfDirty();
  const busyKey = `char:${characterId}`;
  state.busyKeys.add(busyKey);
  state.charViewMode[characterId] = "turnaround";
  renderCharacterGrid();

  try {
    const updated = await apiFetch(
      `/api/projects/${encodeURIComponent(state.project.id)}/characters/${encodeURIComponent(characterId)}/generate-turnaround`,
      { method: "POST", body: { extra_instructions: extraInstructions } }
    );
    replaceCharacterInState(updated);
    await fetchStyleSyncStatus();
    notifyListeners();
    showToast(`Generated 4-view turnaround sheet for ${updated.name}!`, "success");
  } catch (err) {
    showToast(`Turnaround generation failed: ${err.message}`, "error");
  } finally {
    state.busyKeys.delete(busyKey);
    renderCharacterGrid();
  }
}
window.generateCharacterTurnaround = generateCharacterTurnaround;

async function generateCharacterExpressions(characterId, extraInstructions = "") {
  if (!state.project) return;
  await flushPendingStyleFormIfDirty();
  const busyKey = `char:${characterId}`;
  state.busyKeys.add(busyKey);
  state.charViewMode[characterId] = "expressions";
  renderCharacterGrid();

  try {
    const updated = await apiFetch(
      `/api/projects/${encodeURIComponent(state.project.id)}/characters/${encodeURIComponent(characterId)}/generate-expressions`,
      { method: "POST", body: { extra_instructions: extraInstructions } }
    );
    replaceCharacterInState(updated);
    await fetchStyleSyncStatus();
    notifyListeners();
    showToast(`Generated expression sheet for ${updated.name}!`, "success");
  } catch (err) {
    showToast(`Expression generation failed: ${err.message}`, "error");
  } finally {
    state.busyKeys.delete(busyKey);
    renderCharacterGrid();
  }
}
window.generateCharacterExpressions = generateCharacterExpressions;

async function uploadCharacterSheet(characterId, inputEl) {
  if (!state.project || !inputEl.files?.length) return;
  const formData = new FormData();
  formData.append("file", inputEl.files[0]);

  const busyKey = `char:${characterId}`;
  state.busyKeys.add(busyKey);
  renderCharacterGrid();

  try {
    const updated = await apiFetch(
      `/api/projects/${encodeURIComponent(state.project.id)}/characters/${encodeURIComponent(characterId)}/upload-turnaround`,
      { method: "POST", body: formData }
    );
    state.charViewMode[characterId] = "turnaround";
    replaceCharacterInState(updated);
    await fetchStyleSyncStatus();
    notifyListeners();
    showToast(`Uploaded turnaround sheet for ${updated.name}.`, "success");
  } catch (err) {
    showToast(`Upload failed: ${err.message}`, "error");
  } finally {
    state.busyKeys.delete(busyKey);
    inputEl.value = "";
    renderCharacterGrid();
  }
}
window.uploadCharacterSheet = uploadCharacterSheet;

async function toggleCharacterLock(characterId, isLocked) {
  if (!state.project) return;
  try {
    const updated = await apiFetch(
      `/api/projects/${encodeURIComponent(state.project.id)}/characters/${encodeURIComponent(characterId)}/lock`,
      { method: "POST", body: { is_locked: isLocked } }
    );
    replaceCharacterInState(updated);
    renderProjectBanner();
    renderCharacterGrid();
    notifyListeners();
    showToast(
      isLocked ? `Locked ${updated.name}'s Soul ID!` : `Unlocked ${updated.name} for editing.`,
      isLocked ? "success" : "info"
    );
  } catch (err) {
    showToast(err.message, "error");
  }
}
window.toggleCharacterLock = toggleCharacterLock;

async function deleteCharacter(characterId) {
  if (!state.project) return;
  const char = state.project.characters.find((c) => c.id === characterId);
  if (!char || !confirm(`Delete character "${char.name}"?`)) return;

  try {
    await apiFetch(
      `/api/projects/${encodeURIComponent(state.project.id)}/characters/${encodeURIComponent(characterId)}`,
      { method: "DELETE" }
    );
    // Reload full project so cleaned panel character_ids / bubble references sync cleanly
    state.project = await apiFetch(`/api/projects/${encodeURIComponent(state.project.id)}`);
    renderActiveProject();
    showToast(`Deleted ${char.name}.`, "info");
  } catch (err) {
    showToast(err.message, "error");
  }
}
window.deleteCharacter = deleteCharacter;

function replaceCharacterInState(updatedChar) {
  if (!state.project) return;
  state.project.characters = state.project.characters.map((c) =>
    c.id === updatedChar.id ? updatedChar : c
  );
}

function notifyListeners() {
  if (!state.project) return;
  projectRenderListeners.forEach((fn) => {
    try {
      fn(state.project);
    } catch (err) {
      console.error("Project listener error:", err);
    }
  });
}

// ---------------------------------------------------------------------------
// 1C. Location Reference Grid
// ---------------------------------------------------------------------------

function renderLocationGrid() {
  const locs = state.project.locations || [];
  const lockedCount = locs.filter((l) => l.is_locked).length;
  document.getElementById("location-summary-pill").textContent = `${locs.length} total • ${lockedCount} locked`;

  const grid = document.getElementById("location-grid");
  if (!locs.length) {
    grid.innerHTML = `
      <div class="md:col-span-2 xl:col-span-3 bg-studio-900/60 border border-dashed border-zinc-800 rounded-2xl p-8 text-center">
        <p class="text-sm font-medium text-zinc-300 mb-1">No recurring locations yet</p>
        <p class="text-xs text-zinc-500 mb-4">Add key environments to generate 16:9 establishing reference sheets anchored to your Style Bible.</p>
        <button type="button" onclick="document.getElementById('new-location-form').classList.remove('hidden')"
          class="rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-200 border border-zinc-700 px-4 py-2 text-xs font-semibold transition">
          + Add First Location
        </button>
      </div>
    `;
    return;
  }

  grid.innerHTML = locs
    .map((loc) => {
      const isBusy = state.busyKeys.has(`loc:${loc.id}`);
      const locSyncRec = (state.styleSync?.locations || []).find((sl) => sl.id === loc.id);
      const locVersions = locSyncRec?.reference_versions || [];
      const locActiveIdx = locVersions.findIndex((v) => v.is_active);
      const canLocPrev = locVersions.length > 0 && (locActiveIdx > 0 || (locActiveIdx === -1 && locVersions.length > 0));
      const canLocNext = locActiveIdx >= 0 && locActiveIdx < locVersions.length - 1;
      const locDeleteTarget = loc.reference_image_path || (locVersions.length ? locVersions[locVersions.length - 1].path : "");

      const locVersionBarHtml = locVersions.length > 0
        ? `<div class="px-3 py-2 bg-zinc-950/90 border-b border-zinc-800/80 flex items-center gap-1 text-[11px]">
             <button type="button"
               onclick="window.stepLocationSheetVersion('${escapeHtml(loc.id)}', -1)"
               ${!canLocPrev || isBusy || state.batchRestyling ? "disabled" : ""}
               title="Previous / Undo location sheet"
               class="rounded-md bg-zinc-900 hover:bg-zinc-800 disabled:opacity-35 disabled:pointer-events-none text-zinc-200 border border-zinc-800 px-1.5 py-1 font-bold transition">
               &#x25C0;
             </button>
             <select
               onchange="window.selectLocationSheetVersion('${escapeHtml(loc.id)}', this.value)"
               ${isBusy || state.batchRestyling ? "disabled" : ""}
               title="Ordered list of created sheets on disk (#1 oldest to #${locVersions.length} newest)"
               class="flex-1 min-w-0 rounded-md bg-zinc-900 border border-zinc-800 px-1.5 py-1 text-[11px] text-zinc-200 focus:outline-none focus:border-amber-500">
               ${!loc.reference_image_path ? `<option value="" selected style="background-color:#18181b;color:#a1a1aa;">-- Select saved sheet (${locVersions.length}) --</option>` : ""}
               ${locVersions
                 .map(
                   (v) =>
                     `<option value="${escapeHtml(v.path)}" style="background-color:#18181b;color:#f4f4f5;" ${
                       v.is_active ? "selected" : ""
                     }>${escapeHtml(formatVersionOptionLabel(v, locVersions.length))}</option>`
                 )
                 .join("")}
             </select>
             <button type="button"
               onclick="window.stepLocationSheetVersion('${escapeHtml(loc.id)}', 1)"
               ${!canLocNext || isBusy || state.batchRestyling ? "disabled" : ""}
               title="Next / Redo location sheet"
               class="rounded-md bg-zinc-900 hover:bg-zinc-800 disabled:opacity-35 disabled:pointer-events-none text-zinc-200 border border-zinc-800 px-1.5 py-1 font-bold transition">
               &#x25B6;
             </button>
             ${
               locDeleteTarget
                 ? `<button type="button"
                      onclick="window.deleteLocationSheetFromDisk('${escapeHtml(loc.id)}', '${escapeHtml(locDeleteTarget)}')"
                      ${isBusy || state.batchRestyling ? "disabled" : ""}
                      title="Permanently delete this image file from your hard drive"
                      class="rounded-md bg-rose-950/75 hover:bg-rose-600 disabled:opacity-35 text-rose-200 hover:text-white border border-rose-700/60 px-1.5 py-1 font-semibold transition whitespace-nowrap">
                      &#x1F5D1; HD
                    </button>`
                 : ""
             }
           </div>`
        : "";
      return `
      <article class="bg-studio-900 border ${
        loc.is_locked ? "border-emerald-800/60" : "border-zinc-800"
      } ${isBusy ? "generating-card" : ""} rounded-2xl overflow-hidden shadow-xl flex flex-col justify-between">
        <div>
          <div class="px-4 py-3 border-b border-zinc-800/90 flex items-center justify-between gap-2 bg-studio-850">
            <h4 class="text-sm font-bold text-white truncate">${escapeHtml(loc.name)}</h4>
            <div class="flex items-center gap-2 shrink-0">
              ${
                !loc.is_locked
                  ? `<label class="text-[11px] text-zinc-400 hover:text-amber-300 cursor-pointer">
                       <span>Upload</span>
                       <input type="file" accept="image/*" class="hidden"
                         onchange="window.uploadLocationSheet('${escapeHtml(loc.id)}', this)" />
                     </label>`
                  : ""
              }
              ${
                (state.styleSync?.locations || []).some((sl) => sl.id === loc.id && sl.reference_out_of_sync)
                  ? `<span class="text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-950 text-amber-300 border border-amber-600/80">
                       &#x1F3A8; OLD STYLE
                     </span>`
                  : ""
              }
              <span class="text-[10px] font-bold px-2 py-0.5 rounded-full border ${
                loc.is_locked
                  ? "bg-emerald-950 text-emerald-300 border-emerald-700/80"
                  : "bg-zinc-800 text-zinc-400 border-zinc-700"
              }">
                ${loc.is_locked ? "&#x1F512; LOCKED" : "DRAFT"}
              </span>
            </div>
          </div>

          <div class="relative aspect-video bg-zinc-950 border-b border-zinc-800/80 flex items-center justify-center overflow-hidden">
            ${
              loc.reference_image_path
                ? `<img src="${escapeHtml(loc.reference_image_path)}" alt="${escapeHtml(loc.name)}"
                     onclick="window.openLightbox('${escapeHtml(loc.reference_image_path)}', '${escapeHtml(loc.name)} — Establishing Location Reference')"
                     class="w-full h-full object-cover cursor-zoom-in hover:scale-[1.02] transition" />`
                : `<div class="text-center px-5">
                     <p class="text-xs text-zinc-500">No establishing reference generated yet.</p>
                   </div>`
            }

            ${
              isBusy
                ? `<div class="absolute inset-0 bg-zinc-950/85 backdrop-blur-sm flex flex-col items-center justify-center gap-2.5 px-4 text-center">
                     <div class="w-7 h-7 border-2 border-amber-400 border-t-transparent rounded-full animate-spin"></div>
                     <div class="text-xs font-semibold text-amber-300">Generating Environment...</div>
                   </div>`
                : ""
            }
          </div>

          ${locVersionBarHtml}

          <div class="p-4 text-xs">
            <span class="uppercase tracking-wider text-[10px] font-bold text-zinc-500 block mb-0.5">Setting &amp; Architecture</span>
            <p class="text-zinc-300 leading-relaxed line-clamp-3">${escapeHtml(loc.description || "No description")}</p>
          </div>
        </div>

        <div class="px-4 py-3 bg-zinc-950/60 border-t border-zinc-800/80 flex items-center justify-between gap-2 flex-wrap">
          <div class="flex items-center gap-1.5">
            <button type="button"
              onclick="window.generateLocationReference('${escapeHtml(loc.id)}')"
              ${loc.is_locked || isBusy || !state.aiReady ? "disabled" : ""}
              title="${!state.aiReady ? "Requires Google Cloud connection (Upload works offline)" : ""}"
              class="rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-40 disabled:pointer-events-none text-zinc-950 font-semibold px-3 py-1.5 text-xs transition">
              ${!state.aiReady ? "&#x1F4BB; Offline" : loc.reference_image_path ? "&#x21BB; Regenerate" : "&#x2728; Generate"}
            </button>
            ${
              loc.reference_image_path
                ? `<button type="button"
                     onclick="window.restyleLocation('${escapeHtml(loc.id)}')"
                     ${isBusy || !state.aiReady || state.batchRestyling ? "disabled" : ""}
                     title="Convert existing location sheet to current Style Bible while preserving architectural geometry"
                     class="rounded-lg bg-amber-950/90 hover:bg-amber-500 text-amber-300 hover:text-zinc-950 border border-amber-500/50 disabled:opacity-40 disabled:pointer-events-none px-2.5 py-1.5 text-xs font-bold transition">
                     &#x1F3A8; Restyle
                   </button>`
                : ""
            }

            <button type="button"
              onclick="window.openEditModal('location', '${escapeHtml(loc.id)}')"
              ${loc.is_locked || isBusy ? "disabled" : ""}
              class="rounded-lg bg-zinc-800 hover:bg-zinc-700 disabled:opacity-40 disabled:pointer-events-none text-zinc-200 px-2.5 py-1.5 text-xs transition">
              Edit
            </button>
          </div>

          <div class="flex items-center gap-1.5">
            <button type="button"
              onclick="window.toggleLocationLock('${escapeHtml(loc.id)}', ${!loc.is_locked})"
              ${isBusy ? "disabled" : ""}
              class="rounded-lg px-2.5 py-1.5 text-xs font-semibold border transition ${
                loc.is_locked
                  ? "bg-zinc-800 hover:bg-zinc-700 text-zinc-200 border-zinc-700"
                  : "bg-emerald-600 hover:bg-emerald-500 text-zinc-950 border-emerald-500"
              }">
              ${loc.is_locked ? "Unlock" : "Lock"}
            </button>
            ${
              !loc.is_locked
                ? `<button type="button"
                     onclick="window.deleteLocation('${escapeHtml(loc.id)}')"
                     ${isBusy ? "disabled" : ""}
                     class="rounded-lg bg-zinc-900 hover:bg-rose-950 text-zinc-400 hover:text-rose-300 border border-zinc-800 px-2 py-1.5 text-xs transition">
                     &#x1F5D1;
                   </button>`
                : ""
            }
          </div>
        </div>
      </article>
    `;
    })
    .join("");
}

async function generateLocationReference(locationId, extraInstructions = "") {
  if (!state.project) return;
  await flushPendingStyleFormIfDirty();
  const busyKey = `loc:${locationId}`;
  state.busyKeys.add(busyKey);
  renderLocationGrid();

  try {
    const updated = await apiFetch(
      `/api/projects/${encodeURIComponent(state.project.id)}/locations/${encodeURIComponent(locationId)}/generate-reference`,
      { method: "POST", body: { extra_instructions: extraInstructions } }
    );
    replaceLocationInState(updated);
    await fetchStyleSyncStatus();
    notifyListeners();
    showToast(`Generated location sheet for ${updated.name}!`, "success");
  } catch (err) {
    showToast(`Location generation failed: ${err.message}`, "error");
  } finally {
    state.busyKeys.delete(busyKey);
    renderLocationGrid();
  }
}
window.generateLocationReference = generateLocationReference;

async function uploadLocationSheet(locationId, inputEl) {
  if (!state.project || !inputEl.files?.length) return;
  const formData = new FormData();
  formData.append("file", inputEl.files[0]);

  const busyKey = `loc:${locationId}`;
  state.busyKeys.add(busyKey);
  renderLocationGrid();

  try {
    const updated = await apiFetch(
      `/api/projects/${encodeURIComponent(state.project.id)}/locations/${encodeURIComponent(locationId)}/upload-reference`,
      { method: "POST", body: formData }
    );
    replaceLocationInState(updated);
    await fetchStyleSyncStatus();
    notifyListeners();
    showToast(`Uploaded reference for ${updated.name}.`, "success");
  } catch (err) {
    showToast(`Upload failed: ${err.message}`, "error");
  } finally {
    state.busyKeys.delete(busyKey);
    inputEl.value = "";
    renderLocationGrid();
  }
}
window.uploadLocationSheet = uploadLocationSheet;

async function toggleLocationLock(locationId, isLocked) {
  if (!state.project) return;
  try {
    const updated = await apiFetch(
      `/api/projects/${encodeURIComponent(state.project.id)}/locations/${encodeURIComponent(locationId)}/lock`,
      { method: "POST", body: { is_locked: isLocked } }
    );
    replaceLocationInState(updated);
    renderProjectBanner();
    renderLocationGrid();
    notifyListeners();
    showToast(isLocked ? `Locked location "${updated.name}".` : `Unlocked "${updated.name}".`, "info");
  } catch (err) {
    showToast(err.message, "error");
  }
}
window.toggleLocationLock = toggleLocationLock;

async function deleteLocation(locationId) {
  if (!state.project) return;
  const loc = state.project.locations.find((l) => l.id === locationId);
  if (!loc || !confirm(`Delete location "${loc.name}"?`)) return;

  try {
    await apiFetch(
      `/api/projects/${encodeURIComponent(state.project.id)}/locations/${encodeURIComponent(locationId)}`,
      { method: "DELETE" }
    );
    state.project = await apiFetch(`/api/projects/${encodeURIComponent(state.project.id)}`);
    renderActiveProject();
    showToast(`Deleted location "${loc.name}".`, "info");
  } catch (err) {
    showToast(err.message, "error");
  }
}
window.deleteLocation = deleteLocation;

function replaceLocationInState(updatedLoc) {
  if (!state.project) return;
  state.project.locations = state.project.locations.map((l) =>
    l.id === updatedLoc.id ? updatedLoc : l
  );
}

// ---------------------------------------------------------------------------
// Modals (New Project, Edit Character/Location, Fullscreen Lightbox)
// ---------------------------------------------------------------------------

function openNewProjectModal() {
  document.getElementById("new-project-modal").classList.remove("hidden");
  document.getElementById("modal-project-title").focus();
}

function closeNewProjectModal() {
  document.getElementById("new-project-modal").classList.add("hidden");
}

function collectCurrentProjectSnapshot() {
  if (!state.project) return null;
  const snap = JSON.parse(JSON.stringify(state.project));

  // Capture unsubmitted Tab 1 Style Anchor form edits if unlocked
  if (snap.style_anchor && !snap.style_anchor.is_locked) {
    const artEl = document.getElementById("style-art-style");
    if (artEl) {
      snap.style_anchor = collectStyleFormPayload(false);
    }
  }

  // Capture unsubmitted Tab 2 Script Editor draft text & target pages if present
  const scriptEl = document.getElementById("script-editor-textarea");
  if (scriptEl && state.activeTab === "script-storyboard") {
    snap.script_text = scriptEl.value;
  }
  const targetPagesEl = document.getElementById("script-target-pages");
  if (targetPagesEl && state.activeTab === "script-storyboard") {
    const parsed = parseInt(targetPagesEl.value || "1", 10);
    if (Number.isFinite(parsed) && parsed >= 1) {
      snap.target_page_count = Math.min(30, parsed);
    }
  }

  return snap;
}

function ensureSaveAsModalMounted() {
  let modal = document.getElementById("save-as-project-modal");
  if (modal) return modal;

  const presetOptionsHtml = [
    `<option value="__keep__" style="background-color:#18181b;color:#f4f4f5;">Keep Current Project Style Settings</option>`,
    `<option value="modern_graphic" style="background-color:#18181b;color:#f4f4f5;">Modern Western Graphic Novel</option>`,
    `<option value="seinen_manga" style="background-color:#18181b;color:#f4f4f5;">Seinen Manga (B&amp;W Screentones)</option>`,
    `<option value="ligne_claire" style="background-color:#18181b;color:#f4f4f5;">Franco-Belgian Ligne Claire</option>`,
    `<option value="cyberpunk_noir" style="background-color:#18181b;color:#f4f4f5;">Cyberpunk Noir</option>`,
    `<option value="indie_watercolor" style="background-color:#18181b;color:#f4f4f5;">Indie Watercolor &amp; Ink</option>`,
    `<option value="non_photo_blue" style="background-color:#18181b;color:#f4f4f5;">Non-Photo Blue Pencils (Print &amp; Hand-Ink)</option>`,
    `<option value="clean_graphite" style="background-color:#18181b;color:#f4f4f5;">Clean Graphite Lineart (Print &amp; Color)</option>`,
    `<option value="pencil_draft" style="background-color:#18181b;color:#f4f4f5;">Comic Pencil Draft (Graphite + Blue Underdrawing)</option>`
  ].join("");

  modal = document.createElement("div");
  modal.id = "save-as-project-modal";
  modal.className =
    "hidden fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4";
  modal.innerHTML = `
    <div class="w-full max-w-lg rounded-2xl bg-zinc-900 border border-zinc-800 shadow-2xl overflow-hidden">
      <div class="px-5 py-4 bg-zinc-950/80 border-b border-zinc-800 flex items-center justify-between">
        <div>
          <h3 class="text-sm sm:text-base font-bold text-white flex items-center gap-2">
            <span class="text-amber-400">&#x29C9;</span>
            <span>Save Project As...</span>
          </h3>
          <p id="save-as-source-subtitle" class="text-[11px] text-zinc-400 mt-0.5"></p>
        </div>
        <button type="button" id="close-save-as-modal-btn"
          class="w-7 h-7 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-300 text-xs flex items-center justify-center transition">
          &#x2715;
        </button>
      </div>

      <form id="save-as-project-form" class="p-5 space-y-4 text-xs">
        <div>
          <label for="save-as-title-input" class="block text-[10px] uppercase tracking-wider font-bold text-zinc-400 mb-1">
            New Project Title
          </label>
          <input id="save-as-title-input" type="text" required maxlength="160"
            placeholder="e.g. The Clockmaker's Key — Graphite"
            class="w-full rounded-xl bg-zinc-950 border border-zinc-800 px-3.5 py-2.5 text-sm text-white font-semibold focus:outline-none focus:border-amber-500" />
        </div>

        <div>
          <label for="save-as-synopsis-input" class="block text-[10px] uppercase tracking-wider font-bold text-zinc-400 mb-1">
            Synopsis
          </label>
          <textarea id="save-as-synopsis-input" rows="2" maxlength="3000"
            class="w-full rounded-xl bg-zinc-950 border border-zinc-800 px-3.5 py-2 text-xs text-zinc-200 focus:outline-none focus:border-amber-500"></textarea>
        </div>

        <div>
          <label for="save-as-clone-mode" class="block text-[10px] uppercase tracking-wider font-bold text-zinc-400 mb-1">
            What to Carry Into the New Project
          </label>
          <select id="save-as-clone-mode"
            class="w-full rounded-xl bg-zinc-950 border border-zinc-800 px-3 py-2.5 text-xs text-zinc-100 font-medium focus:outline-none focus:border-amber-500">
            <option value="full" style="background-color:#18181b;color:#f4f4f5;">Full Duplicate — Everything (Cast, World, Script, Panels, Images &amp; Page Layouts)</option>
            <option value="restyle_poses" style="background-color:#18181b;color:#f4f4f5;">Convert Existing Art to New Style — Clone &amp; Auto-Restyle All Poses/Panels</option>
            <option value="restyle" style="background-color:#18181b;color:#f4f4f5;">Restyle Branch — Keep Cast, World, Script &amp; Storyboard (Clear Generated Images)</option>
            <option value="new_issue" style="background-color:#18181b;color:#f4f4f5;">Next Issue / Episode — Keep Locked Style, Cast &amp; Location Sheets (Blank Script &amp; Page 1)</option>
          </select>
        </div>

        <div>
          <label for="save-as-style-preset" class="block text-[10px] uppercase tracking-wider font-bold text-zinc-400 mb-1">
            Art Style Preset for New Project
          </label>
          <select id="save-as-style-preset"
            class="w-full rounded-xl bg-zinc-950 border border-zinc-800 px-3 py-2 text-xs text-zinc-100 focus:outline-none focus:border-amber-500">
            ${presetOptionsHtml}
          </select>
        </div>

        <label class="flex items-start gap-2.5 rounded-xl bg-zinc-950/90 border border-zinc-800/90 p-3 cursor-pointer select-none">
          <input id="save-as-include-unsaved" type="checkbox" checked
            class="mt-0.5 rounded bg-zinc-900 border-zinc-700 text-amber-500 focus:ring-amber-500" />
          <span class="text-[11px] text-zinc-300 leading-relaxed">
            <strong class="text-zinc-100">Include current on-screen edits</strong> in the new copy while leaving the original saved project untouched on disk.
          </span>
        </label>

        <div class="pt-1 flex items-center justify-end gap-2.5 border-t border-zinc-800/80">
          <button type="button" id="cancel-save-as-btn"
            class="rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-200 px-4 py-2 text-xs font-semibold transition">
            Cancel
          </button>
          <button type="submit" id="confirm-save-as-btn"
            class="rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-zinc-950 font-bold px-5 py-2 text-xs shadow-lg shadow-amber-500/15 transition">
            &#x29C9; Save As New Project
          </button>
        </div>
      </form>
    </div>
  `;

  document.body.appendChild(modal);

  document.getElementById("close-save-as-modal-btn")?.addEventListener("click", closeSaveAsModal);
  document.getElementById("cancel-save-as-btn")?.addEventListener("click", closeSaveAsModal);
  modal.addEventListener("click", (e) => {
    if (e.target === modal) closeSaveAsModal();
  });

  document.getElementById("save-as-project-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!state.project) return;

    const sourceId = state.project.id;
    const sourceTitle = state.project.title;
    const newTitle = document.getElementById("save-as-title-input").value.trim();
    const newSynopsis = document.getElementById("save-as-synopsis-input").value.trim();
    const rawCloneChoice = document.getElementById("save-as-clone-mode").value || "full";
    const autoRunPoseRestyle = rawCloneChoice === "restyle_poses";
    const cloneMode = autoRunPoseRestyle ? "full" : rawCloneChoice;
    const presetChoice = document.getElementById("save-as-style-preset").value || "__keep__";
    const includeUnsaved = Boolean(document.getElementById("save-as-include-unsaved")?.checked);
    const submitBtn = document.getElementById("confirm-save-as-btn");

    if (!newTitle) return;

    const styleOverride =
      presetChoice !== "__keep__" ? buildCleanStyleAnchorFromPreset(presetChoice) : null;
    const snapshot = includeUnsaved ? collectCurrentProjectSnapshot() : null;

    try {
      if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.textContent = "Cloning Workspace...";
      }
      const created = await apiFetch(
        `/api/projects/${encodeURIComponent(sourceId)}/save-as`,
        {
          method: "POST",
          body: {
            title: newTitle,
            synopsis: newSynopsis,
            clone_mode: cloneMode,
            style_anchor_override: styleOverride,
            project_snapshot: snapshot
          }
        }
      );
      closeSaveAsModal();
      showToast(
        `Saved as "${created.title}" — original "${sourceTitle}" kept untouched.`,
        "success"
      );
      await refreshProjectList(created.id);
      if (cloneMode === "restyle" || autoRunPoseRestyle) {
        switchStudioTab("cast-world");
      }
      if (autoRunPoseRestyle) {
        setTimeout(() => runBatchRestyleCascade(true), 200);
      }
    } catch (err) {
      showToast(`Save As failed: ${err.message}`, "error");
    } finally {
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.innerHTML = "&#x29C9; Save As New Project";
      }
    }
  });

  return modal;
}

function openSaveAsModal() {
  if (!state.project) {
    showToast("Open or create a project first before using Save As.", "info");
    return;
  }
  const modal = ensureSaveAsModalMounted();
  const titleInput = document.getElementById("save-as-title-input");
  const synopsisInput = document.getElementById("save-as-synopsis-input");
  const subtitle = document.getElementById("save-as-source-subtitle");
  const cloneModeSel = document.getElementById("save-as-clone-mode");
  const stylePresetSel = document.getElementById("save-as-style-preset");
  const includeUnsavedChk = document.getElementById("save-as-include-unsaved");

  if (subtitle) {
    subtitle.textContent = `Source project "${state.project.title}" (${state.project.id}) will remain untouched.`;
  }
  if (titleInput) {
    titleInput.value = `${state.project.title} (Copy)`;
  }
  if (synopsisInput) {
    synopsisInput.value = state.project.synopsis || "";
  }
  if (cloneModeSel) cloneModeSel.value = "full";
  if (stylePresetSel) stylePresetSel.value = "__keep__";
  if (includeUnsavedChk) includeUnsavedChk.checked = true;

  modal.classList.remove("hidden");
  if (titleInput) {
    titleInput.focus();
    titleInput.select();
  }
}
window.openSaveAsModal = openSaveAsModal;

function closeSaveAsModal() {
  document.getElementById("save-as-project-modal")?.classList.add("hidden");
}

function openEditModal(type, id) {
  if (!state.project) return;
  document.getElementById("edit-entity-type").value = type;
  document.getElementById("edit-entity-id").value = id;
  document.getElementById("edit-extra-notes").value = "";

  if (type === "character") {
    const char = state.project.characters.find((c) => c.id === id);
    if (!char) return;
    document.getElementById("entity-edit-title").textContent = `Edit Character — ${char.name}`;
    document.getElementById("edit-entity-name").value = char.name;
    document.getElementById("edit-field-1-label").textContent = "Immutable Physical Traits";
    document.getElementById("edit-field-1").value = char.immutable_traits || "";
    document.getElementById("edit-field-2-wrap").classList.remove("hidden");
    document.getElementById("edit-field-2").value = char.default_outfit || "";
  } else {
    const loc = state.project.locations.find((l) => l.id === id);
    if (!loc) return;
    document.getElementById("entity-edit-title").textContent = `Edit Location — ${loc.name}`;
    document.getElementById("edit-entity-name").value = loc.name;
    document.getElementById("edit-field-1-label").textContent = "Architectural & Atmospheric Description";
    document.getElementById("edit-field-1").value = loc.description || "";
    document.getElementById("edit-field-2-wrap").classList.add("hidden");
  }

  document.getElementById("entity-edit-modal").classList.remove("hidden");
}
window.openEditModal = openEditModal;

function closeEditModal() {
  document.getElementById("entity-edit-modal").classList.add("hidden");
}

async function saveEditedEntity(andRegenerate = false) {
  if (!state.project) return;
  const type = document.getElementById("edit-entity-type").value;
  const id = document.getElementById("edit-entity-id").value;
  const name = document.getElementById("edit-entity-name").value.trim();
  const field1 = document.getElementById("edit-field-1").value.trim();
  const field2 = document.getElementById("edit-field-2").value.trim();
  const extraNotes = document.getElementById("edit-extra-notes").value.trim();

  if (!name) return;

  try {
    if (type === "character") {
      const updated = await apiFetch(
        `/api/projects/${encodeURIComponent(state.project.id)}/characters/${encodeURIComponent(id)}`,
        {
          method: "PUT",
          body: { name, immutable_traits: field1, default_outfit: field2 }
        }
      );
      replaceCharacterInState(updated);
      renderCharacterGrid();
      notifyListeners();
      closeEditModal();
      showToast(`Saved ${updated.name}.`, "success");
      if (andRegenerate) {
        if (!state.aiReady) {
          showToast("Saved locally! AI regeneration is paused while in Local-Only (Offline) Mode.", "info");
        } else {
          await generateCharacterTurnaround(id, extraNotes);
        }
      }
    } else {
      const updated = await apiFetch(
        `/api/projects/${encodeURIComponent(state.project.id)}/locations/${encodeURIComponent(id)}`,
        {
          method: "PUT",
          body: { name, description: field1 }
        }
      );
      replaceLocationInState(updated);
      renderLocationGrid();
      notifyListeners();
      closeEditModal();
      showToast(`Saved ${updated.name}.`, "success");
      if (andRegenerate) {
        if (!state.aiReady) {
          showToast("Saved locally! AI regeneration is paused while in Local-Only (Offline) Mode.", "info");
        } else {
          await generateLocationReference(id, extraNotes);
        }
      }
    }
  } catch (err) {
    showToast(err.message, "error");
  }
}

function openLightbox(src, caption = "") {
  document.getElementById("lightbox-img").src = src;
  document.getElementById("lightbox-caption").textContent = caption;
  document.getElementById("lightbox-modal").classList.remove("hidden");
}
window.openLightbox = openLightbox;

function closeLightbox() {
  document.getElementById("lightbox-modal").classList.add("hidden");
  document.getElementById("lightbox-img").src = "";
}

// ---------------------------------------------------------------------------
// DOM Event Wiring
// ---------------------------------------------------------------------------

document.addEventListener("DOMContentLoaded", async () => {
  document.querySelectorAll(".workflow-tab").forEach((btn) => {
    btn.addEventListener("click", () => switchStudioTab(btn.dataset.tab));
  });

  document.getElementById("project-selector").addEventListener("change", (e) => {
    if (e.target.value) selectProject(e.target.value);
  });

  document.getElementById("delete-project-btn").addEventListener("click", async () => {
    if (!state.project) return;
    if (!confirm(`Permanently delete project "${state.project.title}" and all generated sheets?`)) return;
    try {
      await apiFetch(`/api/projects/${encodeURIComponent(state.project.id)}`, { method: "DELETE" });
      showToast(`Deleted project "${state.project.title}".`, "info");
      localStorage.removeItem("comicforge_active_project_id");
      await refreshProjectList();
    } catch (err) {
      showToast(err.message, "error");
    }
  });

  document.getElementById("open-new-project-btn").addEventListener("click", openNewProjectModal);
  document.getElementById("empty-create-project-btn").addEventListener("click", openNewProjectModal);
  document.getElementById("close-new-project-modal").addEventListener("click", closeNewProjectModal);
  document.getElementById("cancel-new-project-btn").addEventListener("click", closeNewProjectModal);

  document.getElementById("new-project-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const title = document.getElementById("modal-project-title").value.trim();
    const synopsis = document.getElementById("modal-project-synopsis").value.trim();
    const presetKey = document.getElementById("modal-project-preset").value;
    const initialPages = parseInt(document.getElementById("modal-project-pages").value || "1", 10);
    if (!title) return;

    const rawPreset = STYLE_PRESETS[presetKey] || STYLE_PRESETS.modern_graphic;
    const cleanStyleAnchor = {
      art_style: rawPreset.art_style,
      color_palette: rawPreset.color_palette,
      line_weight: resolveCompatibleSelectValue("style-line-weight", rawPreset.line_weight, "sketchy_graphite"),
      shading_style: resolveCompatibleSelectValue(
        "style-shading-style",
        rawPreset.shading_style,
        rawPreset.fallback_shading_style || "crosshatching"
      ),
      lighting_mood: rawPreset.lighting_mood,
      negative_prompt: rawPreset.negative_prompt,
      aspect_ratio_default: "3:4",
      is_locked: false
    };
    try {
      const created = await apiFetch("/api/projects", {
        method: "POST",
        body: {
          title,
          synopsis,
          initial_pages: initialPages,
          style_anchor: cleanStyleAnchor
        }
      });
      e.target.reset();
      closeNewProjectModal();
      showToast(`Created workspace "${created.title}".`, "success");
      await refreshProjectList(created.id);
      switchStudioTab("cast-world");
    } catch (err) {
      showToast(err.message, "error");
    }
  });

  // Dynamically mount "Non-Photo Blue Pencils" & "Clean Graphite Lineart" buttons and modal options if not already in index.html
  const NEW_SKETCH_PRESETS = [
    { key: "non_photo_blue", label: "Non-Photo Blue Pencils", modalLabel: "Non-Photo Blue Pencils (Print & Hand-Ink)" },
    { key: "clean_graphite", label: "Clean Graphite Lineart", modalLabel: "Clean Graphite Lineart (Print & Color)" },
    { key: "pencil_draft", label: "Comic Pencil Draft", modalLabel: "Comic Pencil Draft (Graphite + Blue Underdrawing)" }
  ];

  const existingPresetBtns = document.querySelectorAll(".style-preset-btn");
  if (existingPresetBtns.length > 0) {
    const lastBtn = existingPresetBtns[existingPresetBtns.length - 1];
    const presetContainer = lastBtn.parentElement;
    if (presetContainer) {
      NEW_SKETCH_PRESETS.forEach(({ key, label }) => {
        if (!presetContainer.querySelector(`[data-style-preset="${key}"]`)) {
          const btn = document.createElement("button");
          btn.type = "button";
          btn.dataset.stylePreset = key;
          btn.className = lastBtn.className;
          btn.textContent = label;
          presetContainer.appendChild(btn);
        }
      });
    }
  }

  const modalPresetSelect = document.getElementById("modal-project-preset");
  if (modalPresetSelect) {
    NEW_SKETCH_PRESETS.forEach(({ key, modalLabel }) => {
      if (!modalPresetSelect.querySelector(`option[value="${key}"]`)) {
        const opt = document.createElement("option");
        opt.value = key;
        opt.textContent = modalLabel;
        opt.style.backgroundColor = "#18181b";
        opt.style.color = "#f4f4f5";
        modalPresetSelect.appendChild(opt);
      }
    });
  }

  document.querySelectorAll(".style-preset-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (!state.project || state.project.style_anchor.is_locked) return;
      const preset = STYLE_PRESETS[btn.dataset.stylePreset];
      if (!preset) return;
      document.getElementById("style-art-style").value = preset.art_style;
      document.getElementById("style-color-palette").value = preset.color_palette;
      document.getElementById("style-line-weight").value = resolveCompatibleSelectValue(
        "style-line-weight",
        preset.line_weight,
        "sketchy_graphite"
      );
      document.getElementById("style-shading-style").value = resolveCompatibleSelectValue(
        "style-shading-style",
        preset.shading_style,
        preset.fallback_shading_style || "crosshatching"
      );
      document.getElementById("style-lighting-mood").value = preset.lighting_mood;
      document.getElementById("style-negative-prompt").value = preset.negative_prompt;
      state.styleFormDirty = true;
      document.getElementById("style-save-hint").textContent =
        "Preset loaded — click Save Style Settings (or click any Generate / Restyle button to auto-save).";
    });
  });

  document.querySelectorAll(".style-input").forEach((inp) => {
    const markDirty = () => {
      if (!state.project || state.project.style_anchor?.is_locked) return;
      state.styleFormDirty = true;
      const hint = document.getElementById("style-save-hint");
      if (hint && !hint.textContent) {
        hint.textContent = "Unsaved style edits — click Save Style Settings.";
      }
    };
    inp.addEventListener("input", markDirty);
    inp.addEventListener("change", markDirty);
  });

  document.getElementById("style-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!state.project) return;
    try {
      const updated = await apiFetch(
        `/api/projects/${encodeURIComponent(state.project.id)}/style`,
        { method: "PUT", body: collectStyleFormPayload() }
      );
      state.project.style_anchor = updated;
      state.styleFormDirty = false;
      document.getElementById("style-save-hint").textContent = "";
      await fetchStyleSyncStatus();
      renderStyleAnchorSection();
      if (state.styleSync && state.styleSync.out_of_sync_count > 0) {
        showToast(
          `Saved new Style Bible — ${state.styleSync.out_of_sync_count} existing asset(s) ready for 1-Click Restyle!`,
          "info"
        );
      } else {
        showToast("Saved Global Style Anchor.", "success");
      }
    } catch (err) {
      showToast(err.message, "error");
    }
  });

  document.getElementById("toggle-style-lock-btn").addEventListener("click", async () => {
    if (!state.project) return;
    const nextLock = !state.project.style_anchor.is_locked;
    try {
      const payload = nextLock
        ? collectStyleFormPayload(true)
        : { ...state.project.style_anchor, is_locked: false };
      const updated = await apiFetch(
        `/api/projects/${encodeURIComponent(state.project.id)}/style`,
        { method: "PUT", body: payload }
      );
      state.project.style_anchor = updated;
      state.styleFormDirty = false;
      document.getElementById("style-save-hint").textContent = "";
      await fetchStyleSyncStatus();
      renderProjectBanner();
      renderStyleAnchorSection();
      showToast(
        nextLock ? "Global Style Anchor locked!" : "Global Style Anchor unlocked for editing.",
        nextLock ? "success" : "info"
      );
    } catch (err) {
      showToast(err.message, "error");
    }
  });

  document.getElementById("upload-style-ref-input").addEventListener("change", async (e) => {
    if (!state.project || !e.target.files?.length) return;
    const formData = new FormData();
    formData.append("file", e.target.files[0]);
    try {
      const updated = await apiFetch(
        `/api/projects/${encodeURIComponent(state.project.id)}/style/upload-reference`,
        { method: "POST", body: formData }
      );
      state.project.style_anchor = updated;
      await fetchStyleSyncStatus();
      renderStyleAnchorSection();
      showToast("Uploaded style reference anchor.", "success");
    } catch (err) {
      showToast(err.message, "error");
    } finally {
      e.target.value = "";
    }
  });

  document.getElementById("generate-style-ref-btn").addEventListener("click", async () => {
    if (!state.project) return;
    state.busyKeys.add("style-gen");
    renderStyleAnchorSection();

    try {
      const savedStyle = await apiFetch(
        `/api/projects/${encodeURIComponent(state.project.id)}/style`,
        { method: "PUT", body: collectStyleFormPayload(false) }
      );
      state.project.style_anchor = savedStyle;
      state.styleFormDirty = false;
      document.getElementById("style-save-hint").textContent = "";

      const customPrompt = document.getElementById("style-sample-prompt").value.trim();
      const body = customPrompt ? { subject_prompt: customPrompt } : {};
      const updated = await apiFetch(
        `/api/projects/${encodeURIComponent(state.project.id)}/style/generate-reference`,
        { method: "POST", body }
      );
      state.project.style_anchor = updated;
      await fetchStyleSyncStatus();
      showToast("Generated visual style anchor sample!", "success");
    } catch (err) {
      showToast(`Style generation failed: ${err.message}`, "error");
    } finally {
      state.busyKeys.delete("style-gen");
      renderStyleAnchorSection();
    }
  });

  const newCharForm = document.getElementById("new-character-form");
  document.getElementById("toggle-new-char-form-btn").addEventListener("click", () => {
    newCharForm.classList.toggle("hidden");
    if (!newCharForm.classList.contains("hidden")) {
      document.getElementById("char-name-input").focus();
    }
  });
  document.getElementById("close-new-char-form-btn").addEventListener("click", () => {
    newCharForm.classList.add("hidden");
  });

  newCharForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!state.project) return;
    const name = document.getElementById("char-name-input").value.trim();
    const immutable_traits = document.getElementById("char-traits-input").value.trim();
    const default_outfit = document.getElementById("char-outfit-input").value.trim();
    const autoGen = document.getElementById("char-autogen-checkbox").checked;
    if (!name) return;

    try {
      const created = await apiFetch(
        `/api/projects/${encodeURIComponent(state.project.id)}/characters`,
        { method: "POST", body: { name, immutable_traits, default_outfit } }
      );
      state.project.characters.push(created);
      e.target.reset();
      document.getElementById("char-autogen-checkbox").checked = true;
      newCharForm.classList.add("hidden");
      renderActiveProject();
      showToast(`Added ${created.name} to cast.`, "success");

      if (autoGen && state.aiReady) {
        generateCharacterTurnaround(created.id);
      }
    } catch (err) {
      showToast(err.message, "error");
    }
  });

  const newLocForm = document.getElementById("new-location-form");
  document.getElementById("toggle-new-loc-form-btn").addEventListener("click", () => {
    newLocForm.classList.toggle("hidden");
    if (!newLocForm.classList.contains("hidden")) {
      document.getElementById("loc-name-input").focus();
    }
  });
  document.getElementById("close-new-loc-form-btn").addEventListener("click", () => {
    newLocForm.classList.add("hidden");
  });

  newLocForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!state.project) return;
    const name = document.getElementById("loc-name-input").value.trim();
    const description = document.getElementById("loc-desc-input").value.trim();
    const autoGen = document.getElementById("loc-autogen-checkbox").checked;
    if (!name) return;

    try {
      const created = await apiFetch(
        `/api/projects/${encodeURIComponent(state.project.id)}/locations`,
        { method: "POST", body: { name, description } }
      );
      state.project.locations.push(created);
      e.target.reset();
      document.getElementById("loc-autogen-checkbox").checked = true;
      newLocForm.classList.add("hidden");
      renderActiveProject();
      showToast(`Added location "${created.name}".`, "success");

      if (autoGen && state.aiReady) {
        generateLocationReference(created.id);
      }
    } catch (err) {
      showToast(err.message, "error");
    }
  });

  document.getElementById("close-entity-edit-modal").addEventListener("click", closeEditModal);
  document.getElementById("cancel-entity-edit-btn").addEventListener("click", closeEditModal);
  document.getElementById("entity-edit-form").addEventListener("submit", (e) => {
    e.preventDefault();
    saveEditedEntity(false);
  });
  document.getElementById("save-and-regen-entity-btn").addEventListener("click", () => {
    saveEditedEntity(true);
  });

  document.getElementById("close-lightbox-btn").addEventListener("click", closeLightbox);
  document.getElementById("lightbox-modal").addEventListener("click", (e) => {
    if (e.target.id === "lightbox-modal") closeLightbox();
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      closeLightbox();
      closeNewProjectModal();
      closeSaveAsModal();
      closeEditModal();
    }
    if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === "s") {
      if (state.project) {
        e.preventDefault();
        openSaveAsModal();
      }
    }
  });

  document.getElementById("health-badge")?.addEventListener("click", () => {
    if (!state.backendOnline) {
      checkHealth(true);
    } else if (state.aiReady) {
      if (confirm("Switch to Local-Only (Offline) Mode?\n\nYou can edit saved projects, scripts, layouts, speech bubbles, and export 300 DPI PDF/CBZ without calling Google Cloud AI.")) {
        toggleOfflineMode(true);
      }
    } else if (state.forceOffline) {
      toggleOfflineMode(false);
    } else {
      checkHealth(true);
    }
  });

  window.addEventListener("online", () => checkHealth(true));
  window.addEventListener("offline", () => checkHealth(true));
  setInterval(() => checkHealth(false), 15000);

  // Load saved projects independently of Google Cloud status so offline startup always opens your workspace!
  try {
    await refreshProjectList();
  } catch (err) {
    console.error("Initial project list load failed:", err);
  }
  await checkHealth(true);
});
