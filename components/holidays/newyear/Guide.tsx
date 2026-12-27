'use client';

import Image from 'next/image';
import Link from 'next/link';
import { useEffect, useRef, useState, type MouseEvent } from 'react';
import {
  ArrowUpRight,
  ArrowUp,
  CalendarDays,
  Check,
  ChevronDown,
  Heart,
  MapPin,
  Music2,
  PartyPopper,
  Search,
  SlidersHorizontal,
  Sparkles,
  Sunrise,
  Trees,
  UsersRound,
  Utensils,
  X,
} from 'lucide-react';
import { useFavorites } from '@/lib/hooks/useFavorites';
import type { GuideEvent } from '@/lib/holidays/newYear';
import AdminControls from '../AdminControls';
import HeartButton from '../HeartButton';
import { display } from './fonts';

const categories = [
  { tag: 'Party', label: 'Parties', Icon: PartyPopper },
  { tag: 'Live Music', label: 'Live music', Icon: Music2 },
  { tag: 'Food & Drink', label: 'Food & drink', Icon: Utensils },
  { tag: 'Family', label: 'Family', Icon: UsersRound },
  { tag: 'Outdoors', label: 'Outdoors', Icon: Trees },
  { tag: 'Wellness', label: 'Wellness', Icon: Sunrise },
];

const HEART = {
  onClass: 'ny-save bg-[#ffd591] text-[#09122a]',
  offClass: 'ny-save bg-[#050d20]/80 text-white hover:text-[#ffd591]',
};

function Artwork({
  event,
  full = false,
  eager = false,
}: {
  event: GuideEvent;
  full?: boolean;
  eager?: boolean;
}) {
  const [attempt, setAttempt] = useState(0);
  const [poster, setPoster] = useState('');
  const illustration = event.art ? `/new-years/${event.art}.webp` : null;
  const src = [event.image, illustration].filter(Boolean)[attempt];
  if (src) {
    return (
      <>
        {poster && (
          <div aria-hidden className="ny-blur" style={{ backgroundImage: `url("${poster}")` }} />
        )}
        <Image
          src={src}
          unoptimized={src === illustration}
          alt={full ? event.title : ''}
          width={720}
          height={400}
          loading={eager ? 'eager' : 'lazy'}
          className={
            full
              ? 'max-h-[36dvh] w-full object-contain'
              : poster
                ? 'relative h-full w-full object-contain'
                : 'h-full w-full object-cover'
          }
          sizes={full ? '560px' : '(min-width: 1024px) 390px, (min-width: 640px) 48vw, 96vw'}
          onLoad={({ currentTarget: image }) => {
            // Keep portrait and square flyers intact. Reuse the already loaded thumbnail.
            if (!full && image.naturalWidth < image.naturalHeight * 1.35)
              setPoster(image.currentSrc);
          }}
          onError={() => {
            setPoster('');
            setAttempt(attempt + 1);
          }}
        />
      </>
    );
  }
  // Six illustrations in a single two-column sheet.
  const positions: Record<string, string> = {
    Party: 'left top',
    'Food & Drink': 'right top',
    'Live Music': 'left center',
    Outdoors: 'right center',
    Family: 'left bottom',
    Wellness: 'right bottom',
  };
  const tag = event.tags.find((t) => positions[t]);
  return (
    <div
      aria-hidden
      className="ny-art"
      style={{ backgroundPosition: tag ? positions[tag] : 'left bottom' }}
    />
  );
}

const keyOf = (e: GuideEvent) => e.id ?? [e.date, e.venue, e.title].join('|');

// Source-only listings have no AVL GO id. Keep them on this device, separate
// from account favorites, so they never reach the event or preference APIs.
function useGuideFavorites(eve: string) {
  const { favoriteIds } = useFavorites();
  const storageKey = 'new-years-' + eve;
  const [device, setDevice] = useState<string[]>([]);
  useEffect(() => {
    try {
      const ids: unknown = JSON.parse(localStorage.getItem(storageKey) ?? '[]');
      // eslint-disable-next-line react-hooks/set-state-in-effect -- browser storage is unavailable during SSR
      if (Array.isArray(ids)) setDevice(ids.filter((id) => typeof id === 'string'));
    } catch {
      /* Private window or malformed storage. */
    }
  }, [storageKey]);
  const isSaved = (event: GuideEvent) =>
    event.id ? favoriteIds.includes(event.id) : device.includes(keyOf(event));
  function favoriteButton(event: GuideEvent) {
    if (event.id) return <HeartButton eventId={event.id} title={event.title} {...HEART} />;
    const key = keyOf(event);
    const on = isSaved(event);
    const toggle = () => {
      const next = on ? device.filter((k) => k !== key) : [...device, key];
      setDevice(next);
      try {
        localStorage.setItem(storageKey, JSON.stringify(next));
      } catch {
        /* Session only. */
      }
    };
    return (
      <button
        type="button"
        aria-pressed={on}
        title="Favorites on this device"
        aria-label={
          on ? `Remove ${event.title} from device favorites` : `Save ${event.title} on this device`
        }
        onClick={toggle}
        className={
          'inline-flex items-center justify-center border cursor-pointer ' +
          (on ? HEART.onClass : HEART.offClass)
        }
      >
        <Heart className={on ? 'fill-current' : ''} aria-hidden />
      </button>
    );
  }
  return { isSaved, favoriteButton };
}

