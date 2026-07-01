/* ================================================================
   orcamentadorClient
   ------------------------------------------------------------------
   Único ponto do sistema que efetivamente chama a API externa do
   Orçamentador (orcamentador.com.br/api). É usado SOMENTE pelo
   processo de sincronização (sync/syncService.js) — nenhuma rota de
   busca do server.js chama isso diretamente. Depois de sincronizada,
   toda busca do sistema é feita no Supabase.

   Cuida também do limite de requisições da API (100/hora conforme
   plano gratuito do Orçamentador): aplica um intervalo mínimo entre
   chamadas e, se ainda assim vier um erro de limite excedido (429 ou
   mensagem equivalente), espera com backoff exponencial e tenta de
   novo — a sincronização nunca falha só por causa disso, ela desacelera.
================================================================ */
const fetch = require('node-fetch');

const ORCAMENTADOR_BASE = 'https://orcamentador.com.br/api';
const API_KEY = process.env.ORCAMENTADOR_API_KEY;

// Intervalo mínimo entre requisições, para não estourar 100/hora.
// 100 req/hora ≈ 1 a cada 36s no limite; usamos um valor mais folgado
// por padrão e permitimos ajustar via .env se o plano contratado for maior.
const DELAY_MS = Number(process.env.SYNC_DELAY_MS || 3000);

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

let ultimaChamadaEm = 0;
async function respeitarIntervalo() {
  const agora = Date.now();
  const espera = ultimaChamadaEm + DELAY_MS - agora;
  if (espera > 0) await sleep(espera);
  ultimaChamadaEm = Date.now();
}

function pareceLimiteExcedido(status, data) {
  if (status === 429) return true;
  const msg = (data?.message || data?.erro || '').toLowerCase();
  return msg.includes('limite') || msg.includes('rate') || msg.includes('cota');
}

/**
 * Busca uma página de um recurso (insumos | composicoes) na API do
 * Orçamentador, já tratando limite de requisições com retry.
 */
async function buscarPagina(recurso, { page, limit, uf, tentativa = 1 }) {
  if (!API_KEY) {
    throw new Error('ORCAMENTADOR_API_KEY não configurada no .env — não é possível sincronizar.');
  }

  await respeitarIntervalo();

  const url = new URL(`${ORCAMENTADOR_BASE}/${recurso}/`);
  url.searchParams.set('apikey', API_KEY);
  url.searchParams.set('page', page);
  url.searchParams.set('limit', limit);
  url.searchParams.set('estado', uf);

  const resp = await fetch(url.toString());
  const text = await resp.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    data = null;
  }

  if (!resp.ok || pareceLimiteExcedido(resp.status, data)) {
    if (pareceLimiteExcedido(resp.status, data) && tentativa <= 6) {
      // Backoff exponencial: 30s, 60s, 120s ... até ~16min na 6ª tentativa
      const esperaMs = 30_000 * 2 ** (tentativa - 1);
      console.log(`  [sync] limite de requisições atingido — aguardando ${Math.round(esperaMs / 1000)}s antes de tentar de novo (tentativa ${tentativa})`);
      await sleep(esperaMs);
      return buscarPagina(recurso, { page, limit, uf, tentativa: tentativa + 1 });
    }
    const msg = data?.message || data?.erro || `Erro HTTP ${resp.status}`;
    const err = new Error(msg);
    err.status = resp.status;
    throw err;
  }

  return data;
}

/** Consulta o consumo/limite atual da chave (só usado manualmente pelo admin). */
async function buscarUsage() {
  if (!API_KEY) throw new Error('ORCAMENTADOR_API_KEY não configurada no .env.');
  await respeitarIntervalo();
  const url = new URL(`${ORCAMENTADOR_BASE}/usage/`);
  url.searchParams.set('apikey', API_KEY);
  const resp = await fetch(url.toString());
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    const err = new Error(data?.message || data?.erro || `Erro HTTP ${resp.status}`);
    err.status = resp.status;
    throw err;
  }
  return data;
}

module.exports = { buscarPagina, buscarUsage };
