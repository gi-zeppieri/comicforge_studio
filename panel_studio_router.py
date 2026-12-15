"""
File: panel_studio_router.py
ComicForge Studio - Step 4 Multi-Reference Panel Generator & Automated Visual QA Router.

Endpoints:
  - POST   /api/projects/{project_id}/panels/{panel_id}/generate
  - POST   /api/projects/{project_id}/panels/{panel_id}/qa-check
  - POST   /api/projects/{project_id}/panels/{panel_id}/approve
  - POST   /api/projects/{project_id}/panels/{panel_id}/auto-fix
  - PATCH  /api/projects/{project_id}/panels/{panel_id}/studio-settings
  - DELETE /api/projects/{project_id}/panels/{panel_id}/candidates
"""

from __future__ import annotations

import asyncio
import logging
from typing import Annotated, Any
from uuid import uuid4

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status

from ai_engine import (
    AIEngine,
    AIEngineError,
    PANEL_QA_JSON_SCHEMA,
    SUPPORTED_ASPECT_RATIOS,
)
from models import (
    Character,
    Location,
    Panel,
    PanelApproveRequest,
    PanelAutoFixRequest,
    PanelGenerateRequest,
    PanelQACheckRequest,
    PanelQACheckResponse,
    PanelStudioSettingsRequest,
    Project,
    QAReport,
)
from storage import InvalidPathError, StorageManager

logger = logging.getLogger("comicforge.panel_studio")

router = APIRouter(prefix="/api/projects/{project_id}", tags=["panel-studio"])


def _get_storage(request: Request) -> StorageManager:
    return request.app.state.storage


def _get_ai_engine(request: Request) -> AIEngine:
    return request.app.state.ai_engine


StorageDep = Annotated[StorageManager, Depends(_get_storage)]
AIEngineDep = Annotated[AIEngine, Depends(_get_ai_engine)]


CAMERA_ANGLE_GUIDANCE: dict[str, str] = {
    "establishing_wide": "Wide establishing shot showcasing full environment geography and spatial staging",
    "wide_shot": "Full-figure wide action shot with clear surrounding environment context",
    "medium_shot": "Waist-up medium comic shot balancing character body language and background",
    "medium_close_up": "Chest-up medium close-up emphasizing facial expression and gesture",
    "close_up": "Tight dramatic close-up on face and shoulders",
    "extreme_close_up": "Extreme macro close-up focusing on eyes, hands, or critical detail",
    "low_angle": "Dramatic low-angle camera looking upward for heroic or imposing presence",
    "high_angle": "High-angle camera looking downward to emphasize scale or vulnerability",
    "over_the_shoulder": "Cinematic over-the-shoulder perspective framing conversational or confrontational depth",
    "birds_eye": "Top-down overhead bird's-eye view of the scene layout",
    "dutch_tilt": "Dynamic tilted Dutch-angle framing kinetic tension and momentum",
}


# ---------------------------------------------------------------------------
# Priority Reference Builder & Explicit Role Mapping
# ---------------------------------------------------------------------------


def _find_panel(project: Project, panel_id: str) -> Panel:
    for pn in project.panels:
        if pn.id == panel_id:
            return pn
    raise HTTPException(
        status_code=status.HTTP_404_NOT_FOUND,
        detail=f"Panel '{panel_id}' not found in project '{project.id}'.",
    )


def _asset_exists(storage: StorageManager, web_path: str | None) -> bool:
    if not web_path:
        return False
    try:
        storage.resolve_asset_path(web_path)
        return True
    except (FileNotFoundError, InvalidPathError):
        return False


def _resolve_previous_panel(project: Project, panel: Panel) -> Panel | None:
    """Resolve the preceding panel via panel.previous_panel_id or reading-order fallback."""
    if panel.previous_panel_id:
        explicit = next((p for p in project.panels if p.id == panel.previous_panel_id), None)
        if explicit is not None:
            return explicit

    ordered = sorted(project.panels, key=lambda p: (p.page_number, p.panel_order))
    for idx, candidate in enumerate(ordered):
        if candidate.id == panel.id and idx > 0:
            return ordered[idx - 1]
    return None


