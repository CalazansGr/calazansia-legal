"""
Arruma tudo o que ficou para tras: Drive, producao/, bucket outbox e public.referencias.

Uso:  python tools/arrumar.py            (faz)
      python tools/arrumar.py --simular  (so mostra o que faria)

Pode rodar quantas vezes quiser: so mexe no que precisa. O /start roda no comeco e no fim.
Liga cada pasta de producao/<data>/<nome>/ ao post pelo nome da referencia (ref/nome.txt -> referencias.arquivo).
Post feito sem referencia (ideia do Guilherme): a pasta tem post.txt com o id do post e segue as mesmas regras,
so que sem nada de referencia para apagar ou marcar.

Regras (status de public.posts):
  approved, scheduled, publishing, published  -> guarda o arquivo final no Drive (Meus Videos / Meus Carrosseis),
      apaga a referencia do Drive, marca referencias.status='usada' e apaga a pasta local.
  discarded, expired, failed  -> apaga a pasta local, a copia no outbox e a linha de referencias
      (a referencia volta ao sorteio).
  draft  -> nao mexe no post; so limpa sobras de teste na pasta (teste/, frames/, supabase/, *.clean.txt).
Tambem: referencia marcada 'usada' que ainda esta no Drive e apagada; copia no outbox de post que ja nao
precisa dela e apagada; pasta de producao sem post (sobra de /start interrompido) com mais de 12 h e apagada;
pastas de data vazias somem.
Nunca apaga registros de texto de posts nem metricas. Apagar no G: manda para a lixeira do Drive (30 dias).
A chave do Supabase fica so na memoria (vem da CLI ja logada); nunca e impressa nem gravada.
"""
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
import unicodedata
from datetime import datetime, timedelta, timezone

import requests

REF = "SEU_PROJETO"
URL = f"https://{REF}.supabase.co"
RAIZ = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PROD = os.environ.get("ARRUMAR_PRODUCAO") or os.path.join(RAIZ, "producao")   # variaveis so para teste
DRIVE = os.environ.get("ARRUMAR_DRIVE") or r"G:\Meu Drive\calazansIA"
PASTA_REF = {"reel": "Referências Vídeos", "carousel": "Referências Carrossel"}
PASTA_MEUS = {"reel": "Meus Vídeos", "carousel": "Meus Carrosséis"}
APROVADOS = {"approved", "scheduled", "publishing", "published"}
DESCARTADOS = {"discarded", "expired", "failed"}
PRECISA_OUTBOX = {"draft", "approved", "scheduled", "publishing"}
SOBRAS = ("teste", "frames", "supabase")
BRT = timezone(timedelta(hours=-3))
SIMULAR = "--simular" in sys.argv
feito = []


def log(msg):
    feito.append(msg)
    print(("[simulação] " if SIMULAR else "") + msg)


def chave():
    npx = "npx.cmd" if os.name == "nt" else "npx"
    with tempfile.TemporaryDirectory() as tmp:  # a CLI cria supabase/.temp na pasta onde roda
        r = subprocess.run([npx, "supabase", "projects", "api-keys", "--project-ref", REF, "-o", "json"],
                           capture_output=True, text=True, cwd=tmp)
    try:
        return next(k["api_key"] for k in json.loads(r.stdout) if k.get("name") == "service_role")
    except Exception:
        sys.exit("Não consegui a chave do Supabase pela CLI (está logada?). Nada foi mexido.")


class Banco:
    def __init__(self, key):
        self.h = {"apikey": key, "Authorization": f"Bearer {key}"}

    def get(self, tabela, q):
        r = requests.get(f"{URL}/rest/v1/{tabela}?{q}", headers=self.h, timeout=30)
        r.raise_for_status()
        return r.json()

    def patch(self, tabela, q, dados):
        if not SIMULAR:
            requests.patch(f"{URL}/rest/v1/{tabela}?{q}", headers=self.h, json=dados, timeout=30).raise_for_status()

    def delete(self, tabela, q):
        if not SIMULAR:
            requests.delete(f"{URL}/rest/v1/{tabela}?{q}", headers=self.h, timeout=30).raise_for_status()

    def outbox(self):
        """Lista {post_id: [caminhos]} do bucket outbox."""
        def lista(prefixo):
            r = requests.post(f"{URL}/storage/v1/object/list/outbox", headers=self.h, timeout=30,
                              json={"prefix": prefixo, "limit": 1000, "offset": 0})
            r.raise_for_status()
            return r.json()
        out = {}
        for d in lista(""):
            if d.get("id") is None:  # pasta = post_id
                out[d["name"]] = [f"{d['name']}/{f['name']}" for f in lista(d["name"]) if f.get("id")]
        return out

    def apaga_outbox(self, caminhos):
        if caminhos and not SIMULAR:
            requests.delete(f"{URL}/storage/v1/object/outbox", headers=self.h, json={"prefixes": caminhos},
                            timeout=30).raise_for_status()


