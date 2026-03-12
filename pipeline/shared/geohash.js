/**
 * Geohash utility – wrapper attorno a ngeohash
 *
 * Allineato con:
 *  - tips.dart  → GeohashUtil.encodeGeohash(lat, lng, precision: 9)
 *  - flows.js   → ngeohash.encode(lat, lng, precision)
 *
 * Precisioni standard nel progetto:
 *  - 9  → salvataggio nei tip_post (alta precisione)
 *  - 5  → file CDN (~5km celle)
 *  - 4  → query eventi Firestore
 */

'use strict';

let ngeohash;
try {
  ngeohash = require('ngeohash');
} catch {
  // Fallback: implementazione minima se ngeohash non è disponibile
  ngeohash = null;
}

const BASE32 = '0123456789bcdefghjkmnpqrstuvwxyz';

/**
 * Implementazione fallback (identica a tips.dart GeohashUtil).
 * Usata solo se ngeohash non è installato.
 */
function encodeNative(latitude, longitude, precision = 9) {
  let latMin = -90, latMax = 90;
  let lonMin = -180, lonMax = 180;
  let geohash = '';
  let isEven = true;
  let bit = 0;
  let ch = 0;

  while (geohash.length < precision) {
    if (isEven) {
      const lonMid = (lonMin + lonMax) / 2;
      if (longitude >= lonMid) {
        ch |= (1 << (4 - bit));
        lonMin = lonMid;
      } else {
        lonMax = lonMid;
      }
    } else {
      const latMid = (latMin + latMax) / 2;
      if (latitude >= latMid) {
        ch |= (1 << (4 - bit));
        latMin = latMid;
      } else {
        latMax = latMid;
      }
    }
    isEven = !isEven;
    bit++;
    if (bit === 5) {
      geohash += BASE32[ch];
      bit = 0;
      ch = 0;
    }
  }

  return geohash;
}

/**
 * Codifica coordinate in geohash.
 *
 * @param {number} lat
 * @param {number} lng
 * @param {number} [precision=9]
 * @returns {string}
 */
function encode(lat, lng, precision = 9) {
  if (lat == null || lng == null || !isFinite(lat) || !isFinite(lng)) return '';
  return ngeohash ? ngeohash.encode(lat, lng, precision) : encodeNative(lat, lng, precision);
}

/**
 * Decodifica un geohash in coordinate.
 * @param {string} hash
 * @returns {{ latitude: number, longitude: number }}
 */
function decode(hash) {
  if (!hash || !ngeohash) return { latitude: 0, longitude: 0 };
  return ngeohash.decode(hash);
}

/**
 * Restituisce i geohash vicini (8 celle attorno) più il centro.
 * @param {string} hash
 * @returns {string[]}
 */
function neighborsWithCenter(hash) {
  if (!hash || !ngeohash) return [hash];
  return [hash, ...ngeohash.neighbors(hash)];
}

/**
 * Genera una griglia NxN di geohash attorno a un punto.
 * Usato per coprire un raggio senza perdere celle.
 *
 * @param {number} lat
 * @param {number} lng
 * @param {number} precision - 5 per CDN (~5km/cella)
 * @param {number} [gridSize=9] - numero di celle per lato (9 → griglia 9×9 = 81 celle)
 * @returns {Set<string>}
 */
function buildGrid(lat, lng, precision = 5, gridSize = 9) {
  const cellSizeDegrees = 0.045; // ~5km per precision 5
  const center = ngeohash ? ngeohash.decode(encode(lat, lng, precision)) : { latitude: lat, longitude: lng };
  const half = Math.floor(gridSize / 2);
  const hashes = new Set();

  for (let latOffset = -half; latOffset <= half; latOffset++) {
    for (let lonOffset = -half; lonOffset <= half; lonOffset++) {
      const gridLat = center.latitude + latOffset * cellSizeDegrees;
      const gridLon = center.longitude + lonOffset * cellSizeDegrees;
      hashes.add(encode(gridLat, gridLon, precision));
    }
  }

  return hashes;
}

module.exports = { encode, decode, neighborsWithCenter, buildGrid };
