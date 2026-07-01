/* ================================================================
   ObraMax Backend — Proxy seguro + camada de dados (Supabase)
   ------------------------------------------------------------------
   O que mudou em relação à versão anterior:

   Antes: toda busca (/api/insumos, /api/composicoes) chamava a API
   do Orçamentador em tempo real (com um cache em memória de alguns
   minutos, que se perdia a cada reinício do servidor).

   Agora: os dados do SINAPI (insumos e composições) vivem em um
   banco Postgres no Supabase, com índices dedicados para busca por
   código, descrição, categoria e unidade. As rotas de busca abaixo
   consultam SOMENTE o Supabase — nunca a API do Orçamentador.

   A API do Orçamentador só é chamada durante a SINCRONIZAÇÃO
   (sync/syncService.js), disparada pelo botão "Sincronizar Base" na
   tela de Configurações do ObraMax (ou via `node sync.js` no
   terminal). Isso separa completamente "consumir a API" (raro, sob
   demanda/agendado) de "pesquisar dados" (frequente, instantâneo).

   A chave da API do Orçamentador e as credenciais do Supabase nunca
   são enviadas ao navegador — tudo fica no .env, lido apenas aqui.
================================================================ */

require('dotenv').config();
const express = require('express');
const cors = require('cors');

const { insumosService, composicoesService } = require('./services/catalogoService');
const { listarCategorias, listarUnidades } = require('./services/dicionariosService');
const syncLogService = require('./services/syncLogService');
const syncStateService = require('./services/syncStateService');
const { sincronizarTudo, statusAtual } = require('./sync/syncService');
const { buscarUsage } = require('./sync/orcamentadorClient');

const app = express();
const PORT = process.env.PORT || 3000;
const DEFAULT_ESTADO = process.env.DEFAULT_ESTADO || 'GO';

if (!process.env.ORCAMENTADOR_API_KEY) {
  console.error('\n[AVISO] ORCAMENTADOR_API_KEY não encontrada no .env — a sincronização vai falhar até você configurá-la. As buscas continuam funcionando normalmente com os dados já sincronizados.\n');
}
if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) {
  console.error('\n[ERRO] SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY não encontrados no .env — o servidor vai iniciar, mas nenhuma busca ou sincronização vai funcionar. Veja o README.md.\n');
}

app.use(cors());
app.use(express.json());

// Log simples de cada requisição recebida
app.use((req, _res, next) => {
  console.log(`[${new Date().toISOString()}] ${req.method} ${req.originalUrl}`);
  next();
});

/* ----------------------------------------------------------------
   Rotas de BUSCA — usadas pelo front-end (mesma assinatura de antes)
   Consultam exclusivamente o Supabase.
---------------------------------------------------------------- */

// GET /api/insumos?query=&categoria=&uf=
app.get('/api/insumos', async (req, res) => {
  try {
    const { query = '', categoria = '', uf = DEFAULT_ESTADO } = req.query;
    const itens = await insumosService.buscar({ query, categoria, uf });
    res.json(itens);
  } catch (err) {
    console.error('Erro em /api/insumos:', err.message);
    res.status(500).json({ erro: err.message });
  }
});

// GET /api/composicoes?query=&categoria=&uf=
app.get('/api/composicoes', async (req, res) => {
  try {
    const { query = '', categoria = '', uf = DEFAULT_ESTADO } = req.query;
    const itens = await composicoesService.buscar({ query, categoria, uf });
    res.json(itens);
  } catch (err) {
    console.error('Erro em /api/composicoes:', err.message);
    res.status(500).json({ erro: err.message });
  }
});

// GET /api/categorias — categorias já conhecidas (para filtros da UI)
app.get('/api/categorias', async (_req, res) => {
  try {
    res.json(await listarCategorias());
  } catch (err) {
    res.status(500).json({ erro: err.message });
  }
});

// GET /api/unidades — unidades já conhecidas
app.get('/api/unidades', async (_req, res) => {
  try {
    res.json(await listarUnidades());
  } catch (err) {
    res.status(500).json({ erro: err.message });
  }
});

/* ----------------------------------------------------------------
   Rotas de STATUS — informações administrativas
---------------------------------------------------------------- */

