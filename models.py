"""
File: models.py
ComicForge Studio - Core Pydantic v2 Domain & API Schemas (Steps 1-6 Complete).
"""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Any, Literal
from uuid import uuid4

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator


def utc_now() -> datetime:
    """Return a timezone-aware UTC timestamp."""
    return datetime.now(timezone.utc)


def _short_id(prefix: str) -> str:
    """Generate a readable prefixed unique identifier."""
    return f"{prefix}_{uuid4().hex[:10]}"


class StyleAnchor(BaseModel):
    """Global artistic style definition shared across cast, locations, and panels."""

    model_config = ConfigDict(extra="allow")

    art_style: str = Field(
        default="Modern graphic novel, crisp ink linework, expressive cel-shading",
        description="Core visual medium, line style, and rendering aesthetic.",
    )
    color_palette: str = Field(
        default="Rich cinematic contrast with cohesive warm highlights and cool shadows",
        description="Dominant colors, grading, and tonal palette.",
    )
    line_weight: str = Field(
        default="medium_ink",
        description="Inking thickness and contour treatment (e.g., fine_line, medium_ink, heavy_brush).",
    )
    shading_style: str = Field(
        default="cel_shaded",
        description="Shading technique (e.g., cel_shaded, halftone, crosshatching, painterly).",
    )
    lighting_mood: str = Field(
        default="Dramatic rim lighting",
        description="Global atmosphere and lighting direction.",
    )
    negative_prompt: str = Field(
        default="photorealistic, 3d render, watermark, blurry, speech bubbles, captions, UI text",
        description="Visual artifacts and styles to explicitly suppress during generation.",
    )
    reference_image_paths: list[str] = Field(
        default_factory=list,
        description="Workspace-relative or /workspace URL paths to style reference images.",
    )
    aspect_ratio_default: str = Field(
        default="3:4",
        description="Default panel generation aspect ratio.",
    )
    is_locked: bool = Field(
        default=False,
        description="When True, prevents accidental edits to the project style bible.",
    )

    def to_prompt_block(self) -> str:
        """Compile the style anchor into a deterministic prompt prefix."""
        parts = [f"Art Style: {self.art_style}."]
        if self.color_palette:
            parts.append(f"Color Palette: {self.color_palette}.")
        if self.line_weight:
            parts.append(f"Line Weight: {self.line_weight}.")
        if self.shading_style:
            parts.append(f"Shading: {self.shading_style}.")
        if self.lighting_mood:
            parts.append(f"Lighting Mood: {self.lighting_mood}.")
        if self.negative_prompt:
            parts.append(f"Avoid: {self.negative_prompt}.")
        return " ".join(parts)


class Character(BaseModel):
    """Cast member schema with immutable physical traits and reference sheets."""

    model_config = ConfigDict(extra="allow")

    id: str = Field(
        default_factory=lambda: _short_id("char"),
        description="Unique character identifier referenced by panels and bubbles.",
    )
    name: str = Field(..., min_length=1, description="Character display name.")
    immutable_traits: str = Field(
        default="",
        description="Permanent physical features (face, eyes, hair, build, scars) preserved across panels.",
    )
    default_outfit: str = Field(
        default="",
        description="Standard wardrobe worn unless overridden in a specific panel.",
    )
    turnaround_image_path: str | None = Field(
        default=None,
        description="Path to the character turnaround reference sheet in cast/.",
    )
    expression_sheet_path: str | None = Field(
        default=None,
        description="Path to the character facial expression sheet in cast/.",
    )
    is_locked: bool = Field(
        default=False,
        description="Whether this character's visual identity is approved and locked.",
    )

    @field_validator("immutable_traits", mode="before")
    @classmethod
    def _coerce_traits(cls, value: Any) -> str:
        if value is None:
            return ""
        if isinstance(value, list):
            return ", ".join(str(item).strip() for item in value if str(item).strip())
        return str(value)


