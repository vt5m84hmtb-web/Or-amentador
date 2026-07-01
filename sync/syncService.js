/* ================================================================
   syncService
   ------------------------------------------------------------------
   Orquestra a sincronização completa da base SINAPI:

     API do Orçamentador  →  normalização  →  upsert no Supabase

   Características:
   - Paginada (respeita "limit" por página e o intervalo entre
     chamadas definido em orcamentadorClient).
   - Resumível: antes de começar, lê sync_state para saber em que
     página parou da última vez e continua dali. A cada página
     concluída, grava o progresso — então mesmo que o processo seja
     interrompido no meio, a próxima execução não começa do zero.
   - Evita duplicidade: usa upsert com a constraint única
     (codigo, uf), então registros existentes são ATUALIZADOS e só
     registros novos são INSERIDOS.
   - Gera logs (tabela sync_logs) com o resultado de cada execução.

   Este módulo é usado tanto pelo endpoint POST /api/sync/iniciar do
   server.js (sincronização disparada pelo botão "Sincronizar Base"
   da interface) quanto pelo script de linha de comando sync.js
   (útil para agendar via cron, por exemplo).
================================================================ */
const { buscarPagina } = require('./orcamentadorClient');
const { insumosService, composicoesService } = require('../services/catalogoService');
const { registrarCategorias, registrarUnidades } = require('../services/dicionariosService');
const syncLogService = require('../services/syncLogService');
const syncStateService = require('../services/syncStateService');
const { extrairLista, extrairTotal, normalizarItem } = require('../lib/normalizacao');

const PAGE_LIMIT = Number(process.env.SYNC_PAGE_LIMIT || 100);

const RECURSOS = {
  insumos: { endpoint: 'insumos', service: insumosService },
  composicoes: { endpoint: 'composicoes', service: composicoesService },
};

// Estado em memória só para impedir que duas sincronizações rodem ao
// mesmo tempo neste processo, e para o painel poder mostrar "rodando agora".
const execucaoAtual = { emAndamento: false, recurso: null, uf: null, iniciadoEm: null };

function statusAtual() {
  return { ...execucaoAtual };
}

/**
 * Sincroniza um único recurso ('insumos' ou 'composicoes') para uma UF.
 * @param {{reiniciar?: boolean}} opcoes reiniciar=true ignora o progresso salvo e começa da página 1
 */
async function sincronizarRecurso(recurso, uf, opcoes = {}) {
  const alvo = RECURSOS[recurso];
  if (!alvo) throw new Error(`Recurso desconhecido: ${recurso}`);

  if (opcoes.reiniciar) {
    await syncStateService.reiniciar(recurso, uf);
  }

  const estadoAnterior = await syncStateService.obter(recurso, uf);
  if (estadoAnterior?.concluido && !opcoes.reiniciar) {
    return { pulado: true, motivo: 'já sincronizado; use reiniciar para forçar de novo' };
  }

  let paginaInicial = (estadoAnterior?.ultima_pagina || 0) + 1;
  const log = await syncLogService.iniciar({ recurso, uf, paginaInicial });

  let paginasProcessadas = 0;
  let inseridosOuAtualizados = 0;
  let categoriasVistas = new Set();
  let unidadesVistas = new Set();

  try {
    let pagina = paginaInicial;
    for (;;) {
      const dataBruta = await buscarPagina(alvo.endpoint, { page: pagina, limit: PAGE_LIMIT, uf });
      const listaBruta = extrairLista(dataBruta);
      const total = extrairTotal(dataBruta);

      if (!listaBruta.length) break; // fim da paginação

      const itens = listaBruta.map((item) => normalizarItem(item, uf));
      await alvo.service.upsertLote(itens);

      itens.forEach((i) => {
        if (i.categoria) categoriasVistas.add(i.categoria);
        if (i.unidade) unidadesVistas.add(i.unidade);
      });

      inseridosOuAtualizados += itens.length;
      paginasProcessadas += 1;

      // Salva o progresso IMEDIATAMENTE após cada página, para que uma
      // interrupção no meio não perca o trabalho já feito.
      await syncStateService.salvarProgresso(recurso, uf, {
        ultimaPagina: pagina,
        totalRegistros: total,
        concluido: false,
      });
      await syncLogService.atualizarProgresso(log.id, {
        paginasProcessadas,
        registrosInseridos: inseridosOuAtualizados,
        registrosAtualizados: 0,
      });

      // Página menor que o limite = essa foi a última página
      if (listaBruta.length < PAGE_LIMIT) break;
      if (total && pagina * PAGE_LIMIT >= total) break;

      pagina += 1;
    }

    await syncStateService.salvarProgresso(recurso, uf, {
      ultimaPagina: paginaInicial + paginasProcessadas - 1,
      concluido: true,
    });

    if (categoriasVistas.size) await registrarCategorias([...categoriasVistas]);
    if (unidadesVistas.size) await registrarUnidades([...unidadesVistas]);

    await syncLogService.finalizar(log.id, {
      status: 'concluido',
      mensagem: `${paginasProcessadas} página(s), ${inseridosOuAtualizados} registro(s) processado(s).`,
    });

    return { pulado: false, paginasProcessadas, registros: inseridosOuAtualizados };
  } catch (err) {
    await syncLogService.finalizar(log.id, {
      status: 'erro',
      mensagem: err.message,
    });
    // Não relança "concluido" — o sync_state já reflete a última página
    // que deu certo, então a próxima chamada retoma exatamente daqui.
    throw err;
  }
}

/**
 * Sincroniza tudo (insumos + composições) para a UF informada.
 * Roda em sequência (não em paralelo) para respeitar o limite de
 * requisições da API do Orçamentador.
 */
async function sincronizarTudo(uf = process.env.DEFAULT_ESTADO || 'GO', opcoes = {}) {
  if (execucaoAtual.emAndamento) {
    throw new Error('Já existe uma sincronização em andamento.');
  }
  execucaoAtual.emAndamento = true;
  execucaoAtual.uf = uf;
  execucaoAtual.iniciadoEm = new Date().toISOString();

  const resultado = {};
  try {
    for (const recurso of Object.keys(RECURSOS)) {
      execucaoAtual.recurso = recurso;
      resultado[recurso] = await sincronizarRecurso(recurso, uf, opcoes);
    }
    return resultado;
  } finally {
    execucaoAtual.emAndamento = false;
    execucaoAtual.recurso = null;
  }
}

module.exports = { sincronizarTudo, sincronizarRecurso, statusAtual };
