/**
 * Salvataggio locale JSON – senza dipendenze Firebase.
 * Usato dalla dashboard per evitare di caricare firebase-admin.
 */

'use strict';

const path = require('path');
const fs = require('fs');
const { serializeForFirebase, normalizeFoodVenueType, NOMADS_USER_INFO } = require('./shared/models');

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

async function saveToLocalFile(posts, options = {}) {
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

module.exports = { saveToLocalFile, prepareForExport };
