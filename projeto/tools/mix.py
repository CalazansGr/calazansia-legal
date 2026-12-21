"""
Mixa a voz com as trilhas e os efeitos sonoros (banco render/som/, ver tools/sfx.py), com o volume de cada som
definido em relacao a voz, e barra efeito mais alto que a voz.

Uso:  python tools/mix.py <pasta>

Le <pasta>/mix.json e grava <pasta>/audio_final.wav. Exemplo:
  {
    "duracao": 55.0,
    "voz": "voz_cut.wav",
    "musica":  [{"som": "trilha_tensao_comica", "de": 0,    "ate": 14.85, "db": -15},
                {"som": "trilha_beat_tech",     "de": 14.6, "ate": 55.0,  "db": -21}],
    "efeitos": [{"som": "abertura_drama", "t": 0.0,  "db": -5},
                {"som": "chip_boom",      "t": 13.9, "db": 0}],
    "cenas":   {"som": "whoosh", "db": -18, "tempos": [3.1, 6.2]}      # opcional: efeito em cada troca de cena
  }
Regua (a mesma do tools/ouvir.py): 0 dB = voz forte (percentil 90 da voz em janelas de 50 ms).
  - efeito: o pico do efeito (50 ms) fica em voz + db.  db acima de +2 e recusado (doi no ouvido).
  - musica: o volume mediano da trilha fica em voz + db. db acima de -8 e recusado (a trilha cobre a fala).
  Copie os valores da referencia: rode tools/ouvir.py nela e use o db de cada efeito e de cada trecho de musica.
Cada trilha e preparada antes: sai o silencio do comeco e o fade do fim do arquivo, entra em loop (emenda de
0,3 s) se faltar, e os picos ficam no maximo 6 dB acima do volume mediano (trilha gerada costuma ter pancadas
muito acima do resto, que passariam da voz). Trechos seguidos se cruzam em 0,4 s; tudo some no ultimo 0,8 s.
Volume final: -15 LUFS em modo linear (nao muda a proporcao entre voz, musica e efeitos), pico -1,5 dB.
No fim imprime a conferencia: cada som com o volume real em relacao a voz.
"""
import json
import os
import re
import subprocess
import sys

import numpy as np
import soundfile as sf

SR = 44100
SOM = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "render", "som")
MAX_EFEITO = 2.0
MAX_MUSICA = -8.0
PICO_MUSICA = 6.0   # dB que os picos da trilha podem passar do volume mediano dela
# volumes padrao do formato antigo (efeitos: {"nome": [tempos]})
PADRAO = {"whoosh": -18, "pop": -16, "blip": -18, "ding": -12, "impacto": -6}


def ler(nome_ou_caminho, pasta=None):
    p = nome_ou_caminho
    if not os.path.exists(p):
        p = os.path.join(pasta or SOM, nome_ou_caminho)
    if not os.path.exists(p):
        p = os.path.join(SOM, nome_ou_caminho + ".wav")
    if not os.path.exists(p):
        sys.exit(f"falta o som {nome_ou_caminho}: crie com tools/sfx.py (ou tools/sons.py)")
    a, sr = sf.read(p, dtype="float32", always_2d=True)
    a = a.mean(1)
    if sr != SR:
        a = np.interp(np.arange(0, len(a), sr / SR), np.arange(len(a)), a).astype(np.float32)
    return a


