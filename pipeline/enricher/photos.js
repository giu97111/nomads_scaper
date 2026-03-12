/**
 * Photos Enricher – cascata sito web → Google Places
 *
 * Strategia (in ordine di priorità):
 *
 *   1. Sito web del ristorante  →  scraping og:image / immagini homepage  [FREE]
 *   2. Google Places Photos     →  fallback                              [~$7/1000]
 *
 * Ogni foto trovata viene subito caricata sul CDN Backblaze.
 * L'URL finale salvato su Firebase è sempre cdn.nomads-official.com/... (permanente).
 *
 * Si ferma appena raggiunge MIN_PHOTOS (default 2).
 */

'use strict';

const axios = require('axios');
const { uploadImages } = require('../shared/cdn-uploader');
const { filterPhotosForRestaurant } = require('./photo-filter');

const MIN_PHOTOS   = 1;
const MAX_PHOTOS   = 3;
const MAX_GOOGLE   = 12; // più foto per filtrare con Gemini (preferiamo ristorante su piatti)
const TIMEOUT_MS   = 10000;
const USER_AGENT   = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';

// ─── Step 1: sito web del ristorante ─────────────────────────────────────────

/**
 * Estrae immagini dalla homepage di un ristorante.
 * Cerca: og:image, twitter:image, immagini grandi nel <body>
 *
 * @param {string} websiteUrl
 * @returns {Promise<string[]>} URL immagini trovate
 */
