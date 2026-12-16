# ComicForge Studio

**ComicForge Studio** is a local comic production web application built with **FastAPI**, **Google Cloud Vertex AI** (`gemini-3.1-flash-image`), **Pillow**, and **`rembg`** (`bria-rmbg-2.0`) for multi-reference character and location consistency, visual QA and masked inpainting, interactive page assembly, and **300 DPI PDF / CBZ** export.

## Key Features

- **Phase 1 — Cast & World Locking:** Initialize issues, lock a global style anchor, generate 4-view character turnaround sheets ("Soul IDs"), and lock recurring 16:9 location references.
- **Phase 2 — Script Breakdown & Reference Routing:** Parse scripts into multi-page storyboards with strict routing to locked characters and locations plus extracted speech, thought, and narration callouts.
- **Phase 3 — Panel Studio, Visual QA & Inpainting:** Generate multi-reference panel variations, chain previous-panel continuity, run visual QA and auto-fixes, brush-inpaint specific regions, and extract transparent foreground/background layers via `rembg`.
- **Phase 4 — Page Layout & 300 DPI Export:** Arrange page templates, adjust panel zoom/pan, gutters, and borders, style speech bubbles, thought clouds, narration boxes, and shout bursts with aimable pointers, and export print-ready `.pdf` and `.cbz` archives (`2480 x 3508 px`).

## Documentation

- **[INSTALL.md](INSTALLATION_GUIDE.md):** Step-by-step setup for Google Cloud / Vertex AI authentication (`gcloud` ADC) and local installation on native Windows (PowerShell), WSL2, and Ubuntu Linux.
- **[TUTORIAL.md](TUTORIAL_WALKTHROUGH.md):** End-to-end 4-phase walkthrough using the *Chrome Couriers: Issue #1* test project.

## Quick Start

1. Follow **[INSTALL.md](INSTALLATION_GUIDE.md)** to configure your billed Google Cloud project (`comicforge-studio`), authenticate Application Default Credentials, and install Python dependencies into `.venv`.
2. Start the server from your project root:
   ```bash
   ./start_studio.sh