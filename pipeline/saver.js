/**
 * Saver Firebase
 *
 * Responsabilità: salvare TipPost su Firestore (collection tips_posts).
 * Principio SRP: si occupa SOLO di persistenza, non valida né trasforma i dati.
 */

'use strict';

const path = require('path');
const { serializeForFirebase, normalizeFoodVenueType, NOMADS_USER_INFO } = require('./shared/models');

// ─── Inizializzazione Firebase ───────────────────────────────────────────────

let _db = null;
let _admin = null;

/**
 * Inizializza Firebase Admin se non già fatto.
 * @returns {{ db: FirebaseFirestore.Firestore, admin: admin.app.App }}
 */
function getFirestore() {
  if (_db) return { db: _db, admin: _admin };

  const admin = require('firebase-admin');
  const { getFirestore: _getFirestore } = require('firebase-admin/firestore');

  if (!admin.apps.length) {
    try {
      const keysPath = path.resolve(__dirname, 'keys.json');
      const serviceAccount = require(keysPath);
      admin.initializeApp({ credential: admin.credential.cert(serviceAccount) });
    } catch {
      admin.initializeApp(); // Application Default Credentials
    }
  }

  const EU_DATABASE_ID = process.env.FIREBASE_DATABASE_ID || 'nomads-eu-prod';
  _db = _getFirestore(admin.app(), EU_DATABASE_ID);
  _admin = admin;

  return { db: _db, admin };
}

// ─── Costanti ────────────────────────────────────────────────────────────────

const COLLECTION = 'tips_posts';
const BATCH_SIZE = 499; // Firestore max = 500, lasciamo margine

/** Formato createdAt/updatedAt: "March 11, 2026 at 6:20:25 PM UTC+1" */
function formatDateForExport(date) {
  if (typeof date === 'string' && / at \d{1,2}:\d{2}:\d{2} [AP]M UTC[+-]\d+$/.test(date))
    return date;
  const d = date instanceof Date ? date : new Date(date);
  const datePart = d.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });
  const timePart = d.toLocaleTimeString('en-US', {
    hour: 'numeric',
    minute: '2-digit',
    second: '2-digit',
    hour12: true,
  });
  const offsetMin = -d.getTimezoneOffset();
  const tzSign = offsetMin >= 0 ? '+' : '-';
  const tzHours = Math.abs(Math.floor(offsetMin / 60));
  const tzStr = `UTC${tzSign}${tzHours}`;
  return `${datePart} at ${timePart} ${tzStr}`;
}

/** Parsa "March 11, 2026 at 6:20:25 PM UTC+1" o ISO → Date. Ritorna null se non valido. */
function parseExportDate(str) {
  if (!str || typeof str !== 'string') return null;
  const m = str.match(/^(.+?) at (\d{1,2}:\d{2}:\d{2} [AP]M) (UTC([+-])(\d+))$/);
  if (m) {
    try {
      const tz = `GMT${m[4]}${m[5].padStart(2, '0')}00`;
      const parsed = new Date(m[1] + ' ' + m[2] + ' ' + tz);
      return isNaN(parsed.getTime()) ? null : parsed;
    } catch {
      return null;
    }
  }
  const iso = new Date(str);
  return isNaN(iso.getTime()) ? null : iso;
}

// ─── Funzioni principali ─────────────────────────────────────────────────────

/**
 * Salva un singolo TipPost su Firestore.
 *
 * @param {import('./shared/models').TipPost} post
 * @param {{ dryRun?: boolean }} [options]
 * @returns {Promise<{ docId: string, name: string }>}
 */
async function saveOne(post, options = {}) {
  const { dryRun = false } = options;

  const serialized = prepareForSave(post);

  if (dryRun) {
    return { docId: `dry-run-${Date.now()}`, name: post.name };
  }

  const { db } = getFirestore();
  const ref = db.collection(COLLECTION).doc();
  await ref.set(serialized);

  return { docId: ref.id, name: post.name };
}

