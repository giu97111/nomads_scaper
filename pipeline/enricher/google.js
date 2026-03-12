/**
 * Enricher Google Places
 *
 * Responsabilità:
 *  1. Text Search → placeId, indirizzo, coordinate, price_level
 *  2. Place Details → foto (almeno 2), opening_hours, phone, website
 *
 * Principio SRP: questo file si occupa SOLO di chiamare Google Places.
 * Non tocca né il modello né Firebase.
 */

'use strict';

const { Client } = require('@googlemaps/google-maps-services-js');
const { normalizeFromGoogleWeekdayText } = require('../shared/opening-hours');
const { encode: encodeGeohash } = require('../shared/geohash');

const client = new Client({});

// ─── Costanti ────────────────────────────────────────────────────────────────

const PHOTO_MAX_WIDTH = 800;
const MIN_PHOTOS = 2;

const PRICE_LEVEL_TO_RANGE = Object.freeze({
  0: '2', 1: '3', 2: '5', 3: '7', 4: '9',
});

const PRICE_LEVEL_TO_POINT = Object.freeze({
  0: 'Basso', 1: 'Basso', 2: 'Medio', 3: 'Alto', 4: 'Alto',
});

// ─── Tipi ────────────────────────────────────────────────────────────────────

/**
 * @typedef {Object} GoogleEnrichResult
 * @property {string|null} placeId
 * @property {string|null} address
 * @property {number|null} lat
 * @property {number|null} lng
 * @property {string|null} priceRange         - "0"–"10"
 * @property {string|null} food_pricePoint    - "Basso"|"Medio"|"Alto"
 * @property {string|null} opening_hours      - stringa formato app
 * @property {string|null} phone
 * @property {string|null} website
 * @property {string|null} description  - editorial_summary da Google (base per Gemini)
 * @property {import('../shared/models').MediaItem[]} mediaItems
 * @property {string|null} geohash
 * @property {{lat:number,lon:number}[]} coordinates
 */

// ─── Helpers ─────────────────────────────────────────────────────────────────

/**
 * Costruisce l'URL di una foto Google Places.
 * @param {string} photoReference
 * @param {string} apiKey
 * @returns {string}
 */
function buildPhotoUrl(photoReference, apiKey) {
  return `https://maps.googleapis.com/maps/api/place/photo?maxwidth=${PHOTO_MAX_WIDTH}&photoreference=${photoReference}&key=${apiKey}`;
}

/**
 * Estrae i MediaItem dalle foto di un Place Details.
 * @param {Object[]} photos
 * @param {string} apiKey
 * @returns {import('../shared/models').MediaItem[]}
 */
function extractMediaItems(photos, apiKey) {
  if (!Array.isArray(photos)) return [];
  return photos
    .filter((p) => p.photo_reference)
    .map((p) => {
      const url = buildPhotoUrl(p.photo_reference, apiKey);
      return { type: 'image', url, thumbnailUrl: url };
    });
}

// ─── Funzioni principali ─────────────────────────────────────────────────────

/**
 * Cerca un ristorante su Google Places tramite text search.
 *
 * @param {string} name - Nome del ristorante
 * @param {string} cityName - Città (es. "Las Palmas de Gran Canaria")
 * @param {string} apiKey
 * @returns {Promise<{placeId:string, lat:number, lng:number, address:string, price_level:number|null, photoRefs:string[]}|null>}
 */
async function searchPlace(name, cityName, apiKey) {
  if (!apiKey) throw new Error('GOOGLE_MAPS_API_KEY mancante');

  try {
    const res = await client.textSearch({
      params: {
        query: `${name} ${cityName} restaurant`,
        type: 'restaurant',
        region: 'es',
        key: apiKey,
      },
    });

    const place = res.data.results?.[0];
    if (!place?.place_id) return null;

    const loc = place.geometry?.location;
    const photoRefs = (place.photos || [])
      .filter((p) => p.photo_reference)
      .map((p) => p.photo_reference);

    return {
      placeId: place.place_id,
      name: place.name,
      address: place.formatted_address || place.vicinity || '',
      lat: loc?.lat ?? null,
      lng: loc?.lng ?? null,
      price_level: place.price_level ?? null,
      rating: place.rating ?? null,
      photoRefs,
      types: place.types || [],
    };
  } catch (err) {
    const status = err.response?.data?.status;
    throw new Error(`Google Text Search fallito per "${name}": ${status || err.message}`);
  }
}

/**
 * Recupera i dettagli completi di un Place (foto, orari, telefono, website).
 *
 * @param {string} placeId
 * @param {string} apiKey
 * @returns {Promise<{photos: Object[], weekdayText: string[]|null, phone: string|null, website: string|null}>}
 */
