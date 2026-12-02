import { useEffect, useMemo, useRef, useState } from 'react';
import { Building2, LocateFixed, MapPin, Search, X } from 'lucide-react';
import type { NavigationPoint } from '../types/campus';

export interface PlaceOption {
  key: string;
  group: 'Buildings' | 'Facilities';
  code?: string;
  keywords?: string;
  point: NavigationPoint;
}

interface CampusPlaceSearchInputProps {
  ariaLabel: string;
  placeholder: string;
  value: NavigationPoint | null;
  options: PlaceOption[];
  onSelect: (point: NavigationPoint) => void;
  onUseGps?: () => void;
  locatingGps?: boolean;
  compact?: boolean;
}

const SYNONYM_TAGS: Record<string, string[]> = {
  food: ['mingos', 'canteen', 'cafeteria', 'food', 'eat', 'lunch', 'snacks', 'coffee'],
  atm: ['kotak', 'bank', 'atm', 'cash', 'money'],
  medical: ['health', 'clinic', 'medical', 'doctor', 'ambulance', 'first aid'],
  library: ['library', 'books', 'reading', 'study'],
  gate: ['main gate', 'entrance', 'metro', 'pattanagere', 'bus', 'mysuru'],
  cse: ['computer', 'cs', 'cse', 'coding'],
  eee: ['electrical', 'eee', 'ee', 'instrumentation'],
  ece: ['electronics', 'ece', 'ec', 'communication'],
  me: ['mechanical', 'mech', 'me', 'workshop'],
  ise: ['information', 'ise', 'is'],
  aiml: ['ai', 'ml', 'aiml', 'artificial', 'machine'],
  bt: ['biotech', 'biotechnology', 'bt'],
  cv: ['civil', 'cv'],
  ch: ['chemical', 'ch'],
  ase: ['aerospace', 'aero', 'ase'],
  hostel: ['hostel', 'cauvery', 'chamundi', 'krishna', 'diamond jubilee', 'mess'],
  sports: ['sports', 'gym', 'ground', 'cricket', 'basketball', 'football'],
  admin: ['admin', 'administrative', 'principal', 'office'],
};

function expandSearchText(opt: PlaceOption): string {
  const base = `${opt.point.label} ${opt.code || ''} ${opt.keywords || ''} ${opt.group}`.toLowerCase();
  const extras: string[] = [];
  for (const [, tags] of Object.entries(SYNONYM_TAGS)) {
    if (tags.some((t) => base.includes(t))) {
      extras.push(tags.join(' '));
    }
  }
  return `${base} ${extras.join(' ')}`;
}

function scoreOption(query: string, opt: PlaceOption, haystack: string): number {
  const q = query.trim().toLowerCase();
  if (!q) return 1;

  const label = opt.point.label.toLowerCase();
  const code = (opt.code || '').toLowerCase();

  // 1. Exact code match (e.g., "cse", "eee", "lib", "me")
  if (code && q === code) return 1000;
  // 2. Exact label prefix
  if (label.startsWith(q)) return 900;
  // 3. Code prefix
  if (code && code.startsWith(q)) return 850;
  // 4. Direct substring in label
  const idx = label.indexOf(q);
  if (idx >= 0) return 750 - Math.min(idx, 50);

  // 5. All query words match anywhere in expanded haystack
  const words = q.split(/\s+/).filter(Boolean);
  if (words.length > 0 && words.every((w) => haystack.includes(w))) {
    const labelHits = words.filter((w) => label.includes(w)).length;
    return 600 + labelHits * 40;
  }

  // 6. Typo-tolerant subsequence + bigram overlap score
  let qi = 0;
  for (let i = 0; i < label.length && qi < q.length; i++) {
    if (label[i] === q[qi]) qi++;
  }
  if (qi === q.length && q.length >= 3) {
    return 480;
  }

  // Bigram similarity for minor spelling mistakes (e.g. "mingoes", "libary", "electrcal")
  if (q.length >= 3) {
    const qBigrams = new Set<string>();
    for (let i = 0; i < q.length - 1; i++) qBigrams.add(q.slice(i, i + 2));
    let overlap = 0;
    for (const bg of qBigrams) {
      if (haystack.includes(bg)) overlap++;
    }
    const ratio = overlap / qBigrams.size;
    if (ratio >= 0.58) {
      return Math.round(350 + ratio * 120);
    }
  }

  return 0;
}

