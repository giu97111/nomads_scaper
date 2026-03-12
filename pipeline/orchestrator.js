/**
 * Orchestrator della pipeline
 *
 * Coordina tutte le fasi per un job di scraping:
 *   1. Search  – trova i candidati via Source
 *   2. Scrape  – crea TipPost parziali
 *   3. Enrich  – Google Places (indirizzo, coordinate, foto) + Gemini (categorie)
 *   4. Validate – verifica campi obbligatori
 *   5. Save    – scrive su Firestore
 *
 * L'Orchestrator non sa nulla delle specifiche sources o degli enricher:
 * usa la Factory e i moduli condivisi.
 *
 * Emette eventi per il progresso (usato dalla dashboard via EventEmitter / SSE).
 */

'use strict';

const { EventEmitter } = require('events');
const { getSource } = require('./factory/index');
const googleEnricher = require('./enricher/google');
const geminiEnricher = require('./enricher/gemini');
const photoEnricher  = require('./enricher/photos');
const { ensureMediaItemsOnCDN } = require('./shared/cdn-uploader');
const { validate, formatResult } = require('./validator');
const { createTipPost } = require('./shared/models');

// ─── Tipi ────────────────────────────────────────────────────────────────────

/**
 * @typedef {Object} ScrapeJobParams
 * @property {string} cityName               - es. "Las Palmas de Gran Canaria"
 * @property {string} sourceId               - es. "osm" | "tripadvisor" | "google_places"
 * @property {string} type                   - es. "restaurants"
 * @property {string} googleApiKey
 * @property {string} [geminiApiKey]
 * @property {number} [maxItems=100]
 * @property {boolean} [dryRun=false]
 * @property {boolean} [skipGemini=false]
 * @property {boolean} [skipEnrichment=false]  - se true, salta Google/Photos/Gemini (solo OSM)
 * @property {boolean} [skipValidation=false]
 * @property {number} [delayBetweenMs=400]
 * @property {number} [cityLat]              - richiesto per OSM source
 * @property {number} [cityLng]              - richiesto per OSM source
 */

/**
 * @typedef {Object} ScrapeJobResult
 * @property {number} total
 * @property {number} enriched
 * @property {number} valid
 * @property {number} invalid
 * @property {number} saved
 * @property {Array<{name:string, missing:string[], warnings:string[]}>} invalidItems
 * @property {Array<{name:string, error:string}>} errors
 */

// ─── Orchestrator ─────────────────────────────────────────────────────────────

class Orchestrator extends EventEmitter {
  constructor() {
    super();
    this._localPosts = []; // post completi disponibili dopo run() per --save-local
  }

