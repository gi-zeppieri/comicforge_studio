"""
File: inpaint_router.py
ComicForge Studio - Step 5 Brush Mask Inpainting & Layer Cutouts ("Genjutsu / Layers") Router.

Endpoints:
  - POST /api/projects/{project_id}/panels/{panel_id}/inpaint
  - POST /api/projects/{project_id}/panels/{panel_id}/cutout
"""

from __future__ import annotations

import asyncio
import base64
import io
import logging
import re
import threading
from typing import Annotated, Any
from uuid import uuid4

from fastapi import APIRouter, Depends, HTTPException, Request, status
from PIL import Image, ImageFilter, UnidentifiedImageError

from ai_engine import AIEngine
from models import (
    LayerCutoutResult,
    PanelCutoutRequest,
    PanelCutoutResponse,
    PanelInpaintRequest,
    PanelInpaintResponse,
    Project,
)
from panel_studio_router import (
    _asset_exists,
    _find_panel,
    build_panel_reference_stack,
)
from storage import StorageManager

logger = logging.getLogger("comicforge.inpaint")

router = APIRouter(prefix="/api/projects/{project_id}", tags=["inpaint-layers"])

_DATA_URI_PREFIX_RE = re.compile(r"^data:image/[a-zA-Z0-9.+-]+;base64,", re.DOTALL)
_REMBG_LOCK = threading.Lock()
_REMBG_SESSION: Any = None


def _get_storage(request: Request) -> StorageManager:
    return request.app.state.storage


def _get_ai_engine(request: Request) -> AIEngine:
    return request.app.state.ai_engine


StorageDep = Annotated[StorageManager, Depends(_get_storage)]
AIEngineDep = Annotated[AIEngine, Depends(_get_ai_engine)]


# ---------------------------------------------------------------------------
# Mask Validation & Layer Extraction Helpers
# ---------------------------------------------------------------------------


def normalize_and_validate_mask_b64(
    raw_mask_input: str,
    target_size: tuple[int, int] | None = None,
) -> str:
    """Decode user PNG mask, ensure at least one pixel is painted, and return binary PNG data URI."""
    cleaned = (raw_mask_input or "").strip()
    if not cleaned:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="mask_base64 is required for masked inpainting.",
        )

    b64_payload = _DATA_URI_PREFIX_RE.sub("", cleaned)
    try:
        mask_bytes = base64.b64decode(b64_payload, validate=False)
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Invalid base64 mask encoding: {exc}",
        ) from exc

    if not mask_bytes:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Decoded mask payload is empty.",
        )

    try:
        with Image.open(io.BytesIO(mask_bytes)) as mask_img:
            mask_img.load()
            if target_size and mask_img.size != target_size:
                mask_img = mask_img.resize(target_size, Image.Resampling.NEAREST)

            if mask_img.mode in ("RGBA", "LA"):
                alpha = mask_img.getchannel("A")
                a_min, a_max = alpha.getextrema()
                gray = alpha if (a_min < 250 and a_max > 0) else mask_img.convert("L")
            else:
                gray = mask_img.convert("L")

            binary = gray.point(lambda p: 255 if p > 24 else 0, mode="L")
    except (UnidentifiedImageError, OSError) as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Mask payload is not a valid PNG image: {exc}",
        ) from exc

    if binary.getbbox() is None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Brush mask is empty — paint over the region you want to edit first.",
        )

    out_buf = io.BytesIO()
    binary.save(out_buf, format="PNG")
    encoded = base64.b64encode(out_buf.getvalue()).decode("ascii")
    return f"data:image/png;base64,{encoded}"


def _get_rembg_session() -> Any:
    """Lazily initialize and cache the ONNX rembg session."""
    global _REMBG_SESSION
    with _REMBG_LOCK:
        if _REMBG_SESSION is None:
            try:
                from rembg import new_session  # type: ignore

                _REMBG_SESSION = new_session()
            except Exception as exc:
                logger.warning("Default rembg.new_session() init note: %s", exc)
                _REMBG_SESSION = False
        return _REMBG_SESSION if _REMBG_SESSION is not False else None


