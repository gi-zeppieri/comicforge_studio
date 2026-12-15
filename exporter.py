"""
File: exporter.py
ComicForge Studio - Step 6 High-Resolution 300 DPI Page Compositor & PDF/CBZ Export Engine.

Responsibilities:
  - Unified deterministic grid template geometry solver (2x2 Classic, 3x2 Action,
    Manga Asymmetric, Webtoon Vertical Strip, plus legacy Step 3 templates).
  - Full 300 DPI (default 2480x3508 px) Pillow page compositing with pan/zoom framing,
    customizable gutter width, and crisp ink panel borders.
  - 2x supersampled vector-clean speech bubbles (Speech Oval, Thought Cloud,
    Narration Box, Shout Burst) with seamless pointed tails and comic text wrapping.
  - Multi-page PDF (issue_01.pdf) and CBZ comic archive (issue_01.cbz + ComicInfo.xml) bundler.
"""

from __future__ import annotations

import io
import logging
import math
import os
import re
from pathlib import Path
from typing import Any
from xml.sax.saxutils import escape as xml_escape
import zipfile

from PIL import Image, ImageColor, ImageDraw, ImageFont

from models import (
    Bubble,
    ExportedPageAsset,
    Page,
    Panel,
    PanelSlot,
    Project,
    ProjectExportRequest,
    ProjectExportResponse,
    utc_now,
)
from storage import InvalidPathError, StorageManager

logger = logging.getLogger("comicforge.exporter")

_SAFE_ISSUE_RE = re.compile(r"[^a-zA-Z0-9_-]+")

# Canonical template slot counts
TEMPLATE_SLOT_COUNTS: dict[str, int] = {
    "grid_2x2": 4,
    "action_3x2": 6,
    "classic_6": 6,
    "manga_asymmetric": 5,
    "manga_5": 5,
    "webtoon_vertical": 4,
    "vertical_3": 3,
    "cinematic_3": 3,
    "splash_1": 1,
}

# Candidate bold comic / graphic-novel TrueType font paths across WSL, Linux, Windows, and macOS
_CANDIDATE_FONT_PATHS: tuple[str, ...] = (
    "static/fonts/ComicNeue-Bold.ttf",
    "static/fonts/ComicFont-Bold.ttf",
    "/mnt/c/Windows/Fonts/comicbd.ttf",
    "/mnt/c/Windows/Fonts/comic.ttf",
    "C:/Windows/Fonts/comicbd.ttf",
    "C:/Windows/Fonts/comic.ttf",
    "/Library/Fonts/Comic Sans MS Bold.ttf",
    "/System/Library/Fonts/Supplemental/Comic Sans MS Bold.ttf",
    "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
    "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf",
    "/usr/share/fonts/TTF/DejaVuSans-Bold.ttf",
)


def parse_rgb_color(color_str: str | None, fallback: tuple[int, int, int] = (255, 255, 255)) -> tuple[int, int, int]:
    """Parse a CSS hex or named color into an (R, G, B) tuple."""
    if not color_str:
        return fallback
    try:
        rgb = ImageColor.getrgb(color_str.strip())
        return (int(rgb[0]), int(rgb[1]), int(rgb[2]))
    except Exception:
        return fallback


def normalize_template_key(template_key: str | None) -> str:
    """Normalize display or legacy template identifiers to canonical keys."""
    raw = (template_key or "grid_2x2").strip().lower()
    aliases = {
        "2x2_classic": "grid_2x2",
        "2x2": "grid_2x2",
        "3x2_action": "action_3x2",
        "classic_6": "action_3x2",
        "manga_5": "manga_asymmetric",
        "manga": "manga_asymmetric",
        "webtoon": "webtoon_vertical",
    }
    normalized = aliases.get(raw, raw)
    return normalized if normalized in TEMPLATE_SLOT_COUNTS else "grid_2x2"


