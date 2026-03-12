/**
 * Modello dati condiviso – TipPost (ristoranti, eventi, ecc.)
 *
 * Rispecchia esattamente lo schema Firebase tips_posts / tips.dart.
 * Tutti i componenti della pipeline (validator, enricher, saver) usano questo modello.
 */

'use strict';

// ─── Costanti schema ────────────────────────────────────────────────────────

const VALID_CATEGORIES = Object.freeze(['food', 'event', 'tourism', 'other']);
const VALID_POST_TYPES = Object.freeze(['tip', 'event']);

const VALID_CUISINES = Object.freeze(new Set([
  // 🌍 Top popular
  'local', 'italian', 'pizza', 'regional', 'portuguese', 'japanese', 'chinese',
  'spanish', 'sushi', 'burger',
  // 🇮🇹🇪🇸🇫🇷 Europa
  'mediterranean', 'pasta', 'tapas', 'french', 'greek', 'european', 'traditional',
  'canarian',
  // 🇯🇵🇨🇳🇰🇷 Asia
  'ramen', 'noodle', 'thai', 'korean', 'vietnamese', 'nepalese', 'oriental', 'asian',
  // 🥙 Medio Oriente & Africa
  'lebanese', 'arab', 'kebab', 'turkish', 'persian', 'moroccan', 'african', 'jewish',
  // 🌮 Americhe
  'mexican', 'american', 'brazilian', 'argentinian', 'peruvian', 'filipino',
  // 🍖 Carne & Grill
  'steak_house', 'barbecue', 'grill', 'chicken',
  // 🐟 Pesce & Seafood
  'seafood', 'fish', 'poke',
  // 🥗 Vegetariano & Healthy
  'salad', 'indian', 'vegan', 'vegetarian',
  // ☕ Caffè & Breakfast
  'coffee_shop', 'breakfast', 'brunch',
  // 🍔 Fast Food & Snack
  'sandwich', 'deli', 'friture',
  // 🍰 Dessert & Dolci
  'dessert', 'cake', 'ice_cream',
  // 🍽️ Altro
  'fine_dining', 'bistro', 'international', 'fusion',
]));

const VALID_DIETARY_OPTIONS = Object.freeze([
  'Vegetariano', 'Vegano', 'Senza Glutine', 'Halal', 'Kosher',
]);

const VALID_PRICE_POINTS = Object.freeze(['Basso', 'Medio', 'Alto']);

/** Valori validi per food_venueType (tips.dart) */
const VALID_VENUE_TYPES = Object.freeze(['bar_only', 'bar_and_restaurant', 'gelato_dolci']);

/**
 * Normalizza food_venueType per lo schema app.
 * Valori validi: bar_only, bar_and_restaurant, gelato_dolci. Altro → null.
 * @param {string|null|undefined} v
 * @returns {string|null}
 */
function normalizeFoodVenueType(v) {
  if (!v) return null;
  const s = String(v).toLowerCase().trim();
  if (VALID_VENUE_TYPES.includes(s)) return s;
  return null;
}

/**
 * Formato opening_hours (compatibile con tips.dart OpeningHoursSelector):
 *
 *   "Mo-Fr 09:00-18:00; Sa 10:00-14:00; Su off"
 *   "24/7"
 *   "Mo-Su off"
 *
 * - Giorni: Mo Tu We Th Fr Sa Su
 * - Range giorni: Mo-Fr
 * - Orario: HH:MM-HH:MM
 * - Chiuso: off
 * - Separatore: "; " (punto e virgola + spazio)
 * - 24h: "24/7" oppure orario 00:00-24:00
 */

// ─── Struttura UserInfo (hardcodata per theFounder) ───────────────────────────

