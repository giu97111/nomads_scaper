'use client';

import { useState } from 'react';
import type { ScrapeJobResult } from '../lib/types';
import clsx from 'clsx';
import { AlertTriangle, ChevronDown, ChevronUp } from 'lucide-react';

interface Props {
  result: ScrapeJobResult;
}

export default function InvalidItemsDrawer({ result }: Props) {
  const [open, setOpen] = useState(false);
  const items = result.invalidItems;

  if (items.length === 0) return null;

  return (
    <div className="rounded-xl border border-yellow-500/20 bg-yellow-500/5 overflow-hidden">
      <button
        onClick={() => setOpen((p) => !p)}
        className="w-full flex items-center justify-between px-4 py-3 text-yellow-400 hover:bg-yellow-500/5 transition-colors"
      >
        <div className="flex items-center gap-2">
          <AlertTriangle size={14} />
          <span className="text-sm font-semibold">
            {items.length} item con campi mancanti
          </span>
        </div>
        {open ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
      </button>

      {open && (
        <div className="border-t border-yellow-500/15 divide-y divide-yellow-500/10">
          {items.map((item, i) => (
            <div key={i} className="px-4 py-3 animate-fade-slide">
              <p className="text-sm font-medium text-white/80 mb-1">{item.name}</p>
              {item.missing.length > 0 && (
                <div className="flex flex-wrap gap-1 mb-1">
                  {item.missing.map((f) => (
                    <span
                      key={f}
                      className="px-2 py-0.5 rounded text-xs bg-brand-red/15 text-brand-red border border-brand-red/20"
                    >
                      {f}
                    </span>
                  ))}
                </div>
              )}
              {item.warnings.length > 0 && (
                <div className="flex flex-wrap gap-1">
                  {item.warnings.map((w, wi) => (
                    <span
                      key={wi}
                      className="px-2 py-0.5 rounded text-xs bg-yellow-500/10 text-yellow-400/70 border border-yellow-500/15"
                    >
                      {w}
                    </span>
                  ))}
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
