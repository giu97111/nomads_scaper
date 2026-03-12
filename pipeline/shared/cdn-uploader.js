/**
 * CDN Uploader – Backblaze B2 + Cloudflare CDN
 *
 * Scarica un'immagine da un URL e la carica su Backblaze B2,
 * poi invalida la cache Cloudflare e restituisce l'URL CDN permanente.
 *
 * Pattern identico a process-feb16-17-local.js e geohash-cdn-updater.js.
 *
 * Env vars richieste:
 *   BACKBLAZE_TIPS_IMAGES_KEY_ID  (o BACKBLAZE_KEY_ID)
 *   BACKBLAZE_TIPS_IMAGES_APP_KEY (o BACKBLAZE_APP_KEY)
 *   BACKBLAZE_BUCKET_ID           (opzionale, auto-risolto)
 *   CLOUDFLARE_ZONE_ID            (opzionale, per cache purge)
 *   CLOUDFLARE_API_TOKEN          (opzionale, per cache purge)
 */

'use strict';

const crypto = require('crypto');
const axios  = require('axios');

const CDN_BASE = 'https://cdn.nomads-official.com';
const B2_API   = 'https://api.backblazeb2.com/b2api/v2';

// Path B2 e URL CDN: tips-images/restaurant-images (path e URL devono coincidere)
const B2_UPLOAD_PATH = 'restaurant-images';
const CDN_URL_PATH = 'tips-images/restaurant-images';

// ─── Backblaze auth ───────────────────────────────────────────────────────────

let _cachedAuth   = null;
let _cachedUpload = null;
let _bucketId     = null;

async function authorizeBackblaze() {
  const keyId  = process.env.BACKBLAZE_TIPS_IMAGES_KEY_ID || process.env.BACKBLAZE_KEY_ID;
  const appKey = process.env.BACKBLAZE_TIPS_IMAGES_APP_KEY || process.env.BACKBLAZE_APP_KEY;

  if (!keyId || !appKey) {
    throw new Error('Backblaze credentials mancanti. Imposta BACKBLAZE_KEY_ID e BACKBLAZE_APP_KEY');
  }

  const authString = Buffer.from(`${keyId}:${appKey}`).toString('base64');
  const res = await axios.post(
    `${B2_API}/b2_authorize_account`, {},
    { headers: { Authorization: `Basic ${authString}` } }
  );
  return res.data;
}

async function getAuth() {
  if (!_cachedAuth) _cachedAuth = await authorizeBackblaze();
  return _cachedAuth;
}

async function getBucketId(auth) {
  if (_bucketId) return _bucketId;

  const envBucketId = process.env.BACKBLAZE_BUCKET_ID;
  if (envBucketId) { _bucketId = envBucketId; return _bucketId; }

  // Auto-risolvi il bucket "tips-images"
  const res = await axios.post(
    `${auth.apiUrl}/b2api/v2/b2_list_buckets`,
    { accountId: auth.accountId, bucketName: 'tips-images' },
    { headers: { Authorization: auth.authorizationToken } }
  );
  _bucketId = res.data.buckets?.[0]?.bucketId;
  if (!_bucketId) throw new Error('Bucket tips-images non trovato su Backblaze');
  return _bucketId;
}

async function getUploadAuth() {
  if (_cachedUpload) return _cachedUpload;
  const auth     = await getAuth();
  const bucketId = await getBucketId(auth);
  const res = await axios.post(
    `${auth.apiUrl}/b2api/v2/b2_get_upload_url`,
    { bucketId },
    { headers: { Authorization: auth.authorizationToken } }
  );
  _cachedUpload = res.data;
  return _cachedUpload;
}

// ─── Upload ───────────────────────────────────────────────────────────────────

/**
 * Carica un buffer su Backblaze B2.
 * @param {Buffer} buffer
 * @param {string} b2Path - path per upload B2 (es. "tips/images/restaurant-images/file.jpg")
 * @param {string} [mimeType]
 * @param {string} [cdnUrlPath] - path per URL CDN (se diverso da b2Path, es. "tips-images/restaurant-images/file.jpg")
 * @returns {Promise<string>} URL CDN
 */
