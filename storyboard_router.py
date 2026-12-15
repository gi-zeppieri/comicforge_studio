"""
File: storyboard_router.py
ComicForge Studio - Step 3 Script-to-Storyboard Parser & Interactive Storyboard CRUD Router.

Endpoints:
  - POST   /api/projects/{project_id}/parse-script
  - PUT    /api/projects/{project_id}/script
  - POST   /api/projects/{project_id}/pages
  - PUT    /api/projects/{project_id}/pages/{page_number}
  - DELETE /api/projects/{project_id}/pages/{page_number}
  - POST   /api/projects/{project_id}/pages/{page_number}/panels
  - POST   /api/projects/{project_id}/pages/{page_number}/reorder-panels
  - PUT    /api/projects/{project_id}/panels/{panel_id}
  - DELETE /api/projects/{project_id}/panels/{panel_id}
"""

from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Request, status

from ai_engine import AIEngine, SUPPORTED_ASPECT_RATIOS, default_layout_for_panel_count
from models import (
    Bubble,
    BubbleDraftInput,
    Page,
    PageReorderPanelsRequest,
    PageTemplateUpdateRequest,
    Panel,
    PanelCreateRequest,
    PanelStoryboardUpdateRequest,
    ParseScriptRequest,
    Project,
    ScriptDraftSaveRequest,
)
from storage import StorageManager

router = APIRouter(prefix="/api/projects/{project_id}", tags=["storyboard"])


def _get_storage(request: Request) -> StorageManager:
    return request.app.state.storage


def _get_ai_engine(request: Request) -> AIEngine:
    return request.app.state.ai_engine


StorageDep = Annotated[StorageManager, Depends(_get_storage)]
AIEngineDep = Annotated[AIEngine, Depends(_get_ai_engine)]


# ---------------------------------------------------------------------------
# Internal Storyboard Continuity & Bubble Positioning Helpers
# ---------------------------------------------------------------------------


def estimate_bubble_coords(
    panel_order: int,
    panels_on_page: int,
    bubble_idx: int,
) -> tuple[float, float]:
    """
    Calculate non-overlapping initial (x, y) percentage coordinates on the page
    so extracted dialogue bubbles start over their respective panel slot.
    """
    if panels_on_page <= 3:
        # Vertical 3-tier stack
        base_x = 34.0
        row_height = 90.0 / max(1, panels_on_page)
        base_y = 8.0 + (panel_order - 1) * row_height
    elif panels_on_page == 4:
        # 2x2 grid
        col = (panel_order - 1) % 2
        row = (panel_order - 1) // 2
        base_x = 24.0 if col == 0 else 72.0
        base_y = 12.0 if row == 0 else 58.0
    else:
        # 5 or 6 panel 2x3 grid
        col = (panel_order - 1) % 2
        row = (panel_order - 1) // 2
        base_x = 24.0 if col == 0 else 72.0
        base_y = 10.0 + row * 31.0

    offset_x = min(88.0, base_x + (bubble_idx % 2) * 8.0)
    offset_y = min(92.0, base_y + bubble_idx * 8.5)
    return round(offset_x, 1), round(offset_y, 1)


def rechain_storyboard(project: Project) -> None:
    """
    Sort pages & panels deterministically, enforce 1..N panel_order per page,
    and link sequential `previous_panel_id` across reading order.
    """
    project.pages.sort(key=lambda pg: pg.page_number)
    project.panels.sort(key=lambda pn: (pn.page_number, pn.panel_order))

    by_page: dict[int, list[Panel]] = {}
    for pn in project.panels:
        by_page.setdefault(pn.page_number, []).append(pn)

    ordered_all: list[Panel] = []
    for page_num in sorted(by_page.keys()):
        page_panels = by_page[page_num]
        for idx, pn in enumerate(page_panels, start=1):
            pn.panel_order = idx
            ordered_all.append(pn)

    prev_id: str | None = None
    for pn in ordered_all:
        pn.previous_panel_id = prev_id
        prev_id = pn.id

    project.panels = ordered_all


def _ensure_page(project: Project, page_number: int) -> Page:
    for pg in project.pages:
        if pg.page_number == page_number:
            return pg
    new_page = Page(page_number=page_number, layout_template="grid_2x2")
    project.pages.append(new_page)
    project.pages.sort(key=lambda pg: pg.page_number)
    return new_page


