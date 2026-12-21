-- O Guilherme avisa no perfil que todo o conteudo e sobre/feito com IA: posts saem sem o rotulo de IA do Instagram.
alter table public.posts alter column ai_label set default false;
