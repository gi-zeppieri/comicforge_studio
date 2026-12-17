"""
File: main.py
ComicForge Studio - FastAPI Application Entrypoint (Steps 1-6 Complete).

Serves:
  - Project CRUD (/api/projects)
  - Global StyleAnchor endpoints (/api/projects/{project_id}/style...)
  - Character "Soul ID" & 4-View Turnaround endpoints (/api/projects/{project_id}/characters...)
  - Location Reference Sheet endpoints (/api/projects/{project_id}/locations...)
  - Step 3 Script-to-Storyboard & Reference Router endpoints (via storyboard_router)
  - /workspace/* mounted static asset directory & / zero-build dark-mode Studio UI
"""

from __future__ import annotations

import asyncio
from contextlib import asynccontextmanager
from datetime import datetime
import hashlib
import io
import json
import logging
import os
from pathlib import Path
import shutil
from typing import Annotated, Any
from uuid import uuid4

from fastapi import Depends, FastAPI, File, HTTPException, Query, Request, UploadFile, status
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles
from PIL import Image, UnidentifiedImageError
from pydantic import BaseModel, Field
import uvicorn

from ai_engine import AIEngine, AIEngineConfigError, AIEngineError, AIEngineOfflineError
from exporter import ComicExporter
from models import (
    Character,
    Location,
    Page,
    PageLayoutSaveRequest,
    Project,
    ProjectCreateRequest,
    ProjectExportRequest,
    ProjectExportResponse,
    ProjectSummary,
    StyleAnchor,
)
from storage import (
    InvalidPathError,
    ProjectNotFoundError,
    StorageError,
    StorageManager,
)
from inpaint_router import router as inpaint_router
from panel_studio_router import router as panel_studio_router
from storyboard_router import router as storyboard_router

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
)
logger = logging.getLogger("comicforge.api")

BASE_DIR = Path(__file__).resolve().parent
WORKSPACE_DIR = Path(os.getenv("COMICFORGE_WORKSPACE_DIR", BASE_DIR / "workspace")).resolve()
STATIC_DIR = Path(os.getenv("COMICFORGE_STATIC_DIR", BASE_DIR / "static")).resolve()

WORKSPACE_DIR.mkdir(parents=True, exist_ok=True)
STATIC_DIR.mkdir(parents=True, exist_ok=True)


# ---------------------------------------------------------------------------
# Step 2 Request Payloads
# ---------------------------------------------------------------------------


class StyleGenerateRequest(BaseModel):
    """Payload for generating a visual style anchor sample image."""

    subject_prompt: str = Field(
        default=(
            "Dramatic establishing comic book keyframe showcasing signature inking, "
            "color grading, lighting contrast, and texture treatment"
        ),
        min_length=3,
        max_length=1500,
    )
    aspect_ratio: str = Field(default="16:9")


class CharacterCreateRequest(BaseModel):
    """Payload for creating a new cast member."""

    name: str = Field(..., min_length=1, max_length=120)
    immutable_traits: str = Field(default="", max_length=2000)
    default_outfit: str = Field(default="", max_length=2000)


class CharacterUpdateRequest(BaseModel):
    """Payload for updating a character's metadata or lock state."""

    name: str | None = Field(default=None, min_length=1, max_length=120)
    immutable_traits: str | None = Field(default=None, max_length=2000)
    default_outfit: str | None = Field(default=None, max_length=2000)
    is_locked: bool | None = None


class LockToggleRequest(BaseModel):
    """Explicit lock state payload."""

    is_locked: bool


class OfflineModeToggleRequest(BaseModel):
    """Explicit offline / local-only mode toggle payload."""

    offline: bool


class ProjectSaveAsRequest(BaseModel):
    """Payload for cloning ('Save As') an existing project into a new independent workspace."""

    title: str = Field(..., min_length=1, max_length=160)
    synopsis: str | None = Field(default=None, max_length=3000)
    clone_mode: str = Field(
        default="full",
        pattern="^(full|restyle|new_issue)$",
        description=(
            "full: copy everything including all generated images; "
            "restyle: keep cast, world, script, storyboard & bubbles but clear generated images for a new art style; "
            "new_issue: keep style bible, locked cast & location sheets, reset script & pages for next issue."
        ),
    )
    style_anchor_override: StyleAnchor | None = Field(default=None)
    project_snapshot: Project | None = Field(default=None)


class GenerateSheetRequest(BaseModel):
    """Optional extra art-direction notes when generating or regenerating a sheet."""

    extra_instructions: str = Field(default="", max_length=1500)


class RateLimitConfigRequest(BaseModel):
    """Payload for configuring the image generation quota pacer."""

    rpm: int = Field(..., ge=1, le=60)
    min_post_gap_sec: float | None = Field(default=None, ge=0.5, le=30.0)
    adaptive: bool = Field(default=True)


class StyleRefsRestyleRequest(BaseModel):
    """Payload for restyling attached StyleAnchor reference images to match updated StyleAnchor."""

    force: bool = Field(default=False)
    extra_instructions: str = Field(default="", max_length=1500)


class CharacterRestyleRequest(BaseModel):
    """Payload for pose-preserving restyle of a character's turnaround and/or expression sheet."""

    target: str = Field(default="both", pattern="^(both|turnaround|expressions)$")
    extra_instructions: str = Field(default="", max_length=1500)


class PanelRestyleRequest(BaseModel):
    """Payload for pose- & framing-preserving restyle of an existing panel take."""

    candidate_path: str | None = Field(default=None)
    auto_approve: bool = Field(default=True)
    extra_instructions: str = Field(default="", max_length=1500)


class CharacterSheetSelectRequest(BaseModel):
    """Payload for selecting any existing turnaround/expression image version on disk."""

    path: str = Field(..., min_length=3, max_length=600)
    view: str = Field(default="turnaround", pattern="^(turnaround|expressions)$")


class AssetPathSelectRequest(BaseModel):
    """Payload for selecting/attaching an existing location or style reference image on disk."""

    path: str = Field(..., min_length=3, max_length=600)


class PanelTakeSelectRequest(BaseModel):
    """Payload for selecting/restoring an existing panel candidate image on disk."""

    path: str = Field(..., min_length=3, max_length=600)
    approve: bool = Field(default=False)


class LocationCreateRequest(BaseModel):
    """Payload for creating a recurring comic location."""

    name: str = Field(..., min_length=1, max_length=140)
    description: str = Field(default="", max_length=2500)


class LocationUpdateRequest(BaseModel):
    """Payload for updating a recurring comic location."""

    name: str | None = Field(default=None, min_length=1, max_length=140)
    description: str | None = Field(default=None, max_length=2500)
    is_locked: bool | None = None


# ---------------------------------------------------------------------------
# Lifespan & App Initialization
# ---------------------------------------------------------------------------


@asynccontextmanager
async def lifespan(app: FastAPI):
    """Initialize and tear down shared StorageManager and AIEngine instances."""
    storage = StorageManager(base_dir=WORKSPACE_DIR)
    ai_engine = AIEngine(workspace_dir=WORKSPACE_DIR)

    app.state.storage = storage
    app.state.ai_engine = ai_engine

    logger.info(
        "ComicForge Studio ready | workspace=%s | gemini_key_configured=%s | image_model=%s | text_model=%s",
        WORKSPACE_DIR,
        ai_engine.is_configured,
        ai_engine.image_model,
        ai_engine.text_model,
    )
    try:
        yield
    finally:
        await ai_engine.aclose()


app = FastAPI(
    title="ComicForge Studio API",
    description="Local AI comic creation studio backend powered by FastAPI and google-genai.",
    version="1.0.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


# ---------------------------------------------------------------------------
# Dependency Injection & Helpers
# ---------------------------------------------------------------------------


def get_storage(request: Request) -> StorageManager:
    """Provide the workspace StorageManager instance."""
    return request.app.state.storage


def get_ai_engine(request: Request) -> AIEngine:
    """Provide the Google GenAI AIEngine instance."""
    return request.app.state.ai_engine


StorageDep = Annotated[StorageManager, Depends(get_storage)]
AIEngineDep = Annotated[AIEngine, Depends(get_ai_engine)]


async def _read_validated_png_upload(upload: UploadFile) -> bytes:
    """Read an uploaded image file, validate with Pillow, and normalize to PNG bytes."""
    raw = await upload.read()
    if not raw:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Uploaded file is empty.",
        )
    try:
        with Image.open(io.BytesIO(raw)) as img:
            img.load()
            converted = img.convert("RGBA") if img.mode in ("RGBA", "LA", "P") else img.convert("RGB")
            buf = io.BytesIO()
            converted.save(buf, format="PNG")
            return buf.getvalue()
    except (UnidentifiedImageError, OSError) as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Invalid image file uploaded: {exc}",
        ) from exc


def _find_character(project: Project, character_id: str) -> Character:
    for char in project.characters:
        if char.id == character_id:
            return char
    raise HTTPException(
        status_code=status.HTTP_404_NOT_FOUND,
        detail=f"Character '{character_id}' not found in project '{project.id}'.",
    )


def _find_location(project: Project, location_id: str) -> Location:
    for loc in project.locations:
        if loc.id == location_id:
            return loc
    raise HTTPException(
        status_code=status.HTTP_404_NOT_FOUND,
        detail=f"Location '{location_id}' not found in project '{project.id}'.",
    )


def _valid_style_refs(storage: StorageManager, style_anchor: StyleAnchor) -> list[str]:
    """Filter style reference paths to ones that currently exist on disk."""
    valid: list[str] = []
    for path in style_anchor.reference_image_paths:
        try:
            storage.resolve_asset_path(path)
            valid.append(path)
        except (FileNotFoundError, InvalidPathError):
            logger.warning("Skipping missing style reference image: %s", path)
    return valid


def _normalize_style_token(val: str | None) -> str:
    return " ".join(str(val or "").strip().lower().split())


def _compute_style_fingerprint(style_anchor: StyleAnchor) -> str:
    """Compute a deterministic 12-char hash of the visual medium & palette rules."""
    payload = "|".join(
        [
            _normalize_style_token(style_anchor.art_style),
            _normalize_style_token(style_anchor.color_palette),
            _normalize_style_token(style_anchor.lighting_mood),
            _normalize_style_token(style_anchor.line_weight),
            _normalize_style_token(style_anchor.shading_style),
            _normalize_style_token(style_anchor.negative_prompt),
        ]
    )
    return hashlib.sha256(payload.encode("utf-8")).hexdigest()[:12]


def _style_sync_file(project_id: str) -> Path:
    return (WORKSPACE_DIR / project_id / "style_sync.json").resolve()


def _collect_all_project_images(project: Project) -> list[str]:
    paths: list[str] = []
    for p in project.style_anchor.reference_image_paths or []:
        if p and p.strip():
            paths.append(p.strip())
    for ch in project.characters or []:
        if ch.turnaround_image_path:
            paths.append(ch.turnaround_image_path.strip())
        if getattr(ch, "expression_sheet_path", None):
            paths.append(ch.expression_sheet_path.strip())
    for loc in project.locations or []:
        if loc.reference_image_path:
            paths.append(loc.reference_image_path.strip())
    for pn in project.panels or []:
        if pn.approved_image_path:
            paths.append(pn.approved_image_path.strip())
        for cand in pn.candidates or []:
            if cand and cand.strip():
                paths.append(cand.strip())
    return list(dict.fromkeys(paths))


def _write_style_ledger(project_id: str, ledger: dict[str, Any]) -> None:
    fpath = _style_sync_file(project_id)
    if not fpath.parent.is_dir():
        return
    tmp_path = fpath.with_suffix(".json.tmp")
    tmp_path.write_text(json.dumps(ledger, indent=2), encoding="utf-8")
    tmp_path.replace(fpath)