def build_panel_reference_stack(
    storage: StorageManager,
    project: Project,
    panel: Panel,
    chain_continuity: bool = True,
    index_offset: int = 1,
) -> tuple[list[str], list[str], list[dict[str, Any]], list[str]]:
    """
    Build the multimodal reference image stack in strict priority order:
      (1) Locked Character Turnaround Sheets for `panel.character_ids`
      (2) `Location` reference sheet for `panel.location_id`
      (3) `StyleAnchor` reference image
      (4) Previous panel's approved image (when `chain_continuity` is True)

    Args:
        index_offset: 1-based starting image index in Gemini prompt contents
                      (1 for generate_image; 2 for edit_image where Image 1 is base_image).

    Returns:
        (ref_paths, role_mapping_lines, manifest_items, fallback_context_lines)
    """
    ref_paths: list[str] = []
    role_lines: list[str] = []
    manifest: list[dict[str, Any]] = []
    fallback_notes: list[str] = []

    char_by_id: dict[str, Character] = {c.id: c for c in project.characters}
    loc_by_id: dict[str, Location] = {l.id: l for l in project.locations}

    def _add_ref(path: str, role_key: str, label: str, role_sentence_fn) -> None:
        if path in ref_paths:
            return
        img_index = index_offset + len(ref_paths)
        ref_paths.append(path)
        role_sentence = role_sentence_fn(img_index)
        role_lines.append(role_sentence)
        manifest.append(
            {
                "image_index": img_index,
                "role": role_key,
                "label": label,
                "path": path,
            }
        )

    # ------------------------------------------------------------------
    # Priority (1): Locked Character Turnaround Sheets for panel.character_ids
    # ------------------------------------------------------------------
    for cid in panel.character_ids:
        char = char_by_id.get(cid)
        if char is None:
            continue
        if char.is_locked and _asset_exists(storage, char.turnaround_image_path):
            assert char.turnaround_image_path is not None
            cname = char.name
            _add_ref(
                path=char.turnaround_image_path,
                role_key="character_turnaround",
                label=f"{cname} (Locked Soul ID)",
                role_sentence_fn=lambda idx, n=cname: (
                    f"Image {idx} is Character '{n}''s turnaround sheet (Locked Soul ID). "
                    f"Match {n}'s exact facial features, hairstyle, proportions, and default outfit from Image {idx}, "
                    f"depicting {n} once in natural scene action (never draw a 4-view turnaround lineup in the panel)."
                ),
            )
        else:
            # Fallback textual brief when a tagged character is unlocked or lacks a turnaround image
            trait_desc = char.immutable_traits.strip() or "consistent comic features"
            outfit_desc = char.default_outfit.strip() or "signature outfit"
            fallback_notes.append(
                f"Character '{char.name}' (no locked turnaround image attached): "
                f"Immutable Traits: {trait_desc}. Default Outfit: {outfit_desc}."
            )

    # ------------------------------------------------------------------
    # Priority (2): Location Reference Sheet for panel.location_id
    # ------------------------------------------------------------------
    if panel.location_id:
        loc = loc_by_id.get(panel.location_id)
        if loc is not None:
            if _asset_exists(storage, loc.reference_image_path):
                assert loc.reference_image_path is not None
                lname = loc.name
                ldesc = loc.description.strip()
                _add_ref(
                    path=loc.reference_image_path,
                    role_key="location_reference",
                    label=f"{lname} (Location Sheet)",
                    role_sentence_fn=lambda idx, n=lname, d=ldesc: (
                        f"Image {idx} is Location '{n}''s establishing reference sheet. "
                        f"Match its architectural geometry, recurring props, spatial layout, and atmosphere"
                        + (f" ({d})." if d else ".")
                    ),
                )
            elif loc.description.strip():
                fallback_notes.append(f"Setting / Location '{loc.name}': {loc.description.strip()}")

    # ------------------------------------------------------------------
    # Priority (3): Global StyleAnchor Reference Image
    # ------------------------------------------------------------------
    valid_style_paths = [
        p for p in (project.style_anchor.reference_image_paths or []) if _asset_exists(storage, p)
    ]
    if valid_style_paths:
        # Use the latest active style anchor benchmark image
        primary_style_path = valid_style_paths[-1]
        _add_ref(
            path=primary_style_path,
            role_key="style_anchor",
            label="Global StyleAnchor",
            role_sentence_fn=lambda idx: (
                f"Image {idx} is the project's Global StyleAnchor reference image. "
                "Match its exact ink linework weight, shading texture, and color palette grading."
            ),
        )

    # ------------------------------------------------------------------
    # Priority (4): Previous Panel's Approved Image (Scene Continuity)
    # ------------------------------------------------------------------
    if chain_continuity:
        prev_panel = _resolve_previous_panel(project, panel)
        if prev_panel is not None and _asset_exists(storage, prev_panel.approved_image_path):
            assert prev_panel.approved_image_path is not None
            prev_tag = f"Panel {prev_panel.page_number}.{prev_panel.panel_order}"
            _add_ref(
                path=prev_panel.approved_image_path,
                role_key="previous_panel",
                label=f"{prev_tag} (Continuity)",
                role_sentence_fn=lambda idx, tag=prev_tag: (
                    f"Image {idx} is the previous panel's approved image ({tag}) for sequential scene continuity. "
                    "Maintain consistent lighting direction, weather, prop placement, and spatial continuity "
                    "while advancing the scene to the new camera angle and action beat below."
                ),
            )

    return ref_paths, role_lines, manifest, fallback_notes