def md5(p):
    h = hashlib.md5()
    with open(p, "rb") as f:
        for b in iter(lambda: f.read(1 << 20), b""):
            h.update(b)
    return h.hexdigest()


def slug(s, n=40):
    s = unicodedata.normalize("NFD", s.lower()).encode("ascii", "ignore").decode()
    s = re.sub(r"[^a-z0-9]+", "-", s).strip("-")
    if len(s) > n:  # corta numa palavra inteira
        s = s[:n + 1].rsplit("-", 1)[0]
    return s or "post"


def apaga(p):
    if os.path.exists(p) and not SIMULAR:
        shutil.rmtree(p) if os.path.isdir(p) else os.remove(p)


def pastas_producao():
    """{nome_da_referencia: caminho}, {post_id: caminho} (post.txt, sem referencia) e as pastas soltas."""
    ligadas, diretas, soltas = {}, {}, []
    if not os.path.isdir(PROD):
        return ligadas, diretas, soltas
    for dia in sorted(os.listdir(PROD)):
        d = os.path.join(PROD, dia)
        if not os.path.isdir(d):
            continue
        for nome in sorted(os.listdir(d)):
            p = os.path.join(d, nome)
            n = os.path.join(p, "ref", "nome.txt")
            pt = os.path.join(p, "post.txt")
            if os.path.isdir(p) and os.path.exists(n):
                ligadas[open(n, encoding="utf-8").read().strip()] = p
            elif os.path.isdir(p) and os.path.exists(pt):
                diretas[open(pt, encoding="utf-8").read().strip()] = p
            elif os.path.isdir(p):
                soltas.append(p)
    return ligadas, diretas, soltas


def limpa_sobras(pasta):
    """Rascunho: so tira o que sobrou de teste."""
    for s in SOBRAS:
        if os.path.exists(os.path.join(pasta, s)):
            apaga(os.path.join(pasta, s))
            log(f"sobra apagada: {os.path.relpath(os.path.join(pasta, s), RAIZ)}")
    for f in os.listdir(pasta):
        if f.endswith(".clean.txt"):
            apaga(os.path.join(pasta, f))
            log(f"sobra apagada: {os.path.relpath(os.path.join(pasta, f), RAIZ)}")


def finais(pasta, formato):
    """Arquivo(s) final(is) do post na pasta (fora de ref/)."""
    if formato == "carousel":
        return sorted(os.path.join(pasta, f) for f in os.listdir(pasta) if f.lower().endswith(".png"))
    return [os.path.join(pasta, f) for f in os.listdir(pasta) if f.lower().endswith(".mp4")]


def guarda_no_drive(post, pasta):
    """Copia o final para Meus Videos/Carrosseis e confere byte a byte. Devolve True se guardou."""
    fs = finais(pasta, post["format"])
    if not fs:
        return False
    dia = datetime.fromisoformat(post["created_at"]).astimezone(BRT).strftime("%Y-%m-%d")
    base = os.path.join(DRIVE, PASTA_MEUS[post["format"]], f"{dia}_{slug(post['title'] or 'post')}")
    if post["format"] == "carousel":
        destinos = [(f, os.path.join(base, os.path.basename(f))) for f in fs]
    else:
        destinos = [(max(fs, key=os.path.getsize), base + ".mp4")]
    for src, dst in destinos:
        if os.path.exists(dst) and md5(dst) == md5(src):
            continue
        if not SIMULAR:
            os.makedirs(os.path.dirname(dst), exist_ok=True)
            shutil.copy2(src, dst)
            if md5(dst) != md5(src):
                raise RuntimeError(f"cópia diferente do original: {dst}")
    log(f"guardado no Drive: {os.path.relpath(destinos[0][1], DRIVE) if post['format'] != 'carousel' else os.path.relpath(base, DRIVE)}")
    return True


