/**
 * Source OSM (OpenStreetMap / Overpass API)
 *
 * Completamente GRATUITA. Restituisce:
 *   - Nome, indirizzo, coordinate
 *   - opening_hours (stesso formato dell'app!)
 *   - Telefono, sito web, cuisine
 *   - osm_id, osm_type (per futuro aggiornamento)
 *
 * Overpass API: https://overpass-api.de
 * Nessuna API key necessaria.
 * Rate limit: gentile uso (max 1 req/sec, no batch massicci).
 */

'use strict';

const axios  = require('axios');
const { createTipPost }    = require('../../shared/models');
const { encode: encodeGeohash } = require('../../shared/geohash');
const { normalizeFromScraping } = require('../../shared/opening-hours');

// Server Overpass pubblici – vengono provati in ordine finché uno risponde
const OVERPASS_ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
  'https://overpass.openstreetmap.ru/api/interpreter',
];
const TIMEOUT_MS   = 40000;
const DELAY_MS     = 1000;

// ─── Query builder ───────────────────────────────────────────────────────────

/**
 * Costruisce la query Overpass QL per ristoranti in un'area.
 * Cerca nodi e ways con amenity=restaurant, cafe, bar, fast_food.
 *
 * @param {number} lat
 * @param {number} lng
 * @param {number} radiusMeters
 * @param {string[]} amenities
 * @returns {string}
 */
function buildOverpassQuery(lat, lng, radiusMeters, amenities) {
  const amenityFilters = amenities
    .map((a) => `
      node["amenity"="${a}"](around:${radiusMeters},${lat},${lng});
      way["amenity"="${a}"](around:${radiusMeters},${lat},${lng});
    `)
    .join('');

  return `
    [out:json][timeout:25];
    (
      ${amenityFilters}
    );
    out body;
    >;
    out skel qt;
  `;
}


// ─── Parser OSM tags → TipPost ────────────────────────────────────────────────

/**
 * Mappa cuisine OSM → nostro formato.
 * OSM usa valori come "italian;pizza" – li splittiamo e filtriamo.
 */
const OSM_CUISINE_MAP = {
  italian: 'italian', pizza: 'pizza', japanese: 'japanese', sushi: 'sushi',
  chinese: 'chinese', thai: 'thai', mexican: 'mexican', indian: 'indian',
  korean: 'korean', american: 'american', burger: 'burger', grill: 'grill',
  seafood: 'seafood', steak_house: 'steak_house', tapas: 'tapas',
  mediterranean: 'mediterranean', regional: 'regional', international: 'international',
  fusion: 'fusion', french: 'french', greek: 'greek', spanish: 'spanish',
  lebanese: 'lebanese', vegan: 'vegan', vegetarian: 'vegetarian',
  coffee_shop: 'coffee_shop', fine_dining: 'fine_dining', asian: 'asian',
  fish: 'fish', local: 'local', canarian: 'local',
  // OSM specifici
  fish_and_chips: 'fish', sandwich: 'american', kebab: 'turkish',
  ramen: 'noodle', noodle: 'noodle', poke: 'poke',
};

/**
 * Parsa i tag OSM di un elemento e restituisce i dati strutturati.
 * @param {Object} element - elemento OSM (node o way)
 * @param {string} cityName
 * @returns {Object|null}
 */
function parseOsmElement(element, cityName) {
  const tags = element.tags || {};
  const name = tags.name || tags['name:en'] || tags['name:it'] || '';
  if (!name || name.length < 2) return null;

  // Coordinate: i nodi le hanno direttamente, i way le hanno nel centroide
  const lat = element.lat ?? element.center?.lat ?? null;
  const lng = element.lon ?? element.center?.lon ?? null;
  if (!lat || !lng) return null;

  // Indirizzo da tags OSM
  const houseNumber = tags['addr:housenumber'] || '';
  const street      = tags['addr:street'] || '';
  const city        = tags['addr:city'] || cityName;
  const postcode    = tags['addr:postcode'] || '';
  const address     = [
    street && houseNumber ? `${street} ${houseNumber}` : street,
    postcode,
    city,
  ].filter(Boolean).join(', ') || cityName;

  // Cuisine
  const rawCuisine = tags.cuisine || '';
  const cuisineList = rawCuisine
    .split(/[;,]/)
    .map((c) => c.trim().toLowerCase().replace(/\s+/g, '_'))
    .map((c) => OSM_CUISINE_MAP[c])
    .filter(Boolean);
  const foodCategories = [...new Set(cuisineList.length ? cuisineList : ['international'])];
  const foodCuisineType = foodCategories.join(';');

  // Orari – OSM usa esattamente lo stesso formato dell'app (Mo-Fr 09:00-18:00)
  const osmHours    = tags.opening_hours || null;
  const openingHours = osmHours ? normalizeFromScraping(osmHours) ?? osmHours : null;

  // Sito web
  const website = tags.website || tags['contact:website'] || tags.url || null;
  const phone   = tags.phone   || tags['contact:phone']   || null;

  // Tipo amenity → food_venueType (solo valori validi: bar_only, bar_and_restaurant, gelato_dolci, null)
  const amenity = tags.amenity || '';
  const venueType =
    amenity === 'bar' ? 'bar_only' :
    amenity === 'cafe' ? 'bar_and_restaurant' :
    null; // restaurant, fast_food, ecc. → null

  return {
    name,
    address,
    lat,
    lng,
    website,
    phone,
    foodCategories,
    foodCuisineType,
    openingHours,
    venueType,
    osmId: String(element.id),
    osmType: element.type, // 'node' | 'way'
    amenity,
  };
}

