"""
File: storage.py
ComicForge Studio - Local Filesystem Workspace & Asset Manager.

Directory structure per project:
    workspace/
      {project_id}/
        project.json
        cast/
        locations/
        panels/
        exports/
"""

from __future__ import annotations

import logging
import os
import re
import shutil
import threading
from pathlib import Path
from typing import Literal
from uuid import uuid4

from models import Page, Project, ProjectSummary, StyleAnchor, utc_now

logger = logging.getLogger("comicforge.storage")

AssetCategory = Literal["cast", "locations", "panels", "exports"]
ASSET_SUBDIRS: tuple[AssetCategory, ...] = ("cast", "locations", "panels", "exports")

_SAFE_ID_RE = re.compile(r"^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$")
_SAFE_FILENAME_RE = re.compile(r"[^a-zA-Z0-9._-]+")


class StorageError(Exception):
    """Base exception for workspace storage operations."""


class ProjectNotFoundError(StorageError, FileNotFoundError):
    """Raised when a requested project_id does not exist on disk."""


class InvalidPathError(StorageError, ValueError):
    """Raised when a project_id or asset path fails validation or escapes workspace bounds."""


class StorageManager:
    """Thread-safe local filesystem manager for ComicForge Studio projects and image assets."""

    def __init__(self, base_dir: str | Path = "workspace") -> None:
        self.base_dir: Path = Path(base_dir).resolve()
        self.base_dir.mkdir(parents=True, exist_ok=True)
        self._locks_guard = threading.Lock()
        self._project_locks: dict[str, threading.RLock] = {}

    # ------------------------------------------------------------------
    # Internal validation & locking helpers
    # ------------------------------------------------------------------

    def _get_lock(self, project_id: str) -> threading.RLock:
        with self._locks_guard:
            if project_id not in self._project_locks:
                self._project_locks[project_id] = threading.RLock()
            return self._project_locks[project_id]

    def validate_project_id(self, project_id: str) -> str:
        """Validate that project_id cannot traverse outside the workspace root."""
        cleaned = (project_id or "").strip()
        if not _SAFE_ID_RE.match(cleaned):
            raise InvalidPathError(
                f"Invalid project_id '{project_id}'. Must contain only letters, digits, hyphens, or underscores."
            )
        candidate = (self.base_dir / cleaned).resolve()
        if not candidate.is_relative_to(self.base_dir):
            raise InvalidPathError(f"Path traversal detected for project_id '{project_id}'.")
        return cleaned

    @staticmethod
    def _slugify_project_id(title: str) -> str:
        """Build a readable, collision-free project_id from the project title."""
        slug = re.sub(r"[^a-z0-9]+", "-", title.lower()).strip("-")[:32]
        suffix = uuid4().hex[:8]
        return f"{slug}-{suffix}" if slug else f"proj_{suffix}"

    def get_project_dir(self, project_id: str) -> Path:
        """Return the resolved directory Path for a given project_id."""
        safe_id = self.validate_project_id(project_id)
        return self.base_dir / safe_id

    def get_project_json_path(self, project_id: str) -> Path:
        """Return the path to workspace/{project_id}/project.json."""
        return self.get_project_dir(project_id) / "project.json"

    def get_category_dir(self, project_id: str, category: AssetCategory) -> Path:
        """Return the resolved path for cast/, locations/, panels/, or exports/."""
        if category not in ASSET_SUBDIRS:
            raise InvalidPathError(
                f"Unsupported asset category '{category}'. Expected one of {ASSET_SUBDIRS}."
            )
        cat_dir = self.get_project_dir(project_id) / category
        cat_dir.mkdir(parents=True, exist_ok=True)
        return cat_dir

    def _ensure_project_tree(self, project_id: str) -> Path:
        """Ensure project root and cast/, locations/, panels/, and exports/ directories exist."""
        project_dir = self.get_project_dir(project_id)
        project_dir.mkdir(parents=True, exist_ok=True)
        for subdir in ASSET_SUBDIRS:
            (project_dir / subdir).mkdir(parents=True, exist_ok=True)
        return project_dir

    # ------------------------------------------------------------------
    # Project lifecycle CRUD
    # ------------------------------------------------------------------

    def project_exists(self, project_id: str) -> bool:
        """Return True if workspace/{project_id}/project.json exists."""
        try:
            return self.get_project_json_path(project_id).is_file()
        except InvalidPathError:
            return False

    def create_project(
        self,
        title: str,
        synopsis: str = "",
        style_anchor: StyleAnchor | None = None,
        initial_pages: int = 1,
        project_id: str | None = None,
    ) -> Project:
        """Initialize directory hierarchy and persist a new Project to project.json."""
        pid = (
            self.validate_project_id(project_id)
            if project_id
            else self._slugify_project_id(title)
        )
        if self.project_exists(pid):
            raise StorageError(f"Project '{pid}' already exists.")

        now = utc_now()
        pages = [Page(page_number=i + 1) for i in range(max(0, initial_pages))]
        project = Project(
            id=pid,
            title=title.strip(),
            synopsis=synopsis.strip(),
            created_at=now,
            updated_at=now,
            style_anchor=style_anchor or StyleAnchor(),
            pages=pages,
        )
        self._ensure_project_tree(pid)
        return self.save_project(project)

    def save_project(self, project: Project) -> Project:
        """Atomically persist project state to workspace/{project_id}/project.json."""
        pid = self.validate_project_id(project.id)
        with self._get_lock(pid):
            project_dir = self._ensure_project_tree(pid)
            project.updated_at = utc_now()

            target_path = project_dir / "project.json"
            temp_path = project_dir / f".project.json.{uuid4().hex[:8]}.tmp"
            payload = project.model_dump_json(indent=2)

            try:
                temp_path.write_text(payload, encoding="utf-8")
                os.replace(temp_path, target_path)
            except Exception:
                if temp_path.exists():
                    temp_path.unlink(missing_ok=True)
                raise

        return project

    def load_project(self, project_id: str) -> Project:
        """Load and validate workspace/{project_id}/project.json."""
        pid = self.validate_project_id(project_id)
        json_path = self.get_project_json_path(pid)
        if not json_path.is_file():
            raise ProjectNotFoundError(f"Project '{pid}' was not found.")

        with self._get_lock(pid):
            self._ensure_project_tree(pid)
            raw_json = json_path.read_text(encoding="utf-8")
            return Project.model_validate_json(raw_json)

    def list_projects(self) -> list[ProjectSummary]:
        """List all valid projects in workspace/, ordered by most recently updated first."""
        summaries: list[ProjectSummary] = []
        if not self.base_dir.exists():
            return summaries

        for entry in self.base_dir.iterdir():
            if not entry.is_dir():
                continue
            json_file = entry / "project.json"
            if not json_file.is_file():
                continue
            try:
                project = Project.model_validate_json(json_file.read_text(encoding="utf-8"))
                cover = self._pick_cover_image(project)
                summaries.append(
                    ProjectSummary(
                        id=project.id,
                        title=project.title,
                        synopsis=project.synopsis,
                        created_at=project.created_at,
                        updated_at=project.updated_at,
                        character_count=len(project.characters),
                        location_count=len(project.locations),
                        panel_count=len(project.panels),
                        page_count=len(project.pages),
                        cover_image_path=cover,
                    )
                )
            except Exception as exc:
                logger.warning("Skipping unreadable project directory %s: %s", entry, exc)

        summaries.sort(key=lambda item: item.updated_at, reverse=True)
        return summaries

    def delete_project(self, project_id: str) -> None:
        """Permanently remove workspace/{project_id} and all associated image assets."""
        pid = self.validate_project_id(project_id)
        project_dir = self.get_project_dir(pid)
        if not project_dir.exists():
            raise ProjectNotFoundError(f"Project '{pid}' was not found.")

        with self._get_lock(pid):
            shutil.rmtree(project_dir)

        with self._locks_guard:
            self._project_locks.pop(pid, None)

    # ------------------------------------------------------------------
    # Image asset management (cast/, locations/, panels/, exports/)
    # ------------------------------------------------------------------

    def save_image(
        self,
        project_id: str,
        category: AssetCategory,
        image_bytes: bytes,
        filename: str | None = None,
        extension: str = "png",
    ) -> str:
        """Save image bytes into workspace/{project_id}/{category}/ and return its /workspace URL path."""
        if not image_bytes:
            raise StorageError("Cannot save empty image payload.")

        pid = self.validate_project_id(project_id)
        if not self.project_exists(pid):
            raise ProjectNotFoundError(f"Project '{pid}' does not exist.")

        cat_dir = self.get_category_dir(pid, category)
        ext = extension.lstrip(".").lower() or "png"

        if filename:
            stem = Path(filename).stem
            file_ext = Path(filename).suffix.lstrip(".").lower() or ext
            safe_stem = _SAFE_FILENAME_RE.sub("_", stem).strip("._") or f"{category}_{uuid4().hex[:8]}"
            final_name = f"{safe_stem}.{file_ext}"
        else:
            final_name = f"{category}_{uuid4().hex[:12]}.{ext}"

        dest_path = (cat_dir / final_name).resolve()
        if not dest_path.is_relative_to(cat_dir.resolve()):
            raise InvalidPathError(f"Invalid asset filename '{filename}'.")

        temp_path = cat_dir / f".{final_name}.{uuid4().hex[:6]}.tmp"
        try:
            temp_path.write_bytes(image_bytes)
            os.replace(temp_path, dest_path)
        except Exception:
            if temp_path.exists():
                temp_path.unlink(missing_ok=True)
            raise

        return self.to_web_path(dest_path)

    def to_web_path(self, fs_path: str | Path) -> str:
        """Convert a filesystem path inside workspace/ into a '/workspace/...' URL path."""
        resolved = Path(fs_path).resolve()
        if not resolved.is_relative_to(self.base_dir):
            raise InvalidPathError(f"Path '{fs_path}' is outside workspace '{self.base_dir}'.")
        rel = resolved.relative_to(self.base_dir).as_posix()
        return f"/workspace/{rel}"

    def resolve_asset_path(self, web_or_fs_path: str | Path) -> Path:
        """Resolve a '/workspace/...', 'workspace/...', or local path to a verified Path on disk."""
        raw = str(web_or_fs_path).strip()
        if not raw:
            raise InvalidPathError("Empty asset path.")

        if raw.startswith("/workspace/"):
            rel = raw.removeprefix("/workspace/")
            candidate = (self.base_dir / rel).resolve()
        elif raw.startswith("workspace/"):
            rel = raw.removeprefix("workspace/")
            candidate = (self.base_dir / rel).resolve()
        else:
            direct = Path(raw).resolve()
            if direct.is_file() and direct.is_relative_to(self.base_dir):
                return direct
            candidate = (self.base_dir / raw).resolve()

        if not candidate.is_relative_to(self.base_dir):
            raise InvalidPathError(f"Asset path '{web_or_fs_path}' escapes workspace directory.")
        if not candidate.is_file():
            raise FileNotFoundError(f"Asset file not found: {candidate}")
        return candidate

    @staticmethod
    def _pick_cover_image(project: Project) -> str | None:
        """Select a representative thumbnail from exports, approved panels, or cast sheets."""
        for page in project.pages:
            if page.exported_image_path:
                return page.exported_image_path
        for panel in sorted(project.panels, key=lambda p: (p.page_number, p.panel_order)):
            if panel.approved_image_path:
                return panel.approved_image_path
            if panel.candidates:
                return panel.candidates[-1]
        for char in project.characters:
            if char.turnaround_image_path:
                return char.turnaround_image_path
        for loc in project.locations:
            if loc.reference_image_path:
                return loc.reference_image_path
        return None