def _resolve_speaker_char_id(project: Project, speaker: str, explicit_id: str | None) -> str | None:
    valid_ids = {c.id for c in project.characters}
    if explicit_id and explicit_id in valid_ids:
        return explicit_id
    cleaned = (speaker or "").strip().lower()
    if not cleaned or cleaned == "narrator":
        return None
    for c in project.characters:
        if c.name.lower() == cleaned or c.name.split()[0].lower() == cleaned:
            return c.id
    return None


def _sync_panel_bubbles(
    project: Project,
    page: Page,
    panel: Panel,
    bubble_inputs: list[BubbleDraftInput],
) -> None:
    """Replace bubbles linked to `panel.id` on `page`, preserving coordinates for existing bubble IDs."""
    existing_by_id: dict[str, Bubble] = {
        b.id: b for b in page.bubbles if b.panel_id == panel.id
    }
    other_bubbles: list[Bubble] = [b for b in page.bubbles if b.panel_id != panel.id]
    panels_on_page = max(1, sum(1 for p in project.panels if p.page_number == page.page_number))

    updated_panel_bubbles: list[Bubble] = []
    for idx, item in enumerate(bubble_inputs):
        text = item.text.strip()
        if not text:
            continue
        char_id = _resolve_speaker_char_id(project, item.speaker, item.character_id)
        if item.id and item.id in existing_by_id:
            prev = existing_by_id[item.id]
            prev.speaker = item.speaker.strip()
            prev.text = text
            prev.bubble_type = item.bubble_type
            prev.character_id = char_id
            updated_panel_bubbles.append(prev)
        else:
            bx, by = estimate_bubble_coords(panel.panel_order, panels_on_page, idx)
            updated_panel_bubbles.append(
                Bubble(
                    panel_id=panel.id,
                    character_id=char_id,
                    speaker=item.speaker.strip(),
                    text=text,
                    bubble_type=item.bubble_type,
                    x=bx,
                    y=by,
                )
            )

    page.bubbles = other_bubbles + updated_panel_bubbles


# ---------------------------------------------------------------------------
# Endpoints
# ---------------------------------------------------------------------------


@router.put("/script", response_model=Project)
async def save_script_draft(
    project_id: str,
    payload: ScriptDraftSaveRequest,
    storage: StorageDep,
) -> Project:
    """Save the creator's raw script text and target page count without running AI parsing."""
    project = storage.load_project(project_id)
    project.script_text = payload.script_text
    project.target_page_count = payload.target_page_count
    return storage.save_project(project)


@router.post("/parse-script", response_model=Project)
async def parse_script(
    project_id: str,
    payload: ParseScriptRequest,
    storage: StorageDep,
    ai_engine: AIEngineDep,
) -> Project:
    """
    Parse raw story prose or formatted script using Gemini 4 Carbon structured JSON output
    into Pages, Panels (3-6 per page), routed Cast/Location IDs, and initial speech bubbles.
    """
    project = storage.load_project(project_id)
    project.script_text = payload.script_text
    project.target_page_count = payload.target_page_count

    storyboard = await ai_engine.parse_script_to_storyboard(
        script_text=payload.script_text,
        project_data=project,
        target_page_count=payload.target_page_count,
        locked_only=payload.locked_only,
    )

    page_offset = 0
    if payload.mode == "append" and project.pages:
        page_offset = max(pg.page_number for pg in project.pages)
    elif payload.mode == "replace":
        project.pages = []
        project.panels = []

    for raw_page in storyboard.get("pages", []):
        page_num = int(raw_page["page_number"]) + page_offset
        raw_panels = raw_page.get("panels") or []
        layout_template = raw_page.get("layout_template") or default_layout_for_panel_count(len(raw_panels))

        page_bubbles: list[Bubble] = []
        total_panels_on_page = len(raw_panels)

        for raw_panel in raw_panels:
            panel_obj = Panel(
                page_number=page_num,
                panel_order=int(raw_panel["panel_order"]),
                visual_prompt=raw_panel.get("visual_prompt", ""),
                camera_angle=raw_panel.get("camera_angle", "medium_shot"),
                aspect_ratio=raw_panel.get("aspect_ratio") or project.style_anchor.aspect_ratio_default,
                character_ids=list(raw_panel.get("character_ids") or []),
                location_id=raw_panel.get("location_id"),
            )
            project.panels.append(panel_obj)

            for b_idx, raw_bub in enumerate(raw_panel.get("bubbles") or []):
                bx, by = estimate_bubble_coords(panel_obj.panel_order, total_panels_on_page, b_idx)
                page_bubbles.append(
                    Bubble(
                        panel_id=panel_obj.id,
                        character_id=raw_bub.get("character_id"),
                        speaker=raw_bub.get("speaker", ""),
                        text=raw_bub.get("text", ""),
                        bubble_type=raw_bub.get("bubble_type", "speech"),
                        x=bx,
                        y=by,
                    )
                )

        project.pages.append(
            Page(
                page_number=page_num,
                layout_template=layout_template,
                bubbles=page_bubbles,
            )
        )

    rechain_storyboard(project)
    return storage.save_project(project)