// ─── Interfaccia ISource ─────────────────────────────────────────────────────

/**
 * @implements {ISource}
 */
const OsmSource = {
  id: 'osm',
  displayName: 'OpenStreetMap (gratuito)',
  supportedTypes: ['restaurants'],

  /**
   * Cerca ristoranti tramite Overpass API.
   *
   * @param {{ cityName: string, lat: number, lng: number, radiusMeters?: number, maxResults?: number, onPage?: Function }} params
   * @returns {Promise<Object[]>} - Array di elementi OSM grezzi
   */
  async search({ cityName, lat, lng, radiusMeters = 3000, maxResults = 200, onPage }) {
    if (!lat || !lng) {
      throw new Error(`OSM source richiede lat/lng della città. Usa il geocoder per "${cityName}".`);
    }

    const amenities = ['restaurant', 'cafe', 'bar', 'fast_food'];
    const query     = buildOverpassQuery(lat, lng, radiusMeters, amenities);

    onPage?.(1);

    // Prova ogni endpoint Overpass finché uno risponde
    let lastError;
    for (const endpoint of OVERPASS_ENDPOINTS) {
      try {
        console.log(`\n   🌐 Overpass: ${endpoint}`);
        const res = await axios.post(endpoint, `data=${encodeURIComponent(query)}`, {
          timeout: TIMEOUT_MS,
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        });
        const elements = (res.data.elements || [])
          .filter((el) => el.tags?.name)
          .slice(0, maxResults);
        console.log(`   ✅ [OSM] Overpass OK: ${elements.length} locali trovati`);
        return elements;
      } catch (err) {
        const code = err.response?.status || err.code || err.message;
        console.log(`   ⚠️  ${endpoint} → ${code}, provo il prossimo...`);
        lastError = err;
        await new Promise((r) => setTimeout(r, 1500));
      }
    }
    throw new Error(`Tutti i server Overpass hanno fallito. Ultimo errore: ${lastError?.message}`);
  },

  /**
   * Converte un elemento OSM in TipPost parziale.
   * Include già coordinate, indirizzo, orari, sito web.
   * Mancano ancora: foto (→ photo enricher), placeId Google (opzionale).
   *
   * @param {Object} element - elemento OSM grezzo
   * @param {{ cityName: string }} context
   * @returns {import('../../shared/models').TipPost}
   */
  scrape(element, context) {
    const parsed = parseOsmElement(element, context.cityName);
    if (!parsed) return null;

    return createTipPost({
      name:            parsed.name,
      address:         parsed.address,
      placeName:       context.cityName,
      placeLatitude:   parsed.lat,
      placeLongitude:  parsed.lng,
      geohash:         encodeGeohash(parsed.lat, parsed.lng, 9),
      coordinates:     [{ lat: parsed.lat, lon: parsed.lng }],
      category:        'food',
      postType:        'tip',
      food_categories: parsed.foodCategories,
      food_cuisineType: parsed.foodCuisineType,
      url:             parsed.website || '',
      additionalInfo: {
        imported_from_osm:  true,
        import_date:        new Date().toISOString(),
        source_city:        context.cityName,
        opening_hours:      parsed.openingHours,
        phone:              parsed.phone,
        food_cuisineType:   parsed.foodCuisineType,
        food_dietaryOptions: [],
        food_outdoorSeating: false,
        food_venueType:     parsed.venueType,
        website:            parsed.website,
        osm_id:             parsed.osmId,
        osm_type:           parsed.osmType,
      },
      osm_id:   parsed.osmId,
      osm_type: parsed.osmType,
      _sourceId: 'osm',
      _rawData:  element,
    });
  },
};

/**
 * Geocoding di una città tramite Nominatim (OSM) – gratuito.
 * Restituisce { lat, lng } per il centro della città.
 *
 * @param {string} cityName
 * @returns {Promise<{ lat: number, lng: number }|null>}
 */
async function geocodeCity(cityName) {
  try {
    await new Promise((r) => setTimeout(r, DELAY_MS)); // Rispetta rate limit Nominatim
    const res = await axios.get('https://nominatim.openstreetmap.org/search', {
      timeout: 10000,
      params: { q: cityName, format: 'json', limit: 1 },
      headers: { 'User-Agent': 'NomadsScraper/1.0 (nomads-official.com)' },
    });
    const result = res.data?.[0];
    if (!result) return null;
    return { lat: parseFloat(result.lat), lng: parseFloat(result.lon) };
  } catch {
    return null;
  }
}

module.exports = OsmSource;
module.exports.geocodeCity = geocodeCity;
