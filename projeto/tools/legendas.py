"""
Transforma palavras.json (tools/alinhar.py) nas legendas queimadas do video.

Uso:  python tools/legendas.py <pasta> [--max-palavras 3] [--max-letras 17]

Le <pasta>/palavras.json e, se existir, <pasta>/trocas.json, e grava <pasta>/legendas.js com
`const CH=[[{w,s,e},...],...]` (grupos de palavras que aparecem juntos), usado por render/modelo.html.

trocas.json corrige o que o Whisper escreveu errado:
  {"palavras": {"Gary": "Garry", "leu": "lê o"},
   "juntar":   [["três", "plugins", "3PLUGINS"]],
   "apagar":   [["4", 28.16]]}
- "palavras": troca uma palavra por outra (pontuacao no fim e mantida), ja com os pedacos juntados.
- "juntar": sequencia de palavras (sem pontuacao, sem diferenca de maiuscula) que vira uma so.
- "apagar": palavra que o Whisper inventou (nao foi falada), com o instante aproximado em que aparece
  no palavras.json (tolerancia de 0,3 s). A pontuacao dela passa para a palavra anterior.
Pedacos que o Whisper separa ("plug" + "-ins", "53" + "%") ja sao juntados sozinhos.
"""
import argparse
import json
import os
import re


def limpa(s):
    return re.sub(r"[^\wÀ-ÿ%]", "", s).lower()


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("pasta")
    ap.add_argument("--max-palavras", type=int, default=3)
    ap.add_argument("--max-letras", type=int, default=17)
    a = ap.parse_args()
    w = json.load(open(os.path.join(a.pasta, "palavras.json"), encoding="utf-8"))
    tp = os.path.join(a.pasta, "trocas.json")
    trocas = json.load(open(tp, encoding="utf-8")) if os.path.exists(tp) else {}

    for p, t in trocas.get("apagar", []):
        for i, x in enumerate(w):
            if limpa(x["w"]) == limpa(str(p)) and abs(x["s"] - t) < 0.3:
                pont = re.search(r"[.,:;?!]*$", x["w"]).group(0)
                if i and pont and not re.search(r"[.,:;?!]$", w[i - 1]["w"]):
                    w[i - 1]["w"] += pont
                del w[i]
                break
        else:
            print("aviso: nao achei para apagar:", p, t)

    out = []
    for x in w:
        t = x["w"]
        if out and (t.startswith("-") or t == "%"):
            out[-1]["w"] += t.lstrip("-")
            out[-1]["e"] = x["e"]
            continue
        out.append({"w": t, "s": x["s"], "e": x["e"]})
    for o in out:  # trocas depois de juntar os pedacos ("palavrachave" -> "palavra-chave" tambem funciona)
        m = re.match(r"^(.*?)([.,:;?!]*)$", o["w"])
        base, pont = m.group(1), m.group(2)
        o["w"] = trocas.get("palavras", {}).get(base, base) + pont

    for seq in trocas.get("juntar", []):
        alvo, novo = [limpa(p) for p in seq[:-1]], seq[-1]
        i = 0
        while i <= len(out) - len(alvo):
            if [limpa(o["w"]) for o in out[i:i + len(alvo)]] == alvo:
                pont = re.search(r"[.,:;?!]*$", out[i + len(alvo) - 1]["w"]).group(0)
                out[i:i + len(alvo)] = [{"w": novo + pont, "s": out[i]["s"], "e": out[i + len(alvo) - 1]["e"]}]
            i += 1

    # cada frase (ate pontuacao) vira o menor numero de grupos que cabe nos limites, com tamanhos
    # equilibrados: nada de palavra sozinha no fim ("coloca a pagina no | ar.")
    frases, cur = [], []
    for x in out:
        cur.append(x)
        if x["w"][-1] in ".,:;?!":
            frases.append(cur)
            cur = []
    if cur:
        frases.append(cur)

    def cabe(g):
        return len(g) <= a.max_palavras and (len(g) == 1 or len(" ".join(c["w"] for c in g)) <= a.max_letras)

    def dividir(f):
        n = len(f)
        melhor = {n: (0, 0, [])}  # i -> (grupos, maior grupo em letras, cortes)
        for i in range(n - 1, -1, -1):
            op = []
            for j in range(i + 1, n + 1):
                if not cabe(f[i:j]):
                    break
                k, m, c = melhor[j]
                op.append((k + 1, max(m, len(" ".join(x["w"] for x in f[i:j]))), [j] + c))
            melhor[i] = min(op)
        cortes, i, gs = melhor[0][2], 0, []
        for j in cortes:
            gs.append(f[i:j])
            i = j
        return gs

    grupos = [g for f in frases for g in dividir(f)]
    with open(os.path.join(a.pasta, "legendas.js"), "w", encoding="utf-8") as f:
        f.write("const CH=" + json.dumps(grupos, ensure_ascii=False) + ";")
    print(len(out), "palavras,", len(grupos), "grupos")
    print(" | ".join(" ".join(c["w"] for c in g) for g in grupos))


if __name__ == "__main__":
    main()
