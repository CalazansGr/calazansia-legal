"""
Banco de sons do projeto: gera efeitos sonoros e trilhas pelo ElevenLabs e guarda em render/som/ com um catalogo.

Uso:  python tools/sfx.py lista                                      (o que ja existe, com a descricao)
      python tools/sfx.py efeito <nome> "<descricao em ingles>" [--dur 1.5]
      python tools/sfx.py trilha <nome> "<descricao em ingles>" --dur 40
      python tools/sfx.py ... --refazer                              (gera de novo um nome que ja existe)

- Efeito: text-to-sound-effects (ate 22 s). Corta o silencio do comeco, para o som cair na hora certa no mix.
- Trilha: music compose, sempre instrumental. Sai com a duracao pedida.
- Grava render/som/<nome>.wav (44,1 kHz) e anota em render/som/catalogo.json (tipo, descricao, duracao).
- Nome que ja existe e reaproveitado (nao gasta credito). Antes de criar, rode "lista" e veja se algum serve.
Como escolher: rode tools/ouvir.py na referencia; para cada efeito e trecho de musica que ela tem, use um som
do banco ou crie um parecido (mesmo tipo, grave/agudo, duracao, clima). O volume nao importa aqui:
quem acerta o volume em relacao a voz e o tools/mix.py.
"""
import argparse
import json
import os
import subprocess
import sys
import tempfile
from datetime import date

PASTA = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "render", "som")
CATALOGO = os.path.join(PASTA, "catalogo.json")
NPX = "npx.cmd" if os.name == "nt" else "npx"


def catalogo():
    return json.load(open(CATALOGO, encoding="utf-8")) if os.path.exists(CATALOGO) else {}


def duracao(p):
    r = subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", p],
                       capture_output=True, text=True)
    return float(r.stdout.strip() or 0)


def gerar(tipo, texto, dur, bruto):
    if tipo == "efeito":
        cmd = [NPX, "@elevenlabs/cli", "text-to-sound-effects", "convert", "--text", texto, "--format", "raw"]
        if dur:
            cmd += ["--duration-seconds", str(dur)]
    else:
        corpo = {"prompt": texto, "music_length_ms": int(dur * 1000), "force_instrumental": True}
        cmd = [NPX, "@elevenlabs/cli", "music", "compose", "--json", json.dumps(corpo), "--format", "raw"]
    with open(bruto, "wb") as f:
        r = subprocess.run(cmd, stdout=f, stderr=subprocess.PIPE)
    if r.returncode != 0 or os.path.getsize(bruto) < 1000:
        sys.exit("ElevenLabs falhou (sem credito?): " + r.stderr.decode(errors="ignore")[-400:])


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("tipo", choices=["lista", "efeito", "trilha"])
    ap.add_argument("nome", nargs="?")
    ap.add_argument("descricao", nargs="?")
    ap.add_argument("--dur", type=float)
    ap.add_argument("--refazer", action="store_true")
    a = ap.parse_args()
    cat = catalogo()
    if a.tipo == "lista":
        for n, c in sorted(cat.items(), key=lambda x: (x[1]["tipo"], x[0])):
            print(f"{c['tipo']:6s} {n:24s} {c['dur']:5.1f} s  {c['descricao']}")
        sem = [f[:-4] for f in os.listdir(PASTA) if f.endswith(".wav") and f[:-4] not in cat]
        if sem:
            print("sem descricao (sintetizados por tools/sons.py):", ", ".join(sorted(sem)))
        return
    if not a.nome or not a.descricao:
        sys.exit(__doc__)
    if a.tipo == "trilha" and not a.dur:
        sys.exit("trilha precisa de --dur (segundos)")
    destino = os.path.join(PASTA, a.nome + ".wav")
    if os.path.exists(destino) and not a.refazer:
        print(f"{a.nome}: ja existe ({cat.get(a.nome, {}).get('descricao', 'sem descricao')}). Use --refazer para trocar.")
        return
    with tempfile.TemporaryDirectory() as tmp:
        bruto = os.path.join(tmp, "bruto.mp3")
        gerar(a.tipo, a.descricao, a.dur, bruto)
        af = "silenceremove=start_periods=1:start_threshold=-45dB," if a.tipo == "efeito" else ""
        subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", bruto, "-af", af + "aresample=44100",
                        "-ac", "1" if a.tipo == "efeito" else "2", destino], check=True)
    cat[a.nome] = {"tipo": a.tipo, "descricao": a.descricao, "dur": round(duracao(destino), 2),
                   "criado": date.today().isoformat()}
    json.dump(cat, open(CATALOGO, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    print(f"{a.nome}.wav: {cat[a.nome]['dur']} s ({a.tipo})")


if __name__ == "__main__":
    main()
