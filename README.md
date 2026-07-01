# ObraMax — Backend com Supabase (PostgreSQL) + integração SINAPI (Orçamentador)

Este pacote contém:

- `server.js` — backend Node/Express que expõe as buscas de insumos e
  composições (consultando **exclusivamente o Supabase**) e o
  controle de sincronização com a API do Orçamentador.
- `sync/`, `services/`, `lib/` — camada de sincronização e de acesso
  ao banco (ver "Arquitetura" abaixo).
- `sync.js` — script de linha de comando para sincronizar a base
  manualmente (`node sync.js`), útil também para agendar via cron.
- `db/schema.sql` — script para criar toda a estrutura de tabelas e
  índices no seu projeto Supabase.
- `index.html` — o ObraMax, com um botão **"Sincronizar Base"** na
  tela de Configurações.
- `.env` — contém sua chave da API do Orçamentador e as credenciais
  do Supabase.

## Arquitetura

```
Navegador (index.html)
      │  GET /api/insumos, /api/composicoes  (busca — sempre local)
      ▼
Backend (server.js)
      │  services/catalogoService.js  (única camada que fala com o banco)
      ▼
Supabase (PostgreSQL)  ◄── sync/syncService.js  ◄── sync/orcamentadorClient.js
                                  (só roda durante a sincronização)      │
                                                                          ▼
                                                          API do Orçamentador (SINAPI)
```

- **Buscas do dia a dia** (tela de Insumos) nunca tocam na API do
  Orçamentador — só leem o Supabase, que já tem índices para código,
  descrição, categoria e unidade, respondendo em poucos milissegundos.
- **A API do Orçamentador só é chamada durante a sincronização**,
  disparada pelo botão "Sincronizar Base" ou pelo comando
  `node sync.js`.
- A sincronização é **resumível**: se for interrompida (queda de
  conexão, limite de requisições atingido, etc.), a próxima execução
  continua da página onde parou, em vez de recomeçar do zero — isso é
  controlado pela tabela `sync_state`.
- A sincronização **nunca duplica registros**: cada insumo/composição
  é identificado por `(codigo, uf)` e gravado com `upsert` — registros
  existentes são atualizados, novos são inseridos.
- Toda execução fica registrada na tabela `sync_logs`, visível pelo
  botão "Ver histórico de sincronizações" na tela de Configurações.

## Passo 1 — Criar o projeto no Supabase