def _load_or_init_style_ledger(project: Project) -> dict[str, Any]:
    """Load or initialize workspace/{project_id}/style_sync.json and stamp newly created images."""
    current_fp = _compute_style_fingerprint(project.style_anchor)
    fpath = _style_sync_file(project.id)
    all_imgs = _collect_all_project_images(project)

    if not fpath.is_file():
        ledger: dict[str, Any] = {
            "current_fingerprint": current_fp,
            "previous_fingerprint": None,
            "style_change_count": 0,
            "image_fingerprints": {img: current_fp for img in all_imgs},
        }
        _write_style_ledger(project.id, ledger)
        return ledger

    try:
        ledger = json.loads(fpath.read_text(encoding="utf-8"))
        if not isinstance(ledger, dict):
            raise ValueError("Invalid ledger root")
    except Exception:
        ledger = {
            "current_fingerprint": current_fp,
            "previous_fingerprint": None,
            "style_change_count": 0,
            "image_fingerprints": {img: current_fp for img in all_imgs},
        }
        _write_style_ledger(project.id, ledger)
        return ledger

    fp_map = ledger.get("image_fingerprints")
    if not isinstance(fp_map, dict):
        fp_map = {}
        ledger["image_fingerprints"] = fp_map

    recorded_current = str(ledger.get("current_fingerprint") or current_fp)
    dirty = False

    for img in all_imgs:
        if img not in fp_map:
            fp_map[img] = recorded_current
            dirty = True

    if recorded_current != current_fp:
        ledger["previous_fingerprint"] = recorded_current
        ledger["current_fingerprint"] = current_fp
        ledger["style_change_count"] = int(ledger.get("style_change_count") or 0) + 1
        dirty = True

    if dirty:
        _write_style_ledger(project.id, ledger)
    return ledger


def _stamp_project_images(project: Project, paths: list[str], fingerprint: str | None = None) -> dict[str, Any]:
    ledger = _load_or_init_style_ledger(project)
    fp = fingerprint or _compute_style_fingerprint(project.style_anchor)
    fp_map = ledger.setdefault("image_fingerprints", {})
    for p in paths:
        if p and p.strip():
            fp_map[p.strip()] = fp
    _write_style_ledger(project.id, ledger)
    return ledger


def _synced_style_refs(
    storage: StorageManager,
    project: Project,
    ledger: dict[str, Any] | None = None,
) -> list[str]:
    """Return existing StyleAnchor reference images that match the CURRENT StyleAnchor fingerprint."""
    active_ledger = ledger or _load_or_init_style_ledger(project)
    current_fp = _compute_style_fingerprint(project.style_anchor)
    fp_map: dict[str, str] = active_ledger.get("image_fingerprints") or {}
    valid = _valid_style_refs(storage, project.style_anchor)
    return [p for p in valid if fp_map.get(p, current_fp) == current_fp]


def _is_monochrome_target_style(style_anchor: StyleAnchor) -> bool:
    """Return True when the target StyleAnchor specifies a monochrome/pencil/graphite/B&W medium."""
    if str(style_anchor.shading_style or "").strip().lower() == "screentone_bw":
        return True
    combined = f"{style_anchor.art_style} {style_anchor.color_palette}".lower()
    mono_markers = (
        "monochrome",
        "black-and-white",
        "black and white",
        "uncolored",
        "zero color",
        "non-photo blue",
        "graphite gray",
        "graphite pencil lineart",
        "grayscale",
    )
    return any(m in combined for m in mono_markers)


_ALLOWED_IMAGE_SUFFIXES = {".png", ".jpg", ".jpeg", ".webp"}


def _resolve_project_image_strict(project_id: str, raw_web_path: str) -> tuple[Path, str]:
    """
    Validate and resolve a `/workspace/{project_id}/...` image path strictly inside the
    project's workspace directory. Returns `(resolved_filesystem_path, canonical_web_path)`.
    """
    cleaned = (raw_web_path or "").strip()
    if not cleaned:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Image path is empty.")

    proj_dir = (WORKSPACE_DIR / project_id).resolve()
    if cleaned.startswith("/workspace/"):
        rel_ws = cleaned.removeprefix("/workspace/")
        candidate = (WORKSPACE_DIR / rel_ws).resolve()
    elif cleaned.startswith("workspace/"):
        rel_ws = cleaned.removeprefix("workspace/")
        candidate = (WORKSPACE_DIR / rel_ws).resolve()
    else:
        candidate = (proj_dir / cleaned.lstrip("/")).resolve()

    try:
        rel_inside_proj = candidate.relative_to(proj_dir)
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Path '{raw_web_path}' does not belong to project '{project_id}'.",
        ) from exc

    if candidate.suffix.lower() not in _ALLOWED_IMAGE_SUFFIXES:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Refusing operation on non-image file '{candidate.name}'.",
        )

    canonical_web = f"/workspace/{project_id}/{rel_inside_proj.as_posix()}"
    return candidate, canonical_web


def _classify_asset_kind(filename: str) -> str:
    lower = filename.lower()
    if "_restyle_" in lower:
        return "Restyled"
    if "_inpaint_" in lower:
        return "Inpainted"
    if "_autofix_" in lower:
        return "Auto-Fixed"
    if lower.startswith("style_ref_"):
        return "Uploaded"
    return "Generated"


def _scan_ordered_asset_versions(
    project_id: str,
    category: str,
    prefixes: tuple[str, ...] = (),
    substring_match: str | None = None,
    explicit_paths: list[str | None] | None = None,
    active_paths: set[str] | None = None,
    fp_map: dict[str, str] | None = None,
    current_fp: str = "",
) -> list[dict[str, Any]]:
    """
    Scan `workspace/{project_id}/{category}` (plus any explicit/history paths) and return
    a chronologically ordered list (#1 oldest -> #N newest) of created image files on disk.
    """
    proj_dir = (WORKSPACE_DIR / project_id).resolve()
    folder = (proj_dir / category).resolve()
    active_set = {p.strip() for p in (active_paths or set()) if p and p.strip()}
    fps = fp_map or {}

    found_by_web: dict[str, tuple[float, Path]] = {}

    if folder.is_dir():
        for f in folder.iterdir():
            if not f.is_file() or f.suffix.lower() not in _ALLOWED_IMAGE_SUFFIXES:
                continue
            lower_name = f.name.lower()
            if lower_name.endswith(("_fg.png", "_bg.png", "_mask.png")):
                continue
            matched = False
            if prefixes and any(f.name.startswith(pref) for pref in prefixes):
                matched = True
            elif substring_match and substring_match in f.name:
                matched = True
            if not matched:
                continue
            try:
                mtime = f.stat().st_mtime
            except OSError:
                mtime = 0.0
            web_p = f"/workspace/{project_id}/{category}/{f.name}"
            found_by_web[web_p] = (mtime, f)

    for raw_p in explicit_paths or []:
        if not raw_p or not raw_p.strip():
            continue
        try:
            f_path, canonical_web = _resolve_project_image_strict(project_id, raw_p)
        except HTTPException:
            continue
        if canonical_web not in found_by_web and f_path.is_file():
            try:
                mtime = f_path.stat().st_mtime
            except OSError:
                mtime = 0.0
            found_by_web[canonical_web] = (mtime, f_path)

    sorted_items = sorted(
        found_by_web.items(),
        key=lambda kv: (round(kv[1][0], 3), kv[1][1].name),
    )

    versions: list[dict[str, Any]] = []
    for idx, (web_p, (mtime, f_path)) in enumerate(sorted_items, start=1):
        created_label = (
            datetime.fromtimestamp(mtime).strftime("%b %d, %H:%M:%S")
            if mtime > 0
            else "Unknown time"
        )
        in_sync = (fps.get(web_p, current_fp) == current_fp) if current_fp else True
        versions.append(
            {
                "index": idx,
                "path": web_p,
                "filename": f_path.name,
                "kind": _classify_asset_kind(f_path.name),
                "created_label": created_label,
                "in_current_style": in_sync,
                "is_active": web_p in active_set,
            }
        )
    return versions


def _push_asset_history(project: Project, key: str, old_path: str | None) -> None:
    """Record a known image path for an asset in style_sync.json so custom filenames remain tracked."""
    if not old_path or not old_path.strip():
        return
    ledger = _load_or_init_style_ledger(project)
    hist = ledger.setdefault("asset_history", {})
    stack: list[str] = list(hist.get(key) or [])
    cleaned = old_path.strip()
    if cleaned not in stack:
        stack.append(cleaned)
    hist[key] = stack[-30:]
    _write_style_ledger(project.id, ledger)


def _purge_path_from_style_ledger(project: Project, web_path: str) -> dict[str, Any]:
    """Remove a deleted image's fingerprint and history entries from style_sync.json."""
    ledger = _load_or_init_style_ledger(project)
    cleaned = (web_path or "").strip()
    fp_map = ledger.get("image_fingerprints")
    if isinstance(fp_map, dict):
        fp_map.pop(cleaned, None)
    hist = ledger.get("asset_history")
    if isinstance(hist, dict):
        for k, v in list(hist.items()):
            if isinstance(v, list):
                hist[k] = [p for p in v if p != cleaned]
    _write_style_ledger(project.id, ledger)
    return ledger


def _pick_neighbor_version_after_delete(
    versions_before: list[dict[str, Any]],
    deleted_web_path: str,
) -> str | None:
    """When the active version is deleted from disk, select the closest surviving version (preferring previous, else next)."""
    remaining = [v["path"] for v in versions_before if v["path"] != deleted_web_path]
    if not remaining:
        return None
    del_indices = [i for i, v in enumerate(versions_before) if v["path"] == deleted_web_path]
    if not del_indices:
        return remaining[-1]
    idx = del_indices[0]
    if idx > 0 and (idx - 1) < len(versions_before):
        prev_candidate = versions_before[idx - 1]["path"]
        if prev_candidate in remaining:
            return prev_candidate
    if idx < len(remaining):
        return remaining[idx]
    return remaining[-1]


def _save_panel_image_safe(
    storage: StorageManager,
    project_id: str,
    image_bytes: bytes,
    filename: str,
) -> str:
    try:
        return storage.save_image(
            project_id=project_id,
            category="panels",
            image_bytes=image_bytes,
            filename=filename,
        )
    except Exception:
        panels_dir = (WORKSPACE_DIR / project_id / "panels").resolve()
        panels_dir.mkdir(parents=True, exist_ok=True)
        out_path = panels_dir / filename
        out_path.write_bytes(image_bytes)
        return f"/workspace/{project_id}/panels/{filename}"