async function fetchPlaceDetails(placeId, apiKey) {
  if (!apiKey) throw new Error('GOOGLE_MAPS_API_KEY mancante');

  const baseFields = ['photos', 'opening_hours', 'formatted_phone_number', 'website'];
  let res;
  try {
    res = await client.placeDetails({
      params: {
        place_id: placeId,
        fields: [...baseFields, 'editorial_summary'],
        key: apiKey,
      },
    });
    const result = res.data.result || {};
    const editorialSummary = result.editorial_summary?.overview || result.editorial_summary?.summary || null;
    return {
      photos: result.photos || [],
      weekdayText: result.opening_hours?.weekday_text ?? null,
      phone: result.formatted_phone_number ?? null,
      website: result.website ?? null,
      description: editorialSummary || null,
    };
  } catch (err) {
    // editorial_summary può richiedere SKU Enterprise+; riprova senza
    if (err?.response?.data?.error?.message?.includes('editorial') || err?.message?.includes('INVALID_REQUEST')) {
      try {
        const retry = await client.placeDetails({
          params: { place_id: placeId, fields: baseFields, key: apiKey },
        });
        const result = retry.data.result || {};
        return {
          photos: result.photos || [],
          weekdayText: result.opening_hours?.weekday_text ?? null,
          phone: result.formatted_phone_number ?? null,
          website: result.website ?? null,
          description: null,
        };
      } catch (retryErr) {
        throw retryErr;
      }
    }
    const status = err.response?.data?.status;
    throw new Error(`Place Details fallito per "${placeId}": ${status || err.message}`);
  }
}

/**
 * Arricchisce un TipPost (parziale) con dati Google Places.
 * Chiama Text Search + Place Details.
 *
 * @param {{ name: string, placeName: string }} partialPost
 * @param {string} apiKey
 * @param {{ minPhotos?: number, emitWarnings?: boolean }} [options]
 * @returns {Promise<GoogleEnrichResult>}
 */
async function enrich(partialPost, apiKey, options = {}) {
  const { minPhotos = MIN_PHOTOS } = options;
  const result = {
    placeId: null,
    address: null,
    lat: null,
    lng: null,
    priceRange: null,
    food_pricePoint: null,
    opening_hours: null,
    phone: null,
    website: null,
    description: null,
    mediaItems: [],
    geohash: null,
    coordinates: [],
  };

  // 1. Text Search
  const searchRes = await searchPlace(partialPost.name, partialPost.placeName, apiKey);
  if (!searchRes) {
    console.log(`   🔍 [Google] Text Search: "${partialPost.name}" non trovato`);
    return result;
  }
  console.log(`   🔍 [Google] Text Search OK: "${searchRes.name}" (${searchRes.photoRefs?.length || 0} foto)`);

  result.placeId = searchRes.placeId;
  result.address = searchRes.address;
  result.lat = searchRes.lat;
  result.lng = searchRes.lng;
  result.priceRange = PRICE_LEVEL_TO_RANGE[searchRes.price_level] ?? '4';
  result.food_pricePoint = PRICE_LEVEL_TO_POINT[searchRes.price_level] ?? 'Medio';

  if (result.lat && result.lng) {
    result.geohash = encodeGeohash(result.lat, result.lng, 9);
    result.coordinates = [{ lat: result.lat, lon: result.lng }];
  }

  // Foto iniziali da Text Search
  let photoRefs = searchRes.photoRefs || [];

  // 2. Place Details (per foto aggiuntive, orari, telefono)
  let details = null;
  try {
    details = await fetchPlaceDetails(searchRes.placeId, apiKey);
    if (details) {
      console.log(`   🔍 [Google] Place Details OK: ${details.photos?.length || 0} foto, orari=${!!details.weekdayText}, tel=${!!details.phone}`);
    }
  } catch {
    // Details non critici, andiamo avanti con quello che abbiamo
  }

  if (details) {
    const detailPhotoRefs = details.photos
      .filter((p) => p.photo_reference)
      .map((p) => p.photo_reference);

    // Merge deduplicated
    const allRefs = [...new Set([...photoRefs, ...detailPhotoRefs])];
    photoRefs = allRefs;

    if (details.weekdayText) {
      result.opening_hours = normalizeFromGoogleWeekdayText(details.weekdayText);
    }
    result.phone = details.phone;
    result.website = details.website;
    result.description = details.description || null;
  }

  // Costruisce MediaItems (max 3 per ristorante, più ref per deduping in CDN)
  result.mediaItems = photoRefs
    .slice(0, 8)
    .map((ref) => {
      const url = buildPhotoUrl(ref, apiKey);
      return { type: 'image', url, thumbnailUrl: url };
    });

  return result;
}

/**
 * Recupera SOLO le foto aggiuntive per un post che ne ha già alcune.
 * Usato per aggiornare mediaItems senza rifare tutto l'enrich.
 *
 * @param {string} placeId
 * @param {string} apiKey
 * @param {number} [maxPhotos=5]
 * @returns {Promise<import('../shared/models').MediaItem[]>}
 */
async function fetchPhotosOnly(placeId, apiKey, maxPhotos = 5) {
  const details = await fetchPlaceDetails(placeId, apiKey);
  return extractMediaItems(details.photos.slice(0, maxPhotos), apiKey);
}

module.exports = { enrich, searchPlace, fetchPlaceDetails, fetchPhotosOnly, buildPhotoUrl };