const NOMADS_USER_INFO = Object.freeze({
  userId: 'jep08uMnVnQIbmfIuXoLwueMNxt2',
  username: 'NoMads Official',
  userImg: 'https://cdn.nomads-official.com/profiles-images/profile_jep08uMnVnQIbmfIuXoLwueMNxt2_1760287876756.jpg',
  userRef: 'users_public/jep08uMnVnQIbmfIuXoLwueMNxt2',
});

// ─── Struttura MediaItem ─────────────────────────────────────────────────────

/**
 * @typedef {Object} MediaItem
 * @property {'image'|'video'} type
 * @property {string} url
 * @property {string} [thumbnailUrl]
 * @property {string} [name]
 */

// ─── Struttura AdditionalInfo (ristoranti) ───────────────────────────────────

/**
 * food_venueType values:
 *   null / undefined  → regular restaurant
 *   'bar_only'        → only a bar
 *   'bar_and_restaurant' → bar + restaurant
 *   'gelato_dolci'    → gelato / dessert shop
 *
 * @typedef {Object} AdditionalInfo
 * @property {boolean} [air_conditioning]
 * @property {boolean} [delivery]
 * @property {boolean} [food_bar_aperitivo]
 * @property {boolean} [food_bar_brunch]
 * @property {boolean} [food_bar_cocktails]
 * @property {boolean} [food_breakfast_brunch]
 * @property {boolean} [food_breakfast_coffee]
 * @property {boolean} [food_breakfast_pastries]
 * @property {boolean} [food_gelato_artigianale]
 * @property {boolean} [food_gelato_cakes]
 * @property {boolean} [food_gelato_desserts]
 * @property {boolean} [food_gelato_iceCream]
 * @property {boolean} [food_isBar]
 * @property {boolean} [food_isBreakfast]
 * @property {boolean} [food_isGelatoDolci]
 * @property {boolean} [food_isRestaurant]
 * @property {boolean} [food_outdoorSeating]
 * @property {boolean} [indoor_seating]
 * @property {boolean} [is_bar]
 * @property {boolean} [is_only_bar]
 * @property {boolean} [reservation]
 * @property {boolean} [takeaway]
 * @property {boolean} [wheelchair]
 * @property {boolean} [wifi]
 * @property {string}  [website]
 * @property {string}  [instagram]
 * @property {string}  [opening_hours]    - formato "Mo-Fr 09:00-18:00; Sa off"
 * @property {string}  [phone]
 * @property {string}  [food_pricePoint]  - "Basso"|"Medio"|"Alto"
 * @property {string}  [food_venueType]   - "bar_only"|"bar_and_restaurant"|"gelato_dolci"|null
 * @property {string}  [food_cuisineType] - "italian;pizza;..." (semicolon separated)
 * @property {string[]}[food_dietaryOptions]
 * @property {boolean} [imported_from_osm]
 * @property {boolean} [imported_from_tripadvisor]
 * @property {boolean} [imported_from_google_places]
 * @property {string}  [import_date]
 * @property {string}  [source_city]
 * @property {string}  [tripadvisor_id]
 * @property {string}  [osm_id]
 */

// ─── Struttura TipPost completa ──────────────────────────────────────────────

/**
 * @typedef {Object} TipPost
 *
 * Campi identificativi
 * @property {string} name
 * @property {string} address
 * @property {string} description
 * @property {string} placeId              - Google Place ID o fallback generato
 * @property {string} placeName            - Nome città / area
 * @property {number} placeLatitude
 * @property {number} placeLongitude
 * @property {string} geohash              - Precisione 9, formato ngeohash
 * @property {{lat:number, lon:number}[]} coordinates
 *
 * Classificazione
 * @property {string} category             - "food" | "event" | "tourism"
 * @property {string} postType             - "tip" | "event"
 * @property {string} tourismCategory      - null per food
 *
 * Food specifici (solo se category === "food")
 * @property {string[]} food_categories    - es. ["mediterranean","spanish"]
 * @property {string}   food_cuisineType   - "mediterranean;spanish;canarian"
 * @property {string[]} food_dietaryOptions
 *
 * Media
 * @property {MediaItem[]} mediaItems      - MINIMO 2 foto per ristoranti
 *
 * Pricing
 * @property {string} priceRange           - "0"–"10"
 *
 * User
 * @property {string} userId
 * @property {Object} userInfo             - { userImg, userRef, username }
 *
 * Metadata
 * @property {Object} createdAt            - Firestore Timestamp
 * @property {Object} updatedAt            - Firestore Timestamp
 * @property {number} likeCount
 * @property {number} dislikeCount
 * @property {number} viewsCount
 * @property {number} ranking
 * @property {boolean} ai
 * @property {string} url
 * @property {string[]} hiddenFor
 * @property {AdditionalInfo} additionalInfo
 * @property {Object} description_enhanced - { it, en, ... } or null
 */