def _build_style_sync_report(
    project: Project,
    ledger: dict[str, Any] | None = None,
) -> dict[str, Any]:
    active_ledger = ledger or _load_or_init_style_ledger(project)
    current_fp = _compute_style_fingerprint(project.style_anchor)
    fp_map: dict[str, str] = active_ledger.get("image_fingerprints") or {}

    def is_stale(path: str | None) -> bool:
        if not path or not path.strip():
            return False
        return fp_map.get(path.strip(), current_fp) != current_fp

    asset_hist: dict[str, list[str]] = active_ledger.get("asset_history") or {}

    style_paths = [p for p in (project.style_anchor.reference_image_paths or []) if p]
    stale_style_paths = [p for p in style_paths if is_stale(p)]
    style_versions = _scan_ordered_asset_versions(
        project_id=project.id,
        category="exports",
        prefixes=("style_anchor_", "style_ref_"),
        explicit_paths=list(style_paths) + list(asset_hist.get("style_refs") or []),
        active_paths=set(style_paths),
        fp_map=fp_map,
        current_fp=current_fp,
    )

    char_items: list[dict[str, Any]] = []
    char_total_assets = 0
    char_stale_assets = 0
    for ch in project.characters or []:
        has_turn = bool(ch.turnaround_image_path)
        turn_stale = is_stale(ch.turnaround_image_path) if has_turn else False
        expr_path = getattr(ch, "expression_sheet_path", None)
        has_expr = bool(expr_path)
        expr_stale = is_stale(expr_path) if has_expr else False

        if has_turn:
            char_total_assets += 1
            if turn_stale:
                char_stale_assets += 1
        if has_expr:
            char_total_assets += 1
            if expr_stale:
                char_stale_assets += 1

        turn_versions = _scan_ordered_asset_versions(
            project_id=project.id,
            category="cast",
            prefixes=(f"{ch.id}_turnaround_",),
            explicit_paths=[ch.turnaround_image_path] + list(asset_hist.get(f"char_turn:{ch.id}") or []),
            active_paths={ch.turnaround_image_path} if ch.turnaround_image_path else set(),
            fp_map=fp_map,
            current_fp=current_fp,
        )
        expr_versions = _scan_ordered_asset_versions(
            project_id=project.id,
            category="cast",
            prefixes=(f"{ch.id}_expressions_",),
            explicit_paths=[expr_path] + list(asset_hist.get(f"char_expr:{ch.id}") or []),
            active_paths={expr_path} if expr_path else set(),
            fp_map=fp_map,
            current_fp=current_fp,
        )

        char_items.append(
            {
                "id": ch.id,
                "name": ch.name,
                "is_locked": bool(ch.is_locked),
                "has_turnaround": has_turn,
                "turnaround_path": ch.turnaround_image_path,
                "turnaround_out_of_sync": turn_stale,
                "turnaround_versions": turn_versions,
                "has_expressions": has_expr,
                "expression_path": expr_path,
                "expressions_out_of_sync": expr_stale,
                "expression_versions": expr_versions,
                "any_out_of_sync": bool(turn_stale or expr_stale),
            }
        )

    loc_items: list[dict[str, Any]] = []
    loc_total_assets = 0
    loc_stale_assets = 0
    for loc in project.locations or []:
        has_ref = bool(loc.reference_image_path)
        ref_stale = is_stale(loc.reference_image_path) if has_ref else False
        if has_ref:
            loc_total_assets += 1
            if ref_stale:
                loc_stale_assets += 1
        loc_versions = _scan_ordered_asset_versions(
            project_id=project.id,
            category="locations",
            prefixes=(f"{loc.id}_ref_",),
            explicit_paths=[loc.reference_image_path] + list(asset_hist.get(f"loc_ref:{loc.id}") or []),
            active_paths={loc.reference_image_path} if loc.reference_image_path else set(),
            fp_map=fp_map,
            current_fp=current_fp,
        )
        loc_items.append(
            {
                "id": loc.id,
                "name": loc.name,
                "is_locked": bool(loc.is_locked),
                "has_reference": has_ref,
                "reference_path": loc.reference_image_path,
                "reference_out_of_sync": ref_stale,
                "reference_versions": loc_versions,
            }
        )

    ordered_panels = sorted(
        list(project.panels or []),
        key=lambda p: (int(p.page_number), int(p.panel_order)),
    )
    panel_items: list[dict[str, Any]] = []
    panel_total_assets = 0
    panel_stale_assets = 0
    for pn in ordered_panels:
        cands = list(pn.candidates or [])
        active_img = pn.approved_image_path or (cands[-1] if cands else None)
        has_img = bool(active_img)
        active_stale = is_stale(active_img) if has_img else False
        if has_img:
            panel_total_assets += 1
            if active_stale:
                panel_stale_assets += 1
        cand_sync = {c: (not is_stale(c)) for c in cands if c}
        panel_versions = _scan_ordered_asset_versions(
            project_id=project.id,
            category="panels",
            prefixes=(f"{pn.id}_",),
            substring_match=pn.id,
            explicit_paths=cands + [pn.approved_image_path] + list(asset_hist.get(f"panel:{pn.id}") or []),
            active_paths={active_img} if active_img else set(),
            fp_map=fp_map,
            current_fp=current_fp,
        )
        panel_items.append(
            {
                "id": pn.id,
                "page_number": pn.page_number,
                "panel_order": pn.panel_order,
                "source_image_path": active_img,
                "is_approved": bool(pn.approved_image_path),
                "out_of_sync": active_stale,
                "candidate_in_sync": cand_sync,
                "versions": panel_versions,
            }
        )

    total_assets = len(style_paths) + char_total_assets + loc_total_assets + panel_total_assets
    out_of_sync_count = (
        len(stale_style_paths) + char_stale_assets + loc_stale_assets + panel_stale_assets
    )

    return {
        "project_id": project.id,
        "current_fingerprint": current_fp,
        "previous_fingerprint": active_ledger.get("previous_fingerprint"),
        "style_change_count": int(active_ledger.get("style_change_count") or 0),
        "total_existing_assets": total_assets,
        "out_of_sync_count": out_of_sync_count,
        "has_out_of_sync_art": out_of_sync_count > 0,
        "counts": {
            "style_refs": {"total": len(style_paths), "out_of_sync": len(stale_style_paths)},
            "characters": {"total": char_total_assets, "out_of_sync": char_stale_assets},
            "locations": {"total": loc_total_assets, "out_of_sync": loc_stale_assets},
            "panels": {"total": panel_total_assets, "out_of_sync": panel_stale_assets},
        },
        "style_refs": {
            "paths": style_paths,
            "out_of_sync_paths": stale_style_paths,
            "versions": style_versions,
        },
        "characters": char_items,
        "locations": loc_items,
        "panels": panel_items,
    }


def _build_turnaround_prompt(
    style_anchor: StyleAnchor,
    character: Character,
    extra_instructions: str = "",
) -> str:
    """Construct a deterministic 4-view Character Turnaround Model Sheet prompt."""
    traits = character.immutable_traits.strip() or "Distinctive comic protagonist features"
    outfit = character.default_outfit.strip() or "Signature everyday comic outfit"
    extra = f"\nAdditional Art Direction: {extra_instructions.strip()}" if extra_instructions.strip() else ""

    return (
        f"{style_anchor.to_prompt_block()}\n\n"
        "TASK: Create a clean, professional 4-view Character Turnaround Model Sheet arranged horizontally "
        "left-to-right across a single wide frame.\n"
        "VIEWS REQUIRED (left to right, full-body head-to-toe, aligned on the same horizontal ground line "
        "at identical scale and height):\n"
        "1. Full-body FRONT view (neutral relaxed standing A-pose, looking straight ahead)\n"
        "2. Full-body THREE-QUARTER (3/4) front view\n"
        "3. Full-body SIDE PROFILE view\n"
        "4. Full-body BACK view\n\n"
        f"CHARACTER NAME: {character.name}\n"
        f"IMMUTABLE PHYSICAL TRAITS (must match identically across all 4 views): {traits}\n"
        f"DEFAULT OUTFIT & ACCESSORIES (must match identically across all 4 views): {outfit}"
        f"{extra}\n\n"
        "STRICT CONSTRAINTS:\n"
        "- Plain, solid neutral light-gray studio background (#E4E4E7) with zero background scenery or props.\n"
        "- Crisp, unobstructed full-body silhouettes from top of head/hair to soles of footwear in every view.\n"
        "- Strictly NO text, NO captions, NO view labels, NO watermarks, NO speech bubbles, and NO comic panel borders."
    )


def _build_expression_prompt(
    style_anchor: StyleAnchor,
    character: Character,
    extra_instructions: str = "",
) -> str:
    """Construct a 6-expression Character Facial Expression Sheet prompt."""
    traits = character.immutable_traits.strip() or "Consistent facial features"
    outfit = character.default_outfit.strip() or "Consistent collar/neckline"
    extra = f"\nAdditional Art Direction: {extra_instructions.strip()}" if extra_instructions.strip() else ""

    return (
        f"{style_anchor.to_prompt_block()}\n\n"
        "TASK: Create a 6-headshot Character Expression Reference Sheet arranged in a clean 3x2 grid "
        "on a solid neutral light-gray studio background (#E4E4E7).\n"
        "EXPRESSIONS REQUIRED: (1) Neutral/Calm, (2) Determined/Focused, (3) Joyful/Warm Smile, "
        "(4) Shocked/Surprised, (5) Angry/Fierce, (6) Worried/Somber.\n"
        f"CHARACTER: {character.name}\n"
        f"IMMUTABLE TRAITS: {traits}\n"
        f"WARDROBE NECKLINE/SHOULDERS: {outfit}"
        f"{extra}\n"
        "STRICT CONSTRAINTS: Preserve exact facial structure, eye color, hairstyle, scars/markings, and "
        "art style from the attached character turnaround sheet. Strictly NO text labels, NO speech bubbles, NO borders."
    )


def _build_location_prompt(
    style_anchor: StyleAnchor,
    location: Location,
    extra_instructions: str = "",
) -> str:
    """Construct an unpopulated wide establishing Location Reference Sheet prompt."""
    desc = location.description.strip() or f"Detailed comic book environment for {location.name}"
    extra = f"\nAdditional Art Direction: {extra_instructions.strip()}" if extra_instructions.strip() else ""

    return (
        f"{style_anchor.to_prompt_block()}\n\n"
        "TASK: Create a wide cinematic establishing Location Concept & Environment Reference Sheet "
        "for a comic book production bible.\n"
        f"LOCATION NAME: {location.name}\n"
        f"ENVIRONMENT & ARCHITECTURAL DETAILS: {desc}"
        f"{extra}\n\n"
        "STRICT CONSTRAINTS:\n"
        "- Clear spatial geometry, architectural landmarks, recurring props, depth planes, and atmospheric lighting.\n"
        "- Unpopulated environment: NO foreground characters or people.\n"
        "- Strictly NO text labels, NO title cards, NO speech bubbles, NO watermarks, and NO panel borders."
    )


# ---------------------------------------------------------------------------
# Exception Handlers
# ---------------------------------------------------------------------------


@app.exception_handler(ProjectNotFoundError)
async def _handle_not_found(_request: Request, exc: ProjectNotFoundError) -> JSONResponse:
    return JSONResponse(status_code=status.HTTP_404_NOT_FOUND, content={"detail": str(exc)})


@app.exception_handler(InvalidPathError)
async def _handle_invalid_path(_request: Request, exc: InvalidPathError) -> JSONResponse:
    return JSONResponse(status_code=status.HTTP_400_BAD_REQUEST, content={"detail": str(exc)})


@app.exception_handler(AIEngineOfflineError)
async def _handle_ai_offline_error(_request: Request, exc: AIEngineOfflineError) -> JSONResponse:
    return JSONResponse(
        status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
        content={"detail": str(exc), "offline_mode": True},
    )


@app.exception_handler(AIEngineConfigError)
async def _handle_ai_config_error(_request: Request, exc: AIEngineConfigError) -> JSONResponse:
    return JSONResponse(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, content={"detail": str(exc)})


@app.exception_handler(AIEngineError)
async def _handle_ai_error(_request: Request, exc: AIEngineError) -> JSONResponse:
    logger.error("AI Engine generation error: %s", exc)
    return JSONResponse(status_code=status.HTTP_502_BAD_GATEWAY, content={"detail": str(exc)})


# ---------------------------------------------------------------------------
# System & Project REST Endpoints
# ---------------------------------------------------------------------------


