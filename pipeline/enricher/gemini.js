/**
 * Enricher Gemini (con Google Search grounding)
 *
 * Responsabilità:
 *  - Usa Gemini 2.0 Flash + Google Search per trovare informazioni aggiornate
 *    sul ristorante: cuisine, descrizione, prezzo, orari, contatti, servizi.
 *
 * Campi restituiti (tutti finiscono in additionalInfo o campi top-level TipPost):
 *   food_categories, food_cuisineType, description, food_pricePoint,
 *   food_dietaryOptions, food_venueType, food_outdoorSeating, wifi,
 *   delivery, takeaway, reservation, phone, website, instagram,
 *   food_bar_aperitivo, food_bar_cocktails, food_bar_brunch,
 *   food_gelato_artigianale, food_gelato_iceCream, food_gelato_desserts, food_gelato_cakes,
 *   opening_hours
 *
 * Principio SRP: si occupa SOLO di AI enrichment.
 */

'use strict';

const { VALID_CUISINES, VALID_DIETARY_OPTIONS, VALID_PRICE_POINTS } = require('../shared/models');

// ─── Costanti ────────────────────────────────────────────────────────────────

const VALID_CUISINES_LIST = [...VALID_CUISINES].join(', ');
const VALID_DIETARY_LIST  = VALID_DIETARY_OPTIONS.join(', ');

// Valori ammessi per food_venueType
const VALID_VENUE_TYPES = ['bar_only', 'bar_and_restaurant', 'gelato_dolci'];

// ─── Prompt ──────────────────────────────────────────────────────────────────

/**
 * Costruisce il prompt esteso per Gemini.
 * Google Search grounding fornirà dati reali e aggiornati sul locale.
 * @param {string} [existingDescription] - descrizione base da Google/OSM/altro: Gemini la espande, non inventa da zero
 */
function buildPrompt(name, cityName, address, sourceUrl, existingDescription = null) {
  const locationHint = address ? `${name}, ${address}, ${cityName}` : `${name}, ${cityName}`;
  const urlHint = sourceUrl ? `\nSource URL: ${sourceUrl}` : '';
  const descHint = existingDescription
    ? `\n\nCRITICAL - Base description: "${existingDescription}"\nEXPAND it to 250-350 chars. Add: cuisine details, atmosphere, specialties, location. Keep facts, add more. NEVER return a short description.`
    : '\n\nCreate a rich description from web search. MINIMUM 250 chars, target 300. Include cuisine, atmosphere, specialties.';

  return `You are a restaurant data expert. Search the web for: "${locationHint}"${urlHint}${descHint}

Find as much information as possible about this restaurant/venue and reply ONLY with valid JSON (no markdown fences, no extra text):

{
  "food_categories": ["pizza", "italian"],
  "food_cuisineType": "pizza;italian",
  "description": "English description, 250-350 chars.",
  "food_pricePoint": "Medio",
  "food_dietaryOptions": [],
  "food_venueType": null,
  "food_outdoorSeating": false,
  "wifi": false,
  "delivery": false,
  "takeaway": false,
  "reservation": false,
  "phone": null,
  "website": null,
  "instagram": null,
  "food_bar_aperitivo": false,
  "food_bar_cocktails": false,
  "food_bar_brunch": false,
  "food_gelato_artigianale": false,
  "food_gelato_iceCream": false,
  "food_gelato_desserts": false,
  "food_gelato_cakes": false,
  "opening_hours": null
}

Rules:
- description: MANDATORY 250-350 chars. Expand base if given. Include cuisine, atmosphere, specialties. Short descriptions are INVALID.
- food_categories: use ONLY values from this list: ${VALID_CUISINES_LIST}
- food_cuisineType: same values joined with ";"
- food_pricePoint: one of "Basso" / "Medio" / "Alto"
- food_dietaryOptions: array with values from: ${VALID_DIETARY_LIST}
- food_venueType: one of "bar_only", "bar_and_restaurant", "gelato_dolci", or null if it's a regular restaurant
- food_outdoorSeating, wifi, delivery, takeaway, reservation: true/false (null if unknown)
- food_bar_aperitivo, food_bar_cocktails, food_bar_brunch: true if the venue offers these services
- food_gelato_artigianale, food_gelato_iceCream, food_gelato_desserts, food_gelato_cakes: true if the venue offers these
- phone: international format e.g. "+34 912 345 678" or null
- website: full URL or null
- instagram: only the @handle or full Instagram URL, or null
- opening_hours: use format like "Mo-Fr 09:00-22:00; Sa 10:00-23:00; Su off" or "24/7" or null
- If unknown, use null / false / [] / "international" / "Medio"`;
}

