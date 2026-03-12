// Tipi condivisi tra componenti e API

export interface City {
  name: string;
  lat: number;
  lng: number;
}

export type ScrapeType = 'restaurants'; // | 'events' in futuro

export type SourceId = 'osm';

export interface Source {
  id: SourceId;
  displayName: string;
  description: string;
  supportedTypes: ScrapeType[];
}

export interface ScrapeJobConfig {
  city: City;
  type: ScrapeType;
  sourceId: SourceId;
  maxItems: number;
  skipEnrichment: boolean; // true = solo OSM, false = OSM + Gemini + Google Places
}

// Evento SSE emesso dall'orchestrator
export type ScrapeEventType =
  | 'start'
  | 'phase'
  | 'progress'
  | 'skip'
  | 'invalid'
  | 'warning'
  | 'error'
  | 'done';

export interface ScrapeEvent {
  event: ScrapeEventType;
  timestamp: string;
  cityName?: string;
  sourceId?: string;
  maxItems?: number;
  dryRun?: boolean;
  phase?: 'search' | 'enrich' | 'save';
  message?: string;
  done?: boolean;
  found?: number;
  enriched?: number;
  saved?: number;
  current?: number;
  total?: number;
  page?: number;
  name?: string;
  reason?: string;
  missing?: string[];
  warnings?: string[];
  error?: string;
  // risultato finale
  result?: ScrapeJobResult;
}

export interface ScrapeJobResult {
  total: number;
  enriched: number;
  valid: number;
  invalid: number;
  saved: number;
  filePath?: string | null;
  invalidItems: Array<{ name: string; missing: string[]; warnings: string[] }>;
  errors: Array<{ name: string; error: string }>;
}

export const SOURCES: Source[] = [
  {
    id: 'osm',
    displayName: 'OpenStreetMap',
    description: 'Dati OSM gratuiti — ristoranti, bar, café',
    supportedTypes: ['restaurants'],
  },
];

export const SCRAPE_TYPES: { id: ScrapeType; label: string; icon: string }[] = [
  { id: 'restaurants', label: 'Ristoranti', icon: '🍽️' },
  // { id: 'events', label: 'Eventi', icon: '🎉' }, // prossima fase
];