@app.get("/api/health", tags=["system"])
async def health_check(
    ai_engine: AIEngineDep,
    refresh: bool = Query(default=False, description="Force an immediate Google Cloud connectivity probe."),
) -> dict[str, object]:
    """Return local backend readiness and live Google Cloud / Gemini connectivity status."""
    cloud = await ai_engine.check_cloud_connectivity(force_refresh=refresh)
    ai_ready = bool(cloud["ai_ready"])
    mode = "online" if ai_ready else "local_offline"
    return {
        "status": "ok",
        "backend_online": True,
        "mode": mode,
        "app": "ComicForge Studio",
        "version": "1.0.0",
        "gemini_configured": ai_engine.is_configured,
        "ai_ready": ai_ready,
        "cloud_reachable": cloud["cloud_reachable"],
        "force_offline": cloud["force_offline"],
        "auth_mode": cloud["auth_mode"],
        "gcp_project": cloud["gcp_project"],
        "offline_reason": cloud["reason"],
        "image_model": ai_engine.image_model,
        "text_model": ai_engine.text_model,
        "workspace_dir": str(WORKSPACE_DIR),
        "rate_limit": ai_engine.get_rate_limit_status(),
    }


@app.post("/api/system/offline-mode", tags=["system"])
async def set_offline_mode(
    payload: OfflineModeToggleRequest,
    ai_engine: AIEngineDep,
) -> dict[str, object]:
    """Manually toggle Local-Only (Offline) Mode on or off."""
    ai_engine.set_force_offline(payload.offline)
    return await health_check(ai_engine=ai_engine, refresh=True)


@app.get("/api/system/rate-limit", tags=["system"])
async def get_rate_limit_info(ai_engine: AIEngineDep) -> dict[str, Any]:
    """Return live image generation quota pacer status and exact seconds until next safe image slot."""
    return ai_engine.get_rate_limit_status()


@app.post("/api/system/rate-limit", tags=["system"])
async def update_rate_limit_info(
    payload: RateLimitConfigRequest,
    ai_engine: AIEngineDep,
) -> dict[str, Any]:
    """Configure image generation RPM target and post-completion safety gap."""
    return ai_engine.configure_rate_limit(
        rpm=payload.rpm,
        min_post_gap_sec=payload.min_post_gap_sec,
        adaptive=payload.adaptive,
    )


@app.post(
    "/api/projects",
    response_model=Project,
    status_code=status.HTTP_201_CREATED,
    tags=["projects"],
)
async def create_project(payload: ProjectCreateRequest, storage: StorageDep) -> Project:
    """Create a new comic project workspace with cast/, locations/, panels/, and exports/ folders."""
    try:
        return storage.create_project(
            title=payload.title,
            synopsis=payload.synopsis,
            style_anchor=payload.style_anchor,
            initial_pages=payload.initial_pages,
        )
    except StorageError as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc)) from exc


@app.get("/api/projects", response_model=list[ProjectSummary], tags=["projects"])
async def list_projects(storage: StorageDep) -> list[ProjectSummary]:
    """List all saved comic projects ordered by most recently modified."""
    return storage.list_projects()


@app.get("/api/projects/{project_id}", response_model=Project, tags=["projects"])
async def load_project(project_id: str, storage: StorageDep) -> Project:
    """Load full project state from workspace/{project_id}/project.json."""
    proj = storage.load_project(project_id)
    _load_or_init_style_ledger(proj)
    return proj


@app.put("/api/projects/{project_id}", response_model=Project, tags=["projects"])
async def save_project(project_id: str, project: Project, storage: StorageDep) -> Project:
    """Persist updated full project state to workspace/{project_id}/project.json."""
    validated_id = storage.validate_project_id(project_id)
    if not storage.project_exists(validated_id):
        raise ProjectNotFoundError(f"Project '{validated_id}' was not found.")
    if project.id != validated_id:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Payload project.id '{project.id}' does not match URL project_id '{validated_id}'.",
        )
    existing_proj = storage.load_project(validated_id)
    _load_or_init_style_ledger(existing_proj)
    saved_proj = storage.save_project(project)
    _load_or_init_style_ledger(saved_proj)
    return saved_proj


def _rewrite_workspace_paths(obj: Any, src_id: str, new_id: str) -> Any:
    """Recursively rewrite '/workspace/{src_id}/...' paths in strings, lists, and dict keys/values."""
    if isinstance(obj, str):
        src_web = f"/workspace/{src_id}/"
        new_web = f"/workspace/{new_id}/"
        if src_web in obj:
            obj = obj.replace(src_web, new_web)
        src_rel = f"workspace/{src_id}/"
        new_rel = f"workspace/{new_id}/"
        if obj.startswith(src_rel):
            obj = new_rel + obj[len(src_rel) :]
        return obj
    if isinstance(obj, list):
        return [_rewrite_workspace_paths(item, src_id, new_id) for item in obj]
    if isinstance(obj, dict):
        return {
            _rewrite_workspace_paths(k, src_id, new_id): _rewrite_workspace_paths(v, src_id, new_id)
            for k, v in obj.items()
        }
    return obj


def _copy_project_assets_sync(
    src_dir: Path,
    dst_dir: Path,
    clone_mode: str,
    keep_style_ref_paths: list[str],
    src_id: str,
) -> None:
    """Copy physical image/export files from src_dir to dst_dir according to clone_mode."""
    if not src_dir.is_dir() or clone_mode == "restyle":
        return

    if clone_mode == "full":
        for entry in src_dir.iterdir():
            if entry.name in {"project.json", "style_sync.json"} or entry.name.endswith(".lock"):
                continue
            target = dst_dir / entry.name
            if entry.is_dir():
                shutil.copytree(entry, target, dirs_exist_ok=True)
            elif entry.is_file():
                shutil.copy2(entry, target)
        return

    if clone_mode == "new_issue":
        for folder_name in ("cast", "locations"):
            folder_src = src_dir / folder_name
            if folder_src.is_dir():
                shutil.copytree(folder_src, dst_dir / folder_name, dirs_exist_ok=True)
        # Also copy any StyleAnchor reference frames stored under exports/
        prefix = f"/workspace/{src_id}/"
        for web_path in keep_style_ref_paths:
            cleaned = web_path.strip()
            if cleaned.startswith(prefix):
                rel_part = cleaned[len(prefix) :]
                src_file = (src_dir / rel_part).resolve()
                dst_file = (dst_dir / rel_part).resolve()
                if src_file.is_file() and str(dst_file).startswith(str(dst_dir.resolve())):
                    dst_file.parent.mkdir(parents=True, exist_ok=True)
                    shutil.copy2(src_file, dst_file)


@app.post(
    "/api/projects/{project_id}/save-as",
    response_model=Project,
    status_code=status.HTTP_201_CREATED,
    tags=["projects"],
)
async def save_project_as(
    project_id: str,
    payload: ProjectSaveAsRequest,
    storage: StorageDep,
) -> Project:
    """
    Clone an existing project into a new workspace ('Save As') while leaving the
    original project on disk completely untouched.
    """
    src_id = storage.validate_project_id(project_id)
    disk_source = storage.load_project(src_id)
    src_ledger = _load_or_init_style_ledger(disk_source)
    src_fp = _compute_style_fingerprint(disk_source.style_anchor)

    source_dict = (
        payload.project_snapshot.model_dump(mode="json")
        if payload.project_snapshot is not None
        else disk_source.model_dump(mode="json")
    )

    new_title = payload.title.strip()
    resolved_synopsis = (
        payload.synopsis.strip()
        if payload.synopsis is not None
        else str(source_dict.get("synopsis") or "")
    )

    initial_style = payload.style_anchor_override or disk_source.style_anchor
    try:
        created_shell = storage.create_project(
            title=new_title,
            synopsis=resolved_synopsis,
            style_anchor=initial_style,
            initial_pages=1,
        )
    except StorageError as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc)) from exc

    new_id = created_shell.id
    shell_dict = created_shell.model_dump(mode="json")

    src_dir = (WORKSPACE_DIR / src_id).resolve()
    dst_dir = (WORKSPACE_DIR / new_id).resolve()

    orig_style_refs: list[str] = list(
        (source_dict.get("style_anchor") or {}).get("reference_image_paths") or []
    )
    keep_style_refs = orig_style_refs if payload.style_anchor_override is None else []

    try:
        await asyncio.to_thread(
            _copy_project_assets_sync,
            src_dir,
            dst_dir,
            payload.clone_mode,
            keep_style_refs,
            src_id,
        )

        cloned_dict = _rewrite_workspace_paths(source_dict, src_id, new_id)
        cloned_dict["id"] = new_id
        cloned_dict["title"] = new_title
        cloned_dict["synopsis"] = resolved_synopsis

        for ts_field in ("created_at", "updated_at"):
            if ts_field in shell_dict:
                cloned_dict[ts_field] = shell_dict[ts_field]

        if payload.style_anchor_override is not None:
            kept_refs = list((cloned_dict.get("style_anchor") or {}).get("reference_image_paths") or [])
            override_dict = payload.style_anchor_override.model_dump(mode="json")
            override_dict["reference_image_paths"] = [] if payload.clone_mode == "restyle" else kept_refs
            override_dict["is_locked"] = False
            cloned_dict["style_anchor"] = override_dict

        if payload.clone_mode == "restyle":
            sa = cloned_dict.get("style_anchor") or {}
            sa["reference_image_paths"] = []
            sa["is_locked"] = False
            cloned_dict["style_anchor"] = sa

            for ch in cloned_dict.get("characters") or []:
                ch["turnaround_image_path"] = None
                if "expression_sheet_path" in ch:
                    ch["expression_sheet_path"] = None
                ch["is_locked"] = False

            for loc in cloned_dict.get("locations") or []:
                loc["reference_image_path"] = None
                loc["is_locked"] = False

            for pn in cloned_dict.get("panels") or []:
                pn["candidates"] = []
                pn["approved_image_path"] = None
                if "qa_report" in pn:
                    pn["qa_report"] = None
                if "candidate_qa" in pn:
                    pn["candidate_qa"] = {}
                if "layer_cutouts" in pn:
                    pn["layer_cutouts"] = {}

            for pg in cloned_dict.get("pages") or []:
                if "exported_image_path" in pg:
                    pg["exported_image_path"] = None
                for slot in pg.get("slots") or []:
                    if "image_path" in slot:
                        slot["image_path"] = None

        elif payload.clone_mode == "new_issue":
            if "script_text" in cloned_dict:
                cloned_dict["script_text"] = ""
            if "target_page_count" in cloned_dict:
                cloned_dict["target_page_count"] = 1
            cloned_dict["panels"] = []
            cloned_dict["pages"] = shell_dict.get("pages") or []

        cloned_project = Project.model_validate(cloned_dict)
        saved_clone = storage.save_project(cloned_project)
        clone_fp = _compute_style_fingerprint(saved_clone.style_anchor)
        if payload.clone_mode == "restyle":
            clone_img_fps: dict[str, str] = {}
        else:
            raw_fp_map = dict(src_ledger.get("image_fingerprints") or {})
            clone_img_fps = _rewrite_workspace_paths(raw_fp_map, src_id, new_id)
            for img_p in _collect_all_project_images(saved_clone):
                clone_img_fps.setdefault(img_p, src_fp)
        _write_style_ledger(
            new_id,
            {
                "current_fingerprint": clone_fp,
                "previous_fingerprint": src_fp if clone_fp != src_fp else src_ledger.get("previous_fingerprint"),
                "style_change_count": 1 if clone_fp != src_fp else int(src_ledger.get("style_change_count") or 0),
                "image_fingerprints": clone_img_fps,
            },
        )
        return saved_clone
    except Exception as exc:
        try:
            storage.delete_project(new_id)
        except Exception:
            pass
        logger.error("Save-As failed for '%s' -> '%s': %s", src_id, new_id, exc)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Failed to clone project: {exc}",
        ) from exc