def main():
    db = Banco(chave())
    posts = {p["id"]: p for p in db.get("posts", "select=id,title,status,format,created_at,outbox_path,outbox_paths,tt_status,tt_outbox_path")}
    refs = db.get("referencias", "select=id,arquivo,formato,status,post_id")
    ligadas, diretas, soltas = pastas_producao()
    usadas_pastas = set()

    for r in refs:
        post = posts.get(r["post_id"])
        pasta = ligadas.get(r["arquivo"])
        ref_drive = os.path.join(DRIVE, PASTA_REF.get(r["formato"], PASTA_REF["reel"]), r["arquivo"])
        if pasta:
            usadas_pastas.add(pasta)
        if post is None:
            continue
        st = post["status"]
        if st in APROVADOS:
            if pasta:
                # confere que a pasta e deste post: a referencia local e igual a do Drive (quando ainda existe)
                local = next((os.path.join(pasta, "ref", f) for f in os.listdir(os.path.join(pasta, "ref"))
                              if f.lower().startswith("ref")), None)
                if local and os.path.exists(ref_drive) and os.path.isfile(local) and md5(local) != md5(ref_drive):
                    log(f"pulei {r['arquivo']}: a referência local não bate com a do Drive")
                    continue
                if not guarda_no_drive(post, pasta):
                    log(f"pulei '{post['title']}': não achei o arquivo final em {pasta}")
                    continue
                apaga(pasta)
                log(f"pasta local apagada: {os.path.relpath(pasta, RAIZ)}")
            if os.path.exists(ref_drive):
                apaga(ref_drive)
                log(f"referência apagada do Drive: {r['arquivo']}")
            if r["status"] != "usada":
                db.patch("referencias", f"id=eq.{r['id']}", {"status": "usada"})
                log(f"referência marcada como usada: {r['arquivo']}")
        elif st in DESCARTADOS:
            if pasta:
                apaga(pasta)
                log(f"pasta local apagada ({st}): {os.path.relpath(pasta, RAIZ)}")
            db.delete("referencias", f"id=eq.{r['id']}")
            log(f"referência volta ao sorteio ({st}): {r['arquivo']}")
        elif st == "draft" and pasta:
            limpa_sobras(pasta)

    # posts sem referencia (pasta com post.txt): mesmas regras, sem referencia para apagar
    for pid, pasta in diretas.items():
        post = posts.get(pid)
        if post is None:
            soltas.append(pasta)
            continue
        st = post["status"]
        if st in APROVADOS:
            if not guarda_no_drive(post, pasta):
                log(f"pulei '{post['title']}': não achei o arquivo final em {pasta}")
                continue
            apaga(pasta)
            log(f"pasta local apagada: {os.path.relpath(pasta, RAIZ)}")
        elif st in DESCARTADOS:
            apaga(pasta)
            log(f"pasta local apagada ({st}): {os.path.relpath(pasta, RAIZ)}")
        elif st == "draft":
            limpa_sobras(pasta)

    # copias no outbox que ja nao servem (post publicado, descartado ou inexistente)
    for pid, caminhos in db.outbox().items():
        p = posts.get(pid)
        if p and p.get("tt_status") in ("pending", "publishing") and p.get("tt_outbox_path"):
            caminhos = [c for c in caminhos if c != p["tt_outbox_path"]]  # ainda vai para o TikTok
        if caminhos and (p is None or p["status"] not in PRECISA_OUTBOX):
            db.apaga_outbox(caminhos)
            log(f"outbox limpo: {pid} ({p['status'] if p else 'sem post'})")

    # pastas de producao sem post (sobra de /start interrompido), com mais de 12 h
    limite = time.time() - 12 * 3600
    for nome, pasta in ligadas.items():
        if pasta not in usadas_pastas:
            soltas.append(pasta)
    for pasta in soltas:
        if os.path.getmtime(pasta) < limite:
            apaga(pasta)
            log(f"pasta sem post apagada: {os.path.relpath(pasta, RAIZ)}")
        else:
            print(f"aviso: pasta sem post (recente, deixei): {os.path.relpath(pasta, RAIZ)}")
    if os.path.isdir(PROD):
        for dia in os.listdir(PROD):
            d = os.path.join(PROD, dia)
            if os.path.isdir(d) and not os.listdir(d) and not SIMULAR:
                os.rmdir(d)
    if os.path.isdir(os.path.join(RAIZ, "supabase", ".temp")):
        apaga(os.path.join(RAIZ, "supabase", ".temp"))

    print(f"arrumação: {len(feito)} ação(ões)" if feito else "arrumação: nada para arrumar")


if __name__ == "__main__":
    main()
