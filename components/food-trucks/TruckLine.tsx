import type { ReactNode } from 'react';
import { MapPin } from 'lucide-react';
import type { FoodTruck } from '@/lib/food-trucks/types';
import { addressLine, directionsUrl } from './format';
import TruckLinks from './TruckLinks';

export const RARE_LABEL = 'Not always in AVL';

/** Sits at the right of a rare truck's name */
export const RareTag = () => <span className="truck-rare-tag">{RARE_LABEL}</span>;

/** Where a place is, opening Google Maps directions; `name` when that isn't above already */
export function DirectionsLink({
  place,
  name,
}: {
  place: Parameters<typeof directionsUrl>[0];
  name?: string;
}) {
  const address = addressLine(place);
  // Some usual spots are named by their street address
  const label = name && address?.startsWith(name) ? undefined : name;
  return (
    <a
      href={directionsUrl(place)}
      target="_blank"
      rel="noopener noreferrer"
      className="group/place inline-flex max-w-full items-start gap-1 rounded py-1 text-sm text-gray-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 dark:text-gray-400"
    >
      <MapPin size={14} aria-hidden="true" className="mt-[3px] shrink-0" />
      <span className="min-w-0 underline decoration-gray-400/50 underline-offset-2 group-hover/place:decoration-current">
        <span className="sr-only">Directions to </span>
        {[label, address].filter(Boolean).join(', ') || 'Directions'}
      </span>
    </a>
  );
}

/** A truck like a line on a menu board: its name, dots, its hours; then what it serves and its links */
export function TruckLine({
  name,
  truck,
  hours,
  open,
  over = false,
  rare = false,
  children,
}: {
  name: string;
  truck?: FoodTruck;
  hours: string | null;
  open: boolean;
  over?: boolean;
  /** A rare truck on a visit */
  rare?: boolean;
  children?: ReactNode;
}) {
  const reason = rare ? truck?.rare : null;
  const nameText = <span className="font-semibold text-gray-900 dark:text-gray-100">{name}</span>;
  return (
    <>
      {/* The tag takes the hours' corner, and they move down beside the reason */}
      {reason && (
        <p className="flex items-start justify-between gap-2">
          {nameText}
          <RareTag />
        </p>
      )}
      <p className="flex items-baseline gap-2">
        {reason ? (
          <span className="text-sm text-gray-700 dark:text-gray-300">{reason}</span>
        ) : (
          nameText
        )}
        <span aria-hidden="true" className="truck-leader text-gray-400 dark:text-gray-600" />
        <span
          className={`shrink-0 text-right text-sm ${
            hours
              ? 'font-medium tabular-nums text-gray-900 dark:text-gray-100'
              : 'text-gray-600 dark:text-gray-400'
          }`}
        >
          {hours ?? 'Time not listed'}
        </span>
      </p>
      {(open || over || truck?.serves) && (
        <p className="text-sm text-gray-700 dark:text-gray-300">
          {open && (
            <span className="font-medium text-emerald-700 dark:text-emerald-400">
              <span
                aria-hidden="true"
                className="mr-1.5 inline-block size-2 rounded-full bg-current align-[1px]"
              />
              Open
            </span>
          )}
          {over && <span className="font-medium">Done</span>}
          {(open || over) && truck?.serves && ' · '}
          {truck?.serves}
        </p>
      )}
      {truck?.note && <p className="text-sm text-gray-600 dark:text-gray-400">{truck.note}</p>}
      {children}
      {truck && <TruckLinks truck={truck} />}
    </>
  );
}