@app.delete("/api/projects/{project_id}", status_code=status.HTTP_200_OK, tags=["projects"])
async def delete_project(project_id: str, storage: StorageDep) -> dict[str, str]:
    """Delete a project directory and all of its stored assets."""
    storage.delete_project(project_id)
    return {"status": "deleted", "project_id": project_id}


# ---------------------------------------------------------------------------
# Global StyleAnchor ("Style Bible") Endpoints
# ---------------------------------------------------------------------------


@app.put("/api/projects/{project_id}/style", response_model=StyleAnchor, tags=["style"])
async def update_style_anchor(
    project_id: str,
    style_anchor: StyleAnchor,
    storage: StorageDep,
) -> StyleAnchor:
    """Create, update, or lock/unlock a project's global StyleAnchor and track style fingerprint changes."""
    project = storage.load_project(project_id)
    ledger = _load_or_init_style_ledger(project)
    old_fp = _compute_style_fingerprint(project.style_anchor)
    new_fp = _compute_style_fingerprint(style_anchor)

    project.style_anchor = style_anchor
    storage.save_project(project)

    if new_fp != old_fp:
        ledger["previous_fingerprint"] = old_fp
        ledger["current_fingerprint"] = new_fp
        ledger["style_change_count"] = int(ledger.get("style_change_count") or 0) + 1
        _write_style_ledger(project.id, ledger)
    return project.style_anchor


@app.post("/api/projects/{project_id}/style/lock", response_model=StyleAnchor, tags=["style"])
async def toggle_style_lock(
    project_id: str,
    payload: LockToggleRequest,
    storage: StorageDep,
) -> StyleAnchor:
    """Toggle is_locked on the project's global StyleAnchor."""
    project = storage.load_project(project_id)
    project.style_anchor.is_locked = payload.is_locked
    storage.save_project(project)
    return project.style_anchor


@app.post(
    "/api/projects/{project_id}/style/upload-reference",
    response_model=StyleAnchor,
    tags=["style"],
)
async def upload_style_reference(
    project_id: str,
    storage: StorageDep,
    file: UploadFile = File(...),
) -> StyleAnchor:
    """Upload a visual style reference image and attach it to project.style_anchor."""
    project = storage.load_project(project_id)
    if project.style_anchor.is_locked:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Global Style Anchor is locked. Unlock it before adding reference images.",
        )

    png_bytes = await _read_validated_png_upload(file)
    web_path = storage.save_image(
        project_id=project.id,
        category="exports",
        image_bytes=png_bytes,
        filename=f"style_ref_{uuid4().hex[:8]}.png",
    )
    project.style_anchor.reference_image_paths.append(web_path)
    storage.save_project(project)
    _stamp_project_images(project, [web_path])
    return project.style_anchor


@app.post(
    "/api/projects/{project_id}/style/generate-reference",
    response_model=StyleAnchor,
    tags=["style"],
)
async def generate_style_reference(
    project_id: str,
    payload: StyleGenerateRequest,
    storage: StorageDep,
    ai_engine: AIEngineDep,
) -> StyleAnchor:
    """Generate a master style anchor reference frame conditioned on StyleAnchor fields."""
    project = storage.load_project(project_id)
    if project.style_anchor.is_locked:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Global Style Anchor is locked. Unlock it before generating new style references.",
        )

    existing_refs = _synced_style_refs(storage, project)
    prompt = (
        f"{project.style_anchor.to_prompt_block()}\n\n"
        "TASK: Create a master visual style anchor illustration that establishes the exact linework, "
        "inking texture, color palette, shading treatment, and lighting atmosphere for this comic series.\n"
        f"SCENE SUBJECT: {payload.subject_prompt.strip()}\n"
        "STRICT CONSTRAINTS: No speech bubbles, no text captions, no UI overlays, no watermarks."
    )

    image_bytes = await ai_engine.generate_image(
        prompt=prompt,
        reference_images=existing_refs,
        aspect_ratio=payload.aspect_ratio,
    )
    web_path = storage.save_image(
        project_id=project.id,
        category="exports",
        image_bytes=image_bytes,
        filename=f"style_anchor_{uuid4().hex[:8]}.png",
    )
    project.style_anchor.reference_image_paths.append(web_path)
    storage.save_project(project)
    _stamp_project_images(project, [web_path])
    return project.style_anchor


@app.delete(
    "/api/projects/{project_id}/style/reference",
    response_model=StyleAnchor,
    tags=["style"],
)
async def remove_style_reference(
    project_id: str,
    storage: StorageDep,
    path: str = Query(..., description="Web path of the style reference image to detach."),
) -> StyleAnchor:
    """Detach a style reference image path from project.style_anchor."""
    project = storage.load_project(project_id)
    if project.style_anchor.is_locked:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Global Style Anchor is locked. Unlock it before removing reference images.",
        )

    _push_asset_history(project, "style_refs", path)
    project.style_anchor.reference_image_paths = [
        p for p in project.style_anchor.reference_image_paths if p != path
    ]
    storage.save_project(project)
    return project.style_anchor


# ---------------------------------------------------------------------------
# Character ("Soul ID") Endpoints
# ---------------------------------------------------------------------------


@app.post(
    "/api/projects/{project_id}/characters",
    response_model=Character,
    status_code=status.HTTP_201_CREATED,
    tags=["characters"],
)
async def create_character(
    project_id: str,
    payload: CharacterCreateRequest,
    storage: StorageDep,
) -> Character:
    """Add a new character to the project's cast."""
    project = storage.load_project(project_id)
    character = Character(
        name=payload.name.strip(),
        immutable_traits=payload.immutable_traits.strip(),
        default_outfit=payload.default_outfit.strip(),
    )
    project.characters.append(character)
    storage.save_project(project)
    return character


@app.put(
    "/api/projects/{project_id}/characters/{character_id}",
    response_model=Character,
    tags=["characters"],
)
async def update_character(
    project_id: str,
    character_id: str,
    payload: CharacterUpdateRequest,
    storage: StorageDep,
) -> Character:
    """Update character traits, default outfit, or lock status."""
    project = storage.load_project(project_id)
    character = _find_character(project, character_id)

    unlocking = payload.is_locked is False
    modifying_fields = any(
        val is not None for val in (payload.name, payload.immutable_traits, payload.default_outfit)
    )
    if character.is_locked and not unlocking and modifying_fields:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Character '{character.name}' is locked. Unlock the character before editing traits.",
        )

    if payload.name is not None:
        character.name = payload.name.strip()
    if payload.immutable_traits is not None:
        character.immutable_traits = payload.immutable_traits.strip()
    if payload.default_outfit is not None:
        character.default_outfit = payload.default_outfit.strip()
    if payload.is_locked is not None:
        character.is_locked = payload.is_locked

    storage.save_project(project)
    return character


@app.post(
    "/api/projects/{project_id}/characters/{character_id}/lock",
    response_model=Character,
    tags=["characters"],
)
async def toggle_character_lock(
    project_id: str,
    character_id: str,
    payload: LockToggleRequest,
    storage: StorageDep,
) -> Character:
    """Lock or unlock a character's visual identity (Soul ID)."""
    project = storage.load_project(project_id)
    character = _find_character(project, character_id)
    character.is_locked = payload.is_locked
    storage.save_project(project)
    return character


@app.delete(
    "/api/projects/{project_id}/characters/{character_id}",
    status_code=status.HTTP_200_OK,
    tags=["characters"],
)
async def delete_character(
    project_id: str,
    character_id: str,
    storage: StorageDep,
) -> dict[str, str]:
    """Remove a character from the project cast and clean up panel/bubble references."""
    project = storage.load_project(project_id)
    character = _find_character(project, character_id)
    if character.is_locked:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Character '{character.name}' is locked. Unlock before deleting.",
        )

    project.characters = [c for c in project.characters if c.id != character_id]
    for panel in project.panels:
        if character_id in panel.character_ids:
            panel.character_ids = [cid for cid in panel.character_ids if cid != character_id]
    for page in project.pages:
        for bubble in page.bubbles:
            if bubble.character_id == character_id:
                bubble.character_id = None

    storage.save_project(project)
    return {"status": "deleted", "character_id": character_id}


@app.post(
    "/api/projects/{project_id}/characters/{character_id}/generate-turnaround",
    response_model=Character,
    tags=["characters"],
)
async def generate_character_turnaround(
    project_id: str,
    character_id: str,
    storage: StorageDep,
    ai_engine: AIEngineDep,
    payload: GenerateSheetRequest | None = None,
) -> Character:
    """
    Generate or regenerate a 4-view Character Turnaround Sheet (front, 3/4, side profile, back)
    on a neutral background, conditioned on the project's StyleAnchor.
    """
    project = storage.load_project(project_id)
    character = _find_character(project, character_id)
    if character.is_locked:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Character '{character.name}' is locked. Unlock before regenerating turnaround sheet.",
        )

    extra = payload.extra_instructions if payload else ""
    prompt = _build_turnaround_prompt(project.style_anchor, character, extra_instructions=extra)
    style_refs = _synced_style_refs(storage, project)

    image_bytes = await ai_engine.generate_image(
        prompt=prompt,
        reference_images=style_refs,
        aspect_ratio="16:9",
    )

    latest_project = storage.load_project(project_id)
    latest_char = _find_character(latest_project, character_id)
    web_path = storage.save_image(
        project_id=latest_project.id,
        category="cast",
        image_bytes=image_bytes,
        filename=f"{character_id}_turnaround_{uuid4().hex[:8]}.png",
    )
    _push_asset_history(latest_project, f"char_turn:{character_id}", latest_char.turnaround_image_path)
    latest_char.turnaround_image_path = web_path
    storage.save_project(latest_project)
    _stamp_project_images(latest_project, [web_path])
    return latest_char


@app.post(
    "/api/projects/{project_id}/characters/{character_id}/generate-expressions",
    response_model=Character,
    tags=["characters"],
)
async def generate_character_expressions(
    project_id: str,
    character_id: str,
    storage: StorageDep,
    ai_engine: AIEngineDep,
    payload: GenerateSheetRequest | None = None,
) -> Character:
    """Generate a 6-expression facial reference sheet anchored on the character's turnaround sheet."""
    project = storage.load_project(project_id)
    character = _find_character(project, character_id)
    if character.is_locked:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Character '{character.name}' is locked. Unlock before regenerating expression sheet.",
        )

    refs: list[str] = []
    if character.turnaround_image_path:
        try:
            storage.resolve_asset_path(character.turnaround_image_path)
            refs.append(character.turnaround_image_path)
        except (FileNotFoundError, InvalidPathError):
            pass
    refs.extend(_synced_style_refs(storage, project))

    extra = payload.extra_instructions if payload else ""
    prompt = _build_expression_prompt(project.style_anchor, character, extra_instructions=extra)

    image_bytes = await ai_engine.generate_image(
        prompt=prompt,
        reference_images=refs,
        aspect_ratio="16:9",
    )

    latest_project = storage.load_project(project_id)
    latest_char = _find_character(latest_project, character_id)
    web_path = storage.save_image(
        project_id=latest_project.id,
        category="cast",
        image_bytes=image_bytes,
        filename=f"{character_id}_expressions_{uuid4().hex[:8]}.png",
    )
    _push_asset_history(latest_project, f"char_expr:{character_id}", latest_char.expression_sheet_path)
    latest_char.expression_sheet_path = web_path
    storage.save_project(latest_project)
    _stamp_project_images(latest_project, [web_path])
    return latest_char


