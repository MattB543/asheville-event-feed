'use client';

import { useState, useRef, type ReactNode } from 'react';
import Image from 'next/image';
import WholeImage from './WholeImage';
import { ShareNote, useShareNote } from './ShareButton';
import { useDismiss } from '@/lib/hooks/useDismiss';
import Link from 'next/link';
import {
  CalendarPlus2,
  MapPin,
  Clock,
  User,
  Tag,
  DollarSign,
  ExternalLink,
  Heart,
  ChevronDown,
  Share,
  Users,
  Loader2,
} from 'lucide-react';
import { cleanAshevilleFromSummary, cleanMarkdown } from '@/lib/utils/parsers';
import { formatTagForDisplay } from '@/lib/utils/formatTag';
import { generateCalendarUrlForEvent } from '@/lib/utils/googleCalendar';
import { downloadEventAsICS } from '@/lib/utils/icsGenerator';
import { getLibrarySystemName } from '@/lib/config/librarySystems';
import { getMatchingProgramsForEvent } from '@/lib/matching/programs';
import { generateEventUrl } from '@/lib/utils/slugify';
import { formatPriceDisplay } from '@/lib/utils/priceDisplay';
import { mapsSearchUrl } from '@/lib/utils/maps';
import EventSpotifyPlayer from './EventSpotifyPlayer';
import Lightbox from './Lightbox';

// The hero box is 288x192 at `sm` up to 420x288 at `xl`. object-cover scales a wide image to the
// box's height, so each size is 3x the height, keeping sources up to 3:1 sharp. Full width below
// `sm`, as before
const HERO_IMAGE_SIZES =
  '(min-width: 1280px) 864px, (min-width: 1024px) 768px, (min-width: 768px) 672px, (min-width: 640px) 576px, 100vw';

interface EventContentProps {
  event: {
    id: string;
    sourceId: string;
    source: string;
    title: string;
    description?: string | null;
    aiSummary?: string | null;
    startDate: Date | string;
    location?: string | null;
    organizer?: string | null;
    price?: string | null;
    imageUrl?: string | null;
    url: string;
    tags?: string[] | null;
    timeUnknown?: boolean | null;
  };
  eventPageUrl: string;
  isFavorited: boolean;
  favoriteCount: number;
  onToggleFavorite: (eventId: string) => void;
  showTitle?: boolean;
  /** Off for an event that isn't coming up */
  showCalendar?: boolean;
  /** Off for a listing that's gone, which a saved list wouldn't show */
  showFavorite?: boolean;
  /** Adds the Top 30 subscription to the calendar menu */
  onTop30Calendar?: () => void;
  afterActions?: ReactNode;
  /** Between the description and the Spotify player */
  afterDescription?: ReactNode;
  className?: string;
}

