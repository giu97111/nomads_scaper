#!/usr/bin/env node
/**
 * CLI per eseguire la pipeline da terminale (senza dashboard).
 *
 * Uso:
 *   node cli.js --city="Las Palmas de Gran Canaria" --max=10 --save-local --osm-only
 *   node cli.js --city="Las Palmas de Gran Canaria" --max=50 --save-local
 */

'use strict';

const path = require('path');
const fs   = require('fs');

require('dotenv').config({ path: path.join(__dirname, '.env') });

const { createOrchestrator } = require('./orchestrator');
const { listSources }        = require('./factory/index');
const { formatResult }       = require('./validator');
const { prepareForExport }   = require('./save-local');

// ─── CLI args ────────────────────────────────────────────────────────────────

const args   = process.argv.slice(2);
const getArg = (key, def) => {
  const m = args.find((a) => a.startsWith(`--${key}=`));
  return m ? m.split('=').slice(1).join('=').trim() : def;
};
const hasFlag = (f) => args.includes(`--${f}`);

const cityName   = getArg('city',   'Las Palmas de Gran Canaria');
const sourceId   = 'osm';
const type       = getArg('type',   'restaurants');
const maxItems     = parseInt(getArg('max', '10'), 10);
const saveLocal    = hasFlag('save-local');
const skipEnrichment = hasFlag('osm-only');
const dryRun       = !hasFlag('confirm') && !saveLocal;

const outputDir    = path.join(__dirname, 'output');
const outputFile   = getArg('output', path.join(outputDir, `output_${cityName.replace(/\s+/g, '_').slice(0, 50)}_${skipEnrichment ? 'osm' : 'enriched'}_${Date.now()}.json`));

// ─── Credenziali ─────────────────────────────────────────────────────────────

const googleApiKey     = process.env.GOOGLE_MAPS_API_KEY     || process.env.GOOGLE_PLACES_API_KEY || '';
const geminiApiKey     = process.env.GEMINI_API_KEY          || process.env.GOOGLE_GENAI_API_KEY  || '';
if (!skipEnrichment && !googleApiKey) {
  console.error('❌ GOOGLE_MAPS_API_KEY mancante (richiesta per arricchimento).');
  process.exit(1);
}

const availableSources = listSources();
if (!availableSources.find((s) => s.id === sourceId)) {
  console.error(`❌ Source "${sourceId}" non disponibile. Disponibili: ${availableSources.map((s) => s.id).join(', ')}`);
  process.exit(1);
}

// ─── Header ──────────────────────────────────────────────────────────────────

const mode = saveLocal ? `SALVA IN LOCALE → ${path.basename(outputFile)}` + (skipEnrichment ? ' (solo OSM)' : ' (Gemini+Google)') : dryRun ? 'DRY RUN (simulazione)' : 'CONFIRM → Firebase';

console.log('\n🍽️  Nomads Scraper CLI\n');
console.log('═'.repeat(55));
console.log(`🌍 Città:        ${cityName}`);
console.log(`📡 Source:       ${sourceId}`);
console.log(`📋 Tipo:         ${type}`);
console.log(`📏 Max items:    ${maxItems}`);
console.log(`🏃 Modalità:     ${mode}`);
console.log(`🔑 Google:       ${googleApiKey ? '✅' : '❌ non impostata'}`);
console.log(`🔑 Gemini:       ${geminiApiKey ? '✅' : '❌ non impostata (skip descrizioni AI)'}`);
console.log('═'.repeat(55));
console.log('');

// ─── Orchestrator ─────────────────────────────────────────────────────────────

const orchestrator = createOrchestrator();

orchestrator.on('phase',    ({ phase, message, done, found, enriched, saved }) => {
  if (done) {
    const summary =
      phase === 'search' ? `${found} trovati` :
      phase === 'enrich' ? `${enriched} arricchiti` :
      `${saved} ${saveLocal ? 'salvati in locale' : 'salvati su Firebase'}`;
    console.log(`\n   ✅ [${phase}] ${summary}`);
  } else {
    console.log(`\n   ⏳ [${phase}] ${message || '...'}`);
  }
});

orchestrator.on('progress', ({ phase, current, total, name, page }) => {
  if (phase === 'search') {
    process.stdout.write(`\r   📄 Pagina ${page}...`);
  } else {
    const label = (name || '').substring(0, 45);
    process.stdout.write(`\r   [${current}/${total}] ${label}...`);
  }
});

orchestrator.on('skip',    ({ name, reason }) => console.log(`\n   ⏭️  Skip: ${name} – ${reason}`));
orchestrator.on('invalid', ({ name, validation }) => {
  // In modalità locale mostriamo solo i warning, non blocchiamo
  if (validation.warnings?.length > 0)
    console.log(`\n   ⚠️  ${name}: ${validation.warnings.join(' | ')}`);
});
orchestrator.on('warning', ({ phase, name, error }) => console.log(`\n   ⚠️  [${phase}] ${name}: ${error}`));
orchestrator.on('error',   ({ phase, name, error }) => console.log(`\n   ❌ [${phase}] ${name ? name + ': ' : ''}${error}`));

// ─── Run ──────────────────────────────────────────────────────────────────────

orchestrator.run({
  cityName,
  sourceId,
  type,
  googleApiKey,
  geminiApiKey,
  maxItems,
  dryRun: true, // sempre locale, mai Firebase
  skipEnrichment,
  skipValidation: skipEnrichment,
}).then((result) => {

  // ── Salvataggio locale ─────────────────────────────────────────────────────
  const posts = orchestrator._localPosts || [];
  if (posts.length > 0) {
    if (!fs.existsSync(outputDir)) fs.mkdirSync(outputDir, { recursive: true });
    savePostsToFile(result, outputFile);
  }

  // ── Riepilogo ───────────────────────────────────────────────────────────────
  console.log('\n\n' + '═'.repeat(55));
  console.log('✅ Completato\n');
  console.log(`   Trovati:     ${result.total}`);
  console.log(`   Arricchiti:  ${result.enriched}`);
  console.log(`   Validi:      ${result.valid}`);
  console.log(`   Invalidi:    ${result.invalid}`);
  console.log(`   Salvati:     ${result.saved}`);
  if (result.errors.length > 0)
    console.log(`   Errori:      ${result.errors.length}`);
  if (posts.length > 0)
    console.log(`\n   📁 File locale: ${outputFile}`);
  console.log('═'.repeat(55));
  process.exit(0);

}).catch((err) => {
  console.error('\n❌ Errore fatale:', err.message);
  process.exit(1);
});

// ─── Helper salvataggio locale ────────────────────────────────────────────────

function savePostsToFile(result, filePath) {
  // In dryRun il saver non scrive su Firebase ma i post sono stati elaborati
  // dall'orchestrator. Li recuperiamo dall'evento interno.
  // Poiché l'orchestrator non espone direttamente i post elaborati,
  // salviamo il result completo con i metadati degli invalidi.
  const rawPosts = orchestrator._localPosts || [];
  const posts = rawPosts.map((p) => prepareForExport(p));

  const output = {
    exportedAt:   new Date().toISOString(),
    city:        cityName,
    source:      sourceId,
    total:       result.total,
    enriched:    result.enriched,
    valid:       result.valid,
    invalid:     result.invalid,
    invalidItems: result.invalidItems,
    errors:      result.errors,
    posts,
  };

  fs.writeFileSync(filePath, JSON.stringify(output, null, 2), 'utf8');
  console.log(`\n   💾 Salvato: ${filePath} (${output.posts.length} posts completi)`);
}
