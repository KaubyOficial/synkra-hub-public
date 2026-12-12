-- Synkra Hub na nuvem — 0001: as 5 tabelas, o acesso de cada papel e a RLS (story 08.1; `links` entrou na 08.2).
-- Rodar no Supabase: SQL Editor → colar este arquivo inteiro → Run. Tudo roda numa transação:
-- se algo falhar, nada fica pela metade.
--
-- Quem é quem:
--   anon          chave pública do site SEM login → não tem acesso a nada (NFR1).
--   authenticated pessoa logada. Só vale se também estiver em public.pessoas (defesa em
--                 profundidade: se um dia o cadastro aberto for religado por engano, uma conta
--                 estranha continua sem ler nem inserir nada).
--   service_role  o trabalhador do PC (chave só no .env dele). Ignora a RLS, então o que ele pode
--                 é definido só pelos GRANTs abaixo, que são explícitos e não dependem do padrão
--                 do Supabase.
-- Sem realtime: a página consulta a cada 20 s.

begin;

-- --- Tabelas -----------------------------------------------------------------

-- Uma linha por pessoa que pode entrar. O id é o da conta em Authentication → Users.
create table public.pessoas (
  id        uuid primary key references auth.users on delete cascade,
  nome      text not null check (char_length(btrim(nome)) between 1 and 120),
  apelidos  text[] not null default '{}',   -- como o registro chama a pessoa em `quem` (ex.: {"a sócia"})
  admin     boolean not null default false
);

-- A última leitura de cada resposta da API do hub. chave = o caminho (ex.: /autopilot/inbox).
create table public.snapshot (
  chave         text primary key check (char_length(chave) between 1 and 300),
  dados         jsonb not null,
  atualizado_em timestamptz not null default now()
);

-- A fila de cliques: o site insere, o PC executa e devolve o resultado.
-- id cresce sempre (identidade): é ele que dá a ordem de criação, sem depender de relógio.
create table public.comandos (
  id           bigint generated always as identity primary key,
  criado_por   uuid not null references public.pessoas (id) on delete cascade,
  criado_em    timestamptz not null default now(),      -- carimbado pelo servidor; o cliente não consegue gravar
  tipo         text not null check (tipo in ('acao', 'hub', 'abrir_link')),
  nome         text not null check (char_length(nome) between 1 and 200),
  projeto      text check (char_length(projeto) <= 200),
  item         text check (char_length(item) <= 200),
  args         jsonb not null default '{}' check (jsonb_typeof(args) = 'object' and char_length(args::text) <= 16000),
  status       text not null default 'pendente' check (status in ('pendente', 'executando', 'feito', 'erro')),
  mensagem     text,
  executado_em timestamptz
);

-- A consulta do trabalhador: os pendentes, do mais antigo para o mais novo (ordem de id).
create index comandos_pendentes on public.comandos (id) where status = 'pendente';

-- Uma linha só (id = 1): o PC avisa que está vivo e em que modo o daemon está.
create table public.batimento (
  id      integer primary key default 1 check (id = 1),
  visto_em timestamptz not null default now(),
  daemon  text not null check (daemon in ('solto', 'pausado')),
  versao  text
);

-- Os endereços PERMANENTES (story 08.2; decisão de projeto: link online que abre com o PC desligado).
-- É o ÚNICO lugar da nuvem onde mora uma URL: o snapshot, os comandos e o estado do PC nunca levam endereço.
-- Só sobe o que o PC deixa subir (https público, sem segredo dentro; a planilha do Google bem formada SOBE, é a única exceção:
-- o id dela é o único dado «protegido» que passa; caminho do PC, localhost e rede interna nunca sobem);
-- o `check` abaixo é a 2ª trava: o banco recusa o que não for https de uma linha só e sem espaço.
-- A chave cobre os dois tipos de link com as mesmas 3 colunas:
--   link de ITEM    projeto = o projeto do registro (ex. 'beta'), item = o código (ex. 'J.011'), nome = o link ('doc_roteiro')
--   link de PROJETO projeto = o id do projeto no hub-data (ex. 'synkra-hub'), item = '' (vazio), nome = o id do link
--                   ('synkra-hub:link:0'); `rotulo` leva o título do link, para o site conferir que o endereço é do
--                   link que ele está mostrando (o número do id muda se alguém acrescentar um link no meio da lista).
create table public.links (
  projeto       text not null check (char_length(projeto) between 1 and 200),
  item          text not null default '' check (char_length(item) <= 200),
  nome          text not null check (char_length(nome) between 1 and 200),
  url           text not null check (char_length(url) <= 508 and url ~ '^https://[^[:space:]<>"'']{4,}$'),   -- 8 de «https://» + 500
  rotulo        text check (char_length(rotulo) <= 300),
  atualizado_em timestamptz not null default now(),
  primary key (projeto, item, nome)
);