def jan_db(x):
    n = int(SR * 0.05)
    k = max(1, len(x) // n)
    x = np.pad(x, (0, max(0, k * n - len(x))))
    return 20 * np.log10(np.sqrt((x[: k * n].reshape(k, n) ** 2).mean(1)) + 1e-9)


def ref_voz(v):
    d = jan_db(v)
    ativa = d > d.max() - 35
    return float(np.percentile(d[ativa], 90))


def colocar(dst, src, t):
    i = int(t * SR)
    if i >= len(dst):
        return
    if i < 0:
        src, i = src[-i:], 0
    n = min(len(src), len(dst) - i)
    dst[i:i + n] += src[:n]


def preparar_trilha(a, k):
    """corta silencio inicial e fade final, faz loop ate k amostras e segura os picos"""
    n = int(SR * 0.05)
    d = jan_db(a)
    med = float(np.median(d))
    sm = np.array([np.median(d[max(0, i - 10): i + 10]) for i in range(len(d))])   # volume suavizado (1 s)
    ini = np.where(d > med - 10)[0]
    fim = np.where(sm > np.median(sm) - 3)[0]   # ultimo trecho com a energia normal da musica (sem ponte nem fade)
    if len(ini) and len(fim) and fim[-1] > ini[0]:
        a = a[ini[0] * n: (fim[-1] + 1) * n]
    x = int(0.3 * SR)
    out = a.copy()
    while len(out) < k and len(a) > 2 * x:
        rampa = np.linspace(0, 1, x, dtype=np.float32)
        out = np.concatenate([out[:-x], out[-x:] * (1 - rampa) + a[:x] * rampa, a[x:]])
    out = out[:k].copy()
    # compressor simples: ganho por janela de 50 ms, ataque imediato, soltura de ~0,25 s
    d = jan_db(out)
    teto = float(np.median(d)) + PICO_MUSICA
    g = np.minimum(0, teto - d)
    for i in range(1, len(g)):
        g[i] = min(g[i], g[i - 1] * 0.8)
    ganho = np.repeat(10 ** (g / 20), n)[: len(out)]
    ganho = np.pad(ganho, (0, max(0, len(out) - len(ganho))), mode="edge")
    ganho = np.convolve(np.pad(ganho, (n, n), mode="edge"), np.ones(n) / n, mode="same")[n:-n]
    return (out * ganho[: len(out)]).astype(np.float32)


def converter_antigo(cfg):
    if "trilha" in cfg and "musica" not in cfg:
        cfg["musica"] = [{"som": cfg["trilha"], "de": 0, "ate": cfg["duracao"], "db": -20}]
    if isinstance(cfg.get("efeitos"), dict):
        cfg["efeitos"] = [{"som": n, "t": t, "db": PADRAO.get(n, -14)} for n, ts in cfg["efeitos"].items() for t in ts]
    if isinstance(cfg.get("cenas"), list):
        cfg["cenas"] = {"som": "whoosh", "db": PADRAO["whoosh"], "tempos": cfg["cenas"]}
    return cfg


def main():
    if len(sys.argv) < 2:
        sys.exit(__doc__)
    pasta = sys.argv[1]
    cfg = converter_antigo(json.load(open(os.path.join(pasta, "mix.json"), encoding="utf-8")))
    dur = float(cfg["duracao"])
    n = int(dur * SR)
    voz = ler(cfg.get("voz", "voz_cut.wav"), pasta)
    rv = ref_voz(voz)

    erros = []
    for e in cfg.get("efeitos", []):
        if e["db"] > MAX_EFEITO:
            erros.append(f"efeito {e['som']} em {e['t']} s a {e['db']:+} dB: acima de {MAX_EFEITO:+} dB (mais alto que a voz)")
    for m in cfg.get("musica", []):
        if m["db"] > MAX_MUSICA:
            erros.append(f"musica {m['som']} a {m['db']:+} dB: acima de {MAX_MUSICA:+} dB (cobre a fala)")
    if erros:
        sys.exit("mix.json recusado:\n  " + "\n  ".join(erros))

    pista_voz = np.zeros(n, np.float32)
    colocar(pista_voz, voz, 0)
    pista_mus = np.zeros(n, np.float32)
    pista_ef = np.zeros(n, np.float32)
    conferir = []

    # musica: cada trecho no volume pedido, com fade de 0,4 s nas pontas
    # trechos seguidos com a mesma trilha continuam a musica de onde parou (so muda o volume)
    corrida, ant = 0.0, None
    for m in cfg.get("musica", []):
        de, ate = float(m["de"]), min(dur, float(m["ate"]))
        k = int((ate - de) * SR)
        if k <= 0:
            continue
        if ant and ant["som"] == m["som"] and abs(float(ant["ate"]) - de) < 0.5:
            de = max(corrida, float(ant["ate"]) - 0.4)   # cruza com o fim do trecho anterior (mesma musica, sem buraco)
            k = int((ate - de) * SR)
        else:
            corrida = de
        ant = m
        off = int((de - corrida) * SR)
        a = preparar_trilha(ler(m["som"]), off + k)[off:]
        a *= 10 ** ((rv + m["db"] - float(np.median(jan_db(a)))) / 20)
        f = min(int(0.4 * SR), k // 2)
        if de > 0:
            a[:f] *= np.linspace(0, 1, f)
        a[-f:] *= np.linspace(1, 0, f)
        colocar(pista_mus, a, de)
        conferir.append(("musica", m["som"], de, ate, m["db"]))

    efeitos = list(cfg.get("efeitos", []))
    if cfg.get("cenas"):
        c = cfg["cenas"]
        efeitos += [{"som": c["som"], "t": t - 0.12, "db": c["db"]} for t in c["tempos"]]
    for e in efeitos:
        a = ler(e["som"])
        a = a * 10 ** ((rv + e["db"] - float(jan_db(a).max())) / 20)
        colocar(pista_ef, a, float(e["t"]))
        conferir.append(("efeito", e["som"], float(e["t"]), float(e["t"]) + len(a) / SR, e["db"]))

    mix = pista_voz + pista_mus + pista_ef
    f = int(0.8 * SR)
    mix[-f:] *= np.linspace(1, 0, f)
    tmp = os.path.join(pasta, "_mix_bruto.wav")
    sf.write(tmp, mix, SR, subtype="FLOAT")

    # volume final em modo linear (duas passadas), para nao mexer na proporcao entre as pistas
    alvo = "I=-15:TP=-1.5:LRA=20"
    r = subprocess.run(["ffmpeg", "-hide_banner", "-i", tmp, "-af", f"loudnorm={alvo}:print_format=json", "-f", "null", "-"],
                       capture_output=True, text=True).stderr
    j = json.loads(re.search(r"\{[^{}]*\"input_i\"[^{}]*\}", r, re.S).group(0))
    af = (f"loudnorm={alvo}:linear=true:measured_I={j['input_i']}:measured_TP={j['input_tp']}:"
          f"measured_LRA={j['input_lra']}:measured_thresh={j['input_thresh']}:offset={j['target_offset']}")
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", tmp, "-af", af, "-ar", str(SR), "-ac", "2",
                    os.path.join(pasta, "audio_final.wav")], check=True)
    os.remove(tmp)

    # conferencia: volume real de cada som contra a voz, medido nas pistas separadas
    print(f"audio_final.wav: {dur} s, voz forte = 0 dB")
    alto = []
    for tipo, nome, t0, t1, pedido in conferir:
        s0, s1 = int(t0 * SR), min(n, int(t1 * SR))
        pista = pista_mus if tipo == "musica" else pista_ef
        d = jan_db(pista[s0:s1])
        real = float(np.median(d) if tipo == "musica" else d.max()) - rv
        print(f"  {tipo:6s} {nome:24s} {t0:6.2f}-{t1:6.2f} s  pedido {pedido:+5.1f}  real {real:+5.1f} dB")
        if tipo == "efeito" and real > MAX_EFEITO + 1:
            alto.append(f"{nome} em {t0:.2f} s")
    # soma de efeitos colados tambem conta
    soma = jan_db(pista_ef) - rv
    if soma.max() > MAX_EFEITO + 1:
        alto.append(f"efeitos somados em {np.argmax(soma) * 0.05:.2f} s ({soma.max():+.1f} dB)")
    if alto:
        sys.exit("ALTO DEMAIS (mais que a voz): " + "; ".join(alto))
    print("ok: nenhum efeito acima da voz")


if __name__ == "__main__":
    main()