1. Crie uma conta gratuita em [supabase.com](https://supabase.com) e
   um novo projeto.
2. No painel do projeto, vá em **SQL Editor → New query**, cole todo
   o conteúdo do arquivo `db/schema.sql` deste pacote e clique em
   **Run**. Isso cria as tabelas `insumos`, `composicoes`,
   `categorias`, `unidades`, `sync_state` e `sync_logs`, já com os
   índices necessários.
3. Vá em **Project Settings → API** e copie:
   - **Project URL** → vai em `SUPABASE_URL`
   - **service_role key** (não a "anon public"!) → vai em
     `SUPABASE_SERVICE_ROLE_KEY`

## Passo 2 — Configurar o backend

Pré-requisito: [Node.js](https://nodejs.org) instalado (versão 18 ou
superior).

1. Renomeie o arquivo `.env` incluído aqui (ou copie o modelo) e
   preencha `SUPABASE_URL` e `SUPABASE_SERVICE_ROLE_KEY` com os
   valores do Passo 1. A chave da API do Orçamentador já vem
   preenchida.
2. Abra um terminal nesta pasta e instale as dependências:
   ```
   npm install
   ```
3. Inicie o backend:
   ```
   npm start
   ```
   Você verá algo como:
   ```
   ObraMax Backend rodando em http://localhost:3000
   Estado padrão: GO
   Chave da API do Orçamentador configurada: sim
   Supabase configurado: sim
   ```

## Passo 3 — Popular a base pela primeira vez

Com o backend rodando, você tem duas opções:

- **Pela interface:** abra `index.html` no navegador, vá em
  **Configurações → Base de dados SINAPI (Supabase)** e clique em
  **"Sincronizar Base"**. Acompanhe o progresso na própria tela.
- **Pelo terminal:**
  ```
  node sync.js
  ```
  (ou `npm run sync`). Para sincronizar outro estado: `node sync.js SP`.

A primeira sincronização pode levar alguns minutos, pois respeita o
limite de requisições da API do Orçamentador (100/hora no plano
gratuito) — o script pausa automaticamente quando necessário e
retoma sozinho. Se você fechar o terminal ou o processo cair no meio,
é só rodar `node sync.js` de novo: ele continua de onde parou.

## Uso diário

1. Deixe o backend rodando (`npm start`) e, em outra janela, abra
   `index.html` no navegador.
2. Na tela de **Configurações → Integração API SINAPI**, o botão de
   dados simulados (mock) deve estar desligado, e o campo de endpoint
   deve apontar para `http://localhost:3000/api`.
3. Todas as buscas na tela de Insumos consultam o Supabase através do
   backend — nada é enviado à API do Orçamentador nesse fluxo.
4. De tempos em tempos (ex: uma vez por mês, já que os preços do
   SINAPI são atualizados mensalmente), clique em **"Sincronizar
   Base"** de novo para atualizar os dados.

## Testando se as credenciais estão corretas

Com o backend rodando, acesse no navegador:
```
http://localhost:3000/api/status
```
Mostra se a chave do Orçamentador e o Supabase estão configurados,
quantos insumos/composições já estão salvos localmente e quando foi a
última sincronização. Para também checar a cota de uso da API do
Orçamentador (isso *conta* como uma chamada à API): 
`http://localhost:3000/api/status?cota=1`.

## Estrutura de segurança

```
Navegador (index.html)  →  Backend local (server.js)  →  Supabase (dados)
      sem credenciais            tem as chaves (.env)         (só o backend acessa)
                                          │
                                          └──► API Orçamentador (só durante a sincronização)
```

Se um dia você quiser publicar o ObraMax online (não só rodar
localmente), o mesmo `server.js` pode ser hospedado em qualquer
serviço Node (Render, Railway, um VPS, etc.) — só ajuste o campo
"Endpoint do backend" nas Configurações do ObraMax para apontar para
a URL pública do seu backend, em vez de `localhost`. O Supabase já é
um serviço hospedado, então nada muda nele.

## Arquivos que NÃO devem ser compartilhados publicamente

- `.env` — contém sua chave de API do Orçamentador e a service role
  key do Supabase. Não suba este arquivo para repositórios públicos
  no GitHub. Ele já está listado no `.gitignore` incluído aqui.

## Endpoints do backend

Busca (consultam só o Supabase):
- `GET /api/insumos?query=&categoria=&uf=`
- `GET /api/composicoes?query=&categoria=&uf=`
- `GET /api/categorias`
- `GET /api/unidades`

Administração:
- `GET /api/status` — chaves configuradas, totais na base local, última sincronização
- `POST /api/sync/iniciar` — `{ uf?, reiniciar? }` — dispara a sincronização em background
- `GET /api/sync/status` — progresso da sincronização em andamento (para polling)
- `GET /api/sync/logs` — histórico de sincronizações

## Camada de código (para quem for mexer no backend)

- `lib/supabaseClient.js` — instância única do client Supabase.
- `lib/normalizacao.js` — converte o formato bruto da API do
  Orçamentador para o formato salvo no banco/usado pelo front-end.
- `services/catalogoService.js` — único lugar que faz `select`/`upsert`
  em `insumos` e `composicoes`. Nenhum outro arquivo deve montar
  queries diretamente nessas tabelas.
- `services/dicionariosService.js` — acesso a `categorias`/`unidades`.
- `services/syncLogService.js` / `services/syncStateService.js` —
  acesso a `sync_logs`/`sync_state`.
- `sync/orcamentadorClient.js` — único arquivo que efetivamente chama
  a API externa do Orçamentador (com controle de intervalo/backoff).
- `sync/syncService.js` — orquestra a sincronização (paginação,
  retomada, upsert, logs).
