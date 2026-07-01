-- ================================================================
-- ObraMax — Schema do banco de dados (Supabase / PostgreSQL)
-- ------------------------------------------------------------------
-- Este script cria toda a estrutura usada para armazenar localmente
-- (dentro do seu projeto Supabase) os dados que hoje vêm da API do
-- Orçamentador (SINAPI): insumos, composições, categorias, unidades,
-- além do controle de sincronização (logs e progresso resumível).
--
-- Como aplicar:
--   1. Abra o painel do seu projeto em https://supabase.com
--   2. Vá em "SQL Editor" → "New query"
--   3. Cole todo o conteúdo deste arquivo e clique em "Run"
--
-- Este script é idempotente (pode ser rodado mais de uma vez sem
-- duplicar nada) graças aos "IF NOT EXISTS" / "ON CONFLICT".
-- ================================================================

-- Extensão usada para acelerar buscas por texto (ILIKE '%termo%')
-- em descrição de insumos/composições, com índice GIN.
create extension if not exists pg_trgm;

-- ----------------------------------------------------------------
-- Tabela: categorias
-- Guarda o conjunto de categorias/grupos encontrados nos insumos e
-- composições retornados pela API (ex: "Alvenaria", "Concreto"...).
-- Alimentada automaticamente durante a sincronização.
-- ----------------------------------------------------------------
create table if not exists categorias (
  id          bigserial primary key,
  nome        text not null unique,
  criado_em   timestamptz not null default now()
);

-- ----------------------------------------------------------------
-- Tabela: unidades
-- Guarda o conjunto de unidades de medida encontradas (m², kg, h...).
-- ----------------------------------------------------------------
create table if not exists unidades (
  id          bigserial primary key,
  sigla       text not null unique,
  criado_em   timestamptz not null default now()
);

-- ----------------------------------------------------------------
-- Tabela: insumos
-- Espelho local dos insumos SINAPI trazidos pela API do Orçamentador.
-- "codigo" + "uf" formam a chave natural de um insumo (o mesmo código
-- pode ter preços diferentes em estados diferentes).
-- ----------------------------------------------------------------
create table if not exists insumos (
  id              bigserial primary key,
  codigo          text not null,
  uf              text not null default 'GO',
  descricao       text not null default '',
  categoria       text,
  unidade         text,
  preco           numeric(14,4) not null default 0,
  tipo            text not null default 'materiais' check (tipo in ('materiais','mao_obra','equipamentos')),
  origem_raw      jsonb,                 -- payload bruto da API, guardado para auditoria/futuro uso
  criado_em       timestamptz not null default now(),
  atualizado_em   timestamptz not null default now(),
  constraint uq_insumos_codigo_uf unique (codigo, uf)
);

-- ----------------------------------------------------------------
-- Tabela: composicoes
-- Mesma ideia de "insumos", para composições SINAPI.
-- ----------------------------------------------------------------
create table if not exists composicoes (
  id              bigserial primary key,
  codigo          text not null,
  uf              text not null default 'GO',
  descricao       text not null default '',
  categoria       text,
  unidade         text,
  preco           numeric(14,4) not null default 0,
  tipo            text not null default 'materiais' check (tipo in ('materiais','mao_obra','equipamentos')),
  origem_raw      jsonb,
  criado_em       timestamptz not null default now(),
  atualizado_em   timestamptz not null default now(),
  constraint uq_composicoes_codigo_uf unique (codigo, uf)
);

-- ----------------------------------------------------------------
-- Índices para pesquisa rápida (código, descrição, categoria, unidade)
-- ----------------------------------------------------------------
create index if not exists idx_insumos_codigo       on insumos (codigo);
create index if not exists idx_insumos_uf            on insumos (uf);
create index if not exists idx_insumos_categoria     on insumos (categoria);
create index if not exists idx_insumos_unidade       on insumos (unidade);
create index if not exists idx_insumos_tipo          on insumos (tipo);
create index if not exists idx_insumos_descricao_trgm on insumos using gin (descricao gin_trgm_ops);

create index if not exists idx_composicoes_codigo       on composicoes (codigo);
create index if not exists idx_composicoes_uf            on composicoes (uf);
create index if not exists idx_composicoes_categoria     on composicoes (categoria);
create index if not exists idx_composicoes_unidade       on composicoes (unidade);
create index if not exists idx_composicoes_tipo          on composicoes (tipo);
create index if not exists idx_composicoes_descricao_trgm on composicoes using gin (descricao gin_trgm_ops);

-- ----------------------------------------------------------------
-- Tabela: sync_state
-- Guarda o "ponto onde parou" de cada sincronização (recurso + uf).
-- É o que permite retomar a sincronização de onde parou caso ela
-- seja interrompida (queda de conexão, limite de requisições, etc).
-- ----------------------------------------------------------------
create table if not exists sync_state (
  recurso         text not null check (recurso in ('insumos','composicoes')),
  uf              text not null,
  ultima_pagina   integer not null default 0,   -- última página CONCLUÍDA com sucesso
  concluido       boolean not null default false,
  total_registros integer,                      -- total informado pela API (se disponível)
  atualizado_em   timestamptz not null default now(),
  primary key (recurso, uf)
);

-- ----------------------------------------------------------------
-- Tabela: sync_logs
-- Histórico de execuções de sincronização, para auditoria/depuração.
-- ----------------------------------------------------------------
create table if not exists sync_logs (
  id                    bigserial primary key,
  recurso               text not null check (recurso in ('insumos','composicoes')),
  uf                    text not null,
  status                text not null default 'em_andamento'
                          check (status in ('em_andamento','concluido','erro','interrompido')),
  pagina_inicial        integer not null default 0,
  paginas_processadas   integer not null default 0,
  registros_inseridos   integer not null default 0,
  registros_atualizados integer not null default 0,
  mensagem              text,
  iniciado_em           timestamptz not null default now(),
  finalizado_em         timestamptz
);

create index if not exists idx_sync_logs_recurso_uf on sync_logs (recurso, uf);
create index if not exists idx_sync_logs_iniciado_em on sync_logs (iniciado_em desc);

-- ----------------------------------------------------------------
-- Função + triggers: mantêm "atualizado_em" sempre em dia em UPDATEs
-- ----------------------------------------------------------------
create or replace function set_atualizado_em()
returns trigger as $$
begin
  new.atualizado_em = now();
  return new;
end;
$$ language plpgsql;

drop trigger if exists trg_insumos_atualizado_em on insumos;
create trigger trg_insumos_atualizado_em
  before update on insumos
  for each row execute function set_atualizado_em();

drop trigger if exists trg_composicoes_atualizado_em on composicoes;
create trigger trg_composicoes_atualizado_em
  before update on composicoes
  for each row execute function set_atualizado_em();

-- ================================================================
-- Fim do schema.
-- Observação sobre segurança (RLS):
-- Este backend acessa o Supabase usando a SERVICE ROLE KEY (só no
-- servidor, nunca no navegador), que ignora Row Level Security por
-- padrão. Não é necessário criar policies de RLS para o funcionamento
-- do backend. Se quiser, pode ativar RLS nestas tabelas e negar tudo
-- para o público (anon key) — o backend continuará funcionando
-- normalmente, pois usa a service role key.
-- ================================================================
