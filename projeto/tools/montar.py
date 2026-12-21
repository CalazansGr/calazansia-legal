"""
Junta os quadros renderizados com o audio no MP4 final e apaga os quadros.

Uso:  python tools/montar.py <pasta> <nome-do-video> [--manter-quadros]
      python tools/montar.py <pasta> <nome-do-video> --so-audio   (troca so o audio de um MP4 pronto, sem quadros)

Le <pasta>/frames/%05d.jpg (render/gravar.js) e <pasta>/audio_final.wav (tools/mix.py),
grava <pasta>/<nome-do-video>.mp4 (1080x1920, 30 fps, H.264 + AAC, pronto para o Instagram).
"""
import os
import shutil
import subprocess
import sys


def main():
    if len(sys.argv) < 3:
        sys.exit(__doc__)
    pasta, nome = sys.argv[1], sys.argv[2]
    saida = os.path.join(pasta, nome + ".mp4")
    if "--so-audio" in sys.argv:
        tmp = os.path.join(pasta, "_" + nome + ".mp4")
        subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", saida, "-i", os.path.join(pasta, "audio_final.wav"),
                        "-map", "0:v", "-map", "1:a", "-c:v", "copy", "-c:a", "aac", "-b:a", "192k", "-shortest",
                        "-movflags", "+faststart", tmp], check=True)
        os.replace(tmp, saida)
        print("audio trocado:", saida)
        return
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-framerate", "30", "-i", os.path.join(pasta, "frames", "%05d.jpg"),
                    "-i", os.path.join(pasta, "audio_final.wav"), "-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "19", "-maxrate", "6M", "-bufsize", "12M",
                    "-preset", "medium", "-c:a", "aac", "-b:a", "192k", "-shortest", "-movflags", "+faststart", saida],
                   check=True)
    if "--manter-quadros" not in sys.argv:
        shutil.rmtree(os.path.join(pasta, "frames"), ignore_errors=True)
    print("pronto:", saida)


if __name__ == "__main__":
    main()
