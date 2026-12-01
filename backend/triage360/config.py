"""Settings, read from environment variables with safe defaults.

`LLM_PROVIDER` is the one switch for the language model:
  ollama    -> local model through Ollama (default; no data leaves the machine)
  anthropic -> Claude API (only once the instructor has approved an external model)
  off       -> no model; rules only, everything goes to the manual queue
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
RESULTS_DIR = REPO_DIR / "results"
DOCS_DIR = REPO_DIR / "docs"
FRONTEND_DIST = REPO_DIR / "frontend" / "dist"

PROVIDERS = ("ollama", "anthropic", "off")


@dataclass
class Settings:
    llm_provider: str = field(default_factory=lambda: os.getenv("LLM_PROVIDER", "ollama"))
    ollama_url: str = field(default_factory=lambda: os.getenv("OLLAMA_URL", "http://127.0.0.1:11434"))
    ollama_model: str = field(default_factory=lambda: os.getenv("OLLAMA_MODEL", "qwen3:8b"))
    # Thinking makes the local model much better at judging help-desk tickets, at ~5x the latency.
    ollama_think: bool = field(default_factory=lambda: os.getenv("OLLAMA_THINK", "1") == "1")
    embed_model: str = field(default_factory=lambda: os.getenv("EMBED_MODEL", "nomic-embed-text"))
    anthropic_model: str = field(default_factory=lambda: os.getenv("ANTHROPIC_MODEL", "claude-sonnet-5-5"))
    llm_timeout_s: float = field(default_factory=lambda: float(os.getenv("LLM_TIMEOUT_S", "180")))
    db_path: Path = field(
        default_factory=lambda: Path(os.getenv("DB_PATH", str(BACKEND_DIR / "var" / "triage360.sqlite3")))
    )

    def __post_init__(self) -> None:
        if self.llm_provider not in PROVIDERS:
            raise ValueError(f"LLM_PROVIDER must be one of {PROVIDERS}, got {self.llm_provider!r}")

    @property
    def model_name(self) -> str | None:
        return {"ollama": self.ollama_model, "anthropic": self.anthropic_model}.get(self.llm_provider)


settings = Settings()
