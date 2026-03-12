/**
 * API: POST /api/osm-preview
 *
 * Recupera i dati OSM per una città e restituisce un'anteprima (lista locali).
 */

import { NextRequest } from 'next/server';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function POST(req: NextRequest) {
  const body = await req.json();
  const { city, maxItems = 50, countOnly = false } = body;

  if (!city?.name) {
    return new Response(JSON.stringify({ error: 'city.name è obbligatorio' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const lat = city.lat ?? null;
  const lng = city.lng ?? null;

  try {
    const osmModule = await import('@pipeline/sources/osm/index.js');
    const geocodeCity = (osmModule as Record<string, unknown>).geocodeCity as (name: string) => Promise<{ lat: number; lng: number } | null>;
    const osmSource = osmModule.default;

    let resolvedLat = lat;
    let resolvedLng = lng;

    if (!resolvedLat || !resolvedLng) {
      const coords = await geocodeCity(city.name);
      if (!coords) {
        return new Response(
          JSON.stringify({ error: `Città "${city.name}" non trovata su Nominatim` }),
          { status: 404, headers: { 'Content-Type': 'application/json' } }
        );
      }
      resolvedLat = coords.lat;
      resolvedLng = coords.lng;
    }

    const limit = countOnly ? 9999 : Math.min(maxItems, 200);
    const elements = await osmSource.search({
      cityName: city.name,
      lat: resolvedLat,
      lng: resolvedLng,
      maxResults: limit,
    });

    if (countOnly) {
      return new Response(
        JSON.stringify({
          city: city.name,
          lat: resolvedLat,
          lng: resolvedLng,
          total: elements.length,
        }),
        { headers: { 'Content-Type': 'application/json' } }
      );
    }

    const preview = elements.map((el: { tags?: Record<string, string>; lat?: number; lon?: number; center?: { lat: number; lon: number }; id: string }) => {
      const tags = el.tags || {};
      const name = tags.name || tags['name:en'] || tags['name:it'] || 'Senza nome';
      const lat = el.lat ?? el.center?.lat ?? null;
      const lng = el.lon ?? el.center?.lon ?? null;
      const amenity = tags.amenity || '';
      const cuisine = tags.cuisine || '';
      const address = [tags['addr:street'], tags['addr:housenumber'], tags['addr:city']]
        .filter(Boolean)
        .join(', ') || city.name;
      return { id: String(el.id), name, address, lat, lng, amenity, cuisine };
    });

    return new Response(
      JSON.stringify({
        city: city.name,
        lat: resolvedLat,
        lng: resolvedLng,
        total: preview.length,
        items: preview,
      }),
      { headers: { 'Content-Type': 'application/json' } }
    );
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    return new Response(
      JSON.stringify({ error: msg }),
      { status: 500, headers: { 'Content-Type': 'application/json' } }
    );
  }
}
