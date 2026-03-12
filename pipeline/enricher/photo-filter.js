/**
 * Filtro foto con Gemini Vision – preferisce foto del ristorante (interno/esterno)
 * rispetto a foto di piatti/cibo.
 *
 * Google Places non fornisce metadati sul contenuto delle foto.
 * Usiamo Gemini per classificare ogni immagine e tenere solo quelle del locale.
 */

'use strict';

const axios = require('axios');

/**
 * Scarica un'immagine e la restituisce come buffer.
 * @param {string} url
 * @returns {Promise<Buffer|null>}
 */
async function downloadImage(url) {
  try {
    const res = await axios.get(url, {
      responseType: 'arraybuffer',
      timeout: 10000,
      headers: { 'User-Agent': 'NomadsScraper/1.0' },
      maxContentLength: 5 * 1024 * 1024, // 5MB
    });
    return Buffer.from(res.data);
  } catch {
    return null;
  }
}

/**
 * Classifica un'immagine con Gemini: RESTAURANT (locale) o FOOD (piatto).
 * @param {Buffer} imageBuffer
 * @param {string} mimeType
 * @param {string} apiKey
 * @returns {Promise<'restaurant'|'food'>}
 */
async function classifyImage(imageBuffer, mimeType, apiKey) {
  const { GoogleGenerativeAI } = require('@google/generative-ai');
  const genAI = new GoogleGenerativeAI(apiKey);
  const model = genAI.getGenerativeModel({ model: 'gemini-2.0-flash' });

  const part = {
    inlineData: {
      data: imageBuffer.toString('base64'),
      mimeType: mimeType || 'image/jpeg',
    },
  };

  const prompt = `Look at this image. Does it show:
- RESTAURANT: The venue itself (interior, exterior, building, dining room, terrace, bar area, wide shot of the space, people dining)?
- FOOD: Close-up of a single dish, plate, or meal (no visible restaurant space)?

Prefer RESTAURANT for any image showing the restaurant environment. Only use FOOD for tight close-ups of plates/dishes.

Reply with ONLY one word: RESTAURANT or FOOD`;

  const result = await model.generateContent([prompt, part]);
  const text = (result?.response?.text?.() || '').toUpperCase().trim();

  if (text.includes('RESTAURANT')) return 'restaurant';
  return 'food';
}

/**
 * Filtra le foto da Google: preferisce quelle che mostrano il ristorante.
 * Scarica ogni immagine, la classifica con Gemini Vision, ordina per preferenza.
 *
 * @param {string[]} photoUrls - URL delle foto Google
 * @param {string} geminiApiKey
 * @param {{ maxToAnalyze?: number, minRestaurant?: number }} [options]
 * @returns {Promise<string[]>} URL ordinate (ristorante prima, cibo dopo)
 */
async function filterPhotosForRestaurant(photoUrls, geminiApiKey, options = {}) {
  const { maxToAnalyze = 8, minRestaurant = 2 } = options;
  if (!geminiApiKey || !photoUrls?.length) return photoUrls.slice(0, 2);

  const results = [];
  const urls = photoUrls.slice(0, maxToAnalyze);

  for (let i = 0; i < urls.length; i++) {
    const url = urls[i];
    const buffer = await downloadImage(url);
    if (!buffer) {
      console.log(`      [Gemini Vision] foto ${i + 1}/${urls.length}: download fallito`);
      continue;
    }

    const mimeType = url.includes('.png') ? 'image/png' : 'image/jpeg';
    try {
      const label = await classifyImage(buffer, mimeType, geminiApiKey);
      results.push({ url, label });
      console.log(`      [Gemini Vision] foto ${i + 1}/${urls.length}: ${label.toUpperCase()}`);
    } catch (err) {
      results.push({ url, label: 'food' });
      console.log(`      [Gemini Vision] foto ${i + 1}/${urls.length}: errore → FOOD`);
    }

    // Rate limit
    if (i < urls.length - 1) {
      await new Promise((r) => setTimeout(r, 300));
    }
  }

  const nRest = results.filter((r) => r.label === 'restaurant').length;
  console.log(`      [Gemini Vision] totale: ${nRest} ristorante, ${results.length - nRest} cibo`);

  // Ordina: restaurant prima
  const sorted = results.sort((a, b) => {
    if (a.label === 'restaurant' && b.label !== 'restaurant') return -1;
    if (a.label !== 'restaurant' && b.label === 'restaurant') return 1;
    return 0;
  });

  return sorted.map((r) => r.url);
}

module.exports = { filterPhotosForRestaurant, classifyImage };