/**
 * Salva un batch di TipPost su Firestore.
 * Usa batch writes per efficienza (max 499 per batch).
 *
 * @param {import('./shared/models').TipPost[]} posts
 * @param {{ dryRun?: boolean, onProgress?: (saved:number, total:number) => void }} [options]
 * @returns {Promise<{ saved: number, docIds: string[], errors: Array<{index:number,name:string,error:string}> }>}
 */
async function saveBatch(posts, options = {}) {
  const { dryRun = false, onProgress } = options;

  if (dryRun) {
    return {
      saved: posts.length,
      docIds: posts.map((_, i) => `dry-run-${i}`),
      errors: [],
    };
  }

  const { db, admin } = getFirestore();
  const docIds = [];
  const errors = [];
  let saved = 0;

  for (let start = 0; start < posts.length; start += BATCH_SIZE) {
    const chunk = posts.slice(start, start + BATCH_SIZE);
    const batch = db.batch();
    const chunkRefs = [];

    for (const post of chunk) {
      try {
        const serialized = prepareForSave(post, admin);
        const ref = db.collection(COLLECTION).doc();
        batch.set(ref, serialized);
        chunkRefs.push(ref.id);
      } catch (err) {
        errors.push({ index: start + chunkRefs.length, name: post.name, error: err.message });
        chunkRefs.push(null);
      }
    }

    await batch.commit();
    const successIds = chunkRefs.filter(Boolean);
    docIds.push(...successIds);
    saved += successIds.length;
    onProgress?.(saved, posts.length);
  }

  return { saved, docIds, errors };
}

// ─── Helpers privati ─────────────────────────────────────────────────────────

/**
 * Prepara un TipPost per il salvataggio su Firestore.
 * Schema compatibile con tips.dart e con i documenti esistenti.
 *
 *  - Rimuove campi interni (_*)
 *  - Aggiunge timestamps Firestore
 *  - Aggiunge location (GeoPoint) da placeLatitude/placeLongitude
 *  - Aggiunge campi opzionali per compatibilità (contactInfo, foodCategory, ecc.)
 *  - Assicura userInfo hardcodato
 *
 * @param {import('./shared/models').TipPost} post
 * @param {Object} [admin] - firebase-admin instance
 * @returns {Object}
 */
function prepareForSave(post, admin) {
  const serialized = serializeForFirebase(post);

  // Timestamps
  let now;
  let GeoPoint;
  try {
    const { admin: _admin } = admin ? { admin } : getFirestore();
    now = _admin.firestore.Timestamp.now();
    GeoPoint = _admin.firestore.GeoPoint;
  } catch {
    now = new Date();
    GeoPoint = null;
  }

  // createdAt: se stringa nel formato export, converti in Timestamp; altrimenti usa now
  if (typeof serialized.createdAt === 'string') {
    const parsed = parseExportDate(serialized.createdAt);
    const { admin: _admin } = getFirestore();
    serialized.createdAt = parsed ? _admin.firestore.Timestamp.fromDate(parsed) : now;
  } else {
    serialized.createdAt = serialized.createdAt ?? now;
  }
  serialized.updatedAt = now;

  // userInfo hardcodato (sempre NoMads Official)
  serialized.userId = NOMADS_USER_INFO.userId;
  serialized.userInfo = { ...NOMADS_USER_INFO };

  // location (GeoPoint) – richiesto da Firestore/tips.dart
  if (GeoPoint && serialized.placeLatitude != null && serialized.placeLongitude != null) {
    serialized.location = new GeoPoint(serialized.placeLatitude, serialized.placeLongitude);
  }

  // Campi per compatibilità con schema app (come tripadvisor-to-tips-enrich)
  if (serialized.contactInfo === undefined) serialized.contactInfo = null;
  if (serialized.foodCategory === undefined) serialized.foodCategory = null;
  if (serialized.gymCategory === undefined) serialized.gymCategory = null;
  if (serialized.other_attributes === undefined) serialized.other_attributes = null;
  if (serialized.paidOptions === undefined) serialized.paidOptions = [];
  if (serialized.relationRef === undefined) serialized.relationRef = '';

  // importSource per tracciare l'origine
  serialized.importSource = post._sourceId ? `nomads-scraper-${post._sourceId}` : 'nomads-scraper';

  // additionalInfo: food_categories anche qui (schema app)
  if (serialized.additionalInfo && serialized.food_categories?.length && !serialized.additionalInfo.food_categories) {
    serialized.additionalInfo.food_categories = serialized.food_categories;
  }

  // food_venueType: normalizza (restaurant, bar → null/bar_only/bar_and_restaurant)
  if (serialized.additionalInfo?.food_venueType != null) {
    serialized.additionalInfo.food_venueType = normalizeFoodVenueType(serialized.additionalInfo.food_venueType);
  }

  return serialized;
}