function When({ event }: { event: GuideEvent }) {
  return (
    <p className="flex flex-wrap items-center gap-x-2 text-[13px] font-semibold text-[#ffd591]">
      {event.dayLabel} <span aria-hidden>·</span> {event.timeLabel}
    </p>
  );
}

function BackToFilters() {
  const [pastFilters, setPastFilters] = useState(false);
  useEffect(() => {
    const toolbar = document.getElementById('browse');
    if (!toolbar) return;
    const observer = new IntersectionObserver(([entry]) => {
      setPastFilters(entry.boundingClientRect.bottom <= 0);
    });
    observer.observe(toolbar);
    return () => observer.disconnect();
  }, []);
  return (
    pastFilters && (
      <a
        href="#browse"
        className="fixed right-4 bottom-5 z-20 inline-flex items-center gap-1.5 rounded-full border border-white/25 bg-[#101b32] px-4 py-3 text-sm font-semibold text-[#ffd591] shadow-lg"
      >
        <ArrowUp size={16} aria-hidden /> Back to filters
      </a>
    )
  );
}

function Where({ event }: { event: GuideEvent }) {
  return (
    <p className="flex items-start gap-1.5 text-sm text-[#b9c4da]">
      <MapPin className="mt-0.5 shrink-0" size={15} aria-hidden />
      {event.venue}
      {event.town && event.town !== 'Asheville' && ' · ' + event.town}
    </p>
  );
}

