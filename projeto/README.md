# @guilhermecalazans.ia

Repositório do projeto do perfil de conteúdo viral sobre IA, operado pelo Claude.

Aqui fica só o código:
- `painel/`: painel de controle (fila, palavras-chave, métricas, ajustes).
- `render/`: base de vídeo (`modelo.html`, `gravar.js`) e slides; `render/som/` é o banco de sons (efeitos e trilhas do ElevenLabs via `tools/sfx.py`, com `catalogo.json`; bipes sintetizados por `tools/sons.py`).
- `tools/`: produção do vídeo (`voz.py`, `alinhar.py`, `legendas.py`, `sfx.py`, `sons.py`, `mix.py`, `montar.py`), medição (`analisar_video.py` para a imagem, `ouvir.py` para o som: separa voz e fundo e descreve música e efeitos com volume relativo à voz) e arrumação automática (`arrumar.py`: guarda no Drive o que foi publicado, apaga a referência usada e limpa o que ficou para trás).
- `supabase/`: as funções (`functions/`) e o banco (`migrations/`), iguais ao que está no ar.
- `.claude/commands/start.md`: as orientações do comando `/start` (um post por vez, do sorteio da referência ao rascunho no painel).

Vídeos, áudios e a pasta `producao/` ficam fora do Git.

**A documentação ainda não está aqui, de propósito.** Ela continua mudando. Quando estiver tudo certo e o Guilherme der o ok, salvar aqui:
- `docs/ESTRUTURA.md` (estrutura e fluxo);
- um README completo.

Segredos (token da Meta, chaves, senhas) nunca vão para o Git.
