/**
 * File: static/step3_storyboard.js
 * ComicForge Studio - Step 3B ("2. Script & Storyboard") Modular Frontend Controller.
 *
 * Features:
 *  - Left Pane: Cast & World Quick-Insert Roster, Script Editor with live word/line stats,
 *    Sample Script generator tailored to active Cast & Locations, auto-saved script drafts,
 *    and Gemini 4 Carbon "Generate Storyboard Plan" trigger.
 *  - Right Pane: Interactive Page & Panel Storyboard cards with trait-clean visual prompt
 *    editing, one-click Character Soul ID pill tagging/untagging, Location Reference routing,
 *    extracted Speech/Thought/Narration bubble editing, and HTML5 Drag-and-Drop + Arrow
 *    panel reordering with automatic sequential continuity rechaining.
 */

(function () {
  const CAMERA_ANGLES = [
    { value: "establishing_wide", label: "Establishing Wide" },
    { value: "wide_shot", label: "Wide Shot" },
    { value: "medium_shot", label: "Medium Shot" },
    { value: "medium_close_up", label: "Medium Close-Up" },
    { value: "close_up", label: "Close-Up" },
    { value: "extreme_close_up", label: "Extreme Close-Up" },
    { value: "low_angle", label: "Low Angle (Heroic)" },
    { value: "high_angle", label: "High Angle" },
    { value: "over_the_shoulder", label: "Over the Shoulder" },
    { value: "birds_eye", label: "Bird's-Eye Overhead" },
    { value: "dutch_tilt", label: "Dutch Tilt (Dynamic)" }
  ];

  const ASPECT_RATIOS = [
    { value: "3:4", label: "3:4 Portrait" },
    { value: "1:1", label: "1:1 Square" },
    { value: "4:3", label: "4:3 Landscape" },
    { value: "16:9", label: "16:9 Wide" },
    { value: "2:3", label: "2:3 Tall" },
    { value: "9:16", label: "9:16 Vertical" }
  ];

  const LAYOUT_TEMPLATES = [
    { value: "vertical_3", label: "Vertical 3-Stack (3 panels)" },
    { value: "cinematic_3", label: "Cinematic Widescreen (3 panels)" },
    { value: "grid_2x2", label: "Classic 2x2 Grid (4 panels)" },
    { value: "manga_5", label: "Dynamic Manga 5 (5 panels)" },
    { value: "classic_6", label: "Classic 2x3 Grid (6 panels)" },
    { value: "splash_1", label: "Full-Page Splash (1 panel)" }
  ];

  const BUBBLE_TYPES = [
    { value: "speech", label: "Speech" },
    { value: "thought", label: "Thought" },
    { value: "narration", label: "Narration" },
    { value: "shout", label: "Shout" },
    { value: "whisper", label: "Whisper" },
    { value: "sfx", label: "SFX" }
  ];

  const sbState = {
    lastHydratedProjectId: null,
    isParsing: false,
    scriptDebounceTimer: null,
    panelDebounceTimers: new Map(), // panelId -> timeoutId
    dragSource: null                // { panelId, pageNumber }
  };

  function cf() {
    return window.ComicForge;
  }

  // -------------------------------------------------------------------------
  // Left Pane: Script Editor, Cast/World Quick-Insert Chips & Draft Saving
  // -------------------------------------------------------------------------

  function hydrateScriptEditorIfNeeded(project, force = false) {
    const textarea = document.getElementById("script-editor-textarea");
    const targetInput = document.getElementById("script-target-pages");
    if (!textarea || !targetInput || !project) return;

    if (force || sbState.lastHydratedProjectId !== project.id) {
      textarea.value = project.script_text || "";
      targetInput.value = project.target_page_count || 1;
      sbState.lastHydratedProjectId = project.id;
      setScriptDraftStatus("Synced", "text-zinc-500");
    }
    updateScriptWordCount();
  }

  function updateScriptWordCount() {
    const textarea = document.getElementById("script-editor-textarea");
    const counter = document.getElementById("script-word-count");
    if (!textarea || !counter) return;

    const raw = textarea.value.trim();
    const words = raw ? raw.split(/\s+/).length : 0;
    const lines = raw ? raw.split(/\r?\n/).filter((l) => l.trim().length > 0).length : 0;
    counter.textContent = `${words} word${words === 1 ? "" : "s"} • ${lines} active line${lines === 1 ? "" : "s"}`;
  }

  function setScriptDraftStatus(label, colorClass = "text-zinc-500") {
    const el = document.getElementById("script-draft-status");
    if (!el) return;
    el.textContent = label;
    el.className = `text-[11px] font-mono ${colorClass}`;
  }

  function renderCastWorldQuickChips(project) {
    const wrap = document.getElementById("script-cast-world-chips");
    const datalist = document.getElementById("storyboard-speaker-datalist");
    if (!wrap || !project) return;

    const esc = cf().escapeHtml;
    const chars = project.characters || [];
    const locs = project.locations || [];

    if (datalist) {
      const options = [`<option value="NARRATOR"></option>`].concat(
        chars.map((c) => `<option value="${esc(c.name)}"></option>`)
      );
      datalist.innerHTML = options.join("");
    }

    if (!chars.length && !locs.length) {
      wrap.innerHTML = `
        <div class="w-full rounded-lg bg-amber-950/30 border border-amber-800/50 px-3 py-2 flex items-center justify-between gap-2 text-xs">
          <span class="text-amber-200/90">Define characters &amp; locations in Tab 1 so Gemini can auto-route Soul IDs.</span>
          <button type="button" onclick="window.switchStudioTab('cast-world')"
            class="shrink-0 rounded-md bg-amber-500/20 hover:bg-amber-500/30 text-amber-300 px-2.5 py-1 text-[11px] font-semibold">
            Go to Tab 1 &rarr;
          </button>
        </div>
      `;
      return;
    }

    const charChips = chars.map((c) => {
      const avatar = c.turnaround_image_path
        ? `<img src="${esc(c.turnaround_image_path)}" alt="" class="w-4 h-4 rounded-full object-cover border border-zinc-700" />`
        : `<span class="w-4 h-4 rounded-full bg-zinc-800 text-[9px] font-bold flex items-center justify-center text-amber-300">${esc(
            c.name.slice(0, 1).toUpperCase()
          )}</span>`;
      const lockIcon = c.is_locked ? "&#x1F512;" : "";
      const borderCls = c.is_locked
        ? "border-emerald-700/70 bg-emerald-950/50 text-emerald-200 hover:bg-emerald-900/60"
        : "border-zinc-700 bg-zinc-900 text-zinc-300 hover:bg-zinc-800";
      return `
        <button type="button" data-insert-token="${esc(c.name)}"
          title="Insert '${esc(c.name)}' at cursor (${c.is_locked ? "Locked Soul ID" : "Unlocked Cast"})"
          class="inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium transition ${borderCls}">
          ${avatar}
          <span>${esc(c.name)}</span>
          ${lockIcon ? `<span class="text-[10px]">${lockIcon}</span>` : ""}
        </button>
      `;
    });

    const locChips = locs.map((l) => {
      const lockIcon = l.is_locked ? "&#x1F512;" : "";
      const borderCls = l.is_locked
        ? "border-sky-700/70 bg-sky-950/45 text-sky-200 hover:bg-sky-900/60"
        : "border-zinc-700 bg-zinc-900 text-zinc-300 hover:bg-zinc-800";
      return `
        <button type="button" data-insert-token="${esc(l.name)}"
          title="Insert location '${esc(l.name)}' at cursor"
          class="inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-medium transition ${borderCls}">
          <span>&#x1F4CD;</span>
          <span>${esc(l.name)}</span>
          ${lockIcon ? `<span class="text-[10px]">${lockIcon}</span>` : ""}
        </button>
      `;
    });

    wrap.innerHTML = charChips.concat(locChips).join("");
  }

  function insertTextAtScriptCursor(token) {
    const textarea = document.getElementById("script-editor-textarea");
    if (!textarea || !token) return;

    const start = textarea.selectionStart ?? textarea.value.length;
    const end = textarea.selectionEnd ?? textarea.value.length;
    const before = textarea.value.slice(0, start);
    const after = textarea.value.slice(end);
    const needsSpace = before.length > 0 && !/\s$/.test(before);
    const insertion = (needsSpace ? " " : "") + token;

    textarea.value = before + insertion + after;
    const nextPos = start + insertion.length;
    textarea.focus();
    textarea.setSelectionRange(nextPos, nextPos);
    scheduleScriptDraftSave();
  }

  function buildSmartSampleScript(project) {
    const chars = project?.characters || [];
    const locs = project?.locations || [];

    const lead = chars[0]?.name || "Akira";
    const second = chars[1]?.name || "Kenji";
    const setting = locs[0]?.name || "Sector 9 Ramen Bar";
    const secondSetting = locs[1]?.name || setting;

    return [
      `PAGE 1 — ${setting.toUpperCase()}`,
      ``,
      ` Narration: Midnight rain hammers ${setting}, neon reflections shattering across the wet pavement.`,
      ``,
      `1. Wide establishing shot inside ${setting}. ${lead} steps beneath the glowing lanterns at the entrance, shaking rainwater from one shoulder while scanning the shadows.`,
      `${lead.toUpperCase()}: Keep the stove running. Syndicates put trackers on the upper transit rail.`,
      ``,
      `2. Medium close-up across the counter at ${setting}. ${second} pauses mid-motion through rising steam, eyes narrowing toward the alley doorway.`,
      `${second.toUpperCase()} (THOUGHT): Three minutes early... they already breached the perimeter.`,
      `${second.toUpperCase()}: Back room exit is clear if you move right now.`,
      ``,
      `3. Low-angle dramatic shot in ${secondSetting}. ${lead} pivots toward the rain-drenched skylight above as a red searchlight slices down between them.`,
      `${lead.toUpperCase()}: Too late for exits. Kill the lights.`,
      ``,
      `4. Extreme close-up on ${lead}'s focused eyes illuminated by crimson warning glare, rain droplets frozen in mid-air.`,
      `NARRATOR: Signal lock confirmed.`
    ].join("\n");
  }

  function scheduleScriptDraftSave() {
    updateScriptWordCount();
    setScriptDraftStatus("Unsaved...", "text-amber-400");
    if (sbState.scriptDebounceTimer) {
      clearTimeout(sbState.scriptDebounceTimer);
    }
    sbState.scriptDebounceTimer = setTimeout(() => {
      saveScriptDraft(true);
    }, 900);
  }

  async function saveScriptDraft(silent = false) {
    const project = cf().getProject();
    if (!project) return;
    if (sbState.scriptDebounceTimer) {
      clearTimeout(sbState.scriptDebounceTimer);
      sbState.scriptDebounceTimer = null;
    }

    const textarea = document.getElementById("script-editor-textarea");
    const targetInput = document.getElementById("script-target-pages");
    if (!textarea || !targetInput) return;

    const script_text = textarea.value;
    const target_page_count = Math.max(1, Math.min(30, parseInt(targetInput.value || "1", 10) || 1));
    targetInput.value = target_page_count;

    setScriptDraftStatus("Saving...", "text-amber-300");
    try {
      const updated = await cf().apiFetch(
        `/api/projects/${encodeURIComponent(project.id)}/script`,
        {
          method: "PUT",
          body: { script_text, target_page_count }
        }
      );
      project.script_text = updated.script_text;
      project.target_page_count = updated.target_page_count;
      setScriptDraftStatus("Saved ✓", "text-emerald-400");
      if (!silent) {
        cf().showToast("Saved script draft.", "success");
      }
    } catch (err) {
      setScriptDraftStatus("Save error", "text-rose-400");
      if (!silent) {
        cf().showToast(`Failed to save draft: ${err.message}`, "error");
      }
    }
  }

  async function handleGenerateStoryboardPlan() {
    const project = cf().getProject();
    if (!project || sbState.isParsing) return;
    if (cf().isAiReady && !cf().isAiReady()) {
      cf().showToast("Local-Only (Offline) Mode: AI script parsing requires Google Cloud. You can still write/save scripts and add or edit storyboard pages & panels manually!", "info");
      return;
    }

    await flushAllPendingPanelSaves();

    const textarea = document.getElementById("script-editor-textarea");
    const targetInput = document.getElementById("script-target-pages");
    const modeSelect = document.getElementById("script-parse-mode");
    const lockedCheckbox = document.getElementById("script-locked-only");

    const script_text = (textarea?.value || "").trim();
    if (script_text.length < 10) {
      cf().showToast("Enter at least a short story paragraph or script (10+ characters) before parsing.", "error");
      textarea?.focus();
      return;
    }

    const target_page_count = Math.max(1, Math.min(30, parseInt(targetInput?.value || "1", 10) || 1));
    const mode = modeSelect?.value === "append" ? "append" : "replace";
    const locked_only = Boolean(lockedCheckbox?.checked);

    if (mode === "replace" && (project.panels || []).length > 0) {
      const ok = confirm(
        `Replace the current storyboard (${project.panels.length} panel(s)) with a newly generated ${target_page_count}-page plan?\n\nTip: Choose "Append as New Pages" if you want to keep existing panels.`
      );
      if (!ok) return;
    }

    sbState.isParsing = true;
    toggleParsingUI(true);

    try {
      const updatedProject = await cf().apiFetch(
        `/api/projects/${encodeURIComponent(project.id)}/parse-script`,
        {
          method: "POST",
          body: {
            script_text,
            target_page_count,
            mode,
            locked_only
          }
        }
      );
      sbState.lastHydratedProjectId = updatedProject.id;
      cf().setProject(updatedProject, { renderAll: true });
      setScriptDraftStatus("Saved ✓", "text-emerald-400");
      cf().showToast(
        `Storyboard ready: ${updatedProject.pages.length} page(s), ${updatedProject.panels.length} panel(s) routed!`,
        "success"
      );
    } catch (err) {
      cf().showToast(`Storyboard parsing failed: ${err.message}`, "error");
    } finally {
      sbState.isParsing = false;
      toggleParsingUI(false);
    }
  }

  function syncStoryboardOfflineButton() {
    const btn = document.getElementById("generate-storyboard-btn");
    if (!btn || sbState.isParsing) return;
    const aiOffline = Boolean(cf().isAiReady && !cf().isAiReady());
    btn.disabled = aiOffline;
    btn.title = aiOffline
      ? "Requires Google Cloud connection — manual page/panel creation, script saving, and bubble editing remain active offline"
      : "";
    btn.innerHTML = aiOffline
      ? `<span>&#x1F4BB; AI Storyboard Parse (Offline — Use + Page / + Panel Manually)</span>`
      : `<span>&#x2728; Generate Storyboard Plan</span>`;
  }

  function toggleParsingUI(isLoading) {
    const btn = document.getElementById("generate-storyboard-btn");
    const banner = document.getElementById("storyboard-loading-banner");
    if (banner) banner.classList.toggle("hidden", !isLoading);
    if (btn) {
      if (isLoading) {
        btn.disabled = true;
        btn.innerHTML = `<span class="w-4 h-4 border-2 border-zinc-950 border-t-transparent rounded-full animate-spin"></span><span>Parsing with Gemini 4 Carbon...</span>`;
      } else {
        syncStoryboardOfflineButton();
      }
    }
  }

  // -------------------------------------------------------------------------
  // Right Pane: Editable Pages, Panels, Character Pills, Bubbles & Reordering
  // -------------------------------------------------------------------------

  function renderStoryboardRightPane(project) {
    const container = document.getElementById("storyboard-pages-container");
    const statsPill = document.getElementById("storyboard-stats-pill");
    if (!container || !project) return;

    const pages = [...(project.pages || [])].sort((a, b) => a.page_number - b.page_number);
    const panels = [...(project.panels || [])].sort(
      (a, b) => a.page_number - b.page_number || a.panel_order - b.panel_order
    );
    const totalBubbles = pages.reduce((acc, pg) => acc + (pg.bubbles?.length || 0), 0);

    if (statsPill) {
      statsPill.textContent = `${pages.length} page${pages.length === 1 ? "" : "s"} • ${panels.length} panel${
        panels.length === 1 ? "" : "s"
      } • ${totalBubbles} bubble${totalBubbles === 1 ? "" : "s"}`;
    }

    // Empty state when no panels exist yet (e.g. fresh workspace before parsing script)
    if (panels.length === 0) {
      const targetPageForManual = pages[0]?.page_number || 1;
      container.innerHTML = `
        <div class="bg-studio-900/70 border border-dashed border-zinc-800 rounded-2xl p-12 text-center space-y-4">
          <div class="w-12 h-12 rounded-2xl bg-amber-500/15 border border-amber-500/30 text-amber-400 font-bold text-lg flex items-center justify-center mx-auto">
            &#x1F3AC;
          </div>
          <div class="max-w-md mx-auto">
            <h4 class="text-base font-bold text-white mb-1">No Storyboard Panels Yet</h4>
            <p class="text-xs text-zinc-400 leading-relaxed">
              Write or load a sample script on the left and click <strong class="text-amber-300">Generate Storyboard Plan</strong> to let Gemini 4 Carbon break your story into 3–6 panels per page with automatic Character &amp; Location ID routing.
            </p>
          </div>
          <div class="flex items-center justify-center gap-3 pt-1">
            <button type="button" data-action="add-panel" data-page="${targetPageForManual}"
              class="rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-200 border border-zinc-700 px-4 py-2 text-xs font-semibold transition">
              + Add Manual Panel to Page ${targetPageForManual}
            </button>
          </div>
        </div>
      `;
      return;
    }

    const panelLabelById = new Map();
    panels.forEach((pn) => {
      panelLabelById.set(pn.id, `P${pn.page_number}.${pn.panel_order}`);
    });

    // Group panels by page_number (ensuring every page with panels renders even if page metadata was sparse)
    const pageMap = new Map();
    pages.forEach((pg) => pageMap.set(pg.page_number, pg));
    panels.forEach((pn) => {
      if (!pageMap.has(pn.page_number)) {
        pageMap.set(pn.page_number, {
          page_number: pn.page_number,
          layout_template: "grid_2x2",
          bubbles: []
        });
      }
    });

    const sortedPageNumbers = [...pageMap.keys()].sort((a, b) => a - b);

    container.innerHTML = sortedPageNumbers
      .map((pageNum) => {
        const page = pageMap.get(pageNum);
        const pagePanels = panels.filter((pn) => pn.page_number === pageNum);
        return renderPageCardHtml(project, page, pagePanels, panelLabelById);
      })
      .join("");
  }

  function renderPageCardHtml(project, page, pagePanels, panelLabelById) {
    const esc = cf().escapeHtml;
    const count = pagePanels.length;
    const inTargetRange = count >= 3 && count <= 6;
    const countBadgeCls = inTargetRange
      ? "bg-emerald-950/70 text-emerald-300 border-emerald-800/80"
      : "bg-amber-950/70 text-amber-300 border-amber-800/80";

    const layoutOptions = LAYOUT_TEMPLATES.map((tpl) => {
      const selected = page.layout_template === tpl.value ? "selected" : "";
      return `<option value="${esc(tpl.value)}" ${selected}>${esc(tpl.label)}</option>`;
    }).join("");

    const panelsHtml = pagePanels.length
      ? pagePanels
          .map((panel, idx) =>
            renderPanelCardHtml(project, page, panel, idx, pagePanels.length, panelLabelById)
          )
          .join("")
      : `<div class="rounded-xl border border-dashed border-zinc-800 p-6 text-center text-xs text-zinc-500">
           No panels on Page ${page.page_number}. Click "+ Add Panel" below.
         </div>`;

    return `
      <article data-page-card="${page.page_number}"
        class="bg-studio-900 border border-zinc-800 rounded-2xl overflow-hidden shadow-xl">
        <!-- Page Header -->
        <div class="px-5 py-3.5 bg-studio-850 border-b border-zinc-800/90 flex flex-wrap items-center justify-between gap-3">
          <div class="flex items-center gap-2.5">
            <span class="px-2.5 py-1 rounded-lg bg-amber-500/15 border border-amber-500/30 text-amber-300 font-bold text-xs">
              PAGE ${page.page_number}
            </span>
            <span class="text-[11px] font-mono px-2 py-0.5 rounded-full border ${countBadgeCls}">
              ${count} panel${count === 1 ? "" : "s"}
            </span>
          </div>

          <div class="flex items-center gap-2 flex-wrap">
            <label class="text-[10px] uppercase tracking-wider text-zinc-500 font-bold">Layout</label>
            <select data-action="page-layout-select" data-page="${page.page_number}"
              class="rounded-lg bg-zinc-950 border border-zinc-800 px-2.5 py-1.5 text-xs text-zinc-200 focus:outline-none focus:border-amber-500">
              ${layoutOptions}
            </select>

            <button type="button" data-action="add-panel" data-page="${page.page_number}"
              class="rounded-lg bg-zinc-800 hover:bg-zinc-700 text-amber-300 border border-zinc-700 px-2.5 py-1.5 text-xs font-semibold transition">
              + Panel
            </button>

            <button type="button" data-action="delete-page" data-page="${page.page_number}"
              title="Delete Page ${page.page_number}"
              class="rounded-lg bg-zinc-950 hover:bg-rose-950 text-zinc-400 hover:text-rose-300 border border-zinc-800 px-2.5 py-1.5 text-xs transition">
              &#x1F5D1;
            </button>
          </div>
        </div>

        <!-- Panels List -->
        <div class="p-4 sm:p-5 space-y-4" data-page-panels-list="${page.page_number}">
          ${panelsHtml}
        </div>
      </article>
    `;
  }

  function renderPanelCardHtml(project, page, panel, idxOnPage, totalOnPage, panelLabelById) {
    const esc = cf().escapeHtml;
    const chars = project.characters || [];
    const locs = project.locations || [];
    const charById = new Map(chars.map((c) => [c.id, c]));

    const cameraOptions = CAMERA_ANGLES.map((cam) => {
      const selected = panel.camera_angle === cam.value ? "selected" : "";
      return `<option value="${esc(cam.value)}" ${selected}>${esc(cam.label)}</option>`;
    }).join("");

    // Include current ratio even if custom
    const knownRatios = new Set(ASPECT_RATIOS.map((r) => r.value));
    const ratioList = knownRatios.has(panel.aspect_ratio)
      ? ASPECT_RATIOS
      : [{ value: panel.aspect_ratio, label: panel.aspect_ratio }, ...ASPECT_RATIOS];
    const ratioOptions = ratioList
      .map((r) => {
        const selected = panel.aspect_ratio === r.value ? "selected" : "";
        return `<option value="${esc(r.value)}" ${selected}>${esc(r.label)}</option>`;
      })
      .join("");

    // Active tagged Character Pills
    const taggedSet = new Set(panel.character_ids || []);
    const activeCharPills = (panel.character_ids || [])
      .map((cid) => {
        const c = charById.get(cid);
        if (!c) return "";
        const avatar = c.turnaround_image_path
          ? `<img src="${esc(c.turnaround_image_path)}" alt="" class="w-4 h-4 rounded-full object-cover border border-zinc-700" />`
          : `<span class="w-4 h-4 rounded-full bg-zinc-800 text-[9px] font-bold flex items-center justify-center text-amber-300">${esc(
              c.name.slice(0, 1).toUpperCase()
            )}</span>`;
        const pillStyle = c.is_locked
          ? "bg-emerald-950/75 border-emerald-700/80 text-emerald-200"
          : "bg-amber-950/50 border-amber-700/60 text-amber-200";
        return `
          <span class="inline-flex items-center gap-1.5 rounded-full border pl-1.5 pr-2 py-0.5 text-xs font-medium ${pillStyle}">
            ${avatar}
            <span>${esc(c.name)}</span>
            ${c.is_locked ? `<span title="Locked Soul ID" class="text-[10px]">&#x1F512;</span>` : ""}
            <button type="button"
              data-action="untag-char"
              data-panel="${esc(panel.id)}"
              data-char="${esc(c.id)}"
              title="Remove ${esc(c.name)} from panel"
              class="ml-0.5 text-zinc-400 hover:text-rose-300 font-bold leading-none">
              &times;
            </button>
          </span>
        `;
      })
      .filter(Boolean);

    // Untagged Cast Pills / Quick-Add Controls
    const untaggedChars = chars.filter((c) => !taggedSet.has(c.id));
    let addCharControlHtml = "";
    if (chars.length === 0) {
      addCharControlHtml = `<span class="text-[11px] text-zinc-500 italic">No cast in project yet</span>`;
    } else if (untaggedChars.length > 0 && untaggedChars.length <= 5) {
      addCharControlHtml = untaggedChars
        .map(
          (c) => `
          <button type="button"
            data-action="tag-char"
            data-panel="${esc(panel.id)}"
            data-char="${esc(c.id)}"
            title="Tag ${esc(c.name)} into this panel"
            class="inline-flex items-center gap-1 rounded-full border border-dashed border-zinc-700 hover:border-amber-500/70 bg-zinc-900/60 hover:bg-zinc-800 text-zinc-400 hover:text-amber-200 px-2.5 py-0.5 text-[11px] font-medium transition">
            <span>+</span>
            <span>${esc(c.name)}</span>
            ${c.is_locked ? `<span class="text-[9px]">&#x1F512;</span>` : ""}
          </button>
        `
        )
        .join("");
    } else if (untaggedChars.length > 5) {
      const opts = untaggedChars
        .map(
          (c) =>
            `<option value="${esc(c.id)}">+ ${esc(c.name)}${c.is_locked ? " (Locked)" : ""}</option>`
        )
        .join("");
      addCharControlHtml = `
        <select data-action="tag-char-select" data-panel="${esc(panel.id)}"
          class="rounded-full bg-zinc-900 border border-dashed border-zinc-700 px-2.5 py-0.5 text-[11px] text-zinc-300 focus:outline-none focus:border-amber-500">
          <option value="">+ Add Character...</option>
          ${opts}
        </select>
      `;
    }

    // Location Reference Routing Selector
    const locOptions = [`<option value="">— None / Custom Environment —</option>`]
      .concat(
        locs.map((l) => {
          const selected = panel.location_id === l.id ? "selected" : "";
          const lockTag = l.is_locked ? " 🔒" : "";
          return `<option value="${esc(l.id)}" ${selected}>${esc(l.name)}${lockTag}</option>`;
        })
      )
      .join("");

    const activeLoc = locs.find((l) => l.id === panel.location_id);
    const locPreviewBtn =
      activeLoc && activeLoc.reference_image_path
        ? `<button type="button"
             onclick="window.openLightbox('${esc(activeLoc.reference_image_path)}', '${esc(activeLoc.name)} — Location Reference')"
             title="Preview routed location sheet"
             class="shrink-0 w-7 h-7 rounded-lg overflow-hidden border border-zinc-700 hover:border-amber-400 transition">
             <img src="${esc(activeLoc.reference_image_path)}" alt="" class="w-full h-full object-cover" />
           </button>`
        : "";

    // Continuity badge
    const prevLabel = panel.previous_panel_id ? panelLabelById.get(panel.previous_panel_id) : null;
    const continuityBadge = prevLabel
      ? `<span title="Sequential continuity linked from ${esc(prevLabel)}"
           class="text-[10px] font-mono px-2 py-0.5 rounded bg-zinc-900 border border-zinc-800 text-zinc-400">
           &#x21AA; ${esc(prevLabel)}
         </span>`
      : `<span class="text-[10px] font-mono px-2 py-0.5 rounded bg-zinc-900 border border-zinc-800 text-zinc-500">
           Opening Beat
         </span>`;

    // Art status thumbnail if panel already has approved/candidate art
    const thumbPath = panel.approved_image_path || (panel.candidates?.length ? panel.candidates[panel.candidates.length - 1] : null);
    const artThumbBadge = thumbPath
      ? `<img src="${esc(thumbPath)}" alt="Panel art"
           onclick="window.openLightbox('${esc(thumbPath)}', 'Panel ${panel.page_number}.${panel.panel_order}')"
           class="w-7 h-7 rounded-md object-cover border border-emerald-700/70 cursor-zoom-in" />`
      : "";

    // Panel Bubbles (from page.bubbles matching panel.id)
    const panelBubbles = (page.bubbles || []).filter((b) => b.panel_id === panel.id);
    const bubblesHtml = panelBubbles.length
      ? panelBubbles.map((b) => renderBubbleRowHtml(panel.id, b)).join("")
      : `<p class="text-[11px] text-zinc-600 italic">Silent panel — click "+ Add Line" to attach dialogue, thought, or narration.</p>`;

    return `
      <div data-panel-card="${esc(panel.id)}"
           data-page="${page.page_number}"
           class="panel-card rounded-xl bg-zinc-950/90 border border-zinc-800/90 hover:border-zinc-700/90 p-4 space-y-3.5 transition">

        <!-- Panel Card Top Toolbar -->
        <div class="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-zinc-800/80">
          <div class="flex items-center gap-2 flex-wrap">
            <!-- Drag Handle -->
            <span draggable="true"
                  data-drag-handle="${esc(panel.id)}"
                  data-page="${page.page_number}"
                  title="Drag to reorder panel within Page ${page.page_number}"
                  class="cursor-grab active:cursor-grabbing select-none text-zinc-500 hover:text-amber-400 px-1 text-sm font-mono">
              &#x22EE;&#x22EE;
            </span>

            <span class="px-2.5 py-0.5 rounded-md bg-zinc-800 text-amber-300 font-mono font-bold text-xs border border-zinc-700/80">
              Panel ${panel.page_number}.${panel.panel_order}
            </span>

            ${continuityBadge}
            ${artThumbBadge}
            <span data-panel-save-status="${esc(panel.id)}" class="text-[11px] font-mono text-zinc-500"></span>
          </div>

          <!-- Camera, Ratio, Reorder Arrows & Delete -->
          <div class="flex items-center gap-1.5 flex-wrap">
            <select data-panel-camera="${esc(panel.id)}"
              title="Camera Angle & Framing"
              class="rounded-lg bg-studio-900 border border-zinc-800 px-2 py-1 text-xs text-zinc-200 focus:outline-none focus:border-amber-500">
              ${cameraOptions}
            </select>

            <select data-panel-ratio="${esc(panel.id)}"
              title="Panel Aspect Ratio"
              class="rounded-lg bg-studio-900 border border-zinc-800 px-2 py-1 text-xs text-zinc-200 font-mono focus:outline-none focus:border-amber-500">
              ${ratioOptions}
            </select>

            <div class="inline-flex rounded-lg border border-zinc-800 overflow-hidden bg-studio-900">
              <button type="button"
                data-action="move-panel"
                data-dir="-1"
                data-panel="${esc(panel.id)}"
                data-page="${page.page_number}"
                ${idxOnPage === 0 ? "disabled" : ""}
                title="Move panel earlier"
                class="px-2 py-1 text-xs text-zinc-300 hover:bg-zinc-800 disabled:opacity-30 disabled:pointer-events-none">
                &uarr;
              </button>
              <button type="button"
                data-action="move-panel"
                data-dir="1"
                data-panel="${esc(panel.id)}"
                data-page="${page.page_number}"
                ${idxOnPage === totalOnPage - 1 ? "disabled" : ""}
                title="Move panel later"
                class="px-2 py-1 text-xs text-zinc-300 hover:bg-zinc-800 border-l border-zinc-800 disabled:opacity-30 disabled:pointer-events-none">
                &darr;
              </button>
            </div>

            <button type="button"
              data-action="delete-panel"
              data-panel="${esc(panel.id)}"
              title="Delete panel"
              class="rounded-lg bg-studio-900 hover:bg-rose-950 text-zinc-500 hover:text-rose-300 border border-zinc-800 px-2 py-1 text-xs transition">
              &times;
            </button>
          </div>
        </div>

        <!-- Visual Prompt Editor -->
        <div>
          <div class="flex items-center justify-between mb-1">
            <label class="text-[10px] uppercase tracking-wider font-bold text-zinc-400">
              Visual Staging &amp; Action Prompt <span class="text-zinc-600 font-normal">(identity supplied via Soul ID refs)</span>
            </label>
          </div>
          <textarea data-panel-prompt="${esc(panel.id)}" rows="3"
            placeholder="Describe shot composition, character action, pose, facial expression, and lighting..."
            class="w-full rounded-xl bg-studio-900 border border-zinc-800/90 px-3 py-2 text-xs sm:text-sm text-zinc-100 leading-relaxed focus:outline-none focus:border-amber-500 resize-y">${esc(
              panel.visual_prompt || ""
            )}</textarea>
        </div>

        <!-- Reference Router Row: Character Pills + Location Selector -->
        <div class="grid grid-cols-1 md:grid-cols-12 gap-3 pt-0.5">
          <!-- Tagged Character Pills (7 cols) -->
          <div class="md:col-span-7 bg-studio-900/70 border border-zinc-800/80 rounded-xl p-2.5">
            <span class="block text-[10px] uppercase tracking-wider font-bold text-zinc-500 mb-1.5">
              Routed Cast References (${(panel.character_ids || []).length})
            </span>
            <div class="flex flex-wrap items-center gap-1.5">
              ${activeCharPills.join("")}
              ${addCharControlHtml}
            </div>
          </div>

          <!-- Location Reference Selector (5 cols) -->
          <div class="md:col-span-5 bg-studio-900/70 border border-zinc-800/80 rounded-xl p-2.5">
            <span class="block text-[10px] uppercase tracking-wider font-bold text-zinc-500 mb-1.5">
              Routed Location Reference
            </span>
            <div class="flex items-center gap-2">
              <select data-panel-location="${esc(panel.id)}"
                class="w-full rounded-lg bg-zinc-950 border border-zinc-800 px-2.5 py-1.5 text-xs text-zinc-200 focus:outline-none focus:border-amber-500">
                ${locOptions}
              </select>
              ${locPreviewBtn}
            </div>
          </div>
        </div>

        <!-- Dialogue, Thought & Narration Bubbles -->
        <div class="bg-studio-900/50 border border-zinc-800/70 rounded-xl p-3 space-y-2">
          <div class="flex items-center justify-between">
            <span class="text-[10px] uppercase tracking-wider font-bold text-zinc-500">
              Dialogue &amp; Captions (${panelBubbles.length})
            </span>
            <button type="button"
              data-action="add-bubble"
              data-panel="${esc(panel.id)}"
              class="text-[11px] text-amber-400 hover:text-amber-300 font-semibold transition">
              + Add Line
            </button>
          </div>
          <div data-panel-bubbles-wrap="${esc(panel.id)}" class="space-y-1.5">
            ${bubblesHtml}
          </div>
        </div>
      </div>
    `;
  }

  function renderBubbleRowHtml(panelId, bubble) {
    const esc = cf().escapeHtml;
    const typeOptions = BUBBLE_TYPES.map((t) => {
      const selected = bubble.bubble_type === t.value ? "selected" : "";
      return `<option value="${esc(t.value)}" ${selected}>${esc(t.label)}</option>`;
    }).join("");

    return `
      <div data-bubble-row="${esc(panelId)}" data-bubble-id="${esc(bubble.id || "")}"
           class="flex flex-wrap sm:flex-nowrap items-center gap-1.5">
        <select data-bubble-type
          class="rounded-lg bg-zinc-950 border border-zinc-800 px-2 py-1 text-[11px] text-amber-300 font-semibold focus:outline-none focus:border-amber-500">
          ${typeOptions}
        </select>
        <input type="text" data-bubble-speaker
          list="storyboard-speaker-datalist"
          value="${esc(bubble.speaker || "")}"
          placeholder="Speaker / NARRATOR"
          class="w-28 sm:w-32 shrink-0 rounded-lg bg-zinc-950 border border-zinc-800 px-2.5 py-1 text-xs text-zinc-200 font-semibold focus:outline-none focus:border-amber-500" />
        <input type="text" data-bubble-text
          value="${esc(bubble.text || "")}"
          placeholder="Dialogue, thought, or caption text..."
          class="flex-1 min-w-[160px] rounded-lg bg-zinc-950 border border-zinc-800 px-2.5 py-1 text-xs text-zinc-100 focus:outline-none focus:border-amber-500" />
        <button type="button"
          data-action="remove-bubble"
          data-panel="${esc(panelId)}"
          data-bubble-id="${esc(bubble.id || "")}"
          title="Remove line"
          class="rounded-lg bg-zinc-950 hover:bg-rose-950 text-zinc-500 hover:text-rose-300 border border-zinc-800 px-2 py-1 text-xs transition">
          &times;
        </button>
      </div>
    `;
  }

  // -------------------------------------------------------------------------
  // Panel Payload Collection, Debounced Auto-Save & Immediate Structural Sync
  // -------------------------------------------------------------------------

  function collectPanelPayloadFromDom(panelId, overrides = {}) {
    const project = cf().getProject();
    const panel = (project?.panels || []).find((p) => p.id === panelId);
    if (!panel) return null;

    const card = document.querySelector(`[data-panel-card="${CSS.escape(panelId)}"]`);
    if (!card) {
      return {
        visual_prompt: panel.visual_prompt,
        camera_angle: panel.camera_angle,
        aspect_ratio: panel.aspect_ratio,
        character_ids: panel.character_ids,
        location_id: panel.location_id,
        ...overrides
      };
    }

    const promptEl = card.querySelector(`[data-panel-prompt]`);
    const camEl = card.querySelector(`[data-panel-camera]`);
    const ratioEl = card.querySelector(`[data-panel-ratio]`);
    const locEl = card.querySelector(`[data-panel-location]`);

    const bubbleRows = [...card.querySelectorAll(`[data-bubble-row]`)];
    const bubbles = bubbleRows
      .map((row) => ({
        id: row.getAttribute("data-bubble-id") || null,
        bubble_type: row.querySelector(`[data-bubble-type]`)?.value || "speech",
        speaker: (row.querySelector(`[data-bubble-speaker]`)?.value || "").trim(),
        text: (row.querySelector(`[data-bubble-text]`)?.value || "").trim()
      }))
      .filter((b) => b.text.length > 0);

    return {
      visual_prompt: promptEl ? promptEl.value : panel.visual_prompt,
      camera_angle: camEl ? camEl.value : panel.camera_angle,
      aspect_ratio: ratioEl ? ratioEl.value : panel.aspect_ratio,
      character_ids: overrides.character_ids !== undefined ? overrides.character_ids : panel.character_ids,
      location_id:
        overrides.location_id !== undefined
          ? overrides.location_id
          : locEl
          ? locEl.value || null
          : panel.location_id,
      bubbles: overrides.bubbles !== undefined ? overrides.bubbles : bubbles
    };
  }

  function setPanelStatusIndicator(panelId, text, colorClass = "text-zinc-500") {
    const el = document.querySelector(`[data-panel-save-status="${CSS.escape(panelId)}"]`);
    if (!el) return;
    el.textContent = text;
    el.className = `text-[11px] font-mono ${colorClass}`;
  }

  function schedulePanelSave(panelId) {
    setPanelStatusIndicator(panelId, "Edited...", "text-amber-400");
    const existing = sbState.panelDebounceTimers.get(panelId);
    if (existing) clearTimeout(existing);

    const timer = setTimeout(() => {
      sbState.panelDebounceTimers.delete(panelId);
      persistPanelUpdate(panelId, {}, { reRender: false });
    }, 650);
    sbState.panelDebounceTimers.set(panelId, timer);
  }

  async function flushAllPendingPanelSaves() {
    const pendingIds = [...sbState.panelDebounceTimers.keys()];
    for (const pid of pendingIds) {
      clearTimeout(sbState.panelDebounceTimers.get(pid));
      sbState.panelDebounceTimers.delete(pid);
      await persistPanelUpdate(pid, {}, { reRender: false });
    }
    if (sbState.scriptDebounceTimer) {
      await saveScriptDraft(true);
    }
  }

  async function persistPanelUpdate(panelId, overrides = {}, options = { reRender: true }) {
    const project = cf().getProject();
    if (!project) return;

    const pending = sbState.panelDebounceTimers.get(panelId);
    if (pending) {
      clearTimeout(pending);
      sbState.panelDebounceTimers.delete(panelId);
    }

    const body = collectPanelPayloadFromDom(panelId, overrides);
    if (!body) return;

    setPanelStatusIndicator(panelId, "Saving...", "text-amber-300");
    try {
      const updatedProject = await cf().apiFetch(
        `/api/projects/${encodeURIComponent(project.id)}/panels/${encodeURIComponent(panelId)}`,
        { method: "PUT", body }
      );

      if (options.reRender) {
        cf().setProject(updatedProject, { renderAll: false });
        renderStoryboardRightPane(updatedProject);
      } else {
        // In-place sync without stealing input focus
        cf().setProject(updatedProject, { renderAll: false });
        setPanelStatusIndicator(panelId, "Saved ✓", "text-emerald-400");
      }
    } catch (err) {
      setPanelStatusIndicator(panelId, "Error", "text-rose-400");
      cf().showToast(`Failed to update panel: ${err.message}`, "error");
    }
  }

  // -------------------------------------------------------------------------
  // Structural Storyboard Actions (Tag/Untag, Bubbles, Reorder, Page/Panel CRUD)
  // -------------------------------------------------------------------------

  async function handleTagCharacter(panelId, charId, shouldAdd) {
    const project = cf().getProject();
    const panel = (project?.panels || []).find((p) => p.id === panelId);
    if (!panel || !charId) return;

    const current = [...(panel.character_ids || [])];
    const nextIds = shouldAdd
      ? current.includes(charId)
        ? current
        : [...current, charId]
      : current.filter((id) => id !== charId);

    await persistPanelUpdate(panelId, { character_ids: nextIds }, { reRender: true });
  }

  async function handleAddBubbleLine(panelId) {
    const project = cf().getProject();
    const panel = (project?.panels || []).find((p) => p.id === panelId);
    if (!panel) return;

    const currentPayload = collectPanelPayloadFromDom(panelId);
    const defaultChar = (project.characters || []).find((c) => (panel.character_ids || []).includes(c.id));
    const nextBubbles = [
      ...(currentPayload?.bubbles || []),
      {
        speaker: defaultChar ? defaultChar.name : "NARRATOR",
        text: "New line...",
        bubble_type: defaultChar ? "speech" : "narration"
      }
    ];

    await persistPanelUpdate(panelId, { bubbles: nextBubbles }, { reRender: true });

    // Focus the newly added bubble text input for fast typing
    const card = document.querySelector(`[data-panel-card="${CSS.escape(panelId)}"]`);
    const inputs = card ? card.querySelectorAll(`[data-bubble-text]`) : [];
    if (inputs.length) {
      const lastInput = inputs[inputs.length - 1];
      lastInput.focus();
      lastInput.select();
    }
  }

  async function handleRemoveBubbleRow(rowEl, panelId) {
    if (rowEl) rowEl.remove();
    await persistPanelUpdate(panelId, {}, { reRender: true });
  }

  async function handleMovePanel(pageNumber, panelId, direction) {
    const project = cf().getProject();
    if (!project) return;
    await flushAllPendingPanelSaves();

    const pagePanels = [...(project.panels || [])]
      .filter((p) => p.page_number === pageNumber)
      .sort((a, b) => a.panel_order - b.panel_order);

    const idx = pagePanels.findIndex((p) => p.id === panelId);
    const swapIdx = idx + direction;
    if (idx < 0 || swapIdx < 0 || swapIdx >= pagePanels.length) return;

    const reordered = [...pagePanels];
    const [moved] = reordered.splice(idx, 1);
    reordered.splice(swapIdx, 0, moved);

    await submitPagePanelOrder(
      pageNumber,
      reordered.map((p) => p.id)
    );
  }

  async function submitPagePanelOrder(pageNumber, orderedPanelIds) {
    const project = cf().getProject();
    if (!project) return;

    try {
      const updatedProject = await cf().apiFetch(
        `/api/projects/${encodeURIComponent(project.id)}/pages/${pageNumber}/reorder-panels`,
        {
          method: "POST",
          body: { panel_ids: orderedPanelIds }
        }
      );
      cf().setProject(updatedProject, { renderAll: false });
      renderStoryboardRightPane(updatedProject);
      cf().showToast(`Reordered Page ${pageNumber} panels & updated continuity links.`, "info");
    } catch (err) {
      cf().showToast(`Reorder failed: ${err.message}`, "error");
    }
  }

  async function handleAddPanelToPage(pageNumber) {
    const project = cf().getProject();
    if (!project) return;
    await flushAllPendingPanelSaves();

    try {
      const updatedProject = await cf().apiFetch(
        `/api/projects/${encodeURIComponent(project.id)}/pages/${pageNumber}/panels`,
        {
          method: "POST",
          body: {
            visual_prompt: "",
            camera_angle: "medium_shot",
            aspect_ratio: project.style_anchor?.aspect_ratio_default || "3:4",
            character_ids: [],
            location_id: null,
            bubbles: []
          }
        }
      );
      cf().setProject(updatedProject, { renderAll: false });
      renderStoryboardRightPane(updatedProject);
      cf().showToast(`Added panel to Page ${pageNumber}.`, "success");
    } catch (err) {
      cf().showToast(`Failed to add panel: ${err.message}`, "error");
    }
  }

  async function handleDeletePanel(panelId) {
    const project = cf().getProject();
    if (!project) return;
    const panel = (project.panels || []).find((p) => p.id === panelId);
    if (!panel) return;
    if (!confirm(`Delete Panel ${panel.page_number}.${panel.panel_order}?`)) return;

    const pending = sbState.panelDebounceTimers.get(panelId);
    if (pending) {
      clearTimeout(pending);
      sbState.panelDebounceTimers.delete(panelId);
    }

    try {
      const updatedProject = await cf().apiFetch(
        `/api/projects/${encodeURIComponent(project.id)}/panels/${encodeURIComponent(panelId)}`,
        { method: "DELETE" }
      );
      cf().setProject(updatedProject, { renderAll: false });
      renderStoryboardRightPane(updatedProject);
      cf().showToast(`Deleted Panel ${panel.page_number}.${panel.panel_order}.`, "info");
    } catch (err) {
      cf().showToast(`Delete panel failed: ${err.message}`, "error");
    }
  }

  async function handleAddBlankPage() {
    const project = cf().getProject();
    if (!project) return;
    await flushAllPendingPanelSaves();

    try {
      const updatedProject = await cf().apiFetch(
        `/api/projects/${encodeURIComponent(project.id)}/pages`,
        { method: "POST" }
      );
      cf().setProject(updatedProject, { renderAll: false });
      renderStoryboardRightPane(updatedProject);
      cf().showToast(`Added Page ${updatedProject.pages.length} with 3 starter panels.`, "success");
    } catch (err) {
      cf().showToast(`Add page failed: ${err.message}`, "error");
    }
  }

  async function handleUpdatePageLayout(pageNumber, layoutTemplate) {
    const project = cf().getProject();
    if (!project) return;

    try {
      const updatedProject = await cf().apiFetch(
        `/api/projects/${encodeURIComponent(project.id)}/pages/${pageNumber}`,
        {
          method: "PUT",
          body: { layout_template: layoutTemplate }
        }
      );
      cf().setProject(updatedProject, { renderAll: false });
      cf().showToast(`Updated Page ${pageNumber} layout to ${layoutTemplate}.`, "info");
    } catch (err) {
      cf().showToast(`Layout update failed: ${err.message}`, "error");
    }
  }

  async function handleDeletePage(pageNumber) {
    const project = cf().getProject();
    if (!project) return;
    if (!confirm(`Delete Page ${pageNumber} and all of its panels?`)) return;

    await flushAllPendingPanelSaves();
    try {
      const updatedProject = await cf().apiFetch(
        `/api/projects/${encodeURIComponent(project.id)}/pages/${pageNumber}`,
        { method: "DELETE" }
      );
      cf().setProject(updatedProject, { renderAll: false });
      renderStoryboardRightPane(updatedProject);
      cf().showToast(`Deleted Page ${pageNumber}.`, "info");
    } catch (err) {
      cf().showToast(`Delete page failed: ${err.message}`, "error");
    }
  }

  // -------------------------------------------------------------------------
  // Event Delegation & Initialization
  // -------------------------------------------------------------------------

  function renderFullStoryboardTab(project) {
    if (!project) return;
    hydrateScriptEditorIfNeeded(project, false);
    renderCastWorldQuickChips(project);
    renderStoryboardRightPane(project);
    syncStoryboardOfflineButton();
  }

  document.addEventListener("DOMContentLoaded", () => {
    if (!window.ComicForge) {
      console.error("ComicForge core bridge not found.");
      return;
    }

    // Subscribe to project changes, connectivity changes, and tab switches
    cf().onProjectRender((project) => {
      renderFullStoryboardTab(project);
    });
    if (cf().onConnectivityChange) {
      cf().onConnectivityChange(() => syncStoryboardOfflineButton());
    }

    cf().onTabChange((nextTab, prevTab) => {
      if (prevTab === "script-storyboard") {
        flushAllPendingPanelSaves();
      }
      if (nextTab === "script-storyboard") {
        const project = cf().getProject();
        if (project) renderFullStoryboardTab(project);
      }
    });

    // Left Pane: Script Editor events
    const scriptTextarea = document.getElementById("script-editor-textarea");
    const targetPagesInput = document.getElementById("script-target-pages");

    scriptTextarea?.addEventListener("input", scheduleScriptDraftSave);
    targetPagesInput?.addEventListener("change", scheduleScriptDraftSave);

    document.getElementById("save-script-draft-btn")?.addEventListener("click", () => {
      saveScriptDraft(false);
    });

    document.getElementById("insert-sample-script-btn")?.addEventListener("click", () => {
      const project = cf().getProject();
      if (!project || !scriptTextarea) return;
      if (scriptTextarea.value.trim().length > 0) {
        if (!confirm("Replace current script editor text with a sample script tailored to your Cast & Locations?")) {
          return;
        }
      }
      scriptTextarea.value = buildSmartSampleScript(project);
      scheduleScriptDraftSave();
    });

    document.getElementById("script-cast-world-chips")?.addEventListener("click", (e) => {
      const chip = e.target.closest("[data-insert-token]");
      if (!chip) return;
      insertTextAtScriptCursor(chip.getAttribute("data-insert-token"));
    });

    document.getElementById("generate-storyboard-btn")?.addEventListener("click", handleGenerateStoryboardPlan);
    document.getElementById("add-blank-page-btn")?.addEventListener("click", handleAddBlankPage);

    // Right Pane: Delegated clicks, changes, inputs & drag-and-drop on #storyboard-pages-container
    const pagesContainer = document.getElementById("storyboard-pages-container");
    if (pagesContainer) {
      pagesContainer.addEventListener("click", (e) => {
        const actionEl = e.target.closest("[data-action]");
        if (!actionEl) return;

        const action = actionEl.getAttribute("data-action");
        const panelId = actionEl.getAttribute("data-panel");
        const pageNum = parseInt(actionEl.getAttribute("data-page") || "1", 10);

        switch (action) {
          case "tag-char":
            handleTagCharacter(panelId, actionEl.getAttribute("data-char"), true);
            break;
          case "untag-char":
            handleTagCharacter(panelId, actionEl.getAttribute("data-char"), false);
            break;
          case "add-bubble":
            handleAddBubbleLine(panelId);
            break;
          case "remove-bubble":
            handleRemoveBubbleRow(actionEl.closest("[data-bubble-row]"), panelId);
            break;
          case "move-panel":
            handleMovePanel(pageNum, panelId, parseInt(actionEl.getAttribute("data-dir") || "0", 10));
            break;
          case "add-panel":
            handleAddPanelToPage(pageNum);
            break;
          case "delete-panel":
            handleDeletePanel(panelId);
            break;
          case "delete-page":
            handleDeletePage(pageNum);
            break;
        }
      });

      pagesContainer.addEventListener("change", (e) => {
        const target = e.target;

        if (target.matches("[data-action='page-layout-select']")) {
          const pageNum = parseInt(target.getAttribute("data-page") || "1", 10);
          handleUpdatePageLayout(pageNum, target.value);
          return;
        }

        if (target.matches("[data-action='tag-char-select']")) {
          const panelId = target.getAttribute("data-panel");
          const charId = target.value;
          target.value = "";
          if (charId) handleTagCharacter(panelId, charId, true);
          return;
        }

        if (target.matches("[data-panel-location]")) {
          const panelId = target.getAttribute("data-panel-location");
          persistPanelUpdate(panelId, { location_id: target.value || null }, { reRender: true });
          return;
        }

        if (target.matches("[data-panel-camera]") || target.matches("[data-panel-ratio]")) {
          const card = target.closest("[data-panel-card]");
          if (card) persistPanelUpdate(card.getAttribute("data-panel-card"), {}, { reRender: false });
          return;
        }

        if (target.matches("[data-bubble-type]")) {
          const card = target.closest("[data-panel-card]");
          if (card) schedulePanelSave(card.getAttribute("data-panel-card"));
        }
      });

      pagesContainer.addEventListener("input", (e) => {
        const target = e.target;
        if (
          target.matches("[data-panel-prompt]") ||
          target.matches("[data-bubble-speaker]") ||
          target.matches("[data-bubble-text]")
        ) {
          const card = target.closest("[data-panel-card]");
          if (card) schedulePanelSave(card.getAttribute("data-panel-card"));
        }
      });

      // HTML5 Drag-and-Drop Reordering within the same Page
      pagesContainer.addEventListener("dragstart", (e) => {
        const handle = e.target.closest("[data-drag-handle]");
        if (!handle) return;
        const panelId = handle.getAttribute("data-drag-handle");
        const pageNumber = parseInt(handle.getAttribute("data-page") || "1", 10);
        sbState.dragSource = { panelId, pageNumber };
        if (e.dataTransfer) {
          e.dataTransfer.effectAllowed = "move";
          e.dataTransfer.setData("text/plain", panelId);
        }
      });

      pagesContainer.addEventListener("dragover", (e) => {
        if (!sbState.dragSource) return;
        const overCard = e.target.closest("[data-panel-card]");
        if (!overCard) return;
        const overPage = parseInt(overCard.getAttribute("data-page") || "0", 10);
        const overPanelId = overCard.getAttribute("data-panel-card");
        if (overPage !== sbState.dragSource.pageNumber || overPanelId === sbState.dragSource.panelId) {
          return;
        }
        e.preventDefault();
        overCard.classList.add("panel-drag-over");
      });

      pagesContainer.addEventListener("dragleave", (e) => {
        const card = e.target.closest("[data-panel-card]");
        if (card) card.classList.remove("panel-drag-over");
      });

      pagesContainer.addEventListener("dragend", () => {
        sbState.dragSource = null;
        pagesContainer
          .querySelectorAll(".panel-drag-over")
          .forEach((el) => el.classList.remove("panel-drag-over"));
      });

      pagesContainer.addEventListener("drop", async (e) => {
        if (!sbState.dragSource) return;
        const targetCard = e.target.closest("[data-panel-card]");
        pagesContainer
          .querySelectorAll(".panel-drag-over")
          .forEach((el) => el.classList.remove("panel-drag-over"));
        if (!targetCard) return;

        const targetPage = parseInt(targetCard.getAttribute("data-page") || "0", 10);
        const targetPanelId = targetCard.getAttribute("data-panel-card");
        const { panelId: draggedId, pageNumber } = sbState.dragSource;
        sbState.dragSource = null;

        if (targetPage !== pageNumber || !targetPanelId || targetPanelId === draggedId) return;
        e.preventDefault();

        await flushAllPendingPanelSaves();
        const project = cf().getProject();
        const pagePanels = [...(project?.panels || [])]
          .filter((p) => p.page_number === pageNumber)
          .sort((a, b) => a.panel_order - b.panel_order);

        const ids = pagePanels.map((p) => p.id);
        const fromIdx = ids.indexOf(draggedId);
        const toIdx = ids.indexOf(targetPanelId);
        if (fromIdx < 0 || toIdx < 0) return;

        ids.splice(fromIdx, 1);
        ids.splice(toIdx, 0, draggedId);
        await submitPagePanelOrder(pageNumber, ids);
      });
    }

    // Ctrl+S / Cmd+S shortcut inside Tab 2 flushes draft & dirty panel edits
    document.addEventListener("keydown", (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
        if (cf().getActiveTab() === "script-storyboard") {
          e.preventDefault();
          flushAllPendingPanelSaves().then(() => saveScriptDraft(false));
        }
      }
    });

    // If a project was already loaded before this listener registered, render immediately
    if (cf().getProject()) {
      renderFullStoryboardTab(cf().getProject());
    }
  });
})();
