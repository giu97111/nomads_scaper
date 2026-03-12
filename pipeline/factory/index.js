/**
 * Source Factory
 *
 * Pattern Factory: nasconde la creazione/selezione delle sources.
 * L'Orchestrator non conosce le specifiche implementazioni, usa solo questa factory.
 *
 * Per aggiungere una nuova source:
 *   1. Creare pipeline/sources/<nome>/index.js che implementa ISource
 *   2. Registrarla qui sotto in REGISTRY
 *
 * Interfaccia ISource:
 *   id: string
 *   displayName: string
 *   supportedTypes: string[]
 *   search(params): Promise<Array>
 *   scrape(item, context): TipPost
 */

'use strict';

// ─── Registro sources ────────────────────────────────────────────────────────
// Aggiungi nuove sources qui senza toccare l'Orchestrator.

const REGISTRY = {
  osm: () => require('../sources/osm/index'),
};

// ─── Factory API ─────────────────────────────────────────────────────────────

/**
 * Restituisce l'implementazione di una source per ID.
 *
 * @param {string} sourceId - es. "tripadvisor" | "google_places"
 * @returns {ISource}
 * @throws {Error} se la source non è registrata
 */
function getSource(sourceId) {
  const loader = REGISTRY[sourceId];
  if (!loader) {
    const available = Object.keys(REGISTRY).join(', ');
    throw new Error(`Source "${sourceId}" non trovata. Disponibili: ${available}`);
  }
  return loader();
}

/**
 * Restituisce tutte le sources disponibili.
 * @returns {{ id: string, displayName: string, supportedTypes: string[] }[]}
 */
function listSources() {
  return Object.keys(REGISTRY).map((id) => {
    const source = REGISTRY[id]();
    return {
      id: source.id,
      displayName: source.displayName,
      supportedTypes: source.supportedTypes,
    };
  });
}

/**
 * Restituisce le sources che supportano un certo tipo (es. "restaurants").
 * @param {string} type
 * @returns {{ id: string, displayName: string }[]}
 */
function getSourcesForType(type) {
  return listSources().filter((s) => s.supportedTypes.includes(type));
}

module.exports = { getSource, listSources, getSourcesForType };