async function uploadBuffer(buffer, b2Path, mimeType = 'image/jpeg', cdnUrlPath = null) {
  const upload = await getUploadAuth();
  const sha1   = crypto.createHash('sha1').update(buffer).digest('hex');

  await axios.post(upload.uploadUrl, buffer, {
    headers: {
      Authorization:       upload.authorizationToken,
      'X-Bz-File-Name':    encodeURIComponent(b2Path),
      'Content-Type':      mimeType,
      'Content-Length':    buffer.length,
      'X-Bz-Content-Sha1': sha1,
    },
    maxBodyLength: Infinity,
    maxContentLength: Infinity,
  });

  const urlPath = cdnUrlPath ?? b2Path;
  return `${CDN_BASE}/${urlPath}`;
}

// ─── Download + Upload ────────────────────────────────────────────────────────

/**
 * Scarica un'immagine da sourceUrl e la carica sul CDN.
 * Genera un nome file unico basato su timestamp + hash.
 *
 * @param {string} sourceUrl - URL originale dell'immagine (Google, Foursquare, sito web…)
 * @param {string} [prefix]  - prefisso opzionale per il nome file
 * @returns {Promise<string>} URL CDN permanente
 */
async function downloadAndUpload(sourceUrl, prefix = '') {
  const res = await axios.get(sourceUrl, {
    responseType: 'arraybuffer',
    timeout: 15000,
    headers: { 'User-Agent': 'Mozilla/5.0 (compatible; NomadsBot/1.0)' },
    maxContentLength: 10 * 1024 * 1024, // max 10MB
  });

  const buffer   = Buffer.from(res.data);
  const mimeType = res.headers['content-type']?.split(';')[0] || 'image/jpeg';
  const ext      = mimeType.includes('png') ? 'png' : mimeType.includes('webp') ? 'webp' : 'jpg';

  const ts       = Date.now();
  const hash     = crypto.createHash('md5').update(buffer).digest('hex').substring(0, 8);
  const filename = `${prefix ? prefix + '_' : ''}${ts}_${hash}.${ext}`;
  const b2Path  = `${B2_UPLOAD_PATH}/${filename}`;
  const cdnPath = `${CDN_URL_PATH}/${filename}`;

  const cdnUrl = await uploadBuffer(buffer, b2Path, mimeType, cdnPath);

  // Invalida cache Cloudflare (opzionale, non critico)
  purgeCloudflare([cdnUrl]).catch(() => {});

  return cdnUrl;
}

/** Estrae hash (8 char) dal filename CDN: .../xxx_xxx_xxxxxxxx.ext */
function extractHashFromCdnUrl(cdnUrl) {
  const m = String(cdnUrl).match(/_([a-f0-9]{8})\.(jpg|jpeg|png|webp)$/i);
  return m ? m[1].toLowerCase() : null;
}

/**
 * Carica in batch più immagini. Restituisce solo quelle riuscite.
 *
 * @param {string[]} sourceUrls
 * @param {string} [prefix]
 * @param {{ onProgress?: (i:number, total:number, url:string), maxPhotos?: number, dedupeByHash?: boolean }} [options]
 * @returns {Promise<import('../shared/models').MediaItem[]>}
 */
async function uploadImages(sourceUrls, prefix = '', options = {}) {
  const { onProgress, maxPhotos = 999, dedupeByHash = false } = options;
  const results = [];
  const seenHashes = new Set();

  for (let i = 0; i < sourceUrls.length && results.length < maxPhotos; i++) {
    const url = sourceUrls[i];
    onProgress?.(i + 1, sourceUrls.length, url);
    try {
      const cdnUrl = await downloadAndUpload(url, prefix);
      if (dedupeByHash) {
        const hash = extractHashFromCdnUrl(cdnUrl);
        if (hash && seenHashes.has(hash)) continue;
        if (hash) seenHashes.add(hash);
      }
      results.push({ type: 'image', url: cdnUrl, thumbnailUrl: cdnUrl });
    } catch (err) {
      console.warn(`[CDN] Upload fallito per ${url.substring(0, 60)}…: ${err.message}`);
    }
  }

  return results;
}