// GET /api/status — visão geral: base local (Supabase) + última sincronização
app.get('/api/status', async (req, res) => {
  try {
    const uf = req.query.uf || DEFAULT_ESTADO;
    const [totalInsumos, totalComposicoes, ultimosLogs] = await Promise.all([
      insumosService.contar(uf),
      composicoesService.contar(uf),
      syncLogService.ultimoPorRecurso(),
    ]);

    const resposta = {
      ok: true,
      chave_configurada: Boolean(process.env.ORCAMENTADOR_API_KEY),
      supabase_configurado: Boolean(process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY),
      base_local: { uf, total_insumos: totalInsumos, total_composicoes: totalComposicoes },
      ultima_sincronizacao: ultimosLogs,
      sincronizacao_em_andamento: statusAtual(),
    };

    // Só consulta a cota da API externa se explicitamente pedido
    // (?cota=1), já que isso conta como uma chamada à API — e a regra
    // é usar a API somente durante a sincronização, não em toda
    // checagem de status.
    if (req.query.cota === '1') {
      try {
        resposta.cota_api = await buscarUsage();
      } catch (err) {
        resposta.cota_api_erro = err.message;
      }
    }

    res.json(resposta);
  } catch (err) {
    res.status(500).json({ ok: false, erro: err.message });
  }
});

/* ----------------------------------------------------------------
   Rotas de SINCRONIZAÇÃO — único ponto que chama a API do Orçamentador
---------------------------------------------------------------- */

// POST /api/sync/iniciar  { uf?, reiniciar? }
// Dispara a sincronização em background e responde na hora — o
// front-end acompanha o progresso fazendo polling em /api/sync/status.
app.post('/api/sync/iniciar', async (req, res) => {
  const uf = (req.body?.uf || DEFAULT_ESTADO).toUpperCase();
  const reiniciar = Boolean(req.body?.reiniciar);

  if (statusAtual().emAndamento) {
    return res.status(409).json({ ok: false, erro: 'Já existe uma sincronização em andamento.' });
  }

  // Não usamos "await" aqui de propósito: a sincronização pode levar
  // minutos (por causa do limite de requisições da API), então a
  // resposta HTTP volta imediatamente e o progresso é consultado à
  // parte via GET /api/sync/status.
  sincronizarTudo(uf, { reiniciar }).catch((err) => {
    console.error('Sincronização falhou:', err.message);
  });

  res.json({ ok: true, mensagem: `Sincronização iniciada para ${uf}.` });
});

// GET /api/sync/status — progresso atual + resumo da última execução por recurso
app.get('/api/sync/status', async (_req, res) => {
  try {
    const [ultimosLogs, progresso] = await Promise.all([
      syncLogService.ultimoPorRecurso(),
      Promise.all([
        syncStateService.obter('insumos', DEFAULT_ESTADO),
        syncStateService.obter('composicoes', DEFAULT_ESTADO),
      ]),
    ]);
    res.json({
      ok: true,
      em_andamento: statusAtual(),
      ultimos_logs: ultimosLogs,
      progresso: { insumos: progresso[0], composicoes: progresso[1] },
    });
  } catch (err) {
    res.status(500).json({ ok: false, erro: err.message });
  }
});

// GET /api/sync/logs — histórico de sincronizações
app.get('/api/sync/logs', async (_req, res) => {
  try {
    res.json(await syncLogService.listarRecentes(30));
  } catch (err) {
    res.status(500).json({ erro: err.message });
  }
});

app.get('/', (_req, res) => {
  res.send('ObraMax Backend rodando. Endpoints: /api/insumos, /api/composicoes, /api/status, /api/sync/iniciar');
});

app.listen(PORT, () => {
  console.log(`\nObraMax Backend rodando em http://localhost:${PORT}`);
  console.log(`Estado padrão: ${DEFAULT_ESTADO}`);
  console.log(`Chave da API do Orçamentador configurada: ${process.env.ORCAMENTADOR_API_KEY ? 'sim' : 'NÃO'}`);
  console.log(`Supabase configurado: ${process.env.SUPABASE_URL ? 'sim' : 'NÃO'}\n`);
});
