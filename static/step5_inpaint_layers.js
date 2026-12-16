/**
 * File: static/step5_inpaint_layers.js
 * ComicForge Studio - Step 5 Interactive Brush Mask Inpainting & Layer Cutouts Controller.
 */

(function () {
  const QUICK_PROMPTS = [
    "Fix left hand anatomy and grip",
    "Change facial expression to shocked",
    "Change facial expression to fierce determination",
    "Match hair and outfit details to Soul ID sheet",
    "Remove background artifact cleanly"
  ];

  const modalState = {
    isOpen: false,
    panelId: null,
    candidatePath: null,
    tool: "brush",
    brushSize: 36,
    maskVisible: true,
    isDrawing: false,
    hasMaskPixels: false,
    lastPt: null,
    undoStack: [],
    isBusy: false
  };

  function cf() {
    return window.ComicForge;
  }

  function ensureModalMounted() {
    if (document.getElementById("inpaint-layers-modal")) return;

    const styleEl = document.createElement("style");
    styleEl.textContent = `
      .alpha-checkerboard {
        background-color: #121216;
        background-image:
          linear-gradient(45deg, #1f1f26 25%, transparent 25%),
          linear-gradient(-45deg, #1f1f26 25%, transparent 25%),
          linear-gradient(45deg, transparent 75%, #1f1f26 75%),
          linear-gradient(-45deg, transparent 75%, #1f1f26 75%);
        background-size: 16px 16px;
        background-position: 0 0, 0 8px, 8px -8px, -8px 0;
      }
    `;
    document.head.appendChild(styleEl);

    const modal = document.createElement("div");
    modal.id = "inpaint-layers-modal";
    modal.className = "hidden fixed inset-0 z-50 bg-black/95 backdrop-blur-md flex flex-col";
    modal.innerHTML = `
      <div class="px-5 py-3 border-b border-zinc-800 bg-studio-900 flex flex-wrap items-center justify-between gap-3">
        <div class="flex items-center gap-3 flex-wrap">
          <span class="px-2.5 py-1 rounded-lg bg-amber-500/15 border border-amber-500/30 text-amber-300 font-bold text-xs font-mono" id="inp-panel-badge">
            PANEL
          </span>
          <h3 class="text-sm sm:text-base font-bold text-white">Brush Mask Inpainting &amp; Layer Cutouts</h3>
          <select id="inp-take-selector"
            class="rounded-lg bg-zinc-950 border border-zinc-800 px-2.5 py-1 text-xs font-mono text-zinc-200 focus:outline-none focus:border-amber-500">
          </select>
        </div>

        <div class="flex items-center gap-2">
          <button id="inp-approve-take-btn" type="button"
            class="rounded-lg bg-emerald-600 hover:bg-emerald-500 text-zinc-950 font-bold px-3.5 py-1.5 text-xs transition">
            &#x2713; Approve This Take
          </button>
          <button id="inp-close-btn" type="button"
            class="rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-200 border border-zinc-700 px-3.5 py-1.5 text-xs font-semibold transition">
            Close (Esc) &#x2715;
          </button>
        </div>
      </div>

      <div class="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-12 gap-4 p-4 overflow-y-auto lg:overflow-hidden">
        <div class="lg:col-span-8 flex flex-col min-h-0 bg-studio-900 border border-zinc-800 rounded-2xl overflow-hidden">
          <div class="px-4 py-2.5 bg-studio-850 border-b border-zinc-800 flex flex-wrap items-center justify-between gap-3">
            <div class="flex items-center gap-2 flex-wrap">
              <button id="inp-tool-brush" type="button"
                class="rounded-lg px-3 py-1.5 text-xs font-bold border transition bg-amber-500 text-zinc-950 border-amber-400">
                &#x1F58C; Brush
              </button>
              <button id="inp-tool-eraser" type="button"
                class="rounded-lg px-3 py-1.5 text-xs font-semibold border transition bg-zinc-950 text-zinc-300 border-zinc-800 hover:bg-zinc-800">
                &#x232B; Eraser
              </button>

              <div class="flex items-center gap-2 bg-zinc-950 border border-zinc-800 rounded-lg px-3 py-1">
                <span class="text-[10px] uppercase tracking-wider text-zinc-400 font-bold">Size</span>
                <input id="inp-brush-size" type="range" min="8" max="160" value="36"
                  class="w-24 sm:w-32 accent-amber-500 cursor-pointer" />
                <span id="inp-brush-size-val" class="text-xs font-mono text-amber-300 w-11 text-right">36px</span>
              </div>
            </div>

            <div class="flex items-center gap-2 flex-wrap">
              <span id="inp-mask-badge" class="text-[11px] font-mono px-2.5 py-1 rounded-full bg-zinc-950 border border-zinc-800 text-zinc-400">
                Paint mask over target area
              </span>
              <button id="inp-undo-btn" type="button" disabled
                class="rounded-lg bg-zinc-950 hover:bg-zinc-800 disabled:opacity-35 text-zinc-300 border border-zinc-800 px-2.5 py-1.5 text-xs font-semibold transition">
                &#x21B6; Undo
              </button>
              <button id="inp-toggle-mask-btn" type="button"
                class="rounded-lg bg-zinc-950 hover:bg-zinc-800 text-zinc-300 border border-zinc-800 px-2.5 py-1.5 text-xs font-semibold transition">
                &#x1F441; Hide Mask
              </button>
              <button id="inp-clear-mask-btn" type="button"
                class="rounded-lg bg-zinc-950 hover:bg-rose-950 text-rose-300 border border-zinc-800 px-3 py-1.5 text-xs font-semibold transition">
                Clear Mask
              </button>
            </div>
          </div>

          <div id="inp-viewport" class="relative flex-1 min-h-[360px] alpha-checkerboard flex items-center justify-center p-4 overflow-hidden">
            <div id="inp-canvas-stack" class="relative inline-flex items-center justify-center select-none shadow-2xl rounded-lg overflow-hidden border border-zinc-800">
              <img id="inp-base-image" src="" alt="Panel Candidate"
                class="max-h-[70vh] max-w-full w-auto h-auto block select-none pointer-events-none" />
              <canvas id="inp-mask-canvas"
                style="opacity: 0.52;"
                class="absolute inset-0 w-full h-full touch-none cursor-crosshair"></canvas>
              <div id="inp-brush-ring"
                class="hidden pointer-events-none fixed rounded-full border-2 border-amber-300 bg-pink-500/20 -translate-x-1/2 -translate-y-1/2 z-50"></div>
            </div>

            <div id="inp-busy-overlay"
              class="hidden absolute inset-0 bg-zinc-950/85 backdrop-blur-sm flex flex-col items-center justify-center gap-3 p-6 text-center z-20">
              <div class="w-10 h-10 border-2 border-amber-400 border-t-transparent rounded-full animate-spin"></div>
              <div id="inp-busy-title" class="text-sm font-bold text-amber-300">Working...</div>
              <div id="inp-busy-sub" class="text-xs text-zinc-400 max-w-md">Preserving locked Soul ID character references and unmasked panel pixels.</div>
            </div>
          </div>
        </div>

        <div class="lg:col-span-4 flex flex-col gap-4 overflow-y-auto pr-0.5">
          <div class="bg-studio-900 border border-zinc-800 rounded-2xl p-4 space-y-2.5">
            <div class="flex items-center justify-between">
              <span class="text-[10px] uppercase tracking-wider font-bold text-zinc-400">Locked Soul ID Identity Refs</span>
              <span id="inp-ref-count" class="text-[11px] font-mono text-emerald-300">0 refs</span>
            </div>
            <div id="inp-refs-list" class="flex flex-wrap gap-2"></div>
          </div>

          <div class="bg-studio-900 border border-zinc-800 rounded-2xl p-4 space-y-3.5">
            <div>
              <h4 class="text-sm font-bold text-white">1. Brush Mask Inpainting (Genjutsu)</h4>
              <p class="text-xs text-zinc-400 mt-0.5">Brush over any region on the canvas, describe the change, and generate a surgical repair take.</p>
            </div>

            <div class="flex flex-wrap gap-1.5" id="inp-quick-chips">
              ${QUICK_PROMPTS.map(
                (q) =>
                  `<button type="button" data-inp-chip="${q}"
                     class="text-[11px] px-2.5 py-1 rounded-lg bg-zinc-950 hover:bg-zinc-800 text-zinc-300 border border-zinc-800 transition">
                     ${q}
                   </button>`
              ).join("")}
            </div>

            <div>
              <label class="block text-[10px] uppercase tracking-wider font-bold text-zinc-400 mb-1">Edit Prompt</label>
              <textarea id="inp-edit-prompt" rows="3"
                placeholder="e.g. Fix left hand, Change expression to shocked..."
                class="w-full rounded-xl bg-zinc-950 border border-zinc-800 px-3 py-2 text-xs sm:text-sm text-zinc-100 focus:outline-none focus:border-amber-500"></textarea>
            </div>

            <label class="inline-flex items-center gap-2 text-xs text-zinc-300 cursor-pointer select-none">
              <input id="inp-auto-approve" type="checkbox"
                class="rounded bg-zinc-950 border-zinc-700 text-amber-500 focus:ring-amber-500" />
              <span>Auto-approve new inpainted candidate</span>
            </label>

            <button id="inp-generate-btn" type="button"
              class="w-full rounded-xl bg-gradient-to-r from-amber-500 to-amber-400 hover:from-amber-400 hover:to-amber-300 disabled:opacity-45 disabled:pointer-events-none text-zinc-950 font-bold py-2.5 px-4 text-xs sm:text-sm shadow-lg shadow-amber-500/15 transition">
              &#x2728; Generate Inpaint
            </button>
          </div>

          <div class="bg-studio-900 border border-zinc-800 rounded-2xl p-4 space-y-3.5">
            <div>
              <h4 class="text-sm font-bold text-white">2. Separated Layer Cutouts (rembg)</h4>
              <p class="text-xs text-zinc-400 mt-0.5">Extract a transparent foreground subject PNG (<code class="text-amber-300">_fg.png</code>) and clean background plate (<code class="text-amber-300">_bg.png</code>).</p>
            </div>

            <label class="inline-flex items-center gap-2 text-xs text-zinc-300 cursor-pointer select-none">
              <input id="inp-cutout-ai-bg" type="checkbox" checked
                class="rounded bg-zinc-950 border-zinc-700 text-amber-500 focus:ring-amber-500" />
              <span>AI-inpaint occluded background plate (<code class="text-zinc-400">_bg.png</code>)</span>
            </label>

            <button id="inp-cutout-btn" type="button"
              class="w-full rounded-xl bg-zinc-800 hover:bg-zinc-700 disabled:opacity-45 disabled:pointer-events-none text-amber-300 border border-amber-500/40 font-bold py-2.5 px-4 text-xs sm:text-sm transition">
              &#x2702; Extract Transparent Subject Layer
            </button>

            <div id="inp-cutout-tray" class="space-y-2.5"></div>
          </div>
        </div>
      </div>
    `;
    document.body.appendChild(modal);
    wireModalEvents();
  }

  function decorateCandidateCards() {
    const container = document.getElementById("ps-cards-container");
    if (!container) return;

    container.querySelectorAll("img[data-ps-action='focus-candidate']").forEach((imgEl) => {
      const candPath = imgEl.getAttribute("data-cand-path") || "";
      const panelId = imgEl.getAttribute("data-panel") || "";
      if (!candPath || !panelId) return;

      const tile = imgEl.closest(".rounded-xl");
      if (!tile) return;

      if (candPath.includes("_inpaint_")) {
        const ribbon = tile.querySelector(".font-mono");
        if (ribbon && !ribbon.textContent.includes("Inpainted")) {
          ribbon.textContent = `${ribbon.textContent.trim()} • Inpainted`;
        }
      }

      const actionBar = tile.querySelector(".border-t");
      if (!actionBar || actionBar.querySelector("[data-inpaint-trigger]")) return;

      const editBtn = document.createElement("button");
      editBtn.type = "button";
      editBtn.setAttribute("data-inpaint-trigger", "1");
      editBtn.setAttribute("data-panel", panelId);
      editBtn.setAttribute("data-cand-path", candPath);
      editBtn.title = "Open Brush Mask Inpainting & Layer Cutout Studio";
      editBtn.className =
        "rounded-lg bg-zinc-900 hover:bg-amber-500 hover:text-zinc-950 text-zinc-200 border border-zinc-700 px-2.5 py-1.5 text-xs font-semibold transition";
      editBtn.innerHTML = "&#x1F58C; Edit / Inpaint";

      const approveBtn = actionBar.querySelector("[data-ps-action='approve-candidate']");
      if (approveBtn && approveBtn.nextSibling) {
        actionBar.insertBefore(editBtn, approveBtn.nextSibling);
      } else {
        actionBar.appendChild(editBtn);
      }
    });
  }

  function getCanvasAndCtx() {
    const canvas = document.getElementById("inp-mask-canvas");
    const ctx = canvas ? canvas.getContext("2d", { willReadFrequently: true }) : null;
    return { canvas, ctx };
  }

  function resetCanvasToImage(imgEl) {
    const { canvas, ctx } = getCanvasAndCtx();
    if (!canvas || !ctx || !imgEl) return;
    canvas.width = imgEl.naturalWidth || 1024;
    canvas.height = imgEl.naturalHeight || 1024;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    modalState.undoStack = [];
    modalState.hasMaskPixels = false;
    updateMaskToolbarState();
  }

  function pushUndoSnapshot() {
    const { canvas, ctx } = getCanvasAndCtx();
    if (!canvas || !ctx) return;
    if (modalState.undoStack.length >= 15) {
      modalState.undoStack.shift();
    }
    modalState.undoStack.push(ctx.getImageData(0, 0, canvas.width, canvas.height));
    document.getElementById("inp-undo-btn").disabled = false;
  }

  function recomputeMaskPresence() {
    const { canvas, ctx } = getCanvasAndCtx();
    if (!canvas || !ctx) return;
    const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
    let found = false;
    for (let i = 3; i < data.length; i += 16) {
      if (data[i] > 20) {
        found = true;
        break;
      }
    }
    modalState.hasMaskPixels = found;
    updateMaskToolbarState();
  }

  function updateMaskToolbarState() {
    const brushBtn = document.getElementById("inp-tool-brush");
    const eraserBtn = document.getElementById("inp-tool-eraser");
    const undoBtn = document.getElementById("inp-undo-btn");
    const toggleBtn = document.getElementById("inp-toggle-mask-btn");
    const badge = document.getElementById("inp-mask-badge");
    const { canvas } = getCanvasAndCtx();

    if (brushBtn && eraserBtn) {
      brushBtn.className =
        modalState.tool === "brush"
          ? "rounded-lg px-3 py-1.5 text-xs font-bold border transition bg-amber-500 text-zinc-950 border-amber-400"
          : "rounded-lg px-3 py-1.5 text-xs font-semibold border transition bg-zinc-950 text-zinc-300 border-zinc-800 hover:bg-zinc-800";
      eraserBtn.className =
        modalState.tool === "eraser"
          ? "rounded-lg px-3 py-1.5 text-xs font-bold border transition bg-amber-500 text-zinc-950 border-amber-400"
          : "rounded-lg px-3 py-1.5 text-xs font-semibold border transition bg-zinc-950 text-zinc-300 border-zinc-800 hover:bg-zinc-800";
    }

    if (undoBtn) undoBtn.disabled = modalState.undoStack.length === 0 || modalState.isBusy;
    if (canvas) canvas.style.opacity = modalState.maskVisible ? "0.52" : "0.0";
    if (toggleBtn) toggleBtn.innerHTML = modalState.maskVisible ? "&#x1F441; Hide Mask" : "&#x1F441; Show Mask";

    if (badge) {
      badge.textContent = modalState.hasMaskPixels ? "Mask Ready ✓" : "Paint mask over target area";
      badge.className = modalState.hasMaskPixels
        ? "text-[11px] font-mono px-2.5 py-1 rounded-full bg-emerald-950/90 border border-emerald-700 text-emerald-300"
        : "text-[11px] font-mono px-2.5 py-1 rounded-full bg-zinc-950 border border-zinc-800 text-zinc-400";
    }
  }

  function pointerToCanvasCoords(e, canvas) {
    const rect = canvas.getBoundingClientRect();
    const scaleX = canvas.width / Math.max(1, rect.width);
    const scaleY = canvas.height / Math.max(1, rect.height);
    return {
      x: (e.clientX - rect.left) * scaleX,
      y: (e.clientY - rect.top) * scaleY,
      scale: (scaleX + scaleY) / 2
    };
  }

  function paintSegment(fromPt, toPt, scale) {
    const { ctx } = getCanvasAndCtx();
    if (!ctx) return;

    ctx.save();
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.lineWidth = modalState.brushSize * scale;

    if (modalState.tool === "eraser") {
      ctx.globalCompositeOperation = "destination-out";
      ctx.strokeStyle = "rgba(0,0,0,1)";
    } else {
      ctx.globalCompositeOperation = "source-over";
      ctx.strokeStyle = "#f43f8c";
    }

    ctx.beginPath();
    ctx.moveTo(fromPt.x, fromPt.y);
    ctx.lineTo(toPt.x, toPt.y);
    ctx.stroke();
    ctx.restore();
  }

  function exportBinaryMaskDataUri() {
    const { canvas, ctx } = getCanvasAndCtx();
    if (!canvas || !ctx) return null;

    const srcData = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const binCanvas = document.createElement("canvas");
    binCanvas.width = canvas.width;
    binCanvas.height = canvas.height;
    const binCtx = binCanvas.getContext("2d");
    const outImg = binCtx.createImageData(canvas.width, canvas.height);

    const src = srcData.data;
    const dst = outImg.data;
    let paintedCount = 0;

    for (let i = 0; i < src.length; i += 4) {
      const isMasked = src[i + 3] > 20;
      const val = isMasked ? 255 : 0;
      if (isMasked) paintedCount++;
      dst[i] = val;
      dst[i + 1] = val;
      dst[i + 2] = val;
      dst[i + 3] = 255;
    }

    if (paintedCount === 0) return null;
    binCtx.putImageData(outImg, 0, 0);
    return binCanvas.toDataURL("image/png");
  }

  function openInpaintModal(panelId, candidatePath) {
    ensureModalMounted();
    const project = cf().getProject();
    if (!project) return;

    const panel = (project.panels || []).find((p) => p.id === panelId);
    if (!panel) return;

    const candidates = panel.candidates || [];
    const targetPath = candidatePath || panel.approved_image_path || candidates[candidates.length - 1];
    if (!targetPath) {
      cf().showToast("Generate a panel candidate first before opening Inpaint Studio.", "error");
      return;
    }

    modalState.isOpen = true;
    modalState.panelId = panelId;
    modalState.candidatePath = targetPath;

    document.getElementById("inpaint-layers-modal").classList.remove("hidden");
    refreshModalHeaderAndSidebar(project, panel);
    loadCandidateOntoStage(targetPath);
  }
  window.openInpaintModal = openInpaintModal;

  function closeInpaintModal() {
    if (modalState.isBusy) return;
    modalState.isOpen = false;
    document.getElementById("inpaint-layers-modal")?.classList.add("hidden");
    document.getElementById("inp-brush-ring")?.classList.add("hidden");
  }

  function loadCandidateOntoStage(imagePath) {
    modalState.candidatePath = imagePath;
    const imgEl = document.getElementById("inp-base-image");
    if (!imgEl) return;

    imgEl.onload = () => {
      resetCanvasToImage(imgEl);
    };
    imgEl.src = imagePath;

    const project = cf().getProject();
    const panel = (project?.panels || []).find((p) => p.id === modalState.panelId);
    if (project && panel) {
      refreshModalHeaderAndSidebar(project, panel);
    }
  }

  function refreshModalHeaderAndSidebar(project, panel) {
    const esc = cf().escapeHtml;
    document.getElementById("inp-panel-badge").textContent = `PAGE ${panel.page_number} • PANEL ${panel.page_number}.${panel.panel_order}`;

    const candidates = panel.candidates || [];
    const selector = document.getElementById("inp-take-selector");
    selector.innerHTML = candidates
      .map((path, idx) => {
        const tag = path.includes("_inpaint_")
          ? "Inpainted"
          : path.includes("_autofix_")
          ? "Auto-Fixed"
          : "Render";
        const approvedStar = panel.approved_image_path === path ? " ✓ Approved" : "";
        const sel = path === modalState.candidatePath ? "selected" : "";
        return `<option value="${esc(path)}" ${sel}>Take #${idx + 1} (${tag})${approvedStar}</option>`;
      })
      .join("");

    const isApproved = panel.approved_image_path === modalState.candidatePath;
    const approveBtn = document.getElementById("inp-approve-take-btn");
    approveBtn.textContent = isApproved ? "✓ Approved Take" : "✓ Approve This Take";
    approveBtn.className = isApproved
      ? "rounded-lg bg-emerald-800/80 text-emerald-200 border border-emerald-600 font-bold px-3.5 py-1.5 text-xs"
      : "rounded-lg bg-emerald-600 hover:bg-emerald-500 text-zinc-950 font-bold px-3.5 py-1.5 text-xs transition";

    const charsById = new Map((project.characters || []).map((c) => [c.id, c]));
    const lockedRefs = (panel.character_ids || [])
      .map((cid) => charsById.get(cid))
      .filter((c) => c && c.is_locked && c.turnaround_image_path);

    document.getElementById("inp-ref-count").textContent = `${lockedRefs.length} locked`;
    const refsList = document.getElementById("inp-refs-list");
    refsList.innerHTML = lockedRefs.length
      ? lockedRefs
          .map(
            (c) => `
            <div class="inline-flex items-center gap-2 rounded-xl bg-zinc-950 border border-emerald-800/70 px-2.5 py-1.5">
              <img src="${esc(c.turnaround_image_path)}" alt="${esc(c.name)}" class="w-7 h-7 rounded-md object-cover border border-zinc-700" />
              <span class="text-xs font-semibold text-emerald-200">${esc(c.name)} &#x1F512;</span>
            </div>`
          )
          .join("")
      : `<p class="text-xs text-zinc-500">No locked character turnaround sheets tagged on this panel (StyleAnchor &amp; Location refs still apply).</p>`;

    renderCutoutTray(panel);
    syncInpaintModalOfflineState();
  }

  function syncInpaintModalOfflineState() {
    const aiOffline = Boolean(cf()?.isAiReady && !cf().isAiReady());
    const genBtn = document.getElementById("inp-generate-btn");
    const aiBgCheckbox = document.getElementById("inp-cutout-ai-bg");

    if (genBtn && !modalState.isBusy) {
      genBtn.disabled = aiOffline;
      genBtn.title = aiOffline ? "AI Inpainting requires Google Cloud connection" : "";
      genBtn.innerHTML = aiOffline
        ? "&#x1F4BB; AI Inpaint Unavailable Offline"
        : "&#x2728; Generate Inpaint";
    }
    if (aiBgCheckbox) {
      if (aiOffline) {
        aiBgCheckbox.checked = false;
        aiBgCheckbox.disabled = true;
      } else if (!modalState.isBusy) {
        aiBgCheckbox.disabled = false;
      }
    }
  }

  function renderCutoutTray(panel) {
    const tray = document.getElementById("inp-cutout-tray");
    if (!tray) return;

    const esc = cf().escapeHtml;
    const cutoutsMap = panel.layer_cutouts || {};
    const record = cutoutsMap[modalState.candidatePath] || null;

    if (!record) {
      tray.innerHTML = `
        <p class="text-[11px] text-zinc-500 italic">No separated layers extracted for this take yet.</p>
      `;
      return;
    }

    const fgName = record.foreground_image_path.split("/").pop() || "panel_fg.png";
    const bgName = record.background_image_path.split("/").pop() || "panel_bg.png";

    tray.innerHTML = `
      <div class="grid grid-cols-2 gap-2.5 pt-1">
        <div class="rounded-xl border border-emerald-800/70 bg-zinc-950 overflow-hidden flex flex-col justify-between">
          <div class="alpha-checkerboard aspect-square flex items-center justify-center p-1.5">
            <img src="${esc(record.foreground_image_path)}" alt="Foreground Subject" class="max-h-28 w-auto object-contain" />
          </div>
          <a href="${esc(record.foreground_image_path)}" download="${esc(fgName)}"
             class="block text-center bg-emerald-600 hover:bg-emerald-500 text-zinc-950 font-bold text-[11px] py-1.5 px-2 transition">
            &#x2B07; Subject (_fg.png)
          </a>
        </div>

        <div class="rounded-xl border border-sky-800/70 bg-zinc-950 overflow-hidden flex flex-col justify-between">
          <div class="bg-black aspect-square flex items-center justify-center p-1.5">
            <img src="${esc(record.background_image_path)}" alt="Clean Background" class="max-h-28 w-auto object-contain" />
          </div>
          <a href="${esc(record.background_image_path)}" download="${esc(bgName)}"
             class="block text-center bg-sky-500 hover:bg-sky-400 text-zinc-950 font-bold text-[11px] py-1.5 px-2 transition">
            &#x2B07; Clean BG (_bg.png)
          </a>
        </div>
      </div>
    `;
  }

  function setBusyState(busy, title = "", subtitle = "") {
    modalState.isBusy = busy;
    const overlay = document.getElementById("inp-busy-overlay");
    if (overlay) overlay.classList.toggle("hidden", !busy);
    if (title) document.getElementById("inp-busy-title").textContent = title;
    if (subtitle) document.getElementById("inp-busy-sub").textContent = subtitle;

    document.getElementById("inp-generate-btn").disabled = busy || Boolean(cf()?.isAiReady && !cf().isAiReady());
    document.getElementById("inp-cutout-btn").disabled = busy;
    document.getElementById("inp-close-btn").disabled = busy;
    updateMaskToolbarState();
    if (!busy) syncInpaintModalOfflineState();
  }

  async function handleGenerateInpaint() {
    const project = cf().getProject();
    if (!project || !modalState.panelId || modalState.isBusy) return;

    const maskDataUri = exportBinaryMaskDataUri();
    if (!maskDataUri) {
      cf().showToast("Paint a brush mask over the area you want to edit first.", "error");
      return;
    }

    const editPrompt = (document.getElementById("inp-edit-prompt")?.value || "").trim();
    if (editPrompt.length < 2) {
      cf().showToast("Enter an edit prompt (e.g. 'Fix left hand').", "error");
      document.getElementById("inp-edit-prompt")?.focus();
      return;
    }

    const autoApprove = Boolean(document.getElementById("inp-auto-approve")?.checked);
    setBusyState(
      true,
      "Generating Masked Inpaint with Gemini...",
      "Locking Character Soul ID turnaround sheets & preserving all unmasked pixels."
    );

    try {
      const res = await cf().apiFetch(
        `/api/projects/${encodeURIComponent(project.id)}/panels/${encodeURIComponent(modalState.panelId)}/inpaint`,
        {
          method: "POST",
          body: {
            base_image_path: modalState.candidatePath,
            mask_base64: maskDataUri,
            edit_prompt: editPrompt,
            auto_approve: autoApprove
          }
        }
      );

      cf().updatePanel(res.panel);
      cf().setProject(cf().getProject(), { renderAll: true });
      loadCandidateOntoStage(res.new_candidate_path);
      cf().showToast("Inpaint complete — saved as a new candidate take!", "success");
    } catch (err) {
      cf().showToast(`Inpaint failed: ${err.message}`, "error");
    } finally {
      setBusyState(false);
    }
  }

  async function handleExtractCutoutLayers() {
    const project = cf().getProject();
    if (!project || !modalState.panelId || modalState.isBusy) return;

    const useAiBg = Boolean(document.getElementById("inp-cutout-ai-bg")?.checked);
    setBusyState(
      true,
      "Extracting Subject (_fg.png) & Reconstructing Background (_bg.png)...",
      useAiBg
        ? "Running rembg foreground isolation + Gemini clean-plate background inpainting."
        : "Running rembg foreground isolation + local clean-plate fill."
    );

    try {
      const res = await cf().apiFetch(
        `/api/projects/${encodeURIComponent(project.id)}/panels/${encodeURIComponent(modalState.panelId)}/cutout`,
        {
          method: "POST",
          body: {
            base_image_path: modalState.candidatePath,
            use_ai_background: useAiBg
          }
        }
      );

      cf().updatePanel(res.panel);
      cf().setProject(cf().getProject(), { renderAll: true });
      renderCutoutTray(res.panel);

      const link = document.createElement("a");
      link.href = res.foreground_image_path;
      link.download = res.foreground_image_path.split("/").pop() || "subject_fg.png";
      document.body.appendChild(link);
      link.click();
      link.remove();

      cf().showToast("Extracted _fg.png & _bg.png layers!", "success");
    } catch (err) {
      cf().showToast(`Layer cutout failed: ${err.message}`, "error");
    } finally {
      setBusyState(false);
    }
  }

  async function handleApproveCurrentTakeFromModal() {
    const project = cf().getProject();
    if (!project || !modalState.panelId || !modalState.candidatePath || modalState.isBusy) return;

    try {
      const updatedPanel = await cf().apiFetch(
        `/api/projects/${encodeURIComponent(project.id)}/panels/${encodeURIComponent(modalState.panelId)}/approve`,
        {
          method: "POST",
          body: { candidate_path: modalState.candidatePath }
        }
      );
      cf().updatePanel(updatedPanel);
      cf().setProject(cf().getProject(), { renderAll: true });
      refreshModalHeaderAndSidebar(cf().getProject(), updatedPanel);
      cf().showToast("Approved take!", "success");
    } catch (err) {
      cf().showToast(`Approve failed: ${err.message}`, "error");
    }
  }

  function wireModalEvents() {
    const { canvas, ctx } = getCanvasAndCtx();
    const ring = document.getElementById("inp-brush-ring");

    document.getElementById("inp-close-btn")?.addEventListener("click", closeInpaintModal);
    document.getElementById("inp-approve-take-btn")?.addEventListener("click", handleApproveCurrentTakeFromModal);
    document.getElementById("inp-generate-btn")?.addEventListener("click", handleGenerateInpaint);
    document.getElementById("inp-cutout-btn")?.addEventListener("click", handleExtractCutoutLayers);

    document.getElementById("inp-take-selector")?.addEventListener("change", (e) => {
      if (e.target.value) loadCandidateOntoStage(e.target.value);
    });

    document.getElementById("inp-tool-brush")?.addEventListener("click", () => {
      modalState.tool = "brush";
      updateMaskToolbarState();
    });

    document.getElementById("inp-tool-eraser")?.addEventListener("click", () => {
      modalState.tool = "eraser";
      updateMaskToolbarState();
    });

    document.getElementById("inp-brush-size")?.addEventListener("input", (e) => {
      modalState.brushSize = parseInt(e.target.value || "36", 10);
      document.getElementById("inp-brush-size-val").textContent = `${modalState.brushSize}px`;
      if (ring) {
        ring.style.width = `${modalState.brushSize}px`;
        ring.style.height = `${modalState.brushSize}px`;
      }
    });

    document.getElementById("inp-undo-btn")?.addEventListener("click", () => {
      if (!canvas || !ctx || !modalState.undoStack.length) return;
      const prev = modalState.undoStack.pop();
      ctx.putImageData(prev, 0, 0);
      recomputeMaskPresence();
    });

    document.getElementById("inp-toggle-mask-btn")?.addEventListener("click", () => {
      modalState.maskVisible = !modalState.maskVisible;
      updateMaskToolbarState();
    });

    document.getElementById("inp-clear-mask-btn")?.addEventListener("click", () => {
      if (!canvas || !ctx) return;
      if (modalState.hasMaskPixels) pushUndoSnapshot();
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      modalState.hasMaskPixels = false;
      updateMaskToolbarState();
    });

    document.getElementById("inp-quick-chips")?.addEventListener("click", (e) => {
      const chip = e.target.closest("[data-inp-chip]");
      if (!chip) return;
      const input = document.getElementById("inp-edit-prompt");
      if (input) {
        input.value = chip.getAttribute("data-inp-chip") || "";
        input.focus();
      }
    });

    if (canvas) {
      canvas.addEventListener("pointerenter", () => {
        if (ring && !modalState.isBusy) {
          ring.style.width = `${modalState.brushSize}px`;
          ring.style.height = `${modalState.brushSize}px`;
          ring.classList.remove("hidden");
        }
      });

      canvas.addEventListener("pointerleave", () => {
        ring?.classList.add("hidden");
      });

      canvas.addEventListener("pointerdown", (e) => {
        if (modalState.isBusy || e.button !== 0) return;
        e.preventDefault();
        canvas.setPointerCapture(e.pointerId);
        pushUndoSnapshot();
        modalState.isDrawing = true;
        if (!modalState.maskVisible) {
          modalState.maskVisible = true;
          updateMaskToolbarState();
        }
        const pt = pointerToCanvasCoords(e, canvas);
        modalState.lastPt = pt;
        paintSegment(pt, { x: pt.x + 0.01, y: pt.y + 0.01 }, pt.scale);
      });

      canvas.addEventListener("pointermove", (e) => {
        if (ring) {
          ring.style.left = `${e.clientX}px`;
          ring.style.top = `${e.clientY}px`;
        }
        if (!modalState.isDrawing || modalState.isBusy) return;
        e.preventDefault();
        const pt = pointerToCanvasCoords(e, canvas);
        paintSegment(modalState.lastPt || pt, pt, pt.scale);
        modalState.lastPt = pt;
      });

      const finishStroke = (e) => {
        if (!modalState.isDrawing) return;
        modalState.isDrawing = false;
        modalState.lastPt = null;
        try {
          canvas.releasePointerCapture(e.pointerId);
        } catch (_) {}
        recomputeMaskPresence();
      };

      canvas.addEventListener("pointerup", finishStroke);
      canvas.addEventListener("pointercancel", finishStroke);
    }

    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && modalState.isOpen) {
        closeInpaintModal();
      }
    });
  }

  document.addEventListener("DOMContentLoaded", () => {
    if (!window.ComicForge) return;

    cf().openInpaintModal = openInpaintModal;
    ensureModalMounted();
    if (cf().onConnectivityChange) {
      cf().onConnectivityChange(() => syncInpaintModalOfflineState());
    }
    decorateCandidateCards();

    const psContainer = document.getElementById("ps-cards-container");
    if (psContainer) {
      const observer = new MutationObserver(() => decorateCandidateCards());
      observer.observe(psContainer, { childList: true, subtree: true });

      psContainer.addEventListener("click", (e) => {
        const trigger = e.target.closest("[data-inpaint-trigger]");
        if (!trigger) return;
        openInpaintModal(
          trigger.getAttribute("data-panel"),
          trigger.getAttribute("data-cand-path")
        );
      });
    }
  });
})();