// ─── Parser risposta ─────────────────────────────────────────────────────────

/**
 * Parsa e valida la risposta JSON di Gemini.
 * @param {string} text
 * @returns {GeminiEnrichResult|null}
 */
function parseGeminiResponse(text) {
  if (!text) return null;

  // Rimuove eventuali code fences markdown
  const cleaned = text.replace(/```json\s*/gi, '').replace(/```\s*/g, '').trim();
  const jsonMatch = cleaned.match(/\{[\s\S]*\}/);
  if (!jsonMatch) return null;

  let parsed;
  try {
    parsed = JSON.parse(jsonMatch[0]);
  } catch {
    return null;
  }

  // ── food_categories / cuisineType ─────────────────────────────────────────
  const rawCats = Array.isArray(parsed.food_categories) ? parsed.food_categories : [];
  const validCats = rawCats
    .map((c) => String(c).toLowerCase().trim())
    .filter((c) => VALID_CUISINES.has(c));
  const food_categories = validCats.length > 0 ? validCats : ['international'];
  const food_cuisineType = food_categories.join(';');

  // ── dietary ───────────────────────────────────────────────────────────────
  const rawDietary = Array.isArray(parsed.food_dietaryOptions) ? parsed.food_dietaryOptions : [];
  const food_dietaryOptions = rawDietary.filter((d) => VALID_DIETARY_OPTIONS.includes(d));

  // ── pricePoint ────────────────────────────────────────────────────────────
  const food_pricePoint = VALID_PRICE_POINTS.includes(parsed.food_pricePoint)
    ? parsed.food_pricePoint
    : 'Medio';

  // ── description ───────────────────────────────────────────────────────────
  const description = typeof parsed.description === 'string'
    ? parsed.description.substring(0, 400)
    : '';

  // ── venueType ─────────────────────────────────────────────────────────────
  const food_venueType = VALID_VENUE_TYPES.includes(parsed.food_venueType)
    ? parsed.food_venueType
    : null;

  // ── booleans ──────────────────────────────────────────────────────────────
  const bool = (v) => (v === true ? true : v === false ? false : null);

  // ── strings ───────────────────────────────────────────────────────────────
  const str = (v) => (typeof v === 'string' && v.trim() ? v.trim() : null);

  // ── opening_hours ─────────────────────────────────────────────────────────
  const rawHours = str(parsed.opening_hours);

  return {
    food_categories,
    food_cuisineType,
    description,
    food_pricePoint,
    food_dietaryOptions,
    food_venueType,
    food_outdoorSeating: bool(parsed.food_outdoorSeating),
    wifi:                bool(parsed.wifi),
    delivery:            bool(parsed.delivery),
    takeaway:            bool(parsed.takeaway),
    reservation:         bool(parsed.reservation),
    phone:               str(parsed.phone),
    website:             str(parsed.website),
    instagram:           str(parsed.instagram),
    food_bar_aperitivo:  bool(parsed.food_bar_aperitivo),
    food_bar_cocktails:  bool(parsed.food_bar_cocktails),
    food_bar_brunch:     bool(parsed.food_bar_brunch),
    food_gelato_artigianale: bool(parsed.food_gelato_artigianale),
    food_gelato_iceCream:    bool(parsed.food_gelato_iceCream),
    food_gelato_desserts:    bool(parsed.food_gelato_desserts),
    food_gelato_cakes:       bool(parsed.food_gelato_cakes),
    opening_hours: rawHours,
  };
}

// ─── Fallback sicuro ─────────────────────────────────────────────────────────

