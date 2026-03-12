'use client';

import { useState } from 'react';
import type { City, ScrapeType, SourceId, ScrapeJobConfig } from '../lib/types';
import { SOURCES, SCRAPE_TYPES } from '../lib/types';
import clsx from 'clsx';
import { MapPin, Layers, Database, Sliders, Play, FileJson, Sparkles } from 'lucide-react';

export interface OsmPreviewItem {
  id: string;
  name: string;
  address: string;
  lat: number | null;
  lng: number | null;
  amenity: string;
  cuisine: string;
}

export interface OsmPreview {
  city: string;
  lat: number;
  lng: number;
  total: number;
  items: OsmPreviewItem[];
}

interface Props {
  selectedCity: City | null;
  onStart: (config: ScrapeJobConfig) => void;
  isRunning: boolean;
}

export default function ScrapePanel({ selectedCity, onStart, isRunning }: Props) {
  const [type, setType] = useState<ScrapeType>('restaurants');
  const [sourceId, setSourceId] = useState<SourceId>('osm');
  const [maxItems, setMaxItems] = useState(30);
  const [skipEnrichment, setSkipEnrichment] = useState(false);
  const [osmPreview, setOsmPreview] = useState<OsmPreview | null>(null);
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [loadingTotal, setLoadingTotal] = useState(false);

  const availableSources = SOURCES.filter((s) => s.supportedTypes.includes(type));

  async function handleLoadOsmPreview() {
    if (!selectedCity || loadingPreview) return;
    setLoadingPreview(true);
    setOsmPreview(null);
    try {
      const res = await fetch('/api/osm-preview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ city: selectedCity, maxItems }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Errore');
      setOsmPreview(data);
    } catch (err) {
        setOsmPreview({ city: selectedCity.name, lat: selectedCity.lat, lng: selectedCity.lng, total: 0, items: [] });
      console.error(err);
    } finally {
      setLoadingPreview(false);
    }
  }

  async function handleLoadOsmTotal() {
    if (!selectedCity || loadingTotal || !osmPreview) return;
    setLoadingTotal(true);
    try {
      const res = await fetch('/api/osm-preview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ city: selectedCity, countOnly: true }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Errore');
      setOsmPreview((p) => (p ? { ...p, total: data.total } : p));
    } catch (err) {
      console.error(err);
    } finally {
      setLoadingTotal(false);
    }
  }

  function handleStart(osmOnly: boolean) {
    if (!selectedCity || isRunning) return;
    onStart({
      city: selectedCity,
      type,
      sourceId,
      maxItems,
      skipEnrichment: osmOnly,
    });
  }

  return (
    <div className="flex flex-col gap-4 h-full overflow-y-auto pr-1">

      {/* Città selezionata */}
      <Section icon={<MapPin size={15} />} label="Città">
        {selectedCity ? (
          <div className="flex flex-col gap-2">
            <div className="flex items-center gap-2 px-3 py-2 rounded-xl bg-brand-card border border-brand-border">
              <span className="w-2 h-2 rounded-full bg-brand-accent flex-shrink-0" />
              <span className="text-sm font-medium text-white truncate">{selectedCity.name}</span>
              <span className="text-xs text-white/30 ml-auto">
                {selectedCity.lat.toFixed(4)}, {selectedCity.lng.toFixed(4)}
              </span>
            </div>
            <button
              onClick={handleLoadOsmPreview}
              disabled={loadingPreview || isRunning}
              className="flex items-center justify-center gap-2 py-2 rounded-lg text-sm font-medium bg-brand-card border border-brand-border hover:border-brand-accent/40 text-white/80 hover:text-white transition-all disabled:opacity-50"
            >
              {loadingPreview ? (
                <span className="w-4 h-4 border-2 border-brand-accent/30 border-t-brand-accent rounded-full animate-spin" />
              ) : (
                <Database size={14} />
              )}
              {loadingPreview ? 'Caricamento...' : 'Carica dati OSM'}
            </button>
          </div>
        ) : (
          <p className="text-xs text-white/30 px-1">
            Clicca sulla mappa o cerca una città
          </p>
        )}
      </Section>

      {/* Anteprima OSM */}
      {osmPreview && (
        <Section icon={<FileJson size={15} />} label="Anteprima OSM">
          <div className="px-3 py-2 rounded-xl bg-brand-card border border-brand-border">
            <button
              onClick={handleLoadOsmTotal}
              disabled={loadingTotal || isRunning}
              className="flex items-center gap-2 text-left w-full group"
            >
              <span className="text-sm font-medium text-white">
                {loadingTotal ? (
                  <span className="flex items-center gap-1.5">
                    <span className="w-3 h-3 border-2 border-brand-accent/30 border-t-brand-accent rounded-full animate-spin" />
                    Conteggio...
                  </span>
                ) : (
                  `${osmPreview.total} locali trovati`
                )}
              </span>
              <span className="text-xs text-white/30 group-hover:text-brand-accent/70 transition-colors">
                (clicca per totale senza limiti)
              </span>
            </button>
            <div className="mt-2 max-h-32 overflow-y-auto space-y-1">
              {osmPreview.items.slice(0, 15).map((item) => (
                <div key={item.id} className="text-xs text-white/60 truncate">
                  {item.amenity && <span className="text-white/40">[{item.amenity}] </span>}
                  {item.name}
                </div>
              ))}
              {osmPreview.items.length > 15 && (
                <p className="text-xs text-white/40">+{osmPreview.items.length - 15} altri...</p>
              )}
            </div>
          </div>
        </Section>
      )}

      {/* Tipo */}
      <Section icon={<Layers size={15} />} label="Tipo">
        <div className="flex gap-2 flex-wrap">
          {SCRAPE_TYPES.map((t) => (
            <Chip
              key={t.id}
              active={type === t.id}
              onClick={() => setType(t.id)}
              disabled={isRunning}
            >
              {t.icon} {t.label}
            </Chip>
          ))}
        </div>
      </Section>

      {/* Source (solo OSM) */}
      <Section icon={<Database size={15} />} label="Fonte dati">
        <div className="flex flex-col gap-2">
          {availableSources.map((src) => (
            <div
              key={src.id}
              className="flex items-start gap-3 px-3 py-3 rounded-xl border bg-brand-card border-brand-accent/30 text-white"
            >
              <span className="w-4 h-4 rounded-full border-2 border-brand-accent bg-brand-accent flex-shrink-0 mt-0.5" />
              <div>
                <p className="text-sm font-semibold leading-tight">{src.displayName}</p>
                <p className="text-xs text-white/40 mt-0.5">{src.description}</p>
              </div>
            </div>
          ))}
        </div>
      </Section>

      {/* Configurazione */}
      <Section icon={<Sliders size={15} />} label="Configurazione">
        <div className="flex flex-col gap-3">
          <div className="flex items-center justify-between">
            <span className="text-xs text-white/50">Max items</span>
            <div className="flex items-center gap-2">
              <input
                type="range"
                min={10}
                max={200}
                step={10}
                value={maxItems}
                onChange={(e) => setMaxItems(Number(e.target.value))}
                disabled={isRunning}
                className="w-24 accent-brand-accent"
              />
              <span className="text-sm font-mono text-brand-accent w-8 text-right">
                {maxItems}
              </span>
            </div>
          </div>
        </div>
      </Section>

      {/* CTA - Due pulsanti */}
      <div className="mt-auto pt-2 space-y-2">
        <button
          onClick={() => handleStart(true)}
          disabled={!selectedCity || isRunning}
          className={clsx(
            'w-full flex items-center justify-center gap-2 py-3 rounded-xl font-semibold text-sm transition-all',
            !selectedCity || isRunning
              ? 'bg-white/5 text-white/25 cursor-not-allowed'
              : 'bg-brand-card border border-brand-border text-white/80 hover:border-brand-accent/40 hover:text-white'
          )}
        >
          {isRunning ? (
            <span className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
          ) : (
            <FileJson size={15} />
          )}
          Scrape OSM (solo dati grezzi)
        </button>

        <button
          onClick={() => handleStart(false)}
          disabled={!selectedCity || isRunning}
          className={clsx(
            'w-full flex items-center justify-center gap-2 py-3.5 rounded-xl font-semibold text-sm transition-all',
            !selectedCity || isRunning
              ? 'bg-white/5 text-white/25 cursor-not-allowed'
              : 'bg-brand-accent text-black hover:bg-brand-accent/90 active:scale-[0.98]'
          )}
        >
          {isRunning ? (
            <>
              <span className="w-4 h-4 border-2 border-black/30 border-t-black rounded-full animate-spin" />
              In esecuzione...
            </>
          ) : (
            <>
              <Sparkles size={15} />
              Scrape + Arricchisci (Gemini + Google Places)
            </>
          )}
        </button>
      </div>
    </div>
  );
}

function Section({
  icon,
  label,
  children,
}: {
  icon: React.ReactNode;
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-1.5 text-white/40">
        {icon}
        <span className="text-xs font-semibold uppercase tracking-wider">{label}</span>
      </div>
      {children}
    </div>
  );
}

function Chip({
  children,
  active,
  onClick,
  disabled,
}: {
  children: React.ReactNode;
  active: boolean;
  onClick: () => void;
  disabled?: boolean;
}) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      className={clsx(
        'px-3 py-1.5 rounded-lg text-sm font-medium border transition-all',
        active
          ? 'bg-brand-accent/15 border-brand-accent/40 text-brand-accent'
          : 'bg-brand-card border-brand-border text-white/40 hover:text-white/70 hover:border-white/20'
      )}
    >
      {children}
    </button>
  );
}
