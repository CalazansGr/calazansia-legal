"""
Gera a voz do roteiro (ElevenLabs, voz brasileira animada) e corta as pausas.

Uso:  python tools/voz.py <pasta> [--arquivo roteiro.txt] [--saida voz]

Le <pasta>/roteiro.txt (pode ter tags de emocao como [excited]; quebras de linha viram espaco),
Dialogo: linha que comeca com "<apelido>:" (apelidos em VOZES, ex. "chefe: [excited] Claude, preciso...")
e falada por aquela voz; as outras linhas sao da voz principal (VOZ).
O Guilherme gosta de vozes rapidas, animadas e expressivas: VELOCIDADE 1,15 e pausas cortadas. Cada fala e gerada a parte e emendada.
grava <pasta>/voz.mp3 (bruto) e <pasta>/voz_cut.wav (pausas acima de ~0,15 s cortadas).
Com --saida cta grava cta.mp3 / cta_cut.wav (para regravar so um trecho).
Mostra os caracteres gastos e a duracao. Precisa da CLI do ElevenLabs ja logada.
"""
import argparse
import os
import re
import subprocess
import sys

VOZ = "4za2kOXGgUd57HRSQ1fn"   # Lendario (BR, alegre e vibrante), na biblioteca da conta
VOZES = {"lendario": VOZ,
         "chefe": "YU8EsJtXFMyKMxYtheDk",     # Mario (BR, animado): segundo personagem em dialogos
         "roberta": "ohZOfA9iwlZ5nOsoY7LB"}   # Roberta (BR, casual)
VELOCIDADE = 1.15
MODELO = "eleven_v3"
LIMIAR_DB = -30                # silencio abaixo disso conta como pausa
PAUSA_MIN = 0.15               # pausas maiores que isso sao cortadas
MARGEM = 0.06                  # folga mantida em volta da fala


def duracao(path):
    r = subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", path],
                       capture_output=True, text=True)
    return float(r.stdout.strip())


def falas(bruto):
    """Divide o roteiro em [(voz, texto)], juntando linhas seguidas da mesma voz."""
    out = []
    for linha in bruto.splitlines():
        linha = linha.strip()
        if not linha:
            continue
        m = re.match(r"^(\w+):\s*(.*)$", linha)
        voz, txt = (VOZES[m.group(1).lower()], m.group(2)) if m and m.group(1).lower() in VOZES else (VOZ, linha)
        if out and out[-1][0] == voz:
            out[-1] = (voz, out[-1][1] + " " + txt)
        else:
            out.append((voz, txt))
    return out


def gerar(texto, destino, voz=VOZ):
    npx = "npx.cmd" if os.name == "nt" else "npx"
    with open(destino, "wb") as f:
        r = subprocess.run([npx, "@elevenlabs/cli", "text-to-speech", "convert", "--voice-id", voz,
                            "--model-id", MODELO, "--language-code", "pt", "--voice-settings.speed", str(VELOCIDADE),
                            "--format", "raw", "--text", texto],
                           stdout=f, stderr=subprocess.PIPE)
    if r.returncode != 0 or os.path.getsize(destino) < 1000:
        sys.exit("ElevenLabs falhou (sem credito?): " + r.stderr.decode(errors="ignore")[-400:])


def cortar_pausas(src, dst):
    out = subprocess.run(["ffmpeg", "-i", src, "-af", f"silencedetect=n={LIMIAR_DB}dB:d={PAUSA_MIN}", "-f", "null", "-"],
                         capture_output=True, text=True).stderr
    ini = [float(x) for x in re.findall(r"silence_start: ([\d.]+)", out)]
    fim = [float(x) for x in re.findall(r"silence_end: ([\d.]+)", out)]
    total = duracao(src)
    trechos, cur = [], 0.0
    for s, e in zip(ini, fim):
        if s <= 0.01:
            cur = max(0, e - 0.03)
            continue
        trechos.append((cur, s + MARGEM))
        cur = e - MARGEM
    if cur < total:
        trechos.append((cur, total))
    f = "".join(f"[0:a]atrim={a:.3f}:{b:.3f},asetpts=PTS-STARTPTS[a{i}];" for i, (a, b) in enumerate(trechos))
    f += "".join(f"[a{i}]" for i in range(len(trechos))) + f"concat=n={len(trechos)}:v=0:a=1[o]"
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", src, "-filter_complex", f, "-map", "[o]", "-ar", "44100", dst],
                   check=True)
    return len(trechos)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("pasta")
    ap.add_argument("--arquivo", default="roteiro.txt")
    ap.add_argument("--saida", default="voz")
    a = ap.parse_args()
    partes = falas(open(os.path.join(a.pasta, a.arquivo), encoding="utf-8").read())
    bruto = os.path.join(a.pasta, a.saida + ".mp3")
    cortado = os.path.join(a.pasta, a.saida + "_cut.wav")
    if len(partes) == 1:
        gerar(partes[0][1], bruto, partes[0][0])
    else:  # dialogo: uma geracao por fala, emendadas com 0,25 s (a pausa e cortada depois)
        tmp = []
        for i, (voz, txt) in enumerate(partes):
            f = os.path.join(a.pasta, f"_fala{i}.mp3")
            gerar(txt, f, voz)
            tmp.append(f)
        ins = sum((["-i", f] for f in tmp), [])
        fc = "".join(f"[{i}:a]aresample=44100,aformat=channel_layouts=mono,apad=pad_dur=0.25[p{i}];" for i in range(len(tmp)))
        fc += "".join(f"[p{i}]" for i in range(len(tmp))) + f"concat=n={len(tmp)}:v=0:a=1[o]"
        subprocess.run(["ffmpeg", "-v", "error", "-y", *ins, "-filter_complex", fc, "-map", "[o]", "-b:a", "192k", bruto],
                       check=True)
        for f in tmp:
            os.remove(f)
    n = cortar_pausas(bruto, cortado)
    chars = sum(len(t) for _, t in partes)
    print(f"caracteres: {chars} ({len(partes)} falas) | bruto: {duracao(bruto):.1f} s | cortado: {duracao(cortado):.1f} s ({n} trechos)")


if __name__ == "__main__":
    main()