function defaultResult(placeName) {
  return {
    food_categories: ['international'],
    food_cuisineType: 'international',
    description: `Restaurant in ${placeName}.`,
    food_pricePoint: 'Medio',
    food_dietaryOptions: [],
    food_venueType: null,
    food_outdoorSeating: null,
    wifi: null,
    delivery: null,
    takeaway: null,
    reservation: null,
    phone: null,
    website: null,
    instagram: null,
    food_bar_aperitivo: null,
    food_bar_cocktails: null,
    food_bar_brunch: null,
    food_gelato_artigianale: null,
    food_gelato_iceCream: null,
    food_gelato_desserts: null,
    food_gelato_cakes: null,
    opening_hours: null,
  };
}

// ─── Funzione principale ─────────────────────────────────────────────────────

/**
 * Arricchisce un ristorante usando Gemini + Google Search grounding.
 *
 * @param {{ name: string, placeName: string, address?: string, sourceUrl?: string, description?: string }} partialPost
 * @param {string} apiKey   - GEMINI_API_KEY
 * @returns {Promise<GeminiEnrichResult>}
 */
async function enrich(partialPost, apiKey) {
  if (!apiKey) throw new Error('GEMINI_API_KEY mancante');

  console.log(`   🤖 [Gemini] "${partialPost.name}" → chiamata API (Search grounding + testo)...`);

  let GoogleGenerativeAI;
  try {
    ({ GoogleGenerativeAI } = require('@google/generative-ai'));
  } catch {
    throw new Error('Libreria @google/generative-ai non installata. Esegui: npm install @google/generative-ai');
  }

  const genAI = new GoogleGenerativeAI(apiKey);

  // Prova prima con Google Search grounding (richiede quota specifica),
  // se fallisce cade back su modello standard.
  let text = '';
  let usedSearch = false;

  const existingDesc = typeof partialPost.description === 'string' && partialPost.description.trim()
    ? partialPost.description.trim()
    : null;

  try {
    const modelWithSearch = genAI.getGenerativeModel({
      model: 'gemini-2.0-flash',
      tools: [{ googleSearch: {} }],
    });

    const prompt = buildPrompt(
      partialPost.name,
      partialPost.placeName,
      partialPost.address ?? null,
      partialPost.sourceUrl ?? null,
      existingDesc,
    );

    const result = await modelWithSearch.generateContent(prompt);
    text = result?.response?.text?.() ?? '';
    usedSearch = true;
    console.log(`   🤖 [Gemini] "${partialPost.name}" → Search grounding OK`);
  } catch (searchErr) {
    // Google Search grounding non disponibile (quota o API key non abilitata)
    console.log(`   🤖 [Gemini] "${partialPost.name}" → Search grounding non disponibile, uso modello base`);

    const modelBase = genAI.getGenerativeModel({ model: 'gemini-2.0-flash' });
    const prompt = buildPrompt(
      partialPost.name,
      partialPost.placeName,
      partialPost.address ?? null,
      partialPost.sourceUrl ?? null,
      existingDesc,
    );
    const result = await modelBase.generateContent(prompt);
    text = result?.response?.text?.() ?? '';
  }

  if (process.env.GEMINI_DEBUG === '1') {
    console.log(`[Gemini] "${partialPost.name}" (search=${usedSearch})\n${text.substring(0, 400)}`);
  }

  const parsed = parseGeminiResponse(text);
  if (!parsed) {
    console.log(`   ⚠️ [Gemini] "${partialPost.name}" → risposta non parsabile, uso fallback`);
    return defaultResult(partialPost.placeName);
  }
  return parsed;
}

/**
 * Arricchisce in batch con rate limiting.
 *
 * @param {Array} items
 * @param {string} apiKey
 * @param {{ delayMs?: number, onProgress?: Function }} [options]
 * @returns {Promise<GeminiEnrichResult[]>}
 */
async function enrichBatch(items, apiKey, options = {}) {
  const { delayMs = 800, onProgress } = options;
  const results = [];

  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    onProgress?.(i + 1, items.length, item.name);

    try {
      const enriched = await enrich(item, apiKey);
      results.push(enriched);
    } catch (err) {
      console.warn(`[Gemini] Errore per "${item.name}": ${err.message}`);
      results.push(defaultResult(item.placeName));
    }

    if (i < items.length - 1 && delayMs > 0) {
      await new Promise((r) => setTimeout(r, delayMs));
    }
  }

  return results;
}

module.exports = { enrich, enrichBatch, buildPrompt, parseGeminiResponse, defaultResult };