-- --- Quem é "logado" ---------------------------------------------------------
-- Logado de verdade = tem sessão E está em pessoas. SECURITY DEFINER lê pessoas sem passar pela RLS
-- dela mesma (senão a política de pessoas chamaria a si própria em loop). search_path vazio: nenhum
-- objeto é resolvido por nome solto. A função devolve só sim/não sobre o próprio chamador.
create function public.e_pessoa() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.pessoas p where p.id = auth.uid());
$$;

-- --- Acesso por papel (explícito; não confiar nos padrões do Supabase) -------
revoke all on all tables in schema public from public, anon, authenticated, service_role;
revoke all on all sequences in schema public from public, anon, authenticated, service_role;
revoke all on all functions in schema public from public, anon, authenticated, service_role;
-- Objetos criados depois por este papel já nascem sem acesso para anon/authenticated.
alter default privileges in schema public revoke all on tables from anon, authenticated;
alter default privileges in schema public revoke all on sequences from anon, authenticated;
alter default privileges in schema public revoke all on functions from public, anon, authenticated;

-- A RLS precisa chamar a função como o papel logado. anon e público não chamam.
grant execute on function public.e_pessoa() to authenticated;

-- Logado: lê as 5 tabelas (a política abaixo ainda exige estar em pessoas).
grant select on public.pessoas, public.snapshot, public.comandos, public.batimento, public.links to authenticated;
-- Logado: só INSERT em comandos, e só nestas colunas. id, criado_em, mensagem e executado_em ficam
-- de fora de propósito: o servidor preenche (identidade / default) e o cliente não consegue mandar
-- valor. status entra no grant só para a política poder recusar o que não for 'pendente'.
-- Não há UPDATE nem DELETE em nada para o logado.
grant insert (criado_por, tipo, nome, projeto, item, args, status) on public.comandos to authenticated;

-- service_role (o PC). snapshot e batimento: o upsert do PostgREST (INSERT ... ON CONFLICT DO UPDATE)
-- precisa de select + insert + update; o snapshot também apaga linha por chave.
grant select, insert, update, delete on public.snapshot to service_role;
grant select, insert, update on public.batimento to service_role;
-- links: o upsert do PostgREST (select + insert + update, com a chave dentro do SET) e o delete do link que sumiu.
-- O logado só lê: nenhuma escrita (nem insert) em links.
grant select, insert, update, delete on public.links to service_role;
-- pessoas: o PC lê (08.3 valida criado_por); quem cria as contas é o painel do Supabase.
grant select, insert, update, delete on public.pessoas to service_role;
-- comandos: lê e só muda o andamento (status, mensagem, executado_em); quem pediu, quando e o quê
-- nunca mudam. Pode apagar pedidos antigos (limpeza do histórico).
grant select, delete on public.comandos to service_role;
grant update (status, mensagem, executado_em) on public.comandos to service_role;

-- --- RLS ---------------------------------------------------------------------
alter table public.pessoas   enable row level security;
alter table public.snapshot  enable row level security;
alter table public.comandos  enable row level security;
alter table public.batimento enable row level security;
alter table public.links     enable row level security;

create policy pessoas_select on public.pessoas for select to authenticated
  using (public.e_pessoa());
create policy snapshot_select on public.snapshot for select to authenticated
  using (public.e_pessoa());
create policy batimento_select on public.batimento for select to authenticated
  using (public.e_pessoa());
create policy comandos_select on public.comandos for select to authenticated
  using (public.e_pessoa());
create policy links_select on public.links for select to authenticated
  using (public.e_pessoa());

-- Inserir um comando: só em nome de si mesmo, nascendo pendente, e só estando em pessoas.
create policy comandos_insert on public.comandos for insert to authenticated
  with check (public.e_pessoa() and criado_por = auth.uid() and status = 'pendente');

commit;
