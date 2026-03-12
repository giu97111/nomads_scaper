'use client';

import { useState, useCallback } from 'react';
import dynamic from 'next/dynamic';
import type { City, ScrapeJobConfig, ScrapeEvent, ScrapeJobResult } from '../lib/types';
import ScrapePanel from '../components/ScrapePanel';
import ScrapeLog from '../components/ScrapeLog';
import InvalidItemsDrawer from '../components/InvalidItemsDrawer';

// MapPicker caricato solo client-side (usa mapbox-gl)
const MapPicker = dynamic(() => import('../components/MapPicker'), { ssr: false });

export default function HomePage() {
  const [selectedCity, setSelectedCity] = useState<City | null>(null);
  const [isRunning, setIsRunning]       = useState(false);
  const [events, setEvents]             = useState<ScrapeEvent[]>([]);
  const [result, setResult]             = useState<ScrapeJobResult | null>(null);

  const handleCitySelect = useCallback((city: City) => {
    setSelectedCity(city);
  }, []);

  const handleStart = useCallback(async (config: ScrapeJobConfig) => {
    setIsRunning(true);
    setEvents([]);
    setResult(null);

    try {
      const res = await fetch('/api/scrape', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          city: config.city,
          type: config.type,
          sourceId: config.sourceId,
          maxItems: config.maxItems,
          skipEnrichment: config.skipEnrichment,
        }),
      });

      if (!res.ok || !res.body) {
        const err = await res.json().catch(() => ({ error: 'Errore sconosciuto' }));
        setEvents([{
          event: 'error',
          timestamp: new Date().toISOString(),
          error: err.error ?? 'Errore API',
        }]);
        return;
      }

      // Legge lo stream SSE
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() ?? '';

        for (const line of lines) {
          if (!line.startsWith('data: ')) continue;
          try {
            const ev: ScrapeEvent = JSON.parse(line.slice(6));
            setEvents((prev) => [...prev, ev]);
            if (ev.event === 'done' && ev.result) {
              setResult(ev.result);
            }
          } catch {
            // linea malformata, ignora
          }
        }
      }
    } catch (err) {
      setEvents((prev) => [
        ...prev,
        {
          event: 'error',
          timestamp: new Date().toISOString(),
          error: err instanceof Error ? err.message : 'Errore di rete',
        },
      ]);
    } finally {
      setIsRunning(false);
    }
  }, []);

  return (
    <main className="flex h-screen w-screen overflow-hidden bg-brand-dark text-white">

      {/* ── Sidebar sinistra ────────────────────────────────────────────────── */}
      <aside
        className="flex flex-col gap-0 bg-brand-card border-r border-brand-border"
        style={{ width: 300, minWidth: 300 }}
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-brand-border">
          <div className="flex items-center gap-2.5">
            <div className="w-7 h-7 rounded-lg bg-brand-accent/15 flex items-center justify-center">
              <span className="text-brand-accent text-sm">N</span>
            </div>
            <div>
              <h1 className="text-sm font-bold text-white leading-none">Nomads Scraper</h1>
              <p className="text-xs text-white/30 mt-0.5">Dashboard import</p>
            </div>
          </div>
        </div>

        {/* Panel configurazione */}
        <div className="flex-1 overflow-y-auto px-4 py-4">
          <ScrapePanel
            selectedCity={selectedCity}
            onStart={handleStart}
            isRunning={isRunning}
          />
        </div>
      </aside>

      {/* ── Centro – Mappa ───────────────────────────────────────────────────── */}
      <div className="flex-1 flex flex-col min-w-0">
        <div className="flex-1 p-3">
          <MapPicker
            onCitySelect={handleCitySelect}
            selectedCity={selectedCity}
          />
        </div>
      </div>

      {/* ── Sidebar destra – Log ─────────────────────────────────────────────── */}
      <aside
        className="flex flex-col bg-brand-card border-l border-brand-border"
        style={{ width: 380, minWidth: 380 }}
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-brand-border flex items-center justify-between">
          <div className="flex items-center gap-2">
            <h2 className="text-sm font-semibold text-white">Log</h2>
            {isRunning && (
              <span className="flex items-center gap-1.5 text-xs text-brand-accent">
                <span className="w-1.5 h-1.5 rounded-full bg-brand-accent pulse-dot" />
                live
              </span>
            )}
          </div>
          {events.length > 0 && !isRunning && (
            <button
              onClick={() => { setEvents([]); setResult(null); }}
              className="text-xs text-white/25 hover:text-white/50 transition-colors"
            >
              Pulisci
            </button>
          )}
        </div>

        {/* Log + invalid items */}
        <div className="flex-1 overflow-y-auto px-4 py-3 flex flex-col gap-3">
          {result && <InvalidItemsDrawer result={result} />}
          <ScrapeLog events={events} result={result} isRunning={isRunning} />
        </div>
      </aside>
    </main>
  );
}