export default function EventContent({
  event,
  eventPageUrl,
  isFavorited,
  favoriteCount,
  onToggleFavorite,
  showTitle = true,
  showCalendar = true,
  showFavorite = true,
  onTop30Calendar,
  afterActions,
  afterDescription,
  className = '',
}: EventContentProps) {
  const [imageOpen, setImageOpen] = useState(false);
  const [fullImage, setFullImage] = useState<'loading' | 'loaded' | 'failed'>('loading');
  const [imgError, setImgError] = useState(false);
  const [calendarMenuOpen, setCalendarMenuOpen] = useState(false);
  const [isHeartAnimating, setIsHeartAnimating] = useState(false);
  const [showOriginalDescription, setShowOriginalDescription] = useState(false);
  const calendarMenuRef = useRef<HTMLDivElement>(null);
  const calendarButtonRef = useRef<HTMLButtonElement>(null);

  const startDate =
    typeof event.startDate === 'string' ? new Date(event.startDate) : event.startDate;

  // Focus goes back to the button first, since the menu item holding it is about to go
  const closeCalendarMenu = () => {
    calendarButtonRef.current?.focus();
    setCalendarMenuOpen(false);
  };

  useDismiss(
    calendarMenuOpen,
    () => setCalendarMenuOpen(false),
    [calendarMenuRef],
    calendarButtonRef
  );

  const calendarPageUrl = generateEventUrl(event.title, startDate, event.id);

  const handleAddToGoogleCalendar = () => {
    window.open(
      generateCalendarUrlForEvent({
        title: event.title,
        startDate,
        timeUnknown: event.timeUnknown,
        description: event.description ?? null,
        location: event.location ?? null,
        pageUrl: calendarPageUrl,
      }),
      '_blank'
    );
    closeCalendarMenu();
  };

  const handleAddToAppleCalendar = () => {
    downloadEventAsICS({
      title: event.title,
      startDate,
      timeUnknown: event.timeUnknown,
      description: event.description ?? null,
      location: event.location ?? null,
      url: event.url,
      pageUrl: calendarPageUrl,
    });
    closeCalendarMenu();
  };

  const handleToggleFavorite = () => {
    setIsHeartAnimating(true);
    onToggleFavorite(event.id);
    setTimeout(() => setIsHeartAnimating(false), 300);
  };

  const { note: shareNote, share } = useShareNote();
  const handleShare = () => share(eventPageUrl, event.title);

  const formatDate = (date: Date, timeUnknown?: boolean | null) => {
    // Events happen in Asheville, so they are stated in Eastern time. Without an
    // explicit zone the server formats in UTC and the browser in its own zone,
    // which both misreports the time and breaks hydration.
    const dateStr = new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/New_York',
      weekday: 'long',
      month: 'long',
      day: 'numeric',
      year: 'numeric',
    }).format(date);

    if (timeUnknown) {
      return { date: dateStr, time: 'Time TBD' };
    }

    const timeStr = new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/New_York',
      hour: 'numeric',
      minute: '2-digit',
      timeZoneName: 'short',
    }).format(date);

    return { date: dateStr, time: timeStr };
  };

  const getSourceName = () => {
    if (event.url?.includes('luma.com')) return 'Luma';
    switch (event.source) {
      case 'AVL_TODAY':
        return 'AVL Today';
      case 'EVENTBRITE':
        return 'Eventbrite';
      case 'MEETUP':
        return 'Meetup';
      case 'FACEBOOK':
        return 'Facebook';
      case 'HARRAHS':
        return "Harrah's Cherokee Center";
      case 'ORANGE_PEEL':
        return 'The Orange Peel';
      case 'GREY_EAGLE':
        return 'Grey Eagle Taqueria';
      case 'LIVE_MUSIC_AVL':
        return 'Live Music Asheville';
      case 'EXPLORE_ASHEVILLE':
        return 'Explore Asheville';
      case 'MISFIT_IMPROV':
        return 'Misfit Improv';
      case 'UDHARMA':
        return 'UDharma';
      case 'NC_STAGE':
        return 'NC Stage';
      case 'STORY_PARLOR':
        return 'Story Parlor';
      case 'ASHEVILLE_MUSIC_HALL':
        return 'Asheville Music Hall';
      case 'PISGAH_BREWING':
        return 'Pisgah Brewing';
      case 'KING_STREET':
        return '185 King Street';
      case 'MOUNTAIN_X':
        return 'Mountain X';
      case 'STATIC_AGE':
        return 'Static Age';
      case 'REVOLVE':
        return 'Revolve';
      case 'BMC_MUSEUM':
        return 'Asheville Museum of Science';
      case 'ASHEVILLE_ON_BIKES':
        return 'Asheville On Bikes';
      case 'UNCA':
        return 'UNC Asheville';
      case 'LITTLE_ANIMALS':
        return 'Little Animals';
      case 'LIBRARY':
        return getLibrarySystemName(event.url) ?? 'Library Calendar';
      case 'CITY_OF_ASHEVILLE':
        return 'City of Asheville';
      case 'BUNCOMBE_COUNTY':
        return 'Buncombe County';
      case 'BOUNTIFUL_CITIES':
        return 'Bountiful Cities';
      case 'VENUE_CALENDAR':
        return event.organizer ?? 'Venue website';
      case 'ASHEVILLE_PARKS_REC':
        return 'Asheville Parks & Rec';
      case 'POSTER':
        return 'Community poster';
      default:
        return 'Source';
    }
  };

  const { date: dateStr, time: timeStr } = formatDate(startDate, event.timeUnknown);
  const displayPrice = formatPriceDisplay(event.price);

  // AI Summary vs Original Description
  const hasAiSummary = !!event.aiSummary;
  const cleanedAiSummary = event.aiSummary
    ? cleanAshevilleFromSummary(cleanMarkdown(event.aiSummary))
    : null;
  const cleanedDescription =
    cleanMarkdown(event.description ?? null) || 'No description available.';
  const displayDescription = showOriginalDescription
    ? cleanedDescription
    : cleanedAiSummary || cleanedDescription;
  const matchingPrograms = getMatchingProgramsForEvent({
    title: event.title,
    organizer: event.organizer,
  });

  return (
    <div className={className}>
      {/* Hero Section - Image and metadata */}
      <div className="flex flex-col sm:flex-row gap-4 sm:gap-6 mb-6 px-4 sm:px-0">
        {/* Image */}
        <div className="relative w-full sm:w-72 md:w-80 lg:w-96 xl:w-[420px] h-48 sm:h-48 md:h-56 lg:h-64 xl:h-72 shrink-0 bg-gray-200 dark:bg-gray-800 rounded-lg overflow-hidden">
          {!imgError && event.imageUrl ? (
            <>
              <WholeImage
                src={event.imageUrl}
                alt={event.title}
                sizes={HERO_IMAGE_SIZES}
                onError={() => setImgError(true)}
                priority
              />
              <button
                type="button"
                onClick={() => setImageOpen(true)}
                aria-label="View full image"
                className="absolute inset-0 cursor-zoom-in rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand-400"
              />
            </>
          ) : (
            <Image
              src="/asheville-default.jpg"
              alt="Asheville, NC"
              fill
              sizes={HERO_IMAGE_SIZES}
              className="object-cover"
            />
          )}
        </div>

        {/* Metadata */}
        <div className="flex-1 flex flex-col">
          {/* Title */}
          {showTitle && (
            <h1 className="text-2xl sm:text-2xl lg:text-3xl font-bold text-gray-900 dark:text-gray-100 mb-4">
              {event.title}
            </h1>
          )}

          {/* Quick Info */}
          <div className="flex flex-col gap-2.5 text-sm">
            {/* Date & Time */}
            <div className="flex items-center gap-3">
              <Clock className="w-4 h-4 text-brand-600 dark:text-brand-400 shrink-0" />
              <span className="text-gray-900 dark:text-gray-100">
                {dateStr}, {timeStr}
              </span>
            </div>

            {/* Location */}
            {event.location && (
              <div className="flex items-center gap-3">
                <MapPin className="w-4 h-4 text-brand-600 dark:text-brand-400 shrink-0" />
                <a
                  href={mapsSearchUrl(event.location)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-gray-900 dark:text-gray-100 hover:text-brand-600 dark:hover:text-brand-400"
                >
                  {event.location}
                </a>
              </div>
            )}

            {/* Organizer */}
            {event.organizer && (
              <div className="flex items-center gap-3">
                <User className="w-4 h-4 text-brand-600 dark:text-brand-400 shrink-0" />
                <span className="text-gray-900 dark:text-gray-100">{event.organizer}</span>
              </div>
            )}

            {/* Price */}
            <div className="flex items-center gap-3">
              <DollarSign className="w-4 h-4 text-brand-600 dark:text-brand-400 shrink-0" />
              <span
                className={
                  displayPrice === 'Free'
                    ? 'text-green-600 dark:text-green-400 font-medium'
                    : 'text-gray-900 dark:text-gray-100'
                }
              >
                {displayPrice}
              </span>
            </div>

            {/* Tags */}
            {event.tags && event.tags.length > 0 && (
              <div className="flex items-start gap-3">
                <Tag className="w-4 h-4 text-brand-600 dark:text-brand-400 shrink-0 mt-0.5" />
                <div className="flex flex-wrap gap-1.5">
                  {event.tags.map((tag) => (
                    <span
                      key={tag}
                      className="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium bg-brand-50 dark:bg-brand-950/50 text-brand-700 dark:text-brand-300 border border-brand-100 dark:border-brand-800"
                    >
                      {formatTagForDisplay(tag)}
                    </span>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Action Buttons */}
          <div className="flex flex-wrap gap-2 mt-4">
            {/* Add to Calendar */}
            {showCalendar && (
              <div className="relative" ref={calendarMenuRef}>
                <button
                  ref={calendarButtonRef}
                  onClick={() => setCalendarMenuOpen(!calendarMenuOpen)}
                  aria-expanded={calendarMenuOpen}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-brand-600 hover:bg-brand-700 text-white text-sm rounded-lg border border-brand-600 hover:border-brand-700 font-medium transition-colors cursor-pointer"
                >
                  <CalendarPlus2 size={15} />
                  Calendar
                  <ChevronDown
                    size={13}
                    className={`transition-transform ${calendarMenuOpen ? 'rotate-180' : ''}`}
                  />
                </button>

                {calendarMenuOpen && (
                  <div className="absolute left-0 top-full mt-1 z-20 bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-lg shadow-lg min-w-[160px] overflow-hidden">
                    <button
                      onClick={handleAddToGoogleCalendar}
                      className="w-full flex items-center gap-2 px-3 py-2 text-sm text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700 cursor-pointer rounded-t-lg"
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src="/google_cal.svg" alt="Google Calendar" className="w-3.5 h-3.5" />
                      Google Calendar
                    </button>
                    <button
                      onClick={handleAddToAppleCalendar}
                      className="w-full flex items-center gap-2 px-3 py-2 text-sm text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700 cursor-pointer"
                    >
                      <svg
                        className="w-4 h-4"
                        viewBox="0 0 24 24"
                        fill="currentColor"
                        xmlns="http://www.w3.org/2000/svg"
                      >
                        <path d="M18.71 19.5c-.83 1.24-1.71 2.45-3.05 2.47-1.34.03-1.77-.79-3.29-.79-1.53 0-2 .77-3.27.82-1.31.05-2.3-1.32-3.14-2.53C4.25 17 2.94 12.45 4.7 9.39c.87-1.52 2.43-2.48 4.12-2.51 1.28-.02 2.5.87 3.29.87.78 0 2.26-1.07 3.81-.91.65.03 2.47.26 3.64 1.98-.09.06-2.17 1.28-2.15 3.81.03 3.02 2.65 4.03 2.68 4.04-.03.07-.42 1.44-1.38 2.83M13 3.5c.73-.83 1.94-1.46 2.94-1.5.13 1.17-.34 2.35-1.04 3.19-.69.85-1.83 1.51-2.95 1.42-.15-1.15.41-2.35 1.05-3.11z" />
                      </svg>
                      Apple Calendar
                    </button>
                    {onTop30Calendar && (
                      <button
                        onClick={() => {
                          closeCalendarMenu();
                          onTop30Calendar();
                        }}
                        className="w-full flex items-center gap-2 px-3 py-2 text-sm text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700 cursor-pointer rounded-b-lg border-t border-gray-200 dark:border-gray-700 whitespace-nowrap"
                      >
                        <CalendarPlus2 size={14} />
                        Subscribe to the Top 30
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* Favorite */}
            {showFavorite && (
              <button
                onClick={handleToggleFavorite}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-sm rounded-lg border transition-colors cursor-pointer ${
                  isFavorited
                    ? 'bg-red-50 dark:bg-red-950/50 text-red-500 dark:text-red-400 border-red-200 dark:border-red-800 hover:bg-red-100 dark:hover:bg-red-900/50'
                    : 'bg-white dark:bg-gray-800 text-gray-600 dark:text-gray-400 border-gray-300 dark:border-gray-600 hover:bg-red-50 dark:hover:bg-red-950/50 hover:text-red-500 dark:hover:text-red-400 hover:border-red-200 dark:hover:border-red-800'
                }`}
                title={isFavorited ? 'Remove from favorites' : 'Add to favorites'}
              >
                <Heart
                  size={15}
                  className={`transition-transform ${
                    isFavorited ? 'fill-current' : ''
                  } ${isHeartAnimating ? 'animate-heart-pop' : ''}`}
                />
                {favoriteCount > 0 && <span>{favoriteCount}</span>}
              </button>
            )}

            {/* Share */}
            <div className="relative">
              <button
                onClick={() => void handleShare()}
                className="inline-flex items-center justify-center px-3 py-1.5 text-sm bg-white dark:bg-gray-800 text-gray-600 dark:text-gray-400 rounded-lg border border-gray-300 dark:border-gray-600 hover:bg-gray-100 dark:hover:bg-gray-700 transition-colors cursor-pointer h-[34px]"
                title="Share"
              >
                <Share size={15} />
              </button>
              <ShareNote note={shareNote} />
            </div>

            {/* View Source */}
            <a
              href={event.url}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-sm bg-white dark:bg-gray-800 text-gray-600 dark:text-gray-400 rounded-lg border border-gray-300 dark:border-gray-600 hover:bg-gray-50 dark:hover:bg-gray-700 transition-colors"
            >
              <ExternalLink size={15} />
              View on {getSourceName()}
            </a>

            {matchingPrograms.map((program) => (
              <Link
                key={program.program}
                href={program.path}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-sm bg-brand-600 text-white rounded-lg hover:bg-brand-700 border border-brand-600 hover:border-brand-700 transition-colors"
              >
                <Users size={15} />
                {program.eventCtaLabel}
              </Link>
            ))}
          </div>
          {afterActions}
        </div>
      </div>

      {/* Description */}
      <section className="px-4 sm:px-0">
        <div className="prose prose-gray dark:prose-invert max-w-none">
          <p className="text-gray-700 dark:text-gray-300 whitespace-pre-wrap leading-relaxed">
            {displayDescription}
            {hasAiSummary && (
              <button
                onClick={() => setShowOriginalDescription(!showOriginalDescription)}
                className="text-sm text-brand-600 dark:text-brand-400 hover:text-brand-700 dark:hover:text-brand-300 font-medium ml-2 cursor-pointer"
              >
                {showOriginalDescription ? 'View less' : 'View original'}
              </button>
            )}
          </p>
        </div>
        {afterDescription}
        <EventSpotifyPlayer event={event} className="mt-4 w-full sm:w-1/2" height={232} />
      </section>

      {imageOpen && event.imageUrl && (
        <Lightbox label={`Image for ${event.title}`} onClose={() => setImageOpen(false)}>
          {/* Natural size, unknown up front, so a plain img rather than next/image */}
          {/* The page shows a resized copy, so the original still has to download */}
          {fullImage === 'loading' && (
            <Loader2
              className="mx-auto mt-24 h-8 w-8 animate-spin text-white/60"
              aria-label="Loading image"
            />
          )}
          {fullImage === 'failed' && (
            <p className="mt-24 text-center text-sm text-white/60">
              The full-size image couldn&apos;t be loaded.
            </p>
          )}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            ref={(img) => {
              // Already cached; a broken image is "complete" too, with no width
              if (img?.complete) setFullImage(img.naturalWidth > 0 ? 'loaded' : 'failed');
            }}
            src={event.imageUrl}
            alt={event.title}
            // Like the cards: some sources refuse image requests that name another site
            referrerPolicy="no-referrer"
            onLoad={() => setFullImage('loaded')}
            onError={() => setFullImage('failed')}
            className={`mx-auto max-h-[85vh] w-auto object-contain rounded-sm shadow-2xl ${
              fullImage === 'loaded' ? '' : 'hidden'
            }`}
          />
        </Lightbox>
      )}
    </div>
  );
}
