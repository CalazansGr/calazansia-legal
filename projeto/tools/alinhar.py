"""
Descobre em que instante cada palavra e falada (Whisper local), para sincronizar cenas e legendas.

Uso:  python tools/alinhar.py <pasta> [--audio voz_cut.wav] [--termos "Claude Code, GitHub, ..."]

Grava <pasta>/palavras.json: [{"w": palavra, "s": inicio, "e": fim}, ...] e mostra as palavras com o tempo.
--termos ajuda o Whisper a escrever nomes proprios certo (ferramentas, pessoas, marcas).
O audio e passado como array (o pacote av instalado quebra ao abrir arquivo direto).
"""
import argparse
import json
import os
import subprocess

import numpy as np
from faster_whisper import WhisperModel


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("pasta")
    ap.add_argument("--audio", default="voz_cut.wav")
    ap.add_argument("--termos", default="")
    a = ap.parse_args()
    raw = subprocess.run(["ffmpeg", "-v", "error", "-i", os.path.join(a.pasta, a.audio), "-ac", "1", "-ar", "16000",
                          "-f", "s16le", "-"], capture_output=True).stdout
    audio = np.frombuffer(raw, dtype=np.int16).astype(np.float32) / 32768
    modelo = WhisperModel("small", device="cpu", compute_type="int8")
    segs, _ = modelo.transcribe(audio, language="pt", word_timestamps=True, initial_prompt=a.termos or None)
    w = [{"w": x.word.strip(), "s": round(x.start, 3), "e": round(x.end, 3)} for s in segs for x in s.words]
    with open(os.path.join(a.pasta, "palavras.json"), "w", encoding="utf-8") as f:
        json.dump(w, f, ensure_ascii=False, indent=0)
    print(len(w), "palavras")
    print(" ".join(f"{x['w']}@{x['s']}" for x in w))


if __name__ == "__main__":
    main()
