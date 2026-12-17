/**
 * ComicForge Studio — Step 6 Page Layout & Speech Bubble Editor (static/step6_page_layout.js)
 * - True single-contour comic speech balloons & scalloped thought clouds (zero internal seams or wedges)
 * - Draggable 360-degree tail tip handles on canvas + Click-to-Aim support
 * - Snug auto-fitted narration caption boxes (eliminates extra empty space & prevents text overflow)
 * - Pointer-captured drag & corner resize on #pl-page-canvas so release never sticks
 */
(function () {
  "use strict";

  const CANVAS_W = 2480;
  const CANVAS_H = 3508;

  const TEMPLATES = {
    grid_2x2: [
      { x: 0.04, y: 0.04, w: 0.445, h: 0.445 },
      { x: 0.515, y: 0.04, w: 0.445, h: 0.445 },
      { x: 0.04, y: 0.515, w: 0.445, h: 0.445 },
      { x: 0.515, y: 0.515, w: 0.445, h: 0.445 },
    ],
    action_3x2: [
      { x: 0.04, y: 0.04, w: 0.293, h: 0.445 },
      { x: 0.353, y: 0.04, w: 0.293, h: 0.445 },
      { x: 0.666, y: 0.04, w: 0.294, h: 0.445 },
      { x: 0.04, y: 0.515, w: 0.293, h: 0.445 },
      { x: 0.353, y: 0.515, w: 0.293, h: 0.445 },
      { x: 0.666, y: 0.515, w: 0.294, h: 0.445 },
    ],
    manga_asymmetric: [
      { x: 0.04, y: 0.04, w: 0.56, h: 0.30 },
      { x: 0.62, y: 0.04, w: 0.34, h: 0.30 },
      { x: 0.04, y: 0.36, w: 0.36, h: 0.30 },
      { x: 0.42, y: 0.36, w: 0.54, h: 0.30 },
      { x: 0.04, y: 0.68, w: 0.92, h: 0.28 },
    ],
    webtoon_vertical: [
      { x: 0.08, y: 0.03, w: 0.84, h: 0.215 },
      { x: 0.08, y: 0.265, w: 0.84, h: 0.215 },
      { x: 0.08, y: 0.50, w: 0.84, h: 0.215 },
      { x: 0.08, y: 0.735, w: 0.84, h: 0.235 },
    ],
    vertical_3: [
      { x: 0.04, y: 0.04, w: 0.92, h: 0.285 },
      { x: 0.04, y: 0.355, w: 0.92, h: 0.285 },
      { x: 0.04, y: 0.67, w: 0.92, h: 0.29 },
    ],
    splash_1: [
      { x: 0.04, y: 0.04, w: 0.92, h: 0.92 },
    ],
  };

  function getTemplateRects(templateName, gutterPx, cw, ch) {
    const g = Math.max(0, Number.isFinite(Number(gutterPx)) ? Number(gutterPx) : 36);
    const width = Number(cw) || CANVAS_W;
    const height = Number(ch) || CANVAS_H;
    const gx = clamp(g / width, 0, 0.18);
    const gy = clamp(g / height, 0, 0.18);
    const mx = 0.04;
    const my = 0.04;
    const uw = 1 - mx * 2; // 0.92
    const uh = 1 - my * 2; // 0.92

    if (templateName === "action_3x2") {
      const w = (uw - 2 * gx) / 3;
      const h = (uh - gy) / 2;
      return [
        { x: mx, y: my, w, h },
        { x: mx + w + gx, y: my, w, h },
        { x: mx + (w + gx) * 2, y: my, w, h },
        { x: mx, y: my + h + gy, w, h },
        { x: mx + w + gx, y: my + h + gy, w, h },
        { x: mx + (w + gx) * 2, y: my + h + gy, w, h },
      ];
    }

    if (templateName === "manga_asymmetric") {
      const remH = uh - 2 * gy;
      const h1 = remH * (30 / 88);
      const h2 = remH * (30 / 88);
      const h3 = remH * (28 / 88);
      const remW = uw - gx;
      const r1w0 = remW * (56 / 90);
      const r1w1 = remW * (34 / 90);
      const r2w0 = remW * (36 / 90);
      const r2w1 = remW * (54 / 90);
      const y2 = my + h1 + gy;
      const y3 = y2 + h2 + gy;
      return [
        { x: mx, y: my, w: r1w0, h: h1 },
        { x: mx + r1w0 + gx, y: my, w: r1w1, h: h1 },
        { x: mx, y: y2, w: r2w0, h: h2 },
        { x: mx + r2w0 + gx, y: y2, w: r2w1, h: h2 },
        { x: mx, y: y3, w: uw, h: h3 },
      ];
    }

    if (templateName === "webtoon_vertical") {
      const wMx = 0.08;
      const wMy = 0.03;
      const wUw = 0.84;
      const wUh = 0.94;
      const remH = Math.max(0.2, wUh - 3 * gy);
      const h0 = remH * (215 / 880);
      const h1 = remH * (215 / 880);
      const h2 = remH * (215 / 880);
      const h3 = remH * (235 / 880);
      const y1 = wMy + h0 + gy;
      const y2 = y1 + h1 + gy;
      const y3 = y2 + h2 + gy;
      return [
        { x: wMx, y: wMy, w: wUw, h: h0 },
        { x: wMx, y: y1, w: wUw, h: h1 },
        { x: wMx, y: y2, w: wUw, h: h2 },
        { x: wMx, y: y3, w: wUw, h: h3 },
      ];
    }

    if (templateName === "vertical_3") {
      const h = (uh - 2 * gy) / 3;
      return [
        { x: mx, y: my, w: uw, h },
        { x: mx, y: my + h + gy, w: uw, h },
        { x: mx, y: my + (h + gy) * 2, w: uw, h },
      ];
    }

    if (templateName === "splash_1") {
      return [{ x: mx, y: my, w: uw, h: uh }];
    }

    // Default: grid_2x2
    const w = (uw - gx) / 2;
    const h = (uh - gy) / 2;
    return [
      { x: mx, y: my, w, h },
      { x: mx + w + gx, y: my, w, h },
      { x: mx, y: my + h + gy, w, h },
      { x: mx + w + gx, y: my + h + gy, w, h },
    ];
  }

  const state = {
    project: null,
    currentPageNumber: 1,
    activeSlotIndex: 0,
    selectedBubbleId: null,
    viewZoom: "fit",
    aimingTail: false,
    dirty: false,
    drag: null,
    fetchingProject: false,
  };

  function clamp(val, min, max) {
    return Math.max(min, Math.min(max, val));
  }

  function escapeHtml(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function findProjectInGlobals() {
    if (window.ComicForge && typeof window.ComicForge.getProject === "function") {
      const cfProj = window.ComicForge.getProject();
      if (cfProj && typeof cfProj === "object") {
        return cfProj;
      }
    }
    if (window.currentProject && typeof window.currentProject === "object") {
      return window.currentProject;
    }
    if (window.studioState && typeof window.studioState === "object") {
      if (window.studioState.project && typeof window.studioState.project === "object") {
        return window.studioState.project;
      }
      if (window.studioState.currentProject && typeof window.studioState.currentProject === "object") {
        return window.studioState.currentProject;
      }
    }
    if (window.appState && window.appState.project && typeof window.appState.project === "object") {
      return window.appState.project;
    }
    return null;
  }

  async function ensureProjectLoaded() {
    const found = findProjectInGlobals();
    if (found) {
      state.project = found;
      return state.project;
    }
    if (state.project) return state.project;
    if (state.fetchingProject) return null;

    state.fetchingProject = true;
    try {
      const listRes = await fetch("/api/projects");
      if (!listRes.ok) return null;
      const listData = await listRes.json();
      const items = Array.isArray(listData)
        ? listData
        : Array.isArray(listData?.projects)
        ? listData.projects
        : [];
      if (!items.length) return null;

      const first = items[0];
      const pid = typeof first === "string" ? first : first.id || first.project_id || first.slug;
      if (!pid) return null;

      const detailRes = await fetch(`/api/projects/${encodeURIComponent(pid)}`);
      if (!detailRes.ok) return null;
      const detail = await detailRes.json();
      if (detail && typeof detail === "object") {
        state.project = detail;
        if (!window.currentProject) window.currentProject = detail;
        renderAll();
      }
      return state.project;
    } catch (_) {
      return null;
    } finally {
      state.fetchingProject = false;
    }
  }

  function getActiveProject() {
    const found = findProjectInGlobals();
    if (found) {
      state.project = found;
    } else if (!state.project) {
      ensureProjectLoaded();
    }
    return state.project;
  }

  function getProjectId(project) {
    return project?.id || project?.project_id || project?.slug || "";
  }

  function getPanelsList(project) {
    if (!project) return [];
    if (Array.isArray(project.panels) && project.panels.length) return project.panels;
    const collected = [];
    if (Array.isArray(project.pages)) {
      for (const pg of project.pages) {
        if (Array.isArray(pg.panels)) {
          for (const p of pg.panels) collected.push(p);
        }
      }
    }
    if (Array.isArray(project.scenes)) {
      for (const sc of project.scenes) {
        if (Array.isArray(sc.panels)) {
          for (const p of sc.panels) collected.push(p);
        }
      }
    }
    return collected;
  }

  function resolvePanelImage(panel, allowCandidateFallback) {
    if (!panel) return null;
    const candidates = [
      panel.approved_image_path,
      panel.approved_image_url,
      panel.image_path,
      panel.image_url,
    ];
    if (allowCandidateFallback) {
      if (Array.isArray(panel.candidates) && panel.candidates.length) {
        const last = panel.candidates[panel.candidates.length - 1];
        if (typeof last === "string") candidates.push(last);
        else if (last && typeof last === "object") {
          candidates.push(last.image_path, last.image_url, last.url, last.path);
        }
      }
      candidates.push(panel.latest_candidate_path, panel.preview_url);
    }
    for (const raw of candidates) {
      if (!raw || typeof raw !== "string") continue;
      const trimmed = raw.trim();
      if (!trimmed) continue;
      if (trimmed.startsWith("http://") || trimmed.startsWith("https://") || trimmed.startsWith("/")) {
        return trimmed;
      }
      return "/" + trimmed.replace(/^\/+/, "");
    }
    return null;
  }

  function ensurePage(project, pageNum) {
    if (!project) return null;
    if (!Array.isArray(project.pages)) project.pages = [];
    let page = project.pages.find((p) => Number(p.page_number) === Number(pageNum));
    if (!page) {
      page = {
        page_number: Number(pageNum) || 1,
        layout_template: "grid_2x2",
        canvas_width: CANVAS_W,
        canvas_height: CANVAS_H,
        gutter_width: 36,
        border_thickness: 8,
        background_color: "#ffffff",
        border_color: "#09090b",
        slots: [],
        bubbles: [],
      };
      project.pages.push(page);
      project.pages.sort((a, b) => Number(a.page_number) - Number(b.page_number));
    }
    page.layout_template = page.layout_template || "grid_2x2";
    page.canvas_width = Number(page.canvas_width) || CANVAS_W;
    page.canvas_height = Number(page.canvas_height) || CANVAS_H;
    page.gutter_width = Number.isFinite(Number(page.gutter_width)) ? Number(page.gutter_width) : 36;
    page.border_thickness = Number.isFinite(Number(page.border_thickness)) ? Number(page.border_thickness) : 8;
    page.background_color = page.background_color || "#ffffff";
    page.border_color = page.border_color || "#09090b";
    if (!Array.isArray(page.slots)) page.slots = [];
    if (!Array.isArray(page.bubbles)) page.bubbles = [];
    return page;
  }

  function autoPopulateEmptySlots(project, page) {
    const rects = getTemplateRects(page.layout_template, page.gutter_width, page.canvas_width, page.canvas_height);
    const panels = getPanelsList(project);
    const hasAnyPanelAssigned = page.slots.some((s) => Boolean(s.panel_id || s.image_path));
    if (hasAnyPanelAssigned || !panels.length) return;

    const pagePanels = panels.filter((p) => {
      const pNum = p.page_number ?? p.page;
      return pNum === undefined || Number(pNum) === Number(page.page_number);
    });
    const sourcePanels = pagePanels.length ? pagePanels : panels;

    const nextSlots = [];
    for (let i = 0; i < rects.length; i++) {
      const existing = page.slots.find((s) => Number(s.slot_index) === i);
      const panel = sourcePanels[i] || null;
      nextSlots.push({
        slot_index: i,
        panel_id: existing?.panel_id ?? (panel ? (panel.id || panel.panel_id || null) : null),
        image_path: existing?.image_path ?? null,
        zoom: Number(existing?.zoom ?? 1.0) || 1.0,
        pan_x: Number(existing?.pan_x ?? 0) || 0,
        pan_y: Number(existing?.pan_y ?? 0) || 0,
      });
    }
    page.slots = nextSlots;
  }

  function computeScale() {
    const viewport = document.getElementById("pl-stage-viewport");
    const page = getActiveProject() ? ensurePage(getActiveProject(), state.currentPageNumber) : null;
    const cw = page?.canvas_width || CANVAS_W;
    const ch = page?.canvas_height || CANVAS_H;

    if (state.viewZoom !== "fit") {
      const num = parseFloat(state.viewZoom);
      if (Number.isFinite(num) && num > 0) return { scale: num, cw, ch };
    }
    const availW = viewport ? Math.max(240, viewport.clientWidth - 48) : 520;
    const availH = viewport ? Math.max(320, viewport.clientHeight - 48) : 640;
    const fitScale = Math.min(availW / cw, availH / ch, 0.24);
    return { scale: Math.max(0.10, fitScale), cw, ch };
  }

  function hasActiveTail(b) {
    const btype = (b.bubble_type || "speech").toLowerCase();
    return (
      btype !== "narration" &&
      b.tail_x !== null &&
      b.tail_x !== undefined &&
      b.tail_y !== null &&
      b.tail_y !== undefined &&
      Number.isFinite(Number(b.tail_x)) &&
      Number.isFinite(Number(b.tail_y))
    );
  }

  function getBubbleBoxRect(b, w, h) {
    const bx = ((Number(b.x) || 50) / 100) * w;
    const by = ((Number(b.y) || 20) / 100) * h;
    const btype = (b.bubble_type || "speech").toLowerCase();
    const minW = w > 1000 ? 180 : 44;
    const minH = btype === "narration" ? (w > 1000 ? 64 : 18) : (w > 1000 ? 110 : 30);
    const defaultW = btype === "narration" ? 34 : 28;
    const defaultH = btype === "narration" ? 7.5 : 13.5;
    const bw = Math.max(minW, ((Number(b.width) || defaultW) / 100) * w);
    const bh = Math.max(minH, ((Number(b.height) || defaultH) / 100) * h);
    return {
      bx,
      by,
      bw,
      bh,
      left: bx - bw / 2,
      top: by - bh / 2,
      right: bx + bw / 2,
      bottom: by + bh / 2,
      rx: bw / 2,
      ry: bh / 2,
    };
  }

  function getEffectiveTailTip(b, w, h) {
    const { bx, by, rx, ry } = getBubbleBoxRect(b, w, h);
    let tx = (Number(b.tail_x) / 100) * w;
    let ty = (Number(b.tail_y) / 100) * h;
    let dx = tx - bx;
    let dy = ty - by;
    if (Math.hypot(dx, dy) < 1e-2) {
      dx = 0;
      dy = ry * 1.42;
    }
    const theta = Math.atan2(dy / Math.max(1, ry), dx / Math.max(1, rx));
    const normD = Math.hypot(dx / Math.max(1, rx), dy / Math.max(1, ry));
    if (normD < 1.24) {
      tx = bx + rx * 1.24 * Math.cos(theta);
      ty = by + ry * 1.24 * Math.sin(theta);
    }
    return { tx, ty, theta };
  }

  function getBubbleBoxSizeFactor(bubble, page) {
    const btype = (bubble?.bubble_type || "speech").toLowerCase();
    if (btype === "narration") return 1.0;
    const cw = Number(page?.canvas_width) || CANVAS_W;
    const ch = Number(page?.canvas_height) || CANVAS_H;
    const aspect = ch / Math.max(1, cw);
    const wPct = Math.max(10, Number(bubble?.width) || 28);
    const hPct = Math.max(5, Number(bubble?.height) || 13.5);
    const rawMetric = Math.min((wPct / 100) * 0.105, (hPct / 100) * aspect * 0.185);
    const baselineMetric = 0.28 * 0.105; // Standard 28% x 13.5% speech/thought bubble = 1.00x
    return Math.max(0.35, rawMetric / baselineMetric);
  }

  function getEffectiveBubbleFontScale(bubble, page) {
    const mult = clamp(Number(bubble?.font_scale ?? 1.0) || 1.0, 0.2, 4.0);
    const boxFactor = getBubbleBoxSizeFactor(bubble, page);
    return Number(clamp(mult * boxFactor, 0.4, 3.5).toFixed(2));
  }

  function computeUnclampedFontPx(bubble, boxPxW, boxPxH, dispW) {
    const baseScale = clamp(Number(bubble?.font_scale ?? 1.0) || 1.0, 0.2, 4.0);
    const btype = (bubble?.bubble_type || "speech").toLowerCase();
    if (btype === "narration") {
      return clamp(dispW * 0.0215 * baseScale, 10, 28);
    }
    let fontPx = Math.max(8.5, Math.min(boxPxW * 0.105, boxPxH * 0.185) * baseScale);
    if (btype === "shout") {
      fontPx *= 1.08;
    }
    return fontPx;
  }

  function fontSizeToEffectiveScale(bubble, page, actualFontPx, dispW) {
    const btype = (bubble?.bubble_type || "speech").toLowerCase();
    if (btype === "narration") {
      return Number(clamp(actualFontPx / Math.max(1, dispW * 0.0215), 0.4, 3.5).toFixed(2));
    }
    const shoutMult = btype === "shout" ? 1.08 : 1.0;
    const baselineOneX = Math.max(1, dispW * 0.28 * 0.105 * shoutMult);
    return Number(clamp(actualFontPx / baselineOneX, 0.4, 3.5).toFixed(2));
  }

  function syncFontScaleSliderUI(bubble, page, capInfo) {
    const scaleEl = document.getElementById("pl-bubble-fontscale");
    const scaleValEl = document.getElementById("pl-bubble-fontscale-val");
    if (!bubble) return;

    const maxAllowed =
      capInfo && Number.isFinite(capInfo.maxEffScale)
        ? capInfo.maxEffScale
        : Number.isFinite(bubble._maxFitEffScale)
        ? bubble._maxFitEffScale
        : null;

    let effScale = getEffectiveBubbleFontScale(bubble, page);
    const hitCap = Boolean(
      (capInfo && capInfo.hitCap) || (maxAllowed !== null && effScale >= maxAllowed - 0.005)
    );
    if (maxAllowed !== null && effScale > maxAllowed) {
      effScale = maxAllowed;
    }

    if (scaleEl) {
      scaleEl.min = "0.4";
      scaleEl.max = "3.5";
      scaleEl.value = String(effScale);
      scaleEl.title = hitCap
        ? `Max text size for current bubble space (${effScale.toFixed(2)}x) — enlarge bubble to scale text higher`
        : "";
    }
    if (scaleValEl) {
      scaleValEl.textContent = hitCap ? `${effScale.toFixed(2)}x (MAX)` : `${effScale.toFixed(2)}x`;
      scaleValEl.title = hitCap
        ? "No more room inside bubble — drag the corner handle to enlarge the bubble first"
        : "";
    }
  }

  function computeInitialFontSize(bubble, boxPxW, boxPxH, dispW) {
    const baseScale = clamp(Number(bubble.font_scale ?? 1.0) || 1.0, 0.2, 4.0);
    const btype = (bubble.bubble_type || "speech").toLowerCase();
    const text = String(bubble.text ?? "").trim();

    if (btype === "narration") {
      // Crisp, uniform comic caption size based on page display width & font_scale
      // (box height will auto-snug around the wrapped lines so there is zero empty space)
      return Number(clamp(dispW * 0.0215 * baseScale, 10, 28).toFixed(1));
    }

    let fontPx = Math.max(10.5, Math.min(boxPxW * 0.105, boxPxH * 0.185) * baseScale);
    if (btype === "shout") {
      fontPx *= 1.08;
    }

    if (text.length > 0 && boxPxW > 24 && boxPxH > 18) {
      const padX = Math.max(10, boxPxW * (btype === "shout" ? 0.20 : 0.16));
      const padY = Math.max(8, boxPxH * (btype === "shout" ? 0.22 : 0.17));
      const usableW = Math.max(16, boxPxW - padX * 2);
      const usableH = Math.max(14, boxPxH - padY * 2);
      const avgCharW = fontPx * 0.53;
      const charsPerLine = Math.max(5, Math.floor(usableW / avgCharW));
      const words = text.split(/\s+/);
      let lines = 1;
      let lineLen = 0;
      for (let i = 0; i < words.length; i++) {
        const wLen = words[i].length;
        if (lineLen > 0 && lineLen + 1 + wLen > charsPerLine) {
          lines++;
          lineLen = wLen;
        } else {
          lineLen += (lineLen > 0 ? 1 : 0) + wLen;
        }
      }
      const lineHeightPx = fontPx * 1.16;
      const neededH = lines * lineHeightPx;
      if (neededH > usableH) {
        const shrinkRatio = clamp(usableH / neededH, 0.52, 1.0);
        fontPx = Math.max(9, fontPx * shrinkRatio);
      }
    }

    return Number(fontPx.toFixed(1));
  }

  function buildNarrationSvgPath(left, top, right, bottom) {
    return `M ${left.toFixed(1)} ${top.toFixed(1)} L ${right.toFixed(1)} ${top.toFixed(1)} L ${right.toFixed(1)} ${bottom.toFixed(1)} L ${left.toFixed(1)} ${bottom.toFixed(1)} Z`;
  }

  function buildBubbleSvgPath(b, cw, ch) {
    const { bx, by, bw, bh, left, top, right, bottom, rx, ry } = getBubbleBoxRect(b, cw, ch);
    const btype = (b.bubble_type || "speech").toLowerCase();
    const withTail = hasActiveTail(b);

    if (btype === "narration") {
      return buildNarrationSvgPath(left, top, right, bottom);
    }

    if (btype === "shout") {
      const spikes = 16;
      const pts = [];
      for (let i = 0; i < spikes * 2; i++) {
        const ang = (i * Math.PI) / spikes;
        const factor = i % 2 === 0 ? 1.10 : 0.86;
        const px = bx + Math.cos(ang) * rx * factor;
        const py = by + Math.sin(ang) * ry * factor;
        pts.push(`${i === 0 ? "M" : "L"} ${px.toFixed(1)} ${py.toFixed(1)}`);
      }
      if (withTail) {
        // Optional sharp shout pointer
        const { tx, ty, theta } = getEffectiveTailTip(b, cw, ch);
        const ax = bx + Math.cos(theta) * rx * 0.88;
        const ay = by + Math.sin(theta) * ry * 0.88;
        const px = -Math.sin(theta) * Math.min(rx, ry) * 0.14;
        const py = Math.cos(theta) * Math.min(rx, ry) * 0.14;
        return (
          pts.join(" ") +
          " Z " +
          `M ${(ax + px).toFixed(1)} ${(ay + py).toFixed(1)} L ${tx.toFixed(1)} ${ty.toFixed(1)} L ${(ax - px).toFixed(1)} ${(ay - py).toFixed(1)} Z`
        );
      }
      return pts.join(" ") + " Z";
    }

    if (btype === "thought") {
      // Fluffy scalloped comic thought cloud (single continuous closed outer contour)
      const lobes = 14;
      const cloudPts = [];
      for (let i = 0; i < lobes; i++) {
        const a1 = (2 * Math.PI * i) / lobes;
        const a2 = (2 * Math.PI * (i + 1)) / lobes;
        const x1 = bx + rx * 0.90 * Math.cos(a1);
        const y1 = by + ry * 0.90 * Math.sin(a1);
        const x2 = bx + rx * 0.90 * Math.cos(a2);
        const y2 = by + ry * 0.90 * Math.sin(a2);
        const chord = Math.hypot(x2 - x1, y2 - y1);
        const lobeR = Math.max(10, chord * 0.60);
        if (i === 0) {
          cloudPts.push(`M ${x1.toFixed(1)} ${y1.toFixed(1)}`);
        }
        cloudPts.push(`A ${lobeR.toFixed(1)} ${lobeR.toFixed(1)} 0 0 1 ${x2.toFixed(1)} ${y2.toFixed(1)}`);
      }
      cloudPts.push("Z");
      let d = cloudPts.join(" ");

      if (withTail) {
        const { tx, ty, theta } = getEffectiveTailTip(b, cw, ch);
        const rimX = bx + rx * 1.05 * Math.cos(theta);
        const rimY = by + ry * 1.05 * Math.sin(theta);
        const baseR = Math.max(13, Math.min(rx, ry) * 0.115);
        const trail = [
          [0.36, 1.0],
          [0.70, 0.72],
          [1.0, 0.48],
        ];
        for (let i = 0; i < trail.length; i++) {
          const frac = trail[i][0];
          const sc = trail[i][1];
          const px = rimX + (tx - rimX) * frac;
          const py = rimY + (ty - rimY) * frac;
          const pr = baseR * sc;
          d +=
            ` M ${(px + pr).toFixed(1)} ${py.toFixed(1)}` +
            ` A ${pr.toFixed(1)} ${pr.toFixed(1)} 0 1 1 ${(px - pr).toFixed(1)} ${py.toFixed(1)}` +
            ` A ${pr.toFixed(1)} ${pr.toFixed(1)} 0 1 1 ${(px + pr).toFixed(1)} ${py.toFixed(1)} Z`;
        }
      }
      return d;
    }

    // Classic comic speech balloon: single continuous closed perimeter with seamless curved tail
    if (!withTail) {
      return (
        `M ${(bx + rx).toFixed(1)} ${by.toFixed(1)} ` +
        `A ${rx.toFixed(1)} ${ry.toFixed(1)} 0 1 1 ${(bx - rx).toFixed(1)} ${by.toFixed(1)} ` +
        `A ${rx.toFixed(1)} ${ry.toFixed(1)} 0 1 1 ${(bx + rx).toFixed(1)} ${by.toFixed(1)} Z`
      );
    }

    const { tx, ty, theta } = getEffectiveTailTip(b, cw, ch);
    const desiredHalfBase = Math.max(22, Math.min(rx, ry) * 0.165);
    const tangentSpeed = Math.hypot(rx * Math.sin(theta), ry * Math.cos(theta)) || 1;
    const dTheta = clamp(desiredHalfBase / tangentSpeed, 0.08, 0.24);

    const t1 = theta - dTheta;
    const t2 = theta + dTheta;
    const tMid = theta + Math.PI;

    const x1 = bx + rx * Math.cos(t1);
    const y1 = by + ry * Math.sin(t1);
    const x2 = bx + rx * Math.cos(t2);
    const y2 = by + ry * Math.sin(t2);
    const xMid = bx + rx * Math.cos(tMid);
    const yMid = by + ry * Math.sin(tMid);

    // Subtle inward comic taper on the two pointer sides
    const anchorX = bx + rx * Math.cos(theta);
    const anchorY = by + ry * Math.sin(theta);
    const c1x = (x1 + tx) * 0.5 + (anchorX - x1) * 0.16;
    const c1y = (y1 + ty) * 0.5 + (anchorY - y1) * 0.16;
    const c2x = (x2 + tx) * 0.5 + (anchorX - x2) * 0.16;
    const c2y = (y2 + ty) * 0.5 + (anchorY - y2) * 0.16;

    return (
      `M ${x2.toFixed(1)} ${y2.toFixed(1)} ` +
      `A ${rx.toFixed(1)} ${ry.toFixed(1)} 0 0 1 ${xMid.toFixed(1)} ${yMid.toFixed(1)} ` +
      `A ${rx.toFixed(1)} ${ry.toFixed(1)} 0 0 1 ${x1.toFixed(1)} ${y1.toFixed(1)} ` +
      `Q ${c1x.toFixed(1)} ${c1y.toFixed(1)} ${tx.toFixed(1)} ${ty.toFixed(1)} ` +
      `Q ${c2x.toFixed(1)} ${c2y.toFixed(1)} ${x2.toFixed(1)} ${y2.toFixed(1)} Z`
    );
  }

  function syncPostRenderTypographyAndNarrationFit(page, dispW, dispH, cw, ch) {
    const bubblesDom = document.getElementById("pl-bubbles-dom");
    const bubblesSvg = document.getElementById("pl-bubbles-svg");
    if (!bubblesDom || !bubblesSvg || dispH <= 0) return;

    const nodes = bubblesDom.querySelectorAll("[data-pl-bubble]");
    nodes.forEach((node) => {
      const bid = node.dataset.plBubble;
      const b = page.bubbles.find((item) => item.id === bid);
      const span = node.querySelector(".pl-bubble-text");
      if (!b || !span) return;

      const btype = (b.bubble_type || "speech").toLowerCase();
      if (btype === "narration") {
        // Measure the exact wrapped text height and snap the narration box tightly around it
        const bw = node.offsetWidth || parseFloat(node.style.width) || 120;
        const padY = Math.max(6, Math.round(dispW * 0.013));
        const textH = Math.ceil(span.scrollHeight || span.getBoundingClientRect().height || 18);
        const snugBh = Math.max(22, textH + padY * 2);

        const by = ((Number(b.y) || 20) / 100) * dispH;
        const snugTop = by - snugBh / 2;
        node.style.height = `${snugBh.toFixed(1)}px`;
        node.style.top = `${snugTop.toFixed(1)}px`;

        // Keep model percentage height & SVG yellow caption rectangle in exact sync
        const newHeightPct = Number(clamp((snugBh / dispH) * 100, 3.2, 65).toFixed(2));
        b.height = newHeightPct;

        const svgPath = bubblesSvg.querySelector(`[data-svg-bubble="${CSS.escape(bid)}"]`);
        if (svgPath) {
          const { left, top, right, bottom } = getBubbleBoxRect(b, cw, ch);
          svgPath.setAttribute("d", buildNarrationSvgPath(left, top, right, bottom));
        }
      } else {
        // Ensure dialogue inside speech/thought/shout ovals never overflows vertically or horizontally
        const padY = parseFloat(node.style.paddingTop || "8") * 2;
        const padX = parseFloat(node.style.paddingLeft || "10") * 2;
        const boxW = node.clientWidth || parseFloat(node.style.width) || 80;
        const boxH = node.clientHeight || parseFloat(node.style.height) || 40;
        const maxTextH = Math.max(14, boxH - padY);
        const maxTextW = Math.max(16, boxW - padX);

        // Start from the requested unclamped font size so our DOM measurement finds the exact physical ceiling
        const requestedPx = Number(computeUnclampedFontPx(b, boxW, boxH, dispW).toFixed(2));
        let curSize = requestedPx;
        span.style.fontSize = `${curSize}px`;

        let guard = 0;
        while (
          (span.scrollHeight > maxTextH + 1 || span.scrollWidth > maxTextW + 1) &&
          curSize > 8.5 &&
          guard < 28
        ) {
          curSize = Number(Math.max(8.5, curSize * 0.955).toFixed(2));
          span.style.fontSize = `${curSize}px`;
          guard++;
        }

        const wasCapped = curSize < requestedPx - 0.2;
        if (wasCapped) {
          const fittedEffScale = fontSizeToEffectiveScale(b, page, curSize, dispW);
          const boxFactor = getBubbleBoxSizeFactor(b, page);
          b._maxFitEffScale = fittedEffScale;
          b.font_scale = Number(clamp(fittedEffScale / boxFactor, 0.2, 4.0).toFixed(3));
          if (b.id === state.selectedBubbleId) {
            syncFontScaleSliderUI(b, page, { maxEffScale: fittedEffScale, hitCap: true });
          }
        } else {
          b._maxFitEffScale = null;
          if (b.id === state.selectedBubbleId && state.drag?.mode !== "resize") {
            syncFontScaleSliderUI(b, page, { maxEffScale: null, hitCap: false });
          }
        }
      }
    });
  }

  function renderPagePills(project) {
    const container = document.getElementById("pl-page-pills");
    if (!container) return;
    const pages = Array.isArray(project?.pages) && project.pages.length
      ? project.pages
      : [{ page_number: 1 }];
    container.innerHTML = pages
      .map((pg) => {
        const num = Number(pg.page_number);
        const active = num === Number(state.currentPageNumber);
        const cls = active
          ? "bg-amber-500 text-zinc-950 border-amber-400 font-bold"
          : "bg-zinc-950 text-zinc-300 border-zinc-800 hover:border-zinc-700";
        return `<button type="button" data-pl-page="${num}" class="px-2.5 py-1 rounded-lg border text-xs transition ${cls}">P${num}</button>`;
      })
      .join("");
  }

  function renderCanvas(project, page) {
    const pageCanvas = document.getElementById("pl-page-canvas");
    const slotsLayer = document.getElementById("pl-slots-layer");
    const bubblesSvg = document.getElementById("pl-bubbles-svg");
    const bubblesDom = document.getElementById("pl-bubbles-dom");
    if (!pageCanvas || !slotsLayer || !bubblesSvg || !bubblesDom) return;

    const { scale, cw, ch } = computeScale();
    const dispW = Math.round(cw * scale);
    const dispH = Math.round(ch * scale);

    pageCanvas.style.position = "relative";
    pageCanvas.style.width = `${dispW}px`;
    pageCanvas.style.height = `${dispH}px`;
    pageCanvas.style.backgroundColor = page.background_color || "#ffffff";
    pageCanvas.style.cursor = state.aimingTail ? "crosshair" : "";

    slotsLayer.style.position = "absolute";
    slotsLayer.style.inset = "0";
    slotsLayer.style.width = "100%";
    slotsLayer.style.height = "100%";

    bubblesSvg.style.position = "absolute";
    bubblesSvg.style.inset = "0";
    bubblesSvg.style.width = "100%";
    bubblesSvg.style.height = "100%";
    bubblesSvg.style.pointerEvents = "none";

    bubblesDom.style.position = "absolute";
    bubblesDom.style.inset = "0";
    bubblesDom.style.width = "100%";
    bubblesDom.style.height = "100%";
    bubblesDom.style.pointerEvents = "none";

    const resBadge = document.getElementById("pl-resolution-badge");
    if (resBadge) resBadge.textContent = `${cw} \u00d7 ${ch} px \u2022 300 DPI`;

    const gutterVal = document.getElementById("pl-gutter-val");
    const gutterSlider = document.getElementById("pl-gutter-slider");
    if (gutterVal) gutterVal.textContent = `${page.gutter_width}px`;
    if (gutterSlider) gutterSlider.value = String(page.gutter_width);

    const borderVal = document.getElementById("pl-border-val");
    const borderSlider = document.getElementById("pl-border-slider");
    if (borderVal) borderVal.textContent = `${page.border_thickness}px`;
    if (borderSlider) borderSlider.value = String(page.border_thickness);

    const tplSelect = document.getElementById("pl-template-select");
    if (tplSelect && TEMPLATES[page.layout_template]) {
      tplSelect.value = page.layout_template;
    }

    const panels = getPanelsList(project);
    const allowFallback = Boolean(document.getElementById("pl-show-unapproved-toggle")?.checked ?? true);
    const rects = getTemplateRects(page.layout_template, page.gutter_width, page.canvas_width, page.canvas_height);
    const borderPx = Math.max(0, Math.round((page.border_thickness || 0) * scale));
    const borderColor = page.border_color || "#09090b";

    slotsLayer.innerHTML = rects
      .map((r, idx) => {
        const slot = page.slots.find((s) => Number(s.slot_index) === idx) || {
          slot_index: idx,
          panel_id: null,
          image_path: null,
          zoom: 1.0,
          pan_x: 0,
          pan_y: 0,
        };
        const matchedPanel = slot.panel_id
          ? panels.find((p) => (p.id || p.panel_id) === slot.panel_id)
          : null;
        const imgSrc = slot.image_path || resolvePanelImage(matchedPanel, allowFallback);
        const isSelected = idx === Number(state.activeSlotIndex);
        const zoom = clamp(Number(slot.zoom) || 1.0, 0.5, 4.0);
        const panX = clamp(Number(slot.pan_x) || 0, -100, 100);
        const panY = clamp(Number(slot.pan_y) || 0, -100, 100);

        const leftPct = r.x * 100;
        const topPct = r.y * 100;
        const widthPct = r.w * 100;
        const heightPct = r.h * 100;

        const ringCls = isSelected
          ? "ring-2 ring-amber-400 z-[2]"
          : "hover:ring-1 hover:ring-amber-300/60";

        const labelText = matchedPanel?.label || matchedPanel?.title || `Slot #${idx + 1}`;
        const artHtml = imgSrc
          ? `<img src="${escapeHtml(imgSrc)}" alt="${escapeHtml(labelText)}" draggable="false"
               style="width:100%;height:100%;object-fit:cover;transform:translate(${panX * 0.35}%,${panY * 0.35}%) scale(${zoom});transform-origin:center center;pointer-events:none;" />`
          : `<div class="w-full h-full flex flex-col items-center justify-center bg-zinc-900/75 text-zinc-400 text-[11px] p-2 text-center">
               <span class="font-mono font-bold text-amber-300/90">Slot #${idx + 1}</span>
               <span class="text-[10px] text-zinc-500 mt-0.5">Select a panel on the right</span>
             </div>`;

        return `
          <div data-pl-slot="${idx}"
               style="position:absolute;left:${leftPct}%;top:${topPct}%;width:${widthPct}%;height:${heightPct}%;border:${borderPx}px solid ${escapeHtml(borderColor)};overflow:hidden;cursor:${state.aimingTail ? "crosshair" : "pointer"};"
               class="${ringCls} transition-shadow">
            ${artHtml}
            <span class="pointer-events-none absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded bg-zinc-950/80 text-[10px] font-mono text-zinc-200 border border-zinc-700/70">
              #${idx + 1}${matchedPanel ? ` \u2022 ${escapeHtml(labelText)}` : ""}
            </span>
          </div>
        `;
      })
      .join("");

    bubblesSvg.setAttribute("viewBox", `0 0 ${cw} ${ch}`);
    bubblesSvg.innerHTML = page.bubbles
      .map((b) => {
        const isSel = b.id === state.selectedBubbleId;
        const btype = (b.bubble_type || "speech").toLowerCase();
        const fill = btype === "narration" ? "#fef08a" : btype === "shout" ? "#fffbeb" : "#ffffff";
        const stroke = isSel ? "#f59e0b" : "#18181b";
        const strokeW = isSel ? 12 : 9;
        const d = buildBubbleSvgPath(b, cw, ch);
        return `<path data-svg-bubble="${escapeHtml(b.id)}" d="${d}" fill="${fill}" fill-opacity="0.98" stroke="${stroke}" stroke-width="${strokeW}" stroke-linejoin="round" stroke-linecap="round" />`;
      })
      .join("");

    // Render draggable tail-tip handle ONLY on the currently selected bubble so unselected bubbles look print-clean
    const tailHandlesHtml = page.bubbles
      .filter((b) => b.id === state.selectedBubbleId && hasActiveTail(b))
      .map((b) => {
        const isSel = true;
        const { tx, ty } = getEffectiveTailTip(b, dispW, dispH);
        const size = 16;
        const half = size / 2;
        const bg = isSel ? "#f59e0b" : "rgba(245, 158, 11, 0.78)";
        const innerDot = isSel
          ? `<span style="width:6px;height:6px;border-radius:9999px;background:#ffffff;display:block;pointer-events:none;"></span>`
          : "";
        return `
          <div data-pl-tail-handle="${escapeHtml(b.id)}"
               title="Drag arrow tip to point toward character"
               style="position:absolute;left:${(tx - half).toFixed(1)}px;top:${(ty - half).toFixed(1)}px;width:${size}px;height:${size}px;border-radius:9999px;background:${bg};border:2px solid #18181b;box-shadow:0 1px 5px rgba(0,0,0,0.65);display:flex;align-items:center;justify-content:center;pointer-events:auto;cursor:grab;user-select:none;touch-action:none;z-index:${isSel ? 10 : 7};">
            ${innerDot}
          </div>
        `;
      })
      .join("");

    bubblesDom.innerHTML =
      page.bubbles
        .map((b) => {
          const { bw, bh, left, top } = getBubbleBoxRect(b, dispW, dispH);
          const btype = (b.bubble_type || "speech").toLowerCase();
          const isSel = b.id === state.selectedBubbleId;
          const fontSize = computeInitialFontSize(b, bw, bh, dispW);
          const fontClass = btype === "shout" ? "font-comic-burst uppercase" : "font-comic";
          const padX =
            btype === "narration"
              ? Math.max(8, Math.round(dispW * 0.017))
              : Math.max(10, Math.round(bw * (btype === "shout" ? 0.20 : 0.16)));
          const padY =
            btype === "narration"
              ? Math.max(6, Math.round(dispW * 0.013))
              : Math.max(7, Math.round(bh * (btype === "shout" ? 0.22 : 0.17)));

          const resizeTitle =
            btype === "narration"
              ? "Drag horizontally to adjust narration width (height fits text automatically)"
              : "Drag corner to resize bubble";

          const selBox = isSel
            ? `<div style="position:absolute;inset:0;border:2px dashed #f59e0b;pointer-events:none;user-select:none;"></div>
               <div data-pl-resize="${escapeHtml(b.id)}" title="${resizeTitle}"
                    style="position:absolute;right:-6px;bottom:-6px;width:14px;height:14px;background:#f59e0b;border:1.5px solid #18181b;border-radius:2px;pointer-events:auto;cursor:${btype === "narration" ? "ew-resize" : "nwse-resize"};user-select:none;touch-action:none;z-index:8;"></div>`
            : "";

          return `
            <div data-pl-bubble="${escapeHtml(b.id)}"
                 data-bubble-type="${escapeHtml(btype)}"
                 style="position:absolute;left:${left.toFixed(1)}px;top:${top.toFixed(1)}px;width:${bw.toFixed(1)}px;height:${bh.toFixed(1)}px;pointer-events:auto;cursor:${state.aimingTail ? "crosshair" : state.drag && state.drag.bubble?.id === b.id && state.drag.mode === "move" ? "grabbing" : "grab"};user-select:none;touch-action:none;display:flex;align-items:center;justify-content:center;text-align:center;box-sizing:border-box;overflow:visible;padding:${padY}px ${padX}px;">
              <span class="pl-bubble-text ${fontClass}"
                    style="display:block;width:100%;color:#18181b;font-size:${fontSize}px;line-height:${btype === "narration" ? "1.22" : "1.16"};word-break:break-word;overflow-wrap:break-word;pointer-events:none;user-select:none;">${escapeHtml(b.text || "")}</span>
              ${selBox}
            </div>
          `;
        })
        .join("") + tailHandlesHtml;

    // Immediately tighten narration boxes to their exact wrapped text height & clamp oval text
    syncPostRenderTypographyAndNarrationFit(page, dispW, dispH, cw, ch);
  }

  function renderSlotInspector(project, page) {
    const badge = document.getElementById("pl-active-slot-badge");
    const zoomInput = document.getElementById("pl-slot-zoom");
    const panxInput = document.getElementById("pl-slot-panx");
    const panyInput = document.getElementById("pl-slot-pany");
    const zoomVal = document.getElementById("pl-slot-zoom-val");
    const panxVal = document.getElementById("pl-slot-panx-val");
    const panyVal = document.getElementById("pl-slot-pany-val");
    const tray = document.getElementById("pl-approved-panels-tray");

    const idx = Number(state.activeSlotIndex) || 0;
    const slot = page.slots.find((s) => Number(s.slot_index) === idx) || {
      slot_index: idx,
      panel_id: null,
      image_path: null,
      zoom: 1.0,
      pan_x: 0,
      pan_y: 0,
    };

    const zoom = clamp(Number(slot.zoom) || 1.0, 0.5, 4.0);
    const panX = clamp(Number(slot.pan_x) || 0, -100, 100);
    const panY = clamp(Number(slot.pan_y) || 0, -100, 100);

    if (badge) badge.textContent = `Slot #${idx + 1}`;
    if (zoomInput) zoomInput.value = String(zoom);
    if (panxInput) panxInput.value = String(panX);
    if (panyInput) panyInput.value = String(panY);
    if (zoomVal) zoomVal.textContent = `${zoom.toFixed(2)}x`;
    if (panxVal) panxVal.textContent = `${Math.round(panX)}%`;
    if (panyVal) panyVal.textContent = `${Math.round(panY)}%`;

    if (!tray) return;
    const allowFallback = Boolean(document.getElementById("pl-show-unapproved-toggle")?.checked ?? true);
    const allPanels = getPanelsList(project);
    const filteredPanels = allowFallback
      ? allPanels
      : allPanels.filter((p) => Boolean(p.approved || p.approved_image_path || p.status === "approved"));

    if (!filteredPanels.length) {
      tray.innerHTML = `<div class="col-span-full text-xs text-zinc-500 py-3 text-center">No panels available yet.</div>`;
      return;
    }

    tray.innerHTML = filteredPanels
      .map((p, i) => {
        const pid = p.id || p.panel_id || `panel_${i}`;
        const src = resolvePanelImage(p, allowFallback);
        const isAssigned = slot.panel_id === pid;
        const borderCls = isAssigned
          ? "border-amber-400 ring-2 ring-amber-400/40"
          : "border-zinc-800 hover:border-zinc-600";
        const tag = p.label || p.title || `P${i + 1}`;
        return `
          <button type="button" data-pl-assign-panel="${escapeHtml(pid)}"
            class="group relative aspect-square rounded-xl overflow-hidden bg-zinc-950 border ${borderCls} transition text-left">
            ${src
              ? `<img src="${escapeHtml(src)}" alt="${escapeHtml(tag)}" class="w-full h-full object-cover" />`
              : `<div class="w-full h-full flex items-center justify-center text-[10px] text-zinc-500 p-1 text-center">${escapeHtml(tag)}</div>`
            }
            <span class="absolute bottom-0 inset-x-0 bg-zinc-950/85 px-1.5 py-0.5 text-[10px] font-mono text-zinc-200 truncate">
              ${escapeHtml(tag)}
            </span>
          </button>
        `;
      })
      .join("");
  }

  function updateAimButtonUI() {
    const aimBtn = document.getElementById("pl-aim-tail-btn");
    if (!aimBtn) return;
    if (state.aimingTail) {
      aimBtn.textContent = "\ud83c\udfaf Click Character on Page...";
      aimBtn.style.borderColor = "#f59e0b";
      aimBtn.style.color = "#fbbf24";
    } else {
      aimBtn.textContent = "\ud83c\udfaf Click Page to Aim Tail";
      aimBtn.style.borderColor = "";
      aimBtn.style.color = "";
    }
  }

  function renderBubbleEditor(page) {
    const emptyHint = document.getElementById("pl-bubble-empty-hint");
    const fields = document.getElementById("pl-bubble-editor-fields");
    const speakerEl = document.getElementById("pl-bubble-speaker");
    const textEl = document.getElementById("pl-bubble-text");
    const scaleEl = document.getElementById("pl-bubble-fontscale");
    const scaleValEl = document.getElementById("pl-bubble-fontscale-val");
    const hasTailEl = document.getElementById("pl-bubble-has-tail");
    const styleBtns = document.querySelectorAll("#pl-bubble-style-btns [data-pl-btype]");

    const bubble = page.bubbles.find((b) => b.id === state.selectedBubbleId) || null;
    if (!bubble) {
      if (emptyHint) emptyHint.classList.remove("hidden");
      if (fields) fields.classList.add("hidden");
      state.aimingTail = false;
      updateAimButtonUI();
      return;
    }

    if (emptyHint) emptyHint.classList.add("hidden");
    if (fields) fields.classList.remove("hidden");

    const curType = (bubble.bubble_type || "speech").toLowerCase();
    styleBtns.forEach((btn) => {
      const active = btn.dataset.plBtype === curType;
      btn.className = active
        ? "rounded-lg px-2 py-1.5 text-[11px] font-bold border bg-amber-500 text-zinc-950 border-amber-400 transition"
        : "rounded-lg px-2 py-1.5 text-[11px] font-bold border bg-zinc-950 text-zinc-300 border-zinc-800 hover:border-zinc-700 transition";
    });

    if (speakerEl && document.activeElement !== speakerEl) speakerEl.value = bubble.speaker || "";
    if (textEl && document.activeElement !== textEl) textEl.value = bubble.text || "";
    syncFontScaleSliderUI(bubble, page);
    if (hasTailEl) {
      hasTailEl.checked = hasActiveTail(bubble);
      hasTailEl.disabled = curType === "narration";
    }
    updateAimButtonUI();
  }

  function ensureRevertLayoutButton() {
    let revBtn = document.getElementById("pl-revert-layout-btn");
    if (revBtn) return revBtn;

    const saveBtn = document.getElementById("pl-save-layout-btn");
    if (!saveBtn || !saveBtn.parentNode) return null;

    revBtn = document.createElement("button");
    revBtn.id = "pl-revert-layout-btn";
    revBtn.type = "button";
    revBtn.title = "Discard unsaved layout & bubble edits and restore from saved project";
    revBtn.className =
      "px-3 py-1.5 rounded-xl bg-zinc-800 hover:bg-rose-950/80 text-zinc-200 hover:text-rose-200 border border-zinc-700 hover:border-rose-600/60 text-xs font-semibold transition disabled:opacity-40 disabled:pointer-events-none whitespace-nowrap";
    revBtn.innerHTML = "&#x21BA; Revert Changes";
    revBtn.disabled = !state.dirty;
    revBtn.addEventListener("click", revertCurrentLayout);

    saveBtn.parentNode.insertBefore(revBtn, saveBtn);

    if (!document.getElementById("pl-save-as-btn")) {
      const saveAsBtn = document.createElement("button");
      saveAsBtn.id = "pl-save-as-btn";
      saveAsBtn.type = "button";
      saveAsBtn.title = "Save current workspace into a new project copy without modifying the original project";
      saveAsBtn.className =
        "px-3 py-1.5 rounded-xl bg-zinc-800 hover:bg-amber-500 hover:text-zinc-950 text-amber-300 border border-amber-500/40 text-xs font-bold transition whitespace-nowrap";
      saveAsBtn.innerHTML = "&#x29C9; Save As...";
      saveAsBtn.addEventListener("click", () => {
        if (window.ComicForge && typeof window.ComicForge.openSaveAsModal === "function") {
          window.ComicForge.openSaveAsModal();
        }
      });
      saveBtn.parentNode.insertBefore(saveAsBtn, saveBtn.nextSibling);
    }

    return revBtn;
  }

  function updateDirtyBadge() {
    const el = document.getElementById("pl-dirty-indicator");
    if (el) {
      el.textContent = state.dirty ? "Unsaved changes" : "Saved";
      el.className = state.dirty ? "text-xs font-mono text-amber-400" : "text-xs font-mono text-emerald-400/80";
    }
    const revBtn = ensureRevertLayoutButton();
    if (revBtn) {
      revBtn.disabled = !state.dirty;
    }
  }

  function ensureDefaultBubbleTails(page) {
    if (!page || !Array.isArray(page.bubbles)) return;
    for (const b of page.bubbles) {
      const btype = (b.bubble_type || "speech").toLowerCase();
      if (btype === "narration") continue;
      if (b._tailDisabled || b.show_tail === false || b.has_tail === false) continue;
      if (!hasActiveTail(b)) {
        const defTail = computeSmartDefaultTail(page, b);
        b.tail_x = defTail.tail_x;
        b.tail_y = defTail.tail_y;
      }
    }
  }

  function renderAll() {
    const project = getActiveProject();
    if (!project) return;
    const page = ensurePage(project, state.currentPageNumber);
    autoPopulateEmptySlots(project, page);
    ensureDefaultBubbleTails(page);
    renderPagePills(project);
    renderCanvas(project, page);
    renderSlotInspector(project, page);
    renderBubbleEditor(page);
    updateDirtyBadge();
  }

  function finishDrag() {
    if (!state.drag) return;
    const pageCanvas = document.getElementById("pl-page-canvas");
    if (pageCanvas && state.drag.pointerId !== undefined) {
      try {
        if (pageCanvas.hasPointerCapture(state.drag.pointerId)) {
          pageCanvas.releasePointerCapture(state.drag.pointerId);
        }
      } catch (_) {}
    }
    state.drag = null;
    document.body.style.cursor = "";
    document.body.style.userSelect = "";
    const project = getActiveProject();
    if (project) {
      renderCanvas(project, ensurePage(project, state.currentPageNumber));
    }
  }

  function applyDragMove(clientX, clientY) {
    if (!state.drag || !getActiveProject()) return;
    const page = ensurePage(getActiveProject(), state.currentPageNumber);
    const dxPct = ((clientX - state.drag.startX) / state.drag.dispW) * 100;
    const dyPct = ((clientY - state.drag.startY) / state.drag.dispH) * 100;
    const b = state.drag.bubble;

    if (state.drag.mode === "tail") {
      b.tail_x = Number(clamp(state.drag.origTailX + dxPct, 0, 100).toFixed(1));
      b.tail_y = Number(clamp(state.drag.origTailY + dyPct, 0, 100).toFixed(1));
    } else if (state.drag.mode === "move") {
      const nextX = clamp(state.drag.origX + dxPct, 4, 96);
      const nextY = clamp(state.drag.origY + dyPct, 3, 97);
      const appliedDx = nextX - state.drag.origX;
      const appliedDy = nextY - state.drag.origY;
      b.x = Number(nextX.toFixed(1));
      b.y = Number(nextY.toFixed(1));
      if (state.drag.hadTail) {
        b.tail_x = Number(clamp(state.drag.origTailX + appliedDx, 0, 100).toFixed(1));
        b.tail_y = Number(clamp(state.drag.origTailY + appliedDy, 0, 100).toFixed(1));
      }
    } else if (state.drag.mode === "resize") {
      b.width = Number(clamp(state.drag.origW + dxPct * 1.6, 10, 92).toFixed(1));
      if ((b.bubble_type || "speech").toLowerCase() !== "narration") {
        b.height = Number(clamp(state.drag.origH + dyPct * 1.6, 5, 75).toFixed(1));
      }
      b._maxFitEffScale = null;
    }
    state.dirty = true;
    renderCanvas(getActiveProject(), page);
    if (state.drag.mode === "resize" && b.id === state.selectedBubbleId) {
      syncFontScaleSliderUI(b, page);
    }
    updateDirtyBadge();
  }

  function computeSmartDefaultTail(page, bubble) {
    const bx = Number(bubble.x) || 50;
    const by = Number(bubble.y) || 20;
    const bh = Number(bubble.height) || 14;
    const rects = getTemplateRects(page.layout_template, page.gutter_width, page.canvas_width, page.canvas_height);
    // Find which panel slot contains this bubble center so the default tail aims inward toward the character area
    const containing = rects.find(
      (r) =>
        bx >= r.x * 100 - 4 &&
        bx <= (r.x + r.w) * 100 + 4 &&
        by >= r.y * 100 - 4 &&
        by <= (r.y + r.h) * 100 + 4
    );
    if (containing) {
      const slotCenterX = (containing.x + containing.w * 0.5) * 100;
      const slotSubjectY = (containing.y + containing.h * 0.58) * 100;
      const aimX = bx + (slotCenterX - bx) * 0.45;
      const aimY = by < slotSubjectY ? Math.min(96, by + bh * 0.5 + 8) : Math.max(4, by - bh * 0.5 - 8);
      return {
        tail_x: Number(clamp(aimX, 2, 98).toFixed(1)),
        tail_y: Number(clamp(aimY, 2, 98).toFixed(1)),
      };
    }
    return {
      tail_x: Number(clamp(bx, 2, 98).toFixed(1)),
      tail_y: Number(clamp(by + bh * 0.5 + 8, 2, 98).toFixed(1)),
    };
  }

  async function saveCurrentLayout() {
    const project = getActiveProject();
    if (!project) return;
    const pid = getProjectId(project);
    const page = ensurePage(project, state.currentPageNumber);
    const btn = document.getElementById("pl-save-layout-btn");

    const payload = {
      layout_template: page.layout_template,
      canvas_width: page.canvas_width,
      canvas_height: page.canvas_height,
      gutter_width: page.gutter_width,
      border_thickness: page.border_thickness,
      background_color: page.background_color,
      border_color: page.border_color,
      slots: page.slots,
      bubbles: page.bubbles,
    };

    try {
      if (btn) btn.disabled = true;
      const res = await fetch(`/api/projects/${encodeURIComponent(pid)}/pages/${encodeURIComponent(page.page_number)}/layout`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!res.ok) throw new Error(`Save failed (${res.status})`);
      const updated = await res.json();
      if (updated && typeof updated === "object") {
        state.project = updated;
        window.currentProject = updated;
        if (window.ComicForge && typeof window.ComicForge.setProject === "function") {
          window.ComicForge.setProject(updated, { renderAll: false });
        }
      }
      state.dirty = false;
      updateDirtyBadge();
      if (window.ComicForge && typeof window.ComicForge.showToast === "function") {
        window.ComicForge.showToast(`Saved Page ${page.page_number} layout.`, "success");
      }
    } catch (err) {
      console.error("Failed to save page layout:", err);
      alert(err.message || "Could not save page layout.");
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  async function revertCurrentLayout() {
    const project = getActiveProject();
    if (!project) return;
    const pid = getProjectId(project);
    if (!pid) return;

    if (
      state.dirty &&
      !confirm(`Discard unsaved changes on Page ${state.currentPageNumber} and restore the last saved layout?`)
    ) {
      return;
    }

    const revBtn = document.getElementById("pl-revert-layout-btn");
    try {
      if (revBtn) revBtn.disabled = true;
      const res = await fetch(`/api/projects/${encodeURIComponent(pid)}`);
      if (!res.ok) throw new Error(`Reload failed (${res.status})`);
      const fresh = await res.json();
      if (fresh && typeof fresh === "object") {
        state.project = fresh;
        window.currentProject = fresh;
        state.selectedBubbleId = null;
        state.aimingTail = false;
        state.dirty = false;
        const maxPage = Array.isArray(fresh.pages) && fresh.pages.length
          ? Math.max(...fresh.pages.map((p) => Number(p.page_number) || 1))
          : 1;
        if (state.currentPageNumber > maxPage) {
          state.currentPageNumber = maxPage;
        }
        if (window.ComicForge && typeof window.ComicForge.setProject === "function") {
          window.ComicForge.setProject(fresh, { renderAll: true });
        }
        renderAll();
        if (window.ComicForge && typeof window.ComicForge.showToast === "function") {
          window.ComicForge.showToast("Reverted to last saved project state.", "info");
        }
      }
    } catch (err) {
      console.error("Failed to revert page layout:", err);
      alert(err.message || "Could not reload saved project.");
    } finally {
      updateDirtyBadge();
    }
  }

  async function exportIssue() {
    const project = getActiveProject();
    if (!project) return;
    const pid = getProjectId(project);
    const btn = document.getElementById("pl-export-issue-btn");
    const downloads = document.getElementById("pl-export-downloads");
    const issueName = (document.getElementById("pl-export-issue-name")?.value || "issue_01").trim() || "issue_01";
    const dpi = parseInt(document.getElementById("pl-export-dpi")?.value || "300", 10) || 300;

    if (state.dirty) {
      await saveCurrentLayout();
    }

    try {
      if (btn) {
        btn.disabled = true;
        btn.textContent = "Exporting 300 DPI PDF & CBZ...";
      }
      const res = await fetch(`/api/projects/${encodeURIComponent(pid)}/export`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          issue_name: issueName,
          dpi,
          allow_candidate_fallback: true,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || `Export failed (${res.status})`);

      if (downloads) {
        const pageLinks = Array.isArray(data.pages)
          ? data.pages
              .map(
                (pg) => `<a href="${escapeHtml(pg.image_path)}" target="_blank"
                    class="px-2.5 py-1 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-xs font-mono text-zinc-200">
                    Page ${escapeHtml(pg.page_number)} PNG
                  </a>`
              )
              .join("")
          : "";
        downloads.innerHTML = `
          <div class="p-3 rounded-xl bg-zinc-950 border border-emerald-500/30 space-y-2">
            <div class="text-xs font-semibold text-emerald-300">Export ready (${escapeHtml(data.page_count)} pages @ ${escapeHtml(data.dpi)} DPI)</div>
            <div class="flex flex-wrap gap-2">
              <a href="${escapeHtml(data.pdf_url)}" download class="px-3 py-1.5 rounded-lg bg-emerald-500 text-zinc-950 font-bold text-xs">Download PDF</a>
              <a href="${escapeHtml(data.cbz_url)}" download class="px-3 py-1.5 rounded-lg bg-amber-500 text-zinc-950 font-bold text-xs">Download CBZ</a>
            </div>
            ${pageLinks ? `<div class="flex flex-wrap gap-1.5 pt-1">${pageLinks}</div>` : ""}
          </div>
        `;
      }
    } catch (err) {
      console.error("Export error:", err);
      if (downloads) {
        downloads.innerHTML = `<div class="p-3 rounded-xl bg-rose-950/60 border border-rose-500/40 text-xs text-rose-200">${escapeHtml(err.message)}</div>`;
      }
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.innerHTML = "&#x1F680; Export 300 DPI PDF &amp; CBZ";
      }
    }
  }

  function startCanvasDrag(pageCanvas, pointerId, dragPayload, cursorName) {
    state.drag = Object.assign({ pointerId }, dragPayload);
    document.body.style.cursor = cursorName;
    document.body.style.userSelect = "none";
    if (pageCanvas && pointerId !== undefined) {
      try {
        pageCanvas.setPointerCapture(pointerId);
      } catch (_) {}
    }
  }

  function bindEvents() {
    document.addEventListener("pointerdown", (e) => {
      if (e.button !== undefined && e.button !== 0) return;
      const pageCanvas = document.getElementById("pl-page-canvas");

      // If "Click Page to Aim Tail" mode is active and user clicks anywhere inside #pl-page-canvas, aim immediately
      if (state.aimingTail && state.selectedBubbleId && pageCanvas && pageCanvas.contains(e.target)) {
        const project = getActiveProject();
        if (project) {
          e.preventDefault();
          e.stopPropagation();
          const page = ensurePage(project, state.currentPageNumber);
          const bubble = page.bubbles.find((b) => b.id === state.selectedBubbleId);
          const rect = pageCanvas.getBoundingClientRect();
          if (bubble && rect.width > 0 && rect.height > 0) {
            bubble.tail_x = Number(clamp(((e.clientX - rect.left) / rect.width) * 100, 0, 100).toFixed(1));
            bubble.tail_y = Number(clamp(((e.clientY - rect.top) / rect.height) * 100, 0, 100).toFixed(1));
            state.dirty = true;
          }
          state.aimingTail = false;
          renderAll();
          return;
        }
      }

      const tailHandle = e.target.closest("[data-pl-tail-handle]");
      if (tailHandle && getActiveProject() && pageCanvas) {
        e.preventDefault();
        e.stopPropagation();
        const bid = tailHandle.dataset.plTailHandle;
        const page = ensurePage(getActiveProject(), state.currentPageNumber);
        const bubble = page.bubbles.find((b) => b.id === bid);
        if (bubble) {
          const rect = pageCanvas.getBoundingClientRect();
          const dispW = rect.width || 546;
          const dispH = rect.height || 772;
          const eff = getEffectiveTailTip(bubble, dispW, dispH);
          const effPctX = Number(clamp((eff.tx / dispW) * 100, 0, 100).toFixed(1));
          const effPctY = Number(clamp((eff.ty / dispH) * 100, 0, 100).toFixed(1));
          bubble.tail_x = effPctX;
          bubble.tail_y = effPctY;
          state.selectedBubbleId = bid;
          startCanvasDrag(
            pageCanvas,
            e.pointerId,
            {
              mode: "tail",
              bubble,
              startX: e.clientX,
              startY: e.clientY,
              origTailX: effPctX,
              origTailY: effPctY,
              dispW,
              dispH,
            },
            "grabbing"
          );
          renderBubbleEditor(page);
          renderCanvas(getActiveProject(), page);
        }
        return;
      }

      const resizeHandle = e.target.closest("[data-pl-resize]");
      if (resizeHandle && getActiveProject() && pageCanvas) {
        e.preventDefault();
        e.stopPropagation();
        const bid = resizeHandle.dataset.plResize;
        const page = ensurePage(getActiveProject(), state.currentPageNumber);
        const bubble = page.bubbles.find((b) => b.id === bid);
        if (bubble) {
          const rect = pageCanvas.getBoundingClientRect();
          const isNarration = (bubble.bubble_type || "speech").toLowerCase() === "narration";
          state.selectedBubbleId = bid;
          startCanvasDrag(
            pageCanvas,
            e.pointerId,
            {
              mode: "resize",
              bubble,
              startX: e.clientX,
              startY: e.clientY,
              origW: Number(bubble.width) || (isNarration ? 34 : 28),
              origH: Number(bubble.height) || (isNarration ? 7.5 : 13.5),
              dispW: rect.width || 546,
              dispH: rect.height || 772,
            },
            isNarration ? "ew-resize" : "nwse-resize"
          );
          renderBubbleEditor(page);
          renderCanvas(getActiveProject(), page);
        }
        return;
      }

      const bubbleEl = e.target.closest("[data-pl-bubble]");
      if (bubbleEl && getActiveProject() && pageCanvas) {
        e.preventDefault();
        e.stopPropagation();
        const bid = bubbleEl.dataset.plBubble;
        const page = ensurePage(getActiveProject(), state.currentPageNumber);
        const bubble = page.bubbles.find((b) => b.id === bid);
        state.selectedBubbleId = bid;

        if (bubble) {
          const rect = pageCanvas.getBoundingClientRect();
          const dispW = rect.width || 546;
          const dispH = rect.height || 772;
          const hadTail = hasActiveTail(bubble);
          let origTailX = 50;
          let origTailY = 35;
          if (hadTail) {
            const eff = getEffectiveTailTip(bubble, dispW, dispH);
            origTailX = Number(clamp((eff.tx / dispW) * 100, 0, 100).toFixed(1));
            origTailY = Number(clamp((eff.ty / dispH) * 100, 0, 100).toFixed(1));
          }
          startCanvasDrag(
            pageCanvas,
            e.pointerId,
            {
              mode: "move",
              bubble,
              startX: e.clientX,
              startY: e.clientY,
              origX: Number(bubble.x) || 50,
              origY: Number(bubble.y) || 20,
              hadTail,
              origTailX,
              origTailY,
              dispW,
              dispH,
            },
            "grabbing"
          );
        }
        renderBubbleEditor(page);
        renderCanvas(getActiveProject(), page);
      }
    });

    window.addEventListener("pointermove", (e) => {
      if (!state.drag) return;
      if (e.buttons === 0) {
        finishDrag();
        return;
      }
      applyDragMove(e.clientX, e.clientY);
    });

    window.addEventListener("pointerup", finishDrag);
    window.addEventListener("pointercancel", finishDrag);
    window.addEventListener("mouseup", finishDrag);
    window.addEventListener("blur", finishDrag);
    document.addEventListener("lostpointercapture", finishDrag, true);

    document.addEventListener("click", (e) => {
      const tabBtn = e.target.closest("[data-tab='page-layout']");
      if (tabBtn) {
        ensureProjectLoaded().then(() => renderAll());
        setTimeout(renderAll, 30);
        return;
      }

      const aimBtn = e.target.closest("#pl-aim-tail-btn");
      if (aimBtn) {
        if (!state.selectedBubbleId || !getActiveProject()) return;
        const page = ensurePage(getActiveProject(), state.currentPageNumber);
        const bubble = page.bubbles.find((b) => b.id === state.selectedBubbleId);
        if (!bubble || (bubble.bubble_type || "speech").toLowerCase() === "narration") return;
        state.aimingTail = !state.aimingTail;
        updateAimButtonUI();
        renderCanvas(getActiveProject(), page);
        return;
      }

      const pagePill = e.target.closest("[data-pl-page]");
      if (pagePill) {
        state.currentPageNumber = Number(pagePill.dataset.plPage) || 1;
        state.selectedBubbleId = null;
        state.aimingTail = false;
        renderAll();
        return;
      }

      const paperBtn = e.target.closest("[data-pl-paper]");
      if (paperBtn && getActiveProject()) {
        const page = ensurePage(getActiveProject(), state.currentPageNumber);
        page.background_color = paperBtn.dataset.plPaper || "#ffffff";
        page.border_color = paperBtn.dataset.plInk || "#09090b";
        state.dirty = true;
        renderAll();
        return;
      }

      const zoomBtn = e.target.closest("[data-pl-view-zoom]");
      if (zoomBtn) {
        state.viewZoom = zoomBtn.dataset.plViewZoom || "fit";
        document.querySelectorAll(".pl-zoom-btn").forEach((b) => {
          const active = b.dataset.plViewZoom === state.viewZoom;
          b.className = active
            ? "pl-zoom-btn px-2 py-0.5 rounded bg-amber-500 text-zinc-950 font-bold text-[11px]"
            : "pl-zoom-btn px-2 py-0.5 rounded bg-zinc-900 text-zinc-300 border border-zinc-800 text-[11px]";
        });
        renderAll();
        return;
      }

      const slotEl = e.target.closest("[data-pl-slot]");
      if (slotEl && getActiveProject()) {
        state.activeSlotIndex = Number(slotEl.dataset.plSlot) || 0;
        state.selectedBubbleId = null;
        state.aimingTail = false;
        renderAll();
        return;
      }

      const assignBtn = e.target.closest("[data-pl-assign-panel]");
      if (assignBtn && getActiveProject()) {
        const pid = assignBtn.dataset.plAssignPanel;
        const page = ensurePage(getActiveProject(), state.currentPageNumber);
        const idx = Number(state.activeSlotIndex) || 0;
        let slot = page.slots.find((s) => Number(s.slot_index) === idx);
        if (!slot) {
          slot = { slot_index: idx, panel_id: pid, image_path: null, zoom: 1.0, pan_x: 0, pan_y: 0 };
          page.slots.push(slot);
        } else {
          slot.panel_id = pid;
          slot.image_path = null;
        }
        state.dirty = true;
        renderAll();
        return;
      }

      const btypeBtn = e.target.closest("[data-pl-btype]");
      if (btypeBtn && getActiveProject() && state.selectedBubbleId) {
        const page = ensurePage(getActiveProject(), state.currentPageNumber);
        const bubble = page.bubbles.find((b) => b.id === state.selectedBubbleId);
        if (bubble) {
          const prevEffScale = getEffectiveBubbleFontScale(bubble, page);
          const nextType = (btypeBtn.dataset.plBtype || "speech").toLowerCase();
          bubble.bubble_type = nextType;
          const nextBoxFactor = getBubbleBoxSizeFactor(bubble, page);
          bubble.font_scale = Number(clamp(prevEffScale / nextBoxFactor, 0.2, 4.0).toFixed(3));
          if (nextType === "narration") {
            bubble.tail_x = null;
            bubble.tail_y = null;
            state.aimingTail = false;
          } else if (!hasActiveTail(bubble)) {
            const defTail = computeSmartDefaultTail(page, bubble);
            bubble.tail_x = defTail.tail_x;
            bubble.tail_y = defTail.tail_y;
          }
          state.dirty = true;
          renderAll();
        }
      }
    });

    document.getElementById("pl-add-page-btn")?.addEventListener("click", () => {
      const project = getActiveProject();
      if (!project) return;
      if (!Array.isArray(project.pages)) project.pages = [];
      const nextNum = project.pages.reduce((m, p) => Math.max(m, Number(p.page_number) || 0), 0) + 1;
      ensurePage(project, nextNum);
      state.currentPageNumber = nextNum;
      state.selectedBubbleId = null;
      state.aimingTail = false;
      state.dirty = true;
      renderAll();
    });

    document.getElementById("pl-template-select")?.addEventListener("change", (e) => {
      const project = getActiveProject();
      if (!project) return;
      const page = ensurePage(project, state.currentPageNumber);
      page.layout_template = e.target.value;
      page.slots = [];
      autoPopulateEmptySlots(project, page);
      state.activeSlotIndex = 0;
      state.dirty = true;
      renderAll();
    });

    document.getElementById("pl-gutter-slider")?.addEventListener("input", (e) => {
      const project = getActiveProject();
      if (!project) return;
      const page = ensurePage(project, state.currentPageNumber);
      page.gutter_width = Number(e.target.value) || 0;
      state.dirty = true;
      renderAll();
    });

    document.getElementById("pl-border-slider")?.addEventListener("input", (e) => {
      const project = getActiveProject();
      if (!project) return;
      const page = ensurePage(project, state.currentPageNumber);
      page.border_thickness = Number(e.target.value) || 0;
      state.dirty = true;
      renderAll();
    });

    document.getElementById("pl-autofill-slots-btn")?.addEventListener("click", () => {
      const project = getActiveProject();
      if (!project) return;
      const page = ensurePage(project, state.currentPageNumber);
      page.slots = [];
      autoPopulateEmptySlots(project, page);
      state.dirty = true;
      renderAll();
    });

    document.getElementById("pl-clear-slot-btn")?.addEventListener("click", () => {
      const project = getActiveProject();
      if (!project) return;
      const page = ensurePage(project, state.currentPageNumber);
      const slot = page.slots.find((s) => Number(s.slot_index) === Number(state.activeSlotIndex));
      if (slot) {
        slot.panel_id = null;
        slot.image_path = null;
      }
      state.dirty = true;
      renderAll();
    });

    ["pl-slot-zoom", "pl-slot-panx", "pl-slot-pany"].forEach((id) => {
      document.getElementById(id)?.addEventListener("input", () => {
        const project = getActiveProject();
        if (!project) return;
        const page = ensurePage(project, state.currentPageNumber);
        const idx = Number(state.activeSlotIndex) || 0;
        let slot = page.slots.find((s) => Number(s.slot_index) === idx);
        if (!slot) {
          slot = { slot_index: idx, panel_id: null, image_path: null, zoom: 1.0, pan_x: 0, pan_y: 0 };
          page.slots.push(slot);
        }
        slot.zoom = parseFloat(document.getElementById("pl-slot-zoom")?.value || "1.0") || 1.0;
        slot.pan_x = parseFloat(document.getElementById("pl-slot-panx")?.value || "0") || 0;
        slot.pan_y = parseFloat(document.getElementById("pl-slot-pany")?.value || "0") || 0;
        state.dirty = true;
        renderAll();
      });
    });

    document.getElementById("pl-reset-framing-btn")?.addEventListener("click", () => {
      const project = getActiveProject();
      if (!project) return;
      const page = ensurePage(project, state.currentPageNumber);
      const slot = page.slots.find((s) => Number(s.slot_index) === Number(state.activeSlotIndex));
      if (slot) {
        slot.zoom = 1.0;
        slot.pan_x = 0;
        slot.pan_y = 0;
      }
      state.dirty = true;
      renderAll();
    });

    document.getElementById("pl-show-unapproved-toggle")?.addEventListener("change", renderAll);

    document.getElementById("pl-add-bubble-btn")?.addEventListener("click", () => {
      const project = getActiveProject();
      if (!project) return;
      const page = ensurePage(project, state.currentPageNumber);
      const newBubble = {
        id: "bub_" + Math.random().toString(36).slice(2, 8),
        speaker: "",
        text: "Dialogue here!",
        bubble_type: "speech",
        x: 30,
        y: 18,
        width: 28,
        height: 13.5,
        tail_x: 26,
        tail_y: 30,
        font_scale: 1.0,
      };
      const defTail = computeSmartDefaultTail(page, newBubble);
      newBubble.tail_x = defTail.tail_x;
      newBubble.tail_y = defTail.tail_y;
      page.bubbles.push(newBubble);
      state.selectedBubbleId = newBubble.id;
      state.dirty = true;
      renderAll();
    });

    document.getElementById("pl-bubble-speaker")?.addEventListener("input", (e) => {
      const project = getActiveProject();
      if (!project || !state.selectedBubbleId) return;
      const page = ensurePage(project, state.currentPageNumber);
      const bubble = page.bubbles.find((b) => b.id === state.selectedBubbleId);
      if (bubble) {
        bubble.speaker = e.target.value;
        state.dirty = true;
        updateDirtyBadge();
      }
    });

    document.getElementById("pl-bubble-text")?.addEventListener("input", (e) => {
      const project = getActiveProject();
      if (!project || !state.selectedBubbleId) return;
      const page = ensurePage(project, state.currentPageNumber);
      const bubble = page.bubbles.find((b) => b.id === state.selectedBubbleId);
      if (bubble) {
        bubble.text = e.target.value;
        bubble._maxFitEffScale = null;
        state.dirty = true;
        renderCanvas(project, page);
        syncFontScaleSliderUI(bubble, page);
        updateDirtyBadge();
      }
    });

    document.getElementById("pl-bubble-fontscale")?.addEventListener("input", (e) => {
      const project = getActiveProject();
      if (!project || !state.selectedBubbleId) return;
      const page = ensurePage(project, state.currentPageNumber);
      const bubble = page.bubbles.find((b) => b.id === state.selectedBubbleId);
      if (bubble) {
        let desiredEffScale = clamp(parseFloat(e.target.value) || 1.0, 0.4, 3.5);
        if (
          (bubble.bubble_type || "speech").toLowerCase() !== "narration" &&
          Number.isFinite(bubble._maxFitEffScale) &&
          desiredEffScale > bubble._maxFitEffScale
        ) {
          desiredEffScale = bubble._maxFitEffScale;
          e.target.value = String(desiredEffScale);
        }
        const boxFactor = getBubbleBoxSizeFactor(bubble, page);
        bubble.font_scale = Number(clamp(desiredEffScale / boxFactor, 0.2, 4.0).toFixed(3));
        state.dirty = true;
        renderCanvas(project, page);
        // If renderCanvas discovered a tighter cap, e.target.value & label are already clamped to `X.XXx (MAX)`
        if (!Number.isFinite(bubble._maxFitEffScale)) {
          const valEl = document.getElementById("pl-bubble-fontscale-val");
          if (valEl) valEl.textContent = `${desiredEffScale.toFixed(2)}x`;
        }
        updateDirtyBadge();
      }
    });

    document.getElementById("pl-bubble-has-tail")?.addEventListener("change", (e) => {
      const project = getActiveProject();
      if (!project || !state.selectedBubbleId) return;
      const page = ensurePage(project, state.currentPageNumber);
      const bubble = page.bubbles.find((b) => b.id === state.selectedBubbleId);
      if (bubble) {
        if (e.target.checked && (bubble.bubble_type || "speech").toLowerCase() !== "narration") {
          bubble._tailDisabled = false;
          const defTail = computeSmartDefaultTail(page, bubble);
          bubble.tail_x = bubble.tail_x ?? defTail.tail_x;
          bubble.tail_y = bubble.tail_y ?? defTail.tail_y;
        } else {
          bubble._tailDisabled = true;
          bubble.tail_x = null;
          bubble.tail_y = null;
          state.aimingTail = false;
        }
        state.dirty = true;
        renderBubbleEditor(page);
        renderCanvas(project, page);
        updateDirtyBadge();
      }
    });

    document.getElementById("pl-delete-bubble-btn")?.addEventListener("click", () => {
      const project = getActiveProject();
      if (!project || !state.selectedBubbleId) return;
      const page = ensurePage(project, state.currentPageNumber);
      page.bubbles = page.bubbles.filter((b) => b.id !== state.selectedBubbleId);
      state.selectedBubbleId = null;
      state.aimingTail = false;
      state.dirty = true;
      renderAll();
    });

    document.getElementById("pl-save-layout-btn")?.addEventListener("click", saveCurrentLayout);
    document.getElementById("pl-revert-layout-btn")?.addEventListener("click", revertCurrentLayout);
    document.getElementById("pl-export-issue-btn")?.addEventListener("click", exportIssue);
    document.addEventListener("keydown", (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
        if (window.ComicForge && window.ComicForge.getActiveTab && window.ComicForge.getActiveTab() === "page-layout") {
          e.preventDefault();
          saveCurrentLayout();
        }
      }
    });
    window.addEventListener("resize", () => {
      if (getActiveProject()) renderAll();
    });
  }

  function init() {
    bindEvents();
    ensureRevertLayoutButton();
    if (window.ComicForge && typeof window.ComicForge.onProjectRender === "function") {
      window.ComicForge.onProjectRender((proj) => {
        const prevId = getProjectId(state.project);
        const nextId = getProjectId(proj);
        state.project = proj;
        if (prevId && nextId && prevId !== nextId) {
          state.currentPageNumber = 1;
          state.activeSlotIndex = 0;
          state.selectedBubbleId = null;
          state.aimingTail = false;
          state.dirty = false;
        } else {
          state.dirty = false;
        }
        renderAll();
      });
    }
    ensureProjectLoaded();
    let attempts = 0;
    const timer = setInterval(() => {
      attempts++;
      if (findProjectInGlobals() || state.project) {
        renderAll();
        if (attempts >= 12) clearInterval(timer);
      } else if (attempts >= 80) {
        clearInterval(timer);
      }
    }, 250);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