class Location(BaseModel):
    """Recurring environment / set piece for spatial and architectural continuity."""

    model_config = ConfigDict(extra="allow")

    id: str = Field(
        default_factory=lambda: _short_id("loc"),
        description="Unique location identifier referenced by panels.",
    )
    name: str = Field(..., min_length=1, description="Location name.")
    description: str = Field(
        default="",
        description="Architectural details, props, time of day, and atmosphere.",
    )
    reference_image_path: str | None = Field(
        default=None,
        description="Path to the approved establishing reference image in locations/.",
    )
    is_locked: bool = Field(
        default=False,
        description="Whether this location sheet is approved and locked.",
    )


class QAReport(BaseModel):
    """Automated visual continuity and character-drift inspection report for a panel."""

    model_config = ConfigDict(extra="allow")

    passed: bool = Field(default=True, description="Whether the candidate passed Visual QA.")
    drift_issues: list[str] = Field(
        default_factory=list,
        description="Specific character identity, outfit, or visual defects detected.",
    )
    suggested_fix_prompt: str = Field(
        default="",
        description="Actionable repair prompt to fix detected drift issues.",
    )
    score: float = Field(
        default=100.0,
        description="Overall visual consistency & quality score (0-100).",
    )
    character_consistency: str = Field(
        default="",
        description="Evaluation of character facial traits, hair, and outfit accuracy.",
    )
    location_consistency: str = Field(
        default="",
        description="Evaluation of background geometry, lighting, and prop accuracy.",
    )
    continuity_notes: str = Field(
        default="",
        description="Sequential continuity comparison against previous_panel_id.",
    )
    checked_image_path: str | None = Field(
        default=None,
        description="Web path of the candidate image that was inspected.",
    )
    # Backward-compatible aliases kept in sync automatically
    issues: list[str] = Field(
        default_factory=list,
        description="Alias for drift_issues kept in sync for backward compatibility.",
    )
    suggested_edit_prompt: str | None = Field(
        default=None,
        description="Alias for suggested_fix_prompt kept in sync for backward compatibility.",
    )
    checked_at: datetime = Field(default_factory=utc_now)

    @model_validator(mode="after")
    def _sync_alias_fields(self) -> "QAReport":
        if self.drift_issues and not self.issues:
            self.issues = list(self.drift_issues)
        elif self.issues and not self.drift_issues:
            self.drift_issues = list(self.issues)

        if self.suggested_fix_prompt and not self.suggested_edit_prompt:
            self.suggested_edit_prompt = self.suggested_fix_prompt
        elif self.suggested_edit_prompt and not self.suggested_fix_prompt:
            self.suggested_fix_prompt = self.suggested_edit_prompt
        return self


class LayerCutoutResult(BaseModel):
    """Separated foreground (_fg.png) and clean background (_bg.png) layers for a panel candidate."""

    model_config = ConfigDict(extra="allow")

    source_image_path: str = Field(..., description="Web path of the source panel candidate.")
    foreground_image_path: str = Field(..., description="Web path of the transparent subject PNG (_fg.png).")
    background_image_path: str = Field(..., description="Web path of the clean/inpainted background PNG (_bg.png).")
    bg_method: str = Field(
        default="gemini_inpaint",
        description="Background reconstruction engine used ('gemini_inpaint' or 'local_inpaint').",
    )
    created_at: datetime = Field(default_factory=utc_now)


