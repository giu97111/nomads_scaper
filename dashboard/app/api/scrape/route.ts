/**
 * API Route: POST /api/scrape
 *
 * Avvia la pipeline di scraping e streamma gli eventi via SSE.
 * Salva sempre in locale (pipeline/output/), mai su Firebase.
 */

import { NextRequest } from 'next/server';

export const dynamic = 'force-dynamic';
export const maxDuration = 300; // 5 minuti max

export async function POST(req: NextRequest) {
  const body = await req.json();
  const { city, type, sourceId = 'osm', maxItems = 50, skipEnrichment = false } = body;

  if (!city?.name || !type) {
    return new Response(JSON.stringify({ error: 'city e type sono obbligatori' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const googleApiKey = process.env.GOOGLE_MAPS_API_KEY || '';
  const geminiApiKey = process.env.GEMINI_API_KEY || '';

  // Per arricchimento servono Google e Gemini
  if (!skipEnrichment && !googleApiKey) {
    return new Response(JSON.stringify({ error: 'GOOGLE_MAPS_API_KEY richiesta per arricchimento' }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  // SSE stream
  const encoder = new TextEncoder();

  const stream = new ReadableStream({
    async start(controller) {
      const send = (data: object) => {
        controller.enqueue(encoder.encode(`data: ${JSON.stringify(data)}\n\n`));
      };

      try {
        const { createOrchestrator } = await import('@pipeline/orchestrator.js');
        const { saveToLocalFile } = await import('@pipeline/save-local.js');

        const orchestrator = createOrchestrator();

        orchestrator.on('start',    (e) => send(e));
        orchestrator.on('phase',    (e) => send(e));
        orchestrator.on('progress', (e) => send(e));
        orchestrator.on('skip',     (e) => send(e));
        orchestrator.on('invalid',  (e) => send(e));
        orchestrator.on('warning',  (e) => send(e));
        orchestrator.on('error',    (e) => send(e));
        orchestrator.on('done',     async (e) => {
          const result = e.result;
          let filePath: string | null = null;

          if (result && orchestrator._localPosts?.length) {
            const { filePath: fp } = await saveToLocalFile(orchestrator._localPosts, {
              cityName: city.name,
              sourceId,
              enriched: !skipEnrichment,
            });
            filePath = fp;
          }

          send({ ...e, event: 'done', result: result ? { ...result, filePath } : result });
          controller.close();
        });

        await orchestrator.run({
          cityName: city.name,
          sourceId,
          type,
          cityLat: city.lat,
          cityLng: city.lng,
          googleApiKey,
          geminiApiKey,
          maxItems: Math.min(maxItems, 200),
          dryRun: true, // mai Firebase, sempre locale
          skipEnrichment,
          skipGemini: !geminiApiKey,
          skipValidation: skipEnrichment, // OSM-only non valida tutti i campi
        });
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        send({ event: 'error', error: msg, timestamp: new Date().toISOString() });
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      'Connection': 'keep-alive',
      'X-Accel-Buffering': 'no',
    },
  });
}
