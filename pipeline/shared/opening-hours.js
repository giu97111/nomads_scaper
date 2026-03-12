/**
 * OpeningHours utility – parsing e serializzazione
 *
 * Formato stringa (stesso di tips.dart OpeningHoursSelector):
 *   "Mo-Fr 09:00-18:00; Sa 10:00-14:00; Su off"
 *   "24/7"
 *   "Mo-Su off"
 *
 * Giorni: Mo Tu We Th Fr Sa Su (indice 0–6)
 * Separatore segmenti: "; "
 * Orario: HH:MM-HH:MM
 * Chiuso: off / closed / chiuso
 */

'use strict';

const DAY_ABBR = Object.freeze(['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su']);

const DAY_INDEX = Object.freeze(
  Object.fromEntries(DAY_ABBR.map((d, i) => [d.toLowerCase(), i]))
);

// ─── Parser ──────────────────────────────────────────────────────────────────

/**
 * Risultato del parser per un singolo giorno.
 * @typedef {{ closed: boolean, from: string, to: string }} DaySchedule
 */

/**
 * Parsa una stringa opening_hours e restituisce un array di 7 DaySchedule.
 * Index 0 = Lunedì … 6 = Domenica.
 *
 * @param {string|null|undefined} raw
 * @returns {DaySchedule[]}
 */
function parse(raw) {
  const result = Array.from({ length: 7 }, () => ({
    closed: false,
    from: '09:00',
    to: '18:00',
  }));

  if (!raw || typeof raw !== 'string' || raw.trim() === '') return result;

  const s = raw.trim().toLowerCase();

  if (s === '24/7' || s === '24h') {
    return result.map(() => ({ closed: false, from: '00:00', to: '24:00' }));
  }

  for (const part of s.split(';').map((p) => p.trim()).filter(Boolean)) {
    const m = /^(mo|tu|we|th|fr|sa|su)(-(mo|tu|we|th|fr|sa|su))?\s*(.*)$/.exec(part);
    if (!m) continue;

    const startIdx = DAY_INDEX[m[1]];
    const endIdx = m[3] != null ? DAY_INDEX[m[3]] : startIdx;
    if (startIdx == null || endIdx == null) continue;

    const rest = (m[4] || '').trim();
    const isClosed = !rest || ['off', 'closed', 'chiuso'].includes(rest.toLowerCase());

    if (isClosed) {
      for (let i = startIdx; i <= endIdx; i++) result[i].closed = true;
      continue;
    }

    // Prende solo il primo range orario se ci sono più range separati da virgola
    const timeStr = rest.split(',')[0].trim();
    const range = /^(\d{1,2}:\d{2})-(\d{1,2}:\d{2})$/.exec(timeStr);
    if (range) {
      for (let i = startIdx; i <= endIdx; i++) {
        result[i].from = range[1];
        result[i].to = range[2];
        result[i].closed = false;
      }
    }
  }

  return result;
}

// ─── Serializer ──────────────────────────────────────────────────────────────

/**
 * Serializza un array di 7 DaySchedule nella stringa compatta.
 * Raggruppa giorni consecutivi con stesso orario.
 *
 * @param {DaySchedule[]} schedule
 * @returns {string}
 */
function serialize(schedule) {
  if (!schedule || schedule.length !== 7) return '';

  const allClosed = schedule.every((d) => d.closed);
  if (allClosed) return 'Mo-Su off';

  const is24h = schedule.every((d) => !d.closed && d.from === '00:00' && d.to === '24:00');
  if (is24h) return '24/7';

  const segments = [];
  let i = 0;
  while (i < 7) {
    const cur = schedule[i];
    let j = i + 1;
    while (
      j < 7 &&
      schedule[j].closed === cur.closed &&
      (cur.closed || (schedule[j].from === cur.from && schedule[j].to === cur.to))
    ) {
      j++;
    }

    const dayStr = i === j - 1 ? DAY_ABBR[i] : `${DAY_ABBR[i]}-${DAY_ABBR[j - 1]}`;
    if (cur.closed) {
      segments.push(`${dayStr} off`);
    } else {
      segments.push(`${dayStr} ${cur.from}-${cur.to}`);
    }
    i = j;
  }

  return segments.join('; ');
}

// ─── Normalizzazione da testo libero (da scraping) ───────────────────────────

