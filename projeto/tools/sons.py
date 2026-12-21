"""
Gera os efeitos sonoros e as trilhas base em render/som/ (sintetizados, sem direito autoral).

Uso:  python tools/sons.py            (so cria o que faltar)
      python tools/sons.py --refazer  (recria tudo)

Efeitos: whoosh (troca de cena), pop, blip (8-bit), ding (numero/acerto), impacto (carimbo, batida).
Trilhas (64 s, em loop se o video for maior): trilha_8bit (pixel art, games), trilha_pulso (moderna, neutra).
"""
import os
import sys
import wave

import numpy as np

SR = 44100
PASTA = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "render", "som")
rng = np.random.default_rng(7)


def salvar(nome, a):
    a = np.clip(a, -1, 1)
    with wave.open(os.path.join(PASTA, nome + ".wav"), "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(SR)
        w.writeframes((a * 32767).astype(np.int16).tobytes())


def t(seg):
    return np.arange(int(seg * SR)) / SR


def quadrada(f, tt, duty=0.5):
    return np.where((tt * f) % 1 < duty, 1.0, -1.0)


def whoosh():
    tt = t(0.45)
    ruido = rng.uniform(-1, 1, len(tt))
    # filtro passa-baixa que abre e fecha (varredura)
    corte = 0.02 + 0.25 * np.sin(np.pi * tt / tt[-1]) ** 2
    y, acc = np.zeros_like(ruido), 0.0
    for i, (r, c) in enumerate(zip(ruido, corte)):
        acc += c * (r - acc)
        y[i] = acc
    return 0.9 * y / (np.abs(y).max() + 1e-9) * np.sin(np.pi * tt / tt[-1])


def pop():
    tt = t(0.25)
    f = 900 * np.exp(-tt * 18) + 250
    return 0.8 * np.sin(2 * np.pi * np.cumsum(f) / SR) * np.exp(-tt * 22)


def blip():
    tt = t(0.09)
    return 0.5 * quadrada(880 + 6000 * tt, tt) * np.exp(-tt * 30)


def ding():
    tt = t(0.6)
    return 0.6 * (np.sin(2 * np.pi * 1320 * tt) + 0.5 * np.sin(2 * np.pi * 1980 * tt)) * np.exp(-tt * 6)


def impacto():
    tt = t(0.5)
    f = 140 * np.exp(-tt * 9) + 45
    corpo = np.sin(2 * np.pi * np.cumsum(f) / SR) * np.exp(-tt * 7)
    estalo = rng.uniform(-1, 1, len(tt)) * np.exp(-tt * 60)
    return 0.9 * corpo + 0.35 * estalo


def mid(m):
    return 440 * 2 ** ((m - 69) / 12)


def trilha_8bit():
    passo = 60 / 120 / 4
    out = np.zeros(int(64 * SR))
    prog = [[57, 60, 64], [53, 57, 60], [48, 52, 55], [55, 59, 62]]  # Am F C G
    i, t0 = 0, 0.0
    while t0 < 64:
        acorde = prog[int(t0 / 2) % 4]
        tt = t(passo)
        env = np.exp(-tt * 14)
        nota = acorde[i % 3] + 12 * ((i // 3) % 2)
        s = 0.18 * quadrada(mid(nota), tt, 0.25) * env
        if i % 4 == 0:
            s += 0.22 * quadrada(mid(acorde[0] - 24), tt, 0.5) * np.exp(-tt * 5)
        if i % 2 == 1:
            s += 0.05 * rng.uniform(-1, 1, len(tt)) * np.exp(-tt * 60)
        a = int(t0 * SR)
        b = min(len(out), a + len(s))
        out[a:b] += s[:b - a]
        t0 += passo
        i += 1
    return 0.8 * out


def trilha_pulso():
    passo = 60 / 110
    out = np.zeros(int(64 * SR))
    prog = [45, 41, 36, 43]
    t0, i = 0.0, 0
    while t0 < 64:
        tt = t(passo)
        raiz = prog[int(t0 / (passo * 4)) % 4]
        s = 0.35 * np.sin(2 * np.pi * mid(raiz) * tt) * np.exp(-tt * 3)          # baixo
        s += 0.5 * np.sin(2 * np.pi * (60 * np.exp(-tt * 30) + 40) * tt) * np.exp(-tt * 12)  # bumbo
        for k in (0, 4, 7):
            s += 0.06 * np.sin(2 * np.pi * mid(raiz + 24 + k) * tt) * np.exp(-tt * 1.5)
        a = int(t0 * SR)
        b = min(len(out), a + len(s))
        out[a:b] += s[:b - a]
        t0 += passo
        i += 1
    return 0.7 * out


SONS = {"whoosh": whoosh, "pop": pop, "blip": blip, "ding": ding, "impacto": impacto,
        "trilha_8bit": trilha_8bit, "trilha_pulso": trilha_pulso}


def main():
    os.makedirs(PASTA, exist_ok=True)
    refazer = "--refazer" in sys.argv
    for nome, fn in SONS.items():
        if refazer or not os.path.exists(os.path.join(PASTA, nome + ".wav")):
            salvar(nome, fn())
            print("criado", nome)
    print("sons em", PASTA)


if __name__ == "__main__":
    main()