class Panel(BaseModel):
    """Individual comic panel tracking prompt metadata, references, candidates, and QA."""

    model_config = ConfigDict(extra="allow")

    id: str = Field(
        default_factory=lambda: _short_id("panel"),
        description="Unique panel identifier.",
    )
    page_number: int = Field(..., ge=1, description="1-based page number containing this panel.")
    panel_order: int = Field(..., ge=1, description="1-based reading-order index within the page.")
    visual_prompt: str = Field(
        default="",
        description="Scene action, staging, expressions, and composition prompt.",
    )
    camera_angle: str = Field(
        default="medium_shot",
        description="Framing & camera angle (e.g., establishing_wide, medium_shot, close_up, low_angle, dutch_tilt).",
    )
    character_ids: list[str] = Field(
        default_factory=list,
        description="IDs of cast characters appearing in this panel.",
    )
    location_id: str | None = Field(
        default=None,
        description="ID of the location setting for this panel.",
    )
    previous_panel_id: str | None = Field(
        default=None,
        description="Optional ID of an earlier panel used as a sequential continuity reference.",
    )
    candidates: list[str] = Field(
        default_factory=list,
        description="Paths to generated candidate images stored in panels/.",
    )
    approved_image_path: str | None = Field(
        default=None,
        description="Path to the selected/approved final panel image in panels/.",
    )
    qa_report: QAReport | dict[str, Any] | None = Field(
        default=None,
        description="Latest structured Visual QA report for this panel.",
    )
    candidate_qa: dict[str, QAReport] = Field(
        default_factory=dict,
        description="Per-candidate Visual QA reports keyed by candidate image path.",
    )
    aspect_ratio: str = Field(
        default="3:4",
        description="Target aspect ratio for this panel slot.",
    )
    chain_continuity: bool = Field(
        default=True,
        description="When True, attaches the previous panel's approved image as Priority 4 reference.",
    )
    num_variations: int = Field(
        default=2,
        ge=1,
        le=4,
        description="Preferred parallel variation count (1 to 4) in Panel Studio.",
    )
    last_reference_manifest: list[dict[str, Any]] = Field(
        default_factory=list,
        description="Priority-ordered reference images and explicit roles injected during last render.",
    )
    layer_cutouts: dict[str, LayerCutoutResult] = Field(
        default_factory=dict,
        description="Extracted (_fg.png, _bg.png) layer pairs keyed by source candidate web path.",
    )
    latest_cutout: LayerCutoutResult | None = Field(
        default=None,
        description="Most recently extracted foreground/background layer pair for this panel.",
    )


class Bubble(BaseModel):
    """Vector/overlay speech, thought, caption, or shout burst element placed on a page."""

    model_config = ConfigDict(extra="allow")

    id: str = Field(default_factory=lambda: _short_id("bub"))
    panel_id: str | None = Field(
        default=None,
        description="Optional panel ID to which this dialogue bubble belongs.",
    )
    character_id: str | None = Field(
        default=None,
        description="Optional speaking character ID.",
    )
    speaker: str = Field(default="", description="Speaker label for script view.")
    text: str = Field(default="", description="Lettered dialogue, narration, or shout text.")
    bubble_type: Literal["speech", "thought", "narration", "shout", "whisper", "sfx"] | str = Field(
        default="speech",
        description="Visual balloon style ('speech', 'thought', 'narration', 'shout').",
    )
    x: float = Field(default=50.0, description="Horizontal center position (percentage 0-100).")
    y: float = Field(default=20.0, description="Vertical center position (percentage 0-100).")
    width: float = Field(default=26.0, description="Bubble width (percentage 0-100).")
    height: float = Field(default=12.0, description="Bubble height (percentage 0-100).")
    tail_x: float | None = Field(
        default=None,
        description="Optional balloon tail target X coordinate (percentage 0-100).",
    )
    tail_y: float | None = Field(
        default=None,
        description="Optional balloon tail target Y coordinate (percentage 0-100).",
    )
    font_scale: float = Field(
        default=1.0,
        ge=0.5,
        le=2.5,
        description="Relative font size multiplier for lettering inside this bubble.",
    )


# Alias for external callers preferring SpeechBubble naming
SpeechBubble = Bubble