/**
 * Prepara un TipPost per export JSON (file locale).
 * Stesso schema di Firestore ma senza tipi Firestore (GeoPoint → plain object).
 * Non richiede Firebase.
 *
 * @param {import('./shared/models').TipPost} post
 * @returns {Object}
 */
function prepareForExport(post) {
  const serialized = serializeForFirebase(post);
  const now = new Date();

  serialized.createdAt = serialized.createdAt
    ? formatDateForExport(serialized.createdAt)
    : formatDateForExport(now);
  serialized.updatedAt = formatDateForExport(now);
  serialized.userId = NOMADS_USER_INFO.userId;
  serialized.userInfo = { ...NOMADS_USER_INFO };

  if (serialized.placeLatitude != null && serialized.placeLongitude != null) {
    serialized.location = { latitude: serialized.placeLatitude, longitude: serialized.placeLongitude };
  }
  if (serialized.contactInfo === undefined) serialized.contactInfo = null;
  if (serialized.foodCategory === undefined) serialized.foodCategory = null;
  if (serialized.gymCategory === undefined) serialized.gymCategory = null;
  if (serialized.other_attributes === undefined) serialized.other_attributes = null;
  if (serialized.paidOptions === undefined) serialized.paidOptions = [];
  if (serialized.relationRef === undefined) serialized.relationRef = '';
  serialized.importSource = post._sourceId ? `nomads-scraper-${post._sourceId}` : 'nomads-scraper';

  if (serialized.additionalInfo && serialized.food_categories?.length && !serialized.additionalInfo.food_categories) {
    serialized.additionalInfo.food_categories = serialized.food_categories;
  }
  if (serialized.additionalInfo?.food_venueType != null) {
    serialized.additionalInfo.food_venueType = normalizeFoodVenueType(serialized.additionalInfo.food_venueType);
  }

  return serialized;
}

/**
 * Salva i post in un file JSON locale (senza Firebase).
 *
 * @param {import('./shared/models').TipPost[]} posts
 * @param {{ outputDir?: string, cityName?: string, sourceId?: string, enriched?: boolean }} [options]
 * @returns {Promise<{ filePath: string, count: number }>}
 */
async function saveToLocalFile(posts, options = {}) {
  const fs = require('fs');
  const path = require('path');
  const { outputDir = path.join(__dirname, 'output'), cityName = 'Unknown', sourceId = 'osm', enriched = false } = options;

  if (!fs.existsSync(outputDir)) {
    fs.mkdirSync(outputDir, { recursive: true });
  }

  const safeName = cityName.replace(/[^a-zA-Z0-9_\-\s]/g, '').replace(/\s+/g, '_').slice(0, 50);
  const suffix = enriched ? 'enriched' : 'osm';
  const filePath = path.join(outputDir, `output_${safeName}_${suffix}_${Date.now()}.json`);

  const serialized = posts.map((p) => prepareForExport(p));
  const output = {
    exportedAt: new Date().toISOString(),
    city: cityName,
    source: sourceId,
    enriched,
    total: posts.length,
    posts: serialized,
  };

  fs.writeFileSync(filePath, JSON.stringify(output, null, 2), 'utf8');
  return { filePath, count: posts.length };
}

module.exports = { saveOne, saveBatch, prepareForSave, prepareForExport, saveToLocalFile };
