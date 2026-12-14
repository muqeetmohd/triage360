"""Second masking pass, for the AI model only: a small named-entity model finds people's names.

The pattern-based redaction (redact.py) runs first, on everything, and hides secrets and employees'
phone numbers. This pass runs only on the text we send to the AI model, so names and work emails
never reach it. The rules, indicators, attack linking and the live help-desk warning never see this
pass, so it cannot change a warning or break a link, and it adds no delay to the live path.

The model is a multilingual DistilBERT fine-tuned for named entities (people, organisations,
places), published on Hugging Face as an ONNX file; it runs on this machine with onnxruntime.
Only PER (people) is masked: company and product names are clues the AI needs.
"""

from __future__ import annotations

import json
import logging
import re
import threading
from functools import lru_cache
from typing import Any

import numpy as np

from ..config import settings
from ..org import load_org

log = logging.getLogger(__name__)

_INTERNAL_EMAIL = re.compile(r"\b[\w.+-]+@northwindlogistics\.com\b", re.IGNORECASE)
_MAX_TOKENS = 500  # per window; long texts are masked window by window
_MIN_PROB = 0.6

_lock = threading.Lock()
_model: Any = None
_status = "off" if settings.pii_model == "off" else "not loaded"


class _NameFinder:
    def __init__(self, repo: str) -> None:
        import onnxruntime as ort
        from huggingface_hub import hf_hub_download
        from tokenizers import Tokenizer

        self.tok = Tokenizer.from_file(hf_hub_download(repo, "tokenizer.json"))
        with open(hf_hub_download(repo, "config.json")) as f:
            id2label = json.load(f)["id2label"]
        self.labels = [id2label[str(i)] for i in range(len(id2label))]
        onnx_file = hf_hub_download(repo, "onnx/model_quantized.onnx")
        self.sess = ort.InferenceSession(onnx_file, providers=["CPUExecutionProvider"])
        self.inputs = {i.name for i in self.sess.get_inputs()}
        self.cls = self.tok.token_to_id("[CLS]")
        self.sep = self.tok.token_to_id("[SEP]")

    def people(self, text: str) -> list[tuple[int, int]]:
        """Character spans of people's names."""
        enc = self.tok.encode(text, add_special_tokens=False)
        spans: list[tuple[int, int]] = []
        for start in range(0, len(enc.ids), _MAX_TOKENS):
            ids = [self.cls, *enc.ids[start : start + _MAX_TOKENS], self.sep]
            offsets = enc.offsets[start : start + _MAX_TOKENS]
            feed = {
                "input_ids": np.array([ids], dtype=np.int64),
                "attention_mask": np.ones((1, len(ids)), dtype=np.int64),
            }
            if "token_type_ids" in self.inputs:
                feed["token_type_ids"] = np.zeros((1, len(ids)), dtype=np.int64)
            logits = self.sess.run(None, feed)[0][0][1:-1]
            probs = np.exp(logits - logits.max(-1, keepdims=True))
            probs /= probs.sum(-1, keepdims=True)
            for (a, b), p in zip(offsets, probs, strict=True):
                k = int(p.argmax())
                if self.labels[k].endswith("PER") and p[k] >= _MIN_PROB:
                    if spans and a - spans[-1][1] <= 1:  # word pieces and first + last name join up
                        spans[-1] = (spans[-1][0], b)
                    else:
                        spans.append((a, b))
        # a name the model only half-caught still masks the whole word
        out = []
        for a, b in spans:
            while a > 0 and (text[a - 1].isalnum() or text[a - 1] in "'-"):
                a -= 1
            while b < len(text) and (text[b].isalnum() or text[b] in "'-"):
                b += 1
            out.append((a, b))
        return out


def warm_up() -> None:
    """Load the model (downloaded once, then cached). Safe to call from a background thread."""
    global _model, _status
    if settings.pii_model == "off":
        return
    with _lock:
        if _model is not None:
            return
        _status = "loading"
        try:
            _model = _NameFinder(settings.pii_model)
            _status = "on"
        except Exception as e:  # no network on first run, or the runtime is missing
            _status = "unavailable"
            log.warning("PII model unavailable, names will not be masked for the AI model: %s", e)


def status() -> str:
    return _status


def active() -> bool:
    return _model is not None


@lru_cache(maxsize=1)
def _directory_names() -> re.Pattern[str] | None:
    """Employees' first and last names from the company directory: always masked, even where the
    model is unsure (a bare "Hi Priya," at the start of an email)."""
    parts = {p for e in load_org().employees.values() for p in e.name.split() if len(p) > 2}
    if not parts:
        return None
    return re.compile(r"\b(?:" + "|".join(sorted(map(re.escape, parts), key=len, reverse=True)) + r")\b")


@lru_cache(maxsize=1024)
def mask(text: str) -> str:
    """The text with employees' work emails and people's names masked, for the AI model."""
    text = _INTERNAL_EMAIL.sub("[EMPLOYEE-EMAIL]", text)
    if _model is None or not text.strip():
        return text
    for a, b in reversed(_model.people(text)):
        text = text[:a] + "[NAME]" + text[b:]
    names = _directory_names()
    if names is not None:
        text = names.sub("[NAME]", text)
    return re.sub(r"\[NAME\](?:\s+\[NAME\])+", "[NAME]", text)
