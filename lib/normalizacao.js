/* ================================================================
   Normalização dos dados da API do Orçamentador
   ------------------------------------------------------------------
   Estas funções eram usadas dentro do server.js quando ele repassava
   as respostas da API diretamente ao navegador. Agora elas são
   usadas pelo script de sincronização (sync/syncService.js) no
   momento de gravar os dados no Supabase — o formato final salvo no
   banco já é o mesmo formato que o front-end (ApiService do
   index.html) sempre esperou: {codigo, descricao, categoria,
   unidade, preco, tipo}.
================================================================ */

// Localiza o array de registros dentro da resposta da API, que pode
// variar de formato dependendo do endpoint/versão.
function extrairLista(data) {
  if (Array.isArray(data)) return data;
  if (Array.isArray(data?.dados)) return data.dados;
  if (Array.isArray(data?.itens)) return data.itens;
  if (Array.isArray(data?.resultados)) return data.resultados;
  if (Array.isArray(data?.data)) return data.data;
  // Se veio um objeto único (busca por código específico), envolve em array
  if (data && typeof data === 'object' && (data.codigo || data.nome)) return [data];
  return [];
}

// Tenta descobrir quantos registros existem no total, para permitir
// saber quando a paginação terminou e mostrar progresso na UI.
function extrairTotal(data) {
  const total = data?.total ?? data?.total_registros ?? data?.count ?? data?.meta?.total;
  return Number.isFinite(Number(total)) ? Number(total) : null;
}

// Mapeia tipo bruto da API para as categorias usadas no front-end do ObraMax
function mapearTipo(tipoBruto) {
  const t = (tipoBruto || '').toUpperCase();
  if (t.includes('MAO DE OBRA') || t.includes('MÃO DE OBRA')) return 'mao_obra';
  if (t.includes('EQUIPAMENTO')) return 'equipamentos';
  return 'materiais';
}

// Converte um item bruto da API do Orçamentador para o formato salvo
// no Supabase / consumido pelo front-end.
function normalizarItem(item, uf) {
  const preco = item.preco ?? item.preco_desonerado ?? item.preco_naodesonerado ?? item.preco_unit ?? 0;
  return {
    codigo: String(item.codigo ?? ''),
    uf,
    descricao: item.nome ?? item.descricao ?? '',
    categoria: item.grupo ?? item.classe ?? item.tipo ?? 'Geral',
    unidade: item.unidade ?? '',
    preco: Number(preco) || 0,
    tipo: mapearTipo(item.tipo ?? item.tipo_insumo),
    origem_raw: item,
  };
}

module.exports = { extrairLista, extrairTotal, mapearTipo, normalizarItem };
