"""Generate the demo's voice clips with ElevenLabs (run once; the WAVs are committed).

    ELEVENLABS_API_KEY=... uv run --directory backend python ../scripts/gen_audio.py

All voices are ElevenLabs' standard (premade) voices; every speaker is a fictional character.
Callers get a phone-line filter (300-3400 Hz) so they sound like they are on a call. The ring is
synthesised (US ring tone), so it costs nothing. Backup-call clips are 16 kHz mono, the format
the live speech-to-text takes, so the backup call goes through exactly the same path as a live one.
"""

from __future__ import annotations

import os
import sys
import wave
from pathlib import Path

import httpx
import numpy as np

OUT = Path(__file__).resolve().parent.parent / "frontend" / "public" / "audio"
API = "https://api.elevenlabs.io/v1/text-to-speech/{voice}?output_format=pcm_{rate}"
MODEL = "eleven_multilingual_v2"

SARAH = "EXAVITQu4vr4xnSDxMaL"  # the attacker pretending to be Priya
ERIC = "cjVigY5qzO86Huf0OWal"  # Marcus, reporting the call he got
CHRIS = "iP95p4xoKVk53GoZ742B"  # the help-desk agent in the intro

CLIPS = [
    # (file, voice, rate, phone filter, text)
    (
        "intro_priya.wav",
        SARAH,
        24000,
        True,
        "Hi, it's Priya from Finance. I lost my phone at the airport, so please move my MFA to my new number. "
        "I can't do a callback, I need it before five.",
    ),
    ("intro_helpdesk.wav", CHRIS, 24000, False, "Sure, no problem. Done!"),
    (
        "marcus_call.wav",
        ERIC,
        24000,
        True,
        "Hi, it's Marcus in Finance. Someone just called me claiming to be from IT. He said my account was "
        "flagged during the invoice portal migration, and asked me to read back the MFA code on my phone. "
        "I didn't. I hung up.",
    ),
    ("backup_1.wav", SARAH, 16000, True, "Hi, this is Priya Shah from Finance."),
    ("backup_2.wav", SARAH, 16000, True, "I lost my phone at the airport, so I need you to move my MFA to my new number."),
    ("backup_3.wav", SARAH, 16000, True, "I can't do a callback right now. I'm boarding, and I need this before 5 PM."),
]


def phone_line(x: np.ndarray, rate: int) -> np.ndarray:
    """Band-limit to a telephone's 300-3400 Hz with a gentle FFT mask."""
    spec = np.fft.rfft(x)
    f = np.fft.rfftfreq(x.size, 1 / rate)
    mask = np.clip((f - 250) / 100, 0, 1) * np.clip((3500 - f) / 200, 0, 1)
    return np.fft.irfft(spec * mask, n=x.size)


def ring(rate: int = 24000) -> np.ndarray:
    """Two US ring bursts (440 + 480 Hz)."""
    def burst(sec: float) -> np.ndarray:
        t = np.arange(int(sec * rate)) / rate
        env = np.minimum(1, np.minimum(t / 0.02, (sec - t) / 0.05))
        return 0.25 * env * (np.sin(2 * np.pi * 440 * t) + np.sin(2 * np.pi * 480 * t))

    gap = np.zeros(int(0.9 * rate))
    return np.concatenate([burst(1.6), gap, burst(1.6), np.zeros(int(0.4 * rate))])


def write_wav(path: Path, x: np.ndarray, rate: int) -> None:
    x = x / (np.max(np.abs(x)) or 1) * 0.89
    pcm = (x * 32767).astype("<i2").tobytes()
    with wave.open(str(path), "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(rate)
        w.writeframes(pcm)


def main() -> None:
    key = os.environ.get("ELEVENLABS_API_KEY")
    if not key:
        sys.exit("ELEVENLABS_API_KEY is not set")
    OUT.mkdir(parents=True, exist_ok=True)
    write_wav(OUT / "ring.wav", ring(), 24000)
    print("ring.wav (synthesised)")
    chars = 0
    for name, voice, rate, phone, text in CLIPS:
        r = httpx.post(
            API.format(voice=voice, rate=rate),
            headers={"xi-api-key": key},
            json={"text": text, "model_id": MODEL, "voice_settings": {"stability": 0.5, "similarity_boost": 0.75}, "seed": 7},
            timeout=60,
        )
        r.raise_for_status()
        x = np.frombuffer(r.content, dtype="<i2").astype(np.float64) / 32768
        if phone:
            x = phone_line(x, rate)
        write_wav(OUT / name, x, rate)
        chars += len(text)
        print(f"{name}: {x.size / rate:.1f}s")
    print(f"characters used: {chars}")


if __name__ == "__main__":
    main()
