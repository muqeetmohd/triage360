"""Speech-to-text for live help-desk calls (Week 12: real-time input).

Whisper runs locally through faster-whisper, so call audio never leaves the machine, and it is
never written to disk: each chunk is transcribed in memory and dropped. Optional dependency:
`uv sync --extra live`. Without it, live calls still work with typed lines (the fallback).
"""

from __future__ import annotations

import threading
import time
from typing import Any

import numpy as np

from ..config import settings
from ..org import load_org

# Whisper sometimes "hears" these in near-silence; they are never real call content.
_HALLUCINATIONS = {"you", "thank you.", "thanks for watching!", "thank you for watching.", "bye.", "."}


class STTUnavailable(RuntimeError):
    pass


_model: Any = None
_lock = threading.Lock()


def installed() -> bool:
    try:
        import faster_whisper  # noqa: F401
    except ImportError:
        return False
    return True


def loaded() -> bool:
    return _model is not None


def _load() -> Any:
    global _model
    if _model is None:
        try:
            from faster_whisper import WhisperModel
        except ImportError as e:
            raise STTUnavailable("speech-to-text is not installed: run `uv sync --extra live`") from e
        _model = WhisperModel(settings.whisper_model, device="cpu", compute_type="int8")
    return _model


def vocabulary() -> str:
    """A short prompt that biases Whisper towards the words this help desk actually hears."""
    names = ", ".join(e.name for e in load_org().employees.values())
    return (
        "Northwind Logistics IT help desk phone call. MFA, authenticator app, callback, "
        f"new phone, invoice portal, Finance, password reset. Staff: {names}."
    )


def transcribe(pcm16: bytes, sample_rate: int = 16000) -> tuple[str, float]:
    """16-bit mono PCM in, text and milliseconds taken out."""
    audio = np.frombuffer(pcm16, dtype=np.int16).astype(np.float32) / 32768.0
    if sample_rate != 16000 and audio.size:
        n = int(audio.size * 16000 / sample_rate)
        audio = np.interp(np.linspace(0, audio.size - 1, n), np.arange(audio.size), audio).astype(np.float32)
    t0 = time.perf_counter()
    with _lock:
        model = _load()
        segments, _ = model.transcribe(
            audio,
            language="en",
            beam_size=3,
            vad_filter=True,
            initial_prompt=vocabulary(),
            condition_on_previous_text=False,
        )
        text = " ".join(s.text.strip() for s in segments).strip()
    if text.lower() in _HALLUCINATIONS:
        text = ""
    return text, round((time.perf_counter() - t0) * 1000, 1)


def warm_up() -> float:
    """Load the model and run it once, so the first real sentence is not slow. Returns seconds."""
    t0 = time.perf_counter()
    transcribe(np.zeros(8000, dtype=np.int16).tobytes())
    return round(time.perf_counter() - t0, 2)
