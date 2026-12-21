"""
"Ouve" o audio de um video (o Claude nao escuta): separa a voz do fundo e descreve a musica e cada efeito sonoro,
com o volume medido em relacao a voz. Serve para copiar o som da referencia e conferir o nosso com a mesma regua.

Uso:  python tools/ouvir.py <video.mp4 ou audio.wav> [--json saida.json]

Como funciona:
  1. Demucs (htdemucs, local) separa a voz do resto (musica + efeitos).
  2. Regua de volume: VOZ = percentil 90 da voz em janelas de 50 ms (as silabas fortes). Tudo sai em dB
     relativo a ela: 0 dB = tao alto quanto a voz forte; -10 dB = bem abaixo; +5 dB = mais alto que a voz (doi).
  3. Musica: blocos de 3 s com o volume mediano do fundo, a batida (BPM, se houver) e o estilo pelo CLAP
     (laion/clap-htsat-unfused, local), comparado a uma lista (dramatica, tensao, eletronica, lo-fi...).
  4. Efeitos: picos do fundo pelo menos 3 dB acima dos picos do fundo em volta (p97) (1 a 4 s antes e depois).
     Assim a batida da musica nao conta como efeito, e um boom longo conta. Cada efeito tem hora,
     volume vs voz, duracao, grave/medio/agudo e o rotulo do CLAP (boom, whoosh, pop, ding, riser...).
  Perfil: --perfil imprime o volume do fundo a cada 0,25 s (o "desenho" do som, bom para ler a olho).
Saida: resumo legivel no terminal e, com --json, tudo para o mix.json (tools/mix.py) e para a tabela referencias.
Os rotulos sao palpites de um modelo: use junto com os quadros do video (o que acontece na tela naquela hora).
Precisa: pip install demucs transformers (torch ja instalado). Na primeira vez baixa os modelos (~600 MB). Leva ~2 min por video.
"""
import argparse
import json
import os
import subprocess
import sys

import numpy as np

SR = 44100
JAN = 0.05            # janela de volume (s)
LIMIAR_EFEITO = 3.0   # dB acima do p97 do fundo em volta (1 a 4 s antes e depois) para contar como efeito
SEM_MUSICA = -38.0    # piso do fundo abaixo disso (vs voz) = sem musica

ESTILOS = {
    "dramatica": "dramatic cinematic orchestral music",
    "drama-cordas": "dramatic suspense music with strings",
    "drone": "dark cinematic drone",
    "comedia": "comedic tension music",
    "tensao": "tense suspense thriller music",
    "epica": "epic trailer music with drums",
    "eletronica": "upbeat electronic pop music",
    "hiphop": "hip hop beat",
    "lofi": "calm lo-fi chill music",
    "alegre": "happy playful ukulele music",
    "piano": "emotional soft piano music",
    "corporativa": "corporate background music",
    "sem musica": "silence, no music",
}
EFEITOS = {
    "boom": "deep cinematic boom impact hit",
    "whoosh": "whoosh swoosh transition",
    "pop": "short pop bubble sound",
    "ding": "bell ding chime",
    "click": "mouse click button sound",
    "riser": "rising riser build-up",
    "glitch": "digital glitch sound",
    "power-up": "sci-fi power up charging sound",
    "caixa registradora": "cash register cha-ching",
    "risada": "laughter",
    "aplauso": "applause",
    "digitacao": "keyboard typing",
    "notificacao": "phone notification sound",
    "tambor": "drum hit",
    "camera": "camera shutter",
    "musica": "background music continuing, no sound effect",
}


def carregar(path):
    r = subprocess.run(["ffmpeg", "-v", "error", "-i", path, "-vn", "-ac", "2", "-ar", str(SR), "-f", "f32le", "-"],
                       capture_output=True)
    a = np.frombuffer(r.stdout, dtype=np.float32)
    if a.size == 0:
        sys.exit("sem audio em " + path)
    return a.reshape(-1, 2).T.copy()


def separar(a):
    import torch
    from demucs.apply import apply_model
    from demucs.pretrained import get_model
    m = get_model("htdemucs")
    m.eval()
    dev = "cuda" if torch.cuda.is_available() else "cpu"
    wav = torch.tensor(a)
    ref = wav.mean(0)
    mu, sd = ref.mean(), ref.std() + 1e-8
    with torch.no_grad():
        out = apply_model(m, ((wav - mu) / sd)[None], device=dev, split=True, overlap=0.25, progress=False)[0]
    out = out * sd + mu
    voz = out[m.sources.index("vocals")].mean(0).numpy()
    fundo = sum(out[i] for i in range(len(m.sources)) if m.sources[i] != "vocals").mean(0).numpy()
    return voz, fundo


