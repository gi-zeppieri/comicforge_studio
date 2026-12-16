

https://github.com/user-attachments/assets/ac119960-b67a-4986-ab5c-f3b1cdc713f5

<div align="center">

# ComicForge Studio

[![100% Free & Self-Hosted](https://img.shields.io/badge/100%25_Free_%26_Self--Hosted-f59e0b?style=for-the-badge&logoColor=09090b)](#transparency--cost)
[![License: MIT](https://img.shields.io/badge/License-MIT-emerald?style=for-the-badge)](LICENSE)
[![Python 3.10+](https://img.shields.io/badge/Python-3.10%2B-3776AB?style=for-the-badge&logo=python&logoColor=white)](INSTALLATION_GUIDE.md)
[![FastAPI](https://img.shields.io/badge/FastAPI-009688?style=for-the-badge&logo=fastapi&logoColor=white)](INSTALLATION_GUIDE.md)
[![Google Cloud Vertex AI](https://img.shields.io/badge/Vertex_AI-Gemini_Flash_%26_Carbon-4285F4?style=for-the-badge&logo=googlecloud&logoColor=white)](INSTALLATION_GUIDE.md)

**A free, local AI comic production studio with locked character turnarounds, multi-reference panel continuity, interactive speech bubble lettering, and 300 DPI PDF/CBZ export.**

[**Installation Guide →**](INSTALLATION_GUIDE.md) &nbsp;&bull;&nbsp; [**End-to-End Tutorial →**](TUTORIAL_WALKTHROUGH.md) &nbsp;&bull;&nbsp; [**4-Phase Workflow ↓**](#the-4-phase-production-pipeline)

</div>

---

<!-- HERO VISUAL & DEMO VIDEO -->
<!-- Tip: To embed an auto-playing MP4 video on GitHub, edit README.md in the GitHub web editor and drag-and-drop your .mp4 directly below! -->
<div align="center">
  <img src="docs/assets/hero_pages.png" alt="ComicForge Studio — Chrome Couriers Issue #1 Showcase" width="100%" />
</div>

> ### Transparency & Cost
> **ComicForge Studio is 100% free and open-source.** There are no subscriptions, paywalls, watermarks, or telemetry. You run it locally on your own machine (Windows, WSL2, or Linux) and connect your own Google Cloud Vertex AI account *(works seamlessly with Google Cloud Free Trial promotional credits)*—plus full **Local-Only (Offline) Mode** for editing saved projects, layouts, speech bubbles, local `rembg` cutouts, and 300 DPI exports without an internet connection.

---

## Why ComicForge Studio?

Most AI image tools generate cool single illustrations—but fall apart the moment you try to make an actual multi-page comic book. Characters change faces and outfits every panel, baked-in AI text looks garbled, and loose PNGs aren't print-ready.

**ComicForge Studio solves the full comic book pipeline end to end:**
- **Locked Character "Soul IDs":** Generate 4-view turnaround sheets (front, 3/4, profile, back) and 6-expression sheets once, lock them, and condition every panel on those exact visual references.
- **Zero Garbled AI Text:** Panels are rendered strictly without text artifacts; crisp vector speech ovals, thought clouds, narration boxes, and jagged shout bursts are layered interactively on a live page canvas.
- **Surgical Fixes & Layer Cutouts:** Brush-mask inpaint specific details (hands, expressions, props) without touching unmasked pixels, or extract transparent `_fg.png` subject cutouts locally via `rembg` (`bria-rmbg-2.0`).
- **True Print & Digital Publishing:** Composite full $2480 \times 3508\text{ px}$ (**300 DPI**) multi-page `.pdf` issues and `.cbz` comic reader archives (complete with `ComicInfo.xml`).
- **Works Offline:** Tweak saved projects, adjust panel pan/zoom and gutters, refine dialogue and bubble tails, and export 300 DPI issues even with zero cloud connectivity.

---

## The 4-Phase Production Pipeline

<div align="center">
  <img src="docs/assets/consistency_proof.png" alt="4-View Soul ID Turnaround to Multi-Panel Continuity" width="100%" />
</div>

### 1. Cast & World Locking *(Tab 1)*
Establish your issue's **Global Style Anchor** (presets for *Cyberpunk Noir*, *Seinen Manga*, *Ligne Claire*, *Modern Graphic Novel*, and *Indie Watercolor*—or custom rules), generate and lock 4-view Character Turnaround **"Soul ID"** sheets, and build recurring 16:9 **Location Reference** plates.

### 2. Script Breakdown & Reference Routing *(Tab 2)*
Write prose or formatted comic scripts and parse them into structured 3–6 panel pages. The **Reference Router** automatically tags each panel with the exact locked Character IDs, Location IDs, camera angles, staging-only visual prompts, and extracted dialogue/thought/narration lines. Drag-and-drop panels to re-index continuity links automatically.

### 3. Multi-Reference Panel Studio, Visual QA & Inpainting *(Tab 3)*
Render 1–4 parallel variations per panel using a 4-tier **Priority Reference Stack**:
1. Locked Character Soul ID Turnaround Sheets
2. Locked Location Reference Sheet
3. Global Style Anchor Frame
4. Chained Previous Approved Panel *(for scene-to-scene continuity)*

Run automated **Visual QA** to flag character/costume drift with **1-Click Auto-Fix**, open the full-screen **Brush Mask Inpaint Studio** for targeted edits, or extract transparent foreground/background layers with `rembg`.

### 4. Interactive Page Layout, Lettering & 300 DPI Export *(Tab 4)*
Assemble pages using classic `2x2`, `3x2`, asymmetric manga, vertical webtoon, or splash templates. Frame each slot with live pan/zoom, gutter, and ink-border sliders. Drag and resize **Speech Ovals**, **Thought Clouds**, auto-fitted **Narration Boxes**, and **Shout Bursts** with 360-degree aimable pointers—then export crisp **300 DPI PDF & CBZ** files in one click.

---

## Quick Start & Documentation

| Guide | What's Inside |
| :--- | :--- |
| **[`INSTALLATION_GUIDE.md`](INSTALLATION_GUIDE.md)** | Complete step-by-step setup from creating your Google Cloud project & browser-based `gcloud` ADC login (no service account JSON keys needed) to installing dependencies on **Native Windows (PowerShell)**, **WSL2**, and **Ubuntu Linux**. |
| **[`TUTORIAL_WALKTHROUGH.md`](TUTORIAL_WALKTHROUGH.md)** | Hands-on, copy-pasteable 4-phase walkthrough building a complete 2-page issue (*Chrome Couriers: Issue #1*) from blank workspace to exported 300 DPI `.pdf` and `.cbz`. |

### Launch in 3 Steps *(After Completing [`INSTALLATION_GUIDE.md`](INSTALLATION_GUIDE.md))*

1. **Activate & Start the Studio Server:**
   - **Linux / WSL2:**
     ```bash
     ./start_studio.sh
     ```
   - **Windows (PowerShell):**
     ```powershell
     .\start_studio.ps1
     ```
     *(Or double-click `start_studio.bat` in File Explorer.)*

2. **Open the Studio UI:**
   Visit **`http://127.0.0.1:8000`** in Chrome or Edge and verify the top-right status badge reads **`API Ready • gemini-3.1-flash-image`** *(or click the badge anytime to toggle **Local-Only Offline Mode**)*.

3. **Build Your First Issue:**
   Follow **[`TUTORIAL_WALKTHROUGH.md`](TUTORIAL_WALKTHROUGH.md)** to test character locking, script parsing, continuity chaining, inpainting, lettering, and 300 DPI export.

---

## Tech Stack

- **Backend:** Python 3.10+, FastAPI, Uvicorn, Pydantic
- **Multimodal AI:** `google-genai` SDK via Google Cloud Vertex AI (`gemini-3.1-flash-image` & `gemini-4-carbon`) using Application Default Credentials (ADC)
- **Local Vision & Compositing:** `rembg` (`bria-rmbg-2.0` ONNX) for offline transparent cutouts + `Pillow` for masked feather-compositing and 300 DPI vector-clean page rendering
- **Frontend:** Zero-build dark-mode HTML5 / Tailwind / SVG / Canvas Studio UI (instant reload, zero Node/npm build step required)

---

## License

Released under the **[MIT License](LICENSE)** — free for personal, indie, and commercial comic creators. If you build an issue with ComicForge Studio or find it useful, drop a ⭐ on the repo to help other creators discover it!