class PanelSlot(BaseModel):
    """Grid slot assignment and pan/zoom artwork framing inside a comic Page."""

    model_config = ConfigDict(extra="allow")

    slot_index: int = Field(..., ge=0, description="0-based grid slot index in the page template.")
    panel_id: str | None = Field(
        default=None,
        description="Assigned Panel ID rendered inside this grid slot.",
    )
    image_path: str | None = Field(
        default=None,
        description="Optional explicit image web path; defaults to the panel's approved_image_path.",
    )
    zoom: float = Field(
        default=1.0,
        ge=0.5,
        le=4.0,
        description="Cover-fit zoom multiplier (1.0 = exact cover fit).",
    )
    pan_x: float = Field(
        default=0.0,
        ge=-100.0,
        le=100.0,
        description="Horizontal pan offset (-100 to +100 percentage).",
    )
    pan_y: float = Field(
        default=0.0,
        ge=-100.0,
        le=100.0,
        description="Vertical pan offset (-100 to +100 percentage).",
    )


class Page(BaseModel):
    """Comic page layout definition, panel slot framing, and speech bubble overlay layer."""

    model_config = ConfigDict(extra="allow")

    page_number: int = Field(..., ge=1, description="1-based sequential page number.")
    layout_template: str = Field(
        default="grid_2x2",
        description="Grid template key ('grid_2x2', 'action_3x2', 'manga_asymmetric', 'webtoon_vertical', etc.).",
    )
    canvas_width: int = Field(
        default=2480,
        ge=800,
        le=6000,
        description="300 DPI page width in pixels (default 2480 px).",
    )
    canvas_height: int = Field(
        default=3508,
        ge=800,
        le=12000,
        description="300 DPI page height in pixels (default 3508 px).",
    )
    gutter_width: int = Field(
        default=36,
        ge=0,
        le=160,
        description="Gutter spacing between panel borders in 300 DPI pixels.",
    )
    border_thickness: int = Field(
        default=8,
        ge=0,
        le=40,
        description="Ink border thickness around each panel slot in 300 DPI pixels.",
    )
    background_color: str = Field(
        default="#ffffff",
        description="Page paper/gutter background hex color.",
    )
    border_color: str = Field(
        default="#09090b",
        description="Panel border ink hex color.",
    )
    slots: list[PanelSlot] = Field(
        default_factory=list,
        description="Per-slot panel assignments and pan/zoom framing parameters.",
    )
    bubbles: list[Bubble] = Field(
        default_factory=list,
        description="Ordered speech bubbles, thought clouds, narration boxes, and shout bursts on this page.",
    )
    exported_image_path: str | None = Field(
        default=None,
        description="Path to the flattened 300 DPI PNG page export in exports/.",
    )


class Project(BaseModel):
    """Root aggregate persisted at workspace/{project_id}/project.json."""

    model_config = ConfigDict(extra="allow")

    id: str = Field(
        default_factory=lambda: _short_id("proj"),
        description="Filesystem-safe unique project identifier.",
    )
    title: str = Field(..., min_length=1, description="Comic project title.")
    synopsis: str = Field(default="", description="High-level story premise or logline.")
    script_text: str = Field(
        default="",
        description="Raw story prose or formatted comic script saved in Tab 2.",
    )
    target_page_count: int = Field(
        default=1,
        ge=1,
        le=50,
        description="Target page count configured in the Script & Storyboard planner.",
    )
    created_at: datetime = Field(default_factory=utc_now)
    updated_at: datetime = Field(default_factory=utc_now)
    style_anchor: StyleAnchor = Field(default_factory=StyleAnchor)
    characters: list[Character] = Field(default_factory=list)
    locations: list[Location] = Field(default_factory=list)
    panels: list[Panel] = Field(default_factory=list)
    pages: list[Page] = Field(default_factory=list)


# ---------------------------------------------------------------------------
# API Request / Response Payloads
# ---------------------------------------------------------------------------


class ProjectCreateRequest(BaseModel):
    """Payload for POST /api/projects."""

    title: str = Field(..., min_length=1, max_length=160)
    synopsis: str = Field(default="", max_length=4000)
    style_anchor: StyleAnchor | None = None
    initial_pages: int = Field(
        default=1,
        ge=0,
        le=100,
        description="Number of empty starter pages to scaffold on project creation.",
    )