@router.post("/pages", response_model=Project, status_code=status.HTTP_201_CREATED)
async def add_storyboard_page(
    project_id: str,
    storage: StorageDep,
) -> Project:
    """Append a new blank page with 3 starter storyboard panels."""
    project = storage.load_project(project_id)
    next_page_num = max((pg.page_number for pg in project.pages), default=0) + 1

    new_page = Page(page_number=next_page_num, layout_template="vertical_3")
    project.pages.append(new_page)
    for order in range(1, 4):
        project.panels.append(
            Panel(
                page_number=next_page_num,
                panel_order=order,
                camera_angle="medium_shot",
                aspect_ratio=project.style_anchor.aspect_ratio_default,
                visual_prompt="",
            )
        )

    rechain_storyboard(project)
    return storage.save_project(project)


@router.put("/pages/{page_number}", response_model=Project)
async def update_page_template(
    project_id: str,
    page_number: int,
    payload: PageTemplateUpdateRequest,
    storage: StorageDep,
) -> Project:
    """Update a page's layout_template."""
    project = storage.load_project(project_id)
    page = next((pg for pg in project.pages if pg.page_number == page_number), None)
    if page is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Page {page_number} not found in project '{project.id}'.",
        )
    page.layout_template = payload.layout_template.strip()
    return storage.save_project(project)


@router.delete("/pages/{page_number}", response_model=Project)
async def delete_storyboard_page(
    project_id: str,
    page_number: int,
    storage: StorageDep,
) -> Project:
    """Delete a storyboard page and its panels, then re-number subsequent pages 1..N."""
    project = storage.load_project(project_id)
    if not any(pg.page_number == page_number for pg in project.pages):
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Page {page_number} not found in project '{project.id}'.",
        )

    project.pages = [pg for pg in project.pages if pg.page_number != page_number]
    project.panels = [pn for pn in project.panels if pn.page_number != page_number]

    # Renumber remaining pages sequentially 1..N
    project.pages.sort(key=lambda pg: pg.page_number)
    page_num_map: dict[int, int] = {}
    for new_idx, pg in enumerate(project.pages, start=1):
        page_num_map[pg.page_number] = new_idx
        pg.page_number = new_idx

    for pn in project.panels:
        if pn.page_number in page_num_map:
            pn.page_number = page_num_map[pn.page_number]

    rechain_storyboard(project)
    return storage.save_project(project)


@router.post("/pages/{page_number}/panels", response_model=Project, status_code=status.HTTP_201_CREATED)
async def add_panel_to_page(
    project_id: str,
    page_number: int,
    payload: PanelCreateRequest,
    storage: StorageDep,
) -> Project:
    """Add a new storyboard panel to a specific page."""
    project = storage.load_project(project_id)
    page = _ensure_page(project, page_number)

    existing_on_page = [p for p in project.panels if p.page_number == page_number]
    next_order = len(existing_on_page) + 1

    valid_char_ids = {c.id for c in project.characters}
    valid_loc_ids = {l.id for l in project.locations}

    clean_chars: list[str] = []
    for cid in payload.character_ids:
        if cid in valid_char_ids and cid not in clean_chars:
            clean_chars.append(cid)

    clean_loc = payload.location_id if payload.location_id in valid_loc_ids else None
    ratio = payload.aspect_ratio or project.style_anchor.aspect_ratio_default
    if ratio not in SUPPORTED_ASPECT_RATIOS:
        ratio = "3:4"

    panel = Panel(
        page_number=page_number,
        panel_order=next_order,
        visual_prompt=payload.visual_prompt.strip(),
        camera_angle=payload.camera_angle.strip() or "medium_shot",
        aspect_ratio=ratio,
        character_ids=clean_chars,
        location_id=clean_loc,
    )
    project.panels.append(panel)
    rechain_storyboard(project)

    if payload.bubbles:
        _sync_panel_bubbles(project, page, panel, payload.bubbles)

    return storage.save_project(project)