def compile_panel_generation_prompt(
    project: Project,
    panel: Panel,
    role_lines: list[str],
    fallback_notes: list[str],
    extra_instructions: str = "",
    variation_idx: int = 0,
    total_variations: int = 1,
) -> str:
    """Assemble the complete multi-reference comic panel prompt with explicit Image 1..N role mapping."""
    sections: list[str] = [project.style_anchor.to_prompt_block()]

    if role_lines:
        role_block = "\n".join(f"- {line}" for line in role_lines)
        sections.append(f"=== REFERENCE IMAGE ROLE MAPPING (PRIORITY ORDER) ===\n{role_block}")

    if fallback_notes:
        notes_block = "\n".join(f"- {note}" for note in fallback_notes)
        sections.append(f"=== ADDITIONAL CAST & SETTING CONTEXT ===\n{notes_block}")

    cam_key = (panel.camera_angle or "medium_shot").strip().lower()
    cam_desc = CAMERA_ANGLE_GUIDANCE.get(cam_key, cam_key.replace("_", " "))
    action_prompt = (
        panel.visual_prompt.strip()
        or "Dramatic sequential comic beat matching the active characters and location."
    )

    spec_lines = [
        "=== PANEL PRODUCTION SPECIFICATION ===",
        f"PANEL SLOT: Page {panel.page_number}, Panel {panel.panel_order}",
        f"CAMERA ANGLE & FRAMING: {cam_key} — {cam_desc}.",
        f"SCENE ACTION & STAGING:\n{action_prompt}",
    ]
    if extra_instructions.strip():
        spec_lines.append(f"ADDITIONAL ART DIRECTION / QA FIX:\n{extra_instructions.strip()}")
    if total_variations > 1:
        spec_lines.append(
            f"VARIATION TAKE: Candidate {variation_idx + 1} of {total_variations} "
            "(explore a distinct, natural cinematic micro-staging while strictly obeying all reference identities)."
        )
    sections.append("\n".join(spec_lines))

    sections.append(
        "=== STRICT COMIC PANEL HYGIENE ===\n"
        "- Render a single cohesive comic panel illustration filling the entire frame edge-to-edge.\n"
        "- STRICTLY NO speech bubbles, NO thought balloons, NO narration caption boxes, NO written text, "
        "NO SFX lettering, and NO watermarks (all lettering is added later as vector overlays).\n"
        "- Depict each tagged character only ONCE in natural scene action—never copy the multi-pose layout of a turnaround sheet."
    )

    return "\n\n".join(sections)


