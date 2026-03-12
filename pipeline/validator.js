/**
 * Validator – verifica i campi obbligatori di un TipPost prima del salvataggio.
 *
 * Principio Single Responsibility: si occupa SOLO di validazione, non trasforma dati.
 *
 * Regole:
 *   - Campi obbligatori sempre presenti con valore non-nullo
 *   - mediaItems: MINIMO 2 foto per i ristoranti (category === 'food')
 *   - food_categories: almeno 1 elemento valido
 *   - food_cuisineType: non vuota
 *   - coordinates: almeno 1 elemento con lat/lon
 *   - opening_hours (in additionalInfo): se presente, deve essere in formato valido
 */

'use strict';

const { VALID_CUISINES, VALID_CATEGORIES, VALID_POST_TYPES } = require('./shared/models');
const { isValid: isValidOpeningHours } = require('./shared/opening-hours');

// ─── Definizione regole di validazione ──────────────────────────────────────

/** @typedef {{ valid: boolean, missing: string[], warnings: string[] }} ValidationResult */

const REQUIRED_FIELDS = Object.freeze([
  'name',
  'address',
  'description',
  'placeId',
  'placeName',
  'placeLatitude',
  'placeLongitude',
  'geohash',
  'category',
  'postType',
]);

const REQUIRED_FOOD_FIELDS = Object.freeze([
  'food_categories',
  'food_cuisineType',
]);

// ─── Regole individuali (Strategy pattern) ───────────────────────────────────

/**
 * Ogni regola restituisce un array di errori/warning (vuoto = ok).
 * Signature: (post) => { missing?: string[], warnings?: string[] }
 */

const rules = [
  // Campi scalari obbligatori
  function checkRequiredFields(post) {
    const missing = REQUIRED_FIELDS.filter((f) => {
      const v = post[f];
      return v === null || v === undefined || v === '';
    });
    return { missing };
  },

  // Coordinate
  function checkCoordinates(post) {
    const missing = [];
    const warnings = [];
    if (!post.placeLatitude || !isFinite(post.placeLatitude))
      missing.push('placeLatitude (numero non valido)');
    if (!post.placeLongitude || !isFinite(post.placeLongitude))
      missing.push('placeLongitude (numero non valido)');
    if (!Array.isArray(post.coordinates) || post.coordinates.length === 0)
      missing.push('coordinates');
    else if (!post.coordinates[0]?.lat || !post.coordinates[0]?.lon)
      warnings.push('coordinates[0] manca di lat o lon');
    return { missing, warnings };
  },

  // Geohash
  function checkGeohash(post) {
    const warnings = [];
    if (post.geohash && post.geohash.length < 4)
      warnings.push(`geohash troppo corto (${post.geohash.length} chars, attesi ≥9)`);
    return { warnings };
  },

  // Category e postType
  function checkEnums(post) {
    const warnings = [];
    if (post.category && !VALID_CATEGORIES.includes(post.category))
      warnings.push(`category "${post.category}" non è in ${VALID_CATEGORIES.join('|')}`);
    if (post.postType && !VALID_POST_TYPES.includes(post.postType))
      warnings.push(`postType "${post.postType}" non è in ${VALID_POST_TYPES.join('|')}`);
    return { warnings };
  },

  // Campi food
  function checkFoodFields(post) {
    if (post.category !== 'food') return {};
    const missing = [];
    const warnings = [];

    for (const f of REQUIRED_FOOD_FIELDS) {
      const v = post[f];
      if (!v || (Array.isArray(v) && v.length === 0) || v === '')
        missing.push(f);
    }

    if (Array.isArray(post.food_categories) && post.food_categories.length > 0) {
      const unknownCuisines = post.food_categories.filter((c) => !VALID_CUISINES.has(c));
      if (unknownCuisines.length > 0)
        warnings.push(`food_categories contiene valori non standard: ${unknownCuisines.join(', ')}`);
    }

    if (post.food_cuisineType) {
      const cats = post.food_cuisineType.split(';').map((c) => c.trim()).filter(Boolean);
      const unknown = cats.filter((c) => !VALID_CUISINES.has(c));
      if (unknown.length > 0)
        warnings.push(`food_cuisineType contiene valori non standard: ${unknown.join(', ')}`);
    }

    return { missing, warnings };
  },

  // MediaItems – minimo 2 foto per food
  function checkMediaItems(post) {
    const missing = [];
    const warnings = [];

    if (!Array.isArray(post.mediaItems) || post.mediaItems.length === 0) {
      missing.push('mediaItems (array vuoto)');
      return { missing };
    }

    // Ristoranti: minimo 2 foto
    if (post.category === 'food' && post.mediaItems.length < 2) {
      warnings.push(`mediaItems ha ${post.mediaItems.length} foto, servono almeno 2 per i ristoranti`);
    }

    // Ogni mediaItem deve avere url e type
    post.mediaItems.forEach((item, idx) => {
      if (!item.url) missing.push(`mediaItems[${idx}].url mancante`);
      if (!item.type) warnings.push(`mediaItems[${idx}].type mancante`);
    });

    return { missing, warnings };
  },

  // UserInfo
  function checkUserInfo(post) {
    const warnings = [];
    if (!post.userInfo?.username) warnings.push('userInfo.username mancante');
    if (!post.userInfo?.userRef) warnings.push('userInfo.userRef mancante');
    if (!post.userId) warnings.push('userId mancante');
    return { warnings };
  },

  // Opening hours (opzionale ma se presente deve essere valido)
  function checkOpeningHours(post) {
    const warnings = [];
    const oh = post.additionalInfo?.opening_hours;
    if (oh && !isValidOpeningHours(oh)) {
      warnings.push(`additionalInfo.opening_hours ha formato non standard: "${oh}"`);
    }
    return { warnings };
  },
];

// ─── Validator principale ────────────────────────────────────────────────────

/**
 * Valida un TipPost.
 *
 * @param {import('./shared/models').TipPost} post
 * @returns {ValidationResult}
 */
function validate(post) {
  const allMissing = [];
  const allWarnings = [];

  for (const rule of rules) {
    const { missing = [], warnings = [] } = rule(post);
    allMissing.push(...missing);
    allWarnings.push(...warnings);
  }

  return {
    valid: allMissing.length === 0,
    missing: allMissing,
    warnings: allWarnings,
  };
}

/**
 * Valida un array di TipPost e restituisce un report completo.
 *
 * @param {import('./shared/models').TipPost[]} posts
 * @returns {{ total: number, valid: number, invalid: number, results: Array<{index: number, name: string, result: ValidationResult}> }}
 */
function validateBatch(posts) {
  const results = posts.map((post, index) => ({
    index,
    name: post.name || `(senza nome #${index})`,
    result: validate(post),
  }));

  const valid = results.filter((r) => r.result.valid).length;

  return {
    total: posts.length,
    valid,
    invalid: posts.length - valid,
    results,
  };
}

/**
 * Formatta un ValidationResult in stringa leggibile per il log/UI.
 * @param {ValidationResult} result
 * @param {string} [name]
 * @returns {string}
 */
function formatResult(result, name = '') {
  const icon = result.valid ? '✅' : '❌';
  const lines = [`${icon} ${name || 'Post'}`];
  if (result.missing.length > 0)
    lines.push(`   MANCANTI: ${result.missing.join(', ')}`);
  if (result.warnings.length > 0)
    lines.push(`   AVVISI:   ${result.warnings.join(', ')}`);
  return lines.join('\n');
}

module.exports = { validate, validateBatch, formatResult };