def extract_foreground_and_subject_mask(source_bytes: bytes) -> tuple[bytes, bytes, bool]:
    """Run rembg to produce RGBA foreground PNG bytes (_fg.png) and a dilated binary subject mask."""
    try:
        from rembg import remove  # type: ignore
    except ImportError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="rembg is not installed. Run `pip install rembg onnxruntime`.",
        ) from exc

    session = _get_rembg_session()
    kwargs: dict[str, Any] = {"session": session} if session is not None else {}
    raw_cutout = remove(source_bytes, **kwargs)

    if isinstance(raw_cutout, Image.Image):
        fg_rgba = raw_cutout.convert("RGBA")
    else:
        with Image.open(io.BytesIO(bytes(raw_cutout))) as cut_img:
            cut_img.load()
            fg_rgba = cut_img.convert("RGBA")

    fg_buf = io.BytesIO()
    fg_rgba.save(fg_buf, format="PNG")

    alpha = fg_rgba.getchannel("A")
    binary_subject = alpha.point(lambda a: 255 if a > 20 else 0, mode="L")
    has_subject = binary_subject.getbbox() is not None

    if has_subject:
        min_dim = min(fg_rgba.size)
        kernel = max(9, (min_dim // 55) | 1)
        if kernel % 2 == 0:
            kernel += 1
        dilated = binary_subject.filter(ImageFilter.MaxFilter(size=kernel))
    else:
        dilated = binary_subject

    mask_buf = io.BytesIO()
    dilated.save(mask_buf, format="PNG")
    return fg_buf.getvalue(), mask_buf.getvalue(), has_subject


def pillow_inpaint_clean_background(source_bytes: bytes, mask_png_bytes: bytes) -> bytes:
    """Multi-scale pyramid hole-filling background reconstructor fallback using Pillow."""
    with (
        Image.open(io.BytesIO(source_bytes)) as src_img,
        Image.open(io.BytesIO(mask_png_bytes)) as m_img,
    ):
        src_rgb = src_img.convert("RGB")
        width, height = src_rgb.size
        mask_l = m_img.convert("L")
        if mask_l.size != (width, height):
            mask_l = mask_l.resize((width, height), Image.Resampling.NEAREST)

        if mask_l.getbbox() is None:
            out = io.BytesIO()
            src_rgb.save(out, format="PNG")
            return out.getvalue()

        tiny_w = max(8, width // 24)
        tiny_h = max(8, height // 24)
        working = src_rgb.resize((tiny_w, tiny_h), Image.Resampling.BILINEAR).resize(
            (width, height), Image.Resampling.BICUBIC
        )
        working = working.filter(ImageFilter.GaussianBlur(radius=max(12, min(width, height) // 18)))

        for radius in (
            max(18, min(width, height) // 16),
            max(10, min(width, height) // 32),
            max(5, min(width, height) // 64),
            3,
        ):
            for _ in range(3):
                clamped = Image.composite(working, src_rgb, mask_l)
                working = clamped.filter(ImageFilter.GaussianBlur(radius=radius))

        feathered = mask_l.filter(ImageFilter.GaussianBlur(radius=max(2, min(width, height) // 160)))
        final_bg = Image.composite(working, src_rgb, feathered)

        out = io.BytesIO()
        final_bg.save(out, format="PNG")
        return out.getvalue()


def _build_environment_only_refs(
    storage: StorageManager,
    project: Project,
    location_id: str | None,
    index_offset: int = 4,
) -> tuple[list[str], list[str]]:
    """Return Location + StyleAnchor references (omitting characters) for clean-plate reconstruction."""
    refs: list[str] = []
    roles: list[str] = []

    if location_id:
        loc = next((l for l in project.locations if l.id == location_id), None)
        if loc is not None and _asset_exists(storage, loc.reference_image_path):
            assert loc.reference_image_path is not None
            idx = index_offset + len(refs)
            refs.append(loc.reference_image_path)
            roles.append(
                f"Image {idx} is Location '{loc.name}''s unpopulated establishing reference sheet "
                f"({loc.description or 'match architecture and atmosphere'})."
            )

    valid_style = [
        p for p in (project.style_anchor.reference_image_paths or []) if _asset_exists(storage, p)
    ]
    if valid_style and valid_style[-1] not in refs:
        idx = index_offset + len(refs)
        refs.append(valid_style[-1])
        roles.append(
            f"Image {idx} is the Global StyleAnchor reference image for linework and color shading."
        )

    return refs, roles


# ---------------------------------------------------------------------------
# Step 5 REST Endpoints
# ---------------------------------------------------------------------------


@router.post("/panels/{panel_id}/inpaint", response_model=PanelInpaintResponse)
async def inpaint_panel_candidate(
    project_id: str,
    panel_id: str,
    payload: PanelInpaintRequest,
    storage: StorageDep,
    ai_engine: AIEngineDep,
) -> PanelInpaintResponse:
    """Inpaint a masked region of a panel candidate while locking character Soul ID sheets."""
    pid = storage.validate_project_id(project_id)
    project = storage.load_project(pid)
    panel = _find_panel(project, panel_id)

    requested_base = (
        payload.base_image_path
        or payload.base_image
        or payload.candidate_path
        or panel.approved_image_path
        or (panel.candidates[-1] if panel.candidates else None)
    )
    source_path = (requested_base or "").strip()
    if not source_path or not _asset_exists(storage, source_path):
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Base panel image for inpainting was not found.",
        )

    raw_mask = payload.mask_base64 or payload.mask_image or ""
    source_fs_path = storage.resolve_asset_path(source_path)
    with Image.open(source_fs_path) as src_im:
        base_size = src_im.size

    mask_data_uri = await asyncio.to_thread(normalize_and_validate_mask_b64, raw_mask, base_size)
    chain_flag = (
        payload.chain_continuity if payload.chain_continuity is not None else panel.chain_continuity
    )

    # Image 1 = base panel, Image 2 = binary mask, Image 3 = spatial guide, Images 4..N = references
    ref_paths, role_lines, manifest, fallback_notes = build_panel_reference_stack(
        storage=storage,
        project=project,
        panel=panel,
        chain_continuity=chain_flag,
        index_offset=4,
    )

    role_section = (
        "Reference Sheet Identity & Environment Mapping:\n"
        + "\n".join(f"- {line}" for line in role_lines)
        + "\n\n"
        if role_lines
        else ""
    )
    fallback_section = (
        "Additional Cast & Setting Context:\n"
        + "\n".join(f"- {note}" for note in fallback_notes)
        + "\n\n"
        if fallback_notes
        else ""
    )

    compiled_prompt = (
        f"{project.style_anchor.to_prompt_block()}\n\n"
        f"{role_section}{fallback_section}"
        f"TARGETED MASKED INPAINT INSTRUCTION:\n{payload.edit_prompt.strip()}\n\n"
        "STRICT INPAINT CONSTRAINTS:\n"
        "- Modify ONLY the white masked target area while matching surrounding ink linework, perspective, and lighting.\n"
        "- Preserve exact character facial likeness, hairstyle, and outfit details from the attached Character Turnaround Sheet(s).\n"
        "- Do NOT add speech bubbles, text captions, watermarks, or magenta mask tint."
    )

    inpainted_png = await ai_engine.edit_image(
        base_image=source_path,
        mask_image=mask_data_uri,
        edit_prompt=compiled_prompt,
        reference_images=ref_paths,
    )

    with storage._get_lock(pid):
        latest_project = storage.load_project(pid)
        latest_panel = _find_panel(latest_project, panel_id)

        new_web_path = storage.save_image(
            project_id=pid,
            category="panels",
            image_bytes=inpainted_png,
            filename=f"p{latest_panel.page_number}_{latest_panel.panel_order}_{latest_panel.id}_inpaint_{uuid4().hex[:6]}.png",
        )
        latest_panel.candidates.append(new_web_path)
        latest_panel.last_reference_manifest = manifest
        if payload.auto_approve:
            latest_panel.approved_image_path = new_web_path

        storage.save_project(latest_project)

    return PanelInpaintResponse(
        panel=latest_panel,
        new_candidate_path=new_web_path,
        base_image_path=source_path,
    )


@router.post("/panels/{panel_id}/cutout", response_model=PanelCutoutResponse)
async def cutout_panel_layers(
    project_id: str,
    panel_id: str,
    storage: StorageDep,
    ai_engine: AIEngineDep,
    payload: PanelCutoutRequest | None = None,
) -> PanelCutoutResponse:
    """Extract foreground subject as transparent PNG (_fg.png) and clean background plate (_bg.png)."""
    pid = storage.validate_project_id(project_id)
    req = payload or PanelCutoutRequest()

    project = storage.load_project(pid)
    panel = _find_panel(project, panel_id)

    requested_source = (
        req.base_image_path
        or req.source_image_path
        or req.candidate_path
        or panel.approved_image_path
        or (panel.candidates[-1] if panel.candidates else None)
    )
    source_path = (requested_source or "").strip()
    if not source_path or not _asset_exists(storage, source_path):
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Panel image for layer cutout was not found.",
        )

    source_bytes = storage.resolve_asset_path(source_path).read_bytes()
    fg_png_bytes, dilated_mask_bytes, has_subject = await asyncio.to_thread(
        extract_foreground_and_subject_mask,
        source_bytes,
    )

    bg_png_bytes: bytes | None = None
    bg_method = "local_inpaint"

    if not has_subject:
        bg_png_bytes = source_bytes
        bg_method = "original_plate"
    elif req.use_ai_background and ai_engine.is_configured:
        try:
            mask_data_uri = "data:image/png;base64," + base64.b64encode(dilated_mask_bytes).decode("ascii")
            env_refs, env_roles = _build_environment_only_refs(
                storage=storage,
                project=project,
                location_id=panel.location_id,
                index_offset=4,
            )
            env_role_text = "\n".join(f"- {r}" for r in env_roles) + "\n\n" if env_roles else ""
            bg_prompt = (
                f"{project.style_anchor.to_prompt_block()}\n\n"
                f"{env_role_text}"
                "CLEAN BACKGROUND PLATE RECONSTRUCTION:\n"
                "Completely remove the foreground character(s) and figures inside the white masked silhouette, "
                "and seamlessly reconstruct the occluded background architecture, scenery, lighting, and textures "
                "behind them with zero people, characters, speech bubbles, or magenta tint."
            )
            bg_png_bytes = await ai_engine.edit_image(
                base_image=source_path,
                mask_image=mask_data_uri,
                edit_prompt=bg_prompt,
                reference_images=env_refs,
            )
            bg_method = "gemini_inpaint"
        except Exception as exc:
            logger.warning("Gemini clean-plate inpaint fell back to local Pillow inpaint: %s", exc)
            bg_png_bytes = None

    if bg_png_bytes is None:
        bg_png_bytes = await asyncio.to_thread(
            pillow_inpaint_clean_background,
            source_bytes,
            dilated_mask_bytes,
        )
        bg_method = "local_inpaint"

    uid = uuid4().hex[:6]
    base_stem = f"p{panel.page_number}_{panel.panel_order}_{panel.id}_{uid}"

    with storage._get_lock(pid):
        latest_project = storage.load_project(pid)
        latest_panel = _find_panel(latest_project, panel_id)

        fg_web_path = storage.save_image(
            project_id=pid,
            category="exports",
            image_bytes=fg_png_bytes,
            filename=f"{base_stem}_fg.png",
        )
        bg_web_path = storage.save_image(
            project_id=pid,
            category="exports",
            image_bytes=bg_png_bytes,
            filename=f"{base_stem}_bg.png",
        )

        cutout_record = LayerCutoutResult(
            source_image_path=source_path,
            foreground_image_path=fg_web_path,
            background_image_path=bg_web_path,
            bg_method=bg_method,
        )
        latest_panel.layer_cutouts[source_path] = cutout_record
        latest_panel.latest_cutout = cutout_record
        storage.save_project(latest_project)

    return PanelCutoutResponse(
        panel=latest_panel,
        source_image_path=source_path,
        foreground_image_path=fg_web_path,
        background_image_path=bg_web_path,
        bg_method=bg_method,
        cutout=cutout_record,
    )