# ---------------------------------------------------------------------------
# Internal Visual QA Runner (reused by /qa-check and /auto-fix)
# ---------------------------------------------------------------------------


async def execute_visual_qa_inspection(
    storage: StorageManager,
    ai_engine: AIEngine,
    project: Project,
    panel: Panel,
    target_image_path: str,
) -> QAReport:
    """
    Compare `target_image_path` directly against tagged characters' locked turnaround sheets
    using `ai_engine.analyze_json` and return a validated `QAReport`.
    """
    if not _asset_exists(storage, target_image_path):
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Candidate image '{target_image_path}' was not found on disk.",
        )

    qa_images: list[str] = [target_image_path]
    image_role_lines: list[str] = [
        "Image 1 is the CANDIDATE COMIC PANEL ARTWORK under Visual QA inspection."
    ]
    text_only_expectations: list[str] = []

    char_by_id: dict[str, Character] = {c.id: c for c in project.characters}
    for cid in panel.character_ids:
        char = char_by_id.get(cid)
        if char is None:
            continue

        has_sheet = _asset_exists(storage, char.turnaround_image_path)
        if char.is_locked and has_sheet:
            assert char.turnaround_image_path is not None
            qa_images.append(char.turnaround_image_path)
            idx = len(qa_images)
            image_role_lines.append(
                f"Image {idx} is Character '{char.name}''s LOCKED 4-View Turnaround Sheet (Soul ID Ground Truth). "
                f"Immutable Traits: {char.immutable_traits or 'Match turnaround sheet'}. "
                f"Expected Outfit: {char.default_outfit or 'Match turnaround sheet'}."
            )
        elif has_sheet:
            # Character has a turnaround sheet on disk but isn't locked yet — attach for visual check
            assert char.turnaround_image_path is not None
            qa_images.append(char.turnaround_image_path)
            idx = len(qa_images)
            image_role_lines.append(
                f"Image {idx} is Character '{char.name}''s Turnaround Sheet (currently unlocked). "
                f"Immutable Traits: {char.immutable_traits or 'Match sheet'}. "
                f"Expected Outfit: {char.default_outfit or 'Match sheet'}."
            )
        else:
            text_only_expectations.append(
                f"- Character '{char.name}' (no turnaround sheet generated yet): "
                f"Expected Traits: {char.immutable_traits or 'N/A'}; Expected Outfit: {char.default_outfit or 'N/A'}."
            )

    # Also include Location sheet if locked/present for environmental sanity checking
    if panel.location_id:
        loc = next((l for l in project.locations if l.id == panel.location_id), None)
        if loc is not None and _asset_exists(storage, loc.reference_image_path):
            assert loc.reference_image_path is not None
            qa_images.append(loc.reference_image_path)
            idx = len(qa_images)
            image_role_lines.append(
                f"Image {idx} is Location '{loc.name}''s Reference Sheet (background setting context: {loc.description})."
            )

    roles_block = "\n".join(f"- {line}" for line in image_role_lines)
    extra_cast_block = (
        "\n=== TEXT-ONLY CHARACTER EXPECTATIONS ===\n" + "\n".join(text_only_expectations)
        if text_only_expectations
        else ""
    )

    qa_prompt = (
        "You are the Lead Continuity & Visual QA Supervisor for ComicForge Studio.\n"
        "Inspect Image 1 (the generated Candidate Comic Panel) directly against the attached Character "
        "Turnaround Sheet(s) and panel production brief.\n\n"
        f"=== ATTACHED IMAGES ===\n{roles_block}"
        f"{extra_cast_block}\n\n"
        "=== INTENDED PANEL BRIEF ===\n"
        f"- Panel: Page {panel.page_number}, Panel {panel.panel_order}\n"
        f"- Camera Angle: {panel.camera_angle}\n"
        f"- Visual Prompt: {panel.visual_prompt}\n"
        f"- Required Style: {project.style_anchor.art_style}\n\n"
        "=== VISUAL QA INSPECTION CHECKLIST ===\n"
        "1. CHARACTER IDENTITY DRIFT: Compare every tagged character in Image 1 against their turnaround sheet. "
        "Flag wrong hair color/cut, missing or swapped scars/cybernetics/glasses/facial features, wrong eye details, or missing tagged characters.\n"
        "2. COSTUME & WARDROBE DRIFT: Flag wrong clothing colors or missing signature outfit items relative to the turnaround sheet "
        "(unless the Visual Prompt explicitly calls for costume damage or a wardrobe change).\n"
        "3. TURNAROUND LINEUP ARTIFACT: Flag if Image 1 accidentally drew multiple standing copies of the same character instead of a single scene pose.\n"
        "4. PANEL HYGIENE: Flag if Image 1 contains baked-in speech bubbles, caption boxes, gibberish text, or watermarks.\n\n"
        "=== SCORING & OUTPUT RULES ===\n"
        "- Allow natural perspective, dynamic pose foreshortening, and dramatic scene lighting tints (e.g. neon/night lighting shadows) without penalizing.\n"
        "- Set `passed` to `true` (and `drift_issues` to `[]`, `suggested_fix_prompt` to `\"\"`) if character likeness, costume, and panel hygiene are faithful.\n"
        "- Set `passed` to `false` if noticeable character drift, missing characters, turnaround duplication, or speech-bubble artifacts exist. "
        "List each concrete defect in `drift_issues` and provide a direct, actionable image-repair instruction in `suggested_fix_prompt`."
    )

    raw_qa = await ai_engine.analyze_json(
        prompt=qa_prompt,
        images=qa_images,
        response_schema=PANEL_QA_JSON_SCHEMA,
    )

    raw_passed = bool(raw_qa.get("passed", True))
    raw_score = float(raw_qa.get("score", 95.0 if raw_passed else 55.0))
    raw_score = max(0.0, min(100.0, raw_score))

    raw_issues = [
        str(item).strip()
        for item in (raw_qa.get("drift_issues") or [])
        if str(item).strip()
    ]
    fix_prompt = str(raw_qa.get("suggested_fix_prompt") or "").strip()
    char_summary = str(raw_qa.get("character_consistency") or "").strip()

    # Keep `passed`, `drift_issues`, and `suggested_fix_prompt` logically consistent
    if raw_issues and raw_score < 75.0:
        raw_passed = False

    if raw_passed:
        raw_issues = []
        fix_prompt = ""
    else:
        if not raw_issues:
            raw_issues = [
                "Character likeness or outfit drifted from the locked turnaround reference sheet."
            ]
        if not fix_prompt:
            fix_prompt = (
                "Repair the panel to match the attached character turnaround reference sheet(s): "
                + "; ".join(raw_issues)
            )

    return QAReport(
        passed=raw_passed,
        score=round(raw_score, 1),
        drift_issues=raw_issues,
        suggested_fix_prompt=fix_prompt,
        character_consistency=char_summary,
        checked_image_path=target_image_path,
    )