class ProjectSummary(BaseModel):
    """Lightweight metadata item returned when listing workspace projects."""

    id: str
    title: str
    synopsis: str = ""
    created_at: datetime
    updated_at: datetime
    character_count: int = 0
    location_count: int = 0
    panel_count: int = 0
    page_count: int = 0
    cover_image_path: str | None = None


# ---------------------------------------------------------------------------
# Step 3: Script & Storyboard Payloads
# ---------------------------------------------------------------------------


class ParseScriptRequest(BaseModel):
    """Payload for POST /api/projects/{project_id}/parse-script."""

    script_text: str = Field(
        ...,
        min_length=10,
        max_length=120_000,
        description="Raw story prose or formatted comic script to break down into pages & panels.",
    )
    target_page_count: int = Field(
        default=1,
        ge=1,
        le=30,
        description="Desired number of comic pages (3 to 6 panels per page).",
    )
    mode: Literal["replace", "append"] = Field(
        default="replace",
        description="Whether to replace existing storyboard pages/panels or append new pages.",
    )
    locked_only: bool = Field(
        default=False,
        description="When True, restricts automatic routing strictly to locked characters & locations.",
    )


class ScriptDraftSaveRequest(BaseModel):
    """Payload for PUT /api/projects/{project_id}/script (saves script without calling AI)."""

    script_text: str = Field(default="", max_length=120_000)
    target_page_count: int = Field(default=1, ge=1, le=30)


class BubbleDraftInput(BaseModel):
    """Editable dialogue/narration bubble item attached to a storyboard panel."""

    id: str | None = None
    speaker: str = Field(default="", max_length=120)
    text: str = Field(default="", max_length=1000)
    bubble_type: Literal["speech", "thought", "narration", "shout", "whisper", "sfx"] | str = Field(
        default="speech"
    )
    character_id: str | None = None


class PanelStoryboardUpdateRequest(BaseModel):
    """Payload for PUT /api/projects/{project_id}/panels/{panel_id}."""

    visual_prompt: str | None = Field(default=None, max_length=4000)
    camera_angle: str | None = Field(default=None, max_length=80)
    aspect_ratio: str | None = Field(default=None, max_length=16)
    character_ids: list[str] | None = None
    location_id: str | None = Field(default="__UNSET__")
    previous_panel_id: str | None = Field(default="__UNSET__")
    bubbles: list[BubbleDraftInput] | None = None


class PanelCreateRequest(BaseModel):
    """Payload for POST /api/projects/{project_id}/pages/{page_number}/panels."""

    visual_prompt: str = Field(default="", max_length=4000)
    camera_angle: str = Field(default="medium_shot", max_length=80)
    aspect_ratio: str | None = Field(default=None, max_length=16)
    character_ids: list[str] = Field(default_factory=list)
    location_id: str | None = None
    bubbles: list[BubbleDraftInput] = Field(default_factory=list)


class PageReorderPanelsRequest(BaseModel):
    """Payload for POST /api/projects/{project_id}/pages/{page_number}/reorder-panels."""

    panel_ids: list[str] = Field(
        ...,
        min_length=1,
        description="Complete ordered list of panel IDs belonging to this page.",
    )
    layout_template: str | None = Field(default=None, max_length=60)


class PageTemplateUpdateRequest(BaseModel):
    """Payload for PUT /api/projects/{project_id}/pages/{page_number}."""

    layout_template: str = Field(..., min_length=1, max_length=60)


# ---------------------------------------------------------------------------
# Step 4: Multi-Reference Panel Studio & Visual QA Payloads
# ---------------------------------------------------------------------------


