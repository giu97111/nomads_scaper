'use client';

import { useEffect, useRef } from 'react';
import type { ScrapeEvent, ScrapeJobResult } from '../lib/types';
import clsx from 'clsx';
import { CheckCircle2, XCircle, AlertTriangle, SkipForward, Info, Loader2 } from 'lucide-react';

interface Props {
  events: ScrapeEvent[];
  result: ScrapeJobResult | null;
  isRunning: boolean;
}

export default function ScrapeLog({ events, result, isRunning }: Props) {
  const bottomRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [events.length]);

  if (events.length === 0 && !isRunning) {
    return (
      <div className="flex flex-col items-center justify-center h-full text-white/20 gap-3">
        <div className="w-12 h-12 rounded-2xl bg-white/5 flex items-center justify-center">
          <Info size={22} />
        </div>
        <p className="text-sm">Configura e avvia lo scraping</p>
      </div>
    );
  }

  return (
    <div className="flex flex-col h-full gap-3">

      {/* Header risultato */}
      {result && <ResultBanner result={result} />}

      {/* Log stream */}
      <div className="flex-1 overflow-y-auto flex flex-col gap-1 font-mono text-xs">
        {events.map((ev, i) => (
          <LogLine key={i} event={ev} />
        ))}
        {isRunning && (
          <div className="flex items-center gap-2 text-white/30 py-1">
            <Loader2 size={12} className="spin" />
            <span>In esecuzione...</span>
          </div>
        )}
        <div ref={bottomRef} />
      </div>
    </div>
  );
}

// ─── ResultBanner ─────────────────────────────────────────────────────────────

function ResultBanner({ result }: { result: ScrapeJobResult }) {
  const allOk = result.invalid === 0 && result.errors.length === 0;
  const fileName = result.filePath ? result.filePath.split(/[/\\]/).pop() : null;
  return (
    <div
      className={clsx(
        'rounded-xl border px-4 py-3 flex flex-col gap-3 animate-fade-slide',
        allOk
          ? 'bg-brand-accent/8 border-brand-accent/20'
          : 'bg-yellow-500/6 border-yellow-500/20'
      )}
    >
      <div className="flex flex-wrap gap-4">
        <Stat label="Trovati"    value={result.total}    />
        <Stat label="Arricchiti" value={result.enriched} />
        <Stat label="Validi"     value={result.valid}     color="text-brand-accent" />
        <Stat label="Invalidi"   value={result.invalid}   color={result.invalid > 0 ? 'text-yellow-400' : undefined} />
        <Stat label="Salvati"    value={result.saved}     color="text-brand-accent" />
        <Stat label="Errori"     value={result.errors.length} color={result.errors.length > 0 ? 'text-brand-red' : undefined} />
      </div>
      {fileName && (
        <p className="text-xs text-white/50 font-mono truncate" title={result.filePath ?? undefined}>
          📁 {fileName}
        </p>
      )}
    </div>
  );
}

function Stat({ label, value, color }: { label: string; value: number; color?: string }) {
  return (
    <div className="flex flex-col items-center">
      <span className={clsx('text-lg font-bold tabular-nums', color ?? 'text-white')}>{value}</span>
      <span className="text-xs text-white/30">{label}</span>
    </div>
  );
}

// ─── LogLine ──────────────────────────────────────────────────────────────────

function LogLine({ event: ev }: { event: ScrapeEvent }) {
  const ts = new Date(ev.timestamp).toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit', second: '2-digit' });

  const { icon, colorClass, text } = formatEvent(ev);

  return (
    <div className={clsx('flex items-start gap-2 py-0.5', colorClass)}>
      <span className="text-white/20 flex-shrink-0 w-16 text-right">{ts}</span>
      <span className="flex-shrink-0 mt-px">{icon}</span>
      <span className="break-words flex-1">{text}</span>
    </div>
  );
}

function formatEvent(ev: ScrapeEvent): { icon: React.ReactNode; colorClass: string; text: string } {
  switch (ev.event) {
    case 'start':
      return {
        icon: <Info size={11} />,
        colorClass: 'text-white/50',
        text: `Avvio – ${ev.cityName ?? ''} · ${ev.sourceId ?? ''} · max ${ev.maxItems ?? ''} items${ev.dryRun ? ' [DRY RUN]' : ''}`,
      };
    case 'phase':
      if (ev.done) {
        const summary =
          ev.phase === 'search'  ? `${ev.found} trovati` :
          ev.phase === 'enrich'  ? `${ev.enriched} arricchiti` :
          ev.phase === 'save'    ? `${ev.saved} salvati` : '';
        return {
          icon: <CheckCircle2 size={11} />,
          colorClass: 'text-brand-accent',
          text: `[${ev.phase}] completato · ${summary}`,
        };
      }
      return {
        icon: <Loader2 size={11} className="spin" />,
        colorClass: 'text-white/50',
        text: `[${ev.phase}] ${ev.message ?? ''}`,
      };
    case 'progress':
      if (ev.phase === 'search')
        return { icon: null, colorClass: 'text-white/25', text: `  pagina ${ev.page ?? ''}` };
      return {
        icon: null,
        colorClass: 'text-white/30',
        text: `  [${ev.phase}] ${ev.current}/${ev.total}${ev.name ? ` – ${ev.name}` : ''}`,
      };
    case 'skip':
      return {
        icon: <SkipForward size={11} />,
        colorClass: 'text-white/30',
        text: `skip: ${ev.name} – ${ev.reason ?? ''}`,
      };
    case 'invalid':
      return {
        icon: <AlertTriangle size={11} />,
        colorClass: 'text-yellow-400/80',
        text: `invalid: ${ev.name} · mancanti: ${ev.missing?.join(', ') ?? ''}`,
      };
    case 'warning':
      return {
        icon: <AlertTriangle size={11} />,
        colorClass: 'text-yellow-400/60',
        text: `warn [${ev.phase}]: ${ev.name} – ${ev.error ?? ''}`,
      };
    case 'error':
      return {
        icon: <XCircle size={11} />,
        colorClass: 'text-brand-red/80',
        text: `error [${ev.phase ?? ''}]: ${ev.name ? ev.name + ' – ' : ''}${ev.error ?? ''}`,
      };
    case 'done':
      return {
        icon: <CheckCircle2 size={11} />,
        colorClass: 'text-brand-accent font-bold',
        text: `✅ Done – salvati: ${ev.result?.saved ?? 0}, invalidi: ${ev.result?.invalid ?? 0}`,
      };
    default:
      return { icon: null, colorClass: 'text-white/30', text: JSON.stringify(ev) };
  }
}