@app.post(
    "/api/projects/{project_id}/characters/{character_id}/upload-turnaround",
    response_model=Character,
    tags=["characters"],
)
async def upload_character_turnaround(
    project_id: str,
    character_id: str,
    storage: StorageDep,
    file: UploadFile = File(...),
) -> Character:
    """Upload a custom artist-drawn turnaround/reference sheet for a character."""
    project = storage.load_project(project_id)
    character = _find_character(project, character_id)
    if character.is_locked:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Character '{character.name}' is locked. Unlock before replacing turnaround sheet.",
        )

    png_bytes = await _read_validated_png_upload(file)
    web_path = storage.save_image(
        project_id=project.id,
        category="cast",
        image_bytes=png_bytes,
        filename=f"{character_id}_turnaround_{uuid4().hex[:8]}.png",
    )
    _push_asset_history(project, f"char_turn:{character_id}", character.turnaround_image_path)
    character.turnaround_image_path = web_path
    storage.save_project(project)
    _stamp_project_images(project, [web_path])
    return character


# ---------------------------------------------------------------------------
# Location Reference Sheet Endpoints
# ---------------------------------------------------------------------------


@app.post(
    "/api/projects/{project_id}/locations",
    response_model=Location,
    status_code=status.HTTP_201_CREATED,
    tags=["locations"],
)
async def create_location(
    project_id: str,
    payload: LocationCreateRequest,
    storage: StorageDep,
) -> Location:
    """Create a recurring location entry in the project world bible."""
    project = storage.load_project(project_id)
    location = Location(
        name=payload.name.strip(),
        description=payload.description.strip(),
    )
    project.locations.append(location)
    storage.save_project(project)
    return location


@app.put(
    "/api/projects/{project_id}/locations/{location_id}",
    response_model=Location,
    tags=["locations"],
)
async def update_location(
    project_id: str,
    location_id: str,
    payload: LocationUpdateRequest,
    storage: StorageDep,
) -> Location:
    """Update a location's name, description, or lock state."""
    project = storage.load_project(project_id)
    location = _find_location(project, location_id)

    unlocking = payload.is_locked is False
    modifying_fields = any(val is not None for val in (payload.name, payload.description))
    if location.is_locked and not unlocking and modifying_fields:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Location '{location.name}' is locked. Unlock before editing description.",
        )

    if payload.name is not None:
        location.name = payload.name.strip()
    if payload.description is not None:
        location.description = payload.description.strip()
    if payload.is_locked is not None:
        location.is_locked = payload.is_locked

    storage.save_project(project)
    return location


@app.post(
    "/api/projects/{project_id}/locations/{location_id}/lock",
    response_model=Location,
    tags=["locations"],
)
async def toggle_location_lock(
    project_id: str,
    location_id: str,
    payload: LockToggleRequest,
    storage: StorageDep,
) -> Location:
    """Lock or unlock a location reference sheet."""
    project = storage.load_project(project_id)
    location = _find_location(project, location_id)
    location.is_locked = payload.is_locked
    storage.save_project(project)
    return location


@app.delete(
    "/api/projects/{project_id}/locations/{location_id}",
    status_code=status.HTTP_200_OK,
    tags=["locations"],
)
async def delete_location(
    project_id: str,
    location_id: str,
    storage: StorageDep,
) -> dict[str, str]:
    """Delete an unlocked location from the project and clear panel references."""
    project = storage.load_project(project_id)
    location = _find_location(project, location_id)
    if location.is_locked:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Location '{location.name}' is locked. Unlock before deleting.",
        )

    project.locations = [loc for loc in project.locations if loc.id != location_id]
    for panel in project.panels:
        if panel.location_id == location_id:
            panel.location_id = None

    storage.save_project(project)
    return {"status": "deleted", "location_id": location_id}


@app.post(
    "/api/projects/{project_id}/locations/{location_id}/generate-reference",
    response_model=Location,
    tags=["locations"],
)
async def generate_location_reference(
    project_id: str,
    location_id: str,
    storage: StorageDep,
    ai_engine: AIEngineDep,
    payload: GenerateSheetRequest | None = None,
) -> Location:
    """Generate a wide 16:9 establishing Location Reference Sheet conditioned on StyleAnchor."""
    project = storage.load_project(project_id)
    location = _find_location(project, location_id)
    if location.is_locked:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Location '{location.name}' is locked. Unlock before regenerating reference sheet.",
        )

    extra = payload.extra_instructions if payload else ""
    prompt = _build_location_prompt(project.style_anchor, location, extra_instructions=extra)
    style_refs = _synced_style_refs(storage, project)

    image_bytes = await ai_engine.generate_image(
        prompt=prompt,
        reference_images=style_refs,
        aspect_ratio="16:9",
    )

    latest_project = storage.load_project(project_id)
    latest_loc = _find_location(latest_project, location_id)
    web_path = storage.save_image(
        project_id=latest_project.id,
        category="locations",
        image_bytes=image_bytes,
        filename=f"{location_id}_ref_{uuid4().hex[:8]}.png",
    )
    _push_asset_history(latest_project, f"loc_ref:{location_id}", latest_loc.reference_image_path)
    latest_loc.reference_image_path = web_path
    storage.save_project(latest_project)
    _stamp_project_images(latest_project, [web_path])
    return latest_loc


@app.post(
    "/api/projects/{project_id}/locations/{location_id}/upload-reference",
    response_model=Location,
    tags=["locations"],
)
async def upload_location_reference(
    project_id: str,
    location_id: str,
    storage: StorageDep,
    file: UploadFile = File(...),
) -> Location:
    """Upload a custom reference image for a location."""
    project = storage.load_project(project_id)
    location = _find_location(project, location_id)
    if location.is_locked:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Location '{location.name}' is locked. Unlock before uploading a new reference.",
        )

    png_bytes = await _read_validated_png_upload(file)
    web_path = storage.save_image(
        project_id=project.id,
        category="locations",
        image_bytes=png_bytes,
        filename=f"{location_id}_ref_{uuid4().hex[:8]}.png",
    )
    _push_asset_history(project, f"loc_ref:{location_id}", location.reference_image_path)
    location.reference_image_path = web_path
    storage.save_project(project)
    _stamp_project_images(project, [web_path])
    return location


# ---------------------------------------------------------------------------
# Step 6: Comic Page Layout Persistence & 300 DPI PDF/CBZ Export Endpoints
# ---------------------------------------------------------------------------


@app.put(
    "/api/projects/{project_id}/pages/{page_number}/layout",
    response_model=Project,
    tags=["page-layout-export"],
)
async def save_page_layout(
    project_id: str,
    page_number: int,
    payload: PageLayoutSaveRequest,
    storage: StorageDep,
) -> Project:
    """Persist grid template, slot assignments, pan/zoom framing, gutters, borders, and bubbles."""
    if page_number < 1:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="page_number must be >= 1.",
        )

    pid = storage.validate_project_id(project_id)
    with storage._get_lock(pid):
        project = storage.load_project(pid)
        page = next((pg for pg in project.pages if pg.page_number == page_number), None)
        if page is None:
            page = Page(page_number=page_number)
            project.pages.append(page)
            project.pages.sort(key=lambda pg: pg.page_number)

        page.layout_template = payload.layout_template.strip() or "grid_2x2"
        page.canvas_width = payload.canvas_width
        page.canvas_height = payload.canvas_height
        page.gutter_width = payload.gutter_width
        page.border_thickness = payload.border_thickness
        page.background_color = payload.background_color.strip() or "#ffffff"
        page.border_color = payload.border_color.strip() or "#09090b"
        page.slots = payload.slots
        page.bubbles = payload.bubbles

        return storage.save_project(project)


@app.post(
    "/api/projects/{project_id}/export",
    response_model=ProjectExportResponse,
    tags=["page-layout-export"],
)
async def export_comic_issue(
    project_id: str,
    storage: StorageDep,
    payload: ProjectExportRequest | None = None,
) -> ProjectExportResponse:
    """
    Composite all comic pages at full 300 DPI resolution (2480x3508 px default) with
    framed panel slots, crisp ink borders, and vector-clean speech bubbles, then bundle
    into both a multi-page PDF (`issue_01.pdf`) and a CBZ archive (`issue_01.cbz`).
    """
    import asyncio as _asyncio

    pid = storage.validate_project_id(project_id)
    req = payload or ProjectExportRequest()
    exporter = ComicExporter(storage=storage, base_app_dir=BASE_DIR)

    def _run_sync_export() -> ProjectExportResponse:
        with storage._get_lock(pid):
            project = storage.load_project(pid)
            return exporter.export_project(project=project, request=req)

    try:
        return await _asyncio.to_thread(_run_sync_export)
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(exc),
        ) from exc


# ---------------------------------------------------------------------------
# Mount Modular Workflow Routers (Steps 3-5)
# ---------------------------------------------------------------------------

# ---------------------------------------------------------------------------
# Style-Change Detection & Pose-Preserving Restyle Endpoints
# ---------------------------------------------------------------------------


@app.get("/api/projects/{project_id}/style-sync", tags=["style-restyle"])
async def get_project_style_sync(
    project_id: str,
    storage: StorageDep,
    ai_engine: AIEngineDep,
) -> dict[str, Any]:
    """Return per-asset style fingerprint sync status and live rate-limiter telemetry."""
    project = storage.load_project(project_id)
    ledger = _load_or_init_style_ledger(project)
    report = _build_style_sync_report(project, ledger)
    report["rate_limit"] = ai_engine.get_rate_limit_status()
    return report


@app.post("/api/projects/{project_id}/style-sync/acknowledge", tags=["style-restyle"])
async def acknowledge_project_style_sync(
    project_id: str,
    storage: StorageDep,
    ai_engine: AIEngineDep,
) -> dict[str, Any]:
    """Mark all existing images in the project as matching the current StyleAnchor without re-rendering."""
    project = storage.load_project(project_id)
    current_fp = _compute_style_fingerprint(project.style_anchor)
    all_imgs = _collect_all_project_images(project)
    ledger = _load_or_init_style_ledger(project)
    fp_map = ledger.setdefault("image_fingerprints", {})
    for img in all_imgs:
        fp_map[img] = current_fp
    ledger["current_fingerprint"] = current_fp
    _write_style_ledger(project.id, ledger)
    report = _build_style_sync_report(project, ledger)
    report["rate_limit"] = ai_engine.get_rate_limit_status()
    return report


@app.post("/api/projects/{project_id}/style/restyle-references", tags=["style-restyle"])
async def restyle_style_reference_frames(
    project_id: str,
    storage: StorageDep,
    ai_engine: AIEngineDep,
    payload: StyleRefsRestyleRequest | None = None,
) -> dict[str, Any]:
    """Convert existing StyleAnchor reference frames in-place to match the updated StyleAnchor."""
    req = payload or StyleRefsRestyleRequest()
    project = storage.load_project(project_id)
    ledger = _load_or_init_style_ledger(project)
    current_fp = _compute_style_fingerprint(project.style_anchor)
    fp_map: dict[str, str] = ledger.get("image_fingerprints") or {}

    valid_paths = _valid_style_refs(storage, project.style_anchor)
    new_paths: list[str] = []
    stamped: list[str] = []
    restyled_count = 0

    for old_path in project.style_anchor.reference_image_paths or []:
        if old_path not in valid_paths:
            continue
        needs_restyle = req.force or (fp_map.get(old_path, current_fp) != current_fp)
        if not needs_restyle:
            new_paths.append(old_path)
            continue

        img_bytes = await ai_engine.restyle_image(
            base_image=old_path,
            style_prompt_block=project.style_anchor.to_prompt_block(),
            asset_context=(
                "Master comic book visual style anchor keyframe. Preserve the exact scene composition "
                "and subject geometry from Image 1 while converting 100% of linework, shading, and palette "
                "to the new target style."
            ),
            style_reference_images=stamped,
            extra_instructions=req.extra_instructions,
        )
        new_web = storage.save_image(
            project_id=project.id,
            category="exports",
            image_bytes=img_bytes,
            filename=f"style_anchor_restyle_{uuid4().hex[:8]}.png",
        )
        new_paths.append(new_web)
        stamped.append(new_web)
        restyled_count += 1

    latest_project = storage.load_project(project_id)
    latest_project.style_anchor.reference_image_paths = new_paths
    storage.save_project(latest_project)
    updated_ledger = _stamp_project_images(latest_project, stamped, current_fp)
    return {
        "style_anchor": latest_project.style_anchor.model_dump(mode="json"),
        "restyled_count": restyled_count,
        "style_sync": _build_style_sync_report(latest_project, updated_ledger),
        "rate_limit": ai_engine.get_rate_limit_status(),
    }


