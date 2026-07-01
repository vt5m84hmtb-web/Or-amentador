/* ================================================================
   Cliente Supabase (uso exclusivo do backend)
   ------------------------------------------------------------------
   Este módulo cria UMA única instância do client do Supabase,
   reaproveitada por toda a camada de serviços (services/*.js) e pelo
   script de sincronização (sync/*.js).

   Usa a SERVICE ROLE KEY (não a "anon key"). Essa chave tem
   permissão total no banco e por isso NUNCA deve ser exposta ao
   navegador — ela vive apenas aqui no backend, lida do .env, do
   mesmo jeito que a chave da API do Orçamentador.
================================================================ */
const { createClient } = require('@supabase/supabase-js');

const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;

if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
  console.error(
    '\n[ERRO] SUPABASE_URL e/ou SUPABASE_SERVICE_ROLE_KEY não encontrados no .env — ' +
    'o servidor vai iniciar, mas todas as operações de banco de dados vão falhar.\n' +
    'Veja o README.md para saber como criar o projeto no Supabase e preencher o .env.\n'
  );
}

const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false },
});

module.exports = { supabase };
