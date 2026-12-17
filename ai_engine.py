"""
File: ai_engine.py
ComicForge Studio - Async Google GenAI Wrapper (google-genai SDK).

Provides async methods for:
  - generate_image(prompt, reference_images, aspect_ratio) -> bytes
  - edit_image(base_image, mask_image, edit_prompt, reference_images) -> bytes
  - restyle_image(base_image, style_prompt_block, asset_context, style_reference_images, identity_reference_images) -> bytes
  - analyze_json(prompt, images, response_schema) -> dict
  - parse_script_to_storyboard(script_text, project_data, target_page_count) -> dict
"""

from __future__ import annotations

import asyncio
from collections import deque
import base64
import io
import json
import logging
import os
import re
import socket
import time
from pathlib import Path
from typing import Any

from google import genai
from google.genai import errors as genai_errors
from google.genai import types
from PIL import Image, ImageFilter

logger = logging.getLogger("comicforge.ai_engine")

# Supported Gemini native image generation aspect ratios
SUPPORTED_ASPECT_RATIOS: dict[str, float] = {
    "1:1": 1.0,
    "3:2": 3.0 / 2.0,
    "2:3": 2.0 / 3.0,
    "3:4": 3.0 / 4.0,
    "4:3": 4.0 / 3.0,
    "4:5": 4.0 / 5.0,
    "5:4": 5.0 / 4.0,
    "9:16": 9.0 / 16.0,
    "16:9": 16.0 / 9.0,
    "21:9": 21.0 / 9.0,
    "1:4": 1.0 / 4.0,
    "4:1": 4.0 / 1.0,
    "1:8": 1.0 / 8.0,
    "8:1": 8.0 / 1.0,
}

VALID_CAMERA_ANGLES: set[str] = {
    "establishing_wide",
    "wide_shot",
    "medium_shot",
    "medium_close_up",
    "close_up",
    "extreme_close_up",
    "low_angle",
    "high_angle",
    "over_the_shoulder",
    "birds_eye",
    "dutch_tilt",
}

VALID_BUBBLE_TYPES: set[str] = {
    "speech",
    "thought",
    "narration",
    "shout",
    "whisper",
    "sfx",
}

# Structured JSON Schema used by Gemini 4 Carbon for Script-to-Storyboard decomposition
STORYBOARD_JSON_SCHEMA: dict[str, Any] = {
    "type": "object",
    "properties": {
        "pages": {
            "type": "array",
            "description": "Sequential comic pages broken down from the input script.",
            "items": {
                "type": "object",
                "properties": {
                    "page_number": {
                        "type": "integer",
                        "description": "1-based sequential page number.",
                    },
                    "layout_template": {
                        "type": "string",
                        "enum": [
                            "vertical_3",
                            "cinematic_3",
                            "grid_2x2",
                            "manga_5",
                            "classic_6",
                        ],
                        "description": "Recommended page grid layout matching the panel count.",
                    },
                    "panels": {
                        "type": "array",
                        "description": "3 to 6 sequential panels on this page.",
                        "minItems": 3,
                        "maxItems": 6,
                        "items": {
                            "type": "object",
                            "properties": {
                                "panel_order": {
                                    "type": "integer",
                                    "description": "1-based panel reading order within the page.",
                                },
                                "camera_angle": {
                                    "type": "string",
                                    "enum": [
                                        "establishing_wide",
                                        "wide_shot",
                                        "medium_shot",
                                        "medium_close_up",
                                        "close_up",
                                        "extreme_close_up",
                                        "low_angle",
                                        "high_angle",
                                        "over_the_shoulder",
                                        "birds_eye",
                                        "dutch_tilt",
                                    ],
                                },
                                "aspect_ratio": {
                                    "type": "string",
                                    "enum": ["16:9", "4:3", "1:1", "3:4", "2:3"],
                                },
                                "visual_prompt": {
                                    "type": "string",
                                    "description": (
                                        "Detailed visual staging, action, pose, expression, camera framing, "
                                        "environment depth, and lighting. Refer to cast characters strictly by "
                                        "name; NEVER repeat their physical traits or default outfit descriptions."
                                    ),
                                },
                                "character_ids": {
                                    "type": "array",
                                    "items": {"type": "string"},
                                    "description": "Exact character IDs (e.g. 'char_...') from the project Cast Roster appearing in this panel.",
                                },
                                "location_id": {
                                    "type": "string",
                                    "description": "Exact location ID (e.g. 'loc_...') from the World Roster for this panel, or empty string '' if none matches.",
                                },
                                "bubbles": {
                                    "type": "array",
                                    "description": "Ordered dialogue, thought, or narration lines spoken in this panel.",
                                    "items": {
                                        "type": "object",
                                        "properties": {
                                            "speaker": {
                                                "type": "string",
                                                "description": "Character name speaking/thinking, or 'NARRATOR' for narration captions.",
                                            },
                                            "text": {
                                                "type": "string",
                                                "description": "Comic-paced dialogue, internal thought, or caption text.",
                                            },
                                            "bubble_type": {
                                                "type": "string",
                                                "enum": ["speech", "thought", "narration"],
                                            },
                                        },
                                        "required": ["speaker", "text", "bubble_type"],
                                    },
                                },
                            },
                            "required": [
                                "panel_order",
                                "camera_angle",
                                "aspect_ratio",
                                "visual_prompt",
                                "character_ids",
                                "location_id",
                                "bubbles",
                            ],
                        },
                    },
                },
                "required": ["page_number", "layout_template", "panels"],
            },
        }
    },
    "required": ["pages"],
}

# Structured JSON Schema used by Gemini 4 Carbon for Step 4 Automated Visual QA
PANEL_QA_JSON_SCHEMA: dict[str, Any] = {
    "type": "object",
    "properties": {
        "passed": {
            "type": "boolean",
            "description": (
                "True ONLY if every tagged character's facial features, hair, distinguishing marks, "
                "and outfit accurately match their turnaround sheet with no major drift, turnaround "
                "duplication, or unwanted speech-bubble text artifacts."
            ),
        },
        "score": {
            "type": "number",
            "description": "Overall visual consistency and comic panel quality score from 0 to 100.",
        },
        "drift_issues": {
            "type": "array",
            "items": {"type": "string"},
            "description": (
                "Specific character drift, costume mismatch, missing character, anatomy, or baked-in "
                "speech-bubble defects found in Image 1. Must be an empty array [] when passed is true."
            ),
        },
        "suggested_fix_prompt": {
            "type": "string",
            "description": (
                "Concrete, self-contained image-edit instruction to repair all detected drift_issues "
                "in Image 1 while keeping the panel's camera angle, pose, and staging intact. "
                "Must be an empty string '' when passed is true."
            ),
        },
        "character_consistency": {
            "type": "string",
            "description": "Concise one-sentence evaluation of character likeness and outfit fidelity.",
        },
    },
    "required": [
        "passed",
        "score",
        "drift_issues",
        "suggested_fix_prompt",
        "character_consistency",
    ],
}

_DATA_URI_RE = re.compile(r"^data:(?P<mime>image/[a-zA-Z0-9.+-]+);base64,(?P<data>.+)$", re.DOTALL)


class AIEngineError(Exception):
    """Base error raised by AIEngine operations."""


class AIEngineConfigError(AIEngineError):
    """Raised when GEMINI_API_KEY is missing or invalid."""


class AIEngineOfflineError(AIEngineError):
    """Raised when Google Cloud / Gemini endpoints cannot be reached due to no internet or offline mode."""


class AIEngineGenerationError(AIEngineError):
    """Raised when the model response contains no expected output payload."""


def default_layout_for_panel_count(panel_count: int) -> str:
    """Return a balanced page layout template matching a 3..6 panel count."""
    if panel_count <= 3:
        return "vertical_3"
    if panel_count == 4:
        return "grid_2x2"
    if panel_count == 5:
        return "manga_5"
    return "classic_6"