# ---------------------------------------------------------------------------
# Step 4 REST Endpoints
# ---------------------------------------------------------------------------


@router.patch("/panels/{panel_id}/studio-settings", response_model=Panel)
async def update_panel_studio_settings(
    project_id: str,
    panel_id: str,
    payload: PanelStudioSettingsRequest,
    storage: StorageDep,
) -> Panel:
    """Persist per-panel variation count (1-4) and Chain Scene Continuity toggle."""
    pid = storage.validate_project_id(project_id)
    with storage._get_lock(pid):
        project = storage.load_project(pid)
        panel = _find_panel(project, panel_id)
        if payload.num_variations is not None:
            panel.num_variations = payload.num_variations
        if payload.chain_continuity is not None:
            panel.chain_continuity = payload.chain_continuity
        storage.save_project(project)
        return panel


@router.post("/panels/{panel_id}/generate", response_model=Panel)
async def generate_panel_variations(
    project_id: str,
    panel_id: str,
    payload: PanelGenerateRequest,
    storage: StorageDep,
    ai_engine: AIEngineDep,
) -> Panel:
    """
    Run `num_variations` (1 to 4) parallel async image generations conditioned on the
    4-tier priority reference list with explicit Image 1..N role mapping.
    """
    pid = storage.validate_project_id(project_id)

    # Persist any inline prompt/framing/settings edits before launching async generation
    with storage._get_lock(pid):
        project = storage.load_project(pid)
        panel = _find_panel(project, panel_id)

        if payload.visual_prompt is not None:
            panel.visual_prompt = payload.visual_prompt.strip()
        if payload.camera_angle is not None:
            panel.camera_angle = payload.camera_angle.strip() or panel.camera_angle
        if payload.aspect_ratio is not None:
            if payload.aspect_ratio not in SUPPORTED_ASPECT_RATIOS:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail=f"Unsupported aspect_ratio '{payload.aspect_ratio}'.",
                )
            panel.aspect_ratio = payload.aspect_ratio

        panel.num_variations = payload.num_variations
        panel.chain_continuity = payload.chain_continuity
        storage.save_project(project)

        # Snapshot prompt inputs & priority-ordered reference stack
        target_ratio = (
            panel.aspect_ratio
            if panel.aspect_ratio in SUPPORTED_ASPECT_RATIOS
            else project.style_anchor.aspect_ratio_default
        )
        if target_ratio not in SUPPORTED_ASPECT_RATIOS:
            target_ratio = "3:4"

        ref_paths, role_lines, manifest, fallback_notes = build_panel_reference_stack(
            storage=storage,
            project=project,
            panel=panel,
            chain_continuity=payload.chain_continuity,
            index_offset=1,
        )

        variation_prompts = [
            compile_panel_generation_prompt(
                project=project,
                panel=panel,
                role_lines=role_lines,
                fallback_notes=fallback_notes,
                extra_instructions=payload.extra_instructions,
                variation_idx=v_idx,
                total_variations=payload.num_variations,
            )
            for v_idx in range(payload.num_variations)
        ]

    # Run 1..4 parallel async image generations outside the filesystem lock
    results = await asyncio.gather(
        *(
            ai_engine.generate_image(
                prompt=v_prompt,
                reference_images=ref_paths,
                aspect_ratio=target_ratio,
            )
            for v_prompt in variation_prompts
        ),
        return_exceptions=True,
    )

    png_outputs: list[bytes] = []
    errors: list[Exception] = []
    for res in results:
        if isinstance(res, Exception):
            logger.error("Panel '%s' variation generation failed: %s", panel_id, res)
            errors.append(res)
        elif isinstance(res, (bytes, bytearray)) and res:
            png_outputs.append(bytes(res))

    if not png_outputs:
        first_err = errors[0] if errors else AIEngineError("No image bytes returned.")
        if isinstance(first_err, AIEngineError):
            raise first_err
        raise AIEngineError(str(first_err)) from first_err

    # Concurrency-safe reload -> save images -> update panel.candidates -> atomic write
    with storage._get_lock(pid):
        latest_project = storage.load_project(pid)
        latest_panel = _find_panel(latest_project, panel_id)

        new_web_paths: list[str] = []
        for idx, png_bytes in enumerate(png_outputs, start=1):
            web_path = storage.save_image(
                project_id=pid,
                category="panels",
                image_bytes=png_bytes,
                filename=f"p{latest_panel.page_number}_{latest_panel.panel_order}_{latest_panel.id}_v{idx}_{uuid4().hex[:6]}.png",
            )
            new_web_paths.append(web_path)

        if payload.replace_candidates:
            preserved = (
                [latest_panel.approved_image_path]
                if latest_panel.approved_image_path
                else []
            )
            latest_panel.candidates = preserved + [p for p in new_web_paths if p not in preserved]
        else:
            latest_panel.candidates.extend(new_web_paths)

        latest_panel.last_reference_manifest = manifest
        storage.save_project(latest_project)
        return latest_panel