export function CampusPlaceSearchInput({
  ariaLabel,
  placeholder,
  value,
  options,
  onSelect,
  onUseGps,
  locatingGps = false,
  compact = false,
}: CampusPlaceSearchInputProps) {
  const [text, setText] = useState(value?.label ?? '');
  const [open, setOpen] = useState(false);
  const [isEditing, setIsEditing] = useState(false);
  const [activeIdx, setActiveIdx] = useState(0);
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  // Sync external selection into input text when user is not actively typing
  useEffect(() => {
    if (!isEditing) {
      setText(value?.label ?? '');
    }
  }, [value?.label, isEditing]);

  // Close dropdown on outside click/touch
  useEffect(() => {
    const handleOutside = (ev: MouseEvent | TouchEvent) => {
      if (wrapperRef.current && !wrapperRef.current.contains(ev.target as Node)) {
        setOpen(false);
        setIsEditing(false);
        setText(value?.label ?? '');
      }
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('touchstart', handleOutside, { passive: true });
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('touchstart', handleOutside);
    };
  }, [value?.label]);

  const indexedOptions = useMemo(
    () => options.map((opt) => ({ opt, haystack: expandSearchText(opt) })),
    [options]
  );

  const filtered = useMemo(() => {
    const q = isEditing ? text : '';
    if (!q.trim()) {
      return indexedOptions.slice(0, 12).map((x) => x.opt);
    }
    return indexedOptions
      .map(({ opt, haystack }) => ({ opt, score: scoreOption(q, opt, haystack) }))
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, 10)
      .map((x) => x.opt);
  }, [indexedOptions, text, isEditing]);

  useEffect(() => {
    setActiveIdx(0);
  }, [filtered.length, text]);

  const handleChoose = (point: NavigationPoint) => {
    onSelect(point);
    setText(point.label);
    setIsEditing(false);
    setOpen(false);
    inputRef.current?.blur();
  };

  return (
    <div ref={wrapperRef} className="relative flex-1 min-w-0">
      <div className="relative flex items-center">
        <Search className="w-3.5 h-3.5 text-[var(--rvce-muted)] absolute left-2.5 pointer-events-none" />
        <input
          ref={inputRef}
          type="text"
          role="combobox"
          aria-expanded={open}
          aria-label={ariaLabel}
          value={text}
          placeholder={placeholder}
          onFocus={() => {
            setOpen(true);
            setIsEditing(true);
            inputRef.current?.select();
          }}
          onChange={(e) => {
            setText(e.target.value);
            setIsEditing(true);
            setOpen(true);
          }}
          onKeyDown={(e) => {
            if (!open) return;
            if (e.key === 'ArrowDown') {
              e.preventDefault();
              setActiveIdx((prev) => Math.min(prev + 1, Math.max(0, filtered.length - 1)));
            } else if (e.key === 'ArrowUp') {
              e.preventDefault();
              setActiveIdx((prev) => Math.max(prev - 1, 0));
            } else if (e.key === 'Enter' && filtered[activeIdx]) {
              e.preventDefault();
              handleChoose(filtered[activeIdx].point);
            } else if (e.key === 'Escape') {
              setOpen(false);
              setIsEditing(false);
              setText(value?.label ?? '');
            }
          }}
          className={`w-full pl-8 pr-7 ${
            compact ? 'py-1.5 text-xs rounded-lg' : 'py-2 text-xs rounded-md'
          } bg-[var(--rvce-surface-subtle)] text-[var(--rvce-text)] placeholder:text-[var(--rvce-muted)] border border-[var(--rvce-border)] focus:border-[var(--rvce-primary)] outline-none font-medium transition-colors`}
        />
        {text && (
          <button
            type="button"
            aria-label={`Clear ${ariaLabel}`}
            onClick={() => {
              setText('');
              setIsEditing(true);
              setOpen(true);
              inputRef.current?.focus();
            }}
            className="absolute right-2 p-0.5 rounded-full text-[var(--rvce-muted)] hover:text-[var(--rvce-text)] cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        )}
      </div>

      {open && (
        <div
          className="absolute left-0 right-0 mt-1.5 z-[950] bg-[var(--rvce-surface)] border border-[var(--rvce-border)] rounded-xl shadow-2xl max-h-64 overflow-y-auto divide-y divide-[var(--rvce-border)]"
          style={{ overscrollBehavior: 'contain' }}
        >
          {onUseGps && (
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                setOpen(false);
                setIsEditing(false);
                onUseGps();
              }}
              className="w-full px-3 py-2.5 flex items-center gap-2.5 text-left hover:bg-[var(--rvce-primary-soft)] transition-colors cursor-pointer"
            >
              <div className="w-7 h-7 rounded-full bg-teal-500/15 text-teal-600 dark:text-teal-400 flex items-center justify-center shrink-0">
                <LocateFixed className="w-3.5 h-3.5" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="text-xs font-bold text-[var(--rvce-primary)]">
                  {locatingGps ? 'Locating your live GPS…' : 'Your Live GPS Location'}
                </div>
                <div className="text-[10px] text-[var(--rvce-muted)]">
                  Enables real-time turn-by-turn navigation
                </div>
              </div>
            </button>
          )}

          {filtered.length === 0 ? (
            <div className="px-3 py-4 text-center text-xs text-[var(--rvce-muted)]">
              No campus place matched “{text}”. Try CSE, EEE, Mingos, Library, or Main Gate.
            </div>
          ) : (
            filtered.map((item, idx) => (
              <button
                key={item.key}
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => handleChoose(item.point)}
                className={`w-full px-3 py-2 flex items-center justify-between gap-2 text-left transition-colors cursor-pointer ${
                  idx === activeIdx
                    ? 'bg-[var(--rvce-primary-soft)]'
                    : 'hover:bg-[var(--rvce-surface-subtle)]'
                }`}
              >
                <div className="flex items-center gap-2 min-w-0">
                  {item.group === 'Buildings' ? (
                    <Building2 className="w-3.5 h-3.5 text-[var(--rvce-primary)] shrink-0" />
                  ) : (
                    <MapPin className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400 shrink-0" />
                  )}
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-[var(--rvce-text)] truncate">
                      {item.point.label}
                    </div>
                    <div className="text-[10px] text-[var(--rvce-muted)]">{item.group}</div>
                  </div>
                </div>
                {item.code && (
                  <span className="px-1.5 py-0.5 rounded bg-[var(--rvce-primary-soft)] text-[var(--rvce-primary)] text-[10px] font-bold shrink-0">
                    {item.code}
                  </span>
                )}
              </button>
            ))
          )}
        </div>
      )}
    </div>
  );
}
