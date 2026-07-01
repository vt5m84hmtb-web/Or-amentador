/* ================================================================
   catalogoService
   ------------------------------------------------------------------
   Camada única de acesso às tabelas "insumos" e "composicoes" no
   Supabase. Nenhum outro arquivo do backend deve montar queries
   diretamente nessas tabelas — tudo passa por aqui.

   Como "insumos" e "composicoes" têm exatamente a mesma estrutura,
   este módulo exporta uma "fábrica" (criarServico) que gera um
   serviço para cada tabela, evitando duplicar a lógica de
   busca/upsert duas vezes.
================================================================ */
const { supabase } = require('../lib/supabaseClient');

const COLUNAS_PUBLICAS = 'codigo,descricao,categoria,unidade,preco,tipo';

function criarServico(tabela) {
  return {
    /**
     * Busca registros já salvos no Supabase — nunca chama a API do
     * Orçamentador. É o único caminho usado pelas rotas /api/insumos
     * e /api/composicoes do server.js.
     */
    async buscar({ query = '', categoria = '', uf = 'GO', limit = 200 } = {}) {
      let q = supabase
        .from(tabela)
        .select(COLUNAS_PUBLICAS)
        .eq('uf', uf)
        .order('descricao', { ascending: true })
        .limit(limit);

      if (categoria) q = q.eq('categoria', categoria);

      if (query && query.trim()) {
        const termo = query.trim().replace(/[%_]/g, '\\$&');
        // Usa os índices GIN (trigram) em descrição e o índice b-tree em código
        q = q.or(`descricao.ilike.%${termo}%,codigo.ilike.%${termo}%`);
      }

      const { data, error } = await q;
      if (error) throw error;
      return data ?? [];
    },

    /** Busca um único registro por código exato + UF. */
    async buscarPorCodigo(codigo, uf = 'GO') {
      const { data, error } = await supabase
        .from(tabela)
        .select(COLUNAS_PUBLICAS)
        .eq('uf', uf)
        .eq('codigo', codigo)
        .maybeSingle();
      if (error) throw error;
      return data;
    },

    /** Lista as categorias distintas já presentes na tabela (para filtros da UI). */
    async listarCategorias(uf = 'GO') {
      const { data, error } = await supabase
        .from(tabela)
        .select('categoria')
        .eq('uf', uf)
        .not('categoria', 'is', null);
      if (error) throw error;
      return Array.from(new Set((data ?? []).map((r) => r.categoria))).sort();
    },

    /** Conta quantos registros existem (usado no painel de sincronização). */
    async contar(uf = 'GO') {
      const { count, error } = await supabase
        .from(tabela)
        .select('id', { count: 'exact', head: true })
        .eq('uf', uf);
      if (error) throw error;
      return count ?? 0;
    },

    /**
     * Insere ou atualiza um lote de registros (upsert), usando a
     * constraint única (codigo, uf) para decidir entre INSERT/UPDATE
     * e assim nunca criar duplicidade.
     * Retorna quantos registros foram enviados no lote.
     */
    async upsertLote(itens) {
      if (!itens.length) return 0;
      const { error } = await supabase
        .from(tabela)
        .upsert(itens, { onConflict: 'codigo,uf' });
      if (error) throw error;
      return itens.length;
    },
  };
}

const insumosService = criarServico('insumos');
const composicoesService = criarServico('composicoes');

module.exports = { insumosService, composicoesService, criarServico };