  /**
   * Esegue un job di scraping completo.
   *
   * @param {ScrapeJobParams} params
   * @returns {Promise<ScrapeJobResult>}
   */
  async run(params) {
    this._localPosts = [];
    const {
      cityName,
      sourceId,
      type,
      googleApiKey,
      geminiApiKey,
      maxItems = 100,
      dryRun = false,
      skipGemini = false,
      skipEnrichment = false,
      skipValidation = false,
      delayBetweenMs = 400,
      cityLat = null,
      cityLng = null,
    } = params;

    // Geocoding automatico per OSM se le coordinate non sono fornite
    let resolvedLat = cityLat;
    let resolvedLng = cityLng;
    if (sourceId === 'osm' && (!resolvedLat || !resolvedLng)) {
      this._emit('phase', { phase: 'search', message: `Geocoding "${cityName}" via Nominatim...` });
      console.log(`   🌍 [OSM] Geocoding "${cityName}"...`);
      try {
        const { geocodeCity } = require('./sources/osm/index');
        const coords = await geocodeCity(cityName);
        if (coords) {
          resolvedLat = coords.lat;
          resolvedLng = coords.lng;
          console.log(`   ✅ [OSM] Geocoding OK: ${coords.lat.toFixed(4)}, ${coords.lng.toFixed(4)}`);
        } else throw new Error('Città non trovata su Nominatim');
      } catch (err) {
        this._emit('error', { phase: 'search', error: `Geocoding fallito: ${err.message}` });
        throw err;
      }
    }

    this._emit('start', { cityName, sourceId, type, maxItems, dryRun });

    const result = {
      total: 0,
      enriched: 0,
      valid: 0,
      invalid: 0,
      saved: 0,
      invalidItems: [],
      errors: [],
    };

    // ── 1. Search ─────────────────────────────────────────────────────────────
    this._emit('phase', { phase: 'search', message: `Cerco su ${sourceId}...` });

    const source = getSource(sourceId);
    let candidates = [];

    try {
      candidates = await source.search({
        cityName,
        lat: resolvedLat,
        lng: resolvedLng,
        maxPages: Math.ceil(maxItems / 30),
        maxResults: maxItems,
        apiKey: googleApiKey,
        onPage: (page) => this._emit('progress', { phase: 'search', page }),
      });
      candidates = candidates.slice(0, maxItems);
    } catch (err) {
      this._emit('error', { phase: 'search', error: err.message });
      throw err;
    }

    result.total = candidates.length;
    this._emit('phase', { phase: 'search', done: true, found: candidates.length });

    if (candidates.length === 0) {
      this._emit('done', result);
      return result;
    }

    // ── 2. Scrape + 3. Enrich + 4. Validate ──────────────────────────────────
    this._emit('phase', { phase: 'enrich', message: `Arricchisco ${candidates.length} items...` });

    const readyPosts = [];

    for (let i = 0; i < candidates.length; i++) {
      const item = candidates[i];
      const itemName = item.name || item.Name || `#${i + 1}`;

      this._emit('progress', {
        phase: 'enrich',
        current: i + 1,
        total: candidates.length,
        name: itemName,
      });
      console.log(`\n   ─── [${i + 1}/${candidates.length}] ${itemName} ───`);

      try {
        // 2. Scrape → TipPost parziale
        let post = source.scrape(item, {
          cityName,
          apiKey: googleApiKey,
          placeName: cityName,
        });

        // 3a. Google Enrich – solo se i dati non sono già presenti (es. Google Places source)
        const needsGoogleEnrich =
          !skipEnrichment && (!post.placeId || !post.placeLatitude || post.mediaItems.length < 2) && googleApiKey;

        if (needsGoogleEnrich) {
          console.log(`   🔍 [Google] Cerco "${itemName}" su Places API...`);
          try {
            const googleData = await googleEnricher.enrich(
              { name: post.name, placeName: post.placeName },
              googleApiKey,
              { minPhotos: 2 }
            );

            if (!googleData.placeId) {
              console.log(`   ⏭️  [Google] "${itemName}" non trovato su Places`);
              this._emit('skip', { name: itemName, reason: 'Non trovato su Google Places' });
              continue;
            }
            console.log(`   ✅ [Google] "${itemName}" → placeId, ${googleData.mediaItems?.length || 0} foto`);

            // mediaItems da Google vanno subito su CDN (mai salvare URL Google)
            let mergedMedia = googleData.mediaItems?.length >= 2
              ? googleData.mediaItems
              : [...(post.mediaItems || []), ...(googleData.mediaItems || [])];
            console.log(`   📤 [CDN] "${itemName}" → upload ${mergedMedia.length} foto su Backblaze...`);
            mergedMedia = await ensureMediaItemsOnCDN(mergedMedia, String(Date.now()), { maxPhotos: 3, dedupeByHash: true });
            console.log(`   ✅ [CDN] "${itemName}" → ${mergedMedia.length} foto su CDN`);

            post = createTipPost({
              ...post,
              placeId: googleData.placeId ?? post.placeId,
              address: googleData.address ?? post.address,
              placeLatitude: googleData.lat ?? post.placeLatitude,
              placeLongitude: googleData.lng ?? post.placeLongitude,
              geohash: googleData.geohash ?? post.geohash,
              coordinates: googleData.coordinates?.length ? googleData.coordinates : post.coordinates,
              priceRange: googleData.priceRange ?? post.priceRange,
              mediaItems: mergedMedia,
              description: googleData.description ?? post.description,
              additionalInfo: {
                ...post.additionalInfo,
                food_pricePoint: googleData.food_pricePoint ?? post.additionalInfo?.food_pricePoint,
                opening_hours: googleData.opening_hours ?? post.additionalInfo?.opening_hours,
                phone: googleData.phone ?? post.additionalInfo?.phone,
              },
            });
          } catch (err) {
            this._emit('warning', { name: itemName, phase: 'google', error: err.message });
          }
        }

        // 3b. Photo Enrich – cascata: sito web → Google (con filtro Gemini Vision)
        if (!skipEnrichment && post.mediaItems.length < 2) {
          console.log(`   📷 [Foto] "${itemName}" ha ${post.mediaItems.length} foto, cerco altre...`);
          try {
            const { mediaItems: photos, source: photoSource } = await photoEnricher.enrichPhotos(
              post.name,
              {
                websiteUrl:   post.url || post.additionalInfo?.website || null,
                placeId:      post.placeId,
                googleApiKey,
                geminiApiKey,
                minPhotos:    2,
                cdnPrefix:    String(Date.now()),
              }
            );
            if (photos.length > 0) {
              console.log(`   ✅ [Foto] "${itemName}" → ${photos.length} foto (fonte: ${photoSource})`);
              post = createTipPost({ ...post, mediaItems: photos });
              this._emit('progress', {
                phase: 'enrich', current: i + 1, total: candidates.length,
                name: `${itemName} [foto: ${photoSource}]`,
              });
            }
          } catch (err) {
            this._emit('warning', { name: itemName, phase: 'photos', error: err.message });
          }
        }

        // 3c. Gemini Enrich – categorie, descrizione, servizi (con Google Search grounding)
        if (!skipEnrichment && !skipGemini && geminiApiKey) {
          this._emit('progress', {
            phase: 'enrich',
            current: i + 1,
            total: candidates.length,
            name: `${itemName} [Gemini...]`,
          });
          try {
            const geminiData = await geminiEnricher.enrich(
              {
                name: post.name,
                placeName: post.placeName,
                address: post.address,
                sourceUrl: post.url || post.additionalInfo?.website || null,
                description: post.description || null,
              },
              geminiApiKey,
            );
            console.log(`   ✅ [Gemini] "${itemName}" → ${geminiData.food_cuisineType}, ${geminiData.description?.substring(0, 40) || '—'}...`);

            // Applica solo i campi non-null / non già presenti
            const mergeField = (existing, incoming) =>
              (existing !== null && existing !== undefined && existing !== '') ? existing : incoming;

            // Costruisce additionalInfo con tutti i nuovi campi Gemini
            // I campi boolean null vengono saltati (non sovrascrivono dati OSM)
            const geminiAdditional = {};
            const boolKeys = [
              'food_outdoorSeating', 'wifi', 'delivery', 'takeaway', 'reservation',
              'food_bar_aperitivo', 'food_bar_cocktails', 'food_bar_brunch',
              'food_gelato_artigianale', 'food_gelato_iceCream', 'food_gelato_desserts', 'food_gelato_cakes',
            ];
            for (const k of boolKeys) {
              if (geminiData[k] !== null && geminiData[k] !== undefined) {
                geminiAdditional[k] = geminiData[k];
              }
            }
            const strKeys = ['phone', 'website', 'instagram', 'opening_hours', 'food_venueType'];
            for (const k of strKeys) {
              if (geminiData[k]) geminiAdditional[k] = geminiData[k];
            }

            post = createTipPost({
              ...post,
              food_categories: post.food_categories?.length ? post.food_categories : geminiData.food_categories,
              food_cuisineType: post.food_cuisineType || geminiData.food_cuisineType,
              description: geminiData.description || post.description,
              additionalInfo: {
                ...geminiAdditional,        // dati Gemini come base
                ...post.additionalInfo,     // dati OSM/scraping prevalgono se presenti
                // ma alcuni campi Gemini possono arricchire se mancanti
                food_pricePoint: mergeField(post.additionalInfo?.food_pricePoint, geminiData.food_pricePoint),
                food_dietaryOptions: post.additionalInfo?.food_dietaryOptions?.length
                  ? post.additionalInfo.food_dietaryOptions
                  : geminiData.food_dietaryOptions,
                food_cuisineType: post.food_cuisineType || geminiData.food_cuisineType,
              },
            });
          } catch (err) {
            this._emit('warning', { name: itemName, phase: 'gemini', error: err.message });
            console.warn(`   ⚠️ [Gemini] "${itemName}": ${err.message}`);
            if (!post.food_categories?.length) {
              post = createTipPost({
                ...post,
                food_categories: ['international'],
                food_cuisineType: 'international',
                description: post.description || `Restaurant in ${cityName}.`,
              });
            }
          }
        }

        result.enriched++;
        this._localPosts.push(post); // disponibile per --save-local

        // 4. Validate
        if (!skipValidation) {
          const validation = validate(post);
          if (!validation.valid) {
            result.invalid++;
            result.invalidItems.push({
              name: post.name,
              missing: validation.missing,
              warnings: validation.warnings,
            });
            this._emit('invalid', { name: post.name, validation });
            // Non blocchiamo: salviamo comunque ma segnaliamo
          } else {
            result.valid++;
          }
        }

        readyPosts.push(post);
      } catch (err) {
        result.errors.push({ name: itemName, error: err.message });
        this._emit('error', { phase: 'enrich', name: itemName, error: err.message });
      }

      if (i < candidates.length - 1 && delayBetweenMs > 0) {
        await new Promise((r) => setTimeout(r, delayBetweenMs));
      }
    }

    this._emit('phase', { phase: 'enrich', done: true, enriched: result.enriched });

    // ── 5. Save ───────────────────────────────────────────────────────────────
    if (readyPosts.length > 0) {
      this._emit('phase', { phase: 'save', message: `Salvo ${readyPosts.length} posts...` });

      try {
        // Solo JSON locale – nessun Firebase
        const saveResult = { saved: readyPosts.length, docIds: [], errors: [] };
        this._emit('progress', { phase: 'save', current: readyPosts.length, total: readyPosts.length });
        result.saved = saveResult.saved;
        result.errors.push(...(saveResult.errors || []).map((e) => ({ name: e.name, error: e.error })));
      } catch (err) {
        this._emit('error', { phase: 'save', error: err.message });
        throw err;
      }

      this._emit('phase', { phase: 'save', done: true, saved: result.saved });
    }

    this._emit('done', result);
    return result;
  }

  // ─── Helpers ────────────────────────────────────────────────────────────────

  _emit(event, data = {}) {
    this.emit(event, { event, timestamp: new Date().toISOString(), ...data });
  }
}

/**
 * Factory per creare un Orchestrator.
 * @returns {Orchestrator}
 */
function createOrchestrator() {
  return new Orchestrator();
}

module.exports = { Orchestrator, createOrchestrator };