export default function Guide({
  events,
  eve,
  admin,
  addedIds,
}: {
  events: GuideEvent[];
  eve: string;
  admin: boolean;
  addedIds: string[];
}) {
  const [date, setDate] = useState<string>('all');
  const [directory, setDirectory] = useState(false);
  const [extraRows, setExtraRows] = useState(0);
  const [tag, setTag] = useState('');
  const [query, setQuery] = useState('');
  const [free, setFree] = useState(false);
  const [local, setLocal] = useState(false);
  const [saved, setSaved] = useState(false);
  const [byTime, setByTime] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const { isSaved, favoriteButton } = useGuideFavorites(eve);
  const [compact, setCompact] = useState(false);
  const [selected, setSelected] = useState<GuideEvent | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);

  // Open only after the title is present, so screen readers can announce it.
  useEffect(() => {
    if (selected) dialog.current?.showModal();
  }, [selected]);

  function open(e: MouseEvent, event: GuideEvent) {
    if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey || e.button !== 0 || !dialog.current)
      return;
    e.preventDefault();
    setSelected(event);
  }

  const reset = () => {
    setDate('all');
    setDirectory(false);
    setExtraRows(0);
    setTag('');
    setFree(false);
    setLocal(false);
    setSaved(false);
    setQuery('');
    setByTime(false);
    setCompact(false);
    document.querySelector('.ny-chips')?.scrollTo({ left: 0 });
  };

  const clean = (text: string) => text.toLowerCase().replace(/['’]/g, '');
  const words = clean(query).trim().split(/\s+/);
  const activeFilters = Number(free) + Number(local) + Number(saved);
  const picks = events.filter((e) => e.pick !== undefined);
  // Favorites span the whole calendar, including listings saved before curation.
  const curated = picks.length > 0 && !directory && !saved;
  const pool = curated ? picks : events;
  const days = [...new Map(pool.map((e) => [e.date, e.dayLabel])).entries()];
  const filtered = events.filter((e) => {
    if (free && e.price !== 'Free') return false;
    if (local && e.town !== 'Asheville') return false;
    if (saved && !isSaved(e)) return false;
    if (tag && !e.tags.includes(tag)) return false;
    const text = clean(
      [e.title, e.venue, e.town, e.dayLabel, e.summary, e.why, ...e.tags].join(' ')
    );
    return words.every((word) => text.includes(word));
  });
  const matches = curated ? filtered.filter((e) => e.pick !== undefined) : filtered;
  const shown = date === 'all' ? matches : matches.filter((e) => e.date === date);
  if (!byTime) shown.sort((a, b) => (a.pick ?? 100) - (b.pick ?? 100));
  const highlights =
    curated && date === 'all' && !tag && !query && !activeFilters && !byTime && !compact;
  const batch = compact ? 24 : 12;
  const visible = shown.slice(0, (highlights ? 6 : batch) + extraRows * batch);
  const remaining = shown.length - visible.length;
  const fullCount =
    date === 'all' ? filtered.length : filtered.filter((e) => e.date === date).length;

  return (
    <section aria-label="New Year’s events">
      <div className="ny-toolbar" id="browse">
        <div className="ny-dates" role="group" aria-label="Filter by date">
          <button
            type="button"
            aria-pressed={date === 'all'}
            onClick={() => {
              setDate('all');
              setExtraRows(0);
            }}
          >
            <CalendarDays size={17} aria-hidden />
            <span>
              All<span className="hidden md:inline"> dates</span>
            </span>
            <span className="ny-count">{matches.length}</span>
          </button>
          {days.map(([key, label]) => {
            const [weekday, month, day] = label.replace(',', '').split(' ');
            const count = matches.filter((e) => e.date === key).length;
            const holiday = key === eve ? 'New Year’s Eve' : key > eve ? 'New Year’s Day' : '';
            return (
              <button
                type="button"
                key={key}
                aria-label={`${label}${holiday ? ', ' + holiday : ''}, ${count} ${count === 1 ? 'event' : 'events'}`}
                aria-pressed={date === key}
                onClick={() => {
                  setDate(key);
                  setExtraRows(0);
                }}
              >
                <span>{weekday}</span>
                <span>
                  <span className="hidden xl:inline">{month} </span>
                  {day}
                </span>
                <span className="ny-count">{count}</span>
              </button>
            );
          })}
        </div>
        <label className="ny-search">
          <Search size={18} aria-hidden />
          <input
            type="search"
            aria-label="Search events, venues or towns"
            placeholder="Search events…"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setExtraRows(0);
            }}
          />
        </label>
      </div>

      <div className="ny-tools">
        <div className="ny-chips" role="group" aria-label="Filter by category">
          <button
            type="button"
            aria-pressed={!tag}
            onClick={() => {
              setTag('');
              setExtraRows(0);
            }}
          >
            All types
          </button>
          {categories.map(({ tag: value, label, Icon }) => (
            <button
              type="button"
              key={value}
              aria-pressed={tag === value}
              onClick={() => {
                setTag(tag === value ? '' : value);
                setExtraRows(0);
              }}
            >
              <Icon size={15} aria-hidden />
              {label}
            </button>
          ))}
        </div>
        <button
          type="button"
          className="ny-more"
          aria-controls="ny-more"
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          <SlidersHorizontal size={16} aria-hidden /> Filters {activeFilters || null}
          <ChevronDown size={15} aria-hidden className={expanded ? 'rotate-180' : ''} />
        </button>
      </div>
      {expanded && (
        <div
          id="ny-more"
          className="mb-5 flex flex-wrap items-center gap-x-6 gap-y-3 rounded-xl border border-white/15 bg-white/5 px-4 py-3 text-sm"
        >
          {[
            { label: 'Free only', on: free, set: setFree },
            { label: 'Asheville only', on: local, set: setLocal },
            { label: 'Favorites', on: saved, set: setSaved },
            { label: 'Compact list', on: compact, set: setCompact },
          ].map(({ label, on, set }) => (
            <button
              type="button"
              key={label}
              aria-pressed={on}
              onClick={() => {
                set(!on);
                setExtraRows(0);
              }}
              className="flex cursor-pointer items-center gap-2 py-1"
            >
              <span className="flex size-5 items-center justify-center rounded border border-white/40 text-[#ffd591]">
                {on && <Check size={16} aria-hidden />}
              </span>
              {label === 'Favorites' && <Heart size={15} aria-hidden />}
              {label}
            </button>
          ))}
          <label className="flex items-center gap-2 sm:ml-auto">
            Sort by
            <select
              className="rounded-lg bg-[#17243b] px-3 py-2"
              value={byTime ? 'time' : 'picks'}
              onChange={(e) => {
                setByTime(e.target.value === 'time');
                setExtraRows(0);
              }}
            >
              <option value="picks">Top picks first</option>
              <option value="time">Start time</option>
            </select>
          </label>
          <button type="button" onClick={reset} className="cursor-pointer text-[#ffd591] underline">
            Reset all
          </button>
        </div>
      )}

      <div className="ny-heading">
        <h2 className={display.className}>
          {curated && <Sparkles size={18} aria-hidden />}
          {saved ? 'Favorites' : curated ? 'Our picks' : 'Full calendar'}
        </h2>
        {!saved && picks.length > 0 && (!curated || fullCount > shown.length) && (
          <button
            type="button"
            onClick={() => {
              if (directory && !picks.some((e) => e.date === date)) setDate('all');
              setDirectory(!directory);
              setCompact(!directory);
              setExtraRows(0);
            }}
          >
            {curated
              ? `${tag || query || activeFilters ? 'All matches' : 'All events'} (${fullCount})`
              : 'Back to picks'}
          </button>
        )}
      </div>
      <p role="status" className="sr-only">
        Showing {visible.length} of {shown.length} {shown.length === 1 ? 'event' : 'events'}
      </p>
      {!shown.length ? (
        <div className="py-16 text-center">
          <p className="mb-3 text-lg">
            {saved ? 'No favorites match these filters.' : 'No events match these filters.'}
          </p>
          <button
            type="button"
            onClick={reset}
            className="cursor-pointer font-semibold text-[#ffd591] underline"
          >
            Clear filters
          </button>
        </div>
      ) : (
        <ul
          className={compact ? 'ny-compact' : 'grid gap-5 sm:grid-cols-2 lg:grid-cols-3 lg:gap-6'}
        >
          {visible.map((e, index) => (
            <li key={keyOf(e)} className="ny-card">
              <a
                href={e.href}
                onClick={(click) => open(click, e)}
                aria-haspopup="dialog"
                className="flex h-full flex-col"
              >
                <div className="ny-photo">
                  {!compact && <Artwork event={e} eager={index < 3} />}
                  {e.price && <span className="ny-price">{e.price}</span>}
                </div>
                <div className="flex flex-1 flex-col items-start px-5 pt-4 pb-5">
                  <When event={e} />
                  <h3 className="mt-1.5 mb-2.5 text-[1.17rem] leading-snug font-semibold text-balance">
                    {e.title}
                  </h3>
                  <Where event={e} />
                  {!compact && e.why && (
                    <p className="mt-3 text-sm leading-relaxed text-slate-200">{e.why}</p>
                  )}
                </div>
              </a>
              <div className="absolute top-3 right-3">{favoriteButton(e)}</div>
              {admin && e.id && (
                <div className="absolute top-3 left-3">
                  <AdminControls
                    season="newyear"
                    eventId={e.id}
                    hidden={false}
                    added={addedIds.includes(e.id)}
                  />
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {remaining > 0 && (
        <div className="mt-7 text-center">
          <button
            type="button"
            className="cursor-pointer rounded-full border border-[#ffd591]/50 px-6 py-3 font-semibold text-[#ffd591] hover:bg-[#ffd591]/10"
            onClick={() => setExtraRows(extraRows + 1)}
          >
            Show {Math.min(batch, remaining)} more {curated ? 'picks' : 'events'}
            <ChevronDown size={16} className="ml-1 inline" aria-hidden />
          </button>
          <p className="mt-2 text-sm text-slate-400">
            {visible.length} of {shown.length}
          </p>
        </div>
      )}
      {visible.length > 6 && <BackToFilters />}

      <dialog
        ref={dialog}
        className="ny-details"
        aria-labelledby="ny-title"
        onClose={() => setSelected(null)}
        onClick={(e) => {
          if (e.currentTarget === e.target) e.currentTarget.close();
        }}
      >
        <div>
          <form method="dialog">
            <button
              type="submit"
              className="absolute top-3 right-3 z-10 flex size-10 cursor-pointer items-center justify-center rounded-full bg-[#050d20]/90"
              aria-label="Close"
            >
              <X size={20} />
            </button>
          </form>
          {selected && (
            <>
              <Artwork event={selected} full />
              <div className="p-6">
                <When event={selected} />
                <h2 id="ny-title" className={display.className + ' my-2 text-3xl leading-tight'}>
                  {selected.title}
                </h2>
                <Where event={selected} />
                {selected.price && (
                  <p className="mt-2 font-medium text-[#ffd591]">{selected.price}</p>
                )}
                {selected.summary && (
                  <p className="mt-4 leading-relaxed text-slate-200">{selected.summary}</p>
                )}
                <div className="mt-6 flex flex-wrap items-center gap-4">
                  {/^https?:\/\//i.test(selected.url) && (
                    <a
                      className="inline-flex items-center gap-2 rounded-full bg-[#ffd591] px-5 py-3 text-sm font-semibold text-[#09122a]"
                      href={selected.url}
                      target="_blank"
                      rel="noreferrer"
                    >
                      Event website <ArrowUpRight size={16} aria-hidden />
                    </a>
                  )}
                  {selected.id && (
                    <Link href={selected.href} className="text-sm underline underline-offset-4">
                      Full listing
                    </Link>
                  )}
                  {favoriteButton(selected)}
                </div>
                {!selected.id && (
                  <p className="mt-3 text-xs text-slate-300">
                    Favorites for this listing stay on this device.
                  </p>
                )}
              </div>
            </>
          )}
        </div>
      </dialog>
    </section>
  );
}