@router.post("/pages/{page_number}/reorder-panels", response_model=Project)
async def reorder_page_panels(
    project_id: str,
    page_number: int,
    payload: PageReorderPanelsRequest,
    storage: StorageDep,
) -> Project:
    """Reorder panels within a page and recompute sequential previous_panel_id continuity."""
    project = storage.load_project(project_id)
    page = next((pg for pg in project.pages if pg.page_number == page_number), None)
    if page is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Page {page_number} not found in project '{project.id}'.",
        )

    page_panels = {pn.id: pn for pn in project.panels if pn.page_number == page_number}
    if set(payload.panel_ids) != set(page_panels.keys()) or len(payload.panel_ids) != len(page_panels):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="panel_ids must match the exact set of panels currently on this page.",
        )

    for idx, pid in enumerate(payload.panel_ids, start=1):
        page_panels[pid].panel_order = idx

    if payload.layout_template:
        page.layout_template = payload.layout_template.strip()

    rechain_storyboard(project)
    return storage.save_project(project)


@router.put("/panels/{panel_id}", response_model=Project)
async def update_storyboard_panel(
    project_id: str,
    panel_id: str,
    payload: PanelStoryboardUpdateRequest,
    storage: StorageDep,
) -> Project:
    """Update a panel's prompt, camera angle, tagged character pills, location, or dialogue bubbles."""
    project = storage.load_project(project_id)
    panel = next((pn for pn in project.panels if pn.id == panel_id), None)
    if panel is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Panel '{panel_id}' not found in project '{project.id}'.",
        )

    if payload.visual_prompt is not None:
        panel.visual_prompt = payload.visual_prompt.strip()
    if payload.camera_angle is not None:
        panel.camera_angle = payload.camera_angle.strip() or "medium_shot"
    if payload.aspect_ratio is not None:
        if payload.aspect_ratio not in SUPPORTED_ASPECT_RATIOS:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Unsupported aspect_ratio '{payload.aspect_ratio}'.",
            )
        panel.aspect_ratio = payload.aspect_ratio

    if payload.character_ids is not None:
        valid_char_ids = {c.id for c in project.characters}
        deduped: list[str] = []
        for cid in payload.character_ids:
            if cid in valid_char_ids and cid not in deduped:
                deduped.append(cid)
        panel.character_ids = deduped

    if payload.location_id != "__UNSET__":
        valid_loc_ids = {l.id for l in project.locations}
        panel.location_id = (
            payload.location_id
            if (payload.location_id and payload.location_id in valid_loc_ids)
            else None
        )

    if payload.previous_panel_id != "__UNSET__":
        valid_panel_ids = {p.id for p in project.panels if p.id != panel.id}
        panel.previous_panel_id = (
            payload.previous_panel_id
            if (payload.previous_panel_id and payload.previous_panel_id in valid_panel_ids)
            else None
        )

    if payload.bubbles is not None:
        page = _ensure_page(project, panel.page_number)
        _sync_panel_bubbles(project, page, panel, payload.bubbles)

    return storage.save_project(project)


@router.delete("/panels/{panel_id}", response_model=Project)
async def delete_storyboard_panel(
    project_id: str,
    panel_id: str,
    storage: StorageDep,
) -> Project:
    """Delete a panel, remove its linked speech bubbles, and re-index panel order & continuity."""
    project = storage.load_project(project_id)
    panel = next((pn for pn in project.panels if pn.id == panel_id), None)
    if panel is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Panel '{panel_id}' not found in project '{project.id}'.",
        )

    project.panels = [pn for pn in project.panels if pn.id != panel_id]
    for pg in project.pages:
        if pg.page_number == panel.page_number:
            pg.bubbles = [b for b in pg.bubbles if b.panel_id != panel_id]

    rechain_storyboard(project)
    return storage.save_project(project)