@app.post("/api/projects/{project_id}/characters/{character_id}/restyle", tags=["style-restyle"])
async def restyle_character_sheets(
    project_id: str,
    character_id: str,
    storage: StorageDep,
    ai_engine: AIEngineDep,
    payload: CharacterRestyleRequest | None = None,
) -> dict[str, Any]:
    """
    Pose-preserving style conversion of a character's existing 4-View Turnaround and/or
    6-Expression Sheet into the current StyleAnchor (preserves character lock state).
    """
    req = payload or CharacterRestyleRequest()
    project = storage.load_project(project_id)
    character = _find_character(project, character_id)
    ledger = _load_or_init_style_ledger(project)
    current_fp = _compute_style_fingerprint(project.style_anchor)
    style_refs = _synced_style_refs(storage, project, ledger)

    has_turn = bool(character.turnaround_image_path)
    expr_path = getattr(character, "expression_sheet_path", None)
    has_expr = bool(expr_path)
    if not has_turn and not has_expr:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Character '{character.name}' has no existing sheet to restyle. Generate one first.",
        )

    new_turn_path: str | None = None
    new_expr_path: str | None = None
    stamped: list[str] = []

    is_mono = _is_monochrome_target_style(project.style_anchor)
    trait_cue = (
        ""
        if is_mono
        else f" Character traits & wardrobe colors to render in the target palette: {character.immutable_traits}. Outfit: {character.default_outfit}."
    )

    if has_turn and req.target in {"both", "turnaround"}:
        turn_context = (
            f"4-View Orthographic Character Turnaround Model Sheet for '{character.name}' "
            "(4 full-body standing figures arranged left-to-right: Front, 3/4, Side Profile, Back). "
            "CRITICAL: Keep the exact 4 standing turnaround figures in their exact positions on a 100% PLAIN, EMPTY, "
            "SOLID neutral white/light-gray paper background — ZERO background buildings, ZERO scenery, ZERO action poses."
            f"{trait_cue}"
        )
        turn_bytes = await ai_engine.restyle_image(
            base_image=character.turnaround_image_path,
            style_prompt_block=project.style_anchor.to_prompt_block(),
            asset_context=turn_context,
            extra_instructions=req.extra_instructions,
        )
        new_turn_path = storage.save_image(
            project_id=project.id,
            category="cast",
            image_bytes=turn_bytes,
            filename=f"{character_id}_turnaround_restyle_{uuid4().hex[:8]}.png",
        )
        stamped.append(new_turn_path)

    if has_expr and req.target in {"both", "expressions"}:
        expr_context = (
            f"6-Headshot Character Expression Reference Sheet (3x2 grid) for '{character.name}'. "
            "CRITICAL: Keep the exact 6 headshots in their 3x2 grid positions on a 100% PLAIN, EMPTY, SOLID background "
            "with ZERO background scenery."
            f"{trait_cue}"
        )
        expr_bytes = await ai_engine.restyle_image(
            base_image=expr_path,
            style_prompt_block=project.style_anchor.to_prompt_block(),
            asset_context=expr_context,
            extra_instructions=req.extra_instructions,
        )
        new_expr_path = storage.save_image(
            project_id=project.id,
            category="cast",
            image_bytes=expr_bytes,
            filename=f"{character_id}_expressions_restyle_{uuid4().hex[:8]}.png",
        )
        stamped.append(new_expr_path)

    latest_project = storage.load_project(project_id)
    latest_char = _find_character(latest_project, character_id)
    if new_turn_path:
        _push_asset_history(latest_project, f"char_turn:{character_id}", latest_char.turnaround_image_path)
        latest_char.turnaround_image_path = new_turn_path
    if new_expr_path:
        _push_asset_history(latest_project, f"char_expr:{character_id}", latest_char.expression_sheet_path)
        latest_char.expression_sheet_path = new_expr_path
    storage.save_project(latest_project)
    updated_ledger = _stamp_project_images(latest_project, stamped, current_fp)
    return {
        "character": latest_char.model_dump(mode="json"),
        "style_sync": _build_style_sync_report(latest_project, updated_ledger),
        "rate_limit": ai_engine.get_rate_limit_status(),
    }


@app.post("/api/projects/{project_id}/characters/{character_id}/select-sheet", tags=["style-restyle"])
async def select_character_sheet_version(
    project_id: str,
    character_id: str,
    payload: CharacterSheetSelectRequest,
    storage: StorageDep,
    ai_engine: AIEngineDep,
) -> dict[str, Any]:
    """Switch a character's active turnaround or expression sheet to any created image version on disk."""
    project = storage.load_project(project_id)
    character = _find_character(project, character_id)
    f_path, canonical_web = _resolve_project_image_strict(project.id, payload.path)
    if not f_path.is_file():
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Selected image file was not found on disk.")

    is_expr = payload.view == "expressions"
    if is_expr:
        _push_asset_history(project, f"char_expr:{character_id}", getattr(character, "expression_sheet_path", None))
        character.expression_sheet_path = canonical_web
    else:
        _push_asset_history(project, f"char_turn:{character_id}", character.turnaround_image_path)
        character.turnaround_image_path = canonical_web

    storage.save_project(project)
    report = _build_style_sync_report(project)
    report["rate_limit"] = ai_engine.get_rate_limit_status()
    return {
        "character": character.model_dump(mode="json"),
        "selected_path": canonical_web,
        "style_sync": report,
    }


@app.delete("/api/projects/{project_id}/characters/{character_id}/sheet-file", tags=["style-restyle"])
async def delete_character_sheet_from_disk(
    project_id: str,
    character_id: str,
    storage: StorageDep,
    ai_engine: AIEngineDep,
    path: str = Query(..., description="Web path of the character sheet PNG to permanently remove from disk."),
    view: str = Query(default="turnaround", pattern="^(turnaround|expressions)$"),
) -> dict[str, Any]:
    """Permanently delete a character turnaround/expression image file from the hard drive."""
    project = storage.load_project(project_id)
    character = _find_character(project, character_id)
    f_path, canonical_web = _resolve_project_image_strict(project.id, path)

    ledger_before = _load_or_init_style_ledger(project)
    asset_hist = ledger_before.get("asset_history") or {}
    is_expr = view == "expressions"
    cur_active = getattr(character, "expression_sheet_path", None) if is_expr else character.turnaround_image_path
    versions_before = _scan_ordered_asset_versions(
        project_id=project.id,
        category="cast",
        prefixes=(f"{character_id}_expressions_",) if is_expr else (f"{character_id}_turnaround_",),
        explicit_paths=[cur_active] + list(asset_hist.get(f"{'char_expr' if is_expr else 'char_turn'}:{character_id}") or []),
        active_paths={cur_active} if cur_active else set(),
    )

    if f_path.is_file():
        f_path.unlink(missing_ok=True)

    _purge_path_from_style_ledger(project, canonical_web)

    if cur_active and cur_active.strip() == canonical_web:
        next_active = _pick_neighbor_version_after_delete(versions_before, canonical_web)
        if is_expr:
            character.expression_sheet_path = next_active
        else:
            character.turnaround_image_path = next_active
        storage.save_project(project)

    report = _build_style_sync_report(project)
    report["rate_limit"] = ai_engine.get_rate_limit_status()
    return {
        "character": character.model_dump(mode="json"),
        "deleted_path": canonical_web,
        "style_sync": report,
    }


@app.post("/api/projects/{project_id}/locations/{location_id}/restyle", tags=["style-restyle"])
async def restyle_location_sheet(
    project_id: str,
    location_id: str,
    storage: StorageDep,
    ai_engine: AIEngineDep,
    payload: GenerateSheetRequest | None = None,
) -> dict[str, Any]:
    """Architecture- & perspective-preserving style conversion of a Location Reference Sheet."""
    project = storage.load_project(project_id)
    location = _find_location(project, location_id)
    if not location.reference_image_path:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Location '{location.name}' has no existing reference image to restyle.",
        )

    ledger = _load_or_init_style_ledger(project)
    current_fp = _compute_style_fingerprint(project.style_anchor)
    style_refs = _synced_style_refs(storage, project, ledger)
    extra = payload.extra_instructions if payload else ""

    loc_context = (
        f"Unpopulated wide establishing Location Reference Sheet for '{location.name}'. "
        f"Setting details: {location.description or 'match Image 1'}. "
        "Preserve the exact architectural geometry, perspective lines, horizon, and prop layout from Image 1."
    )
    img_bytes = await ai_engine.restyle_image(
        base_image=location.reference_image_path,
        style_prompt_block=project.style_anchor.to_prompt_block(),
        asset_context=loc_context,
        extra_instructions=extra,
    )

    latest_project = storage.load_project(project_id)
    latest_loc = _find_location(latest_project, location_id)
    new_web = storage.save_image(
        project_id=latest_project.id,
        category="locations",
        image_bytes=img_bytes,
        filename=f"{location_id}_ref_restyle_{uuid4().hex[:8]}.png",
    )
    _push_asset_history(latest_project, f"loc_ref:{location_id}", latest_loc.reference_image_path)
    latest_loc.reference_image_path = new_web
    storage.save_project(latest_project)
    updated_ledger = _stamp_project_images(latest_project, [new_web], current_fp)
    return {
        "location": latest_loc.model_dump(mode="json"),
        "style_sync": _build_style_sync_report(latest_project, updated_ledger),
        "rate_limit": ai_engine.get_rate_limit_status(),
    }


@app.post("/api/projects/{project_id}/locations/{location_id}/select-sheet", tags=["style-restyle"])
async def select_location_sheet_version(
    project_id: str,
    location_id: str,
    payload: AssetPathSelectRequest,
    storage: StorageDep,
    ai_engine: AIEngineDep,
) -> dict[str, Any]:
    """Switch a location's active reference sheet to any created image version on disk."""
    project = storage.load_project(project_id)
    location = _find_location(project, location_id)
    f_path, canonical_web = _resolve_project_image_strict(project.id, payload.path)
    if not f_path.is_file():
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Selected image file was not found on disk.")

    _push_asset_history(project, f"loc_ref:{location_id}", location.reference_image_path)
    location.reference_image_path = canonical_web
    storage.save_project(project)
    report = _build_style_sync_report(project)
    report["rate_limit"] = ai_engine.get_rate_limit_status()
    return {
        "location": location.model_dump(mode="json"),
        "selected_path": canonical_web,
        "style_sync": report,
    }