@router.post("/panels/{panel_id}/qa-check", response_model=PanelQACheckResponse)
async def qa_check_panel_candidate(
    project_id: str,
    panel_id: str,
    storage: StorageDep,
    ai_engine: AIEngineDep,
    payload: PanelQACheckRequest | None = None,
) -> PanelQACheckResponse:
    """
    Compare a candidate panel image directly against the tagged characters' locked turnaround
    sheets via `ai_engine.analyze_json`. Returns `{ passed, drift_issues, suggested_fix_prompt, ... }`.
    """
    pid = storage.validate_project_id(project_id)
    project = storage.load_project(pid)
    panel = _find_panel(project, panel_id)

    requested_path = (payload.candidate_path or "").strip() if payload else ""
    target_path = (
        requested_path
        or panel.approved_image_path
        or (panel.candidates[-1] if panel.candidates else None)
    )
    if not target_path:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Panel has no candidate or approved image yet. Generate panel variations first.",
        )

    qa_report = await execute_visual_qa_inspection(
        storage=storage,
        ai_engine=ai_engine,
        project=project,
        panel=panel,
        target_image_path=target_path,
    )

    with storage._get_lock(pid):
        latest_project = storage.load_project(pid)
        latest_panel = _find_panel(latest_project, panel_id)
        latest_panel.qa_report = qa_report
        latest_panel.candidate_qa[target_path] = qa_report
        storage.save_project(latest_project)

    return PanelQACheckResponse(
        passed=qa_report.passed,
        drift_issues=qa_report.drift_issues,
        suggested_fix_prompt=qa_report.suggested_fix_prompt,
        score=qa_report.score,
        character_consistency=qa_report.character_consistency,
        checked_image_path=target_path,
        panel_id=panel.id,
        qa_report=qa_report,
    )