class AIEngine:
    """Async multimodal wrapper around the official google-genai SDK."""

    def __init__(
        self,
        api_key: str | None = None,
        image_model: str | None = None,
        text_model: str | None = None,
        workspace_dir: str | Path = "workspace",
        max_retries: int = 3,
    ) -> None:
        self._explicit_api_key = api_key
        self.image_model = image_model or os.getenv("GEMINI_IMAGE_MODEL", "gemini-3.1-flash-image")
        # Step 3 defaults to Gemini 4 Carbon for structured reasoning & script parsing,
        # with automatic free-tier fallback to Gemini 4 Hydrogen if Carbon returns 403/404/429.
        self.text_model = text_model or os.getenv("GEMINI_TEXT_MODEL", "gemini-4-carbon")
        self.text_fallback_model = os.getenv("GEMINI_TEXT_FALLBACK_MODEL", "gemini-4-hydrogen")
        self.workspace_dir = Path(workspace_dir).resolve()
        self.max_retries = max(1, max_retries)
        self._client: genai.Client | None = None
        self._client_key_used: str | None = None
        self._cloud_reachable_cache: tuple[float, bool, str] | None = None
        self._force_offline: bool = (os.getenv("COMICFORGE_OFFLINE_MODE") or "").strip().lower() in {
            "1",
            "true",
            "yes",
            "on",
        }
        # Sliding-window image quota pacer & adaptive 429 recovery
        try:
            env_rpm = int((os.getenv("GEMINI_IMAGE_RPM") or "6").strip())
        except ValueError:
            env_rpm = 6
        try:
            env_gap = float((os.getenv("GEMINI_IMAGE_MIN_GAP_SEC") or "3.0").strip())
        except ValueError:
            env_gap = 3.0
        self._configured_image_rpm: int = max(1, min(60, env_rpm))
        self._effective_image_rpm: int = self._configured_image_rpm
        self._min_post_gap_sec: float = max(0.5, min(30.0, env_gap))
        self._adaptive_pacing: bool = True
        self._image_start_timestamps: deque[float] = deque()
        self._last_image_start_ts: float = 0.0
        self._last_image_end_ts: float = 0.0
        self._last_image_duration_sec: float = 0.0
        self._cooldown_until_ts: float = 0.0
        self._waiting_reason: str = ""
        self._rate_limit_hits_429: int = 0
        self._active_image_calls: int = 0
        self._image_pacer_lock: asyncio.Lock | None = None

    @property
    def use_vertexai(self) -> bool:
        """Return True when Vertex AI / Google Cloud Billing mode is enabled via env."""
        val = (
            os.getenv("GOOGLE_GENAI_USE_VERTEXAI")
            or os.getenv("GOOGLE_GENAI_USE_ENTERPRISE")
            or ""
        ).strip().lower()
        return val in {"1", "true", "yes", "on"}

    @property
    def gcp_project(self) -> str | None:
        """Return Google Cloud Project ID for Vertex AI mode."""
        proj = os.getenv("GOOGLE_CLOUD_PROJECT") or os.getenv("GCLOUD_PROJECT")
        return proj.strip() if proj and proj.strip() else None

    @property
    def gcp_location(self) -> str:
        """Return Vertex AI region (defaults to 'global', required for Gemini 3.1 Flash Image & Gemini 4)."""
        loc = os.getenv("GOOGLE_CLOUD_LOCATION") or "global"
        return loc.strip() or "global"

    @property
    def api_key(self) -> str | None:
        """Return explicit API key or current GEMINI_API_KEY / GOOGLE_API_KEY from environment."""
        key = self._explicit_api_key or os.getenv("GEMINI_API_KEY") or os.getenv("GOOGLE_API_KEY")
        return key.strip() if key and key.strip() else None

    @property
    def is_configured(self) -> bool:
        """Return True when either Vertex AI credentials or GEMINI_API_KEY are configured."""
        if self.use_vertexai:
            return bool(self.gcp_project or self.api_key)
        return self.api_key is not None

    @property
    def force_offline(self) -> bool:
        """Return True if manual local-only / offline mode is toggled on."""
        return self._force_offline

    def set_force_offline(self, enabled: bool) -> None:
        """Toggle manual offline/local-only mode and invalidate cached probe state."""
        self._force_offline = bool(enabled)
        self._cloud_reachable_cache = None

    def _get_image_pacer_lock(self) -> asyncio.Lock:
        """Lazily instantiate asyncio.Lock on the active event loop."""
        if self._image_pacer_lock is None:
            self._image_pacer_lock = asyncio.Lock()
        return self._image_pacer_lock

    def _prune_image_window(self, now: float) -> None:
        """Drop image request timestamps older than the 62s sliding quota window."""
        cutoff = now - 62.0
        while self._image_start_timestamps and self._image_start_timestamps[0] < cutoff:
            self._image_start_timestamps.popleft()

    def _compute_next_slot_wait_sec(self, now: float | None = None) -> float:
        """Compute exact seconds remaining until the next image request can safely start."""
        ts = time.monotonic() if now is None else now
        self._prune_image_window(ts)

        wait_explicit = max(0.0, self._cooldown_until_ts - ts)
        interval = 60.0 / max(1, self._effective_image_rpm)
        wait_interval = (
            max(0.0, (self._last_image_start_ts + interval) - ts)
            if self._last_image_start_ts > 0.0
            else 0.0
        )
        wait_gap = (
            max(0.0, (self._last_image_end_ts + self._min_post_gap_sec) - ts)
            if self._last_image_end_ts > 0.0
            else 0.0
        )
        wait_window = (
            max(0.0, (self._image_start_timestamps[0] + 62.0) - ts)
            if len(self._image_start_timestamps) >= self._effective_image_rpm
            else 0.0
        )
        return max(wait_explicit, wait_interval, wait_gap, wait_window)

    def configure_rate_limit(
        self,
        rpm: int,
        min_post_gap_sec: float | None = None,
        adaptive: bool = True,
    ) -> dict[str, Any]:
        """Update image generation RPM pacing & reset adaptive throttling to the new target."""
        clamped_rpm = max(1, min(60, int(rpm)))
        self._configured_image_rpm = clamped_rpm
        self._effective_image_rpm = clamped_rpm
        if min_post_gap_sec is not None:
            self._min_post_gap_sec = max(0.5, min(30.0, float(min_post_gap_sec)))
        else:
            self._min_post_gap_sec = 2.0 if clamped_rpm >= 10 else (3.0 if clamped_rpm >= 6 else 4.5)
        self._adaptive_pacing = bool(adaptive)
        now = time.monotonic()
        if self._waiting_reason != "429_backoff":
            self._cooldown_until_ts = 0.0
            self._cooldown_until_ts = now + self._compute_next_slot_wait_sec(now)
        return self.get_rate_limit_status()

    def get_rate_limit_status(self) -> dict[str, Any]:
        """Return live quota pacer telemetry and exact seconds until the next safe image slot."""
        now = time.monotonic()
        next_wait = round(self._compute_next_slot_wait_sec(now), 1)
        return {
            "configured_rpm": self._configured_image_rpm,
            "effective_rpm": self._effective_image_rpm,
            "adaptive_pacing": self._adaptive_pacing,
            "min_interval_sec": round(60.0 / max(1, self._effective_image_rpm), 1),
            "min_post_gap_sec": round(self._min_post_gap_sec, 1),
            "next_slot_in_sec": next_wait,
            "can_generate_now": bool(next_wait <= 0.1 and self._active_image_calls == 0),
            "active_image_calls": self._active_image_calls,
            "waiting_reason": self._waiting_reason,
            "rate_limit_hits_429": self._rate_limit_hits_429,
            "last_image_duration_sec": self._last_image_duration_sec,
            "recent_requests_in_window": len(self._image_start_timestamps),
        }

    @staticmethod
    def _extract_retry_after_seconds(exc: Exception) -> float | None:
        """Extract explicit Retry-After / retryDelay seconds from a Google API 429 error if present."""
        resp = getattr(exc, "response", None)
        headers = getattr(resp, "headers", None)
        if headers and hasattr(headers, "get"):
            raw_hdr = headers.get("retry-after") or headers.get("Retry-After")
            if raw_hdr is not None:
                try:
                    val = float(str(raw_hdr).strip())
                    if val > 0:
                        return min(90.0, max(5.0, val))
                except ValueError:
                    pass

        combined = f"{exc} {getattr(exc, 'details', '')}"
        patterns = [
            r"retryDelay[\s'\":]+(\d+(?:\.\d+)?)\s*s",
            r"retry\s+in\s+(\d+(?:\.\d+)?)\s*s",
            r"retry_delay\s*\{[^}]*seconds:\s*(\d+)",
        ]
        for pattern in patterns:
            m = re.search(pattern, combined, flags=re.IGNORECASE)
            if m:
                try:
                    val = float(m.group(1))
                    if val > 0:
                        return min(90.0, max(5.0, val))
                except ValueError:
                    pass
        return None

    def _probe_cloud_sync(self, timeout_sec: float = 1.35) -> tuple[bool, str]:
        """Fast TCP probe to Google Cloud Vertex AI / Gemini endpoint + local ADC file check."""
        if self._force_offline:
            return False, "Manual Local-Only (Offline) Mode is enabled."

        if not self.is_configured:
            if self.use_vertexai:
                return False, "Vertex AI project (GOOGLE_CLOUD_PROJECT) is not configured."
            return False, "GEMINI_API_KEY is not configured."

        # Check explicit service account JSON or ADC file presence when using Vertex AI without API key
        if self.use_vertexai and not self.api_key:
            creds_file = (os.getenv("GOOGLE_APPLICATION_CREDENTIALS") or "").strip()
            if creds_file:
                sa_path = Path(creds_file).expanduser()
                if not sa_path.is_file():
                    return False, f"Credentials file not found: {sa_path}"
            else:
                # Check standard gcloud ADC paths on Linux/WSL/macOS and Windows
                appdata = os.getenv("APPDATA")
                win_adc = Path(appdata) / "gcloud" / "application_default_credentials.json" if appdata else None
                unix_adc = Path.home() / ".config" / "gcloud" / "application_default_credentials.json"
                gcloud_cfg = os.getenv("CLOUDSDK_CONFIG")
                custom_adc = Path(gcloud_cfg) / "application_default_credentials.json" if gcloud_cfg else None
                candidates = [p for p in (custom_adc, unix_adc, win_adc) if p is not None]
                # Note: GCE/Cloud Run metadata server can also supply ADC; only warn if no local ADC and metadata unreachable
                has_local_adc = any(p.is_file() for p in candidates)
                if not has_local_adc:
                    # Quick check if GCE metadata server is reachable (0.2s) before flagging missing ADC
                    try:
                        with socket.create_connection(("169.254.169.254", 80), timeout=0.2):
                            has_local_adc = True
                    except OSError:
                        return (
                            False,
                            "Google Cloud ADC credentials not found. Run 'gcloud auth application-default login' when online.",
                        )

        host = (
            "aiplatform.googleapis.com"
            if self.use_vertexai
            else "generativelanguage.googleapis.com"
        )
        try:
            with socket.create_connection((host, 443), timeout=timeout_sec):
                return True, "Connected to Google Cloud AI."
        except OSError as exc:
            return False, f"No connection to Google Cloud ({host} unreachable: {exc.strerror or exc})."

    async def check_cloud_connectivity(self, force_refresh: bool = False, ttl_sec: float = 8.0) -> dict[str, Any]:
        """Non-blocking cached check returning backend + Google Cloud AI online/offline status."""
        now = time.monotonic()
        if (
            not force_refresh
            and self._cloud_reachable_cache is not None
            and (now - self._cloud_reachable_cache[0]) < ttl_sec
        ):
            _, reachable, reason = self._cloud_reachable_cache
        else:
            reachable, reason = await asyncio.to_thread(self._probe_cloud_sync)
            self._cloud_reachable_cache = (now, reachable, reason)

        ai_ready = bool(self.is_configured and reachable and not self._force_offline)
        return {
            "ai_ready": ai_ready,
            "cloud_reachable": reachable,
            "force_offline": self._force_offline,
            "auth_mode": "vertex_ai" if self.use_vertexai else "api_key",
            "gcp_project": self.gcp_project,
            "gcp_location": self.gcp_location if self.use_vertexai else None,
            "reason": "" if ai_ready else reason,
        }

    def _get_client(self) -> genai.Client:
        """Lazily instantiate (or refresh if env changed) the google-genai Client (AI Studio or Vertex AI)."""
        if self.use_vertexai:
            proj = self.gcp_project
            loc = self.gcp_location
            creds_file = (os.getenv("GOOGLE_APPLICATION_CREDENTIALS") or "").strip()
            key = self.api_key

            cache_sig = f"vertex:{proj}:{loc}:{creds_file}:{key}"
            if self._client is None or self._client_key_used != cache_sig:
                if creds_file:
                    from google.oauth2 import service_account

                    sa_path = Path(creds_file).expanduser().resolve()
                    if not sa_path.is_file():
                        raise AIEngineConfigError(
                            f"Service account JSON key file not found at GOOGLE_APPLICATION_CREDENTIALS='{sa_path}'."
                        )
                    scopes = ["https://www.googleapis.com/auth/cloud-platform"]
                    creds = service_account.Credentials.from_service_account_file(
                        str(sa_path), scopes=scopes
                    )
                    resolved_proj = proj or getattr(creds, "project_id", None)
                    if not resolved_proj:
                        raise AIEngineConfigError(
                            "GOOGLE_CLOUD_PROJECT is not set and could not be read from the service account JSON."
                        )
                    self._client = genai.Client(
                        vertexai=True,
                        project=resolved_proj,
                        location=loc,
                        credentials=creds,
                    )
                elif proj:
                    # Uses Application Default Credentials (gcloud auth application-default login)
                    self._client = genai.Client(
                        vertexai=True,
                        project=proj,
                        location=loc,
                    )
                elif key:
                    # Vertex AI Express Mode API key fallback
                    self._client = genai.Client(vertexai=True, api_key=key)
                else:
                    raise AIEngineConfigError(
                        "Vertex AI mode is enabled (GOOGLE_GENAI_USE_VERTEXAI=true), "
                        "but GOOGLE_CLOUD_PROJECT / GOOGLE_APPLICATION_CREDENTIALS is missing."
                    )
                self._client_key_used = cache_sig
            return self._client

        key = self.api_key
        if not key:
            raise AIEngineConfigError(
                "GEMINI_API_KEY environment variable is not set. "
                "Export GEMINI_API_KEY='your_key' or enable Vertex AI mode via GOOGLE_GENAI_USE_VERTEXAI=true."
            )
        if self._client is None or self._client_key_used != key:
            self._client = genai.Client(api_key=key)
            self._client_key_used = key
        return self._client

    async def aclose(self) -> None:
        """Cleanly release underlying HTTP client connections on shutdown."""
        if self._client is not None:
            try:
                await self._client.aio.aclose()
            except Exception:
                pass
            try:
                self._client.close()
            except Exception:
                pass
            self._client = None
            self._client_key_used = None

    # ------------------------------------------------------------------
    # Public Async API
    # ------------------------------------------------------------------

    async def generate_image(
        self,
        prompt: str,
        reference_images: list[str] | None = None,
        aspect_ratio: str = "1:1",
    ) -> bytes:
        """Generate a comic image from a text prompt and optional reference images."""
        if not prompt or not prompt.strip():
            raise ValueError("prompt must be a non-empty string.")

        normalized_ratio = self._validate_aspect_ratio(aspect_ratio)
        refs = [r for r in (reference_images or []) if r]

        contents: list[Any] = []
        if refs:
            ref_parts = await asyncio.gather(*(self._load_image_part(ref) for ref in refs))
            contents.extend(ref_parts)
            full_prompt = (
                f"Use the {len(ref_parts)} attached reference image(s) strictly to preserve "
                "character identity, facial traits, outfit details, environment design, and artistic style.\n\n"
                f"Generation Instruction:\n{prompt.strip()}"
            )
        else:
            full_prompt = prompt.strip()

        contents.append(types.Part.from_text(text=full_prompt))

        config = types.GenerateContentConfig(
            response_modalities=["IMAGE"],
            image_config=types.ImageConfig(aspect_ratio=normalized_ratio),
        )

        response = await self._generate_with_retry(
            model=self.image_model,
            contents=contents,
            config=config,
        )
        raw_image_bytes = self._extract_image_bytes(response)
        return await asyncio.to_thread(self._normalize_to_png, raw_image_bytes)

    async def edit_image(
        self,
        base_image: str,
        mask_image: str | None,
        edit_prompt: str,
        reference_images: list[str] | None = None,
    ) -> bytes:
        """Edit an existing image globally or within a masked region while preserving style & identity."""
        if not edit_prompt or not edit_prompt.strip():
            raise ValueError("edit_prompt must be a non-empty string.")

        base_bytes, base_mime = await asyncio.to_thread(self._read_image_source, base_image)
        base_size, matched_ratio = await asyncio.to_thread(self._inspect_dimensions_and_ratio, base_bytes)

        contents: list[Any] = [types.Part.from_bytes(data=base_bytes, mime_type=base_mime)]
        refs = [r for r in (reference_images or []) if r]

        binary_mask_png: bytes | None = None
        if mask_image:
            mask_raw_bytes, _ = await asyncio.to_thread(self._read_image_source, mask_image)
            binary_mask_png, guide_overlay_png = await asyncio.to_thread(
                self._prepare_mask_and_guide,
                base_bytes,
                mask_raw_bytes,
                base_size,
            )
            contents.append(types.Part.from_bytes(data=binary_mask_png, mime_type="image/png"))
            contents.append(types.Part.from_bytes(data=guide_overlay_png, mime_type="image/png"))

        if refs:
            ref_parts = await asyncio.gather(*(self._load_image_part(ref) for ref in refs))
            contents.extend(ref_parts)

        if binary_mask_png is not None:
            ref_clause = (
                f" Images 4 through {3 + len(refs)} are character/location/style reference sheets that must be matched."
                if refs
                else ""
            )
            instruction = (
                "Image 1 is the original comic panel. "
                "Image 2 is the binary edit mask (WHITE = region to modify, BLACK = locked region to keep identical). "
                "Image 3 shows the highlighted magenta target zone on the original panel for spatial alignment."
                f"{ref_clause}\n\n"
                "Modify ONLY the white masked region in Image 1 according to the following instruction, "
                "matching the exact linework, shading, perspective, lighting, and surrounding context of Image 1. "
                "Output the complete clean panel image with NO magenta highlight overlay.\n\n"
                f"Edit Instruction: {edit_prompt.strip()}"
            )
        else:
            ref_clause = (
                f" Images 2 through {1 + len(refs)} are reference sheets whose visual identity and style must be preserved."
                if refs
                else ""
            )
            instruction = (
                "Image 1 is the base comic image to edit."
                f"{ref_clause}\n\n"
                "Apply the requested modification to Image 1 while keeping its overall composition, "
                "unmentioned elements, character likeness, and art style intact.\n\n"
                f"Edit Instruction: {edit_prompt.strip()}"
            )

        contents.append(types.Part.from_text(text=instruction))

        config = types.GenerateContentConfig(
            response_modalities=["IMAGE"],
            image_config=types.ImageConfig(aspect_ratio=matched_ratio),
        )

        response = await self._generate_with_retry(
            model=self.image_model,
            contents=contents,
            config=config,
        )
        edited_raw_bytes = self._extract_image_bytes(response)

        if binary_mask_png is not None:
            return await asyncio.to_thread(
                self._composite_masked_edit,
                base_bytes,
                edited_raw_bytes,
                binary_mask_png,
            )

        return await asyncio.to_thread(self._normalize_to_png, edited_raw_bytes)

    async def restyle_image(
        self,
        base_image: str,
        style_prompt_block: str,
        asset_context: str = "",
        style_reference_images: list[str] | None = None,
        identity_reference_images: list[str] | None = None,
        extra_instructions: str = "",
    ) -> bytes:
        """
        Convert an existing comic asset (turnaround, expression sheet, location, or panel) into
        a new StyleAnchor medium while locking Image 1's exact pose, camera framing, and layout.
        """
        if not style_prompt_block or not style_prompt_block.strip():
            raise ValueError("style_prompt_block must be a non-empty string.")

        base_bytes, base_mime = await asyncio.to_thread(self._read_image_source, base_image)
        _base_size, matched_ratio = await asyncio.to_thread(
            self._inspect_dimensions_and_ratio, base_bytes
        )

        contents: list[Any] = [types.Part.from_bytes(data=base_bytes, mime_type=base_mime)]

        seen_refs: set[str] = {base_image.strip()}
        clean_style_refs: list[str] = []
        for ref in style_reference_images or []:
            r = (ref or "").strip()
            if r and r not in seen_refs:
                seen_refs.add(r)
                clean_style_refs.append(r)

        clean_id_refs: list[str] = []
        for ref in identity_reference_images or []:
            r = (ref or "").strip()
            if r and r not in seen_refs:
                seen_refs.add(r)
                clean_id_refs.append(r)

        if clean_style_refs:
            style_parts = await asyncio.gather(
                *(self._load_image_part(r) for r in clean_style_refs)
            )
            contents.extend(style_parts)

        if clean_id_refs:
            id_parts = await asyncio.gather(
                *(self._load_image_part(r) for r in clean_id_refs)
            )
            contents.extend(id_parts)

        role_lines: list[str] = [
            "- Image 1 is the STRUCTURE, POSE & COMPOSITION MASTER (use it ONLY for spatial geometry, camera framing, poses, expressions, and layout; DO NOT copy its old rendering medium or old color palette)."
        ]
        next_idx = 2
        if clean_style_refs:
            end_s = next_idx + len(clean_style_refs) - 1
            s_label = (
                f"Image {next_idx}"
                if len(clean_style_refs) == 1
                else f"Images {next_idx} through {end_s}"
            )
            role_lines.append(
                f"- {s_label}: TARGET ARTISTIC STYLE & MEDIUM ANCHOR — adopt this exact linework medium, stroke texture, shading technique, and palette."
            )
            next_idx = end_s + 1

        if clean_id_refs:
            end_i = next_idx + len(clean_id_refs) - 1
            i_label = (
                f"Image {next_idx}"
                if len(clean_id_refs) == 1
                else f"Images {next_idx} through {end_i}"
            )
            role_lines.append(
                f"- {i_label}: RESTYLED CHARACTER & LOCATION CONTINUITY REFERENCE(S) already rendered in the target style — match character likeness, outfit details, and environment motifs while keeping Image 1's exact pose and framing."
            )

        context_block = f"\nASSET TYPE & SCENE CONTEXT:\n{asset_context.strip()}\n" if asset_context.strip() else ""
        extra_block = (
            f"\nADDITIONAL RESTYLE NOTES:\n{extra_instructions.strip()}\n"
            if extra_instructions.strip()
            else ""
        )

        instruction = (
            "TASK: Perform a 1:1 Pose-Locked & Composition-Locked Artistic Style Conversion of Image 1 "
            "(as if masterfully re-drawing and re-rendering Image 1 over a lightbox in the new artistic medium).\n\n"
            "ATTACHED IMAGE ROLES:\n"
            + "\n".join(role_lines)
            + "\n\n"
            "=== TARGET STYLE SPECIFICATION (APPLY 100%) ===\n"
            f"{style_prompt_block.strip()}\n"
            f"{context_block}"
            f"{extra_block}\n"
            "=== STRICT CONVERSION RULES ===\n"
            "1. LOCK GEOMETRY & POSES (1:1 REGISTRATION): Keep the exact camera angle, perspective lines, character placement, "
            "body posture, hand/limb positions, head tilt, gaze direction, facial expression, clothing folds, and background architecture from Image 1.\n"
            "2. REPLACE MEDIUM & PALETTE COMPLETELY: Completely discard Image 1's old rendering style, old color fills, old ink weight, "
            "and old lighting tint. Re-render every line, surface, shadow, and background strictly in the TARGET STYLE SPECIFICATION above "
            "(for example, if converting to monochrome pencil or graphite lineart on white paper, remove 100% of old color fills and heavy black ink shadows; "
            "if converting from rough pencil sketch to full color ink, render complete crisp inking, shading, and colors).\n"
            "3. CLEAN COMIC HYGIENE: Strictly NO text, NO speech bubbles, NO captions, NO view labels, NO watermarks, and NO added panel borders."
        )

        contents.append(types.Part.from_text(text=instruction))

        config = types.GenerateContentConfig(
            response_modalities=["IMAGE"],
            image_config=types.ImageConfig(aspect_ratio=matched_ratio),
        )

        response = await self._generate_with_retry(
            model=self.image_model,
            contents=contents,
            config=config,
        )
        restyled_raw_bytes = self._extract_image_bytes(response)
        return await asyncio.to_thread(self._normalize_to_png, restyled_raw_bytes)

    async def analyze_json(
        self,
        prompt: str,
        images: list[str] | None = None,
        response_schema: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        """
        Run multimodal visual/script analysis using Gemini 4 Carbon and return structured JSON.
        Omits deprecated sampling parameters (temperature/top_p/top_k) per Gemini 4 API spec.
        """
        if not prompt or not prompt.strip():
            raise ValueError("prompt must be a non-empty string.")

        contents: list[Any] = []
        img_list = [img for img in (images or []) if img]
        if img_list:
            img_parts = await asyncio.gather(*(self._load_image_part(img) for img in img_list))
            contents.extend(img_parts)

        contents.append(types.Part.from_text(text=prompt.strip()))

        config_kwargs: dict[str, Any] = {
            "response_mime_type": "application/json",
        }
        if response_schema:
            if self._is_uppercase_openapi_schema(response_schema):
                config_kwargs["response_schema"] = response_schema
            elif "response_json_schema" in types.GenerateContentConfig.model_fields:
                config_kwargs["response_json_schema"] = response_schema
            else:
                config_kwargs["response_schema"] = response_schema

        config = types.GenerateContentConfig(**config_kwargs)

        response = await self._generate_with_retry(
            model=self.text_model,
            contents=contents,
            config=config,
            allow_tier_fallback=True,
        )

        if isinstance(getattr(response, "parsed", None), dict):
            return response.parsed

        raw_text = (response.text or "").strip()
        if not raw_text:
            raise AIEngineGenerationError("Model returned an empty response for analyze_json.")

        cleaned_text = self._strip_markdown_fences(raw_text)
        try:
            parsed = json.loads(cleaned_text)
        except json.JSONDecodeError as exc:
            raise AIEngineGenerationError(
                f"Failed to decode JSON from model output: {exc}. Raw output: {raw_text[:400]}"
            ) from exc

        if isinstance(parsed, dict):
            return parsed
        return {"result": parsed}

    async def parse_script_to_storyboard(
        self,
        script_text: str,
        project_data: dict[str, Any] | Any,
        target_page_count: int | None = None,
        locked_only: bool = False,
    ) -> dict[str, Any]:
        """
        Convert raw story text or a formatted comic script into structured Pages, Panels (3..6/page),
        routed character_ids & location_id, and initial dialogue/thought/narration bubbles.

        Args:
            script_text: Raw prose or script text written by the creator.
            project_data: Project Pydantic model or dict containing Cast, World Locations, and StyleAnchor.
            target_page_count: Target number of pages to produce (defaults to project_data.target_page_count or 1).
            locked_only: If True, only routes characters/locations where is_locked is True.

        Returns:
            Normalized storyboard dictionary with validated `pages` list.
        """
        cleaned_script = (script_text or "").strip()
        if not cleaned_script:
            raise ValueError("script_text must be a non-empty string.")

        if hasattr(project_data, "model_dump"):
            proj_dict = project_data.model_dump(mode="json")
        elif isinstance(project_data, dict):
            proj_dict = project_data
        else:
            raise TypeError("project_data must be a Project model instance or dict.")

        pages_goal = target_page_count or int(proj_dict.get("target_page_count") or 1)
        pages_goal = max(1, min(30, pages_goal))

        all_chars: list[dict[str, Any]] = list(proj_dict.get("characters") or [])
        all_locs: list[dict[str, Any]] = list(proj_dict.get("locations") or [])

        routable_chars = [c for c in all_chars if c.get("is_locked")] if locked_only else all_chars
        routable_locs = [l for l in all_locs if l.get("is_locked")] if locked_only else all_locs

        style_anchor = proj_dict.get("style_anchor") or {}
        default_ratio = style_anchor.get("aspect_ratio_default") or "3:4"

        # Build compact, deterministic Cast & World Reference Tables for Gemini 4 Carbon
        cast_roster_lines: list[str] = []
        for c in routable_chars:
            lock_tag = "LOCKED_SOUL_ID" if c.get("is_locked") else "UNLOCKED_CAST"
            cast_roster_lines.append(
                f"- id: \"{c['id']}\" | name: \"{c['name']}\" | status: {lock_tag}"
            )
        cast_block = "\n".join(cast_roster_lines) if cast_roster_lines else "(No cast characters defined yet — output empty character_ids: [])"

        loc_roster_lines: list[str] = []
        for loc in routable_locs:
            lock_tag = "LOCKED_LOCATION" if loc.get("is_locked") else "UNLOCKED_LOCATION"
            desc_preview = (loc.get("description") or "")[:160]
            loc_roster_lines.append(
                f"- id: \"{loc['id']}\" | name: \"{loc['name']}\" | status: {lock_tag} | context: {desc_preview}"
            )
        loc_block = "\n".join(loc_roster_lines) if loc_roster_lines else "(No locations defined yet — output location_id: \"\")"

        prompt = (
            "You are the Lead Storyboard Director and Reference Router for ComicForge Studio.\n"
            "Break the provided comic script / story prose into a sequential production storyboard.\n\n"
            f"PROJECT TITLE: {proj_dict.get('title', 'Untitled Comic')}\n"
            f"SYNOPSIS: {proj_dict.get('synopsis', '')}\n"
            f"GLOBAL LIGHTING & ART TONE: {style_anchor.get('art_style', '')} | {style_anchor.get('lighting_mood', '')}\n"
            f"DEFAULT PANEL ASPECT RATIO: {default_ratio}\n\n"
            "=== CAST ROSTER (CHARACTER ID ROUTING TABLE) ===\n"
            f"{cast_block}\n\n"
            "=== WORLD ROSTER (LOCATION ID ROUTING TABLE) ===\n"
            f"{loc_block}\n\n"
            "=== STRICT PRODUCTION RULES ===\n"
            f"1. PAGE & PANEL PACING: Break the story into EXACTLY {pages_goal} page(s) (numbered 1 to {pages_goal}). "
            "Every page MUST contain between 3 and 6 panels (3 to 6 panels per page, numbered 1..N in reading order). "
            "Choose a layout_template matching each page's panel count: 3 panels -> 'vertical_3' or 'cinematic_3', "
            "4 panels -> 'grid_2x2', 5 panels -> 'manga_5', 6 panels -> 'classic_6'.\n"
            "2. VISUAL PROMPT (NO PHYSICAL TRAIT REPETITION): For each panel, write a rich, cinematic `visual_prompt` "
            "describing shot composition, foreground/midground/background staging, character body language, dynamic action, "
            "facial expression, lighting direction, and camera perspective. Refer to cast characters ONLY by their exact "
            "character name (e.g., 'Akira lunges forward...'). NEVER repeat character physical descriptions (hair color, "
            "eye color, scars, build, or default outfit details) because locked Soul ID turnaround reference sheets supply visual identity.\n"
            "3. EXACT REFERENCE ROUTING: Populate `character_ids` with the EXACT `id` strings (e.g., 'char_...') from the "
            "Cast Roster for every character visually present in that panel (preferring LOCKED_SOUL_ID entries). "
            "Populate `location_id` with the EXACT `id` string (e.g., 'loc_...') from the World Roster where the panel takes place, "
            "or \"\" if the setting is not in the World Roster. Never invent IDs.\n"
            "4. DIALOGUE & LETTERING EXTRACTION: Extract spoken lines, internal thoughts, and narrator captions into `bubbles` "
            "for each panel (`speaker`, `text`, `bubble_type` in ['speech', 'thought', 'narration']). Keep bubble text punchy "
            "and comic-book paced. Do NOT put dialogue text inside `visual_prompt`.\n\n"
            "=== INPUT SCRIPT / STORY TEXT ===\n"
            f"{cleaned_script}"
        )

        raw_plan = await self.analyze_json(
            prompt=prompt,
            images=None,
            response_schema=STORYBOARD_JSON_SCHEMA,
        )

        return self._normalize_storyboard_plan(
            raw_plan=raw_plan,
            routable_chars=routable_chars,
            routable_locs=routable_locs,
            default_ratio=default_ratio,
        )

    # ------------------------------------------------------------------
    # Storyboard Post-Validation & Reference Router Normalization
    # ------------------------------------------------------------------

    @classmethod
    def _normalize_storyboard_plan(
        cls,
        raw_plan: dict[str, Any],
        routable_chars: list[dict[str, Any]],
        routable_locs: list[dict[str, Any]],
        default_ratio: str = "3:4",
    ) -> dict[str, Any]:
        """Deterministically sanitize IDs, panel counts (3..6), camera angles, and speaker mappings."""
        valid_char_ids: set[str] = {c["id"] for c in routable_chars if c.get("id")}
        char_name_to_id: dict[str, str] = {}
        # Index full names and first names (preferring locked characters on collision)
        sorted_chars = sorted(routable_chars, key=lambda c: bool(c.get("is_locked")), reverse=True)
        for c in sorted_chars:
            cid = c.get("id")
            cname = (c.get("name") or "").strip()
            if cid and cname:
                char_name_to_id.setdefault(cname.lower(), cid)
                first_token = cname.split()[0].lower()
                if len(first_token) >= 2:
                    char_name_to_id.setdefault(first_token, cid)

        valid_loc_ids: set[str] = {l["id"] for l in routable_locs if l.get("id")}
        loc_name_to_id: dict[str, str] = {}
        sorted_locs = sorted(routable_locs, key=lambda l: bool(l.get("is_locked")), reverse=True)
        for loc in sorted_locs:
            lid = loc.get("id")
            lname = (loc.get("name") or "").strip()
            if lid and lname:
                loc_name_to_id.setdefault(lname.lower(), lid)

        raw_pages = raw_plan.get("pages")
        if not isinstance(raw_pages, list) or not raw_pages:
            raise AIEngineGenerationError("Storyboard output contained no pages.")

        normalized_pages: list[dict[str, Any]] = []
        for page_idx, raw_page in enumerate(raw_pages, start=1):
            if not isinstance(raw_page, dict):
                continue

            raw_panels = list(raw_page.get("panels") or [])
            # Enforce 3..6 panels per page boundary
            if len(raw_panels) > 6:
                raw_panels = raw_panels[:6]
            while len(raw_panels) < 3:
                raw_panels.append(
                    {
                        "panel_order": len(raw_panels) + 1,
                        "camera_angle": "medium_shot",
                        "aspect_ratio": default_ratio,
                        "visual_prompt": "Reaction beat continuing the scene's dramatic tension and atmospheric lighting.",
                        "character_ids": raw_panels[-1].get("character_ids", []) if raw_panels else [],
                        "location_id": raw_panels[-1].get("location_id", "") if raw_panels else "",
                        "bubbles": [],
                    }
                )

            panel_count = len(raw_panels)
            raw_layout = str(raw_page.get("layout_template") or "").strip()
            valid_layouts_for_count = {
                3: {"vertical_3", "cinematic_3"},
                4: {"grid_2x2"},
                5: {"manga_5"},
                6: {"classic_6"},
            }
            if raw_layout not in valid_layouts_for_count.get(panel_count, set()):
                layout_template = default_layout_for_panel_count(panel_count)
            else:
                layout_template = raw_layout

            normalized_panels: list[dict[str, Any]] = []
            for p_idx, raw_panel in enumerate(raw_panels, start=1):
                if not isinstance(raw_panel, dict):
                    continue

                # Route & deduplicate character_ids
                routed_chars: list[str] = []
                for candidate_cid in raw_panel.get("character_ids") or []:
                    token = str(candidate_cid or "").strip()
                    if not token:
                        continue
                    resolved_cid = (
                        token
                        if token in valid_char_ids
                        else char_name_to_id.get(token.lower())
                    )
                    if resolved_cid and resolved_cid not in routed_chars:
                        routed_chars.append(resolved_cid)

                # Also check if any named cast member is explicitly mentioned in bubbles or visual_prompt
                # when character_ids was under-tagged for a speaking on-panel character
                visual_prompt = str(raw_panel.get("visual_prompt") or "").strip()

                # Route location_id
                loc_token = str(raw_panel.get("location_id") or "").strip()
                resolved_loc: str | None = None
                if loc_token:
                    if loc_token in valid_loc_ids:
                        resolved_loc = loc_token
                    else:
                        resolved_loc = loc_name_to_id.get(loc_token.lower())

                camera_angle = str(raw_panel.get("camera_angle") or "medium_shot").strip().lower()
                if camera_angle not in VALID_CAMERA_ANGLES:
                    camera_angle = "medium_shot"

                aspect_ratio = str(raw_panel.get("aspect_ratio") or default_ratio).strip()
                if aspect_ratio not in SUPPORTED_ASPECT_RATIOS:
                    aspect_ratio = default_ratio if default_ratio in SUPPORTED_ASPECT_RATIOS else "3:4"

                # Normalize extracted speech/thought/narration bubbles
                normalized_bubbles: list[dict[str, Any]] = []
                for raw_bub in raw_panel.get("bubbles") or []:
                    if not isinstance(raw_bub, dict):
                        continue
                    text = str(raw_bub.get("text") or "").strip()
                    if not text:
                        continue
                    speaker = str(raw_bub.get("speaker") or "").strip()
                    b_type = str(raw_bub.get("bubble_type") or "speech").strip().lower()
                    if b_type not in VALID_BUBBLE_TYPES:
                        b_type = "speech"

                    speaker_char_id: str | None = None
                    if speaker and b_type != "narration":
                        speaker_char_id = (
                            speaker
                            if speaker in valid_char_ids
                            else char_name_to_id.get(speaker.lower())
                        )
                        if speaker_char_id and speaker_char_id not in routed_chars:
                            routed_chars.append(speaker_char_id)

                    normalized_bubbles.append(
                        {
                            "speaker": "NARRATOR" if b_type == "narration" and not speaker else speaker,
                            "text": text,
                            "bubble_type": b_type,
                            "character_id": speaker_char_id,
                        }
                    )

                normalized_panels.append(
                    {
                        "page_number": page_idx,
                        "panel_order": p_idx,
                        "camera_angle": camera_angle,
                        "aspect_ratio": aspect_ratio,
                        "visual_prompt": visual_prompt,
                        "character_ids": routed_chars,
                        "location_id": resolved_loc,
                        "bubbles": normalized_bubbles,
                    }
                )

            normalized_pages.append(
                {
                    "page_number": page_idx,
                    "layout_template": layout_template,
                    "panels": normalized_panels,
                }
            )

        return {"pages": normalized_pages}

    # ------------------------------------------------------------------
    # Retry, Tier Fallback & Response Extraction Helpers
    # ------------------------------------------------------------------

    async def _sleep_in_ticks(self, total_sec: float, reason: str) -> None:
        """Sleep in <=1s increments while keeping _cooldown_until_ts and _waiting_reason live for UI polling."""
        deadline = time.monotonic() + max(0.0, total_sec)
        self._cooldown_until_ts = max(self._cooldown_until_ts, deadline)
        self._waiting_reason = reason
        try:
            while True:
                remaining = deadline - time.monotonic()
                if remaining <= 0.05:
                    break
                await asyncio.sleep(min(remaining, 1.0))
        finally:
            if self._waiting_reason == reason:
                self._waiting_reason = ""

    async def _execute_model_loop(
        self,
        client: genai.Client,
        model: str,
        contents: list[Any],
        config: types.GenerateContentConfig,
        allow_tier_fallback: bool,
        is_image_call: bool,
    ) -> types.GenerateContentResponse:
        active_model = model
        last_exc: Exception | None = None
        max_attempts = max(self.max_retries, 6) if is_image_call else self.max_retries

        if is_image_call:
            while True:
                wait_sec = self._compute_next_slot_wait_sec(time.monotonic())
                if wait_sec <= 0.05:
                    break
                logger.info(
                    "Image quota pacer: waiting %.1fs for next safe slot (effective_rpm=%d)...",
                    wait_sec,
                    self._effective_image_rpm,
                )
                await self._sleep_in_ticks(wait_sec, "pacing")

        for attempt in range(1, max_attempts + 1):
            req_start = time.monotonic()
            if is_image_call:
                self._prune_image_window(req_start)
                self._last_image_start_ts = req_start
                self._image_start_timestamps.append(req_start)
                self._active_image_calls += 1
            try:
                response = await client.aio.models.generate_content(
                    model=active_model,
                    contents=contents,
                    config=config,
                )
                if is_image_call:
                    req_end = time.monotonic()
                    self._last_image_end_ts = req_end
                    self._last_image_duration_sec = round(req_end - req_start, 2)
                    self._cooldown_until_ts = req_end + self._compute_next_slot_wait_sec(req_end)
                return response
            except genai_errors.APIError as exc:
                last_exc = exc
                status_code = getattr(exc, "code", None)
                is_429 = status_code == 429 or "resource_exhausted" in str(exc).lower()

                can_fallback = (
                    allow_tier_fallback
                    and self.text_fallback_model
                    and active_model != self.text_fallback_model
                    and (status_code in {403, 404, 429} or is_429)
                )
                if can_fallback:
                    logger.warning(
                        "Model '%s' returned HTTP %s (%s); falling back to '%s'.",
                        active_model,
                        status_code,
                        exc,
                        self.text_fallback_model,
                    )
                    active_model = self.text_fallback_model
                    continue

                if is_429:
                    self._rate_limit_hits_429 += 1
                    if is_image_call:
                        if self._image_start_timestamps:
                            self._image_start_timestamps.pop()
                        if self._adaptive_pacing and self._effective_image_rpm > 2:
                            if self._effective_image_rpm > 6:
                                self._effective_image_rpm = 6
                            elif self._effective_image_rpm > 4:
                                self._effective_image_rpm = 4
                            elif self._effective_image_rpm > 3:
                                self._effective_image_rpm = 3
                            else:
                                self._effective_image_rpm = 2
                            self._min_post_gap_sec = min(10.0, max(self._min_post_gap_sec, 4.5))
                            logger.warning(
                                "429 RESOURCE_EXHAUSTED (#%d) — auto-adapted image pacing to %d RPM (%.1fs cycle).",
                                self._rate_limit_hits_429,
                                self._effective_image_rpm,
                                60.0 / self._effective_image_rpm,
                            )

                    if attempt == max_attempts:
                        raise AIEngineError(
                            f"Gemini API quota exhausted (429) after {max_attempts} attempts: {exc}"
                        ) from exc

                    retry_after = self._extract_retry_after_seconds(exc)
                    window_schedule = (15.0, 25.0, 38.0, 52.0, 65.0)
                    fallback_wait = window_schedule[min(attempt - 1, len(window_schedule) - 1)]
                    delay = (retry_after + 1.5) if retry_after is not None else fallback_wait
                    logger.warning(
                        "Gemini 429 RESOURCE_EXHAUSTED on attempt %d/%d; cooling down %.1fs before automatic retry...",
                        attempt,
                        max_attempts,
                        delay,
                    )
                    await self._sleep_in_ticks(delay, "429_backoff")
                    continue

                is_retryable = status_code in {408, 500, 502, 503, 504}
                if not is_retryable or attempt >= self.max_retries:
                    raise AIEngineError(f"Gemini API error ({status_code}): {exc}") from exc
                delay = 2.0 * (2 ** (attempt - 1))
                logger.warning(
                    "Transient Gemini API error %s on attempt %d/%d; retrying in %.1fs...",
                    status_code,
                    attempt,
                    max_attempts,
                    delay,
                )
                await asyncio.sleep(delay)
            except Exception as exc:
                last_exc = exc
                err_text = f"{type(exc).__name__}: {exc}".lower()
                network_markers = (
                    "connecterror",
                    "connection refused",
                    "name or service not known",
                    "temporary failure in name resolution",
                    "getaddrinfo failed",
                    "network is unreachable",
                    "nodename nor servname",
                    "timed out",
                    "connecttimeout",
                    "transporterror",
                    "unable to find the server",
                )
                if any(m in err_text for m in network_markers):
                    self._cloud_reachable_cache = (time.monotonic(), False, "Google Cloud connection lost.")
                    raise AIEngineOfflineError(
                        "Google Cloud is unreachable (offline). You can continue editing and exporting your project locally."
                    ) from exc
                if attempt >= self.max_retries:
                    raise AIEngineError(f"Unexpected error calling Gemini model '{active_model}': {exc}") from exc
                await asyncio.sleep(1.5 * attempt)
            finally:
                if is_image_call:
                    self._active_image_calls = max(0, self._active_image_calls - 1)

        raise AIEngineError(f"Exhausted retries calling '{active_model}': {last_exc}")

    async def _generate_with_retry(
        self,
        model: str,
        contents: list[Any],
        config: types.GenerateContentConfig,
        allow_tier_fallback: bool = False,
    ) -> types.GenerateContentResponse:
        """Execute client.aio.models.generate_content with image quota pacing, 429 recovery, and tier fallback."""
        if self._force_offline:
            raise AIEngineOfflineError(
                "Local-Only (Offline) Mode is active. Disable Offline Mode or reconnect to Google Cloud to run AI generation."
            )
        status_info = await self.check_cloud_connectivity(force_refresh=False, ttl_sec=5.0)
        if not status_info["cloud_reachable"]:
            raise AIEngineOfflineError(
                f"Working locally (offline) — {status_info['reason']} Saved projects, layouts, bubbles, and PDF/CBZ exports remain available."
            )
        client = self._get_client()
        is_image_call = model == self.image_model
        if is_image_call:
            async with self._get_image_pacer_lock():
                return await self._execute_model_loop(
                    client=client,
                    model=model,
                    contents=contents,
                    config=config,
                    allow_tier_fallback=allow_tier_fallback,
                    is_image_call=True,
                )
        return await self._execute_model_loop(
            client=client,
            model=model,
            contents=contents,
            config=config,
            allow_tier_fallback=allow_tier_fallback,
            is_image_call=False,
        )

    @staticmethod
    def _extract_image_bytes(response: types.GenerateContentResponse) -> bytes:
        """Extract inline image bytes from a GenerateContentResponse."""
        parts = getattr(response, "parts", None) or []
        if not parts and getattr(response, "candidates", None):
            for candidate in response.candidates:
                if candidate.content and candidate.content.parts:
                    parts.extend(candidate.content.parts)

        for part in parts:
            inline = getattr(part, "inline_data", None)
            if inline and getattr(inline, "data", None):
                data = inline.data
                if isinstance(data, str):
                    return base64.b64decode(data)
                return bytes(data)

        finish_reasons = [
            str(getattr(c, "finish_reason", "UNKNOWN"))
            for c in (getattr(response, "candidates", None) or [])
        ]
        text_fallback = (getattr(response, "text", None) or "").strip()
        raise AIEngineGenerationError(
            f"No image data returned by Gemini (finish_reasons={finish_reasons}, text={text_fallback[:250]!r})."
        )

    # ------------------------------------------------------------------
    # Image I/O, Masking & Compositing Utilities
    # ------------------------------------------------------------------

    async def _load_image_part(self, source: str) -> types.Part:
        """Load an image path, /workspace URL, or data URI into a google.genai.types.Part."""
        img_bytes, mime_type = await asyncio.to_thread(self._read_image_source, source)
        return types.Part.from_bytes(data=img_bytes, mime_type=mime_type)

    def _read_image_source(self, source: str) -> tuple[bytes, str]:
        """Resolve local/workspace path or base64 data URI into validated image bytes and MIME type."""
        raw = (source or "").strip()
        if not raw:
            raise ValueError("Empty image reference path.")

        match = _DATA_URI_RE.match(raw)
        if match:
            raw_bytes = base64.b64decode(match.group("data"))
            return self._ensure_supported_image_bytes(raw_bytes)

        resolved_path = self._resolve_local_path(raw)
        raw_bytes = resolved_path.read_bytes()
        return self._ensure_supported_image_bytes(raw_bytes)

    def _resolve_local_path(self, path_str: str) -> Path:
        """Resolve '/workspace/...', 'workspace/...', or filesystem paths safely."""
        if path_str.startswith("/workspace/"):
            rel = path_str.removeprefix("/workspace/")
            ws_candidate = (self.workspace_dir / rel).resolve()
            if ws_candidate.is_file():
                return ws_candidate

        if path_str.startswith("workspace/"):
            rel = path_str.removeprefix("workspace/")
            ws_candidate = (self.workspace_dir / rel).resolve()
            if ws_candidate.is_file():
                return ws_candidate

        direct = Path(path_str).resolve()
        if direct.is_file():
            return direct

        ws_fallback = (self.workspace_dir / path_str.lstrip("/")).resolve()
        if ws_fallback.is_file():
            return ws_fallback

        raise FileNotFoundError(f"Image file not found: '{path_str}'")

    @staticmethod
    def _ensure_supported_image_bytes(raw_bytes: bytes) -> tuple[bytes, str]:
        """Verify image bytes with Pillow and convert uncommon formats to PNG."""
        fmt_to_mime = {
            "PNG": "image/png",
            "JPEG": "image/jpeg",
            "WEBP": "image/webp",
        }
        with Image.open(io.BytesIO(raw_bytes)) as img:
            img.load()
            fmt = (img.format or "").upper()
            if fmt in fmt_to_mime:
                return raw_bytes, fmt_to_mime[fmt]

            out = io.BytesIO()
            converted = img.convert("RGBA") if img.mode in ("RGBA", "LA", "P") else img.convert("RGB")
            converted.save(out, format="PNG")
            return out.getvalue(), "image/png"

    @staticmethod
    def _normalize_to_png(raw_bytes: bytes) -> bytes:
        """Ensure returned image payload is clean PNG bytes."""
        with Image.open(io.BytesIO(raw_bytes)) as img:
            img.load()
            if (img.format or "").upper() == "PNG":
                return raw_bytes
            out = io.BytesIO()
            img.save(out, format="PNG")
            return out.getvalue()

    @classmethod
    def _validate_aspect_ratio(cls, aspect_ratio: str) -> str:
        """Validate requested aspect ratio against Gemini's supported ratio presets."""
        cleaned = (aspect_ratio or "1:1").strip()
        if cleaned not in SUPPORTED_ASPECT_RATIOS:
            supported = ", ".join(SUPPORTED_ASPECT_RATIOS.keys())
            raise ValueError(
                f"Unsupported aspect_ratio '{aspect_ratio}'. Must be one of: {supported}."
            )
        return cleaned

    @classmethod
    def _inspect_dimensions_and_ratio(cls, image_bytes: bytes) -> tuple[tuple[int, int], str]:
        """Return (width, height) and the closest supported Gemini aspect ratio preset."""
        with Image.open(io.BytesIO(image_bytes)) as img:
            width, height = img.size
        target = width / max(1, height)
        closest_ratio = min(
            SUPPORTED_ASPECT_RATIOS.items(),
            key=lambda kv: abs(kv[1] - target),
        )[0]
        return (width, height), closest_ratio

    @staticmethod
    def _prepare_mask_and_guide(
        base_bytes: bytes,
        mask_bytes: bytes,
        target_size: tuple[int, int],
    ) -> tuple[bytes, bytes]:
        """
        Normalize user mask (supports black/white luminance OR transparent-canvas strokes)
        into a crisp binary mask PNG plus a translucent magenta spatial guide PNG.
        """
        with Image.open(io.BytesIO(mask_bytes)) as mask_img:
            mask_img.load()
            if mask_img.size != target_size:
                mask_img = mask_img.resize(target_size, Image.Resampling.NEAREST)

            if mask_img.mode in ("RGBA", "LA"):
                alpha = mask_img.getchannel("A")
                a_min, a_max = alpha.getextrema()
                if a_min < 250 and a_max > 0:
                    gray = alpha
                else:
                    gray = mask_img.convert("L")
            else:
                gray = mask_img.convert("L")

            binary = gray.point(lambda p: 255 if p > 32 else 0, mode="L")

        mask_buf = io.BytesIO()
        binary.save(mask_buf, format="PNG")

        with Image.open(io.BytesIO(base_bytes)) as base_img:
            base_rgba = base_img.convert("RGBA")
            tint = Image.new("RGBA", target_size, (255, 0, 180, 115))
            overlay_alpha = binary.point(lambda p: 115 if p > 0 else 0, mode="L")
            tint.putalpha(overlay_alpha)
            guided = Image.alpha_composite(base_rgba, tint).convert("RGB")

        guide_buf = io.BytesIO()
        guided.save(guide_buf, format="PNG")
        return mask_buf.getvalue(), guide_buf.getvalue()

    @staticmethod
    def _composite_masked_edit(
        base_bytes: bytes,
        edited_bytes: bytes,
        binary_mask_bytes: bytes,
    ) -> bytes:
        """Feather-composite the generated edit onto base_image so unmasked pixels never drift."""
        with (
            Image.open(io.BytesIO(base_bytes)) as base_img,
            Image.open(io.BytesIO(edited_bytes)) as edit_img,
            Image.open(io.BytesIO(binary_mask_bytes)) as mask_img,
        ):
            base_rgba = base_img.convert("RGBA")
            edit_rgba = edit_img.convert("RGBA")
            if edit_rgba.size != base_rgba.size:
                edit_rgba = edit_rgba.resize(base_rgba.size, Image.Resampling.LANCZOS)

            mask_l = mask_img.convert("L")
            if mask_l.size != base_rgba.size:
                mask_l = mask_l.resize(base_rgba.size, Image.Resampling.BILINEAR)

            feather_radius = max(2, min(base_rgba.size) // 180)
            feathered = mask_l.filter(ImageFilter.GaussianBlur(radius=feather_radius))
            composited = Image.composite(edit_rgba, base_rgba, feathered)

            out = io.BytesIO()
            composited.save(out, format="PNG")
            return out.getvalue()

    @staticmethod
    def _is_uppercase_openapi_schema(schema: dict[str, Any]) -> bool:
        """Detect Gemini legacy OpenAPI-style uppercase type schemas (e.g. {'type': 'OBJECT'})."""
        schema_type = schema.get("type")
        return isinstance(schema_type, str) and schema_type in {
            "OBJECT",
            "ARRAY",
            "STRING",
            "NUMBER",
            "INTEGER",
            "BOOLEAN",
        }

    @staticmethod
    def _strip_markdown_fences(text: str) -> str:
        """Remove optional ```json ... ``` wrappers around JSON text."""
        stripped = text.strip()
        if stripped.startswith("```"):
            lines = stripped.splitlines()
            if lines:
                lines = lines[1:]
            if lines and lines[-1].strip() == "```":
                lines = lines[:-1]
            return "\n".join(lines).strip()
        return stripped