@app.delete("/api/projects/{project_id}/locations/{location_id}/sheet-file", tags=["style-restyle"])
async def delete_location_sheet_from_disk(
    project_id: str,
    location_id: str,
    storage: StorageDep,
    ai_engine: AIEngineDep,
    path: str = Query(..., description="Web path of the location sheet PNG to permanently remove from disk."),
) -> dict[str, Any]:
    """Permanently delete a location reference image file from the hard drive."""
    project = storage.load_project(project_id)
    location = _find_location(project, location_id)
    f_path, canonical_web = _resolve_project_image_strict(project.id, path)

    ledger_before = _load_or_init_style_ledger(project)
    asset_hist = ledger_before.get("asset_history") or {}
    cur_active = location.reference_image_path
    versions_before = _scan_ordered_asset_versions(
        project_id=project.id,
        category="locations",
        prefixes=(f"{location_id}_ref_",),
        explicit_paths=[cur_active] + list(asset_hist.get(f"loc_ref:{location_id}") or []),
        active_paths={cur_active} if cur_active else set(),
    )

    if f_path.is_file():
        f_path.unlink(missing_ok=True)

    _purge_path_from_style_ledger(project, canonical_web)

    if cur_active and cur_active.strip() == canonical_web:
        location.reference_image_path = _pick_neighbor_version_after_delete(versions_before, canonical_web)
        storage.save_project(project)

    report = _build_style_sync_report(project)
    report["rate_limit"] = ai_engine.get_rate_limit_status()
    return {
        "location": location.model_dump(mode="json"),
        "deleted_path": canonical_web,
        "style_sync": report,
    }


@app.post("/api/projects/{project_id}/style/select-reference", tags=["style-restyle"])
async def select_or_attach_style_reference(
    project_id: str,
    payload: AssetPathSelectRequest,
    storage: StorageDep,
    ai_engine: AIEngineDep,
) -> dict[str, Any]:
    """Re-attach a created style reference image from disk to project.style_anchor.reference_image_paths."""
    project = storage.load_project(project_id)
    f_path, canonical_web = _resolve_project_image_strict(project.id, payload.path)
    if not f_path.is_file():
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Selected style image was not found on disk.")

    if canonical_web not in project.style_anchor.reference_image_paths:
        project.style_anchor.reference_image_paths.append(canonical_web)
        storage.save_project(project)

    report = _build_style_sync_report(project)
    report["rate_limit"] = ai_engine.get_rate_limit_status()
    return {
        "style_anchor": project.style_anchor.model_dump(mode="json"),
        "selected_path": canonical_web,
        "style_sync": report,
    }


@app.delete("/api/projects/{project_id}/style/reference-file", tags=["style-restyle"])
async def delete_style_reference_from_disk(
    project_id: str,
    storage: StorageDep,
    ai_engine: AIEngineDep,
    path: str = Query(..., description="Web path of the style reference image to permanently remove from disk."),
) -> dict[str, Any]:
    """Detach (if attached) and permanently delete a Global Style Reference image file from the hard drive."""
    project = storage.load_project(project_id)
    f_path, canonical_web = _resolve_project_image_strict(project.id, path)

    if canonical_web in (project.style_anchor.reference_image_paths or []):
        project.style_anchor.reference_image_paths = [
            p for p in project.style_anchor.reference_image_paths if p != canonical_web
        ]
        storage.save_project(project)

    if f_path.is_file():
        f_path.unlink(missing_ok=True)
    _purge_path_from_style_ledger(project, canonical_web)

    report = _build_style_sync_report(project)
    report["rate_limit"] = ai_engine.get_rate_limit_status()
    return {
        "style_anchor": project.style_anchor.model_dump(mode="json"),
        "deleted_path": canonical_web,
        "style_sync": report,
    }


@app.post("/api/projects/{project_id}/panels/{panel_id}/restyle", tags=["style-restyle"])
async def restyle_panel_take(
    project_id: str,
    panel_id: str,
    storage: StorageDep,
    ai_engine: AIEngineDep,
    payload: PanelRestyleRequest | None = None,
) -> dict[str, Any]:
    """
    Pose-, camera-, and layout-preserving style conversion of an existing panel take.
    Appends the restyled image as a new candidate take (so the prior take is preserved)
    and optionally auto-approves it.
    """
    req = payload or PanelRestyleRequest()
    project = storage.load_project(project_id)
    panel = next((p for p in (project.panels or []) if p.id == panel_id), None)
    if panel is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Panel '{panel_id}' not found in project '{project.id}'.",
        )

    cands = list(panel.candidates or [])
    source_path = (
        (req.candidate_path or "").strip()
        or panel.approved_image_path
        or (cands[-1] if cands else None)
    )
    if not source_path:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Panel '{panel_id}' has no existing image to restyle.",
        )

    ledger = _load_or_init_style_ledger(project)
    current_fp = _compute_style_fingerprint(project.style_anchor)
    fp_map: dict[str, str] = ledger.get("image_fingerprints") or {}
    style_refs = _synced_style_refs(storage, project, ledger)

    is_mono = _is_monochrome_target_style(project.style_anchor)
    chars_by_id = {c.id: c for c in (project.characters or [])}
    cast_cues: list[str] = []
    for cid in panel.character_ids or []:
        ch = chars_by_id.get(cid)
        if not ch:
            continue
        if is_mono:
            cast_cues.append(ch.name)
        else:
            cue = f"{ch.name} ({(ch.immutable_traits or '')[:140]}; {(ch.default_outfit or '')[:140]})"
            cast_cues.append(cue)

    loc_cue = ""
    if panel.location_id and not is_mono:
        loc = next((l for l in (project.locations or []) if l.id == panel.location_id), None)
        if loc:
            loc_cue = f" Environment: {loc.name} ({(loc.description or '')[:160]})."

    cast_line = f" Characters in frame: {'; '.join(cast_cues)}." if cast_cues else ""
    panel_context = (
        f"Sequential comic book story panel (Page {panel.page_number}, Panel {panel.panel_order}, "
        f"camera angle: {panel.camera_angle}).{cast_line}{loc_cue} "
        "CRITICAL: Keep the EXACT composition, character placement, poses, facial expressions, and camera framing "
        "of the attached panel image so existing speech bubble placements and pointer tails stay aligned."
    )

    img_bytes = await ai_engine.restyle_image(
        base_image=source_path,
        style_prompt_block=project.style_anchor.to_prompt_block(),
        asset_context=panel_context,
        extra_instructions=req.extra_instructions,
    )

    latest_project = storage.load_project(project_id)
    latest_panel = next((p for p in (latest_project.panels or []) if p.id == panel_id), None)
    if latest_panel is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Panel no longer exists.")

    new_web = _save_panel_image_safe(
        storage=storage,
        project_id=latest_project.id,
        image_bytes=img_bytes,
        filename=f"{panel_id}_restyle_{uuid4().hex[:8]}.png",
    )
    if latest_panel.candidates is None:
        latest_panel.candidates = []
    latest_panel.candidates.append(new_web)

    if req.auto_approve:
        latest_panel.approved_image_path = new_web
        for pg in latest_project.pages or []:
            for slot in getattr(pg, "slots", None) or []:
                if getattr(slot, "panel_id", None) == panel_id and getattr(slot, "image_path", None):
                    slot.image_path = None

    storage.save_project(latest_project)
    updated_ledger = _stamp_project_images(latest_project, [new_web], current_fp)
    return {
        "panel": latest_panel.model_dump(mode="json"),
        "new_candidate_path": new_web,
        "style_sync": _build_style_sync_report(latest_project, updated_ledger),
        "rate_limit": ai_engine.get_rate_limit_status(),
    }


@app.post("/api/projects/{project_id}/panels/{panel_id}/select-take", tags=["style-restyle"])
async def select_or_restore_panel_take(
    project_id: str,
    panel_id: str,
    payload: PanelTakeSelectRequest,
    storage: StorageDep,
    ai_engine: AIEngineDep,
) -> dict[str, Any]:
    """Ensure an existing panel take on disk is attached in panel.candidates and optionally approved."""
    project = storage.load_project(project_id)
    panel = next((p for p in (project.panels or []) if p.id == panel_id), None)
    if panel is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=f"Panel '{panel_id}' not found.")

    f_path, canonical_web = _resolve_project_image_strict(project.id, payload.path)
    if not f_path.is_file():
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Selected panel image was not found on disk.")

    if panel.candidates is None:
        panel.candidates = []
    changed = False
    if canonical_web not in panel.candidates:
        panel.candidates.append(canonical_web)
        changed = True
    if payload.approve and panel.approved_image_path != canonical_web:
        panel.approved_image_path = canonical_web
        for pg in project.pages or []:
            for slot in getattr(pg, "slots", None) or []:
                if getattr(slot, "panel_id", None) == panel_id and getattr(slot, "image_path", None):
                    slot.image_path = None
        changed = True
    if changed:
        storage.save_project(project)

    report = _build_style_sync_report(project)
    report["rate_limit"] = ai_engine.get_rate_limit_status()
    return {
        "panel": panel.model_dump(mode="json"),
        "selected_path": canonical_web,
        "style_sync": report,
    }


@app.delete("/api/projects/{project_id}/panels/{panel_id}/candidate-file", tags=["style-restyle"])
async def delete_panel_candidate_from_disk(
    project_id: str,
    panel_id: str,
    storage: StorageDep,
    ai_engine: AIEngineDep,
    path: str = Query(..., description="Web path of the panel candidate PNG to permanently delete from disk."),
) -> dict[str, Any]:
    """Remove a panel candidate take from project state AND permanently delete its PNG file from the hard drive."""
    project = storage.load_project(project_id)
    panel = next((p for p in (project.panels or []) if p.id == panel_id), None)
    if panel is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=f"Panel '{panel_id}' not found.")

    f_path, canonical_web = _resolve_project_image_strict(project.id, path)

    if panel.candidates:
        panel.candidates = [c for c in panel.candidates if c != canonical_web]

    cand_qa = getattr(panel, "candidate_qa", None)
    if isinstance(cand_qa, dict):
        cand_qa.pop(canonical_web, None)

    qa_rep = getattr(panel, "qa_report", None)
    if qa_rep is not None:
        checked_p = qa_rep.get("checked_image_path") if isinstance(qa_rep, dict) else getattr(qa_rep, "checked_image_path", None)
        if checked_p == canonical_web:
            panel.qa_report = None

    cutouts = getattr(panel, "layer_cutouts", None)
    if isinstance(cutouts, dict) and canonical_web in cutouts:
        rec = cutouts.pop(canonical_web, None)
        if rec is not None:
            fg_p = rec.get("foreground_image_path") if isinstance(rec, dict) else getattr(rec, "foreground_image_path", None)
            bg_p = rec.get("background_image_path") if isinstance(rec, dict) else getattr(rec, "background_image_path", None)
            for deriv in (fg_p, bg_p):
                if deriv:
                    try:
                        df_path, _ = _resolve_project_image_strict(project.id, deriv)
                        if df_path.is_file():
                            df_path.unlink(missing_ok=True)
                    except HTTPException:
                        pass

    if panel.approved_image_path == canonical_web:
        panel.approved_image_path = panel.candidates[-1] if panel.candidates else None
        for pg in project.pages or []:
            for slot in getattr(pg, "slots", None) or []:
                if getattr(slot, "image_path", None) == canonical_web:
                    slot.image_path = None

    if f_path.is_file():
        f_path.unlink(missing_ok=True)
    _purge_path_from_style_ledger(project, canonical_web)
    storage.save_project(project)

    report = _build_style_sync_report(project)
    report["rate_limit"] = ai_engine.get_rate_limit_status()
    return {
        "panel": panel.model_dump(mode="json"),
        "deleted_path": canonical_web,
        "style_sync": report,
    }


app.include_router(storyboard_router)
app.include_router(panel_studio_router)
app.include_router(inpaint_router)


# ---------------------------------------------------------------------------
# Static & Workspace Asset Mounts
# ---------------------------------------------------------------------------

app.mount("/workspace", StaticFiles(directory=str(WORKSPACE_DIR)), name="workspace")
app.mount("/static", StaticFiles(directory=str(STATIC_DIR)), name="static")
app.mount("/", StaticFiles(directory=str(STATIC_DIR), html=True), name="frontend")


if __name__ == "__main__":
    uvicorn.run("main:app", host="127.0.0.1", port=8000, reload=True)
