/**
 * File: static/step4_panel_studio.js
 * ComicForge Studio - Step 4B ("3. Panel Studio") Modular Frontend Controller.
 *
 * Features:
 *  - Page Filter Bar (All Pages + Page 1..N with approved/total counters) & Status Filters
 *  - Panel Production Cards showing editable prompt, camera angle, aspect ratio, & script lines
 *  - Live 4-Tier Priority Reference Thumbnail Strip with explicit Img 1..N role badges:
 *      (1) Locked Character Soul ID Turnaround Sheets
 *      (2) Location Reference Sheet
 *      (3) Global StyleAnchor Image
 *      (4) Previous Panel Approved Image (when "Chain Previous Panel" is enabled)
 *  - Variation Count Selector (1–4) & "Chain Previous Panel" continuity toggle
 *  - Parallel async candidate generation gallery with 1-Click "Approve", full-res zoom, and prune
 *  - Automated Visual QA badge & inspector comparing candidate art against locked turnaround sheets,
 *    displaying character drift warnings, editable fix prompt, and "1-Click Auto-Fix"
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

  const STATUS_FILTERS = [
    { key: "all", label: "All Panels" },
    { key: "unapproved", label: "Needs Approval" },
    { key: "approved", label: "Approved ✓" },
    { key: "drift", label: "QA Drift ⚠" }
  ];

  const psState = {
    projectId: null,
    selectedPage: "all",       // 'all' | page_number (number)
    statusFilter: "all",       // 'all' | 'unapproved' | 'approved' | 'drift'
    busyGenPanels: new Set(),  // panel.id currently running /generate
    busyQaPanels: new Set(),   // panel.id currently running /qa-check
    busyFixPanels: new Set(),  // panel.id currently running /auto-fix
    busyRestylePanels: new Set(), // panel.id currently running /restyle
    batchRunning: false,
    batchStatusLabel: "",
    focusedCandidate: new Map(), // panel.id -> candidate_path selected for QA view
    promptTimers: new Map()      // panel.id -> debounce timer ID
  };

  function cf() {
    return window.ComicForge;
  }

  // -------------------------------------------------------------------------
  // Helpers & Reference Priority Stack Computation
  // -------------------------------------------------------------------------

  function getOrderedPanels(project) {
    return [...(project?.panels || [])].sort(
      (a, b) => a.page_number - b.page_number || a.panel_order - b.panel_order
    );
  }

  function resolvePreviousPanel(orderedPanels, panel) {
    if (panel.previous_panel_id) {
      const explicit = orderedPanels.find((p) => p.id === panel.previous_panel_id);
      if (explicit) return explicit;
    }
    const idx = orderedPanels.findIndex((p) => p.id === panel.id);
    return idx > 0 ? orderedPanels[idx - 1] : null;
  }

  function getActiveCandidatePath(panel) {
    const candidates = panel.candidates || [];
    const focused = psState.focusedCandidate.get(panel.id);
    if (focused && candidates.includes(focused)) return focused;
    if (panel.approved_image_path) return panel.approved_image_path;
    const qaChecked = panel.qa_report?.checked_image_path;
    if (qaChecked && candidates.includes(qaChecked)) return qaChecked;
    return candidates.length ? candidates[candidates.length - 1] : null;
  }

  function getQaForCandidate(panel, candidatePath) {
    if (!candidatePath) return null;
    if (panel.candidate_qa && panel.candidate_qa[candidatePath]) {
      return panel.candidate_qa[candidatePath];
    }
    if (panel.qa_report && panel.qa_report.checked_image_path === candidatePath) {
      return panel.qa_report;
    }
    // Fallback for legacy single qa_report without checked_image_path
    if (
      panel.qa_report &&
      !panel.qa_report.checked_image_path &&
      (candidatePath === panel.approved_image_path ||
        candidatePath === (panel.candidates || [])[(panel.candidates || []).length - 1])
    ) {
      return panel.qa_report;
    }
    return null;
  }

  function panelHasDriftWarning(panel) {
    const activeCand = getActiveCandidatePath(panel);
    const qa = getQaForCandidate(panel, activeCand) || panel.qa_report;
    return Boolean(qa && qa.passed === false);
  }

  function matchesFilters(panel) {
    if (psState.selectedPage !== "all" && panel.page_number !== psState.selectedPage) {
      return false;
    }
    if (psState.statusFilter === "approved") {
      return Boolean(panel.approved_image_path);
    }
    if (psState.statusFilter === "unapproved") {
      return !panel.approved_image_path;
    }
    if (psState.statusFilter === "drift") {
      return panelHasDriftWarning(panel);
    }
    return true;
  }

  /**
   * Mirrors `build_panel_reference_stack` from `panel_studio_router.py` so the UI displays
   * the exact Image 1..N multimodal priority thumbnails passed to Gemini.
   */
  function computeReferencePreviewItems(project, orderedPanels, panel) {
    const items = [];
    const seenPaths = new Set();
    let imgIndex = 1;

    const charsById = new Map((project.characters || []).map((c) => [c.id, c]));
    const locsById = new Map((project.locations || []).map((l) => [l.id, l]));
    const chainEnabled = panel.chain_continuity !== false;

    // Priority 1: Locked Character Turnaround Sheets for panel.character_ids
    for (const cid of panel.character_ids || []) {
      const char = charsById.get(cid);
      if (!char) continue;
      if (char.is_locked && char.turnaround_image_path) {
        if (!seenPaths.has(char.turnaround_image_path)) {
          seenPaths.add(char.turnaround_image_path);
          items.push({
            tier: "1. Soul ID",
            imgNum: imgIndex++,
            active: true,
            label: char.name,
            sublabel: "Locked Turnaround",
            path: char.turnaround_image_path,
            tone: "emerald"
          });
        }
      } else {
        items.push({
          tier: "1. Cast",
          imgNum: null,
          active: false,
          warning: true,
          label: char.name,
          sublabel: char.turnaround_image_path ? "Unlocked (Text-Only)" : "No Sheet (Text-Only)",
          path: char.turnaround_image_path || null,
          tone: "amber"
        });
      }
    }

    // Priority 2: Location Reference Sheet
    if (panel.location_id) {
      const loc = locsById.get(panel.location_id);
      if (loc) {
        if (loc.reference_image_path && !seenPaths.has(loc.reference_image_path)) {
          seenPaths.add(loc.reference_image_path);
          items.push({
            tier: "2. Location",
            imgNum: imgIndex++,
            active: true,
            label: loc.name,
            sublabel: loc.is_locked ? "Locked Sheet" : "Reference Sheet",
            path: loc.reference_image_path,
            tone: "sky"
          });
        } else {
          items.push({
            tier: "2. Location",
            imgNum: null,
            active: false,
            label: loc.name,
            sublabel: "Text Description",
            path: null,
            tone: "zinc"
          });
        }
      }
    }

    // Priority 3: Global StyleAnchor Image
    const styleRefs = project.style_anchor?.reference_image_paths || [];
    const primaryStylePath = styleRefs.length ? styleRefs[styleRefs.length - 1] : null;
    if (primaryStylePath && !seenPaths.has(primaryStylePath)) {
      seenPaths.add(primaryStylePath);
      items.push({
        tier: "3. StyleAnchor",
        imgNum: imgIndex++,
        active: true,
        label: "Style Bible",
        sublabel: project.style_anchor?.is_locked ? "Locked Anchor" : "Style Sample",
        path: primaryStylePath,
        tone: "purple"
      });
    } else {
      items.push({
        tier: "3. StyleAnchor",
        imgNum: null,
        active: false,
        label: "Style Bible",
        sublabel: "Prompt Rules Active",
        path: null,
        tone: "zinc"
      });
    }

    // Priority 4: Previous Panel Approved Image (Scene Continuity)
    const prevPanel = resolvePreviousPanel(orderedPanels, panel);
    if (!prevPanel) {
      items.push({
        tier: "4. Continuity",
        imgNum: null,
        active: false,
        label: "Opening Panel",
        sublabel: "No prior panel",
        path: null,
        tone: "zinc"
      });
    } else if (!chainEnabled) {
      items.push({
        tier: "4. Continuity",
        imgNum: null,
        active: false,
        label: `Panel ${prevPanel.page_number}.${prevPanel.panel_order}`,
        sublabel: "Chaining Off",
        path: prevPanel.approved_image_path || null,
        tone: "zinc"
      });
    } else if (prevPanel.approved_image_path && !seenPaths.has(prevPanel.approved_image_path)) {
      seenPaths.add(prevPanel.approved_image_path);
      items.push({
        tier: "4. Continuity",
        imgNum: imgIndex++,
        active: true,
        label: `Panel ${prevPanel.page_number}.${prevPanel.panel_order}`,
        sublabel: "Chained Approved",
        path: prevPanel.approved_image_path,
        tone: "amber"
      });
    } else {
      items.push({
        tier: "4. Continuity",
        imgNum: null,
        active: false,
        warning: true,
        label: `Panel ${prevPanel.page_number}.${prevPanel.panel_order}`,
        sublabel: "Approve prior panel to chain",
        path: null,
        tone: "amber"
      });
    }

    return { items, activeImageCount: imgIndex - 1 };
  }

  // -------------------------------------------------------------------------
  // Rendering: Top Summary, Page Filter Bar & Panel Production Cards
  // -------------------------------------------------------------------------

  function renderPanelStudioTab(project) {
    if (!project) return;
    if (psState.projectId !== project.id) {
      psState.projectId = project.id;
      psState.selectedPage = "all";
      psState.statusFilter = "all";
      psState.focusedCandidate.clear();
    }

    const orderedPanels = getOrderedPanels(project);
    const pageNumbers = [
      ...new Set([
        ...(project.pages || []).map((pg) => pg.page_number),
        ...orderedPanels.map((pn) => pn.page_number)
      ])
    ].sort((a, b) => a - b);

    if (psState.selectedPage !== "all" && !pageNumbers.includes(psState.selectedPage)) {
      psState.selectedPage = "all";
    }

    renderHeaderAndFilterBars(project, orderedPanels, pageNumbers);
    renderCardsList(project, orderedPanels);
  }

  function renderHeaderAndFilterBars(project, orderedPanels, pageNumbers) {
    const esc = cf().escapeHtml;
    const totalPanels = orderedPanels.length;
    const approvedTotal = orderedPanels.filter((p) => Boolean(p.approved_image_path)).length;
    const driftTotal = orderedPanels.filter((p) => panelHasDriftWarning(p)).length;
    const pct = totalPanels > 0 ? Math.round((approvedTotal / totalPanels) * 100) : 0;

    const pillEl = document.getElementById("ps-approval-pill");
    if (pillEl) {
      pillEl.textContent = `${approvedTotal} / ${totalPanels} approved (${pct}%)`;
      pillEl.className =
        totalPanels > 0 && approvedTotal === totalPanels
          ? "text-[11px] font-mono px-2.5 py-0.5 rounded-full bg-emerald-950/90 border border-emerald-700 text-emerald-300"
          : "text-[11px] font-mono px-2.5 py-0.5 rounded-full bg-zinc-950 border border-zinc-800 text-amber-300";
    }

    const progressBar = document.getElementById("ps-approval-progress-bar");
    if (progressBar) {
      progressBar.style.width = `${pct}%`;
    }

    const visiblePanels = orderedPanels.filter(matchesFilters);
    const unrenderedVisible = visiblePanels.filter((p) => !(p.candidates || []).length && !p.approved_image_path);
    const inspectableVisible = visiblePanels.filter(
      (p) => Boolean(p.approved_image_path) || (p.candidates || []).length > 0
    );

    const aiOffline = Boolean(cf().isAiReady && !cf().isAiReady());

    const batchRenderBtn = document.getElementById("ps-batch-render-btn");
    if (batchRenderBtn) {
      batchRenderBtn.disabled = aiOffline || psState.batchRunning || unrenderedVisible.length === 0;
      batchRenderBtn.title = aiOffline ? "Requires Google Cloud connection" : "";
      batchRenderBtn.innerHTML = psState.batchRunning
        ? `<span class="inline-block w-3.5 h-3.5 border-2 border-zinc-950 border-t-transparent rounded-full animate-spin mr-1.5 align-middle"></span>${esc(psState.batchStatusLabel || "Batch Working...")}`
        : aiOffline
        ? `&#x1F4BB; Batch Render (Offline)`
        : `&#x2728; Render Unrendered (${unrenderedVisible.length})`;
    }

    const batchQaBtn = document.getElementById("ps-batch-qa-btn");
    if (batchQaBtn) {
      batchQaBtn.disabled = aiOffline || psState.batchRunning || inspectableVisible.length === 0;
      batchQaBtn.title = aiOffline ? "Requires Google Cloud connection" : "";
      batchQaBtn.innerHTML = aiOffline
        ? `&#x1F4BB; Batch QA (Offline)`
        : `&#x1F50D; Run QA on Visible (${inspectableVisible.length})`;
    }

    // Page Filter Pills
    const pageBar = document.getElementById("ps-page-filter-bar");
    if (pageBar) {
      const allActive = psState.selectedPage === "all";
      const buttons = [
        `<button type="button" data-ps-page="all"
           class="px-3 py-1 rounded-lg text-xs font-semibold border transition ${
             allActive
               ? "bg-amber-500 text-zinc-950 border-amber-400 shadow-sm"
               : "bg-zinc-950 hover:bg-zinc-800 text-zinc-300 border-zinc-800"
           }">
           All Pages <span class="font-mono text-[11px] opacity-80">(${approvedTotal}/${totalPanels})</span>
         </button>`
      ];

      for (const pgNum of pageNumbers) {
        const pgPanels = orderedPanels.filter((p) => p.page_number === pgNum);
        const pgApproved = pgPanels.filter((p) => Boolean(p.approved_image_path)).length;
        const isActive = psState.selectedPage === pgNum;
        const allPgDone = pgPanels.length > 0 && pgApproved === pgPanels.length;
        buttons.push(`
          <button type="button" data-ps-page="${pgNum}"
            class="px-3 py-1 rounded-lg text-xs font-semibold border transition ${
              isActive
                ? "bg-amber-500 text-zinc-950 border-amber-400 shadow-sm"
                : allPgDone
                ? "bg-emerald-950/60 hover:bg-emerald-900/60 text-emerald-300 border-emerald-800/70"
                : "bg-zinc-950 hover:bg-zinc-800 text-zinc-300 border-zinc-800"
            }">
            Page ${esc(String(pgNum))} <span class="font-mono text-[11px] opacity-85">(${pgApproved}/${pgPanels.length})</span>
          </button>
        `);
      }
      pageBar.innerHTML = buttons.join("");
    }

    // Status Filter Pills
    const statusBar = document.getElementById("ps-status-filter-bar");
    if (statusBar) {
      statusBar.innerHTML = STATUS_FILTERS.map((sf) => {
        const isActive = psState.statusFilter === sf.key;
        let countSuffix = "";
        if (sf.key === "drift" && driftTotal > 0) countSuffix = ` (${driftTotal})`;
        return `
          <button type="button" data-ps-status="${esc(sf.key)}"
            class="px-2.5 py-1 rounded-lg text-xs font-medium border transition ${
              isActive
                ? "bg-zinc-800 text-amber-300 border-amber-500/60"
                : "bg-zinc-950 hover:bg-zinc-900 text-zinc-400 border-zinc-800"
            }">
            ${esc(sf.label + countSuffix)}
          </button>
        `;
      }).join("");
    }
  }

  function renderCardsList(project, orderedPanels) {
    const container = document.getElementById("ps-cards-container");
    if (!container) return;

    if (orderedPanels.length === 0) {
      container.innerHTML = `
        <div class="bg-studio-900/80 border border-dashed border-zinc-800 rounded-2xl p-12 text-center max-w-2xl mx-auto space-y-4">
          <div class="w-12 h-12 rounded-2xl bg-amber-500/15 border border-amber-500/30 text-amber-400 font-bold text-lg flex items-center justify-center mx-auto">
            3
          </div>
          <div>
            <h4 class="text-base font-bold text-white mb-1">No Storyboard Panels to Render Yet</h4>
            <p class="text-xs text-zinc-400 leading-relaxed max-w-md mx-auto">
              Break down your script or add manual panels in <strong class="text-amber-300">2. Script &amp; Storyboard</strong> first, then return here to batch-generate variations and run automated Visual QA.
            </p>
          </div>
          <button type="button" onclick="window.switchStudioTab('script-storyboard')"
            class="rounded-xl bg-amber-500 hover:bg-amber-400 text-zinc-950 font-semibold px-5 py-2.5 text-xs transition">
            &larr; Go to 2. Script &amp; Storyboard
          </button>
        </div>
      `;
      return;
    }

    const filtered = orderedPanels.filter(matchesFilters);
    if (filtered.length === 0) {
      container.innerHTML = `
        <div class="bg-studio-900/60 border border-dashed border-zinc-800 rounded-2xl p-10 text-center space-y-3">
          <p class="text-sm font-semibold text-zinc-300">No panels match the current filter.</p>
          <button type="button" data-ps-action="reset-filters"
            class="rounded-xl bg-zinc-800 hover:bg-zinc-700 text-amber-300 border border-zinc-700 px-4 py-2 text-xs font-semibold transition">
            Show All Panels
          </button>
        </div>
      `;
      return;
    }

    container.innerHTML = filtered
      .map((panel) => renderSinglePanelCardHtml(project, orderedPanels, panel))
      .join("");
  }

  /**
   * Re-renders ONLY a single panel card in-place (preserving focus/typing on neighboring cards)
   * and updates top header progress counters.
   */
  function refreshSinglePanelCardInDom(panelId) {
    const project = cf().getProject();
    if (!project) return;

    const orderedPanels = getOrderedPanels(project);
    const pageNumbers = [
      ...new Set([
        ...(project.pages || []).map((pg) => pg.page_number),
        ...orderedPanels.map((pn) => pn.page_number)
      ])
    ].sort((a, b) => a - b);

    renderHeaderAndFilterBars(project, orderedPanels, pageNumbers);

    const panel = orderedPanels.find((p) => p.id === panelId);
    if (!panel) {
      renderCardsList(project, orderedPanels);
      return;
    }

    const existingEl = document.querySelector(`[data-ps-card="${CSS.escape(panelId)}"]`);
    if (!matchesFilters(panel) || !existingEl) {
      renderCardsList(project, orderedPanels);
      return;
    }

    existingEl.outerHTML = renderSinglePanelCardHtml(project, orderedPanels, panel);
  }

  function renderSinglePanelCardHtml(project, orderedPanels, panel) {
    const esc = cf().escapeHtml;
    const isGenerating = psState.busyGenPanels.has(panel.id);
    const isCheckingQa = psState.busyQaPanels.has(panel.id);
    const isAutoFixing = psState.busyFixPanels.has(panel.id);
    const isRestyling = psState.busyRestylePanels.has(panel.id);
    const isAnyBusy = isGenerating || isCheckingQa || isAutoFixing || isRestyling;
    const aiOffline = Boolean(cf().isAiReady && !cf().isAiReady());

    const candidates = panel.candidates || [];
    const activeCandPath = getActiveCandidatePath(panel);
    const activeCandIdx = activeCandPath ? candidates.indexOf(activeCandPath) : -1;
    const activeQa = getQaForCandidate(panel, activeCandPath);

    const numVars = Math.max(1, Math.min(4, Number(panel.num_variations) || 2));
    const chainContinuity = panel.chain_continuity !== false;

    // Camera & Aspect Ratio Selectors
    const cameraOptions = CAMERA_ANGLES.map((cam) => {
      const sel = panel.camera_angle === cam.value ? "selected" : "";
      return `<option value="${esc(cam.value)}" ${sel}>${esc(cam.label)}</option>`;
    }).join("");

    const knownRatios = new Set(ASPECT_RATIOS.map((r) => r.value));
    const ratioList = knownRatios.has(panel.aspect_ratio)
      ? ASPECT_RATIOS
      : [{ value: panel.aspect_ratio || "3:4", label: panel.aspect_ratio || "3:4" }, ...ASPECT_RATIOS];
    const ratioOptions = ratioList
      .map((r) => {
        const sel = panel.aspect_ratio === r.value ? "selected" : "";
        return `<option value="${esc(r.value)}" ${sel}>${esc(r.label)}</option>`;
      })
      .join("");

    // Top-right QA Badge Button + Approval Status Pill
    let qaHeaderBadgeHtml = "";
    if (isCheckingQa) {
      qaHeaderBadgeHtml = `
        <span class="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold bg-amber-950/90 text-amber-300 border border-amber-700">
          <span class="w-3 h-3 border-2 border-amber-300 border-t-transparent rounded-full animate-spin"></span>
          <span>Inspecting QA...</span>
        </span>
      `;
    } else if (activeQa) {
      if (activeQa.passed) {
        qaHeaderBadgeHtml = `
          <button type="button"
            data-ps-action="run-qa"
            data-panel="${esc(panel.id)}"
            data-cand-path="${esc(activeCandPath || "")}"
            ${isAnyBusy ? "disabled" : ""}
            title="Visual QA Passed — click to re-run inspection"
            class="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-emerald-950/90 hover:bg-emerald-900/90 text-emerald-300 border border-emerald-700/90 transition">
            <span>&#x2713; QA Passed</span>
            <span class="font-mono text-[11px] opacity-85">${Math.round(Number(activeQa.score ?? 100))}%</span>
          </button>
        `;
      } else {
        const issueCount = (activeQa.drift_issues || activeQa.issues || []).length || 1;
        qaHeaderBadgeHtml = `
          <button type="button"
            data-ps-action="run-qa"
            data-panel="${esc(panel.id)}"
            data-cand-path="${esc(activeCandPath || "")}"
            ${isAnyBusy ? "disabled" : ""}
            title="Drift warnings detected — click to re-run Visual QA"
            class="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-rose-950/90 hover:bg-rose-900/90 text-rose-200 border border-rose-600/80 transition">
            <span>&#x26A0; Drift (${issueCount})</span>
            <span class="font-mono text-[11px] opacity-85">${Math.round(Number(activeQa.score ?? 55))}%</span>
          </button>
        `;
      }
    } else if (activeCandPath) {
      qaHeaderBadgeHtml = `
        <button type="button"
          data-ps-action="run-qa"
          data-panel="${esc(panel.id)}"
          data-cand-path="${esc(activeCandPath)}"
          ${isAnyBusy ? "disabled" : ""}
          class="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold bg-zinc-800 hover:bg-zinc-700 text-amber-300 border border-amber-500/40 transition">
          <span>&#x1F50D; Run Visual QA</span>
        </button>
      `;
    }

    const approvalBadgeHtml = panel.approved_image_path
      ? `<span class="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold bg-emerald-950 text-emerald-300 border border-emerald-700/80">
           &#x2713; APPROVED
         </span>`
      : candidates.length > 0
      ? `<span class="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-semibold bg-amber-950/70 text-amber-300 border border-amber-800/70">
           ${candidates.length} TAKE${candidates.length === 1 ? "" : "S"}
         </span>`
      : `<span class="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-semibold bg-zinc-900 text-zinc-500 border border-zinc-800">
           UNRENDERED
         </span>`;

    // Dialogue context lines (read-only script reference from page.bubbles)
    const pageObj = (project.pages || []).find((pg) => pg.page_number === panel.page_number);
    const panelBubbles = (pageObj?.bubbles || []).filter((b) => b.panel_id === panel.id);
    const dialogueContextHtml = panelBubbles.length
      ? `<div class="rounded-xl bg-zinc-950/70 border border-zinc-800/80 px-3 py-2 space-y-1">
           <span class="block text-[10px] uppercase tracking-wider font-bold text-zinc-500">Script Beat Dialogue (Overlay Layer — Excluded from Pixel Art)</span>
           ${panelBubbles
             .map(
               (b) =>
                 `<div class="text-xs text-zinc-300 truncate"><span class="font-semibold text-amber-300/90">${esc(
                   b.speaker || b.bubble_type.toUpperCase()
                 )}:</span> &ldquo;${esc(b.text)}&rdquo;</div>`
             )
             .join("")}
         </div>`
      : "";

    // Priority Reference Thumbnails Strip
    const { items: refItems, activeImageCount } = computeReferencePreviewItems(
      project,
      orderedPanels,
      panel
    );
    const refTilesHtml = refItems.map((item) => renderReferenceTileHtml(item)).join("");

    // Variation Selector (1..4)
    const variationBtnsHtml = [1, 2, 3, 4]
      .map((n) => {
        const selected = numVars === n;
        return `
          <button type="button"
            data-ps-action="set-variations"
            data-panel="${esc(panel.id)}"
            data-count="${n}"
            ${isAnyBusy ? "disabled" : ""}
            class="flex-1 py-1.5 rounded-lg text-xs font-bold border transition ${
              selected
                ? "bg-amber-500 text-zinc-950 border-amber-400 shadow-sm"
                : "bg-zinc-950 hover:bg-zinc-800 text-zinc-300 border-zinc-800"
            }">
            ${n}x
          </button>
        `;
      })
      .join("");

    // Candidate Gallery HTML
    const galleryHtml = renderCandidateGalleryHtml(
      panel,
      candidates,
      activeCandPath,
      isGenerating,
      isAutoFixing,
      isAnyBusy,
      numVars,
      activeImageCount
    );

    // Visual QA Report & 1-Click Auto-Fix Console HTML
    const qaConsoleHtml = renderQaConsoleHtml(
      panel,
      candidates,
      activeCandPath,
      activeCandIdx,
      activeQa,
      isCheckingQa,
      isAutoFixing,
      isAnyBusy
    );

    const cardBorderCls = isAnyBusy
      ? "border-amber-500/70 generating-card"
      : panel.approved_image_path
      ? "border-emerald-800/60"
      : activeQa && !activeQa.passed
      ? "border-rose-800/70"
      : "border-zinc-800";

    return `
      <article data-ps-card="${esc(panel.id)}"
        class="bg-studio-900 border ${cardBorderCls} rounded-2xl overflow-hidden shadow-xl transition">

        <!-- Card Top Header -->
        <div class="px-5 py-3.5 bg-studio-850 border-b border-zinc-800/90 flex flex-wrap items-center justify-between gap-3">
          <div class="flex items-center gap-2.5 flex-wrap">
            <span class="px-2.5 py-1 rounded-lg bg-amber-500/15 border border-amber-500/30 text-amber-300 font-bold text-xs font-mono">
              PAGE ${panel.page_number} &bull; PANEL ${panel.page_number}.${panel.panel_order}
            </span>

            <select data-ps-camera="${esc(panel.id)}"
              ${isAnyBusy ? "disabled" : ""}
              title="Camera Angle"
              class="rounded-lg bg-zinc-950 border border-zinc-800 px-2.5 py-1 text-xs text-zinc-200 focus:outline-none focus:border-amber-500">
              ${cameraOptions}
            </select>

            <select data-ps-ratio="${esc(panel.id)}"
              ${isAnyBusy ? "disabled" : ""}
              title="Aspect Ratio"
              class="rounded-lg bg-zinc-950 border border-zinc-800 px-2.5 py-1 text-xs font-mono text-zinc-200 focus:outline-none focus:border-amber-500">
              ${ratioOptions}
            </select>

            <span data-ps-save-status="${esc(panel.id)}" class="text-[11px] font-mono text-zinc-500"></span>
          </div>

          <div class="flex items-center gap-2 flex-wrap">
            ${
              (cf().getStyleSync?.()?.panels || []).some((sp) => sp.id === panel.id && sp.out_of_sync)
                ? `<span title="Active take was rendered under a previous Style Bible — click Restyle on any take below to convert medium while keeping pose & framing"
                     class="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold bg-amber-950 text-amber-300 border border-amber-600/80">
                     &#x1F3A8; OLD STYLE
                   </span>`
                : ""
            }
            ${qaHeaderBadgeHtml}
            ${approvalBadgeHtml}
          </div>
        </div>

        <!-- Card Main 2-Column Body -->
        <div class="p-5 grid grid-cols-1 xl:grid-cols-12 gap-6">

          <!-- LEFT 5 COLS: Prompt, Priority Reference Stack & Batch Controls -->
          <div class="xl:col-span-5 flex flex-col justify-between space-y-4">
            <div class="space-y-3.5">
              <!-- Visual Prompt -->
              <div>
                <div class="flex items-center justify-between mb-1">
                  <label class="text-[10px] uppercase tracking-wider font-bold text-zinc-400">
                    Visual Staging Prompt
                  </label>
                  <button type="button"
                    onclick="window.switchStudioTab('script-storyboard')"
                    class="text-[11px] text-zinc-500 hover:text-amber-300 transition">
                    Edit Cast/Location Tags in Tab 2 &rarr;
                  </button>
                </div>
                <textarea data-ps-prompt="${esc(panel.id)}" rows="3"
                  ${isAnyBusy ? "disabled" : ""}
                  placeholder="Scene composition, character action, pose, expression, lighting..."
                  class="w-full rounded-xl bg-zinc-950 border border-zinc-800 px-3.5 py-2 text-xs sm:text-sm text-zinc-100 leading-relaxed focus:outline-none focus:border-amber-500 resize-y disabled:opacity-60">${esc(
                    panel.visual_prompt || ""
                  )}</textarea>
              </div>

              ${dialogueContextHtml}

              <!-- 4-Tier Priority Reference Thumbnail Strip -->
              <div class="rounded-xl bg-zinc-950/80 border border-zinc-800/90 p-3 space-y-2.5">
                <div class="flex items-center justify-between">
                  <span class="text-[10px] uppercase tracking-wider font-bold text-zinc-400">
                    Priority Reference Stack (Auto-Routed)
                  </span>
                  <span class="text-[11px] font-mono text-amber-300">
                    ${activeImageCount} active image ref${activeImageCount === 1 ? "" : "s"}
                  </span>
                </div>
                <div class="grid grid-cols-2 sm:grid-cols-4 xl:grid-cols-2 gap-2">
                  ${refTilesHtml}
                </div>
              </div>
            </div>

            <!-- Variation Count, Continuity Toggle & Generate CTA -->
            <div class="rounded-xl bg-studio-850 border border-zinc-800 p-3.5 space-y-3">
              <div class="grid grid-cols-1 sm:grid-cols-2 gap-3 items-center">
                <div>
                  <span class="block text-[10px] uppercase tracking-wider font-bold text-zinc-400 mb-1">
                    Parallel Variations (1–4)
                  </span>
                  <div class="flex items-center gap-1.5">
                    ${variationBtnsHtml}
                  </div>
                </div>

                <div class="sm:pl-2">
                  <span class="block text-[10px] uppercase tracking-wider font-bold text-zinc-400 mb-1">
                    Scene Continuity
                  </span>
                  <label class="inline-flex items-center gap-2 text-xs text-zinc-200 cursor-pointer select-none bg-zinc-950 border border-zinc-800 rounded-lg px-3 py-1.5 w-full">
                    <input type="checkbox"
                      data-ps-action="toggle-chain"
                      data-panel="${esc(panel.id)}"
                      ${chainContinuity ? "checked" : ""}
                      ${isAnyBusy ? "disabled" : ""}
                      class="rounded bg-zinc-900 border-zinc-700 text-amber-500 focus:ring-amber-500" />
                    <span class="font-medium">Chain Previous Panel</span>
                  </label>
                </div>
              </div>

              <input type="text"
                data-ps-extra="${esc(panel.id)}"
                ${isAnyBusy ? "disabled" : ""}
                placeholder="Optional batch art note (e.g. stronger rim lighting, dynamic rain streaks)..."
                class="w-full rounded-lg bg-zinc-950 border border-zinc-800 px-3 py-1.5 text-xs text-zinc-200 focus:outline-none focus:border-amber-500 disabled:opacity-60" />

              <div class="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                ${
                  candidates.length > 0
                    ? `<label class="inline-flex items-center gap-1.5 text-[11px] text-zinc-400 cursor-pointer select-none">
                         <input type="checkbox" data-ps-replace="${esc(panel.id)}"
                           class="rounded bg-zinc-950 border-zinc-700 text-amber-500 focus:ring-amber-500" />
                         <span>Clear unapproved takes</span>
                       </label>`
                    : `<span></span>`
                }

                <button type="button"
                  data-ps-action="generate-panel"
                  data-panel="${esc(panel.id)}"
                  ${isAnyBusy || aiOffline ? "disabled" : ""}
                  title="${aiOffline ? "Requires Google Cloud connection — approving existing takes & editing prompts remain available offline" : ""}"
                  class="flex-1 sm:flex-none rounded-xl bg-gradient-to-r from-amber-500 to-amber-400 hover:from-amber-400 hover:to-amber-300 disabled:opacity-50 disabled:pointer-events-none text-zinc-950 font-bold px-5 py-2 text-xs transition shadow-md shadow-amber-500/10">
                  ${
                    isGenerating
                      ? `Rendering ${numVars} Variation${numVars === 1 ? "" : "s"}...`
                      : aiOffline
                      ? `&#x1F4BB; AI Render Offline`
                      : candidates.length > 0
                      ? `&#x21BB; Render ${numVars} More Variation${numVars === 1 ? "" : "s"}`
                      : `&#x2728; Generate ${numVars} Variation${numVars === 1 ? "" : "s"}`
                  }
                </button>
              </div>
            </div>
          </div>

          <!-- RIGHT 7 COLS: Candidate Gallery & Automated Visual QA Console -->
          <div class="xl:col-span-7 flex flex-col justify-between space-y-4">
            ${galleryHtml}
            ${qaConsoleHtml}
          </div>

        </div>
      </article>
    `;
  }

  function renderReferenceTileHtml(item) {
    const esc = cf().escapeHtml;
    const toneStyles = {
      emerald: "border-emerald-800/70 bg-emerald-950/30",
      sky: "border-sky-800/70 bg-sky-950/30",
      purple: "border-purple-800/70 bg-purple-950/30",
      amber: item.active
        ? "border-amber-700/80 bg-amber-950/30"
        : "border-dashed border-amber-700/60 bg-amber-950/20",
      zinc: "border-dashed border-zinc-800 bg-zinc-900/40 opacity-75"
    };
    const boxCls = toneStyles[item.tone] || toneStyles.zinc;

    const imgBadge = item.imgNum
      ? `<span class="px-1.5 py-0.5 rounded bg-amber-500 text-zinc-950 font-mono font-black text-[10px] leading-none">
           Img ${item.imgNum}
         </span>`
      : item.warning
      ? `<span class="px-1.5 py-0.5 rounded bg-amber-950 text-amber-300 border border-amber-700/70 font-mono font-bold text-[9px] leading-none">
           WARN
         </span>`
      : `<span class="px-1.5 py-0.5 rounded bg-zinc-800 text-zinc-400 font-mono text-[9px] leading-none">
           TEXT
         </span>`;

    const thumbHtml = item.path
      ? `<img src="${esc(item.path)}" alt="${esc(item.label)}"
           onclick="window.openLightbox('${esc(item.path)}', '${esc(item.tier)} — ${esc(item.label)}')"
           class="w-10 h-10 rounded-lg object-cover border border-zinc-700 shrink-0 cursor-zoom-in hover:border-amber-400 transition" />`
      : item.warning && item.tier === "1. Cast"
      ? `<button type="button" onclick="window.switchStudioTab('cast-world')"
           title="Lock character turnaround in Tab 1"
           class="w-10 h-10 rounded-lg bg-amber-950/60 border border-amber-700/60 text-amber-300 text-xs font-bold shrink-0 flex items-center justify-center hover:bg-amber-900/60 transition">
           &#x1F513;
         </button>`
      : `<div class="w-10 h-10 rounded-lg bg-zinc-900 border border-zinc-800 text-zinc-500 text-xs shrink-0 flex items-center justify-center font-mono">
           &mdash;
         </div>`;

    return `
      <div class="rounded-xl border ${boxCls} p-2 flex items-center gap-2.5 min-w-0">
        ${thumbHtml}
        <div class="min-w-0 flex-1">
          <div class="flex items-center justify-between gap-1 mb-0.5">
            <span class="text-[9px] uppercase tracking-wider font-bold text-zinc-400 truncate">${esc(item.tier)}</span>
            ${imgBadge}
          </div>
          <div class="text-xs font-semibold text-zinc-100 truncate">${esc(item.label)}</div>
          <div class="text-[10px] text-zinc-400 truncate">${esc(item.sublabel)}</div>
        </div>
      </div>
    `;
  }

  function buildPanelDiskVersionBarHtml(panel, activeCandPath, isAnyBusy) {
    const esc = cf().escapeHtml;
    const pSync = (cf().getStyleSync?.()?.panels || []).find((sp) => sp.id === panel.id);
    const versions = pSync?.versions || [];
    if (!versions.length) return "";

    const currentPath = activeCandPath || panel.approved_image_path || "";
    const curIdx = versions.findIndex((v) => v.path === currentPath);
    const canPrev = versions.length > 0 && (curIdx > 0 || (curIdx === -1 && versions.length > 0));
    const canNext = curIdx >= 0 && curIdx < versions.length - 1;
    const deleteTarget = currentPath || versions[versions.length - 1].path;

    return `
      <div class="mb-2.5 rounded-xl bg-zinc-950/90 border border-zinc-800/90 px-3 py-2 flex flex-wrap sm:flex-nowrap items-center gap-1.5 text-[11px]">
        <span class="text-[10px] font-mono uppercase tracking-wider text-zinc-400 shrink-0">Disk Takes (${versions.length}):</span>
        <button type="button"
          data-ps-action="step-panel-version"
          data-panel="${esc(panel.id)}"
          data-delta="-1"
          ${!canPrev || isAnyBusy ? "disabled" : ""}
          title="Previous / Undo take in creation order"
          class="rounded-md bg-zinc-900 hover:bg-zinc-800 disabled:opacity-35 disabled:pointer-events-none text-zinc-200 border border-zinc-800 px-2 py-1 font-bold transition">
          &#x25C0;
        </button>
        <select
          data-ps-version-select="${esc(panel.id)}"
          ${isAnyBusy ? "disabled" : ""}
          title="Chronological list of all created takes on disk for Panel ${panel.page_number}.${panel.panel_order}"
          class="flex-1 min-w-[160px] rounded-md bg-zinc-900 border border-zinc-800 px-2 py-1 text-[11px] text-zinc-200 focus:outline-none focus:border-amber-500">
          ${!currentPath ? `<option value="" selected style="background-color:#18181b;color:#a1a1aa;">-- Select take on disk to restore (${versions.length}) --</option>` : ""}
          ${versions
            .map((v) => {
              const attached = (panel.candidates || []).includes(v.path);
              const approved = panel.approved_image_path === v.path;
              const styleTag = v.in_current_style === false ? " [Old Style]" : "";
              const statusTag = approved
                ? " ★ Approved"
                : !attached
                ? " (Detached on HD)"
                : v.path === currentPath
                ? " • Viewing"
                : "";
              const label = `#${v.index}/${versions.length} • ${v.kind} (${v.created_label})${styleTag}${statusTag}`;
              return `<option value="${esc(v.path)}" style="background-color:#18181b;color:#f4f4f5;" ${
                v.path === currentPath ? "selected" : ""
              }>${esc(label)}</option>`;
            })
            .join("")}
        </select>
        <button type="button"
          data-ps-action="step-panel-version"
          data-panel="${esc(panel.id)}"
          data-delta="1"
          ${!canNext || isAnyBusy ? "disabled" : ""}
          title="Next / Redo take in creation order"
          class="rounded-md bg-zinc-900 hover:bg-zinc-800 disabled:opacity-35 disabled:pointer-events-none text-zinc-200 border border-zinc-800 px-2 py-1 font-bold transition">
          &#x25B6;
        </button>
        ${
          deleteTarget
            ? `<button type="button"
                 data-ps-action="delete-candidate-disk"
                 data-panel="${esc(panel.id)}"
                 data-cand-path="${esc(deleteTarget)}"
                 ${isAnyBusy ? "disabled" : ""}
                 title="Permanently delete selected take PNG from your hard drive"
                 class="rounded-md bg-rose-950/75 hover:bg-rose-600 disabled:opacity-35 text-rose-200 hover:text-white border border-rose-700/60 px-2 py-1 font-semibold transition whitespace-nowrap">
                 &#x1F5D1; HD
               </button>`
            : ""
        }
      </div>
    `;
  }

  function renderCandidateGalleryHtml(
    panel,
    candidates,
    activeCandPath,
    isGenerating,
    isAutoFixing,
    isAnyBusy,
    numVars,
    activeImageCount
  ) {
    const esc = cf().escapeHtml;
    const diskVersionBarHtml = buildPanelDiskVersionBarHtml(panel, activeCandPath, isAnyBusy);

    if (candidates.length === 0) {
      return `
        <div>
          ${diskVersionBarHtml}
          <div class="relative flex-1 min-h-[260px] rounded-2xl border border-dashed border-zinc-800 bg-zinc-950/70 flex flex-col items-center justify-center p-8 text-center">
          ${
            isGenerating
              ? `<div class="space-y-3">
                   <div class="w-10 h-10 border-2 border-amber-400 border-t-transparent rounded-full animate-spin mx-auto"></div>
                   <div class="text-sm font-bold text-amber-300">
                     Generating ${numVars} Parallel Candidate Variation${numVars === 1 ? "" : "s"}...
                   </div>
                   <p class="text-xs text-zinc-400 max-w-sm">
                     Conditioning Gemini on ${activeImageCount} priority reference sheet${
                  activeImageCount === 1 ? "" : "s"
                } (${esc(panel.aspect_ratio || "3:4")})
                   </p>
                 </div>`
              : `<div class="space-y-2 max-w-sm">
                   <div class="text-xs font-mono uppercase tracking-widest text-zinc-500">
                     ${esc(panel.aspect_ratio || "3:4")} &bull; ${esc(panel.camera_angle || "medium_shot")}
                   </div>
                   <h5 class="text-sm font-bold text-zinc-200">Ready for Multi-Reference Batch Render</h5>
                   <p class="text-xs text-zinc-500 leading-relaxed">
                     Click <strong class="text-amber-300">Generate ${numVars} Variation${
                  numVars === 1 ? "" : "s"
                }</strong> on the left to render parallel takes anchored to your Soul ID sheets.
                   </p>
                 </div>`
          }
          </div>
        </div>
      `;
    }

    const gridColsCls = candidates.length === 1 ? "grid-cols-1 max-w-md mx-auto" : "grid-cols-1 sm:grid-cols-2";

    const tilesHtml = candidates
      .map((candPath, idx) => {
        const isApproved = panel.approved_image_path === candPath;
        const isSelectedForQa = activeCandPath === candPath;
        const candQa = getQaForCandidate(panel, candPath);

        const borderCls = isApproved
          ? "border-emerald-500 ring-2 ring-emerald-500/30"
          : isSelectedForQa
          ? "border-amber-500/80"
          : "border-zinc-800 hover:border-zinc-700";

        let candQaBadge = "";
        if (candQa) {
          candQaBadge = candQa.passed
            ? `<span class="px-2 py-0.5 rounded-md bg-emerald-950/90 text-emerald-300 border border-emerald-700/80 text-[10px] font-bold">
                 &#x2713; QA ${Math.round(Number(candQa.score ?? 100))}%
               </span>`
            : `<span class="px-2 py-0.5 rounded-md bg-rose-950/95 text-rose-200 border border-rose-600/80 text-[10px] font-bold">
                 &#x26A0; Drift
               </span>`;
        }

        const isAutoFixTake = candPath.includes("_autofix_");
        const isRestyledTake = candPath.includes("_restyle_");
        const isRestylingPanel = psState.busyRestylePanels.has(panel.id);
        const aiOffline = Boolean(cf().isAiReady && !cf().isAiReady());

        return `
          <div class="rounded-xl bg-zinc-950 border ${borderCls} overflow-hidden flex flex-col justify-between shadow-lg transition">
            <!-- Candidate Image Viewport -->
            <div class="relative bg-black/60 aspect-[4/3] flex items-center justify-center overflow-hidden group">
              <img src="${esc(candPath)}"
                   alt="Panel ${panel.page_number}.${panel.panel_order} Take #${idx + 1}"
                   data-ps-action="focus-candidate"
                   data-panel="${esc(panel.id)}"
                   data-cand-path="${esc(candPath)}"
                   class="w-full h-full object-contain cursor-pointer" />

              <!-- Top-Left Take & Approval Ribbons -->
              <div class="absolute top-2 left-2 flex items-center gap-1.5 pointer-events-none">
                <span class="px-2 py-0.5 rounded-md bg-black/80 text-zinc-200 font-mono text-[10px] font-bold border border-zinc-700/80">
                  #${idx + 1}${isRestyledTake ? " • Restyled" : isAutoFixTake ? " • Fixed" : ""}
                </span>
                ${
                  isApproved
                    ? `<span class="px-2 py-0.5 rounded-md bg-emerald-500 text-zinc-950 font-bold text-[10px] shadow">
                         &#x2713; APPROVED
                       </span>`
                    : ""
                }
              </div>

              <!-- Top-Right QA Status & Lightbox Zoom -->
              <div class="absolute top-2 right-2 flex items-center gap-1.5">
                ${candQaBadge}
                <button type="button"
                  onclick="window.openLightbox('${esc(candPath)}', 'Panel ${panel.page_number}.${panel.panel_order} — Candidate Take #${idx + 1}')"
                  title="Inspect full-resolution artwork"
                  class="w-7 h-7 rounded-lg bg-black/80 hover:bg-zinc-800 text-zinc-200 border border-zinc-700 text-xs flex items-center justify-center transition">
                  &#x2922;
                </button>
              </div>
            </div>

            <!-- Candidate 1-Click Action Bar -->
            <div class="px-3 py-2 bg-studio-900 border-t border-zinc-800/90 flex items-center justify-between gap-1.5">
              <button type="button"
                data-ps-action="approve-candidate"
                data-panel="${esc(panel.id)}"
                data-cand-path="${esc(isApproved ? "" : candPath)}"
                ${isAnyBusy ? "disabled" : ""}
                class="flex-1 rounded-lg px-2.5 py-1.5 text-xs font-bold border transition ${
                  isApproved
                    ? "bg-emerald-600 hover:bg-emerald-500 text-zinc-950 border-emerald-400"
                    : "bg-zinc-800 hover:bg-emerald-600 hover:text-zinc-950 hover:border-emerald-500 text-zinc-100 border-zinc-700"
                } disabled:opacity-40 disabled:pointer-events-none">
                ${isApproved ? "&#x2713; Approved" : "Approve"}
              </button>

              <button type="button"
                data-ps-action="restyle-candidate"
                data-panel="${esc(panel.id)}"
                data-cand-path="${esc(candPath)}"
                ${isAnyBusy || aiOffline ? "disabled" : ""}
                title="Convert Take #${idx + 1} into current Style Bible while locking exact pose, framing & bubble alignment"
                class="rounded-lg bg-amber-950/90 hover:bg-amber-500 text-amber-300 hover:text-zinc-950 border border-amber-500/50 px-2.5 py-1.5 text-xs font-bold transition disabled:opacity-40 disabled:pointer-events-none">
                ${isRestylingPanel ? "..." : "&#x1F3A8; Restyle"}
              </button>

              <button type="button"
                data-ps-action="run-qa"
                data-panel="${esc(panel.id)}"
                data-cand-path="${esc(candPath)}"
                ${isAnyBusy ? "disabled" : ""}
                title="Run Visual QA on Take #${idx + 1}"
                class="rounded-lg bg-zinc-900 hover:bg-zinc-800 text-amber-300 border border-zinc-700/90 px-2.5 py-1.5 text-xs font-semibold transition disabled:opacity-40 disabled:pointer-events-none">
                &#x1F50D; QA
              </button>

              <button type="button"
                data-ps-action="delete-candidate"
                data-panel="${esc(panel.id)}"
                data-cand-path="${esc(candPath)}"
                ${isAnyBusy ? "disabled" : ""}
                title="Hide Take #${idx + 1} from gallery (keeps PNG file in Disk Takes)"
                class="rounded-lg bg-zinc-950 hover:bg-zinc-800 text-zinc-400 hover:text-zinc-200 border border-zinc-800 px-2 py-1.5 text-xs transition disabled:opacity-40 disabled:pointer-events-none">
                &#x2715;
              </button>

              <button type="button"
                data-ps-action="delete-candidate-disk"
                data-panel="${esc(panel.id)}"
                data-cand-path="${esc(candPath)}"
                ${isAnyBusy ? "disabled" : ""}
                title="Permanently delete Take #${idx + 1} PNG file from your hard drive"
                class="rounded-lg bg-rose-950/70 hover:bg-rose-600 text-rose-200 hover:text-white border border-rose-800/70 px-2 py-1.5 text-xs transition disabled:opacity-40 disabled:pointer-events-none">
                &#x1F5D1;
              </button>
            </div>
          </div>
        `;
      })
      .join("");

    const busyBanner =
      isGenerating || isAutoFixing
        ? `<div class="mb-3 rounded-xl bg-amber-950/60 border border-amber-600/60 px-4 py-2.5 flex items-center gap-3 text-xs text-amber-200">
             <span class="w-4 h-4 border-2 border-amber-400 border-t-transparent rounded-full animate-spin shrink-0"></span>
             <span class="font-semibold">${
               isAutoFixing
                 ? "Running 1-Click Auto-Fix repair & re-verifying Visual QA against locked Soul IDs..."
                 : `Rendering ${numVars} new candidate variation${numVars === 1 ? "" : "s"} in parallel...`
             }</span>
           </div>`
        : "";

    return `
      <div>
        <div class="flex items-center justify-between mb-2">
          <span class="text-[10px] uppercase tracking-wider font-bold text-zinc-400">
            Candidate Variations Gallery (${candidates.length})
          </span>
          <span class="text-[11px] text-zinc-500">Click any take to inspect QA or 1-click Approve</span>
        </div>
        ${diskVersionBarHtml}
        ${busyBanner}
        <div class="grid ${gridColsCls} gap-3.5">
          ${tilesHtml}
        </div>
      </div>
    `;
  }

  function renderQaConsoleHtml(
    panel,
    candidates,
    activeCandPath,
    activeCandIdx,
    activeQa,
    isCheckingQa,
    isAutoFixing,
    isAnyBusy
  ) {
    const esc = cf().escapeHtml;
    if (!candidates.length || !activeCandPath) {
      return "";
    }

    const takeLabel = activeCandIdx >= 0 ? `Take #${activeCandIdx + 1}` : "Active Take";

    if (isCheckingQa) {
      return `
        <div class="rounded-xl bg-zinc-950 border border-amber-500/50 p-4 flex items-center gap-3">
          <span class="w-5 h-5 border-2 border-amber-400 border-t-transparent rounded-full animate-spin shrink-0"></span>
          <div class="text-xs">
            <div class="font-bold text-amber-300">Gemini 4 Carbon is inspecting ${esc(takeLabel)}...</div>
            <div class="text-zinc-400">Comparing character facial traits, hairstyle, and outfit fidelity directly against locked Turnaround Sheets.</div>
          </div>
        </div>
      `;
    }

    if (!activeQa) {
      return `
        <div class="rounded-xl bg-zinc-950/90 border border-zinc-800 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div class="text-xs text-zinc-400">
            <span class="font-semibold text-zinc-200">${esc(takeLabel)} selected</span> &mdash; verify character Soul ID consistency &amp; panel hygiene before final layout.
          </div>
          <button type="button"
            data-ps-action="run-qa"
            data-panel="${esc(panel.id)}"
            data-cand-path="${esc(activeCandPath)}"
            ${isAnyBusy ? "disabled" : ""}
            class="rounded-xl bg-zinc-800 hover:bg-zinc-700 text-amber-300 border border-amber-500/40 font-semibold px-3.5 py-1.5 text-xs transition disabled:opacity-40">
            &#x1F50D; Run Visual QA (${esc(takeLabel)})
          </button>
        </div>
      `;
    }

    if (activeQa.passed) {
      return `
        <div class="rounded-xl bg-emerald-950/35 border border-emerald-700/70 p-4 flex flex-wrap items-center justify-between gap-3">
          <div class="space-y-0.5 max-w-xl">
            <div class="flex items-center gap-2">
              <span class="text-xs font-bold text-emerald-300">&#x2713; Visual QA Passed on ${esc(takeLabel)}</span>
              <span class="text-[11px] font-mono px-2 py-0.5 rounded bg-emerald-950 text-emerald-300 border border-emerald-800">
                Score: ${Math.round(Number(activeQa.score ?? 100))}/100
              </span>
            </div>
            <p class="text-xs text-emerald-100/80 leading-relaxed">
              ${esc(activeQa.character_consistency || "Tagged characters accurately match their locked turnaround sheets with clean panel hygiene.")}
            </p>
          </div>
          <button type="button"
            data-ps-action="run-qa"
            data-panel="${esc(panel.id)}"
            data-cand-path="${esc(activeCandPath)}"
            ${isAnyBusy ? "disabled" : ""}
            class="rounded-lg bg-emerald-950/80 hover:bg-emerald-900/80 text-emerald-200 border border-emerald-700/70 px-3 py-1.5 text-xs font-semibold transition">
            &#x21BB; Re-Check QA
          </button>
        </div>
      `;
    }

    // Drift Detected Console with Warnings + Editable Fix Prompt + 1-Click Auto-Fix Button!
    const issues = activeQa.drift_issues?.length
      ? activeQa.drift_issues
      : activeQa.issues?.length
      ? activeQa.issues
      : ["Character appearance or outfit drifted from the locked turnaround sheet."];

    const fixPromptVal =
      activeQa.suggested_fix_prompt ||
      activeQa.suggested_edit_prompt ||
      "Restore exact facial traits, hair, and default outfit matching the attached character turnaround reference sheets.";

    return `
      <div class="rounded-xl bg-rose-950/30 border border-rose-600/70 p-4 space-y-3">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="flex items-center gap-2">
            <span class="text-xs font-bold text-rose-200">&#x26A0; Visual QA Drift Warning (${esc(takeLabel)})</span>
            <span class="text-[11px] font-mono px-2 py-0.5 rounded bg-rose-950 text-rose-300 border border-rose-800">
              Score: ${Math.round(Number(activeQa.score ?? 55))}/100
            </span>
          </div>

          <button type="button"
            data-ps-action="run-qa"
            data-panel="${esc(panel.id)}"
            data-cand-path="${esc(activeCandPath)}"
            ${isAnyBusy ? "disabled" : ""}
            class="text-[11px] text-rose-300 hover:text-white underline">
            Re-run QA
          </button>
        </div>

        <ul class="list-disc list-inside space-y-1 text-xs text-rose-100/90 bg-zinc-950/60 border border-rose-900/60 rounded-lg px-3 py-2">
          ${issues.map((iss) => `<li>${esc(iss)}</li>`).join("")}
        </ul>

        <div class="space-y-1.5">
          <label class="block text-[10px] uppercase tracking-wider font-bold text-amber-300/90">
            Suggested Auto-Fix Repair Prompt (Editable)
          </label>
          <div class="flex flex-col sm:flex-row gap-2">
            <input type="text"
              data-ps-fix-prompt="${esc(panel.id)}"
              value="${esc(fixPromptVal)}"
              ${isAnyBusy ? "disabled" : ""}
              class="flex-1 rounded-xl bg-zinc-950 border border-zinc-700 px-3 py-2 text-xs text-zinc-100 focus:outline-none focus:border-amber-500" />

            <button type="button"
              data-ps-action="auto-fix"
              data-panel="${esc(panel.id)}"
              data-cand-path="${esc(activeCandPath)}"
              ${isAnyBusy ? "disabled" : ""}
              class="shrink-0 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-50 disabled:pointer-events-none text-zinc-950 font-bold px-4 py-2 text-xs transition shadow-md shadow-amber-500/15">
              ${isAutoFixing ? "Auto-Fixing..." : "&#x1F6E0; 1-Click Auto-Fix"}
            </button>
          </div>
        </div>
      </div>
    `;
  }

  // -------------------------------------------------------------------------
  // API Actions: Settings, Prompt Save, Generate, Visual QA, Approve, Auto-Fix
  // -------------------------------------------------------------------------

  function setPanelSaveStatus(panelId, text, cls = "text-zinc-500") {
    const el = document.querySelector(`[data-ps-save-status="${CSS.escape(panelId)}"]`);
    if (!el) return;
    el.textContent = text;
    el.className = `text-[11px] font-mono ${cls}`;
  }

  function schedulePromptMetadataSave(panelId) {
    setPanelSaveStatus(panelId, "Edited...", "text-amber-400");
    const prev = psState.promptTimers.get(panelId);
    if (prev) clearTimeout(prev);

    const timer = setTimeout(() => {
      psState.promptTimers.delete(panelId);
      savePanelPromptAndFraming(panelId);
    }, 650);
    psState.promptTimers.set(panelId, timer);
  }

  async function savePanelPromptAndFraming(panelId) {
    const project = cf().getProject();
    if (!project) return;

    const card = document.querySelector(`[data-ps-card="${CSS.escape(panelId)}"]`);
    if (!card) return;

    const visual_prompt = card.querySelector(`[data-ps-prompt]`)?.value ?? "";
    const camera_angle = card.querySelector(`[data-ps-camera]`)?.value ?? "medium_shot";
    const aspect_ratio = card.querySelector(`[data-ps-ratio]`)?.value ?? "3:4";

    setPanelSaveStatus(panelId, "Saving...", "text-amber-300");
    try {
      const updatedProject = await cf().apiFetch(
        `/api/projects/${encodeURIComponent(project.id)}/panels/${encodeURIComponent(panelId)}`,
        {
          method: "PUT",
          body: { visual_prompt, camera_angle, aspect_ratio }
        }
      );
      cf().setProject(updatedProject, { renderAll: false });
      setPanelSaveStatus(panelId, "Saved ✓", "text-emerald-400");
    } catch (err) {
      setPanelSaveStatus(panelId, "Save error", "text-rose-400");
      cf().showToast(`Failed to save panel prompt: ${err.message}`, "error");
    }
  }

  async function handleUpdateStudioSettings(panelId, patchBody) {
    const project = cf().getProject();
    if (!project) return;

    try {
      const updatedPanel = await cf().apiFetch(
        `/api/projects/${encodeURIComponent(project.id)}/panels/${encodeURIComponent(panelId)}/studio-settings`,
        { method: "PATCH", body: patchBody }
      );
      cf().updatePanel(updatedPanel);
      refreshSinglePanelCardInDom(panelId);
    } catch (err) {
      cf().showToast(`Settings update failed: ${err.message}`, "error");
    }
  }

  async function handleGeneratePanel(panelId, silentToast = false) {
    const project = cf().getProject();
    if (!project || psState.busyGenPanels.has(panelId)) return;

    const pendingTimer = psState.promptTimers.get(panelId);
    if (pendingTimer) {
      clearTimeout(pendingTimer);
      psState.promptTimers.delete(panelId);
    }

    const panel = (project.panels || []).find((p) => p.id === panelId);
    if (!panel) return;

    const card = document.querySelector(`[data-ps-card="${CSS.escape(panelId)}"]`);
    const visual_prompt = card?.querySelector(`[data-ps-prompt]`)?.value ?? panel.visual_prompt;
    const camera_angle = card?.querySelector(`[data-ps-camera]`)?.value ?? panel.camera_angle;
    const aspect_ratio = card?.querySelector(`[data-ps-ratio]`)?.value ?? panel.aspect_ratio;
    const extra_instructions = (card?.querySelector(`[data-ps-extra]`)?.value || "").trim();
    const replace_candidates = Boolean(card?.querySelector(`[data-ps-replace]`)?.checked);

    const num_variations = Math.max(1, Math.min(4, Number(panel.num_variations) || 2));
    const chain_continuity = panel.chain_continuity !== false;

    psState.busyGenPanels.add(panelId);
    refreshSinglePanelCardInDom(panelId);

    try {
      const updatedPanel = await cf().apiFetch(
        `/api/projects/${encodeURIComponent(project.id)}/panels/${encodeURIComponent(panelId)}/generate`,
        {
          method: "POST",
          body: {
            num_variations,
            chain_continuity,
            visual_prompt,
            camera_angle,
            aspect_ratio,
            extra_instructions,
            replace_candidates
          }
        }
      );

      // Focus the newest candidate take automatically if panel isn't approved yet
      const cands = updatedPanel.candidates || [];
      if (cands.length && !updatedPanel.approved_image_path) {
        psState.focusedCandidate.set(panelId, cands[cands.length - 1]);
      }

      cf().updatePanel(updatedPanel);
      if (cf().refreshStyleSync) cf().refreshStyleSync();
      if (!silentToast) {
        cf().showToast(
          `Rendered ${num_variations} variation${num_variations === 1 ? "" : "s"} for Panel ${updatedPanel.page_number}.${updatedPanel.panel_order}!`,
          "success"
        );
      }
    } catch (err) {
      cf().showToast(
        `Panel ${panel.page_number}.${panel.panel_order} render failed: ${err.message}`,
        "error"
      );
    } finally {
      psState.busyGenPanels.delete(panelId);
      refreshSinglePanelCardInDom(panelId);
    }
  }

  async function handleRunVisualQa(panelId, candidatePath = "", silentToast = false) {
    const project = cf().getProject();
    if (!project || psState.busyQaPanels.has(panelId)) return;
    if (cf().isAiReady && !cf().isAiReady()) {
      cf().showToast("Local-Only (Offline) Mode: Visual QA requires Google Cloud. You can still inspect and Approve takes locally.", "info");
      return;
    }

    const panel = (project.panels || []).find((p) => p.id === panelId);
    if (!panel) return;

    const targetCand = candidatePath || getActiveCandidatePath(panel);
    if (!targetCand) {
      cf().showToast("Generate at least one candidate image before running Visual QA.", "error");
      return;
    }

    psState.focusedCandidate.set(panelId, targetCand);
    psState.busyQaPanels.add(panelId);
    refreshSinglePanelCardInDom(panelId);

    try {
      const qaResponse = await cf().apiFetch(
        `/api/projects/${encodeURIComponent(project.id)}/panels/${encodeURIComponent(panelId)}/qa-check`,
        {
          method: "POST",
          body: { candidate_path: targetCand }
        }
      );

      // Update panel QA state locally from PanelQACheckResponse
      const latestPanel = (cf().getProject()?.panels || []).find((p) => p.id === panelId);
      if (latestPanel) {
        const reportObj = qaResponse.qa_report || {
          passed: qaResponse.passed,
          drift_issues: qaResponse.drift_issues,
          suggested_fix_prompt: qaResponse.suggested_fix_prompt,
          score: qaResponse.score,
          character_consistency: qaResponse.character_consistency,
          checked_image_path: qaResponse.checked_image_path
        };
        latestPanel.qa_report = reportObj;
        latestPanel.candidate_qa = {
          ...(latestPanel.candidate_qa || {}),
          [qaResponse.checked_image_path]: reportObj
        };
        cf().updatePanel(latestPanel);
      }

      if (!silentToast) {
        if (qaResponse.passed) {
          cf().showToast(
            `Panel ${panel.page_number}.${panel.panel_order} passed Visual QA (${Math.round(qaResponse.score)}%)!`,
            "success"
          );
        } else {
          cf().showToast(
            `Visual QA flagged ${qaResponse.drift_issues.length} drift issue(s) on Panel ${panel.page_number}.${panel.panel_order}.`,
            "info"
          );
        }
      }
    } catch (err) {
      cf().showToast(`Visual QA failed: ${err.message}`, "error");
    } finally {
      psState.busyQaPanels.delete(panelId);
      refreshSinglePanelCardInDom(panelId);
    }
  }

  async function handleApproveCandidate(panelId, candidatePath) {
    const project = cf().getProject();
    if (!project) return;

    try {
      const updatedPanel = await cf().apiFetch(
        `/api/projects/${encodeURIComponent(project.id)}/panels/${encodeURIComponent(panelId)}/approve`,
        {
          method: "POST",
          body: { candidate_path: candidatePath || null }
        }
      );
      if (candidatePath) {
        psState.focusedCandidate.set(panelId, candidatePath);
      }
      cf().updatePanel(updatedPanel);

      // Approving a panel also updates Tier 4 Continuity preview on the NEXT panel in reading order!
      const ordered = getOrderedPanels(cf().getProject());
      const idx = ordered.findIndex((p) => p.id === panelId);
      refreshSinglePanelCardInDom(panelId);
      if (idx >= 0 && idx + 1 < ordered.length) {
        refreshSinglePanelCardInDom(ordered[idx + 1].id);
      }

      cf().showToast(
        candidatePath
          ? `Approved Panel ${updatedPanel.page_number}.${updatedPanel.panel_order}!`
          : `Cleared approval on Panel ${updatedPanel.page_number}.${updatedPanel.panel_order}.`,
        candidatePath ? "success" : "info"
      );
    } catch (err) {
      cf().showToast(`Approval failed: ${err.message}`, "error");
    }
  }

  async function handleAutoFixCandidate(panelId, candidatePath) {
    const project = cf().getProject();
    if (!project || psState.busyFixPanels.has(panelId)) return;
    if (cf().isAiReady && !cf().isAiReady()) {
      cf().showToast("Local-Only (Offline) Mode: AI Auto-Fix requires Google Cloud connection.", "info");
      return;
    }

    const panel = (project.panels || []).find((p) => p.id === panelId);
    if (!panel) return;

    const card = document.querySelector(`[data-ps-card="${CSS.escape(panelId)}"]`);
    const customFixPrompt = (card?.querySelector(`[data-ps-fix-prompt]`)?.value || "").trim();

    psState.busyFixPanels.add(panelId);
    refreshSinglePanelCardInDom(panelId);

    try {
      const updatedPanel = await cf().apiFetch(
        `/api/projects/${encodeURIComponent(project.id)}/panels/${encodeURIComponent(panelId)}/auto-fix`,
        {
          method: "POST",
          body: {
            candidate_path: candidatePath || getActiveCandidatePath(panel),
            fix_prompt: customFixPrompt || null,
            chain_continuity: panel.chain_continuity !== false,
            auto_recheck_qa: true
          }
        }
      );

      const cands = updatedPanel.candidates || [];
      if (cands.length) {
        psState.focusedCandidate.set(panelId, cands[cands.length - 1]);
      }
      cf().updatePanel(updatedPanel);
      if (cf().refreshStyleSync) cf().refreshStyleSync();

      const newQa = updatedPanel.qa_report;
      if (newQa && newQa.passed) {
        cf().showToast(
          `Auto-Fix repaired Panel ${updatedPanel.page_number}.${updatedPanel.panel_order} & passed Visual QA!`,
          "success"
        );
      } else {
        cf().showToast(
          `Auto-Fix generated a repaired take for Panel ${updatedPanel.page_number}.${updatedPanel.panel_order}.`,
          "info"
        );
      }
    } catch (err) {
      cf().showToast(`1-Click Auto-Fix failed: ${err.message}`, "error");
    } finally {
      psState.busyFixPanels.delete(panelId);
      refreshSinglePanelCardInDom(panelId);
    }
  }

  async function handleRestyleCandidate(panelId, candidatePath) {
    const project = cf().getProject();
    if (!project || psState.busyRestylePanels.has(panelId)) return;
    if (cf().isAiReady && !cf().isAiReady()) {
      cf().showToast("Local-Only (Offline) Mode: Restyling requires Google Cloud connection.", "info");
      return;
    }
    const card = document.querySelector(`[data-ps-card="${CSS.escape(panelId)}"]`);
    const extraNotes = (card?.querySelector(`[data-ps-extra]`)?.value || "").trim();

    psState.busyRestylePanels.add(panelId);
    refreshSinglePanelCardInDom(panelId);
    try {
      const res = await cf().restylePanel(panelId, candidatePath, extraNotes);
      if (res && res.new_candidate_path) {
        psState.focusedCandidate.set(panelId, res.new_candidate_path);
      }
    } catch (err) {
      cf().showToast(`Panel restyle failed: ${err.message}`, "error");
    } finally {
      psState.busyRestylePanels.delete(panelId);
      refreshSinglePanelCardInDom(panelId);
    }
  }

  async function handleDeleteCandidate(panelId, candidatePath) {
    const project = cf().getProject();
    if (!project || !candidatePath) return;

    try {
      const updatedPanel = await cf().apiFetch(
        `/api/projects/${encodeURIComponent(project.id)}/panels/${encodeURIComponent(panelId)}/candidates?path=${encodeURIComponent(candidatePath)}`,
        { method: "DELETE" }
      );
      if (psState.focusedCandidate.get(panelId) === candidatePath) {
        psState.focusedCandidate.delete(panelId);
      }
      cf().updatePanel(updatedPanel);
      if (cf().refreshStyleSync) await cf().refreshStyleSync();
      refreshSinglePanelCardInDom(panelId);
      cf().showToast("Hidden from gallery (file still available in Disk Takes dropdown).", "info");
    } catch (err) {
      cf().showToast(`Failed to hide candidate: ${err.message}`, "error");
    }
  }

  async function handleSelectPanelVersion(panelId, targetPath) {
    const project = cf().getProject();
    if (!project || !targetPath) return;
    const panel = (project.panels || []).find((p) => p.id === panelId);
    if (!panel) return;

    try {
      // Ensure the selected file on disk is attached to panel.candidates (re-attaches if previously hidden)
      if (!(panel.candidates || []).includes(targetPath)) {
        const res = await cf().apiFetch(
          `/api/projects/${encodeURIComponent(project.id)}/panels/${encodeURIComponent(panelId)}/select-take`,
          { method: "POST", body: { path: targetPath, approve: !panel.approved_image_path } }
        );
        cf().updatePanel(res.panel);
        if (res.style_sync && cf().applyStyleSync) {
          cf().applyStyleSync(res.style_sync);
        }
      } else if (panel.approved_image_path && panel.approved_image_path !== targetPath) {
        // Focus the chosen take immediately (and user can 1-click Approve or step through takes)
        psState.focusedCandidate.set(panelId, targetPath);
        refreshSinglePanelCardInDom(panelId);
        return;
      }
      psState.focusedCandidate.set(panelId, targetPath);
      refreshSinglePanelCardInDom(panelId);
    } catch (err) {
      cf().showToast(`Failed to select take: ${err.message}`, "error");
    }
  }

  async function handleStepPanelVersion(panelId, delta) {
    const project = cf().getProject();
    const panel = (project?.panels || []).find((p) => p.id === panelId);
    if (!panel) return;
    const pSync = (cf().getStyleSync?.()?.panels || []).find((sp) => sp.id === panelId);
    const versions = pSync?.versions || [];
    if (!versions.length) return;

    const curPath = getActiveCandidatePath(panel) || "";
    const curIdx = versions.findIndex((v) => v.path === curPath);
    let nextIdx = curIdx >= 0 ? curIdx + delta : versions.length - 1;
    nextIdx = Math.max(0, Math.min(versions.length - 1, nextIdx));
    if (nextIdx === curIdx) return;
    await handleSelectPanelVersion(panelId, versions[nextIdx].path);
  }

  async function handleDeleteCandidateFromDisk(panelId, candidatePath) {
    const project = cf().getProject();
    if (!project || !candidatePath) return;
    const fname = candidatePath.split("/").pop() || candidatePath;
    if (
      !confirm(
        `Permanently delete "${fname}" from your hard drive?\n\nThis deletes the PNG (and any extracted cutout layers for this take) from disk and cannot be undone.`
      )
    ) {
      return;
    }

    try {
      const res = await cf().apiFetch(
        `/api/projects/${encodeURIComponent(project.id)}/panels/${encodeURIComponent(panelId)}/candidate-file?path=${encodeURIComponent(candidatePath)}`,
        { method: "DELETE" }
      );
      if (psState.focusedCandidate.get(panelId) === candidatePath) {
        psState.focusedCandidate.delete(panelId);
      }
      cf().updatePanel(res.panel);
      if (res.style_sync && cf().applyStyleSync) {
        cf().applyStyleSync(res.style_sync);
      } else if (cf().refreshStyleSync) {
        await cf().refreshStyleSync();
      }
      refreshSinglePanelCardInDom(panelId);
      cf().showToast(`Permanently deleted "${fname}" from hard drive.`, "info");
    } catch (err) {
      cf().showToast(`Delete from HD failed: ${err.message}`, "error");
    }
  }

  // -------------------------------------------------------------------------
  // Sequential Batch Actions (Render Unrendered & Batch Visual QA)
  // -------------------------------------------------------------------------

  async function handleBatchRenderVisible() {
    const project = cf().getProject();
    if (!project || psState.batchRunning) return;

    const queue = getOrderedPanels(project)
      .filter(matchesFilters)
      .filter((p) => !(p.candidates || []).length && !p.approved_image_path);

    if (!queue.length) {
      cf().showToast("All visible panels already have generated candidates.", "info");
      return;
    }

    psState.batchRunning = true;
    psState.batchStatusLabel = `Starting (1/${queue.length})...`;
    renderPanelStudioTab(project);

    try {
      for (let i = 0; i < queue.length; i++) {
        const panel = queue[i];
        if (cf().waitForNextQuotaSlot) {
          await cf().waitForNextQuotaSlot((secLeft) => {
            psState.batchStatusLabel = `Quota Cooldown ${secLeft}s (${i + 1}/${queue.length})...`;
            const btn = document.getElementById("ps-batch-render-btn");
            if (btn) {
              btn.innerHTML = `<span class="inline-block w-3.5 h-3.5 border-2 border-zinc-950 border-t-transparent rounded-full animate-spin mr-1.5 align-middle"></span>${cf().escapeHtml(psState.batchStatusLabel)}`;
            }
          });
        }
        psState.batchStatusLabel = `Rendering P${panel.page_number}.${panel.panel_order} (${i + 1}/${queue.length})...`;
        renderPanelStudioTab(cf().getProject());
        await handleGeneratePanel(panel.id, true);
      }
      cf().showToast(`Batch render finished (${queue.length} panel${queue.length === 1 ? "" : "s"}).`, "success");
    } finally {
      psState.batchRunning = false;
      psState.batchStatusLabel = "";
      renderPanelStudioTab(cf().getProject());
    }
  }

  async function handleBatchQaVisible() {
    const project = cf().getProject();
    if (!project || psState.batchRunning) return;

    const queue = getOrderedPanels(project)
      .filter(matchesFilters)
      .filter((p) => Boolean(p.approved_image_path) || (p.candidates || []).length > 0);

    if (!queue.length) return;

    psState.batchRunning = true;
    renderPanelStudioTab(project);

    try {
      for (const panel of queue) {
        await handleRunVisualQa(panel.id, getActiveCandidatePath(panel) || "", true);
      }
      cf().showToast(`Completed Visual QA inspection across ${queue.length} panel(s).`, "success");
    } finally {
      psState.batchRunning = false;
      renderPanelStudioTab(cf().getProject());
    }
  }

  // -------------------------------------------------------------------------
  // Event Delegation & Initialization
  // -------------------------------------------------------------------------

  document.addEventListener("DOMContentLoaded", () => {
    if (!window.ComicForge) {
      console.error("ComicForge core bridge not found.");
      return;
    }

    cf().onProjectRender((project) => {
      renderPanelStudioTab(project);
    });
    if (cf().onStyleSyncChange) {
      cf().onStyleSyncChange(() => {
        const project = cf().getProject();
        if (project) renderPanelStudioTab(project);
      });
    }
    if (cf().onConnectivityChange) {
      cf().onConnectivityChange(() => {
        const project = cf().getProject();
        if (project) renderPanelStudioTab(project);
      });
    }

    cf().onTabChange((nextTab) => {
      if (nextTab === "panel-studio") {
        const project = cf().getProject();
        if (project) renderPanelStudioTab(project);
      }
    });

    // Top Batch Buttons
    document.getElementById("ps-batch-render-btn")?.addEventListener("click", handleBatchRenderVisible);
    document.getElementById("ps-batch-qa-btn")?.addEventListener("click", handleBatchQaVisible);

    // Page Filter Bar clicks
    document.getElementById("ps-page-filter-bar")?.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-ps-page]");
      if (!btn) return;
      const raw = btn.getAttribute("data-ps-page");
      psState.selectedPage = raw === "all" ? "all" : parseInt(raw, 10);
      renderPanelStudioTab(cf().getProject());
    });

    // Status Filter Bar clicks
    document.getElementById("ps-status-filter-bar")?.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-ps-status]");
      if (!btn) return;
      psState.statusFilter = btn.getAttribute("data-ps-status") || "all";
      renderPanelStudioTab(cf().getProject());
    });

    // Delegated Events on #ps-cards-container
    const cardsContainer = document.getElementById("ps-cards-container");
    if (cardsContainer) {
      cardsContainer.addEventListener("click", (e) => {
        const actionEl = e.target.closest("[data-ps-action]");
        if (!actionEl) return;

        const action = actionEl.getAttribute("data-ps-action");
        const panelId = actionEl.getAttribute("data-panel");
        const candPath = actionEl.getAttribute("data-cand-path") || "";

        switch (action) {
          case "reset-filters":
            psState.selectedPage = "all";
            psState.statusFilter = "all";
            renderPanelStudioTab(cf().getProject());
            break;
          case "set-variations": {
            const count = parseInt(actionEl.getAttribute("data-count") || "2", 10);
            handleUpdateStudioSettings(panelId, { num_variations: count });
            break;
          }
          case "generate-panel":
            handleGeneratePanel(panelId);
            break;
          case "focus-candidate":
            if (panelId && candPath) {
              psState.focusedCandidate.set(panelId, candPath);
              refreshSinglePanelCardInDom(panelId);
            }
            break;
          case "approve-candidate":
            handleApproveCandidate(panelId, candPath);
            break;
          case "run-qa":
            handleRunVisualQa(panelId, candPath);
            break;
          case "auto-fix":
            handleAutoFixCandidate(panelId, candPath);
            break;
          case "restyle-candidate":
            handleRestyleCandidate(panelId, candPath);
            break;
          case "delete-candidate":
            handleDeleteCandidate(panelId, candPath);
            break;
          case "delete-candidate-disk":
            handleDeleteCandidateFromDisk(panelId, candPath);
            break;
          case "step-panel-version": {
            const delta = parseInt(actionEl.getAttribute("data-delta") || "-1", 10);
            handleStepPanelVersion(panelId, delta);
            break;
          }
        }
      });

      cardsContainer.addEventListener("change", (e) => {
        const target = e.target;

        if (target.matches("[data-ps-action='toggle-chain']")) {
          const panelId = target.getAttribute("data-panel");
          handleUpdateStudioSettings(panelId, { chain_continuity: Boolean(target.checked) });
          return;
        }

        if (target.matches("[data-ps-version-select]")) {
          const panelId = target.getAttribute("data-ps-version-select");
          if (panelId && target.value) {
            handleSelectPanelVersion(panelId, target.value);
          }
          return;
        }

        if (target.matches("[data-ps-camera]") || target.matches("[data-ps-ratio]")) {
          const card = target.closest("[data-ps-card]");
          if (card) savePanelPromptAndFraming(card.getAttribute("data-ps-card"));
        }
      });

      cardsContainer.addEventListener("input", (e) => {
        const target = e.target;
        if (target.matches("[data-ps-prompt]")) {
          const card = target.closest("[data-ps-card]");
          if (card) schedulePromptMetadataSave(card.getAttribute("data-ps-card"));
        }
      });
    }

    if (cf().getProject()) {
      renderPanelStudioTab(cf().getProject());
    }
  });
})();