class PanelGenerateRequest(BaseModel):
    """Payload for POST /api/projects/{project_id}/panels/{panel_id}/generate."""

    num_variations: int = Field(
        default=2,
        ge=1,
        le=4,
        description="Number of parallel async candidate variations to generate (1 to 4).",
    )
    chain_continuity: bool = Field(
        default=True,
        description="When True, appends the previous panel's approved image as Priority 4 reference.",
    )
    visual_prompt: str | None = Field(
        default=None,
        max_length=4000,
        description="Optional updated visual prompt persisted to the panel before rendering.",
    )
    camera_angle: str | None = Field(
        default=None,
        max_length=80,
        description="Optional updated camera angle persisted to the panel before rendering.",
    )
    aspect_ratio: str | None = Field(
        default=None,
        max_length=16,
        description="Optional updated aspect ratio persisted to the panel before rendering.",
    )
    extra_instructions: str = Field(
        default="",
        max_length=2000,
        description="Optional extra art direction or QA fix instruction injected into this render batch.",
    )
    replace_candidates: bool = Field(
        default=False,
        description="If True, clears unapproved older candidates before saving new variations.",
    )


class PanelQACheckRequest(BaseModel):
    """Payload for POST /api/projects/{project_id}/panels/{panel_id}/qa-check."""

    candidate_path: str | None = Field(
        default=None,
        description="Candidate image path to inspect; defaults to approved_image_path or latest candidate.",
    )


class PanelQACheckResponse(BaseModel):
    """Structured output returned by POST /api/projects/{project_id}/panels/{panel_id}/qa-check."""

    passed: bool
    drift_issues: list[str] = Field(default_factory=list)
    suggested_fix_prompt: str = ""
    score: float = 100.0
    character_consistency: str = ""
    checked_image_path: str
    panel_id: str
    qa_report: QAReport | None = None


class PanelApproveRequest(BaseModel):
    """Payload for POST /api/projects/{project_id}/panels/{panel_id}/approve."""

    candidate_path: str | None = Field(
        default=None,
        description="Candidate web path to set as approved_image_path (or empty/None to unapprove).",
    )
    image_path: str | None = Field(
        default=None,
        description="Optional alias for candidate_path.",
    )


class PanelAutoFixRequest(BaseModel):
    """Payload for POST /api/projects/{project_id}/panels/{panel_id}/auto-fix."""

    candidate_path: str | None = Field(
        default=None,
        description="Candidate image to repair; defaults to QA-checked, approved, or latest candidate.",
    )
    fix_prompt: str | None = Field(
        default=None,
        max_length=2500,
        description="Repair instruction; defaults to the candidate's qa_report.suggested_fix_prompt.",
    )
    chain_continuity: bool | None = Field(
        default=None,
        description="Optional override for Priority 4 previous-panel continuity reference.",
    )
    auto_recheck_qa: bool = Field(
        default=True,
        description="Automatically run Visual QA on the newly repaired candidate image.",
    )


class PanelStudioSettingsRequest(BaseModel):
    """Payload for PATCH /api/projects/{project_id}/panels/{panel_id}/studio-settings."""

    num_variations: int | None = Field(default=None, ge=1, le=4)
    chain_continuity: bool | None = None


# ---------------------------------------------------------------------------
# Step 5: Brush Mask Inpainting & Layer Cutouts (Genjutsu / Layers) Payloads
# ---------------------------------------------------------------------------


class PanelInpaintRequest(BaseModel):
    """Payload for POST /api/projects/{project_id}/panels/{panel_id}/inpaint."""

    base_image_path: str | None = Field(
        default=None,
        description="Web path of the panel candidate image to inpaint.",
    )
    base_image: str | None = Field(
        default=None,
        description="Optional alias for base_image_path.",
    )
    candidate_path: str | None = Field(
        default=None,
        description="Optional alias for base_image_path.",
    )
    mask_base64: str | None = Field(
        default=None,
        description="Base64-encoded PNG binary brush mask (data URI or raw base64; white/opaque = edit region).",
    )
    mask_image: str | None = Field(
        default=None,
        description="Optional alias for mask_base64.",
    )
    edit_prompt: str = Field(
        ...,
        min_length=2,
        max_length=2500,
        description="Targeted inpaint instruction (e.g., 'Fix left hand', 'Change expression to shocked').",
    )
    chain_continuity: bool | None = Field(
        default=None,
        description="Optional override for including the previous panel's approved image.",
    )
    auto_approve: bool = Field(
        default=False,
        description="When True, immediately marks the newly inpainted candidate as approved.",
    )


