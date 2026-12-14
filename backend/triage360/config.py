"""Settings, read from environment variables with safe defaults.

`LLM_PROVIDER` is the one switch for the language model:
  ollama    -> local model through Ollama (default; no data leaves the machine)
  anthropic -> Claude API (approved by the instructor); needs ANTHROPIC_API_KEY
  gemini    -> Google Gemini API; needs GEMINI_API_KEY
  off       -> no model; rules only, everything goes to the manual queue
  recorded  -> replays the model's answers saved in an evaluation run (demo fallback, no model needed)
"""

from __future__ import annotations

import os
from dataclasses import dataclass, field
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parent.parent
REPO_DIR = BACKEND_DIR.parent
DATA_DIR = REPO_DIR / "data"
SEED_DIR = DATA_DIR / "seed"
TESTSET_DIR = DATA_DIR / "testset"
POLICY_DIR = DATA_DIR / "policy"
RESULTS_DIR = REPO_DIR / "results"
DOCS_DIR = REPO_DIR / "docs"
FRONTEND_DIST = REPO_DIR / "frontend" / "dist"

PROVIDERS = ("ollama", "anthropic", "gemini", "off", "recorded")


@dataclass
class Settings:
    llm_provider: str = field(default_factory=lambda: os.getenv("LLM_PROVIDER", "ollama"))
    ollama_url: str = field(default_factory=lambda: os.getenv("OLLAMA_URL", "http://127.0.0.1:11434"))
    ollama_model: str = field(default_factory=lambda: os.getenv("OLLAMA_MODEL", "qwen3:8b"))
    # Thinking makes the local model much better at judging help-desk tickets, at ~5x the latency.
    ollama_think: bool = field(default_factory=lambda: os.getenv("OLLAMA_THINK", "1") == "1")
    embed_model: str = field(default_factory=lambda: os.getenv("EMBED_MODEL", "nomic-embed-text"))
    anthropic_model: str = field(default_factory=lambda: os.getenv("ANTHROPIC_MODEL", "claude-opus-5-5"))
    # how hard Claude thinks: low | medium | high (Opus 5.5 defaults to medium; triage is short, so medium is plenty)
    anthropic_effort: str = field(default_factory=lambda: os.getenv("ANTHROPIC_EFFORT", "medium"))
    # recorded mode: which evaluation run to replay, and a delay so the UI still shows "model reading"
    recorded_results: str = field(default_factory=lambda: os.getenv("RECORDED_RESULTS", "results/v1.json"))
    recorded_delay_s: float = field(default_factory=lambda: float(os.getenv("RECORDED_DELAY_S", "2")))
    # story-link embeddings use a small local model; EMBEDDINGS=0 turns them off (exact-indicator links only)
    embeddings: bool = field(default_factory=lambda: os.getenv("EMBEDDINGS", "1") == "1")
    # live calls: local Whisper model for speech-to-text (base.en ~150 MB; small.en is more accurate, slower)
    whisper_model: str = field(default_factory=lambda: os.getenv("WHISPER_MODEL", "base.en"))
    # names masked before the AI model: a small multilingual NER model (ONNX) from Hugging Face; "off" disables
    pii_model: str = field(
        default_factory=lambda: os.getenv("PII_MODEL", "Xenova/distilbert-base-multilingual-cased-ner-hrl")
    )
    gemini_api_key: str = field(default_factory=lambda: os.getenv("GEMINI_API_KEY", ""))
    gemini_model: str = field(default_factory=lambda: os.getenv("GEMINI_MODEL", "gemini-3.5-flash-lite"))
    # per-call wait before giving up on one Gemini model (it is fast: a hang means move on)
    gemini_timeout_s: float = field(default_factory=lambda: float(os.getenv("GEMINI_TIMEOUT_S", "12")))
    # tried in order when the main model is busy or rate-limited
    gemini_fallback_models: list[str] = field(
        default_factory=lambda: os.getenv("GEMINI_FALLBACK_MODELS", "gemini-3.1-flash-lite,gemini-3.5-flash").split(",")
    )
    # what the UI calls the model; the exact model version is still recorded in every assessment and the audit log
    model_label: str = field(default_factory=lambda: os.getenv("MODEL_LABEL", "Triage360 AI"))
    llm_timeout_s: float = field(default_factory=lambda: float(os.getenv("LLM_TIMEOUT_S", "180")))
    db_path: Path = field(
        default_factory=lambda: Path(os.getenv("DB_PATH", str(BACKEND_DIR / "var" / "triage360.sqlite3")))
    )

    def __post_init__(self) -> None:
        if self.llm_provider not in PROVIDERS:
            raise ValueError(f"LLM_PROVIDER must be one of {PROVIDERS}, got {self.llm_provider!r}")

    @property
    def model_name(self) -> str | None:
        return {
            "ollama": self.ollama_model,
            "anthropic": self.anthropic_model,
            "gemini": self.gemini_model,
            "recorded": f"recorded output ({Path(self.recorded_results).stem})",
        }.get(self.llm_provider)


settings = Settings()