// ─── Cloudflare cache purge ───────────────────────────────────────────────────

async function purgeCloudflare(urls) {
  const zoneId   = process.env.CLOUDFLARE_ZONE_ID;
  const apiToken = process.env.CLOUDFLARE_API_TOKEN;
  if (!zoneId || !apiToken || urls.length === 0) return;

  await axios.post(
    `https://api.cloudflare.com/client/v4/zones/${zoneId}/purge_cache`,
    { files: urls },
    { headers: { Authorization: `Bearer ${apiToken}`, 'Content-Type': 'application/json' } }
  );
}

// ─── Reset cache auth (utile per long-running processes) ─────────────────────

function resetAuthCache() {
  _cachedAuth   = null;
  _cachedUpload = null;
  _bucketId     = null;
}

// ─── Ensure mediaItems on CDN ─────────────────────────────────────────────────

/**
 * Verifica se le credenziali CDN sono configurate.
 * @returns {boolean}
 */
function isCdnConfigured() {
  const keyId  = process.env.BACKBLAZE_TIPS_IMAGES_KEY_ID || process.env.BACKBLAZE_KEY_ID;
  const appKey = process.env.BACKBLAZE_TIPS_IMAGES_APP_KEY || process.env.BACKBLAZE_APP_KEY;
  return !!(keyId && appKey);
}

/**
 * Verifica se un URL è già sul nostro CDN.
 * @param {string} url
 * @returns {boolean}
 */
function isCdnUrl(url) {
  return typeof url === 'string' && url.startsWith(CDN_BASE);
}

/**
 * Assicura che tutti i mediaItems abbiano URL sul nostro CDN.
 * Gli URL esterni (Google, Foursquare, ecc.) vengono scaricati e caricati su CDN.
 * Se il CDN non è configurato, gli URL esterni vengono scartati (non salviamo mai URL Google).
 *
 * @param {import('./models').MediaItem[]} mediaItems
 * @param {string} [cdnPrefix]
 * @param {{ maxPhotos?: number, dedupeByHash?: boolean }} [options]
 * @returns {Promise<import('./models').MediaItem[]>}
 */
async function ensureMediaItemsOnCDN(mediaItems, cdnPrefix = '', options = {}) {
  const { maxPhotos = 999, dedupeByHash = false } = options;
  if (!mediaItems?.length) return [];

  const hasExternal = mediaItems.some((m) => {
    const u = m.url || m.thumbnailUrl;
    return u && !isCdnUrl(u);
  });
  if (hasExternal && !isCdnConfigured()) {
    console.warn('[CDN] Credenziali mancanti: URL esterni (Google/Foursquare) scartati.');
  }

  const cdnItems = [];
  const externalUrls = [];
  const seenHashes = new Set();
  for (const item of mediaItems) {
    const url = item.url || item.thumbnailUrl;
    if (!url) continue;
    if (isCdnUrl(url)) {
      if (dedupeByHash) {
        const h = extractHashFromCdnUrl(url);
        if (h && seenHashes.has(h)) continue;
        if (h) seenHashes.add(h);
      }
      cdnItems.push(item);
    } else {
      externalUrls.push(url);
    }
  }

  let uploaded = [];
  if (externalUrls.length > 0 && isCdnConfigured()) {
    const toFetch = dedupeByHash ? externalUrls.slice(0, 10) : externalUrls;
    uploaded = await uploadImages(toFetch, cdnPrefix, {
      maxPhotos: Math.max(0, maxPhotos - cdnItems.length),
      dedupeByHash,
    });
  }

  const results = [...cdnItems, ...uploaded].slice(0, maxPhotos);
  return results;
}

module.exports = {
  downloadAndUpload,
  uploadImages,
  uploadBuffer,
  resetAuthCache,
  ensureMediaItemsOnCDN,
  isCdnConfigured,
  isCdnUrl,
};