class PanelInpaintResponse(BaseModel):
    """Response returned by POST /api/projects/{project_id}/panels/{panel_id}/inpaint."""

    panel: Panel
    new_candidate_path: str
    base_image_path: str


class PanelCutoutRequest(BaseModel):
    """Payload for POST /api/projects/{project_id}/panels/{panel_id}/cutout."""

    base_image_path: str | None = Field(
        default=None,
        description="Source candidate image path to separate into _fg.png and _bg.png layers.",
    )
    source_image_path: str | None = Field(
        default=None,
        description="Optional alias for base_image_path.",
    )
    candidate_path: str | None = Field(
        default=None,
        description="Optional alias for base_image_path.",
    )
    use_ai_background: bool = Field(
        default=True,
        description="When True (and GEMINI_API_KEY is set), uses Gemini masked edit to reconstruct the clean background plate.",
    )


class PanelCutoutResponse(BaseModel):
    """Response returned by POST /api/projects/{project_id}/panels/{panel_id}/cutout."""

    panel: Panel
    source_image_path: str
    foreground_image_path: str
    background_image_path: str
    bg_method: str
    cutout: LayerCutoutResult


# ---------------------------------------------------------------------------
# Step 6: Comic Page Assembler, Speech Bubble Editor & PDF/CBZ Export Payloads
# ---------------------------------------------------------------------------


class PageLayoutSaveRequest(BaseModel):
    """Payload for PUT /api/projects/{project_id}/pages/{page_number}/layout."""

    layout_template: str = Field(default="grid_2x2", min_length=1, max_length=60)
    canvas_width: int = Field(default=2480, ge=800, le=6000)
    canvas_height: int = Field(default=3508, ge=800, le=12000)
    gutter_width: int = Field(default=36, ge=0, le=160)
    border_thickness: int = Field(default=8, ge=0, le=40)
    background_color: str = Field(default="#ffffff", max_length=16)
    border_color: str = Field(default="#09090b", max_length=16)
    slots: list[PanelSlot] = Field(default_factory=list)
    bubbles: list[Bubble] = Field(default_factory=list)


class ProjectExportRequest(BaseModel):
    """Payload for POST /api/projects/{project_id}/export."""

    issue_name: str = Field(
        default="issue_01",
        min_length=1,
        max_length=80,
        description="Base filename stem for generated PDF and CBZ archives (e.g., 'issue_01').",
    )
    dpi: int = Field(default=300, ge=72, le=600)
    page_numbers: list[int] | None = Field(
        default=None,
        description="Optional subset of 1-based page numbers to export; exports all pages when omitted.",
    )
    allow_candidate_fallback: bool = Field(
        default=True,
        description="If a slot's panel has no approved image yet, fall back to its latest candidate.",
    )


class ExportedPageAsset(BaseModel):
    """Metadata for an individual 300 DPI rendered comic page PNG."""

    page_number: int
    image_path: str
    width: int
    height: int


class ProjectExportResponse(BaseModel):
    """Direct download links and metadata returned by POST /api/projects/{project_id}/export."""

    project_id: str
    issue_name: str
    dpi: int = 300
    page_count: int
    pdf_url: str
    cbz_url: str
    pdf_size_bytes: int
    cbz_size_bytes: int
    pages: list[ExportedPageAsset] = Field(default_factory=list)
    exported_at: datetime = Field(default_factory=utc_now)
