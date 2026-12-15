/**
 * File: static/step6_page_layout.js
 * ComicForge Studio - Step 6 ("4. Page Layout & Export") Modular Frontend Controller.
 *
 * Features:
 *  - Interactive 300 DPI ratio (2480x3508 px default) Comic Page Canvas scaled to fit screen
 *  - Selectable Grid Templates: 2x2 Classic, 3x2 Action, Manga Asymmetric, Webtoon Vertical Strip
 *    (+ Wide 3-Tier Stack & Full-Page Splash compatibility)
 *  - Click-to-select Grid Slots, Approved Panel Picker assignment, live Pan/Zoom sliders + drag-pan,
 *    and customizable Gutter Width & Border Thickness
 *  - Vector-clean SVG + DOM Speech Bubble overlay: drag, corner-resize, tail-tip drag/click-to-aim,
 *    style switching (Speech Oval, Thought Cloud, Narration Box, Shout Burst), and Comic Neue / Bangers
 *    web-font text editing
 *  - "Save Page Layout" persistence to project.json and 300 DPI multi-page PDF + CBZ issue exporter
 */

(function () {
  const TEMPLATE_SLOT_COUNTS = {
    grid_2x2: 4,
    action_3x2: 6,
    manga_asymmetric: 5,
    webtoon_vertical: 4,
    vertical_3: 3,
    splash_1: 1
  };

  const plState = {
    projectId: null,
    activePageNumber: 1,
    activeSlotIndex: 0,
    selectedBubbleId: null,
    aimingTailForBubbleId: null,
    viewZoom: "fit",       // 'fit' | numeric scale e.g. 0.22, 0.30
    dispScale: 0.22,       // Current CSS px per 300-DPI virtual px
    draftPages: new Map(), // pageNumber -> cloned editable Page object
    dirtyPages: new Set(), // pageNumbers with unsaved layout edits
    isSaving: false,
    isExporting: false,
    dragCtx: null          // Active pointer drag context (bubble-move | bubble-resize | bubble-tail | slot-pan)
  };

  function cf() {
    return window.ComicForge;
  }

  function clamp(val, min, max) {
    return Math.max(min, Math.min(max, val));
  }

  function uid(prefix = "bub") {
    return `${prefix}_${Math.random().toString(16).slice(2, 12)}`;
  }

  function formatBytes(bytes) {
    const n = Number(bytes || 0);
    if (n >= 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(2)} MB`;
    if (n >= 1024) return `${(n / 1024).toFixed(1)} KB`;
    return `${n} B`;
  }

  // -------------------------------------------------------------------------
  // 1. Unified Template Geometry Solver (1:1 Match with exporter.py)
  // -------------------------------------------------------------------------

  function normalizeTemplateKey(rawKey) {
    const raw = String(rawKey || "grid_2x2").trim().toLowerCase();
    const aliases = {
      "2x2_classic": "grid_2x2",
      "2x2": "grid_2x2",
      "3x2_action": "action_3x2",
      classic_6: "action_3x2",
      manga_5: "manga_asymmetric",
      manga: "manga_asymmetric",
      webtoon: "webtoon_vertical",
      cinematic_3: "vertical_3"
    };
    const norm = aliases[raw] || raw;
    return TEMPLATE_SLOT_COUNTS[norm] ? norm : "grid_2x2";
  }

  function computePageSlotRects(templateKey, canvasWidth = 2480, canvasHeight = 3508, gutterWidth = 36) {
    const tpl = normalizeTemplateKey(templateKey);
    const W = Math.max(400, Number(canvasWidth || 2480));
    const H = Math.max(400, Number(canvasHeight || 3508));
    const g = clamp(Number(gutterWidth ?? 36), 0, 200);

    const margin = Math.round(Math.max(48, W * 0.032 + g * 0.4));
    const liveX = margin;
    const liveY = margin;
    const liveW = Math.max(100, W - 2 * margin);
    const liveH = Math.max(100, H - 2 * margin);

    let rects = [];

    if (tpl === "grid_2x2") {
      const cw = (liveW - g) / 2;
      const rh = (liveH - g) / 2;
      rects = [
        { x: liveX, y: liveY, w: cw, h: rh },
        { x: liveX + cw + g, y: liveY, w: cw, h: rh },
        { x: liveX, y: liveY + rh + g, w: cw, h: rh },
        { x: liveX + cw + g, y: liveY + rh + g, w: cw, h: rh }
      ];
    } else if (tpl === "action_3x2") {
      const availH = Math.max(120, liveH - 2 * g);
      const h1 = availH * 0.29;
      const h2 = availH * 0.39;
      const h3 = availH - h1 - h2;

      const y1 = liveY;
      const y2 = y1 + h1 + g;
      const y3 = y2 + h2 + g;

      const w1L = (liveW - g) * 0.56;
      const w1R = liveW - g - w1L;
      const w2L = (liveW - g) * 0.42;
      const w2R = liveW - g - w2L;
      const w3L = (liveW - g) * 0.5;
      const w3R = liveW - g - w3L;

      rects = [
        { x: liveX, y: y1, w: w1L, h: h1 },
        { x: liveX + w1L + g, y: y1, w: w1R, h: h1 },
        { x: liveX, y: y2, w: w2L, h: h2 },
        { x: liveX + w2L + g, y: y2, w: w2R, h: h2 },
        { x: liveX, y: y3, w: w3L, h: h3 },
        { x: liveX + w3L + g, y: y3, w: w3R, h: h3 }
      ];
    } else if (tpl === "manga_asymmetric") {
      const availH = Math.max(120, liveH - 2 * g);
      const h1 = availH * 0.28;
      const y1 = liveY;
      const wTopL = (liveW - g) * 0.62;
      const wTopR = liveW - g - wTopL;

      const y2 = y1 + h1 + g;
      const remH = Math.max(100, liveH - h1 - g);
      const wTall = (liveW - g) * 0.41;
      const xRight = liveX + wTall + g;
      const wRight = liveW - g - wTall;

      const hMidR = (remH - g) * 0.53;
      const hBotR = remH - g - hMidR;

      rects = [
        { x: liveX, y: y1, w: wTopL, h: h1 },
        { x: liveX + wTopL + g, y: y1, w: wTopR, h: h1 },
        { x: liveX, y: y2, w: wTall, h: remH },
        { x: xRight, y: y2, w: wRight, h: hMidR },
        { x: xRight, y: y2 + hMidR + g, w: wRight, h: hBotR }
      ];
    } else if (tpl === "webtoon_vertical") {
      const stripPad = liveW * 0.08;
      const sx = liveX + stripPad;
      const sw = Math.max(100, liveW - 2 * stripPad);
      const vg = Math.max(g, Math.round(g * 1.6));
      const sh = Math.max(80, (liveH - 3 * vg) / 4);
      rects = [0, 1, 2, 3].map((i) => ({
        x: sx,
        y: liveY + i * (sh + vg),
        w: sw,
        h: sh
      }));
    } else if (tpl === "vertical_3") {
      const sh = Math.max(80, (liveH - 2 * g) / 3);
      rects = [0, 1, 2].map((i) => ({
        x: liveX,
        y: liveY + i * (sh + g),
        w: liveW,
        h: sh
      }));
    } else {
      rects = [{ x: liveX, y: liveY, w: liveW, h: liveH }];
    }

    return rects.map((r) => ({
      x: Math.round(r.x),
      y: Math.round(r.y),
      w: Math.max(16, Math.round(r.w)),
      h: Math.max(16, Math.round(r.h))
    }));
  }

  // -------------------------------------------------------------------------
  // 2. Draft Page State Hydration & Slot Synchronization
  // -------------------------------------------------------------------------

  function buildHydratedDraftPage(project, rawPage) {
    const tpl = normalizeTemplateKey(rawPage.layout_template || "grid_2x2");
    const slotCount = TEMPLATE_SLOT_COUNTS[tpl] || 4;
    const W = Number(rawPage.canvas_width || 2480);
    const H = Number(rawPage.canvas_height || 3508);
    const gutter = Number(rawPage.gutter_width ?? 36);
    const border = Number(rawPage.border_thickness ?? 8);

    const savedSlots = Array.isArray(rawPage.slots) ? rawPage.slots : [];
    const byIdx = new Map(savedSlots.map((s) => [Number(s.slot_index), { ...s }]));
    const pagePanels = [...(project.panels || [])]
      .filter((pn) => pn.page_number === rawPage.page_number)
      .sort((a, b) => a.panel_order - b.panel_order);

    const hasSavedSlots = savedSlots.length > 0;
    const slots = [];
    for (let i = 0; i < slotCount; i++) {
      if (byIdx.has(i)) {
        const s = byIdx.get(i);
        slots.push({
          slot_index: i,
          panel_id: s.panel_id || null,
          image_path: s.image_path || null,
          zoom: clamp(Number(s.zoom || 1.0), 0.5, 4.0),
          pan_x: clamp(Number(s.pan_x || 0), -100, 100),
          pan_y: clamp(Number(s.pan_y || 0), -100, 100)
        });
      } else if (!hasSavedSlots && i < pagePanels.length) {
        slots.push({
          slot_index: i,
          panel_id: pagePanels[i].id,
          image_path: null,
          zoom: 1.0,
          pan_x: 0.0,
          pan_y: 0.0
        });
      } else {
        slots.push({
          slot_index: i,
          panel_id: null,
          image_path: null,
          zoom: 1.0,
          pan_x: 0.0,
          pan_y: 0.0
        });
      }
    }

    const bubbles = (rawPage.bubbles || []).map((b) => {
      const normType = normalizeBubbleStyle(b.bubble_type);
      const bx = clamp(Number(b.x ?? 50), 4, 96);
      const by = clamp(Number(b.y ?? 20), 4, 96);
      const bw = clamp(Number(b.width ?? 26), 10, 88);
      const bh = clamp(Number(b.height ?? 11), 5, 55);
      let tx = b.tail_x !== null && b.tail_x !== undefined ? Number(b.tail_x) : null;
      let ty = b.tail_y !== null && b.tail_y !== undefined ? Number(b.tail_y) : null;
      if (normType !== "narration" && tx === null && ty === null) {
        tx = clamp(bx - 3, 2, 98);
        ty = clamp(by + bh / 2 + 6, 2, 98);
      }
      return {
        id: b.id || uid("bub"),
        panel_id: b.panel_id || null,
        character_id: b.character_id || null,
        speaker: b.speaker || "",
        text: b.text || "",
        bubble_type: normType,
        x: bx,
        y: by,
        width: bw,
        height: bh,
        tail_x: normType === "narration" ? null : tx,
        tail_y: normType === "narration" ? null : ty,
        font_scale: clamp(Number(b.font_scale || 1.0), 0.5, 2.5)
      };
    });

    return {
      page_number: rawPage.page_number,
      layout_template: tpl,
      canvas_width: W,
      canvas_height: H,
      gutter_width: gutter,
      border_thickness: border,
      background_color: rawPage.background_color || "#ffffff",
      border_color: rawPage.border_color || "#09090b",
      slots,
      bubbles,
      exported_image_path: rawPage.exported_image_path || null
    };
  }

  function normalizeBubbleStyle(rawStyle) {
    const s = String(rawStyle || "speech").trim().toLowerCase();
    if (s === "thought") return "thought";
    if (s === "narration") return "narration";
    if (s === "shout" || s === "sfx") return "shout";
    return "speech";
  }

  function syncDraftPagesFromProject(project, forceReset = false) {
    if (!project) return;
    if (forceReset || plState.projectId !== project.id) {
      plState.projectId = project.id;
      plState.draftPages.clear();
      plState.dirtyPages.clear();
      plState.activePageNumber = 1;
      plState.activeSlotIndex = 0;
      plState.selectedBubbleId = null;
      plState.aimingTailForBubbleId = null;
    }

    let rawPages = [...(project.pages || [])].sort((a, b) => a.page_number - b.page_number);
    if (rawPages.length === 0) {
      rawPages = [{ page_number: 1, layout_template: "grid_2x2", bubbles: [], slots: [] }];
    }

    const validNums = new Set(rawPages.map((p) => p.page_number));
    for (const existingNum of [...plState.draftPages.keys()]) {
      if (!validNums.has(existingNum)) {
        plState.draftPages.delete(existingNum);
        plState.dirtyPages.delete(existingNum);
      }
    }

    for (const rawPg of rawPages) {
      if (forceReset || !plState.dirtyPages.has(rawPg.page_number) || !plState.draftPages.has(rawPg.page_number)) {
        plState.draftPages.set(rawPg.page_number, buildHydratedDraftPage(project, rawPg));
      }
    }

    if (!plState.draftPages.has(plState.activePageNumber)) {
      const firstKey = [...plState.draftPages.keys()].sort((a, b) => a - b)[0] || 1;
      plState.activePageNumber = firstKey;
      plState.activeSlotIndex = 0;
      plState.selectedBubbleId = null;
    }
  }

  function getActiveDraftPage() {
    return plState.draftPages.get(plState.activePageNumber) || null;
  }

  function markPageDirty(pageNumber = plState.activePageNumber) {
    plState.dirtyPages.add(pageNumber);
    updateDirtyIndicator();
  }

  function updateDirtyIndicator() {
    const el = document.getElementById("pl-dirty-indicator");
    const saveBtn = document.getElementById("pl-save-layout-btn");
    if (!el) return;

    const isDirty = plState.dirtyPages.has(plState.activePageNumber);
    if (plState.isSaving) {
      el.textContent = "Saving...";
      el.className = "text-xs font-mono text-amber-300";
    } else if (isDirty) {
      el.textContent = "Unsaved layout edits • Ctrl+S";
      el.className = "text-xs font-mono text-amber-400";
    } else {
      el.textContent = "Layout Saved ✓";
      el.className = "text-xs font-mono text-emerald-400";
    }
    if (saveBtn) saveBtn.disabled = plState.isSaving;
  }

  // -------------------------------------------------------------------------
  // 3. Master Render for Tab 4
  // -------------------------------------------------------------------------

  function renderPageLayoutStudio() {
    const project = cf().getProject();
    if (!project) return;

    syncDraftPagesFromProject(project, false);
    const page = getActiveDraftPage();
    if (!page) return;

    const slotCount = TEMPLATE_SLOT_COUNTS[page.layout_template] || 4;
    if (plState.activeSlotIndex >= slotCount) {
      plState.activeSlotIndex = 0;
    }
    if (plState.selectedBubbleId && !page.bubbles.some((b) => b.id === plState.selectedBubbleId)) {
      plState.selectedBubbleId = null;
    }

    renderTopToolbar(page);
    computeAndApplyCanvasScale(page);
    renderSlotsLayer(project, page);
    renderBubblesLayer(page);
    renderSlotInspectorAndPicker(project, page);
    renderBubbleInspector(page);
    renderExportConsole(project);
    updateDirtyIndicator();
  }

  function renderTopToolbar(page) {
    const esc = cf().escapeHtml;
    const pageNums = [...plState.draftPages.keys()].sort((a, b) => a - b);

    const pillsEl = document.getElementById("pl-page-pills");
    if (pillsEl) {
      pillsEl.innerHTML = pageNums
        .map((num) => {
          const isActive = num === plState.activePageNumber;
          const isDirty = plState.dirtyPages.has(num);
          return `
            <button type="button" data-pl-page="${num}"
              class="px-3 py-1 rounded-lg text-xs font-bold border transition ${
                isActive
                  ? "bg-amber-500 text-zinc-950 border-amber-400 shadow-sm"
                  : "bg-zinc-950 hover:bg-zinc-800 text-zinc-300 border-zinc-800"
              }">
              Page ${esc(String(num))}${isDirty ? " •" : ""}
            </button>
          `;
        })
        .join("");
    }

    const resBadge = document.getElementById("pl-resolution-badge");
    if (resBadge) {
      resBadge.textContent = `${page.canvas_width} × ${page.canvas_height} px • 300 DPI`;
    }

    const tplSelect = document.getElementById("pl-template-select");
    if (tplSelect) tplSelect.value = page.layout_template;

    const gutterSlider = document.getElementById("pl-gutter-slider");
    const gutterVal = document.getElementById("pl-gutter-val");
    if (gutterSlider) gutterSlider.value = String(page.gutter_width);
    if (gutterVal) gutterVal.textContent = `${page.gutter_width}px`;

    const borderSlider = document.getElementById("pl-border-slider");
    const borderVal = document.getElementById("pl-border-val");
    if (borderSlider) borderSlider.value = String(page.border_thickness);
    if (borderVal) borderVal.textContent = `${page.border_thickness}px`;

    // Highlight active view zoom pill
    document.querySelectorAll(".pl-zoom-btn").forEach((btn) => {
      const z = btn.getAttribute("data-pl-view-zoom");
      const active = String(plState.viewZoom) === z;
      btn.className = active
        ? "pl-zoom-btn px-2 py-0.5 rounded bg-amber-500 text-zinc-950 font-bold text-[11px]"
        : "pl-zoom-btn px-2 py-0.5 rounded bg-zinc-900 hover:bg-zinc-800 text-zinc-300 border border-zinc-800 text-[11px]";
    });
  }

  function computeAndApplyCanvasScale(page) {
    const viewport = document.getElementById("pl-stage-viewport");
    const canvasEl = document.getElementById("pl-page-canvas");
    const svgEl = document.getElementById("pl-bubbles-svg");
    if (!viewport || !canvasEl || !svgEl) return;

    const W = page.canvas_width || 2480;
    const H = page.canvas_height || 3508;

    let scale = 0.22;
    if (plState.viewZoom === "fit") {
      const availW = Math.max(320, (viewport.clientWidth || 680) - 48);
      const availH = Math.max(520, Math.min(820, window.innerHeight - 230));
      scale = Math.min(availW / W, availH / H);
      scale = clamp(scale, 0.13, 0.42);
    } else {
      scale = clamp(parseFloat(plState.viewZoom) || 0.22, 0.12, 0.6);
    }

    plState.dispScale = scale;
    const cssW = Math.round(W * scale);
    const cssH = Math.round(H * scale);

    canvasEl.style.width = `${cssW}px`;
    canvasEl.style.height = `${cssH}px`;
    canvasEl.style.backgroundColor = page.background_color || "#ffffff";
    canvasEl.style.cursor = plState.aimingTailForBubbleId ? "crosshair" : "default";

    svgEl.setAttribute("viewBox", `0 0 ${W} ${H}`);
  }

  // -------------------------------------------------------------------------
  // 4. Grid Slots Layer & Exact Cover-Fit + Pan/Zoom Framing
  // -------------------------------------------------------------------------

  function resolveSlotImagePath(project, slotCfg, includeCandidates = true) {
    const panelById = new Map((project.panels || []).map((p) => [p.id, p]));
    if (slotCfg.image_path) return slotCfg.image_path;
    if (slotCfg.panel_id && panelById.has(slotCfg.panel_id)) {
      const pn = panelById.get(slotCfg.panel_id);
      if (pn.approved_image_path) return pn.approved_image_path;
      if (includeCandidates && pn.candidates && pn.candidates.length > 0) {
        return pn.candidates[pn.candidates.length - 1];
      }
    }
    return null;
  }

  function renderSlotsLayer(project, page) {
    const layer = document.getElementById("pl-slots-layer");
    if (!layer) return;

    const esc = cf().escapeHtml;
    const scale = plState.dispScale;
    const rects = computePageSlotRects(
      page.layout_template,
      page.canvas_width,
      page.canvas_height,
      page.gutter_width
    );

    // Ensure page.slots length matches template slot count
    while (page.slots.length < rects.length) {
      page.slots.push({
        slot_index: page.slots.length,
        panel_id: null,
        image_path: null,
        zoom: 1.0,
        pan_x: 0.0,
        pan_y: 0.0
      });
    }
    if (page.slots.length > rects.length) {
      page.slots = page.slots.slice(0, rects.length);
    }

    const borderCssPx = Math.max(0, page.border_thickness * scale);
    const borderColor = page.border_color || "#09090b";
    const panelById = new Map((project.panels || []).map((p) => [p.id, p]));

    layer.innerHTML = rects
      .map((r, idx) => {
        const slotCfg = page.slots[idx];
        const isSelected = idx === plState.activeSlotIndex;
        const imgPath = resolveSlotImagePath(project, slotCfg, true);
        const pn = slotCfg.panel_id ? panelById.get(slotCfg.panel_id) : null;

        const cssX = r.x * scale;
        const cssY = r.y * scale;
        const cssW = r.w * scale;
        const cssH = r.h * scale;

        const selectionRing = isSelected
          ? "box-shadow: 0 0 0 3px #f59e0b, 0 8px 20px rgba(0,0,0,0.28); z-index: 5;"
          : "";

        const labelText = pn
          ? `#${idx + 1} • P${pn.page_number}.${pn.panel_order}`
          : `Slot #${idx + 1}`;

        return `
          <div data-pl-slot="${idx}"
            style="position:absolute; left:${cssX.toFixed(1)}px; top:${cssY.toFixed(1)}px; width:${cssW.toFixed(
          1
        )}px; height:${cssH.toFixed(1)}px; border:${borderCssPx.toFixed(
          1
        )}px solid ${esc(borderColor)}; box-sizing:border-box; overflow:hidden; background-color:#e4e4e7; ${selectionRing}"
            class="group cursor-pointer transition-shadow">
            ${
              imgPath
                ? `<img src="${esc(imgPath)}"
                     alt="Slot ${idx + 1}"
                     data-pl-slot-img="${idx}"
                     draggable="false"
                     style="position:absolute; max-width:none; user-select:none; pointer-events:none;" />`
                : `<div class="w-full h-full flex flex-col items-center justify-center text-center p-2 bg-zinc-200/80 text-zinc-600">
                     <span class="text-xs font-bold">Slot #${idx + 1}</span>
                     <span class="text-[10px]">Click &amp; pick panel</span>
                   </div>`
            }
            <span class="absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded bg-black/75 text-[10px] font-mono font-bold ${
              isSelected ? "text-amber-300 border border-amber-400/70" : "text-zinc-200 opacity-75 group-hover:opacity-100"
            } pointer-events-none transition">
              ${esc(labelText)}
            </span>
          </div>
        `;
      })
      .join("");

    // Wire image load framing calculation for every assigned slot image
    layer.querySelectorAll("img[data-pl-slot-img]").forEach((imgEl) => {
      const idx = parseInt(imgEl.getAttribute("data-pl-slot-img") || "0", 10);
      const applyFn = () => positionSingleSlotImageDom(idx);
      if (imgEl.complete && imgEl.naturalWidth > 0) {
        applyFn();
      } else {
        imgEl.addEventListener("load", applyFn, { once: true });
      }
    });
  }

  function positionSingleSlotImageDom(slotIndex) {
    const page = getActiveDraftPage();
    if (!page || !page.slots[slotIndex]) return;

    const slotEl = document.querySelector(`[data-pl-slot="${slotIndex}"]`);
    const imgEl = document.querySelector(`img[data-pl-slot-img="${slotIndex}"]`);
    if (!slotEl || !imgEl || !imgEl.naturalWidth || !imgEl.naturalHeight) return;

    const slotCfg = page.slots[slotIndex];
    const sw = slotEl.clientWidth;
    const sh = slotEl.clientHeight;
    const iw = imgEl.naturalWidth;
    const ih = imgEl.naturalHeight;

    const zoom = clamp(Number(slotCfg.zoom || 1.0), 0.5, 4.0);
    const panX = clamp(Number(slotCfg.pan_x || 0), -100, 100);
    const panY = clamp(Number(slotCfg.pan_y || 0), -100, 100);

    const baseScale = Math.max(sw / iw, sh / ih);
    const finalScale = baseScale * zoom;
    const drawW = iw * finalScale;
    const drawH = ih * finalScale;

    const left = (sw - drawW) / 2 + (panX / 100) * (sw * 0.5);
    const top = (sh - drawH) / 2 + (panY / 100) * (sh * 0.5);

    imgEl.style.width = `${drawW.toFixed(2)}px`;
    imgEl.style.height = `${drawH.toFixed(2)}px`;
    imgEl.style.left = `${left.toFixed(2)}px`;
    imgEl.style.top = `${top.toFixed(2)}px`;
  }

  // -------------------------------------------------------------------------
  // 5. Vector SVG Speech Bubble Shapes + Interactive DOM Handles Layer
  // -------------------------------------------------------------------------

  function buildBubbleSvgGroupHtml(page, bubble) {
    const W = page.canvas_width || 2480;
    const H = page.canvas_height || 3508;
    const btype = normalizeBubbleStyle(bubble.bubble_type);

    const cx = (bubble.x / 100) * W;
    const cy = (bubble.y / 100) * H;
    const bw = Math.max(W * 0.07, (bubble.width / 100) * W);
    const bh = Math.max(H * 0.035, (bubble.height / 100) * H);
    const rx = bw / 2;
    const ry = bh / 2;

    const hasTail =
      btype !== "narration" &&
      bubble.tail_x !== null &&
      bubble.tail_x !== undefined &&
      bubble.tail_y !== null &&
      bubble.tail_y !== undefined;

    const tx = hasTail ? (bubble.tail_x / 100) * W : cx;
    const ty = hasTail ? (bubble.tail_y / 100) * H : cy;

    const strokePx = Math.max(5, Math.round(W * 0.0024));
    const ink = "#0c0c10";
    const fill =
      btype === "narration" ? "#fef3c7" : btype === "shout" ? "#fffdf0" : "#ffffff";

    // Two-pass SVG Minkowski union matching exporter.py 1:1
    if (btype === "narration") {
      const x0 = (cx - rx).toFixed(1);
      const y0 = (cy - ry).toFixed(1);
      return `
        <g data-svg-bubble="${bubble.id}">
          <rect x="${x0}" y="${y0}" width="${bw.toFixed(1)}" height="${bh.toFixed(1)}"
            fill="${fill}" stroke="${ink}" stroke-width="${strokePx * 2}" paint-order="stroke fill" />
        </g>
      `;
    }

    if (btype === "thought") {
      const numLobes = 12;
      const baseLobeR = Math.min(rx, ry) * 0.34;
      const circles = [];
      for (let i = 0; i < numLobes; i++) {
        const ang = (2 * Math.PI * i) / numLobes;
        const alt = i % 2 === 0 ? 1.08 : 0.92;
        const lx = cx + Math.cos(ang) * (rx * 0.8);
        const ly = cy + Math.sin(ang) * (ry * 0.78);
        circles.push({ x: lx, y: ly, r: baseLobeR * alt });
      }

      const puffs = [];
      if (hasTail) {
        const dx = tx - cx;
        const dy = ty - cy;
        const dist = Math.hypot(dx, dy);
        if (dist > Math.max(rx, ry) * 0.35) {
          const ux = dx / dist;
          const uy = dy / dist;
          const sx = cx + ux * rx * 0.88;
          const sy = cy + uy * ry * 0.88;
          const span = Math.max(12, Math.hypot(tx - sx, ty - sy));
          const rFacs = [0.14, 0.095, 0.06];
          const tSteps = [0.28, 0.62, 0.92];
          const baseDim = Math.min(rx, ry);
          for (let k = 0; k < 3; k++) {
            const px = sx + (tx - sx) * tSteps[k];
            const py = sy + (ty - sy) * tSteps[k];
            const pr = Math.max(7, Math.min(span * 0.25, baseDim * rFacs[k] * 2.1));
            puffs.push({ x: px, y: py, r: pr });
          }
        }
      }

      const allCircles = circles.concat(puffs);
      const pass1 =
        `<ellipse cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" rx="${(rx * 0.84 + strokePx).toFixed(
          1
        )}" ry="${(ry * 0.82 + strokePx).toFixed(1)}" fill="${ink}" />` +
        allCircles
          .map(
            (c) =>
              `<circle cx="${c.x.toFixed(1)}" cy="${c.y.toFixed(1)}" r="${(c.r + strokePx).toFixed(
                1
              )}" fill="${ink}" />`
          )
          .join("");

      const pass2 =
        `<ellipse cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" rx="${(rx * 0.84).toFixed(
          1
        )}" ry="${(ry * 0.82).toFixed(1)}" fill="${fill}" />` +
        allCircles
          .map(
            (c) =>
              `<circle cx="${c.x.toFixed(1)}" cy="${c.y.toFixed(1)}" r="${c.r.toFixed(
                1
              )}" fill="${fill}" />`
          )
          .join("");

      return `<g data-svg-bubble="${bubble.id}">${pass1}${pass2}</g>`;
    }

    if (btype === "shout") {
      const numSpikes = 18;
      const totalVerts = numSpikes * 2;
      const pts = [];
      for (let i = 0; i < totalVerts; i++) {
        const ang = (2 * Math.PI * i) / totalVerts;
        const mult = i % 2 === 0 ? (i % 4 === 0 ? 1.16 : 1.07) : 0.82;
        pts.push(`${(cx + Math.cos(ang) * rx * mult).toFixed(1)},${(cy + Math.sin(ang) * ry * mult).toFixed(1)}`);
      }
      const burstPtsStr = pts.join(" ");
      const tailPtsStr = hasTail ? computeTailPointsStr(cx, cy, rx, ry, tx, ty, 0.11) : "";

      return `
        <g data-svg-bubble="${bubble.id}">
          ${
            tailPtsStr
              ? `<polygon points="${tailPtsStr}" fill="${ink}" stroke="${ink}" stroke-width="${
                  strokePx * 2
                }" stroke-linejoin="round" />`
              : ""
          }
          <polygon points="${burstPtsStr}" fill="${ink}" stroke="${ink}" stroke-width="${
        strokePx * 2
      }" stroke-linejoin="round" />
          ${tailPtsStr ? `<polygon points="${tailPtsStr}" fill="${fill}" />` : ""}
          <polygon points="${burstPtsStr}" fill="${fill}" />
        </g>
      `;
    }

    // Speech Oval + Seamless Pointed Wedge Tail
    const tailPtsStr = hasTail ? computeTailPointsStr(cx, cy, rx, ry, tx, ty, 0.14) : "";
    return `
      <g data-svg-bubble="${bubble.id}">
        ${
          tailPtsStr
            ? `<polygon points="${tailPtsStr}" fill="${ink}" stroke="${ink}" stroke-width="${
                strokePx * 2
              }" stroke-linejoin="round" />`
            : ""
        }
        <ellipse cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" rx="${(rx + strokePx).toFixed(
      1
    )}" ry="${(ry + strokePx).toFixed(1)}" fill="${ink}" />
        ${tailPtsStr ? `<polygon points="${tailPtsStr}" fill="${fill}" />` : ""}
        <ellipse cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" rx="${rx.toFixed(1)}" ry="${ry.toFixed(
      1
    )}" fill="${fill}" />
      </g>
    `;
  }

  function computeTailPointsStr(cx, cy, rx, ry, tx, ty, widthFactor = 0.14) {
    const dx = tx - cx;
    const dy = ty - cy;
    const dist = Math.hypot(dx, dy);
    if (dist < 8) return "";

    const normDist = Math.hypot(dx / Math.max(1, rx), dy / Math.max(1, ry));
    if (normDist < 0.85) return "";

    const ux = dx / dist;
    const uy = dy / dist;
    const px = -uy;
    const py = ux;
    const ax = cx + ux * (rx * 0.35);
    const ay = cy + uy * (ry * 0.35);
    const halfBase = Math.max(14, Math.min(rx, ry) * widthFactor * 1.4);

    const b1x = (ax + px * halfBase).toFixed(1);
    const b1y = (ay + py * halfBase).toFixed(1);
    const b2x = (ax - px * halfBase).toFixed(1);
    const b2y = (ay - py * halfBase).toFixed(1);
    return `${b1x},${b1y} ${tx.toFixed(1)},${ty.toFixed(1)} ${b2x},${b2y}`;
  }

  function renderBubblesLayer(page) {
    const svgEl = document.getElementById("pl-bubbles-svg");
    const domEl = document.getElementById("pl-bubbles-dom");
    if (!svgEl || !domEl || !page) return;

    const esc = cf().escapeHtml;
    const W = page.canvas_width || 2480;
    const scale = plState.dispScale;

    svgEl.innerHTML = page.bubbles.map((b) => buildBubbleSvgGroupHtml(page, b)).join("");

    const domBoxes = [];
    const tailHandles = [];

    for (const b of page.bubbles) {
      const btype = normalizeBubbleStyle(b.bubble_type);
      const isSelected = b.id === plState.selectedBubbleId;
      const leftPct = b.x - b.width / 2;
      const topPct = b.y - b.height / 2;

      // Safe text padding percentages matching exporter.py
      const padX = btype === "narration" ? "7%" : btype === "shout" ? "18%" : btype === "thought" ? "16%" : "13%";
      const padY = btype === "narration" ? "10%" : btype === "shout" ? "20%" : "14%";

      // Proportional comic font size matching 300 DPI exporter
      const basePx = Math.max(8.5, W * 0.0168 * scale * (b.font_scale || 1.0) * (btype === "shout" ? 1.12 : 1.0));
      const textContent = btype === "narration" ? b.text : (b.text || "").toUpperCase();
      const fontCls = btype === "shout" ? "font-comic-burst" : "font-comic";

      const ringStyle = isSelected
        ? "outline: 2px dashed #f59e0b; outline-offset: 3px;"
        : "";

      domBoxes.push(`
        <div data-pl-bubble="${esc(b.id)}"
          style="position:absolute; left:${leftPct.toFixed(2)}%; top:${topPct.toFixed(2)}%; width:${b.width.toFixed(
        2
      )}%; height:${b.height.toFixed(2)}%; padding:${padY} ${padX}; ${ringStyle}"
          class="pointer-events-auto cursor-move flex items-center justify-center text-center select-none group">
          <div class="${fontCls} text-zinc-950 leading-[1.15] break-words w-full overflow-hidden"
               style="font-size:${basePx.toFixed(1)}px;">
            ${esc(textContent)}
          </div>
          ${
            isSelected
              ? `<div data-pl-resize-bubble="${esc(b.id)}"
                   title="Drag to resize bubble"
                   class="absolute -bottom-2 -right-2 w-4 h-4 rounded-sm bg-amber-500 border border-zinc-950 cursor-nwse-resize shadow-md z-30"></div>`
              : ""
          }
        </div>
      `);

      const hasTail =
        isSelected &&
        btype !== "narration" &&
        b.tail_x !== null &&
        b.tail_x !== undefined &&
        b.tail_y !== null &&
        b.tail_y !== undefined;

      if (hasTail) {
        tailHandles.push(`
          <div data-pl-tail-handle="${esc(b.id)}"
            title="Drag tail tip to point toward speaking character"
            style="position:absolute; left:${Number(b.tail_x).toFixed(2)}%; top:${Number(b.tail_y).toFixed(2)}%;"
            class="pointer-events-auto -translate-x-1/2 -translate-y-1/2 w-4 h-4 rounded-full bg-cyan-400 hover:bg-cyan-300 border-2 border-zinc-950 cursor-grab active:cursor-grabbing shadow-lg z-30">
          </div>
        `);
      }
    }

    domEl.innerHTML = domBoxes.concat(tailHandles).join("");
  }

  // -------------------------------------------------------------------------
  // 6. Right Sidebar Inspectors (Slot Picker, Bubble Editor, PDF/CBZ Exporter)
  // -------------------------------------------------------------------------

  function renderSlotInspectorAndPicker(project, page) {
    const esc = cf().escapeHtml;
    const slotIdx = plState.activeSlotIndex;
    const slotCfg = page.slots[slotIdx] || {
      slot_index: slotIdx,
      panel_id: null,
      zoom: 1.0,
      pan_x: 0,
      pan_y: 0
    };

    const badge = document.getElementById("pl-active-slot-badge");
    if (badge) badge.textContent = `Slot #${slotIdx + 1}`;

    const zoomSlider = document.getElementById("pl-slot-zoom");
    const zoomVal = document.getElementById("pl-slot-zoom-val");
    const panXSlider = document.getElementById("pl-slot-panx");
    const panXVal = document.getElementById("pl-slot-panx-val");
    const panYSlider = document.getElementById("pl-slot-pany");
    const panYVal = document.getElementById("pl-slot-pany-val");

    if (zoomSlider) zoomSlider.value = Number(slotCfg.zoom || 1.0).toFixed(2);
    if (zoomVal) zoomVal.textContent = `${Number(slotCfg.zoom || 1.0).toFixed(2)}x`;
    if (panXSlider) panXSlider.value = String(Math.round(slotCfg.pan_x || 0));
    if (panXVal) panXVal.textContent = `${Math.round(slotCfg.pan_x || 0)}%`;
    if (panYSlider) panYSlider.value = String(Math.round(slotCfg.pan_y || 0));
    if (panYVal) panYVal.textContent = `${Math.round(slotCfg.pan_y || 0)}%`;

    const includeUnapproved = Boolean(document.getElementById("pl-show-unapproved-toggle")?.checked);
    const tray = document.getElementById("pl-approved-panels-tray");
    if (!tray) return;

    // Sort current-page panels first, then rest in reading order
    const allPanels = [...(project.panels || [])]
      .filter((pn) => {
        if (pn.approved_image_path) return true;
        return includeUnapproved && pn.candidates && pn.candidates.length > 0;
      })
      .sort((a, b) => {
        const aOnPg = a.page_number === page.page_number ? 0 : 1;
        const bOnPg = b.page_number === page.page_number ? 0 : 1;
        return aOnPg - bOnPg || a.page_number - b.page_number || a.panel_order - b.panel_order;
      });

    if (!allPanels.length) {
      tray.innerHTML = `
        <div class="col-span-full rounded-xl bg-zinc-950/70 border border-dashed border-zinc-800 p-4 text-center text-xs text-zinc-400">
          No rendered panels available yet. Render &amp; approve panels in <button type="button" onclick="window.switchStudioTab('panel-studio')" class="text-amber-300 underline font-semibold">3. Panel Studio</button>.
        </div>
      `;
      return;
    }

    tray.innerHTML = allPanels
      .map((pn) => {
        const imgPath = pn.approved_image_path || pn.candidates[pn.candidates.length - 1];
        const isAssignedHere = slotCfg.panel_id === pn.id;
        const isApproved = Boolean(pn.approved_image_path);

        return `
          <button type="button"
            data-pl-assign-panel="${esc(pn.id)}"
            data-pl-assign-img="${esc(imgPath)}"
            title="Assign Panel ${pn.page_number}.${pn.panel_order} to Slot #${slotIdx + 1}"
            class="group relative rounded-xl overflow-hidden border text-left transition ${
              isAssignedHere
                ? "border-amber-400 ring-2 ring-amber-500/30"
                : isApproved
                ? "border-emerald-800/70 hover:border-amber-400"
                : "border-zinc-800 hover:border-zinc-600 opacity-85"
            }">
            <div class="aspect-[3/4] bg-zinc-950 overflow-hidden">
              <img src="${esc(imgPath)}" alt="P${pn.page_number}.${pn.panel_order}"
                class="w-full h-full object-cover group-hover:scale-105 transition" />
            </div>
            <div class="px-1.5 py-1 bg-zinc-950/95 flex items-center justify-between text-[10px] font-mono">
              <span class="text-zinc-200 font-bold">P${pn.page_number}.${pn.panel_order}</span>
              <span class="${isApproved ? "text-emerald-400" : "text-amber-400"}">${
          isApproved ? "✓" : "Cand"
        }</span>
            </div>
          </button>
        `;
      })
      .join("");
  }

  function renderBubbleInspector(page) {
    const emptyHint = document.getElementById("pl-bubble-empty-hint");
    const fieldsWrap = document.getElementById("pl-bubble-editor-fields");
    if (!emptyHint || !fieldsWrap) return;

    const bubble = page.bubbles.find((b) => b.id === plState.selectedBubbleId);
    if (!bubble) {
      emptyHint.classList.remove("hidden");
      fieldsWrap.classList.add("hidden");
      return;
    }

    emptyHint.classList.add("hidden");
    fieldsWrap.classList.remove("hidden");

    const activeStyle = normalizeBubbleStyle(bubble.bubble_type);
    document.querySelectorAll("#pl-bubble-style-btns [data-pl-btype]").forEach((btn) => {
      const btype = btn.getAttribute("data-pl-btype");
      btn.className =
        btype === activeStyle
          ? "rounded-lg px-2 py-1.5 text-[11px] font-bold border transition bg-amber-500 text-zinc-950 border-amber-400"
          : "rounded-lg px-2 py-1.5 text-[11px] font-semibold border transition bg-zinc-950 hover:bg-zinc-800 text-zinc-300 border-zinc-800";
    });

    const speakerEl = document.getElementById("pl-bubble-speaker");
    if (speakerEl && document.activeElement !== speakerEl) {
      speakerEl.value = bubble.speaker || "";
    }

    const textEl = document.getElementById("pl-bubble-text");
    if (textEl && document.activeElement !== textEl) {
      textEl.value = bubble.text || "";
    }

    const fsSlider = document.getElementById("pl-bubble-fontscale");
    const fsVal = document.getElementById("pl-bubble-fontscale-val");
    if (fsSlider) fsSlider.value = Number(bubble.font_scale || 1.0).toFixed(2);
    if (fsVal) fsVal.textContent = `${Number(bubble.font_scale || 1.0).toFixed(2)}x`;

    const tailCheckbox = document.getElementById("pl-bubble-has-tail");
    const aimBtn = document.getElementById("pl-aim-tail-btn");
    const supportsTail = activeStyle !== "narration";
    const hasTail =
      supportsTail &&
      bubble.tail_x !== null &&
      bubble.tail_x !== undefined &&
      bubble.tail_y !== null &&
      bubble.tail_y !== undefined;

    if (tailCheckbox) {
      tailCheckbox.disabled = !supportsTail;
      tailCheckbox.checked = hasTail;
    }
    if (aimBtn) {
      aimBtn.disabled = !supportsTail;
      const isAiming = plState.aimingTailForBubbleId === bubble.id;
      aimBtn.textContent = isAiming ? "🎯 Click Anywhere on Page..." : "🎯 Click Page to Aim Tail";
      aimBtn.className = isAiming
        ? "rounded-lg bg-cyan-500 text-zinc-950 font-bold px-2.5 py-1 text-[11px] transition animate-pulse"
        : "rounded-lg bg-zinc-800 hover:bg-zinc-700 disabled:opacity-35 text-amber-300 border border-zinc-700 px-2.5 py-1 text-[11px] font-semibold transition";
    }
  }

  function renderExportConsole(project) {
    const wrap = document.getElementById("pl-export-downloads");
    const btn = document.getElementById("pl-export-issue-btn");
    if (btn) {
      btn.disabled = plState.isExporting;
      btn.innerHTML = plState.isExporting
        ? `<span class="inline-block w-3.5 h-3.5 border-2 border-zinc-950 border-t-transparent rounded-full animate-spin mr-1.5 align-middle"></span>Compositing 300 DPI Pages &amp; Packaging PDF/CBZ...`
        : "&#x1F680; Export 300 DPI PDF &amp; CBZ";
    }
    if (!wrap) return;

    const lastExp = project?.last_export;
    if (!lastExp || !lastExp.pdf_url || !lastExp.cbz_url) {
      wrap.innerHTML = "";
      return;
    }

    const esc = cf().escapeHtml;
    const pdfFilename = lastExp.pdf_url.split("/").pop() || "issue_01.pdf";
    const cbzFilename = lastExp.cbz_url.split("/").pop() || "issue_01.cbz";
    const pageThumbs = (lastExp.pages || [])
      .map(
        (pg) => `
        <button type="button"
          onclick="window.openLightbox('${esc(pg.image_path)}', '300 DPI Export — Page ${pg.page_number} (${pg.width}×${pg.height}px)')"
          class="group rounded-lg overflow-hidden border border-zinc-800 hover:border-amber-400 bg-zinc-950 transition">
          <img src="${esc(pg.image_path)}" alt="Page ${pg.page_number}" class="w-full aspect-[2480/3508] object-cover" />
          <div class="text-[10px] font-mono text-center py-0.5 text-zinc-300">P${pg.page_number}</div>
        </button>
      `
      )
      .join("");

    wrap.innerHTML = `
      <div class="rounded-xl bg-emerald-950/30 border border-emerald-700/70 p-3.5 space-y-3">
        <div class="flex items-center justify-between text-xs">
          <span class="font-bold text-emerald-300">&#x2713; Print &amp; Digital Issue Ready (${lastExp.page_count} page${
      lastExp.page_count === 1 ? "" : "s"
    } @ ${lastExp.dpi || 300} DPI)</span>
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-2 gap-2">
          <a href="${esc(lastExp.pdf_url)}" download="${esc(pdfFilename)}" target="_blank"
            class="flex items-center justify-between rounded-xl bg-amber-500 hover:bg-amber-400 text-zinc-950 font-bold px-3 py-2 text-xs transition">
            <span>&#x2B07; PDF (${esc(pdfFilename)})</span>
            <span class="font-mono text-[10px] opacity-85">${esc(formatBytes(lastExp.pdf_size_bytes))}</span>
          </a>

          <a href="${esc(lastExp.cbz_url)}" download="${esc(cbzFilename)}"
            class="flex items-center justify-between rounded-xl bg-emerald-500 hover:bg-emerald-400 text-zinc-950 font-bold px-3 py-2 text-xs transition">
            <span>&#x2B07; CBZ (${esc(cbzFilename)})</span>
            <span class="font-mono text-[10px] opacity-85">${esc(formatBytes(lastExp.cbz_size_bytes))}</span>
          </a>
        </div>

        ${
          pageThumbs
            ? `<div>
                 <span class="block text-[10px] uppercase tracking-wider font-bold text-zinc-400 mb-1.5">Composited 300 DPI Page Proofs (Click to Zoom)</span>
                 <div class="grid grid-cols-4 gap-2">${pageThumbs}</div>
               </div>`
            : ""
        }
      </div>
    `;
  }

  // -------------------------------------------------------------------------
  // 7. Backend Persistence & Export API Calls
  // -------------------------------------------------------------------------

  async function saveSinglePageLayout(pageNumber, silent = false) {
    const project = cf().getProject();
    const draft = plState.draftPages.get(pageNumber);
    if (!project || !draft) return null;

    plState.isSaving = true;
    updateDirtyIndicator();

    try {
      const updatedProject = await cf().apiFetch(
        `/api/projects/${encodeURIComponent(project.id)}/pages/${pageNumber}/layout`,
        {
          method: "PUT",
          body: {
            layout_template: draft.layout_template,
            canvas_width: draft.canvas_width,
            canvas_height: draft.canvas_height,
            gutter_width: draft.gutter_width,
            border_thickness: draft.border_thickness,
            background_color: draft.background_color,
            border_color: draft.border_color,
            slots: draft.slots,
            bubbles: draft.bubbles
          }
        }
      );

      plState.dirtyPages.delete(pageNumber);
      cf().setProject(updatedProject, { renderAll: false });
      if (!silent) {
        cf().showToast(`Saved Page ${pageNumber} layout & speech bubbles!`, "success");
      }
      return updatedProject;
    } catch (err) {
      if (!silent) {
        cf().showToast(`Failed to save page layout: ${err.message}`, "error");
      }
      throw err;
    } finally {
      plState.isSaving = false;
      updateDirtyIndicator();
    }
  }

  async function flushAllDirtyPages() {
    const dirtyNums = [...plState.dirtyPages].sort((a, b) => a - b);
    for (const num of dirtyNums) {
      await saveSinglePageLayout(num, true);
    }
  }

  async function handleExportComicIssue() {
    const project = cf().getProject();
    if (!project || plState.isExporting) return;

    plState.isExporting = true;
    renderExportConsole(project);

    try {
      // Persist active page layout (plus any dirty pages) so exported PDF/CBZ reflects exact canvas state
      if (plState.dirtyPages.size > 0) {
        await flushAllDirtyPages();
      } else if (getActiveDraftPage()) {
        await saveSinglePageLayout(plState.activePageNumber, true);
      }

      const issueName = (document.getElementById("pl-export-issue-name")?.value || "issue_01").trim() || "issue_01";
      const dpi = parseInt(document.getElementById("pl-export-dpi")?.value || "300", 10) || 300;

      const exportRes = await cf().apiFetch(
        `/api/projects/${encodeURIComponent(project.id)}/export`,
        {
          method: "POST",
          body: {
            issue_name: issueName,
            dpi,
            allow_candidate_fallback: true
          }
        }
      );

      // Reload full project so exported_image_path & last_export sync across tabs
      const refreshedProject = await cf().apiFetch(`/api/projects/${encodeURIComponent(project.id)}`);
      cf().setProject(refreshedProject, { renderAll: false });
      syncDraftPagesFromProject(refreshedProject, true);
      renderPageLayoutStudio();

      cf().showToast(
        `Exported ${exportRes.page_count}-page ${dpi} DPI PDF & CBZ (${exportRes.issue_name})!`,
        "success"
      );
    } catch (err) {
      cf().showToast(`Export failed: ${err.message}`, "error");
    } finally {
      plState.isExporting = false;
      renderExportConsole(cf().getProject());
    }
  }

  // -------------------------------------------------------------------------
  // 8. Pointer Dragging (Move Bubble, Resize Bubble, Drag Tail, Pan Slot Art)
  // -------------------------------------------------------------------------

  function wireCanvasPointerInteractions() {
    const canvasEl = document.getElementById("pl-page-canvas");
    if (!canvasEl) return;

    canvasEl.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      const page = getActiveDraftPage();
      if (!page) return;

      const rect = canvasEl.getBoundingClientRect();
      const clickXPct = clamp(((e.clientX - rect.left) / Math.max(1, rect.width)) * 100, 1, 99);
      const clickYPct = clamp(((e.clientY - rect.top) / Math.max(1, rect.height)) * 100, 1, 99);

      // 0. If "Click Page to Aim Tail" mode is active, snap tail_x / tail_y immediately
      if (plState.aimingTailForBubbleId) {
        const targetBub = page.bubbles.find((b) => b.id === plState.aimingTailForBubbleId);
        plState.aimingTailForBubbleId = null;
        canvasEl.style.cursor = "default";
        if (targetBub) {
          targetBub.tail_x = Number(clickXPct.toFixed(2));
          targetBub.tail_y = Number(clickYPct.toFixed(2));
          markPageDirty();
          renderBubblesLayer(page);
          renderBubbleInspector(page);
        }
        e.preventDefault();
        return;
      }

      // 1. Tail Tip Handle Drag
      const tailEl = e.target.closest("[data-pl-tail-handle]");
      if (tailEl) {
        const bubId = tailEl.getAttribute("data-pl-tail-handle");
        const bub = page.bubbles.find((b) => b.id === bubId);
        if (bub) {
          e.preventDefault();
          canvasEl.setPointerCapture(e.pointerId);
          plState.dragCtx = {
            kind: "bubble-tail",
            pointerId: e.pointerId,
            bubbleId: bub.id,
            canvasRect: rect
          };
        }
        return;
      }

      // 2. Bubble Corner Resize Handle Drag
      const resizeEl = e.target.closest("[data-pl-resize-bubble]");
      if (resizeEl) {
        const bubId = resizeEl.getAttribute("data-pl-resize-bubble");
        const bub = page.bubbles.find((b) => b.id === bubId);
        if (bub) {
          e.preventDefault();
          canvasEl.setPointerCapture(e.pointerId);
          plState.dragCtx = {
            kind: "bubble-resize",
            pointerId: e.pointerId,
            bubbleId: bub.id,
            startClientX: e.clientX,
            startClientY: e.clientY,
            startW: bub.width,
            startH: bub.height,
            canvasRect: rect
          };
        }
        return;
      }

      // 3. Bubble Body Move Drag
      const bubEl = e.target.closest("[data-pl-bubble]");
      if (bubEl) {
        const bubId = bubEl.getAttribute("data-pl-bubble");
        const bub = page.bubbles.find((b) => b.id === bubId);
        if (bub) {
          e.preventDefault();
          const changedSelection = plState.selectedBubbleId !== bub.id;
          plState.selectedBubbleId = bub.id;
          if (changedSelection) {
            renderBubblesLayer(page);
            renderBubbleInspector(page);
          }
          canvasEl.setPointerCapture(e.pointerId);
          plState.dragCtx = {
            kind: "bubble-move",
            pointerId: e.pointerId,
            bubbleId: bub.id,
            startClientX: e.clientX,
            startClientY: e.clientY,
            startX: bub.x,
            startY: bub.y,
            startTailX: bub.tail_x,
            startTailY: bub.tail_y,
            moved: false,
            canvasRect: rect
          };
        }
        return;
      }

      // 4. Grid Slot Click & Direct Artwork Drag-Pan
      const slotEl = e.target.closest("[data-pl-slot]");
      if (slotEl) {
        const slotIdx = parseInt(slotEl.getAttribute("data-pl-slot") || "0", 10);
        const wasSelected = plState.activeSlotIndex === slotIdx;
        plState.activeSlotIndex = slotIdx;
        plState.selectedBubbleId = null;

        const project = cf().getProject();
        if (!wasSelected) {
          renderSlotsLayer(project, page);
          renderBubblesLayer(page);
          renderSlotInspectorAndPicker(project, page);
          renderBubbleInspector(page);
        } else {
          renderBubblesLayer(page);
          renderBubbleInspector(page);
        }

        const slotCfg = page.slots[slotIdx];
        if (slotCfg && resolveSlotImagePath(project, slotCfg, true)) {
          canvasEl.setPointerCapture(e.pointerId);
          plState.dragCtx = {
            kind: "slot-pan",
            pointerId: e.pointerId,
            slotIndex: slotIdx,
            startClientX: e.clientX,
            startClientY: e.clientY,
            startPanX: slotCfg.pan_x || 0,
            startPanY: slotCfg.pan_y || 0,
            slotW: Math.max(20, slotEl.clientWidth),
            slotH: Math.max(20, slotEl.clientHeight),
            moved: false
          };
        }
      }
    });

    canvasEl.addEventListener("pointermove", (e) => {
      const ctx = plState.dragCtx;
      if (!ctx || e.pointerId !== ctx.pointerId) return;
      const page = getActiveDraftPage();
      if (!page) return;

      if (ctx.kind === "bubble-move") {
        const bub = page.bubbles.find((b) => b.id === ctx.bubbleId);
        if (!bub) return;
        const dxPct = ((e.clientX - ctx.startClientX) / Math.max(1, ctx.canvasRect.width)) * 100;
        const dyPct = ((e.clientY - ctx.startClientY) / Math.max(1, ctx.canvasRect.height)) * 100;
        if (Math.abs(dxPct) > 0.15 || Math.abs(dyPct) > 0.15) ctx.moved = true;

        bub.x = Number(clamp(ctx.startX + dxPct, 5, 95).toFixed(2));
        bub.y = Number(clamp(ctx.startY + dyPct, 4, 96).toFixed(2));
        if (ctx.startTailX !== null && ctx.startTailX !== undefined) {
          bub.tail_x = Number(clamp(ctx.startTailX + dxPct, 1, 99).toFixed(2));
          bub.tail_y = Number(clamp(ctx.startTailY + dyPct, 1, 99).toFixed(2));
        }
        renderBubblesLayer(page);
      } else if (ctx.kind === "bubble-resize") {
        const bub = page.bubbles.find((b) => b.id === ctx.bubbleId);
        if (!bub) return;
        const dwPct = ((e.clientX - ctx.startClientX) / Math.max(1, ctx.canvasRect.width)) * 100 * 2;
        const dhPct = ((e.clientY - ctx.startClientY) / Math.max(1, ctx.canvasRect.height)) * 100 * 2;
        bub.width = Number(clamp(ctx.startW + dwPct, 11, 88).toFixed(2));
        bub.height = Number(clamp(ctx.startH + dhPct, 5.5, 55).toFixed(2));
        ctx.moved = true;
        renderBubblesLayer(page);
      } else if (ctx.kind === "bubble-tail") {
        const bub = page.bubbles.find((b) => b.id === ctx.bubbleId);
        if (!bub) return;
        bub.tail_x = Number(
          clamp(((e.clientX - ctx.canvasRect.left) / Math.max(1, ctx.canvasRect.width)) * 100, 1, 99).toFixed(2)
        );
        bub.tail_y = Number(
          clamp(((e.clientY - ctx.canvasRect.top) / Math.max(1, ctx.canvasRect.height)) * 100, 1, 99).toFixed(2)
        );
        ctx.moved = true;
        renderBubblesLayer(page);
      } else if (ctx.kind === "slot-pan") {
        const slotCfg = page.slots[ctx.slotIndex];
        if (!slotCfg) return;
        const dxPx = e.clientX - ctx.startClientX;
        const dyPx = e.clientY - ctx.startClientY;
        if (Math.abs(dxPx) < 3 && Math.abs(dyPx) < 3 && !ctx.moved) return;
        ctx.moved = true;

        slotCfg.pan_x = Math.round(clamp(ctx.startPanX + (dxPx / (ctx.slotW * 0.5)) * 100, -100, 100));
        slotCfg.pan_y = Math.round(clamp(ctx.startPanY + (dyPx / (ctx.slotH * 0.5)) * 100, -100, 100));
        positionSingleSlotImageDom(ctx.slotIndex);

        // Live-update slider readouts
        const pxSlider = document.getElementById("pl-slot-panx");
        const pxVal = document.getElementById("pl-slot-panx-val");
        const pySlider = document.getElementById("pl-slot-pany");
        const pyVal = document.getElementById("pl-slot-pany-val");
        if (pxSlider) pxSlider.value = String(slotCfg.pan_x);
        if (pxVal) pxVal.textContent = `${slotCfg.pan_x}%`;
        if (pySlider) pySlider.value = String(slotCfg.pan_y);
        if (pyVal) pyVal.textContent = `${slotCfg.pan_y}%`;
      }
    });

    const endDrag = (e) => {
      const ctx = plState.dragCtx;
      if (!ctx || e.pointerId !== ctx.pointerId) return;
      try {
        canvasEl.releasePointerCapture(e.pointerId);
      } catch (_) {}
      if (ctx.moved) {
        markPageDirty();
      }
      plState.dragCtx = null;
    };

    canvasEl.addEventListener("pointerup", endDrag);
    canvasEl.addEventListener("pointercancel", endDrag);

    // Double-click any bubble on the canvas to jump directly to its Comic Text textarea
    canvasEl.addEventListener("dblclick", (e) => {
      const bubEl = e.target.closest("[data-pl-bubble]");
      if (!bubEl) return;
      const textInput = document.getElementById("pl-bubble-text");
      if (textInput) {
        textInput.focus();
        textInput.select();
      }
    });
  }

  // -------------------------------------------------------------------------
  // 9. DOM Controls Wiring & Lifecycle Hooks
  // -------------------------------------------------------------------------

  document.addEventListener("DOMContentLoaded", () => {
    if (!window.ComicForge) return;

    cf().onProjectRender((project) => {
      syncDraftPagesFromProject(project, false);
      if (cf().getActiveTab() === "page-layout") {
        renderPageLayoutStudio();
      }
    });

    cf().onTabChange((nextTab) => {
      if (nextTab === "page-layout") {
        renderPageLayoutStudio();
      }
    });

    wireCanvasPointerInteractions();

    // Window resize keeps "Fit" page scaling crisp
    window.addEventListener("resize", () => {
      if (cf().getActiveTab() === "page-layout" && plState.viewZoom === "fit") {
        const page = getActiveDraftPage();
        const project = cf().getProject();
        if (page && project) {
          computeAndApplyCanvasScale(page);
          renderSlotsLayer(project, page);
          renderBubblesLayer(page);
        }
      }
    });

    // Page Pills Switcher
    document.getElementById("pl-page-pills")?.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-pl-page]");
      if (!btn) return;
      const num = parseInt(btn.getAttribute("data-pl-page") || "1", 10);
      if (num === plState.activePageNumber) return;
      plState.activePageNumber = num;
      plState.activeSlotIndex = 0;
      plState.selectedBubbleId = null;
      plState.aimingTailForBubbleId = null;
      renderPageLayoutStudio();
    });

    // + Add Page Button
    document.getElementById("pl-add-page-btn")?.addEventListener("click", async () => {
      const project = cf().getProject();
      if (!project) return;
      try {
        await flushAllDirtyPages();
        const updated = await cf().apiFetch(
          `/api/projects/${encodeURIComponent(project.id)}/pages`,
          { method: "POST" }
        );
        cf().setProject(updated, { renderAll: false });
        syncDraftPagesFromProject(updated, true);
        plState.activePageNumber = Math.max(...updated.pages.map((p) => p.page_number));
        renderPageLayoutStudio();
        cf().showToast(`Added Page ${plState.activePageNumber}.`, "success");
      } catch (err) {
        cf().showToast(`Failed to add page: ${err.message}`, "error");
      }
    });

    // Grid Template Selector
    document.getElementById("pl-template-select")?.addEventListener("change", (e) => {
      const page = getActiveDraftPage();
      const project = cf().getProject();
      if (!page || !project) return;

      const nextTpl = normalizeTemplateKey(e.target.value);
      const nextCount = TEMPLATE_SLOT_COUNTS[nextTpl] || 4;
      page.layout_template = nextTpl;

      // Preserve existing slot assignments and append empty slots if new template has more slots
      while (page.slots.length < nextCount) {
        page.slots.push({
          slot_index: page.slots.length,
          panel_id: null,
          image_path: null,
          zoom: 1.0,
          pan_x: 0,
          pan_y: 0
        });
      }
      page.slots = page.slots.slice(0, nextCount);
      if (plState.activeSlotIndex >= nextCount) plState.activeSlotIndex = 0;

      markPageDirty();
      renderSlotsLayer(project, page);
      renderSlotInspectorAndPicker(project, page);
    });

    // Gutter Width & Border Thickness Sliders
    document.getElementById("pl-gutter-slider")?.addEventListener("input", (e) => {
      const page = getActiveDraftPage();
      const project = cf().getProject();
      if (!page || !project) return;
      page.gutter_width = parseInt(e.target.value || "36", 10);
      document.getElementById("pl-gutter-val").textContent = `${page.gutter_width}px`;
      markPageDirty();
      renderSlotsLayer(project, page);
    });

    document.getElementById("pl-border-slider")?.addEventListener("input", (e) => {
      const page = getActiveDraftPage();
      const project = cf().getProject();
      if (!page || !project) return;
      page.border_thickness = parseInt(e.target.value || "8", 10);
      document.getElementById("pl-border-val").textContent = `${page.border_thickness}px`;
      markPageDirty();
      renderSlotsLayer(project, page);
    });

    // Paper & Ink Presets
    document.querySelectorAll("[data-pl-paper]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const page = getActiveDraftPage();
        const project = cf().getProject();
        if (!page || !project) return;
        page.background_color = btn.getAttribute("data-pl-paper") || "#ffffff";
        page.border_color = btn.getAttribute("data-pl-ink") || "#09090b";
        markPageDirty();
        computeAndApplyCanvasScale(page);
        renderSlotsLayer(project, page);
      });
    });

    // View Zoom Presets (Fit / 22% / 30%)
    document.querySelectorAll(".pl-zoom-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        plState.viewZoom = btn.getAttribute("data-pl-view-zoom") || "fit";
        renderPageLayoutStudio();
      });
    });

    // Auto-Fill Page Slots Button
    document.getElementById("pl-autofill-slots-btn")?.addEventListener("click", () => {
      const page = getActiveDraftPage();
      const project = cf().getProject();
      if (!page || !project) return;

      const slotCount = TEMPLATE_SLOT_COUNTS[page.layout_template] || 4;
      let candidates = [...(project.panels || [])]
        .filter((pn) => pn.page_number === page.page_number)
        .sort((a, b) => a.panel_order - b.panel_order);

      if (!candidates.length) {
        candidates = [...(project.panels || [])].sort(
          (a, b) => a.page_number - b.page_number || a.panel_order - b.panel_order
        );
      }

      page.slots = [];
      for (let i = 0; i < slotCount; i++) {
        const pn = candidates[i] || null;
        page.slots.push({
          slot_index: i,
          panel_id: pn ? pn.id : null,
          image_path: pn ? pn.approved_image_path || null : null,
          zoom: 1.0,
          pan_x: 0,
          pan_y: 0
        });
      }
      markPageDirty();
      renderSlotsLayer(project, page);
      renderSlotInspectorAndPicker(project, page);
      cf().showToast(`Auto-filled Page ${page.page_number} grid slots.`, "info");
    });

    // Save Page Layout Button
    document.getElementById("pl-save-layout-btn")?.addEventListener("click", () => {
      saveSinglePageLayout(plState.activePageNumber, false);
    });

    // Slot Framing Sliders (Zoom, Pan X, Pan Y), Reset Framing & Clear Slot
    const onFramingInput = () => {
      const page = getActiveDraftPage();
      if (!page || !page.slots[plState.activeSlotIndex]) return;
      const slotCfg = page.slots[plState.activeSlotIndex];

      slotCfg.zoom = parseFloat(document.getElementById("pl-slot-zoom").value || "1.0");
      slotCfg.pan_x = parseFloat(document.getElementById("pl-slot-panx").value || "0");
      slotCfg.pan_y = parseFloat(document.getElementById("pl-slot-pany").value || "0");

      document.getElementById("pl-slot-zoom-val").textContent = `${slotCfg.zoom.toFixed(2)}x`;
      document.getElementById("pl-slot-panx-val").textContent = `${Math.round(slotCfg.pan_x)}%`;
      document.getElementById("pl-slot-pany-val").textContent = `${Math.round(slotCfg.pan_y)}%`;

      markPageDirty();
      positionSingleSlotImageDom(plState.activeSlotIndex);
    };

    document.getElementById("pl-slot-zoom")?.addEventListener("input", onFramingInput);
    document.getElementById("pl-slot-panx")?.addEventListener("input", onFramingInput);
    document.getElementById("pl-slot-pany")?.addEventListener("input", onFramingInput);

    document.getElementById("pl-reset-framing-btn")?.addEventListener("click", () => {
      const page = getActiveDraftPage();
      if (!page || !page.slots[plState.activeSlotIndex]) return;
      const slotCfg = page.slots[plState.activeSlotIndex];
      slotCfg.zoom = 1.0;
      slotCfg.pan_x = 0;
      slotCfg.pan_y = 0;
      markPageDirty();
      positionSingleSlotImageDom(plState.activeSlotIndex);
      renderSlotInspectorAndPicker(cf().getProject(), page);
    });

    document.getElementById("pl-clear-slot-btn")?.addEventListener("click", () => {
      const page = getActiveDraftPage();
      const project = cf().getProject();
      if (!page || !project || !page.slots[plState.activeSlotIndex]) return;
      page.slots[plState.activeSlotIndex] = {
        slot_index: plState.activeSlotIndex,
        panel_id: null,
        image_path: null,
        zoom: 1.0,
        pan_x: 0,
        pan_y: 0
      };
      markPageDirty();
      renderSlotsLayer(project, page);
      renderSlotInspectorAndPicker(project, page);
    });

    document.getElementById("pl-show-unapproved-toggle")?.addEventListener("change", () => {
      const page = getActiveDraftPage();
      const project = cf().getProject();
      if (page && project) renderSlotInspectorAndPicker(project, page);
    });

    // Approved Panel Thumbnail Assignment Click
    document.getElementById("pl-approved-panels-tray")?.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-pl-assign-panel]");
      if (!btn) return;
      const page = getActiveDraftPage();
      const project = cf().getProject();
      if (!page || !project) return;

      const panelId = btn.getAttribute("data-pl-assign-panel");
      const imgPath = btn.getAttribute("data-pl-assign-img");
      page.slots[plState.activeSlotIndex] = {
        slot_index: plState.activeSlotIndex,
        panel_id: panelId,
        image_path: imgPath || null,
        zoom: 1.0,
        pan_x: 0,
        pan_y: 0
      };

      markPageDirty();
      renderSlotsLayer(project, page);
      renderSlotInspectorAndPicker(project, page);
    });

    // Speech Bubble Editor Controls
    document.getElementById("pl-add-bubble-btn")?.addEventListener("click", () => {
      const page = getActiveDraftPage();
      if (!page) return;
      const offset = (page.bubbles.length % 5) * 6;
      const newBub = {
        id: uid("bub"),
        panel_id: page.slots[plState.activeSlotIndex]?.panel_id || null,
        character_id: null,
        speaker: "",
        text: "New dialogue line!",
        bubble_type: "speech",
        x: clamp(32 + offset, 18, 82),
        y: clamp(18 + offset, 12, 84),
        width: 28,
        height: 11,
        tail_x: clamp(29 + offset, 5, 95),
        tail_y: clamp(29 + offset, 5, 95),
        font_scale: 1.0
      };
      page.bubbles.push(newBub);
      plState.selectedBubbleId = newBub.id;
      markPageDirty();
      renderBubblesLayer(page);
      renderBubbleInspector(page);
      const txt = document.getElementById("pl-bubble-text");
      if (txt) {
        txt.focus();
        txt.select();
      }
    });

    document.getElementById("pl-bubble-style-btns")?.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-pl-btype]");
      if (!btn) return;
      const page = getActiveDraftPage();
      const bub = page?.bubbles.find((b) => b.id === plState.selectedBubbleId);
      if (!page || !bub) return;

      const nextStyle = btn.getAttribute("data-pl-btype") || "speech";
      bub.bubble_type = nextStyle;
      if (nextStyle === "narration") {
        bub.tail_x = null;
        bub.tail_y = null;
      } else if (bub.tail_x === null || bub.tail_x === undefined) {
        bub.tail_x = clamp(bub.x - 3, 3, 97);
        bub.tail_y = clamp(bub.y + bub.height / 2 + 6, 3, 97);
      }
      markPageDirty();
      renderBubblesLayer(page);
      renderBubbleInspector(page);
    });

    document.getElementById("pl-bubble-speaker")?.addEventListener("input", (e) => {
      const page = getActiveDraftPage();
      const bub = page?.bubbles.find((b) => b.id === plState.selectedBubbleId);
      if (!bub) return;
      bub.speaker = e.target.value;
      markPageDirty();
    });

    document.getElementById("pl-bubble-text")?.addEventListener("input", (e) => {
      const page = getActiveDraftPage();
      const bub = page?.bubbles.find((b) => b.id === plState.selectedBubbleId);
      if (!page || !bub) return;
      bub.text = e.target.value;
      markPageDirty();
      renderBubblesLayer(page);
    });

    document.getElementById("pl-bubble-fontscale")?.addEventListener("input", (e) => {
      const page = getActiveDraftPage();
      const bub = page?.bubbles.find((b) => b.id === plState.selectedBubbleId);
      if (!page || !bub) return;
      bub.font_scale = parseFloat(e.target.value || "1.0");
      document.getElementById("pl-bubble-fontscale-val").textContent = `${bub.font_scale.toFixed(2)}x`;
      markPageDirty();
      renderBubblesLayer(page);
    });

    document.getElementById("pl-bubble-has-tail")?.addEventListener("change", (e) => {
      const page = getActiveDraftPage();
      const bub = page?.bubbles.find((b) => b.id === plState.selectedBubbleId);
      if (!page || !bub) return;
      if (e.target.checked && normalizeBubbleStyle(bub.bubble_type) !== "narration") {
        bub.tail_x = clamp(bub.x - 3, 3, 97);
        bub.tail_y = clamp(bub.y + bub.height / 2 + 6, 3, 97);
      } else {
        bub.tail_x = null;
        bub.tail_y = null;
        plState.aimingTailForBubbleId = null;
      }
      markPageDirty();
      renderBubblesLayer(page);
      renderBubbleInspector(page);
    });

    document.getElementById("pl-aim-tail-btn")?.addEventListener("click", () => {
      const page = getActiveDraftPage();
      const bub = page?.bubbles.find((b) => b.id === plState.selectedBubbleId);
      if (!page || !bub || normalizeBubbleStyle(bub.bubble_type) === "narration") return;

      if (plState.aimingTailForBubbleId === bub.id) {
        plState.aimingTailForBubbleId = null;
      } else {
        plState.aimingTailForBubbleId = bub.id;
        if (bub.tail_x === null || bub.tail_x === undefined) {
          bub.tail_x = clamp(bub.x - 3, 3, 97);
          bub.tail_y = clamp(bub.y + bub.height / 2 + 6, 3, 97);
        }
      }
      computeAndApplyCanvasScale(page);
      renderBubblesLayer(page);
      renderBubbleInspector(page);
    });

    document.getElementById("pl-delete-bubble-btn")?.addEventListener("click", () => {
      const page = getActiveDraftPage();
      if (!page || !plState.selectedBubbleId) return;
      page.bubbles = page.bubbles.filter((b) => b.id !== plState.selectedBubbleId);
      plState.selectedBubbleId = null;
      plState.aimingTailForBubbleId = null;
      markPageDirty();
      renderBubblesLayer(page);
      renderBubbleInspector(page);
    });

    // Export Button
    document.getElementById("pl-export-issue-btn")?.addEventListener("click", handleExportComicIssue);

    // Keyboard shortcuts inside Tab 4 (Ctrl/Cmd+S to save layout; Delete/Backspace on selected bubble when not typing)
    document.addEventListener("keydown", (e) => {
      if (cf().getActiveTab() !== "page-layout") return;

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        saveSinglePageLayout(plState.activePageNumber, false);
        return;
      }

      const tag = (document.activeElement?.tagName || "").toUpperCase();
      const isTyping = tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
      if (!isTyping && (e.key === "Delete" || e.key === "Backspace") && plState.selectedBubbleId) {
        const page = getActiveDraftPage();
        if (!page) return;
        e.preventDefault();
        page.bubbles = page.bubbles.filter((b) => b.id !== plState.selectedBubbleId);
        plState.selectedBubbleId = null;
        markPageDirty();
        renderBubblesLayer(page);
        renderBubbleInspector(page);
      }
    });

    if (cf().getProject()) {
      syncDraftPagesFromProject(cf().getProject(), false);
    }
  });
})();
