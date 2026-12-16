#!/usr/bin/env bash
set -e
cd "$(dirname "$0")"
source .venv/bin/activate

unset GEMINI_API_KEY GOOGLE_API_KEY GOOGLE_APPLICATION_CREDENTIALS

export GOOGLE_GENAI_USE_VERTEXAI="true"
export GOOGLE_CLOUD_PROJECT="comicforge-studio"
export GOOGLE_CLOUD_LOCATION="global"

uvicorn main:app --host 0.0.0.0 --port 8080 --reload