@router.post("/panels/{panel_id}/approve", response_model=Panel)
async def approve_panel_candidate(
    project_id: str,
    panel_id: str,
    payload: PanelApproveRequest,
    storage: StorageDep,
) -> Panel:
    """Set the chosen candidate image as `panel.approved_image_path` (or clear if empty)."""
    pid = storage.validate_project_id(project_id)
    chosen = payload.candidate_path if payload.candidate_path is not None else payload.image_path
    cleaned = (chosen or "").strip()

    with storage._get_lock(pid):
        project = storage.load_project(pid)
        panel = _find_panel(project, panel_id)

        if not cleaned:
            panel.approved_image_path = None
        else:
            if not _asset_exists(storage, cleaned):
                raise HTTPException(
                    status_code=status.HTTP_404_NOT_FOUND,
                    detail=f"Candidate image '{cleaned}' does not exist in workspace.",
                )
            if cleaned not in panel.candidates:
                panel.candidates.append(cleaned)
            panel.approved_image_path = cleaned
            if cleaned in panel.candidate_qa:
                panel.qa_report = panel.candidate_qa[cleaned]

        storage.save_project(project)
        return panel


@router.post("/panels/{panel_id}/auto-fix", response_model=Panel)
async def auto_fix_panel_candidate(
    project_id: str,
    panel_id: str,
    storage: StorageDep,
    ai_engine: AIEngineDep,
    payload: PanelAutoFixRequest | None = None,
) -> Panel:
    """
    1-Click Auto-Fix: Repair a candidate panel image using `ai_engine.edit_image` conditioned
    on the QA `suggested_fix_prompt` and the 4-tier priority reference sheets, then optionally
    re-verify Visual QA automatically.
    """
    pid = storage.validate_project_id(project_id)
    req = payload or PanelAutoFixRequest()

    project = storage.load_project(pid)
    panel = _find_panel(project, panel_id)

    # Resolve source candidate image to repair
    existing_qa = (
        QAReport.model_validate(panel.qa_report)
        if isinstance(panel.qa_report, dict)
        else panel.qa_report
    )
    target_path = (
        (req.candidate_path or "").strip()
        or (existing_qa.checked_image_path if existing_qa and existing_qa.checked_image_path else None)
        or panel.approved_image_path
        or (panel.candidates[-1] if panel.candidates else None)
    )
    if not target_path or not _asset_exists(storage, target_path):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="No valid candidate image found to auto-fix.",
        )

    # Resolve fix prompt from request, per-candidate QA report, or panel QA report
    cand_qa = panel.candidate_qa.get(target_path) or existing_qa
    fix_instruction = (req.fix_prompt or "").strip() or (
        cand_qa.suggested_fix_prompt.strip() if cand_qa else ""
    )
    if not fix_instruction:
        fix_instruction = (
            "Match every tagged character's exact facial features, hair, and default outfit "
            "strictly to their locked turnaround sheet, and remove any speech bubble or text artifacts."
        )

    chain_flag = req.chain_continuity if req.chain_continuity is not None else panel.chain_continuity

    # Image 1 in ai_engine.edit_image(mask_image=None) is base_image, so references start at Image 2
    ref_paths, role_lines, manifest, fallback_notes = build_panel_reference_stack(
        storage=storage,
        project=project,
        panel=panel,
        chain_continuity=chain_flag,
        index_offset=2,
    )

    role_block = (
        "Reference Sheet Role Mapping:\n" + "\n".join(f"- {line}" for line in role_lines) + "\n\n"
        if role_lines
        else ""
    )
    notes_block = (
        "Additional Character/Setting Context:\n" + "\n".join(f"- {n}" for n in fallback_notes) + "\n\n"
        if fallback_notes
        else ""
    )
    compiled_edit_prompt = (
        f"{project.style_anchor.to_prompt_block()}\n\n"
        f"{role_block}{notes_block}"
        f"TARGETED VISUAL QA DRIFT REPAIR FOR IMAGE 1:\n{fix_instruction}\n\n"
        "Preserve Image 1's intended camera angle, composition, and non-drifted elements. "
        "Ensure zero speech bubbles, caption boxes, or text appear in the output."
    )

    repaired_png = await ai_engine.edit_image(
        base_image=target_path,
        mask_image=None,
        edit_prompt=compiled_edit_prompt,
        reference_images=ref_paths,
    )

    with storage._get_lock(pid):
        latest_project = storage.load_project(pid)
        latest_panel = _find_panel(latest_project, panel_id)
        repaired_web_path = storage.save_image(
            project_id=pid,
            category="panels",
            image_bytes=repaired_png,
            filename=f"p{latest_panel.page_number}_{latest_panel.panel_order}_{latest_panel.id}_autofix_{uuid4().hex[:6]}.png",
        )
        latest_panel.candidates.append(repaired_web_path)
        latest_panel.last_reference_manifest = manifest
        if latest_panel.approved_image_path == target_path:
            latest_panel.approved_image_path = repaired_web_path
        storage.save_project(latest_project)

    if req.auto_recheck_qa:
        try:
            refreshed_project = storage.load_project(pid)
            refreshed_panel = _find_panel(refreshed_project, panel_id)
            new_qa = await execute_visual_qa_inspection(
                storage=storage,
                ai_engine=ai_engine,
                project=refreshed_project,
                panel=refreshed_panel,
                target_image_path=repaired_web_path,
            )
            with storage._get_lock(pid):
                final_project = storage.load_project(pid)
                final_panel = _find_panel(final_project, panel_id)
                final_panel.qa_report = new_qa
                final_panel.candidate_qa[repaired_web_path] = new_qa
                storage.save_project(final_project)
                return final_panel
        except Exception as exc:
            logger.warning("Auto-fix succeeded, but follow-up QA check encountered an error: %s", exc)

    fallback_proj = storage.load_project(pid)
    return _find_panel(fallback_proj, panel_id)


@router.delete("/panels/{panel_id}/candidates", response_model=Panel)
async def remove_panel_candidate(
    project_id: str,
    panel_id: str,
    storage: StorageDep,
    path: str = Query(..., description="Web path of the candidate image to remove from this panel."),
) -> Panel:
    """Remove an unwanted candidate variation from `panel.candidates`."""
    pid = storage.validate_project_id(project_id)
    cleaned = path.strip()

    with storage._get_lock(pid):
        project = storage.load_project(pid)
        panel = _find_panel(project, panel_id)
        panel.candidates = [c for c in panel.candidates if c != cleaned]
        panel.candidate_qa.pop(cleaned, None)
        panel.layer_cutouts.pop(cleaned, None)
        if panel.approved_image_path == cleaned:
            panel.approved_image_path = None
        storage.save_project(project)
        return panel
