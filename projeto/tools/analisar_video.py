"""
Mede um Reel de forma objetiva (para comparar o nosso com uma referencia).

Uso:  python tools/analisar_video.py "caminho/video.mp4" [--json saida.json]

Mede:
  - duracao e resolucao
  - cortes por segundo (mudanca brusca de quadro) e duracao media de cada cena
  - ocupacao da zona segura (y 230..1440): quanto da altura util tem conteudo
  - movimento medio (quanto o quadro muda entre amostras)
  - audio: silencio (>=0.2 s), proporcao de silencio, numero de "pancadas" (efeitos sonoros),
    loudness medio
Cortes contam so cortes secos e os picos de audio incluem a fala: nao sao medida de ritmo nem de efeito sonoro. As confiaveis: duracao, ocupacao da zona segura, silencio, movimento.
Sao proxies simples. Servem para comparar dois videos com a mesma regua, nao para julgar sozinhos.
Uso so para estudo: nao republicar material de terceiros.
"""
import json
import subprocess
import sys

import numpy as np

FPS = 10          # amostragem do video
W, H = 108, 192   # reducao 1/10 de 1080x1920
SAFE_Y0, SAFE_Y1 = 230 / 1920, 1440 / 1920


def run(cmd):
    return subprocess.run(cmd, capture_output=True)


def probe(path):
    r = run(["ffprobe", "-v", "error", "-show_entries", "format=duration:stream=codec_type,width,height",
             "-of", "json", path])
    j = json.loads(r.stdout)
    dur = float(j["format"]["duration"])
    v = next((s for s in j["streams"] if s["codec_type"] == "video"), {})
    has_audio = any(s["codec_type"] == "audio" for s in j["streams"])
    return dur, v.get("width"), v.get("height"), has_audio


def frames(path):
    r = run(["ffmpeg", "-v", "error", "-i", path, "-vf", f"fps={FPS},scale={W}:{H},format=gray",
             "-f", "rawvideo", "-"])
    a = np.frombuffer(r.stdout, dtype=np.uint8)
    n = len(a) // (W * H)
    return a[: n * W * H].reshape(n, H, W).astype(np.float32)


def video_metrics(fr, dur):
    diffs = np.abs(np.diff(fr, axis=0)).mean(axis=(1, 2))           # mudanca entre amostras
    cut_thr = max(18.0, float(np.percentile(diffs, 97)) * 0.6)
    cuts = int((diffs > cut_thr).sum())
    # movimento: mediana das mudancas pequenas (ignora os cortes)
    motion = float(np.median(diffs[diffs <= cut_thr])) if (diffs <= cut_thr).any() else 0.0

    # ocupacao da zona segura: faixas horizontais com contraste local
    y0, y1 = int(SAFE_Y0 * H), int(SAFE_Y1 * H)
    bands = 12
    edges = np.abs(np.diff(fr, axis=2))                              # contraste horizontal
    occ = []
    for f in range(0, len(fr), 5):
        e = edges[f][y0:y1]
        by = np.array_split(e, bands, axis=0)
        occ.append(sum(1 for b in by if (b > 40).mean() > 0.004) / bands)
    return {
        "cortes_secos_por_segundo": round(cuts / dur, 2),  # so cortes bruscos; transicoes animadas nao contam
        "duracao_media_cena_s": round(dur / (cuts + 1), 2),
        "movimento_medio": round(motion, 2),
        "ocupacao_zona_segura_pct": round(100 * float(np.mean(occ)), 1),
    }


def audio_metrics(path, dur):
    r = run(["ffmpeg", "-v", "error", "-i", path, "-ac", "1", "-ar", "16000", "-f", "s16le", "-"])
    a = np.frombuffer(r.stdout, dtype=np.int16).astype(np.float32) / 32768.0
    if len(a) == 0:
        return {"audio": "sem audio"}
    win = 160  # 10 ms
    n = len(a) // win
    rms = np.sqrt((a[: n * win].reshape(n, win) ** 2).mean(axis=1)) + 1e-9
    db = 20 * np.log10(rms)
    sil = db < -45
    # silencios >= 0.2 s
    runs, cur = [], 0
    for s in sil:
        if s:
            cur += 1
        else:
            if cur >= 20:
                runs.append(cur / 100)
            cur = 0
    if cur >= 20:
        runs.append(cur / 100)
    # pancadas: salto de energia em 50 ms (efeitos, batidas)
    env = np.convolve(rms, np.ones(5) / 5, mode="same")
    jump = env[5:] / (env[:-5] + 1e-6)
    onsets, last = 0, -50
    for i, jv in enumerate(jump):
        if jv > 3.0 and i - last > 15 and env[i + 5] > 0.02:
            onsets += 1
            last = i
    return {
        "silencio_total_s": round(sum(runs), 1),
        "silencio_pct": round(100 * sum(runs) / dur, 1),
        "maior_silencio_s": round(max(runs), 2) if runs else 0,
        "picos_de_energia_inclui_fala": onsets,  # NAO e medida de efeito sonoro: silabas da fala contam
        "picos_por_10s_inclui_fala": round(10 * onsets / dur, 1),
        "volume_medio_db": round(float(db[~sil].mean()), 1) if (~sil).any() else None,
    }


def main():
    if len(sys.argv) < 2:
        sys.exit(__doc__)
    path = sys.argv[1]
    dur, w, h, has_audio = probe(path)
    out = {"arquivo": path, "duracao_s": round(dur, 1), "resolucao": f"{w}x{h}"}
    out.update(video_metrics(frames(path), dur))
    out.update(audio_metrics(path, dur) if has_audio else {"audio": "sem audio"})
    print(json.dumps(out, ensure_ascii=False, indent=2))
    if "--json" in sys.argv:
        with open(sys.argv[sys.argv.index("--json") + 1], "w", encoding="utf-8") as f:
            json.dump(out, f, ensure_ascii=False, indent=2)


if __name__ == "__main__":
    main()
