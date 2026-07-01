/* ================================================================
   syncLogService
   ------------------------------------------------------------------
   CRUD simples sobre a tabela "sync_logs", usada para dar
   visibilidade (no botão "Sincronizar Base" da UI) do que aconteceu
   em cada execução da sincronização.
================================================================ */
const { supabase } = require('../lib/supabaseClient');

async function iniciar({ recurso, uf, paginaInicial }) {
  const { data, error } = await supabase
    .from('sync_logs')
    .insert({ recurso, uf, pagina_inicial: paginaInicial, status: 'em_andamento' })
    .select()
    .single();
  if (error) throw error;
  return data;
}

async function atualizarProgresso(id, { paginasProcessadas, registrosInseridos, registrosAtualizados }) {
  const { error } = await supabase
    .from('sync_logs')
    .update({
      paginas_processadas: paginasProcessadas,
      registros_inseridos: registrosInseridos,
      registros_atualizados: registrosAtualizados,
    })
    .eq('id', id);
  if (error) throw error;
}

async function finalizar(id, { status, mensagem }) {
  const { error } = await supabase
    .from('sync_logs')
    .update({ status, mensagem, finalizado_em: new Date().toISOString() })
    .eq('id', id);
  if (error) throw error;
}

async function listarRecentes(limit = 20) {
  const { data, error } = await supabase
    .from('sync_logs')
    .select('*')
    .order('iniciado_em', { ascending: false })
    .limit(limit);
  if (error) throw error;
  return data ?? [];
}

async function ultimoPorRecurso() {
  const { data, error } = await supabase
    .from('sync_logs')
    .select('*')
    .order('iniciado_em', { ascending: false })
    .limit(50);
  if (error) throw error;
  const porRecurso = {};
  for (const log of data ?? []) {
    const chave = `${log.recurso}:${log.uf}`;
    if (!porRecurso[chave]) porRecurso[chave] = log;
  }
  return Object.values(porRecurso);
}

module.exports = { iniciar, atualizarProgresso, finalizar, listarRecentes, ultimoPorRecurso };