async function fetchFromWebsite(websiteUrl) {
  if (!websiteUrl) return [];

  try {
    const res = await axios.get(websiteUrl, {
      timeout: TIMEOUT_MS,
      headers: { 'User-Agent': USER_AGENT, Accept: 'text/html' },
      maxContentLength: 2 * 1024 * 1024, // max 2MB HTML
    });

    const html = res.data;
    const urls = new Set();

    // og:image (la più affidabile – foto principale del sito)
    const ogMatches = html.matchAll(/<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/gi);
    for (const m of ogMatches) urls.add(m[1].trim());

    // twitter:image
    const twMatches = html.matchAll(/<meta[^>]+name=["']twitter:image["'][^>]+content=["']([^"']+)["']/gi);
    for (const m of twMatches) urls.add(m[1].trim());

    // src di immagini grandi (>400px) nel body – spesso foto del locale
    const imgMatches = html.matchAll(/<img[^>]+src=["']([^"']+\.(jpg|jpeg|png|webp))["'][^>]*>/gi);
    for (const m of imgMatches) {
      const src = m[1].trim();
      // Salta icone, placeholder, avatar piccoli
      if (src.match(/icon|logo|avatar|thumb|placeholder|1x1|pixel/i)) continue;
      if (src.startsWith('http')) urls.add(src);
      else if (src.startsWith('/')) {
        // URL relativo → assoluto
        try {
          const base = new URL(websiteUrl);
          urls.add(`${base.origin}${src}`);
        } catch { /* ignora */ }
      }
    }

    return [...urls].slice(0, MAX_PHOTOS);
  } catch {
    return [];
  }
}

// ─── Step 2: Google Places Photos ────────────────────────────────────────────

/**
 * Recupera le foto di un posto da Google Places (Place Details).
 * Usato solo come ultimo fallback.
 *
 * @param {string} placeId
 * @param {string} apiKey - GOOGLE_MAPS_API_KEY
 * @returns {Promise<string[]>} URL foto Google (temporanei – vengono subito caricati su CDN)
 */
async function fetchFromGoogle(placeId, apiKey) {
  if (!apiKey || !placeId) return [];

  try {
    const { Client } = require('@googlemaps/google-maps-services-js');
    const client = new Client({});

    const res = await client.placeDetails({
      params: {
        place_id: placeId,
        fields: ['photos'],
        key: apiKey,
      },
    });

    const photos = res.data.result?.photos || [];
    return photos
      .slice(0, MAX_GOOGLE)
      .filter((p) => p.photo_reference)
      .map((p) =>
        `https://maps.googleapis.com/maps/api/place/photo?maxwidth=800&photoreference=${p.photo_reference}&key=${apiKey}`
      );
  } catch {
    return [];
  }
}

// ─── Orchestratore cascata ────────────────────────────────────────────────────

/**
 * @typedef {Object} PhotoEnrichConfig
 * @property {string}  [websiteUrl]   - URL sito del ristorante
 * @property {string}  [placeId]      - Google Place ID
 * @property {string}  [googleApiKey] - GOOGLE_MAPS_API_KEY
 * @property {string}  [geminiApiKey] - per filtrare foto ristorante vs piatto (Gemini Vision)
 * @property {number}  [minPhotos=2]
 * @property {string}  [cdnPrefix]    - prefisso per il nome file CDN
 */

/**
 * Arricchisce le foto di un ristorante: sito web → Google Places.
 * Ogni immagine viene caricata sul CDN.
 *
 * @param {string} restaurantName
 * @param {PhotoEnrichConfig} config
 * @returns {Promise<{ mediaItems: import('../shared/models').MediaItem[], source: string }>}
 */
async function enrichPhotos(restaurantName, config) {
  const {
    websiteUrl   = null,
    placeId      = null,
    googleApiKey = process.env.GOOGLE_MAPS_API_KEY || null,
    geminiApiKey = process.env.GEMINI_API_KEY || null,
    minPhotos    = MIN_PHOTOS,
    cdnPrefix    = '',
  } = config;

  const collected = [];
  let source = 'none';

  // ── Step 1: sito web ──────────────────────────────────────────────────────
  if (!websiteUrl && placeId) {
    console.log(`   📷 [Foto] "${restaurantName}" → nessun sito, vado su Google`);
  }
  if (websiteUrl && collected.length < minPhotos) {
    console.log(`   📷 [Foto] "${restaurantName}" → cerco su sito web...`);
    const webUrls = await fetchFromWebsite(websiteUrl);
    if (webUrls.length > 0) {
      console.log(`   📷 [Foto] "${restaurantName}" → ${webUrls.length} immagini dal sito, upload CDN...`);
      const uploaded = await uploadImages(webUrls.slice(0, MAX_PHOTOS), cdnPrefix, { maxPhotos: MAX_PHOTOS, dedupeByHash: true });
      collected.push(...uploaded);
      if (uploaded.length > 0) source = 'website';
    }
  }

  // ── Step 2: Google Places (con filtro Gemini: preferisce foto ristorante vs piatto)
  if (googleApiKey && placeId && collected.length < minPhotos) {
    console.log(`   📷 [Foto] "${restaurantName}" → cerco su Google Places...`);
    let gUrls = await fetchFromGoogle(placeId, googleApiKey);
    console.log(`   📷 [Foto] "${restaurantName}" → ${gUrls.length} foto da Google`);
    if (gUrls.length > 0 && geminiApiKey) {
      try {
        console.log(`   📷 [Foto] "${restaurantName}" → filtro Gemini Vision (preferenza ristorante su piatti)...`);
        gUrls = await filterPhotosForRestaurant(gUrls, geminiApiKey, { maxToAnalyze: 10 });
        console.log(`   📷 [Foto] "${restaurantName}" → ordinate, upload CDN...`);
      } catch (err) {
        console.log(`   📷 [Foto] "${restaurantName}" → filtro Gemini fallito, uso prime ${Math.min(2, gUrls.length)}`);
      }
    }
    if (gUrls.length > 0) {
      const needed = MAX_PHOTOS - collected.length;
      const uploaded = await uploadImages(gUrls.slice(0, 10), cdnPrefix, { maxPhotos: needed, dedupeByHash: true });
      collected.push(...uploaded);
      if (uploaded.length > 0) source = source === 'none' ? 'google' : `${source}+google`;
    }
  }

  return { mediaItems: collected.slice(0, MAX_PHOTOS), source };
}

/**
 * Versione in batch con rate limiting.
 *
 * @param {Array<{name:string, config: PhotoEnrichConfig}>} items
 * @param {{ delayMs?: number, onProgress?: (i:number, total:number, name:string, source:string) => void }} [options]
 * @returns {Promise<Array<{ name:string, mediaItems: import('../shared/models').MediaItem[], source: string }>>}
 */
async function enrichPhotosBatch(items, options = {}) {
  const { delayMs = 800, onProgress } = options;
  const results = [];

  for (let i = 0; i < items.length; i++) {
    const { name, config } = items[i];
    const { mediaItems, source } = await enrichPhotos(name, config);
    results.push({ name, mediaItems, source });
    onProgress?.(i + 1, items.length, name, source);
    if (i < items.length - 1 && delayMs > 0) {
      await new Promise((r) => setTimeout(r, delayMs));
    }
  }

  return results;
}

module.exports = {
  enrichPhotos,
  enrichPhotosBatch,
  fetchFromWebsite,
  fetchFromGoogle,
};