def compute_page_slot_rects(
    template_key: str,
    canvas_width: int = 2480,
    canvas_height: int = 3508,
    gutter_width: int = 36,
) -> list[tuple[int, int, int, int]]:
    """
    Compute deterministic pixel rectangles `(x, y, w, h)` for every slot on a page.
    Mirrors the exact geometry formula used by `static/step6_page_layout.js`.
    """
    tpl = normalize_template_key(template_key)
    W = float(max(400, canvas_width))
    H = float(max(400, canvas_height))
    g = float(max(0, min(200, gutter_width)))

    margin = round(max(48.0, W * 0.032 + g * 0.4))
    live_x = float(margin)
    live_y = float(margin)
    live_w = max(100.0, W - 2.0 * margin)
    live_h = max(100.0, H - 2.0 * margin)

    rects_f: list[tuple[float, float, float, float]] = []

    if tpl == "grid_2x2":
        cw = (live_w - g) / 2.0
        rh = (live_h - g) / 2.0
        rects_f = [
            (live_x, live_y, cw, rh),
            (live_x + cw + g, live_y, cw, rh),
            (live_x, live_y + rh + g, cw, rh),
            (live_x + cw + g, live_y + rh + g, cw, rh),
        ]

    elif tpl == "action_3x2":
        avail_h = max(120.0, live_h - 2.0 * g)
        h1 = avail_h * 0.29
        h2 = avail_h * 0.39
        h3 = avail_h - h1 - h2

        y1 = live_y
        y2 = y1 + h1 + g
        y3 = y2 + h2 + g

        w1_l = (live_w - g) * 0.56
        w1_r = (live_w - g) - w1_l

        w2_l = (live_w - g) * 0.42
        w2_r = (live_w - g) - w2_l

        w3_l = (live_w - g) * 0.50
        w3_r = (live_w - g) - w3_l

        rects_f = [
            (live_x, y1, w1_l, h1),
            (live_x + w1_l + g, y1, w1_r, h1),
            (live_x, y2, w2_l, h2),
            (live_x + w2_l + g, y2, w2_r, h2),
            (live_x, y3, w3_l, h3),
            (live_x + w3_l + g, y3, w3_r, h3),
        ]

    elif tpl == "manga_asymmetric":
        avail_h = max(120.0, live_h - 2.0 * g)
        h1 = avail_h * 0.28
        y1 = live_y
        w_top_l = (live_w - g) * 0.62
        w_top_r = (live_w - g) - w_top_l

        y2 = y1 + h1 + g
        rem_h = max(100.0, live_h - h1 - g)
        w_tall = (live_w - g) * 0.41
        x_right = live_x + w_tall + g
        w_right = (live_w - g) - w_tall

        h_mid_r = (rem_h - g) * 0.53
        h_bot_r = (rem_h - g) - h_mid_r

        rects_f = [
            (live_x, y1, w_top_l, h1),
            (live_x + w_top_l + g, y1, w_top_r, h1),
            (live_x, y2, w_tall, rem_h),
            (x_right, y2, w_right, h_mid_r),
            (x_right, y2 + h_mid_r + g, w_right, h_bot_r),
        ]

    elif tpl == "webtoon_vertical":
        strip_pad = live_w * 0.08
        sx = live_x + strip_pad
        sw = max(100.0, live_w - 2.0 * strip_pad)
        vg = max(g, round(g * 1.6))
        sh = max(80.0, (live_h - 3.0 * vg) / 4.0)
        rects_f = [
            (sx, live_y + i * (sh + vg), sw, sh)
            for i in range(4)
        ]

    elif tpl in ("vertical_3", "cinematic_3"):
        sh = max(80.0, (live_h - 2.0 * g) / 3.0)
        rects_f = [
            (live_x, live_y + i * (sh + g), live_w, sh)
            for i in range(3)
        ]

    else:  # splash_1
        rects_f = [(live_x, live_y, live_w, live_h)]

    return [
        (
            int(round(rx)),
            int(round(ry)),
            max(16, int(round(rw))),
            max(16, int(round(rh))),
        )
        for rx, ry, rw, rh in rects_f
    ]