/**
 * Prova a normalizzare testo libero degli orari (come appare su TripAdvisor/Google)
 * al formato standard usato dall'app.
 *
 * Esempi input:
 *   "Monday - Friday: 9:00 AM – 6:00 PM"
 *   "Lun-Vie: 09:00-18:00, Sab: 10:00-14:00, Dom: Chiuso"
 *   "Open daily 10:00-22:00"
 *
 * @param {string|Object[]|null} raw - stringa o array Google Places (periods/opening_hours)
 * @returns {string|null} - stringa normalizzata o null se non parsabile
 */
function normalizeFromScraping(raw) {
  if (!raw) return null;

  // Array di Google Places API (openingHours.weekdayText)
  if (Array.isArray(raw)) {
    return normalizeFromGoogleWeekdayText(raw);
  }

  if (typeof raw !== 'string') return null;
  const s = raw.trim();
  if (!s) return null;

  // Già nel formato corretto
  if (/^(Mo|Tu|We|Th|Fr|Sa|Su)/i.test(s)) return s;

  // "24/7" o "Open 24 hours" o simili
  if (/24[\s\/]?7|24\s*hours?|sempre aperto/i.test(s)) return '24/7';

  // "Closed" o "Chiuso"
  if (/^(closed|chiuso)$/i.test(s)) return 'Mo-Su off';

  return null;
}

/**
 * Normalizza l'array weekdayText di Google Places API.
 * Es: ["Monday: 9:00 AM – 9:00 PM", "Tuesday: 9:00 AM – 9:00 PM", ...]
 *
 * @param {string[]} weekdayText - 7 elementi, da Monday a Sunday
 * @returns {string}
 */
function normalizeFromGoogleWeekdayText(weekdayText) {
  if (!Array.isArray(weekdayText) || weekdayText.length === 0) return null;

  // Google: Monday(0)…Sunday(6), noi: Mo(0)…Su(6) = Lunedì…Domenica
  // In JS Date: 0=Sunday, ma Google weekdayText parte da Monday
  const googleDayToOurs = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'];

  const schedule = Array.from({ length: 7 }, () => ({ closed: false, from: '09:00', to: '18:00' }));

  weekdayText.forEach((line, idx) => {
    if (idx >= 7) return;
    const dayAbbr = googleDayToOurs[idx];
    const dayI = DAY_INDEX[dayAbbr.toLowerCase()];
    if (dayI == null) return;

    if (/closed|chiuso/i.test(line)) {
      schedule[dayI].closed = true;
      return;
    }

    if (/open 24 hours|24\/7|sempre aperto/i.test(line)) {
      schedule[dayI].from = '00:00';
      schedule[dayI].to = '24:00';
      return;
    }

    // "9:00 AM – 9:00 PM" oppure "09:00 – 21:00"
    const timeMatch = line.match(/(\d{1,2}:\d{2})\s*(AM|PM)?\s*[–\-]\s*(\d{1,2}:\d{2})\s*(AM|PM)?/i);
    if (timeMatch) {
      schedule[dayI].from = convertTo24h(timeMatch[1], timeMatch[2]);
      schedule[dayI].to = convertTo24h(timeMatch[3], timeMatch[4]);
    }
  });

  return serialize(schedule);
}

/**
 * Converte orario 12h in 24h.
 * @param {string} time - "9:00"
 * @param {string|null} period - "AM" | "PM" | null
 * @returns {string} - "09:00"
 */
function convertTo24h(time, period) {
  const [hStr, mStr] = time.split(':');
  let h = parseInt(hStr, 10);
  const m = mStr ? mStr.padStart(2, '0') : '00';

  if (period) {
    const p = period.toUpperCase();
    if (p === 'PM' && h !== 12) h += 12;
    if (p === 'AM' && h === 12) h = 0;
  }

  return `${String(h).padStart(2, '0')}:${m}`;
}

/**
 * Controlla se una stringa opening_hours è nel formato corretto.
 * @param {string} raw
 * @returns {boolean}
 */
function isValid(raw) {
  if (!raw || typeof raw !== 'string') return false;
  const s = raw.trim().toLowerCase();
  if (s === '24/7' || s === '24h') return true;
  const segmentRe = /^(mo|tu|we|th|fr|sa|su)(-(mo|tu|we|th|fr|sa|su))?(\s+(off|\d{1,2}:\d{2}-\d{1,2}:\d{2}))?$/;
  return s.split(';').map((p) => p.trim()).every((p) => segmentRe.test(p));
}

module.exports = { parse, serialize, normalizeFromScraping, normalizeFromGoogleWeekdayText, isValid, DAY_ABBR };
