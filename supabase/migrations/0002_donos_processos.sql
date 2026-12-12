-- Synkra Hub na nuvem — 0002: donos por etapa e processos da empresa (EPIC 09, plano da nuvem).
-- Três tabelas:
--   donos            a TROCA de dono de uma etapa (person_a / person_b / terceiro / auto), uma linha por (projeto, etapa).
--                    O registro (loops/*.yaml) continua sendo o padrão: SEM linha vale o que o YAML diz; apagar a linha = voltar
--                    ao padrão. Começa VAZIA (nenhuma linha de semente: o padrão do registro já reproduz o que existe hoje).
--   processos        o que a empresa faz fora da produção de vídeo (dono, cadência, instrução). Começa vazia; a lista validada
--                    pelo dono entra pela story 09.5 (`python -m autopilot processos-semente` gera supabase/seeds/processos.sql,
--                    que ele cola no SQL Editor depois desta migração), não por esta migração. Um nome por área (`unique`).
--                    `parou_em`: o «parou» de um processo automático (a hora é do banco; só vale com dono = auto).
--   processo_feitos  o «feito» de cada processo em cada período (`2026-12`, `2026-W49`, `2026-12-03`).
-- Rodar no Supabase: SQL Editor → colar este arquivo inteiro → Run. Tudo roda numa transação. Pode rodar de novo sem estragar
-- (tabelas, funções, gatilhos e políticas são recriados); os dados já gravados ficam.
-- Só rode DEPOIS do 0001 (usa `public.pessoas` e `public.e_pessoa()`), e só depois do teste em PGlite
-- (`tests/db/donos.test.ts`) estar verde.
--
-- Quem é quem (igual ao 0001):
--   anon          sem login → não lê nem escreve nada (sem GRANT: «permission denied», não «vazio»).
--   authenticated pessoa logada que também está em `pessoas`: lê e escreve as três tabelas (os dois são administradores:
--                 qualquer um troca dono e edita processo; ser admin em `pessoas` não muda nenhuma regra daqui).
--   service_role  o PC. LÊ as três tabelas (baixa `donos` a cada tick; cópia de segurança) e, SÓ em `donos`, também grava
--                 (insert, update, delete): é o caminho do HUB LOCAL (localhost, sem login) trocar o dono. `processos` e
--                 `processo_feitos` seguem só de leitura para ele. Sem `auth.uid()`, o autor da troca tem de vir informado
--                 (`atualizado_por`, uma linha de `pessoas`): o gatilho recusa a gravação sem autor.
--
-- Quem e quando são do BANCO: `atualizado_por`/`atualizado_em` (donos, processos) e `feito_por`/`feito_em` (processo_feitos)
-- são carimbados por gatilho com `auth.uid()` e o relógio do servidor; o que a página mandar nessas colunas é IGNORADO.
-- Sem sessão (o PC com a chave de serviço, o SQL Editor numa restauração): em `donos` o autor TEM de vir informado e existir em
-- `pessoas` (nada de autor inventado) e a hora é sempre a do servidor; em `processos`/`processo_feitos` os valores que vieram
-- são mantidos (só há escrita por login).
--
-- `responsavel` é a pessoa-chave do PC (`person_a` | `person_b`, as de autopilot/pessoas.py): quem cobra o terceiro e quem recebe a
-- parada do automático. É obrigatório de propósito: a página (09.2) manda quem fez a troca, editável.
-- `dono = 'auto'` («automático») só vale onde há o que disparar; quem decide isso é o PC (registro: `acao` ou `auto_botao`),
-- uma linha `auto` numa etapa sem isso é IGNORADA lá e listada como inválida em `python -m autopilot donos`.

begin;

-- --- donos --------------------------------------------------------------------------------------
create table if not exists public.donos (
  projeto        text not null check (char_length(btrim(projeto)) between 1 and 120),
  etapa          text not null check (char_length(btrim(etapa)) between 1 and 120),
  dono           text not null check (dono in ('person_a', 'person_b', 'terceiro', 'auto')),
  quem           text check (quem is null or char_length(quem) between 1 and 200),
  prazo_dias     integer check (prazo_dias is null or prazo_dias between 1 and 365),   -- null = sem cobrança
  responsavel    text not null check (responsavel in ('person_a', 'person_b')),
  atualizado_por uuid not null references public.pessoas (id) on delete restrict,
  atualizado_em  timestamptz not null default now(),
  primary key (projeto, etapa),
  -- terceirizado tem de dizer COM QUEM (o gatilho zera `quem` e `prazo_dias` nos outros donos)
  check (dono <> 'terceiro' or quem is not null)
);

-- --- processos ----------------------------------------------------------------------------------
create table if not exists public.processos (
  id             uuid primary key default gen_random_uuid(),
  area           text not null check (char_length(btrim(area)) between 1 and 80),
  nome           text not null check (char_length(btrim(nome)) between 1 and 200),
  instrucao      text not null default '' check (char_length(instrucao) <= 4000),
  link           text check (link is null or (char_length(link) <= 2000 and link ~* '^https?://')),
  -- «ambos» = os dois fazem juntos (a revisão de segunda): a pendência é de cada um; um «feito» de qualquer um vale pelos dois
  dono           text not null check (dono in ('person_a', 'person_b', 'terceiro', 'auto', 'ambos')),
  quem           text check (quem is null or char_length(quem) between 1 and 200),
  responsavel    text not null check (responsavel in ('person_a', 'person_b')),
  cadencia       text not null check (cadencia in ('diaria', 'semanal', 'mensal', 'avulsa')),
  dia            integer,                       -- semanal: 1 (segunda) a 7 (domingo) · mensal: dia do mês, 1 a 31
  prazo          date,                          -- só avulsa: até quando
  ativo          boolean not null default true, -- pausar um processo = ativo = false (nunca se perde o histórico)
  parou_em       timestamptz,                   -- só `auto`: alguém marcou «parou» (vira pendência do `responsavel`); null = roda sozinho
  atualizado_por uuid not null references public.pessoas (id) on delete restrict,
  atualizado_em  timestamptz not null default now(),
  check (dono <> 'terceiro' or quem is not null),
  check (parou_em is null or dono = 'auto'),
  -- a lista da semente (story 09.5) entra por `insert … on conflict (area, nome)`: o mesmo nome na mesma área não se repete
  unique (area, nome),
  -- cada cadência diz o que precisa (a comparação com `is not null` evita o «nulo passa no CHECK»)
  check (
    (cadencia = 'diaria'  and dia is null and prazo is null) or
    (cadencia = 'semanal' and dia is not null and dia between 1 and 7 and prazo is null) or
    (cadencia = 'mensal'  and dia is not null and dia between 1 and 31 and prazo is null) or
    (cadencia = 'avulsa'  and dia is null and prazo is not null)
  )
);

-- --- processo_feitos ----------------------------------------------------------------------------
-- `periodo` é texto de formato fixo: mês `2026-12`, semana ISO `2026-W49` ou dia `2026-12-03`. `on delete restrict`: um processo
-- com histórico não se apaga (pausa-se); sem histórico, apaga-se.
create table if not exists public.processo_feitos (
  processo_id uuid not null references public.processos (id) on delete restrict,
  periodo     text not null check (
                periodo ~ '^[0-9]{4}-(0[1-9]|1[0-2])(-(0[1-9]|[12][0-9]|3[01]))?$'
                or periodo ~ '^[0-9]{4}-W(0[1-9]|[1-4][0-9]|5[0-3])$'),
  feito_por   uuid not null references public.pessoas (id) on delete restrict,
  feito_em    timestamptz not null default now(),
  nota        text check (nota is null or char_length(nota) <= 1000),
  primary key (processo_id, periodo)
);

-- --- Gatilhos: autor e hora são do banco, e o resto é arrumado ----------------------------------
create or replace function public.donos_carimbar() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and (new.projeto, new.etapa) is distinct from (old.projeto, old.etapa) then
    raise exception 'a chave do dono (projeto, etapa) não muda: apague esta linha e crie a outra' using errcode = '23514';
  end if;
  new.quem := nullif(btrim(new.quem), '');
  if new.dono <> 'terceiro' then          -- «com quem» e «prazo» só existem para terceirizado
    new.quem := null;
    new.prazo_dias := null;
  end if;
  if auth.uid() is not null then
    new.atualizado_por := auth.uid();
  elsif new.atualizado_por is null then
    -- o PC (service_role) não tem sessão: quem trocou tem de vir informado (o FK confere que existe em `pessoas`)
    raise exception 'a troca de dono sem login precisa de atualizado_por (a pessoa que trocou, de public.pessoas)' using errcode = '23502';
  end if;
  new.atualizado_em := now();
  return new;
end;
$$;

create or replace function public.processos_carimbar() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and new.id is distinct from old.id then
    raise exception 'o id do processo não muda' using errcode = '23514';
  end if;
  new.quem := nullif(btrim(new.quem), '');
  if new.dono <> 'terceiro' then
    new.quem := null;
  end if;
  if new.dono <> 'auto' then              -- «parou» só existe para quem roda sozinho
    new.parou_em := null;
  elsif new.parou_em is not null then
    if tg_op = 'UPDATE' and old.parou_em is not null then
      new.parou_em := old.parou_em;       -- já parado: a hora original fica
    else
      new.parou_em := now();              -- a hora em que alguém marcou «parou» é a do servidor
    end if;
  end if;
  if auth.uid() is not null then
    new.atualizado_por := auth.uid();
    new.atualizado_em := now();
  end if;
  return new;
end;
$$;

create or replace function public.processo_feitos_carimbar() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and (new.processo_id, new.periodo) is distinct from (old.processo_id, old.periodo) then
    raise exception 'a chave do feito (processo, período) não muda: desmarque e marque o outro' using errcode = '23514';
  end if;
  new.nota := nullif(btrim(new.nota), '');
  if auth.uid() is not null then
    new.feito_por := auth.uid();
    new.feito_em := now();
  end if;
  return new;
end;
$$;

drop trigger if exists donos_carimbar on public.donos;
create trigger donos_carimbar before insert or update on public.donos
  for each row execute function public.donos_carimbar();

drop trigger if exists processos_carimbar on public.processos;
create trigger processos_carimbar before insert or update on public.processos
  for each row execute function public.processos_carimbar();

drop trigger if exists processo_feitos_carimbar on public.processo_feitos;
create trigger processo_feitos_carimbar before insert or update on public.processo_feitos
  for each row execute function public.processo_feitos_carimbar();

-- --- Acesso por papel (explícito, como no 0001) -------------------------------------
revoke all on public.donos, public.processos, public.processo_feitos from public, anon, authenticated, service_role;
revoke all on function public.donos_carimbar(), public.processos_carimbar(), public.processo_feitos_carimbar()
  from public, anon, authenticated, service_role;

-- Logado: lê, cria, muda e apaga nas três (a política ainda exige estar em `pessoas`). As colunas de autor e hora entram nos
-- GRANTs de propósito: se a página as mandar, o gatilho as ignora em vez de a página receber um erro por um detalhe que não
-- muda nada. O `id` do processo nasce no banco (não entra no INSERT).
grant select, delete on public.donos, public.processos, public.processo_feitos to authenticated;
grant insert (projeto, etapa, dono, quem, prazo_dias, responsavel, atualizado_por, atualizado_em) on public.donos to authenticated;
grant update (projeto, etapa, dono, quem, prazo_dias, responsavel, atualizado_por, atualizado_em) on public.donos to authenticated;
grant insert (area, nome, instrucao, link, dono, quem, responsavel, cadencia, dia, prazo, ativo, parou_em, atualizado_por, atualizado_em)
  on public.processos to authenticated;
grant update (area, nome, instrucao, link, dono, quem, responsavel, cadencia, dia, prazo, ativo, parou_em, atualizado_por, atualizado_em)
  on public.processos to authenticated;
grant insert (processo_id, periodo, feito_por, feito_em, nota) on public.processo_feitos to authenticated;
grant update (processo_id, periodo, feito_por, feito_em, nota) on public.processo_feitos to authenticated;

-- service_role (o PC): lê as três; grava só `donos` (o hub local troca o dono pelo PC). `processos` e `processo_feitos`: só leitura.
grant select on public.donos, public.processos, public.processo_feitos to service_role;
grant insert, update, delete on public.donos to service_role;

-- --- RLS ---------------------------------------------------------------------------------------
alter table public.donos           enable row level security;
alter table public.processos       enable row level security;
alter table public.processo_feitos enable row level security;

drop policy if exists donos_select on public.donos;
create policy donos_select on public.donos for select to authenticated using (public.e_pessoa());
drop policy if exists donos_insert on public.donos;
create policy donos_insert on public.donos for insert to authenticated with check (public.e_pessoa());
drop policy if exists donos_update on public.donos;
create policy donos_update on public.donos for update to authenticated using (public.e_pessoa()) with check (public.e_pessoa());
drop policy if exists donos_delete on public.donos;
create policy donos_delete on public.donos for delete to authenticated using (public.e_pessoa());

drop policy if exists processos_select on public.processos;
create policy processos_select on public.processos for select to authenticated using (public.e_pessoa());
drop policy if exists processos_insert on public.processos;
create policy processos_insert on public.processos for insert to authenticated with check (public.e_pessoa());
drop policy if exists processos_update on public.processos;
create policy processos_update on public.processos for update to authenticated using (public.e_pessoa()) with check (public.e_pessoa());
drop policy if exists processos_delete on public.processos;
create policy processos_delete on public.processos for delete to authenticated using (public.e_pessoa());

drop policy if exists processo_feitos_select on public.processo_feitos;
create policy processo_feitos_select on public.processo_feitos for select to authenticated using (public.e_pessoa());
drop policy if exists processo_feitos_insert on public.processo_feitos;
create policy processo_feitos_insert on public.processo_feitos for insert to authenticated with check (public.e_pessoa());
drop policy if exists processo_feitos_update on public.processo_feitos;
create policy processo_feitos_update on public.processo_feitos for update to authenticated
  using (public.e_pessoa()) with check (public.e_pessoa());
drop policy if exists processo_feitos_delete on public.processo_feitos;
create policy processo_feitos_delete on public.processo_feitos for delete to authenticated using (public.e_pessoa());

commit;