class ComicExporter:
    """High-resolution 300 DPI Pillow comic page compositor and PDF/CBZ archive bundler."""

    def __init__(self, storage: StorageManager, base_app_dir: Path | None = None) -> None:
        self.storage = storage
        self.base_app_dir = (base_app_dir or Path(__file__).resolve().parent).resolve()
        self._resolved_font_path: str | None = self._discover_comic_font_path()

    def _discover_comic_font_path(self) -> str | None:
        """Locate the best available comic / bold graphic-novel TrueType font on disk."""
        env_font = os.getenv("COMICFORGE_FONT_PATH", "").strip()
        candidates = ([env_font] if env_font else []) + list(_CANDIDATE_FONT_PATHS)
        for candidate in candidates:
            p = Path(candidate)
            if not p.is_absolute():
                p = (self.base_app_dir / p).resolve()
            if p.is_file():
                return str(p)
        return None

    def _load_font(self, size_px: int) -> ImageFont.FreeTypeFont | ImageFont.ImageFont:
        """Load TrueType font at `size_px`, falling back cleanly to Pillow's scalable default."""
        clamped = max(12, int(size_px))
        if self._resolved_font_path:
            try:
                return ImageFont.truetype(self._resolved_font_path, clamped)
            except Exception:
                pass
        try:
            return ImageFont.load_default(size=clamped)
        except TypeError:
            return ImageFont.load_default()

    # ------------------------------------------------------------------
    # Public Export Orchestrator
    # ------------------------------------------------------------------

    def export_project(
        self,
        project: Project,
        request: ProjectExportRequest | None = None,
    ) -> ProjectExportResponse:
        """
        Render all requested pages at full 300 DPI resolution, save per-page PNGs,
        and bundle them into multi-page PDF (`issue_01.pdf`) and CBZ (`issue_01.cbz`) archives.
        """
        req = request or ProjectExportRequest()
        dpi = max(72, min(600, int(req.dpi or 300)))

        raw_stem = Path(req.issue_name.strip() or "issue_01").stem
        issue_slug = _SAFE_ISSUE_RE.sub("_", raw_stem).strip("_-") or "issue_01"

        pages_to_render = self._collect_pages_for_export(project, req.page_numbers)
        if not pages_to_render:
            raise ValueError("Project contains no pages to export.")

        exports_dir = self.storage.get_category_dir(project.id, "exports")
        rendered_pil_pages: list[Image.Image] = []
        page_assets: list[ExportedPageAsset] = []

        for page in pages_to_render:
            pil_page = self.render_page_image(
                project=project,
                page=page,
                allow_candidate_fallback=req.allow_candidate_fallback,
            )
            rendered_pil_pages.append(pil_page)

            png_buf = io.BytesIO()
            pil_page.save(png_buf, format="PNG", dpi=(dpi, dpi))
            page_filename = f"{issue_slug}_page_{page.page_number:03d}.png"
            web_png_path = self.storage.save_image(
                project_id=project.id,
                category="exports",
                image_bytes=png_buf.getvalue(),
                filename=page_filename,
            )
            page.exported_image_path = web_png_path
            page_assets.append(
                ExportedPageAsset(
                    page_number=page.page_number,
                    image_path=web_png_path,
                    width=pil_page.width,
                    height=pil_page.height,
                )
            )

        # 1. Write multi-page 300 DPI PDF (e.g. workspace/{project_id}/exports/issue_01.pdf)
        pdf_path = (exports_dir / f"{issue_slug}.pdf").resolve()
        if not pdf_path.is_relative_to(exports_dir.resolve()):
            raise InvalidPathError("Invalid PDF export filename.")

        rgb_pages = [im.convert("RGB") for im in rendered_pil_pages]
        first_page, rest_pages = rgb_pages[0], rgb_pages[1:]
        first_page.save(
            pdf_path,
            format="PDF",
            resolution=float(dpi),
            save_all=True,
            append_images=rest_pages,
            title=project.title,
            author="ComicForge Studio",
        )

        # 2. Write CBZ Comic Book Archive (e.g. workspace/{project_id}/exports/issue_01.cbz)
        cbz_path = (exports_dir / f"{issue_slug}.cbz").resolve()
        if not cbz_path.is_relative_to(exports_dir.resolve()):
            raise InvalidPathError("Invalid CBZ export filename.")

        with zipfile.ZipFile(cbz_path, mode="w", compression=zipfile.ZIP_DEFLATED) as cbz_zf:
            for asset in page_assets:
                fs_png = self.storage.resolve_asset_path(asset.image_path)
                cbz_zf.write(fs_png, arcname=f"page_{asset.page_number:03d}.png")
            comic_info_xml = self._build_comic_info_xml(project, len(page_assets))
            cbz_zf.writestr("ComicInfo.xml", comic_info_xml)

        for im in rendered_pil_pages:
            im.close()

        pdf_url = self.storage.to_web_path(pdf_path)
        cbz_url = self.storage.to_web_path(cbz_path)

        export_response = ProjectExportResponse(
            project_id=project.id,
            issue_name=issue_slug,
            dpi=dpi,
            page_count=len(page_assets),
            pdf_url=pdf_url,
            cbz_url=cbz_url,
            pdf_size_bytes=pdf_path.stat().st_size,
            cbz_size_bytes=cbz_path.stat().st_size,
            pages=page_assets,
            exported_at=utc_now(),
        )

        # Persist updated page.exported_image_path + latest export metadata on Project
        setattr(project, "last_export", export_response.model_dump(mode="json"))
        self.storage.save_project(project)
        return export_response

    @staticmethod
    def _collect_pages_for_export(project: Project, page_numbers: list[int] | None) -> list[Page]:
        """Return sorted Page models to export, scaffolding a starter Page 1 if only panels exist."""
        pages = sorted(project.pages, key=lambda pg: pg.page_number)
        if not pages and project.panels:
            distinct_nums = sorted({pn.page_number for pn in project.panels})
            for num in distinct_nums:
                page_obj = Page(page_number=num, layout_template="grid_2x2")
                project.pages.append(page_obj)
            pages = sorted(project.pages, key=lambda pg: pg.page_number)

        if page_numbers:
            wanted = set(page_numbers)
            pages = [pg for pg in pages if pg.page_number in wanted]
        return pages

    # ------------------------------------------------------------------
    # Single 300 DPI Page Compositor
    # ------------------------------------------------------------------

    def render_page_image(
        self,
        project: Project,
        page: Page,
        allow_candidate_fallback: bool = True,
    ) -> Image.Image:
        """Composite a single comic page at full 300 DPI resolution (panels + borders + vector bubbles)."""
        W = max(800, int(page.canvas_width or 2480))
        H = max(800, int(page.canvas_height or 3508))
        bg_rgb = parse_rgb_color(page.background_color, fallback=(255, 255, 255))
        border_rgb = parse_rgb_color(page.border_color, fallback=(9, 9, 11))
        border_px = max(0, int(page.border_thickness if page.border_thickness is not None else 8))
        gutter_px = max(0, int(page.gutter_width if page.gutter_width is not None else 36))

        canvas_rgba = Image.new("RGBA", (W, H), (*bg_rgb, 255))

        slot_rects = compute_page_slot_rects(
            template_key=page.layout_template,
            canvas_width=W,
            canvas_height=H,
            gutter_width=gutter_px,
        )
        hydrated_slots = self._resolve_slots_for_page(project, page, len(slot_rects))
        panel_by_id: dict[str, Panel] = {pn.id: pn for pn in project.panels}

        # 1. Render each grid slot's framed panel artwork & crisp ink border
        for slot_idx, (sx, sy, sw, sh) in enumerate(slot_rects):
            slot_cfg = hydrated_slots[slot_idx]
            img_web_path = self._resolve_slot_image_path(
                slot=slot_cfg,
                panel_by_id=panel_by_id,
                allow_candidate_fallback=allow_candidate_fallback,
            )

            slot_tile = Image.new("RGB", (sw, sh), (244, 244, 246))
            if img_web_path:
                try:
                    fs_img_path = self.storage.resolve_asset_path(img_web_path)
                    with Image.open(fs_img_path) as src_im:
                        src_im.load()
                        framed = self._frame_artwork_into_slot(
                            src_im=src_im,
                            slot_w=sw,
                            slot_h=sh,
                            zoom=slot_cfg.zoom,
                            pan_x=slot_cfg.pan_x,
                            pan_y=slot_cfg.pan_y,
                            bg_rgb=bg_rgb,
                        )
                        slot_tile.paste(framed, (0, 0))
                except Exception as exc:
                    logger.warning(
                        "Failed to composite image '%s' in Page %d Slot %d: %s",
                        img_web_path,
                        page.page_number,
                        slot_idx + 1,
                        exc,
                    )

            canvas_rgba.paste(slot_tile.convert("RGBA"), (sx, sy))

            if border_px > 0:
                draw_base = ImageDraw.Draw(canvas_rgba)
                draw_base.rectangle(
                    [sx, sy, sx + sw - 1, sy + sh - 1],
                    outline=(*border_rgb, 255),
                    width=border_px,
                )

        # 2. Composite vector-clean supersampled Speech Bubbles & wrapped comic lettering
        for bubble in page.bubbles:
            if not (bubble.text or "").strip():
                continue
            self._render_speech_bubble_onto_page(canvas_rgba, bubble)

        return canvas_rgba.convert("RGB")

    @staticmethod
    def _resolve_slots_for_page(project: Project, page: Page, slot_count: int) -> list[PanelSlot]:
        """Return exactly `slot_count` PanelSlot configs, auto-seeding from page panels when empty."""
        by_index: dict[int, PanelSlot] = {s.slot_index: s for s in (page.slots or [])}
        page_panels = sorted(
            [pn for pn in project.panels if pn.page_number == page.page_number],
            key=lambda p: p.panel_order,
        )
        has_saved_slots = len(by_index) > 0

        resolved: list[PanelSlot] = []
        for idx in range(slot_count):
            if idx in by_index:
                resolved.append(by_index[idx])
            elif not has_saved_slots and idx < len(page_panels):
                resolved.append(PanelSlot(slot_index=idx, panel_id=page_panels[idx].id))
            else:
                resolved.append(PanelSlot(slot_index=idx, panel_id=None))
        return resolved

    def _resolve_slot_image_path(
        self,
        slot: PanelSlot,
        panel_by_id: dict[str, Panel],
        allow_candidate_fallback: bool = True,
    ) -> str | None:
        """Pick the verified workspace image path for a grid slot."""
        candidates_to_try: list[str] = []
        if slot.image_path:
            candidates_to_try.append(slot.image_path)
        if slot.panel_id and slot.panel_id in panel_by_id:
            pn = panel_by_id[slot.panel_id]
            if pn.approved_image_path:
                candidates_to_try.append(pn.approved_image_path)
            if allow_candidate_fallback and pn.candidates:
                candidates_to_try.append(pn.candidates[-1])

        for web_path in candidates_to_try:
            try:
                self.storage.resolve_asset_path(web_path)
                return web_path
            except Exception:
                continue
        return None

    @staticmethod
    def _frame_artwork_into_slot(
        src_im: Image.Image,
        slot_w: int,
        slot_h: int,
        zoom: float = 1.0,
        pan_x: float = 0.0,
        pan_y: float = 0.0,
        bg_rgb: tuple[int, int, int] = (255, 255, 255),
    ) -> Image.Image:
        """
        Resize and crop/position `src_im` inside `(slot_w, slot_h)` using the exact cover-fit +
        pan/zoom formula shared with `static/step6_page_layout.js`.
        """
        rgb_src = src_im.convert("RGB")
        iw, ih = rgb_src.size
        if iw <= 0 or ih <= 0:
            return Image.new("RGB", (slot_w, slot_h), bg_rgb)

        clamped_zoom = max(0.5, min(4.0, float(zoom or 1.0)))
        clamped_pan_x = max(-100.0, min(100.0, float(pan_x or 0.0)))
        clamped_pan_y = max(-100.0, min(100.0, float(pan_y or 0.0)))

        base_scale = max(slot_w / float(iw), slot_h / float(ih))
        final_scale = base_scale * clamped_zoom

        draw_w = max(1, int(round(iw * final_scale)))
        draw_h = max(1, int(round(ih * final_scale)))
        resized = rgb_src.resize((draw_w, draw_h), Image.Resampling.LANCZOS)

        paste_x = int(round((slot_w - draw_w) / 2.0 + (clamped_pan_x / 100.0) * (slot_w * 0.5)))
        paste_y = int(round((slot_h - draw_h) / 2.0 + (clamped_pan_y / 100.0) * (slot_h * 0.5)))

        out = Image.new("RGB", (slot_w, slot_h), bg_rgb)
        out.paste(resized, (paste_x, paste_y))
        return out

    # ------------------------------------------------------------------
    # Vector-Clean 2x Supersampled Speech Bubble & Lettering Engine
    # ------------------------------------------------------------------

    def _render_speech_bubble_onto_page(self, canvas_rgba: Image.Image, bubble: Bubble) -> None:
        """Render a single speech/thought/narration/shout bubble with 2x supersampled anti-aliasing."""
        W, H = canvas_rgba.size
        btype = (bubble.bubble_type or "speech").strip().lower()

        cx = (float(bubble.x) / 100.0) * W
        cy = (float(bubble.y) / 100.0) * H
        bw = max(W * 0.07, (float(bubble.width) / 100.0) * W)
        bh = max(H * 0.035, (float(bubble.height) / 100.0) * H)
        rx, ry = bw / 2.0, bh / 2.0

        has_tail = (
            btype not in ("narration", "sfx")
            and bubble.tail_x is not None
            and bubble.tail_y is not None
        )
        tx = (float(bubble.tail_x) / 100.0) * W if has_tail else cx
        ty = (float(bubble.tail_y) / 100.0) * H if has_tail else cy

        # Determine local patch bounding box in 1x page pixels (with generous padding for spikes/strokes)
        pad = max(48.0, max(bw, bh) * 0.25)
        min_x = max(0, int(math.floor(min(cx - rx, tx) - pad)))
        min_y = max(0, int(math.floor(min(cy - ry, ty) - pad)))
        max_x = min(W, int(math.ceil(max(cx + rx, tx) + pad)))
        max_y = min(H, int(math.ceil(max(cy + ry, ty) + pad)))

        patch_w = max_x - min_x
        patch_h = max_y - min_y
        if patch_w < 8 or patch_h < 8:
            return

        # 2x supersampling factor for crisp anti-aliased vector borders
        SS = 2
        ss_img = Image.new("RGBA", (patch_w * SS, patch_h * SS), (0, 0, 0, 0))
        ss_draw = ImageDraw.Draw(ss_img)

        lcx = (cx - min_x) * SS
        lcy = (cy - min_y) * SS
        lrx = rx * SS
        lry = ry * SS
        ltx = (tx - min_x) * SS
        lty = (ty - min_y) * SS

        stroke_1x = max(4.0, round(W * 0.0024))  # ~6 px at 2480px width
        stroke_ss = int(round(stroke_1x * SS))

        ink_rgba = (12, 12, 16, 255)
        if btype == "narration":
            fill_rgba = (254, 243, 199, 250)  # Classic warm comic narration parchment (#FEF3C7)
        elif btype == "shout":
            fill_rgba = (255, 253, 240, 255)
        else:
            fill_rgba = (255, 255, 255, 252)

        if btype != "sfx":
            self._draw_bubble_shape_2x(
                draw=ss_draw,
                btype=btype,
                cx=lcx,
                cy=lcy,
                rx=lrx,
                ry=lry,
                has_tail=has_tail,
                tx=ltx,
                ty=lty,
                stroke_ss=stroke_ss,
                ink_rgba=ink_rgba,
                fill_rgba=fill_rgba,
            )

        # Downsample 2x vector bubble patch onto 1x RGBA patch with LANCZOS anti-aliasing
        smooth_patch = ss_img.resize((patch_w, patch_h), Image.Resampling.LANCZOS)
        ss_img.close()

        # Render crisp wrapped comic lettering onto smooth_patch
        self._draw_wrapped_bubble_text(
            patch_rgba=smooth_patch,
            bubble=bubble,
            btype=btype,
            local_cx=cx - min_x,
            local_cy=cy - min_y,
            bw=bw,
            bh=bh,
            page_width=W,
        )

        canvas_rgba.alpha_composite(smooth_patch, dest=(min_x, min_y))
        smooth_patch.close()

    @classmethod
    def _draw_bubble_shape_2x(
        cls,
        draw: ImageDraw.ImageDraw,
        btype: str,
        cx: float,
        cy: float,
        rx: float,
        ry: float,
        has_tail: bool,
        tx: float,
        ty: float,
        stroke_ss: int,
        ink_rgba: tuple[int, int, int, int],
        fill_rgba: tuple[int, int, int, int],
    ) -> None:
        """
        Two-pass Minkowski union vector renderer:
          Pass 1 draws every sub-shape expanded by `stroke_ss` in `ink_rgba`.
          Pass 2 draws every sub-shape at nominal geometry in `fill_rgba`.
        Eliminates all internal seam lines between balloon bodies, cloud bumps, and tails.
        """
        if btype == "narration":
            # Crisp rectangular comic narration box
            x0, y0, x1, y1 = cx - rx, cy - ry, cx + rx, cy + ry
            draw.rectangle(
                [x0 - stroke_ss, y0 - stroke_ss, x1 + stroke_ss, y1 + stroke_ss],
                fill=ink_rgba,
            )
            draw.rectangle([x0, y0, x1, y1], fill=fill_rgba)
            return

        if btype == "thought":
            # Scalloped Thought Cloud: center ellipse + 12 perimeter cloud circles + trailing puffs
            cloud_circles: list[tuple[float, float, float]] = []
            num_lobes = 12
            base_lobe_r = min(rx, ry) * 0.34
            for i in range(num_lobes):
                ang = (2.0 * math.pi * i) / num_lobes
                alt = 1.08 if (i % 2 == 0) else 0.92
                bx = cx + math.cos(ang) * (rx * 0.80)
                by = cy + math.sin(ang) * (ry * 0.78)
                cloud_circles.append((bx, by, base_lobe_r * alt))

            puff_circles: list[tuple[float, float, float]] = []
            if has_tail:
                dx, dy = tx - cx, ty - cy
                dist = math.hypot(dx, dy)
                if dist > max(rx, ry) * 0.35:
                    ux, uy = dx / dist, dy / dist
                    start_x = cx + ux * rx * 0.88
                    start_y = cy + uy * ry * 0.88
                    span = max(12.0, math.hypot(tx - start_x, ty - start_y))
                    radii_factors = (0.14, 0.095, 0.06)
                    t_steps = (0.28, 0.62, 0.92)
                    base_dim = min(rx, ry)
                    for t_frac, r_fac in zip(t_steps, radii_factors):
                        px = start_x + (tx - start_x) * t_frac
                        py = start_y + (ty - start_y) * t_frac
                        pr = max(7.0, min(span * 0.25, base_dim * r_fac * 2.1))
                        puff_circles.append((px, py, pr))

            # Pass 1: Ink outline union
            draw.ellipse(
                [cx - rx * 0.84 - stroke_ss, cy - ry * 0.82 - stroke_ss, cx + rx * 0.84 + stroke_ss, cy + ry * 0.82 + stroke_ss],
                fill=ink_rgba,
            )
            for bx, by, br in cloud_circles + puff_circles:
                r_out = br + stroke_ss
                draw.ellipse([bx - r_out, by - r_out, bx + r_out, by + r_out], fill=ink_rgba)

            # Pass 2: Clean interior union
            draw.ellipse(
                [cx - rx * 0.84, cy - ry * 0.82, cx + rx * 0.84, cy + ry * 0.82],
                fill=fill_rgba,
            )
            for bx, by, br in cloud_circles + puff_circles:
                draw.ellipse([bx - br, by - br, bx + br, by + br], fill=fill_rgba)
            return

        if btype == "shout":
            # Jagged multi-spike Shout Burst polygon + optional sharp wedge tail
            num_spikes = 18
            total_verts = num_spikes * 2
            burst_pts: list[tuple[float, float]] = []
            for i in range(total_verts):
                ang = (2.0 * math.pi * i) / total_verts
                if i % 2 == 0:
                    # Outer spike tip (alternating major/minor spikes for organic comic punch)
                    mult = 1.16 if (i % 4 == 0) else 1.07
                else:
                    mult = 0.82
                px = cx + math.cos(ang) * rx * mult
                py = cy + math.sin(ang) * ry * mult
                burst_pts.append((px, py))

            tail_poly = cls._compute_tail_triangle(cx, cy, rx, ry, tx, ty, width_factor=0.11) if has_tail else None

            # Pass 1: Ink border union
            if tail_poly:
                cls._stroke_and_fill_polygon(draw, tail_poly, ink_rgba, stroke_ss)
            cls._stroke_and_fill_polygon(draw, burst_pts, ink_rgba, stroke_ss)

            # Pass 2: Interior fill union
            if tail_poly:
                draw.polygon(tail_poly, fill=fill_rgba)
            draw.polygon(burst_pts, fill=fill_rgba)
            return

        # Default: Speech Oval (and 'whisper')
        tail_poly = cls._compute_tail_triangle(cx, cy, rx, ry, tx, ty, width_factor=0.14) if has_tail else None

        # Pass 1: Ink border union
        if tail_poly:
            cls._stroke_and_fill_polygon(draw, tail_poly, ink_rgba, stroke_ss)
        draw.ellipse(
            [cx - rx - stroke_ss, cy - ry - stroke_ss, cx + rx + stroke_ss, cy + ry + stroke_ss],
            fill=ink_rgba,
        )

        # Pass 2: Interior fill union
        if tail_poly:
            draw.polygon(tail_poly, fill=fill_rgba)
        draw.ellipse([cx - rx, cy - ry, cx + rx, cy + ry], fill=fill_rgba)

    @staticmethod
    def _compute_tail_triangle(
        cx: float,
        cy: float,
        rx: float,
        ry: float,
        tx: float,
        ty: float,
        width_factor: float = 0.14,
    ) -> list[tuple[float, float]] | None:
        """Compute a pointed triangular wedge anchored inside `(cx, cy)` pointing to `(tx, ty)`."""
        dx = tx - cx
        dy = ty - cy
        dist = math.hypot(dx, dy)
        if dist < 8.0:
            return None

        # Only draw tail if tip reaches near or outside the ellipse boundary
        norm_dist = math.hypot(dx / max(1.0, rx), dy / max(1.0, ry))
        if norm_dist < 0.85:
            return None

        ux, uy = dx / dist, dy / dist
        px, py = -uy, ux  # Perpendicular unit vector
        anchor_x = cx + ux * (rx * 0.35)
        anchor_y = cy + uy * (ry * 0.35)
        half_base = max(14.0, min(rx, ry) * width_factor * 1.4)

        b1 = (anchor_x + px * half_base, anchor_y + py * half_base)
        b2 = (anchor_x - px * half_base, anchor_y - py * half_base)
        tip = (tx, ty)
        return [b1, tip, b2]

    @staticmethod
    def _stroke_and_fill_polygon(
        draw: ImageDraw.ImageDraw,
        pts: list[tuple[float, float]],
        color: tuple[int, int, int, int],
        radius: int,
    ) -> None:
        """Fill a polygon and stroke its perimeter + vertices cleanly by `radius` pixels outward."""
        draw.polygon(pts, fill=color)
        closed = list(pts) + [pts[0]]
        draw.line(closed, fill=color, width=max(1, radius * 2), joint="curve")
        for vx, vy in pts:
            draw.ellipse([vx - radius, vy - radius, vx + radius, vy + radius], fill=color)

    def _draw_wrapped_bubble_text(
        self,
        patch_rgba: Image.Image,
        bubble: Bubble,
        btype: str,
        local_cx: float,
        local_cy: float,
        bw: float,
        bh: float,
        page_width: int,
    ) -> None:
        """Word-wrap and auto-size comic dialogue lettering inside the bubble's safe zone."""
        raw_text = (bubble.text or "").strip()
        if not raw_text:
            return

        # Traditional comic lettering uses uppercase for speech/thought/shout balloons
        display_text = raw_text if btype == "narration" else raw_text.upper()

        if btype == "narration":
            safe_w = bw * 0.86
            safe_h = bh * 0.80
        elif btype == "shout":
            safe_w = bw * 0.63
            safe_h = bh * 0.60
        elif btype == "thought":
            safe_w = bw * 0.68
            safe_h = bh * 0.66
        else:
            safe_w = bw * 0.74
            safe_h = bh * 0.72

        safe_w = max(48.0, safe_w)
        safe_h = max(28.0, safe_h)

        draw = ImageDraw.Draw(patch_rgba)
        font_scale = max(0.5, min(2.5, float(getattr(bubble, "font_scale", 1.0) or 1.0)))

        # Base 300-DPI comic lettering size (~44px at 2480px width), scaled by font_scale
        target_start_px = int(round(max(20.0, page_width * 0.0175 * font_scale)))
        if btype in ("shout", "sfx"):
            target_start_px = int(round(target_start_px * 1.15))
        min_px = 16

        chosen_font = self._load_font(min_px)
        chosen_lines: list[str] = [display_text]
        chosen_line_h = float(min_px) * 1.2

        # Step down font size until wrapped lines fit comfortably inside (safe_w, safe_h)
        size_px = target_start_px
        while size_px >= min_px:
            font = self._load_font(size_px)
            lines = self._wrap_text_to_width(draw, display_text, font, safe_w)
            sample_bbox = draw.textbbox((0, 0), "Ay", font=font)
            line_h = max(float(size_px), float(sample_bbox[3] - sample_bbox[1])) * 1.18
            total_h = line_h * len(lines)

            max_line_w = max(
                (float(draw.textbbox((0, 0), ln, font=font)[2] - draw.textbbox((0, 0), ln, font=font)[0]) for ln in lines),
                default=0.0,
            )
            chosen_font = font
            chosen_lines = lines
            chosen_line_h = line_h

            if total_h <= safe_h and max_line_w <= safe_w * 1.04:
                break
            size_px -= 3

        total_block_h = chosen_line_h * len(chosen_lines)
        curr_y = local_cy - total_block_h / 2.0

        text_fill = (17, 17, 22, 255)
        for line in chosen_lines:
            bbox = draw.textbbox((0, 0), line, font=chosen_font)
            lw = float(bbox[2] - bbox[0])
            lx = local_cx - lw / 2.0 - float(bbox[0])
            ly = curr_y - float(bbox[1])
            if btype == "sfx":
                # Draw crisp white halo stroke behind floating SFX text
                draw.text(
                    (lx, ly),
                    line,
                    font=chosen_font,
                    fill=(220, 38, 38, 255),
                    stroke_width=max(3, round(page_width * 0.0025)),
                    stroke_fill=(255, 255, 255, 255),
                )
            else:
                draw.text((lx, ly), line, font=chosen_font, fill=text_fill)
            curr_y += chosen_line_h

    @staticmethod
    def _wrap_text_to_width(
        draw: ImageDraw.ImageDraw,
        text: str,
        font: Any,
        max_width: float,
    ) -> list[str]:
        """Greedy word-wrapper honoring explicit newlines and breaking ultra-long tokens safely."""
        paragraphs = [p.strip() for p in text.splitlines() if p.strip()]
        if not paragraphs:
            return [""]

        lines: list[str] = []
        for para in paragraphs:
            words = para.split()
            current = ""
            for word in words:
                candidate = f"{current} {word}".strip() if current else word
                bbox = draw.textbbox((0, 0), candidate, font=font)
                w = float(bbox[2] - bbox[0])
                if w <= max_width:
                    current = candidate
                else:
                    if current:
                        lines.append(current)
                    # Check if single word itself exceeds max_width
                    wbbox = draw.textbbox((0, 0), word, font=font)
                    if float(wbbox[2] - wbbox[0]) <= max_width or len(word) <= 4:
                        current = word
                    else:
                        chunk = ""
                        for ch in word:
                            test_chunk = chunk + ch
                            cb = draw.textbbox((0, 0), test_chunk + "-", font=font)
                            if float(cb[2] - cb[0]) <= max_width or not chunk:
                                chunk = test_chunk
                            else:
                                lines.append(chunk + "-")
                                chunk = ch
                        current = chunk
            if current:
                lines.append(current)

        return lines or [text]

    @staticmethod
    def _build_comic_info_xml(project: Project, page_count: int) -> str:
        """Generate standard ComicInfo.xml metadata embedded inside CBZ comic archives."""
        now = utc_now()
        writer_names = ", ".join(c.name for c in project.characters[:6])
        return (
            '<?xml version="1.0" encoding="utf-8"?>\n'
            '<ComicInfo xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" '
            'xmlns:xsd="http://www.w3.org/2001/XMLSchema">\n'
            f"  <Title>{xml_escape(project.title)}</Title>\n"
            f"  <Series>{xml_escape(project.title)}</Series>\n"
            "  <Number>1</Number>\n"
            f"  <Summary>{xml_escape(project.synopsis or '')}</Summary>\n"
            f"  <Year>{now.year}</Year>\n"
            f"  <Month>{now.month}</Month>\n"
            f"  <Day>{now.day}</Day>\n"
            "  <Publisher>ComicForge Studio</Publisher>\n"
            f"  <Characters>{xml_escape(writer_names)}</Characters>\n"
            f"  <PageCount>{page_count}</PageCount>\n"
            "</ComicInfo>\n"
        )
