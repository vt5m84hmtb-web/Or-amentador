/* ================================================================
   syncStateService
   ------------------------------------------------------------------
   Guarda, por (recurso, uf), qual foi a última página baixada com
   sucesso da API do Orçamentador. É essa tabela que permite que a
   sincronização CONTINUE DE ONDE PAROU caso seja interrompida
   (o processo cai, a cota da API acaba no meio, etc.) — na próxima
   vez que rodar, ela lê este estado e retoma a partir da próxima
   página, em vez de começar tudo de novo.
================================================================ */
const { supabase } = require('../lib/supabaseClient');

async function obter(recurso, uf) {
  const { data, error } = await supabase
    .from('sync_state')
    .select('*')
    .eq('recurso', recurso)
    .eq('uf', uf)
    .maybeSingle();
  if (error) throw error;
  return data; // null se nunca sincronizado antes
}

async function salvarProgresso(recurso, uf, { ultimaPagina, totalRegistros, concluido = false }) {
  const { error } = await supabase.from('sync_state').upsert(
    {
      recurso,
      uf,
      ultima_pagina: ultimaPagina,
      total_registros: totalRegistros ?? null,
      concluido,
      atualizado_em: new Date().toISOString(),
    },
    { onConflict: 'recurso,uf' }
  );
  if (error) throw error;
}

/** Zera o progresso (usado quando o usuário pede uma ressincronização completa). */
async function reiniciar(recurso, uf) {
  await salvarProgresso(recurso, uf, { ultimaPagina: 0, totalRegistros: null, concluido: false });
}

module.exports = { obter, salvarProgresso, reiniciar };
