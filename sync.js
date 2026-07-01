#!/usr/bin/env node
/* ================================================================
   sync.js — Sincronização manual da base SINAPI (linha de comando)
   ------------------------------------------------------------------
   Uso:
     node sync.js                 → sincroniza para o estado padrão (.env DEFAULT_ESTADO)
     node sync.js SP               → sincroniza para SP
     node sync.js SP --reiniciar   → ignora progresso salvo e refaz do zero

   Isso é o mesmo processo que roda quando alguém clica em
   "Sincronizar Base" na tela de Configurações do ObraMax (que chama
   POST /api/sync/iniciar no server.js) — útil caso você prefira
   agendar isso por cron em vez de clicar manualmente.
================================================================ */
require('dotenv').config();
const { sincronizarTudo } = require('./sync/syncService');

async function main() {
  const args = process.argv.slice(2);
  const uf = (args.find((a) => !a.startsWith('--')) || process.env.DEFAULT_ESTADO || 'GO').toUpperCase();
  const reiniciar = args.includes('--reiniciar');

  console.log(`\nIniciando sincronização da base SINAPI (UF: ${uf}${reiniciar ? ', reiniciando do zero' : ''})...\n`);

  try {
    const resultado = await sincronizarTudo(uf, { reiniciar });
    console.log('\nSincronização concluída:');
    for (const [recurso, r] of Object.entries(resultado)) {
      if (r.pulado) {
        console.log(`  - ${recurso}: já estava atualizado (${r.motivo})`);
      } else {
        console.log(`  - ${recurso}: ${r.paginasProcessadas} página(s), ${r.registros} registro(s)`);
      }
    }
    process.exit(0);
  } catch (err) {
    console.error('\n[ERRO] Sincronização interrompida:', err.message);
    console.error('Progresso foi salvo — rode "node sync.js" novamente para continuar de onde parou.\n');
    process.exit(1);
  }
}

main();