def rms_db(x):
    n = int(SR * JAN)
    k = len(x) // n
    r = np.sqrt((x[: k * n].reshape(k, n) ** 2).mean(1) + 1e-12)
    return 20 * np.log10(r)


def banda(x):
    """grave / medio / agudo pelo centroide espectral"""
    if len(x) < 512:
        return "?", 0.0
    s = np.abs(np.fft.rfft(x * np.hanning(len(x))))
    f = np.fft.rfftfreq(len(x), 1 / SR)
    c = float((s * f).sum() / (s.sum() + 1e-9))
    graves = float(s[f < 150].sum() / (s.sum() + 1e-9))
    return ("grave" if graves > 0.35 or c < 400 else "agudo" if c > 3000 else "medio"), round(c)


class Clap:
    def __init__(self):
        from transformers import ClapModel, ClapProcessor
        self.m = ClapModel.from_pretrained("laion/clap-htsat-unfused").eval()
        self.p = ClapProcessor.from_pretrained("laion/clap-htsat-unfused")

    def rotular(self, trechos, rotulos):
        import torch
        if not trechos:
            return []
        nomes, textos = list(rotulos), list(rotulos.values())
        aud = [np.interp(np.arange(0, len(t), SR / 48000), np.arange(len(t)), t).astype(np.float32) for t in trechos]
        try:
            ins = self.p(text=textos, audio=aud, sampling_rate=48000, return_tensors="pt", padding=True)
        except TypeError:
            ins = self.p(text=textos, audios=aud, sampling_rate=48000, return_tensors="pt", padding=True)
        with torch.no_grad():
            pr = self.m(**ins).logits_per_audio.softmax(-1).numpy()
        out = []
        for linha in pr:
            o = np.argsort(linha)[::-1][:2]
            out.append([(nomes[i], round(float(linha[i]), 2)) for i in o])
        return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("arquivo")
    ap.add_argument("--json")
    ap.add_argument("--perfil", action="store_true")
    a = ap.parse_args()

    st = carregar(a.arquivo)
    dur = st.shape[1] / SR
    voz, fundo = separar(st)
    dv, df = rms_db(voz), rms_db(fundo)
    ativa = dv > (dv.max() - 35)
    ref_voz = float(np.percentile(dv[ativa], 90)) if ativa.any() else float(dv.max())
    rel_f = df - ref_voz

    # piso do fundo (musica): percentil 20 em 4 s
    w = int(4.0 / JAN)
    piso = np.array([np.percentile(rel_f[max(0, i - w // 2): i + w // 2 + 1], 20) for i in range(len(rel_f))])

    def bpm(trecho_db):
        """batida pela autocorrelacao do envelope (0,3 a 1,2 s); None se nao houver pulso claro"""
        x = trecho_db - trecho_db.mean()
        if len(x) < 40 or x.std() < 1.5:
            return None
        ac = np.correlate(x, x, "full")[len(x) - 1:]
        ac = ac / (ac[0] + 1e-9)
        l0, l1 = int(0.3 / JAN), min(len(ac) - 1, int(1.2 / JAN))
        k = l0 + int(np.argmax(ac[l0:l1]))
        return round(60 / (k * JAN)) if ac[k] > 0.3 else None

    clap = Clap()
    blocos = []
    passo = int(3.0 / JAN)
    for i in range(0, len(rel_f), passo):
        b = {"de": round(i * JAN, 1), "ate": round(min(dur, (i + passo) * JAN), 1),
             "db": round(float(np.median(rel_f[i:i + passo])), 1), "bpm": bpm(rel_f[i:i + passo])}
        blocos.append(b)
    rot = clap.rotular([fundo[int(b["de"] * SR): int(b["ate"] * SR)] for b in blocos], ESTILOS)
    for b, r in zip(blocos, rot):
        b["estilo"] = r[0][0] if b["db"] > SEM_MUSICA else "sem musica"
        b["palpites"] = r
    musica = []
    for b in blocos:  # junta blocos seguidos do mesmo estilo e volume parecido
        if musica and musica[-1]["estilo"] == b["estilo"] and abs(musica[-1]["db"] - b["db"]) < 4 \
                and (musica[-1]["bpm"] is None) == (b["bpm"] is None):
            musica[-1]["ate"] = b["ate"]
        else:
            musica.append({k: b[k] for k in ("de", "ate", "db", "bpm", "estilo", "palpites")})

    # efeitos: picos bem acima do que o fundo faz em volta
    n1, n4 = int(1.0 / JAN), int(4.0 / JAN)
    cand = np.zeros(len(rel_f), bool)
    for i in range(len(rel_f)):
        ctxo = np.concatenate([rel_f[max(0, i - n4): max(0, i - n1)], rel_f[i + n1: i + n4]])
        if len(ctxo) and rel_f[i] > np.percentile(ctxo, 97) + LIMIAR_EFEITO and rel_f[i] > SEM_MUSICA:
            cand[i] = True
    eventos, i = [], 0
    while i < len(cand):
        if cand[i]:
            j = i
            while j < len(cand) and j - i < int(2.5 / JAN) and (cand[j] or (  # segue enquanto o som dura
                    rel_f[j] > rel_f[i: j + 1].max() - 6 and rel_f[j] > piso[j] + 6)):
                j += 1
            k = i + int(np.argmax(rel_f[i:j]))
            if eventos and i * JAN - eventos[-1]["fim"] < 0.15:
                eventos[-1]["fim"] = j * JAN
                if rel_f[k] > rel_f[eventos[-1]["pico"]]:
                    eventos[-1]["pico"] = k
            else:
                eventos.append({"t": round(i * JAN, 2), "fim": j * JAN, "pico": k})
            i = j
        else:
            i += 1
    trechos = []
    for e in eventos:
        s0 = int(max(0, e["t"] - 0.05) * SR)
        s1 = int(min(dur, max(e["fim"], e["t"] + 1.0)) * SR)
        trechos.append(fundo[s0:s1])
        e["db"] = round(float(rel_f[e["pico"]]), 1)
        e["dur"] = round(e["fim"] - e["t"], 2)
        e["banda"], e["centroide_hz"] = banda(fundo[s0:s1])
        del e["pico"], e["fim"]
    for e, r in zip(eventos, clap.rotular(trechos, EFEITOS)):
        e["tipo"] = r[0][0]
        e["palpites"] = r

    res = {
        "arquivo": os.path.basename(a.arquivo),
        "duracao_s": round(dur, 1),
        "regua": "dB relativo a voz forte (p90 da voz em 50 ms); 0 = tao alto quanto a voz",
        "musica": musica,
        "musica_no_inicio": musica[0]["estilo"] if musica else "sem musica",
        "efeitos": eventos,
        "efeitos_por_10s": round(len(eventos) / dur * 10, 1),
        "efeito_mais_alto_db": max((e["db"] for e in eventos), default=None),
        "efeito_mediano_db": float(np.median([e["db"] for e in eventos])) if eventos else None,
        "musica_mediana_db": round(float(np.median(rel_f)), 1),
    }
    print(f"{res['arquivo']}  {res['duracao_s']} s   (regua: 0 dB = voz forte)")
    print("MUSICA")
    for m in musica:
        alt = ", ".join(f"{n} {p}" for n, p in m["palpites"])
        print(f"  {m['de']:5.1f}-{m['ate']:5.1f} s  {m['db']:+6.1f} dB  {('batida ' + str(m['bpm']) + ' bpm') if m['bpm'] else 'sem batida':16s} {m['estilo']:12s} ({alt})")
    print(f"EFEITOS  {len(eventos)} ({res['efeitos_por_10s']} a cada 10 s), mediano {res['efeito_mediano_db']} dB, "
          f"mais alto {res['efeito_mais_alto_db']} dB")
    for e in eventos:
        alt = ", ".join(f"{n} {p}" for n, p in e["palpites"])
        print(f"  {e['t']:6.2f} s  {e['db']:+6.1f} dB  {e['banda']:6s} {e['dur']:.2f} s  {e['tipo']:12s} ({alt})")
    if a.perfil:
        print("PERFIL DO FUNDO (dB vs voz forte, a cada 0,25 s)")
        for i in range(0, len(rel_f), 5):
            v = float(rel_f[i:i + 5].max())
            print(f"  {i * JAN:6.2f} {v:+6.1f} " + "#" * int(max(0, v + 40)))
    if a.json:
        json.dump(res, open(a.json, "w", encoding="utf-8"), ensure_ascii=False, indent=1)


if __name__ == "__main__":
    main()
