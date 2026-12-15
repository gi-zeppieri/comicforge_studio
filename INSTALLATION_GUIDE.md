# ComicForge Studio — Complete Installation & Setup Guide

This guide walks you step by step through setting up **ComicForge Studio** from scratch, starting with a Google Cloud project billed through **Vertex AI** (using Application Default Credentials so no service account JSON keys are required) and covering installation on both **Native Windows (PowerShell)** and **Linux (Ubuntu)**.

---

## Table of Contents

1. [Stage 1: Google Cloud Account, Project & Billing Setup (All Platforms)](#stage-1-google-cloud-account-project--billing-setup-all-platforms)
2. [Option A: Native Windows 10 / 11 Installation (No WSL)](#option-a-native-windows-10--11-installation-no-wsl)
3. [Option B: Native Linux (Ubuntu 22.04 / 24.04+) Installation](#option-b-native-linux-ubuntu-2204--2404-installation)
4. [First-Run Verification & Disk Usage Notes](#first-run-verification--disk-usage-notes)
5. [Troubleshooting Reference](#troubleshooting-reference)

---

## Stage 1: Google Cloud Account, Project & Billing Setup (All Platforms)

Running ComicForge Studio through **Vertex AI** (`aiplatform.googleapis.com`) allows the app to use your Google Cloud billing account or promotional credits directly and avoids AI Studio free-tier `402 Payment Required` errors.

Because modern Google Cloud organizations enforce `iam.disableServiceAccountKeyCreation` by default, this setup uses **Application Default Credentials (ADC)** via `gcloud` browser login—meaning you never need to generate or download a `.json` service account key file.

1. **Sign in to Google Cloud Console:**
   * Open [https://console.cloud.google.com](https://console.cloud.google.com) in your browser and sign in with your Google account.
2. **Create a Google Cloud Project:**
   * Click the **Project Picker** dropdown at the top-left of the page and click **New Project**.
   * Enter a **Project name** (e.g., `ComicForge Studio`).
   * Note the **Project ID** displayed below the name (e.g., `comicforge-studio`). You will use this exact ID in the terminal commands below.
   * Click **Create**, wait a few seconds, and ensure the new project is selected in the top bar.
3. **Link an Active Billing Account:**
   * Navigate to **Billing** ([https://console.cloud.google.com/billing](https://console.cloud.google.com/billing)).
   * Activate your Google Cloud Free Trial / credit balance or attach an active billing method.
   * Under **Billing → My Projects**, confirm your `comicforge-studio` project is linked to an active billing account.
4. **Confirm Account Permissions:**
   * Open **IAM & Admin → IAM** ([https://console.cloud.google.com/iam-admin/iam](https://console.cloud.google.com/iam-admin/iam)).
   * Confirm your Google account has the **Owner** role (or at minimum **Vertex AI User** + **Service Usage Admin** / **Service Usage Consumer**).

---

## Option A: Native Windows 10 / 11 Installation (No WSL)

Follow these instructions to run ComicForge Studio natively on Windows using **PowerShell**—no WSL or Linux subsystem required.

### A.1. Install Prerequisites on Windows

1. **Python 3.11 or 3.12 (64-bit):**
   * Download the Windows installer from [https://www.python.org/downloads/windows/](https://www.python.org/downloads/windows/) (Python **3.11** or **3.12** is recommended for prebuilt `onnxruntime` / `rembg` wheels on Windows).
   * **Important:** On the first installer screen, check **`☑ Add python.exe to PATH`** before clicking **Install Now**.
2. **Microsoft Visual C++ Redistributable (x64):**
   * Required by `onnxruntime` (`rembg` subject extraction). Download and install the latest x64 package if not already present: [https://aka.ms/vs/17/release/vc_redist.x64.exe](https://aka.ms/vs/17/release/vc_redist.x64.exe).
3. **Google Cloud CLI (`gcloud`) for Windows:**
   * Download and run the official **Google Cloud SDK Installer** for Windows: [https://dl.google.com/dl/cloudsdk/channels/rapid/GoogleCloudSDKInstaller.exe](https://dl.google.com/dl/cloudsdk/channels/rapid/GoogleCloudSDKInstaller.exe).
   * Keep the default options selected and finish the installation.
   * Close and reopen **PowerShell** so `python` and `gcloud` are available in your `PATH`.

*(Optional tip: If PowerShell blocks local virtual environment activation scripts, run `Set-ExecutionPolicy -ExecutionPolicy RemoteSigned -Scope CurrentUser` once in PowerShell.)*

### A.2. Authenticate `gcloud` & Enable Vertex AI (PowerShell)

Open **PowerShell** and run the following commands (replace `comicforge-studio` if your Project ID is different):

```powershell
# 1. Log in to the gcloud CLI (opens your default Windows browser)
gcloud auth login

# 2. Set your active Google Cloud project and enable the Vertex AI API
gcloud config set project comicforge-studio
gcloud services enable aiplatform.googleapis.com --project=comicforge-studio

# 3. Log in for Application Default Credentials (used by Python google-genai)
gcloud auth application-default login
gcloud auth application-default set-quota-project comicforge-studio
```

> On native Windows, ADC credentials are automatically stored at `%APPDATA%\gcloud\application_default_credentials.json`.

### A.3. Set Up the Project, Virtual Environment & Python Packages

1. Open **PowerShell** and navigate to your ComicForge Studio folder (for example, `C:\Users\<YourUsername>\comicforge_studio`):
   ```powershell
   cd C:\Users\$env:USERNAME\comicforge_studio
   ```
2. If you have update archives (such as `comicforge_vertex_ai_support.zip` or `comicforge_step6_gutter_fix.zip`) in that folder, extract them directly with PowerShell:
   ```powershell
   if (Test-Path .\comicforge_vertex_ai_support.zip) { Expand-Archive -Path .\comicforge_vertex_ai_support.zip -DestinationPath . -Force }
   if (Test-Path .\comicforge_step6_gutter_fix.zip)   { Expand-Archive -Path .\comicforge_step6_gutter_fix.zip -DestinationPath . -Force }
   ```
3. Create and activate a Python virtual environment:
   ```powershell
   python -m venv .venv
   .\.venv\Scripts\Activate.ps1
   python -m pip install --upgrade pip setuptools wheel
   ```
4. Install all required Python dependencies:
   ```powershell
   if (Test-Path .\requirements.txt) { pip install -r .\requirements.txt }

   pip install `
     fastapi "uvicorn[standard]" pydantic python-multipart aiofiles httpx `
     google-genai google-auth Pillow "rembg[cpu]" onnxruntime
   ```

### A.4. Create Reusable Windows Launch Scripts (`start_studio.ps1` & `start_studio.bat`)

Run this snippet once in PowerShell inside your `comicforge_studio` folder to create both a PowerShell launcher (`start_studio.ps1`) and a double-clickable Command Prompt launcher (`start_studio.bat`):

```powershell
@'
$ErrorActionPreference = "Stop"
Set-Location $PSScriptRoot

& "$PSScriptRoot\.venv\Scripts\Activate.ps1"

Remove-Item Env:GEMINI_API_KEY -ErrorAction SilentlyContinue
Remove-Item Env:GOOGLE_API_KEY -ErrorAction SilentlyContinue
Remove-Item Env:GOOGLE_APPLICATION_CREDENTIALS -ErrorAction SilentlyContinue

$env:GOOGLE_GENAI_USE_VERTEXAI = "true"
$env:GOOGLE_CLOUD_PROJECT = "comicforge-studio"
$env:GOOGLE_CLOUD_LOCATION = "global"

uvicorn main:app --host 127.0.0.1 --port 8000 --reload
'@ | Set-Content -Path .\start_studio.ps1 -Encoding UTF8

@'
@echo off
cd /d "%~dp0"
call ".venv\Scripts\activate.bat"
set GEMINI_API_KEY=
set GOOGLE_API_KEY=
set GOOGLE_APPLICATION_CREDENTIALS=
set GOOGLE_GENAI_USE_VERTEXAI=true
set GOOGLE_CLOUD_PROJECT=comicforge-studio
set GOOGLE_CLOUD_LOCATION=global
uvicorn main:app --host 127.0.0.1 --port 8000 --reload
pause
'@ | Set-Content -Path .\start_studio.bat -Encoding ASCII
```

To launch ComicForge Studio on Windows at any time:
* **From PowerShell:** `.\start_studio.ps1`
* **From File Explorer:** Double-click `start_studio.bat`

---

## Option B: Native Linux (Ubuntu 22.04 / 24.04+) Installation

Follow these instructions on a native Ubuntu desktop or server installation.

### B.1. Install System Packages

Open a terminal and install Python, virtual environment tools, archive utilities, and the shared graphics libraries required by `Pillow` and `onnxruntime`:

```bash
sudo apt update && sudo apt install -y \
  python3 python3-venv python3-pip python3-dev \
  curl unzip build-essential libgl1 libglib2.0-0 \
  apt-transport-https ca-certificates gnupg
```

### B.2. Install the Google Cloud CLI (`gcloud`) on Ubuntu

Install `gcloud` via Google's official `apt` repository so it stays updated alongside Ubuntu system packages:

```bash
curl -fsSL https://packages.cloud.google.com/apt/doc/apt-key.gpg \
  | sudo gpg --dearmor -o /usr/share/keyrings/cloud.google.gpg

echo "deb [signed-by=/usr/share/keyrings/cloud.google.gpg] https://packages.cloud.google.com/apt cloud-sdk main" \
  | sudo tee /etc/apt/sources.list.d/google-cloud-sdk.list

sudo apt update && sudo apt install -y google-cloud-cli
```

*(Alternative user-local install without `apt`: `curl -sSL https://sdk.cloud.google.com | bash && exec -l $SHELL`.)*

### B.3. Authenticate `gcloud` & Enable Vertex AI

Run the following commands (replace `comicforge-studio` if your Project ID differs):

```bash
# 1. Log in to the gcloud CLI
gcloud auth login

# 2. Set your active Google Cloud project and enable the Vertex AI API
gcloud config set project comicforge-studio
gcloud services enable aiplatform.googleapis.com --project=comicforge-studio

# 3. Configure Application Default Credentials (used by Python google-genai)
gcloud auth application-default login
gcloud auth application-default set-quota-project comicforge-studio
```

> **Headless / SSH tip:** If you are installing on a headless Ubuntu machine without a local desktop browser, add `--no-launch-browser` to both `login` commands, open the printed URL on any machine with a browser, and paste the verification token back into your terminal.
>
> On Linux, ADC credentials are stored at `~/.config/gcloud/application_default_credentials.json`.

### B.4. Set Up the Project, Virtual Environment & Python Packages

1. Move into your ComicForge Studio directory (for example, `~/comicforge_studio`) and extract any patch archives if present:
   ```bash
   cd ~/comicforge_studio
   [ -f comicforge_vertex_ai_support.zip ] && unzip -o comicforge_vertex_ai_support.zip
   [ -f comicforge_step6_gutter_fix.zip ]   && unzip -o comicforge_step6_gutter_fix.zip
   ```
2. Create and activate a Python virtual environment:
   ```bash
   python3 -m venv .venv
   source .venv/bin/activate
   pip install --upgrade pip setuptools wheel
   ```
3. Install all required Python dependencies:
   ```bash
   [ -f requirements.txt ] && pip install -r requirements.txt

   pip install \
     fastapi "uvicorn[standard]" pydantic python-multipart aiofiles httpx \
     google-genai google-auth Pillow "rembg[cpu]" onnxruntime
   ```

### B.5. Create a Reusable Linux Launch Script (`start_studio.sh`)

```bash
cat << 'EOF' > start_studio.sh
#!/usr/bin/env bash
set -e
cd "$(dirname "$0")"
source .venv/bin/activate

unset GEMINI_API_KEY GOOGLE_API_KEY GOOGLE_APPLICATION_CREDENTIALS

export GOOGLE_GENAI_USE_VERTEXAI="true"
export GOOGLE_CLOUD_PROJECT="comicforge-studio"
export GOOGLE_CLOUD_LOCATION="global"

uvicorn main:app --host 127.0.0.1 --port 8000 --reload
EOF

chmod +x start_studio.sh
```

Start the server at any time with:

```bash
./start_studio.sh
```

---

## First-Run Verification & Disk Usage Notes

1. **Open the Studio UI:**
   * Launch Chrome or Edge and visit **`http://127.0.0.1:8000`**.
   * Press **`Ctrl+Shift+R`** to ensure fresh JavaScript assets are loaded.
   * Confirm the status badge in the top-right corner reads **`API Ready • gemini-3.1-flash-image`**.
2. **`rembg` Model Cache (`1.02 GB` One-Time Download):**
   * The first time you click **`✂ Extract Transparent Subject Layer`** in Phase 3 (**Panel Studio**), `rembg` automatically downloads `bria-rmbg-2.0.onnx` (**1.02 GB**) so background removal runs locally on your CPU.
   * **Cache location on Windows:** `C:\Users\<YourUsername>\.rembg\models\bria-rmbg\bria-rmbg.onnx` (or `%USERPROFILE%\.u2net` / `%USERPROFILE%\.rembg`)
   * **Cache location on Ubuntu:** `~/.rembg/models/bria-rmbg/bria-rmbg.onnx`
   * It is **not** automatically deleted after each cutout so subsequent cutouts finish instantaneously. If you want to free that 1.02 GB later, delete the `.rembg` directory (`Remove-Item -Recurse -Force "$env:USERPROFILE\.rembg"` on Windows PowerShell, or `rm -rf ~/.rembg` on Ubuntu).

---

## Troubleshooting Reference

| Error / Symptom | Likely Cause | Resolution |
| :--- | :--- | :--- |
| **`402 Payment Required`** | `GEMINI_API_KEY` or `GOOGLE_API_KEY` is still set in your shell/system environment, routing requests to AI Studio instead of Vertex AI. | Start the server using `start_studio.ps1` / `start_studio.bat` (Windows) or `./start_studio.sh` (Ubuntu), which explicitly clears those variables. |
| **`429 RESOURCE_EXHAUSTED`** | Burst Requests-Per-Minute (RPM) or shared pay-as-you-go capacity limit reached when batch-rendering many pages at once. | Keep `GOOGLE_CLOUD_LOCATION="global"`, wait ~60 seconds for the rate window to reset, and render **1–2 pages at a time** rather than 6+ pages simultaneously. |
| **`DefaultCredentialsError` / Auth expired** | Application Default Credentials were not initialized or the token expired. | Re-run `gcloud auth application-default login` followed by `gcloud auth application-default set-quota-project comicforge-studio`. |
| **`DLL load failed while importing onnxruntime` (Windows)** | Missing Visual C++ runtime or unsupported Python build (e.g., 32-bit Python or pre-release Python). | Install the [x64 Microsoft Visual C++ Redistributable](https://aka.ms/vs/17/release/vc_redist.x64.exe) and verify you are using 64-bit Python 3.11 or 3.12. |
| **Updated JS changes don't appear in browser** | Browser cached previous `static/*.js` scripts. | Perform a hard refresh in Chrome/Edge with **`Ctrl+Shift+R`**. |