/**
 * Crea un TipPost con valori di default sicuri.
 * I campi obbligatori non vengono valorizzati (rimangono null/undefined)
 * così il Validator può segnalarli.
 *
 * @param {Partial<TipPost>} fields
 * @returns {TipPost}
 */
function createTipPost(fields = {}) {
  return {
    // Identificativi – OBBLIGATORI
    name: fields.name ?? null,
    address: fields.address ?? null,
    description: fields.description ?? null,
    placeId: fields.placeId ?? null,
    placeName: fields.placeName ?? null,
    placeLatitude: fields.placeLatitude ?? null,
    placeLongitude: fields.placeLongitude ?? null,
    geohash: fields.geohash ?? null,
    coordinates: fields.coordinates ?? [],

    // Classificazione
    category: fields.category ?? 'food',
    postType: fields.postType ?? 'tip',
    tourismCategory: fields.tourismCategory ?? null,

    // Food
    food_categories: fields.food_categories ?? [],
    food_cuisineType: fields.food_cuisineType ?? null,
    food_dietaryOptions: fields.food_dietaryOptions ?? [],

    // Media – OBBLIGATORIO (min 2)
    mediaItems: fields.mediaItems ?? [],

    // Pricing
    priceRange: fields.priceRange ?? '0',

    // User (hardcodato da pipeline)
    userId: fields.userId ?? NOMADS_USER_INFO.userId,
    userInfo: fields.userInfo ?? { ...NOMADS_USER_INFO },

    // Metadata
    createdAt: fields.createdAt ?? null,
    updatedAt: fields.updatedAt ?? null,
    likeCount: fields.likeCount ?? 0,
    likesCount: fields.likesCount ?? 0,
    dislikeCount: fields.dislikeCount ?? 0,
    viewsCount: fields.viewsCount ?? 0,
    savesCount: fields.savesCount ?? 0,
    ranking: fields.ranking ?? 0,
    ai: fields.ai ?? false,
    url: fields.url ?? '',
    hiddenFor: fields.hiddenFor ?? [],
    description_enhanced: fields.description_enhanced ?? null,

    // Import metadata
    additionalInfo: fields.additionalInfo ?? {},

    // Source info (non salvato su Firebase, usato internamente)
    _sourceId: fields._sourceId ?? null,
    _rawData: fields._rawData ?? null,
  };
}

/**
 * Serializza un TipPost per Firebase (rimuove campi interni _*)
 * @param {TipPost} post
 * @returns {Object}
 */
function serializeForFirebase(post) {
  const result = { ...post };
  for (const key of Object.keys(result)) {
    if (key.startsWith('_')) delete result[key];
  }
  return result;
}

module.exports = {
  createTipPost,
  serializeForFirebase,
  normalizeFoodVenueType,
  VALID_CATEGORIES,
  VALID_POST_TYPES,
  VALID_CUISINES,
  VALID_DIETARY_OPTIONS,
  VALID_PRICE_POINTS,
  VALID_VENUE_TYPES,
  NOMADS_USER_INFO,
};
