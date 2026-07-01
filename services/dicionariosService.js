/* ================================================================
   dicionariosService
   ------------------------------------------------------------------
   Mantém as tabelas "categorias" e "unidades" — listas auxiliares
   preenchidas automaticamente durante a sincronização, úteis para
   popular filtros na interface de forma rápida (sem precisar rodar
   um SELECT DISTINCT pesado em insumos/composicoes toda vez).
================================================================ */
const { supabase } = require('../lib/supabaseClient');

async function registrarCategorias(nomes) {
  const linhas = Array.from(new Set(nomes.filter(Boolean))).map((nome) => ({ nome }));
  if (!linhas.length) return;
  const { error } = await supabase.from('categorias').upsert(linhas, { onConflict: 'nome' });
  if (error) throw error;
}

async function registrarUnidades(siglas) {
  const linhas = Array.from(new Set(siglas.filter(Boolean))).map((sigla) => ({ sigla }));
  if (!linhas.length) return;
  const { error } = await supabase.from('unidades').upsert(linhas, { onConflict: 'sigla' });
  if (error) throw error;
}

async function listarCategorias() {
  const { data, error } = await supabase.from('categorias').select('nome').order('nome');
  if (error) throw error;
  return (data ?? []).map((r) => r.nome);
}

async function listarUnidades() {
  const { data, error } = await supabase.from('unidades').select('sigla').order('sigla');
  if (error) throw error;
  return (data ?? []).map((r) => r.sigla);
}

module.exports = { registrarCategorias, registrarUnidades, listarCategorias, listarUnidades };
