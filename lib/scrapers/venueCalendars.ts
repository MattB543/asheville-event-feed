/**
 * Venue calendars - one scraper for the many venues whose own site publishes its calendar
 *
 * Add a venue by adding a line to VENUES. Each entry is its own scraper in the scrape job
 * (`result.scrapers`), so one venue's outage or redesign shows up by name in `cron:health` and
 * never takes the others down. These formats fit any venue that uses the platform:
 *
 * - tribe:       The Events Calendar (WordPress) REST API
 * - squarespace: an events page's `?format=json`
 * - ical:        an .ics feed, recurring series expanded (icalendar.ts)
 * - jsonld:      schema.org Event blocks in one page
 * - jsonldpages: a list page linking to event pages that each have one
 * - humanitix:   the same, on Humanitix, where one page can hold many dates
 * - spothopper:  a SpotHopper restaurant site's events page
 * - wix:         a page with the Wix Events widget
 * - arryved:     brewery sites on Arryved's WordPress theme
 * - tunehatch:   TuneHatch ticketing
 * - ticketmaster: the Discovery API
 *
 * The rest were each written for the one venue that uses it. The readers for everything past the
 * first four are in venueFormats.ts.
 *
 * Looked at in December 2026 and left out:
 * - refuse plain requests: Highland, Sierra Nevada, Mills River Brewing, Burntshirt, Third Room,
 *   Fleetwood's, Fitz and the Wolfe, The Radical, Shiloh & Gaines, Black Mountain Center for the
 *   Arts, HART
 * - no calendar to read (typed text, a picture, social media only): The Odd, Water Street, Sly
 *   Grog, Archetype, Leveller, Daddy Mac's, The Draftsman, Classic Wineseller
 * - O. Henry's: its fuller Google calendar says it is for employees
 * - the Asheville Movement Collective dances at Evergreen: their Meetup group has the same ones
 *   under other titles
 */

import { type ScrapedEvent } from './types';
import { debugSave, fetchEventData } from './base';
import { expandCalendar } from './icalendar';
import { findJsonLdEvents } from './jsonld';
import { fetchTicketmasterEvents } from './ticketmaster';
import {
  MONTH_NAMES,
  cleanText,
  isoDay,
  monthNumber,
  nearestYear,
  priceFromCost,
  readArryvedList,
  readArryvedPage,
  readBuilder,
  readDevilsFoot,
  readElfsight,
  readJsonLdPage,
  readLocalist,
  readSouthernAppalachian,
  readSpotHopper,
  readTickera,
  readTuneHatch,
  readTurnTable,
  readWix,
  readWorthamList,
  readWorthamPage,
  type BuilderPage,
  type LocalistPage,
  type RawEvent,
  type TuneHatchPage,
  type TurnTablePage,
  type WorthamShow,
} from './venueFormats';
import { formatPrice, tryExtractPrice } from '@/lib/utils/parsers';
import { getDateStringEastern, parseAsEastern } from '@/lib/utils/timezone';

type CalendarFormat =
  | 'tribe'
  | 'squarespace'
  | 'ical'
  | 'jsonld'
  | 'jsonldpages'
  | 'humanitix'
  | 'spothopper'
  | 'wix'
  | 'arryved'
  | 'tunehatch'
  | 'ticketmaster'
  // One venue each
  | 'builder'
  | 'devilsfoot'
  | 'elfsight'
  | 'localist'
  | 'southernappalachian'
  | 'tickera'
  | 'turntable'
  | 'winedown'
  | 'wortham';

export interface VenueCalendar {
  name: string;
  /** Prefix of every sourceId. Never change one: it is part of the stored rows. */
  key: string;
  format: CalendarFormat;
  /**
   * The page or feed to read. For `tribe` and `turntable` the site's origin, and for `tunehatch`
   * and `ticketmaster` the venue's id there.
   */
  url: string;
  address: string;
  zip: string;
  /** Extra query for the `tribe` API, to pick one venue out of several */
  query?: string;
  /** Where each event says it happens, for a calendar that covers several places */
  useEventLocation?: boolean;
  /** The page to link for every event, made unique by a fragment, when they have none of their own */
  page?: string;
  /** What the address of every event's own page starts with */
  eventPages?: string;
  /** Put before every title, for a calendar whose titles don't say what the event is */
  titlePrefix?: string;
  /** Description for entries that have none */
  about?: string;
  /** Keep only events whose title or a category matches (a calendar that is mostly not for us) */
  only?: RegExp;
  /** Drop events whose title or a category matches (its regular drink specials, say) */
  except?: RegExp;
  /** The site refuses Vercel's servers, so only a run on Matt's PC reads it */
  localOnly?: boolean;
}

export const VENUES: readonly VenueCalendar[] = [
  // The Events Calendar
  {
    name: 'Parker-Binns Vineyard',
    key: 'parkerbinns',
    format: 'tribe',
    url: 'https://www.parkerbinnsvineyard.com',
    address: '393 Lulu Ln, Mill Spring, NC',
    zip: '28756',
  },
  {
    name: 'Asheville Art Museum',
    key: 'artmuseum',
    format: 'tribe',
    url: 'https://www.ashevilleart.org',
    address: '2 S Pack Square, Asheville, NC',
    zip: '28801',
  },
  {
    name: 'Jewish Community Center',
    key: 'jcc',
    format: 'tribe',
    url: 'https://www.jcc-asheville.org',
    address: '236 Charlotte St, Asheville, NC',
    zip: '28801',
    // Mostly member programs and child care
    only: /music|concert|jazz|klezmer|\bband\b|danc/i,
  },
  {
    // Its weekly ecstatic dance is in the JCC's social hall
    name: 'Beat Church',
    key: 'beatchurch',
    format: 'tribe',
    url: 'https://beatchurchasheville.com',
    address: 'JCC, 236 Charlotte St, Asheville, NC',
    zip: '28801',
    // Its titles are only the night's DJ
    titlePrefix: 'Beat Church: ',
  },
  {
    name: 'Cedar Mountain Canteen',
    key: 'cedarmountain',
    format: 'tribe',
    url: 'https://cedarmountaincanteen.com',
    address: '10771 Greenville Hwy, Cedar Mountain, NC',
    zip: '28718',
  },
  {
    name: 'Big Pillow Brewing',
    key: 'bigpillow',
    format: 'tribe',
    url: 'https://bigpillowbrewing.com',
    address: '25 Andrews Ave N, Hot Springs, NC',
    zip: '28743',
    localOnly: true,
  },
  {
    name: 'The Dugout Sports Bar & Taphouse',
    key: 'dugout',
    format: 'tribe',
    url: 'https://thedugoutnc.com',
    address: '430 N Main St, Hendersonville, NC',
    zip: '28792',
  },
  {
    name: 'Souther Williams Vineyard',
    key: 'southerwilliams',
    format: 'tribe',
    url: 'https://southerwilliams.com',
    address: '655 Hoopers Creek Rd, Fletcher, NC',
    zip: '28732',
    localOnly: true,
  },
  {
    name: 'The Purple Onion',
    key: 'purpleonion',
    format: 'tribe',
    url: 'https://purpleonionsaluda.com',
    address: '16 E Main St, Saluda, NC',
    zip: '28773',
  },
  {
    name: 'Chimney Rock State Park',
    key: 'chimneyrock',
    format: 'tribe',
    url: 'https://www.chimneyrockpark.com',
    address: '174 Chimney Rock Park Rd, Chimney Rock, NC',
    zip: '28720',
  },
  {
    // DSSOLVR's site covers several taprooms; 14200 is VOWL
    name: 'VOWL',
    key: 'vowl',
    format: 'tribe',
    url: 'https://dssolvr.com',
    query: 'venue=14200',
    address: '63 1/2 N Lexington Ave, Asheville, NC',
    zip: '28801',
    localOnly: true,
  },
  {
    name: 'DSSOLVR',
    key: 'dssolvr',
    format: 'tribe',
    url: 'https://dssolvr.com',
    address: '63 N Lexington Ave, Asheville, NC',
    zip: '28801',
    query: 'venue=14198',
    localOnly: true,
  },
  {
    name: 'Oklawaha Brewing Company',
    key: 'oklawaha',
    format: 'tribe',
    url: 'https://oklawahabrewing.com',
    address: '147 1st Ave E, Hendersonville, NC',
    zip: '28792',
  },
  {
    // A comedy club in HopFly's taproom
    name: 'The Hook at HopFly',
    key: 'thehook',
    format: 'tribe',
    url: 'https://thehookasheville.com',
    address: '101 S Lexington Ave, Asheville, NC',
    zip: '28801',
  },
  {
    name: 'Visit Cherokee',
    key: 'cherokee',
    format: 'tribe',
    url: 'https://visitcherokeenc.com',
    address: 'Cherokee, NC',
    zip: '28719',
    useEventLocation: true,
  },

  // iCal
  {
    name: 'Trailside Brewing Co',
    key: 'trailside',
    format: 'ical',
    url: 'https://calendar.google.com/calendar/ical/trailsidebrewingco%40gmail.com/public/basic.ics',
    address: '873 Lenox Park Dr, Hendersonville, NC',
    zip: '28739',
    page: 'https://trailsidebrews.com/weekly-specials--events',
  },
  {
    name: 'Little Jumbo',
    key: 'littlejumbo',
    format: 'ical',
    url: 'https://littlejumbobar.com/events.ics',
    address: '241 Broadway St, Asheville, NC',
    zip: '28801',
  },
  {
    name: 'Jack of the Wood',
    key: 'jackofthewood',
    format: 'ical',
    url: 'https://jackofthewood.com/events.ics',
    address: '95 Patton Ave, Asheville, NC',
    zip: '28801',
  },
  {
    name: 'French Broad River Brewery',
    key: 'frenchbroad',
    format: 'ical',
    url: 'https://www.frenchbroadbrewery.com/events.ics',
    address: '101 Fairview Rd, Asheville, NC',
    zip: '28803',
  },
  {
    // One feed for every Whale bar, two of them in South Carolina: `only` is on the entry's address
    name: 'The Whale :: Outpost',
    key: 'whaleoutpost',
    format: 'ical',
    url: 'https://thewhalecollective.com/events.ics',
    address: '2 Beverly Rd, Asheville, NC',
    zip: '28805',
    only: /2 Beverly R/,
    localOnly: true,
  },
  {
    name: 'The Whale :: West Asheville',
    key: 'whalewest',
    format: 'ical',
    url: 'https://thewhalecollective.com/events.ics',
    address: '507 Haywood Rd, Asheville, NC',
    zip: '28806',
    only: /507 Haywood R/,
    localOnly: true,
  },

  // Squarespace
  {
    name: 'Blue Mountain Pizza',
    key: 'bluemountainpizza',
    format: 'squarespace',
    url: 'https://www.bluemountainpizza.com/events',
    address: '55 N Main St, Weaverville, NC',
    zip: '28787',
    // Its entries are only an act's name; the hours are from its home page
    about: 'Live music at Blue Mountain Pizza, 6:30 to 8:30 PM.',
  },
  {
    // Tryon International's calendar is mostly horse shows and track meets
    name: 'Silver Spoon Saloon',
    key: 'silverspoon',
    format: 'squarespace',
    url: 'https://www.tryon.com/events',
    address: 'Tryon International, 25 International Blvd, Mill Spring, NC',
    zip: '28756',
    only: /silver spoon|music & entertainment|live performance|line danc/i,
  },
  {
    name: 'Antidote Cocktail Lounge',
    key: 'antidote',
    format: 'squarespace',
    url: 'https://www.antidote.bar/events',
    address: '151 Coxe Ave, Asheville, NC',
    zip: '28801',
  },
  {
    name: 'Peri Social House',
    key: 'perisocial',
    format: 'squarespace',
    url: 'https://www.perisocialhouse.com/calendar',
    address: '406 W State St, Black Mountain, NC',
    zip: '28711',
  },
  {
    name: 'Old Town District',
    key: 'oldtowndistrict',
    format: 'squarespace',
    url: 'https://www.oldtownbmt.com/events',
    address: '110 Black Mountain Ave, Black Mountain, NC',
    zip: '28711',
  },
  {
    name: 'Shamrock Irons Irish Pub',
    key: 'shamrockirons',
    format: 'squarespace',
    url: 'https://www.shamrockirons.com/events',
    address: '4 College St, Asheville, NC',
    zip: '28801',
  },
  {
    name: 'Capella on 9',
    key: 'capella',
    format: 'squarespace',
    url: 'https://www.capellaon9.com/upcomingevents',
    address: '10 Broadway St, Asheville, NC',
    zip: '28801',
  },
  {
    name: 'Mirrorball Gallery + Lounge',
    key: 'mirrorball',
    format: 'squarespace',
    url: 'https://mirrorballgallery.com/events',
    address: '84 Pacolet St, Tryon, NC',
    zip: '28782',
  },
  {
    name: 'Euda Wine',
    key: 'euda',
    format: 'squarespace',
    url: 'https://www.eudawine.com/events',
    address: '164 Commerce St, Suite 10, Old Fort, NC',
    zip: '28762',
  },
  {
    name: "Barley's Taproom",
    key: 'barleys',
    format: 'squarespace',
    url: 'https://www.barleystaproom.com/new-events-2',
    address: '42 Biltmore Ave, Asheville, NC',
    zip: '28801',
  },
  {
    name: 'Cork & Keg',
    key: 'corkandkeg',
    format: 'squarespace',
    url: 'https://www.corkandkegasheville.com/calendar',
    address: '86 Patton Ave, Asheville, NC',
    zip: '28801',
  },
  {
    name: 'YMI Cultural Center',
    key: 'ymi',
    format: 'squarespace',
    url: 'https://www.ymiculturalcenter.org/events',
    address: '39 S Market St, Asheville, NC',
    zip: '28801',
  },
  {
    name: 'Bold Rock Mills River',
    key: 'boldrock',
    format: 'squarespace',
    url: 'https://millsriver.boldrock.com/taproomevents',
    address: '72 School House Rd, Mills River, NC',
    zip: '28759',
    except: /flight pairing/i,
  },
  {
    name: 'Linville Falls Winery',
    key: 'linvillefalls',
    format: 'squarespace',
    url: 'https://www.linvillefallswinery.com/all-upcoming-events-uYOTo',
    address: '9557 Linville Falls Hwy, Newland, NC',
    zip: '28657',
    // The rest is its food trucks and pop-ups
    only: /^(?:live music|event)\b/i,
  },

  // JSON-LD
  {
    name: 'Revival',
    key: 'revival',
    format: 'jsonld',
    url: 'https://www.revivalavl.com/calendar',
    address: '66 Asheland Ave, Asheville, NC',
    zip: '28801',
  },
  {
    name: 'Eulogy',
    key: 'eulogy',
    format: 'jsonld',
    url: 'https://dice.fm/venue/eulogy-7bd7?lng=en-US',
    address: '10 Buxton Ave, Asheville, NC',
    zip: '28801',
  },
  {
    name: 'AyurPrana Listening Room',
    key: 'ayurprana',
    format: 'jsonld',
    url: 'https://dice.fm/venue/ayurprana-listening-room-lpbx?lng=en-US',
    address: '312 Haywood Rd, Asheville, NC',
    zip: '28806',
  },
  {
    name: 'Asheville Yards',
    key: 'ashevilleyards',
    format: 'jsonld',
    url: 'https://ashevilleyards.com/calendar',
    address: '75 Coxe Ave, Asheville, NC',
    zip: '28801',
    // Explore Asheville lists the rink
    except: /^AVL Skating Rink/i,
  },
  {
    name: 'The Scotsman',
    key: 'scotsman',
    format: 'jsonldpages',
    url: 'https://www.scotsmanpublic.com/entertainment/',
    address: '37 Church St, Waynesville, NC',
    zip: '28786',
    eventPages: 'https://www.scotsmanpublic.com/event/',
  },
  {
    name: 'New Belgium Brewing',
    key: 'newbelgium',
    format: 'humanitix',
    url: 'https://www.newbelgium.com/visit/asheville/',
    address: '21 Craven St, Asheville, NC',
    zip: '28806',
    eventPages: 'https://events.humanitix.com/',
  },

  // SpotHopper
  {
    name: 'Cultivated Cocktails Distillery Tavern',
    key: 'cultivated',
    format: 'spothopper',
    url: 'https://cultivatedcocktails.com/events',
    address: '161 Charlotte Hwy A, Asheville, NC',
    zip: '28803',
  },
  {
    name: "Green River Eddy's",
    key: 'greenriver',
    format: 'spothopper',
    url: 'https://www.saludaoutfitters.com/saluda-polk-county-saluda-outfitters-events',
    address: '435 E Main St, Saluda, NC',
    zip: '28773',
    localOnly: true,
  },
  {
    name: 'RAD Brewing Co',
    key: 'radbrewing',
    format: 'spothopper',
    url: 'https://theradbrewco.com/events/',
    address: '13 Mystery St, Asheville, NC',
    zip: '28801',
    // Modelface Comedy lists the cellar's shows by name on Eventbrite
    except: /playoff|^comedy in the cellar$/i,
    localOnly: true,
  },
  {
    name: 'Copper Penny Grill',
    key: 'copperpenny',
    format: 'spothopper',
    url: 'https://copperpennygrill.com/events',
    address: '131 N Washington St, Rutherfordton, NC',
    zip: '28139',
    // The Yeti's calendar entry says December 25, its own text the 23rd
    except: /prime rib|penny the yeti/i,
    localOnly: true,
  },
  {
    name: "Eda's Hide-a-Way",
    key: 'edas',
    format: 'spothopper',
    url: 'https://edashideaway.com/-events',
    address: '1098 New Stock Rd, Weaverville, NC',
    zip: '28787',
  },
  {
    name: 'The Social',
    key: 'thesocial',
    format: 'spothopper',
    url: 'https://thesocialasheville.com/events',
    address: '1078 Tunnel Rd, Asheville, NC',
    zip: '28805',
  },
  {
    name: 'Lookout Brewing',
    key: 'lookout',
    format: 'spothopper',
    url: 'https://lookoutbrewing.com/events',
    address: '103 S Ridgeway Ave, Black Mountain, NC',
    zip: '28711',
    // Its food trucks: Mehfil Indian Mondays, Zap! Thai Street food
    except: /mehfil|\bzap\b/i,
  },

  // Wix
  {
    name: 'Old Haywood Filling Station',
    key: 'oldhaywood',
    format: 'wix',
    url: 'https://www.oldhaywoodfillingstation.com/calendar',
    address: '5664 Old Haywood Rd, Mills River, NC',
    zip: '28759',
    except: /take-?out/i,
  },
  {
    name: 'The Fitzgerald',
    key: 'fitzgerald',
    format: 'wix',
    url: 'https://www.thefitzgeraldtryon.com/events-calendar',
    address: '69 Pacolet St, Tryon, NC',
    zip: '28782',
    eventPages: 'https://www.thefitzgeraldtryon.com/event-details/',
    except: /margarita/i,
  },
  {
    name: 'Appalachian Ridge Artisan Cidery',
    key: 'appalachianridge',
    format: 'wix',
    url: 'https://www.saintpaulfarms.com/cidery-events',
    address: '749 Chestnut Gap Rd, Hendersonville, NC',
    zip: '28792',
    eventPages: 'https://www.saintpaulfarms.com/events/',
  },
  {
    name: 'Saint Paul Mountain Vineyards',
    key: 'saintpaul',
    format: 'wix',
    url: 'https://www.saintpaulfarms.com/vineyard-events',
    address: '588 Chestnut Gap Rd, Hendersonville, NC',
    zip: '28792',
    eventPages: 'https://www.saintpaulfarms.com/events/',
  },

  // Arryved
  {
    name: "Ginger's Revenge",
    key: 'gingersrevenge',
    format: 'arryved',
    url: 'https://gingersrevenge.com/events/?fwp_per_page=100',
    address: '829 Riverside Dr #100, Asheville, NC',
    zip: '28801',
  },
  {
    name: 'Turgua Brewing',
    key: 'turgua',
    format: 'arryved',
    url: 'https://turguabrewing.com/events/?fwp_per_page=100',
    address: '3131 Cane Creek Rd, Fairview, NC',
    zip: '28730',
  },
  {
    name: 'Oskar Blues Brevard',
    key: 'oskarblues',
    format: 'arryved',
    url: 'https://oskarblues.com/events/?fwp_event_location=brevard&fwp_per_page=100',
    address: '342 Mountain Industrial Dr, Brevard, NC',
    zip: '28712',
  },

  // TuneHatch
  {
    name: 'One World Brewing West',
    key: 'oneworldwest',
    format: 'tunehatch',
    url: 'fb7fddc6-b4bd-43cb-ac1f-ff3d759241ce',
    address: '520 Haywood Rd, Asheville, NC',
    zip: '28806',
  },
  {
    name: 'One World Brewing Downtown',
    key: 'oneworlddowntown',
    format: 'tunehatch',
    url: '71e67171-b305-47fd-93f2-e6c7803e84c1',
    address: '10 Patton Ave, Asheville, NC',
    zip: '28801',
  },

  // Ticketmaster
  {
    name: "Harrah's Cherokee Event Center",
    key: 'harrahscherokee',
    format: 'ticketmaster',
    url: 'KovZpZAa1vnA',
    address: '777 Casino Dr, Cherokee, NC',
    zip: '28719',
    // A second copy of every show, sold with a room
    except: /hotel packages/i,
  },

  // Formats of their own
  {
    name: 'White Horse Black Mountain',
    key: 'whitehorse',
    format: 'tickera',
    url: 'https://whitehorseblackmountain.org/wp-admin/admin-ajax.php',
    address: '105 Montreat Rd, Black Mountain, NC',
    zip: '28711',
  },
  {
    name: 'Hotel Eve',
    key: 'hoteleve',
    format: 'turntable',
    url: 'https://hotel-eve-jazz.turntabletickets.com',
    address: '56 N Lexington Ave, Asheville, NC',
    zip: '28801',
  },
  {
    name: 'Wortham Center for the Performing Arts',
    key: 'wortham',
    format: 'wortham',
    url: 'https://www.worthamarts.org/events/',
    address: '18 Biltmore Ave, Asheville, NC',
    zip: '28801',
    // School matinees
    except: /student series/i,
  },
  {
    name: 'Warren Wilson College',
    key: 'warrenwilson',
    format: 'localist',
    url: 'https://events.warren-wilson.edu/api/2/events',
    address: '701 Warren Wilson Rd, Swannanoa, NC',
    zip: '28778',
    useEventLocation: true,
  },
  {
    // One widget for its three taprooms. The site ignores `taproom`: it keeps an event at several
    // of them from being one row.
    name: 'Hi-Wire Biltmore Village',
    key: 'hiwirebiltmore',
    format: 'elfsight',
    url: 'https://core.service.elfsight.com/p/boot/?w=8429c894-f77e-478b-b21e-85ecb18dfa55',
    address: '2A Huntsman Pl, Asheville, NC',
    zip: '28803',
    page: 'https://hiwirebrewing.com/events-asheville/?taproom=biltmore-village',
    only: /^Hi-Wire Biltmore Village$/,
    except: /^specials$/i,
  },
  {
    name: 'Hi-Wire RAD Beer Garden',
    key: 'hiwirerad',
    format: 'elfsight',
    url: 'https://core.service.elfsight.com/p/boot/?w=8429c894-f77e-478b-b21e-85ecb18dfa55',
    address: '284 Lyman St, Asheville, NC',
    zip: '28801',
    page: 'https://hiwirebrewing.com/events-asheville/?taproom=rad-beer-garden',
    only: /^Hi-Wire RAD Beer Garden$/,
    except: /^specials$/i,
  },
  {
    name: 'Hi-Wire South Slope',
    key: 'hiwiresouthslope',
    format: 'elfsight',
    url: 'https://core.service.elfsight.com/p/boot/?w=8429c894-f77e-478b-b21e-85ecb18dfa55',
    address: '197 Hilliard Ave, Asheville, NC',
    zip: '28801',
    page: 'https://hiwirebrewing.com/events-asheville/?taproom=south-slope',
    only: /^(?:Hi-Wire South Slope|The Tiki Easy Bar)$/,
    except: /^specials$/i,
  },
  {
    // One feed for its three taprooms (the other is in Boone); the key is in its site's own script
    name: 'Appalachian Mountain Brewery Old Fort',
    key: 'amboldfort',
    format: 'builder',
    url: 'https://cdn.builder.io/api/v3/content/events?apiKey=1e066cbf8b614001848f4495cd637fb3&sort.data.fromDate=-1&limit=100',
    address: '78A Catawba Ave, Old Fort, NC',
    zip: '28762',
    eventPages: 'https://www.amb.beer',
    only: /Old Fort, NC/,
    except: /\$\d|specials?\b|happy hour|brunch|wing wednesday|local.?s night/i,
  },
  {
    name: 'Appalachian Mountain Brewery Mills River',
    key: 'ambmillsriver',
    format: 'builder',
    url: 'https://cdn.builder.io/api/v3/content/events?apiKey=1e066cbf8b614001848f4495cd637fb3&sort.data.fromDate=-1&limit=100',
    address: '46 N Mills River Rd, Mills River, NC',
    zip: '28759',
    eventPages: 'https://www.amb.beer',
    only: /Mills River, NC/,
    except: /\$\d|specials?\b|happy hour|brunch|wing wednesday|local.?s night/i,
  },
  {
    name: "The Mule at Devil's Foot",
    key: 'themule',
    format: 'devilsfoot',
    url: 'https://devilsfootbrew.com/pages/events',
    address: '131 Sweeten Creek Rd, Asheville, NC',
    zip: '28803',
  },
  {
    name: 'Southern Appalachian Brewery',
    key: 'sabrewery',
    format: 'southernappalachian',
    url: 'https://www.sabrewery.com/events/upcoming',
    address: '822 Locust St, Hendersonville, NC',
    zip: '28792',
  },
  {
    name: 'Wine Down on Main',
    key: 'winedown',
    format: 'winedown',
    url: 'https://www.winedownbrevardnc.com/live-music-calendar/',
    address: '28 E Main St, Brevard, NC',
    zip: '28712',
  },
];

// Matches the AI enrichment window, and keeps weekly trivia from filling the far future
const LOOKAHEAD_DAYS = 90;
const MAX_DESCRIPTION = 2000;
// The Tribe API has no end in sight for a calendar full of weekly events
const MAX_TRIBE_PAGES = 10;
const MAX_LIST_PAGES = 10;
// Event pages read at the same time from one venue's site
const PAGES_AT_ONCE = 4;

// Calendar entries that aren't events anyone can come to: closures and opening hours, the day's
// food truck, staff days, private parties, members' programs. Checked against every title these
// calendars listed in December 2026; it is a word list, so a new kind of entry can slip by.
const NOT_AN_EVENT =
  /\bclosed\b|\bclosing early\b|\bhours\s*:|^special hours\b|\b(?:limited|holiday) hours$|^open (?:on|christmas)\b|^food truck\b|\bfood truck(?: schedule\b.*)?$|\bstaff\b|\bprivate (?:event|party|rental)\b|\bmembers?[- ](?:only|preview|event)\b|\bpassholder\b|\bphoto contest\b|\bonline only\b|\bchamber of commerce\b/i;

// Titles that say nothing without the venue. Bare, they also make dedup merge one venue's
// New Year's Eve with another's.
const NEEDS_VENUE =
  /^(?:new year'?s eve|open mic(?: night)?|trivia(?: night)?|karaoke(?: night)?|live music|(?:chess|board game) club)!?$/i;

// Venues cancel by renaming the entry. Dropping it would leave the row we stored under its old
// title, still live, so it is stored as "Cancelled: ...", which the cleanup job removes.
const CANCELLED =
  /\b(?:cancel+ed|postponed)\b|^no (?:trivia|song swap|music|live music|jam)\b|\bno dance\b/i;

// ---------------------------------------------------------------------------
// The Events Calendar (WordPress)
// ---------------------------------------------------------------------------

interface TribeVenue {
  venue?: string;
  address?: string;
  city?: string;
}

interface TribeEvent {
  id: number;
  title: string;
  description?: string;
  url: string;
  start_date: string; // "2026-12-19 14:00:00", the venue's own clock
  all_day?: boolean;
  cost?: string;
  image?: { url?: string } | false;
  venue?: TribeVenue | TribeVenue[];
  categories?: { name: string }[];
}

export interface TribePage {
  events: TribeEvent[];
  total_pages: number;
}

export function readTribe(page: TribePage): RawEvent[] {
  // All-day entries on these calendars are closures, game days and photo contests
  return page.events
    .filter((event) => !event.all_day)
    .map((event) => {
      const [day, time] = event.start_date.split(' ');
      // The Dugout leaves the time off and WordPress makes it midnight
      const timeUnknown = time === '00:00:00';
      const place = Array.isArray(event.venue) ? event.venue[0] : event.venue;
      return {
        // A weekly event has one page per date, with the date in its address
        id: `${event.id}`,
        title: event.title,
        // The local time, not utc_start_date: The Purple Onion's site is set to a fixed UTC-5
        startDate: parseAsEastern(day, timeUnknown ? undefined : time),
        timeUnknown,
        url: event.url,
        description: event.description,
        imageUrl: event.image ? event.image.url : undefined,
        price: priceFromCost(event.cost),
        location: [place?.venue, place?.address, place?.city].filter(Boolean).join(', '),
        labels: event.categories?.map((category) => category.name),
      };
    });
}

async function fetchTribe(venue: VenueCalendar, now: Date, horizon: Date): Promise<RawEvent[]> {
  const events: RawEvent[] = [];
  for (let page = 1, pages = 1; page <= Math.min(pages, MAX_TRIBE_PAGES); page++) {
    const params = new URLSearchParams({
      per_page: '50',
      page: String(page),
      start_date: getDateStringEastern(now),
      end_date: getDateStringEastern(horizon),
    });
    const url = `${venue.url}/wp-json/tribe/events/v1/events?${params}${venue.query ? `&${venue.query}` : ''}`;
    const data = await fetchJson<TribePage>(venue, url);
    if (!Array.isArray(data.events)) throw new Error('Calendar response has no events list');
    events.push(...readTribe(data));
    pages = data.total_pages;
  }
  return events;
}

// ---------------------------------------------------------------------------
// Squarespace
// ---------------------------------------------------------------------------

export interface SquarespacePage {
  upcoming?: {
    id: string;
    title: string;
    startDate: number; // epoch ms
    fullUrl: string;
    body?: string | null;
    excerpt?: string | null;
    assetUrl?: string;
    categories?: string[];
  }[];
}

export function readSquarespace(page: SquarespacePage, pageUrl: string): RawEvent[] {
  if (!Array.isArray(page.upcoming)) throw new Error('Events page has no upcoming list');
  return page.upcoming.map((event) => ({
    id: event.id,
    title: event.title,
    // Squarespace stores stray milliseconds
    startDate: new Date(Math.floor(event.startDate / 60000) * 60000),
    url: new URL(event.fullUrl, pageUrl).href,
    description: event.body || event.excerpt || undefined,
    // Without a picture assetUrl is just a folder, ending in a slash
    imageUrl: event.assetUrl && !event.assetUrl.endsWith('/') ? event.assetUrl : undefined,
    labels: event.categories,
  }));
}

// ---------------------------------------------------------------------------
// JSON-LD
// ---------------------------------------------------------------------------

interface JsonLdOffer {
  url?: string;
  price?: string | number;
  lowPrice?: string | number;
}

interface JsonLdEvent {
  name: string;
  startDate: string;
  eventStatus?: string;
  url?: string;
  description?: string;
  image?: string | string[];
  offers?: JsonLdOffer | JsonLdOffer[];
}

export function readJsonLd(html: string): RawEvent[] {
  const nodes = findJsonLdEvents<JsonLdEvent>(html);
  const events = nodes.flatMap((node) => {
    const offer = Array.isArray(node.offers) ? node.offers[0] : node.offers;
    const url = node.url || offer?.url;
    if (!url) return [];
    const price = offer?.price ?? offer?.lowPrice;
    return {
      id: new URL(url).pathname.split('/').pop()!,
      title: node.name,
      startDate: new Date(node.startDate),
      cancelled: /cancelled|postponed/i.test(node.eventStatus ?? ''),
      url,
      description: node.description,
      imageUrl: Array.isArray(node.image) ? node.image[0] : node.image,
      price: price === undefined ? undefined : formatPrice(price),
    };
  });
  // These pages carry dozens all year, so none means the markup changed
  if (events.length === 0) throw new Error('No events in the page data');
  return events;
}

// ---------------------------------------------------------------------------
// Wine Down on Main
// ---------------------------------------------------------------------------

/**
 * Each show is a picture, then the act in an <h2>, "Thursday, December 24 – 4:30-6:30PM" in an
 * <h3>, and a bio in <p>s.
 */
export function readWineDown(html: string, now: Date): RawEvent[] {
  const body = html.replace(/<(script|style|noscript)\b[\s\S]*?<\/\1>/gi, '');
  const blocks = body.split(/(?=<h2\b)/i);
  const events: RawEvent[] = [];
  for (let i = 1; i < blocks.length; i++) {
    const title = cleanText(blocks[i].match(/<h2\b[^>]*>([\s\S]*?)<\/h2>/i)?.[1]);
    const when = cleanText(blocks[i].match(/<h3\b[^>]*>([\s\S]*?)<\/h3>/i)?.[1]);
    const date = when.match(new RegExp(`\\b(${MONTH_NAMES})\\s+(\\d{1,2})\\b(.*)`, 'i'));
    if (!title || !date) continue;

    const month = monthNumber(date[1]);
    const dayOfMonth = Number(date[2]);
    const day = isoDay(nearestYear(month, dayOfMonth, now), month, dayOfMonth);
    // "6PM", "4:30-6:30PM", "6-8 PM": afternoon or evening unless it says AM
    const clock = date[3].match(/(\d{1,2})(?::(\d{2}))?\s*(?:(am|pm)?\s*[-\u2013]\s*\d|pm)/i);
    const hour = clock && (Number(clock[1]) % 12) + (clock[3]?.toLowerCase() === 'am' ? 0 : 12);
    const time = clock ? `${String(hour).padStart(2, '0')}:${clock[2] ?? '00'}:00` : undefined;

    // The act's picture is the last one before its name, unless that belongs to the act above
    // (data-src when it loads lazily; src is then a placeholder that isn't a link)
    const pictures = [...blocks[i - 1].matchAll(/\s(?:data-)?src="(https:[^"]+)"/g)];
    const paragraphs = [...blocks[i].matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/gi)];
    events.push({
      // One act a night, so a change of act updates the night's row
      id: day,
      title,
      startDate: parseAsEastern(day, time),
      timeUnknown: !time,
      description: paragraphs.map((paragraph) => cleanText(paragraph[1])).join(' '),
      imageUrl: pictures.at(-1)?.[1],
    });
  }
  if (events.length === 0) throw new Error('No shows found on the page');
  return events;
}

// ---------------------------------------------------------------------------

// Reading each venue
// ---------------------------------------------------------------------------

async function fetchText(venue: VenueCalendar, url: string, init?: RequestInit): Promise<string> {
  const response = await fetchEventData(url, { cache: 'no-store', ...init }, undefined, venue.name);
  const body = await response.text();
  const page = new URL(url).pathname.replace(/\W+/g, '-').slice(0, 60);
  await debugSave(`venue-${venue.key}${page}.txt`, body);
  return body;
}

async function fetchJson<T>(venue: VenueCalendar, url: string): Promise<T> {
  return JSON.parse(await fetchText(venue, url, { headers: { Accept: 'application/json' } })) as T;
}

/**
 * Reads events' own pages, a few at a time. One page that fails costs only its event; when most
 * or more than a few do, the venue has failed.
 */
async function readPages<T>(
  venue: VenueCalendar,
  items: T[],
  urlOf: (item: T) => string,
  read: (html: string, item: T) => RawEvent[]
): Promise<RawEvent[]> {
  const events: RawEvent[] = [];
  let failed = 0;
  for (let i = 0; i < items.length; i += PAGES_AT_ONCE) {
    await Promise.all(
      items.slice(i, i + PAGES_AT_ONCE).map(async (item) => {
        try {
          events.push(...read(await fetchText(venue, urlOf(item)), item));
        } catch (error) {
          failed++;
          console.warn(`[VenueCalendars] ${venue.name}: skipped ${urlOf(item)}:`, error);
        }
      })
    );
    // Checked as it goes, so a site that has stopped answering can't hold up the whole job
    if (failed > Math.min(items.length / 2, PAGES_AT_ONCE)) {
      throw new Error(`${failed} of ${items.length} event pages failed`);
    }
  }
  if (failed > 0 && events.length === 0) throw new Error('No readable event pages');
  return events;
}

/** Follows a list's "next" links. */
async function readList<T>(
  venue: VenueCalendar,
  read: (html: string) => { items: T[]; next?: string }
): Promise<T[]> {
  const all: T[] = [];
  let url: string | undefined = venue.url;
  for (let page = 1; url && page <= MAX_LIST_PAGES; page++) {
    const { items, next } = read(await fetchText(venue, url));
    all.push(...items);
    url = next;
  }
  return all;
}

async function readTicketmaster(venue: VenueCalendar): Promise<RawEvent[]> {
  const events = await fetchTicketmasterEvents({
    venueId: venue.url,
    source: 'VENUE_CALENDAR',
    sourceIdPrefix: '',
    location: venue.address,
    zip: venue.zip,
    organizer: venue.name,
    defaultTime: '19:30:00',
    logLabel: venue.name,
    cleanTitle: (name, event) =>
      /^(?:cancelled|postponed)$/.test(event.dates?.status?.code ?? '') && !/^cancelled/i.test(name)
        ? `Cancelled: ${name}`
        : name,
  });
  // It logs an API error and returns nothing
  if (events.length === 0) throw new Error('No events from Ticketmaster');
  return events.map((event) => ({
    ...event,
    id: event.sourceId,
    price: event.price === 'Unknown' ? undefined : event.price,
  }));
}

async function readVenue(venue: VenueCalendar, now: Date, horizon: Date): Promise<RawEvent[]> {
  const today = getDateStringEastern(now);
  const lastDay = getDateStringEastern(horizon);

  switch (venue.format) {
    case 'tribe':
      return fetchTribe(venue, now, horizon);
    case 'squarespace':
      return readSquarespace(
        await fetchJson<SquarespacePage>(venue, `${venue.url}?format=json`),
        venue.url
      );
    case 'jsonld':
      return readJsonLd(await fetchText(venue, venue.url));
    case 'winedown':
      return readWineDown(await fetchText(venue, venue.url), now);
    case 'spothopper':
      return readSpotHopper(await fetchText(venue, venue.url), now);
    case 'wix':
      return readWix(await fetchText(venue, venue.url), venue.eventPages);
    case 'elfsight':
      return readElfsight(await fetchText(venue, venue.url), horizon);
    case 'devilsfoot':
      return readDevilsFoot(await fetchText(venue, venue.url), venue.url);
    case 'ticketmaster':
      return readTicketmaster(venue);

    case 'ical': {
      const occurrences = await expandCalendar(await fetchText(venue, venue.url), now, horizon, {
        includeCancelled: true,
      });
      return occurrences.map(({ entry, id, startDate }) => ({
        id,
        title: entry.summary ?? '',
        startDate,
        cancelled: entry.status === 'CANCELLED',
        // Little Jumbo's links end in the act and the date, which change with the lineup and
        // would leave the old row behind; its site needs only the number
        url: (typeof entry.url === 'string' ? entry.url : entry.url?.val)?.replace(
          /(littlejumbobar\.com\/events\/\d+)\/.*/,
          '$1'
        ),
        description: entry.description,
        imageUrl: typeof entry.attach === 'object' ? entry.attach.val : undefined,
        labels: [entry.location ?? ''],
      }));
    }

    case 'jsonldpages':
    case 'humanitix': {
      const html = await fetchText(venue, venue.url);
      const links = [...html.matchAll(/href="([^"?#]+)/g)]
        .map((link) => link[1])
        .filter((link) => link.startsWith(venue.eventPages!) && link !== venue.eventPages);
      // Both list past or weekly events too, so none means the page changed
      if (links.length === 0) throw new Error('No event links on the page');
      return readPages(
        venue,
        [...new Set(links)],
        (url) => url,
        (page, url) => readJsonLdPage(page, url, venue.format === 'humanitix')
      );
    }

    case 'arryved': {
      const list = readArryvedList(await fetchText(venue, venue.url));
      return readPages(
        venue,
        // Each address ends in the event's date, and one brewery lists a year of them
        list.filter(({ url }) => (url!.match(/(\d{4}-\d{2}-\d{2})\/$/)?.[1] ?? '') <= lastDay),
        (event) => event.url!,
        (page, event) => {
          const details = readArryvedPage(page, now);
          return details ? [{ ...event, ...details }] : [];
        }
      );
    }

    case 'southernappalachian':
      return readList(venue, (html) => {
        const { events, next } = readSouthernAppalachian(html);
        return { items: events, next };
      });

    case 'wortham': {
      const shows = await readList<WorthamShow>(venue, (html) => {
        const { shows: items, next } = readWorthamList(html);
        return { items, next };
      });
      return readPages(
        venue,
        shows.filter((show) => show.lastDay >= today && show.firstDay <= lastDay),
        (show) => show.url,
        readWorthamPage
      );
    }

    case 'localist': {
      const events: RawEvent[] = [];
      for (let page = 1, pages = 1; page <= Math.min(pages, MAX_LIST_PAGES); page++) {
        const data = await fetchJson<LocalistPage>(
          venue,
          `${venue.url}?days=${LOOKAHEAD_DAYS}&pp=100&page=${page}`
        );
        events.push(...readLocalist(data));
        pages = data.page?.total ?? 1;
      }
      return events;
    }

    case 'builder': {
      // Newest first, so the first hundred hold every date to come; weekly events separately,
      // since theirs is the date they began
      const [dated, weekly] = await Promise.all([
        fetchJson<BuilderPage>(venue, venue.url),
        fetchJson<BuilderPage>(venue, `${venue.url}&query.data.recurring=true`),
      ]);
      return [dated, weekly].flatMap((page) => readBuilder(page, venue.eventPages!, now, horizon));
    }

    case 'tunehatch': {
      const params = new URLSearchParams({
        limit: '300',
        offset: '0',
        venue_id: venue.url,
        published: 'true',
        starts_after: now.toISOString(),
      });
      return readTuneHatch(
        await fetchJson<TuneHatchPage>(venue, `https://tunehatch.com/api/v1/shows?${params}`)
      );
    }

    case 'turntable': {
      const params = new URLSearchParams({
        booking: 'true',
        pagination: 'false',
        start_date: today,
        end_date: lastDay,
      });
      const [home, page] = await Promise.all([
        fetchText(venue, venue.url),
        fetchJson<TurnTablePage>(venue, `${venue.url}/api/performance/?${params}`),
      ]);
      const timeZone = home.match(/"timezone":"([^"]+)"/)?.[1];
      if (!timeZone) throw new Error('No timezone on the ticket page');
      return readTurnTable(page, venue.url, timeZone);
    }

    case 'tickera': {
      // What its own events page sends to list everything
      const body = new URLSearchParams({
        action: 'tc_filter_events',
        tc_categories: '1',
        tc_column_number: '1',
        tc_show_excerpt: '1',
        tc_show_number_of_posts: '100',
        tc_pagination_number: '1',
        tc_show_default_featured_image: '1',
        tc_show_past_events: '',
        tc_order_events_by: 'asc',
        className: '',
      });
      return readTickera(await fetchText(venue, venue.url, { method: 'POST', body }));
    }
  }
}

/** The venue's public events between `now` and `horizon`, ready to store. */
export function toScrapedEvents(
  venue: VenueCalendar,
  raw: RawEvent[],
  now: Date,
  horizon: Date
): ScrapedEvent[] {
  const events = new Map<string, ScrapedEvent>();
  const startOfToday = parseAsEastern(getDateStringEastern(now), '00:00:00');
  for (const event of raw) {
    const ownTitle = cleanText(event.title);
    if (!ownTitle || NOT_AN_EVENT.test(ownTitle)) continue;
    let title = `${venue.titlePrefix ?? ''}${ownTitle}`;
    if (NEEDS_VENUE.test(ownTitle.replace(/\u2019/g, "'"))) {
      title = `${ownTitle.replace(/!$/, '')} at ${venue.name}`;
    }
    if ((event.cancelled || CANCELLED.test(ownTitle)) && !/^cancelled/i.test(ownTitle)) {
      title = `Cancelled: ${title}`;
    }
    // Tonight's show stays listed when only its date is known
    const from = event.timeUnknown ? startOfToday : now;
    if (!(event.startDate >= from && event.startDate <= horizon)) continue;
    const labels = [title, ...(event.labels ?? []).map(cleanText)];
    if (venue.only && !labels.some((label) => venue.only!.test(label))) continue;
    if (venue.except && labels.some((label) => venue.except!.test(label))) continue;

    const description = cleanText(event.description).slice(0, MAX_DESCRIPTION) || venue.about;
    // Trailside links entries to whatever was at hand (a product page shared by several dates, an
    // Apple Mail message), so a `page` wins over them
    const url = (!venue.page && event.url) || `${venue.page ?? venue.url}#${event.id}`;
    const ownLocation = venue.useEventLocation && cleanText(event.location);
    // One row per URL: a page listing an event twice keeps the first
    if (events.has(url)) continue;
    events.set(url, {
      sourceId: `${venue.key}-${event.id}`,
      source: 'VENUE_CALENDAR',
      title,
      description,
      startDate: event.startDate,
      timeUnknown: event.timeUnknown ?? false,
      location: ownLocation ? `${ownLocation}, NC` : `${venue.name}, ${venue.address}`,
      zip: venue.zip,
      organizer: venue.name,
      // Only a price the description states outright. A guess ("Ticketed", or a bingo night's $100
      // prizes) would keep dedup from taking the real one off another source's copy.
      price: event.price ?? tryExtractPrice(description, 'Unknown', undefined, 'high'),
      url,
      imageUrl: event.imageUrl,
    });
  }
  return [...events.values()].sort((a, b) => a.startDate.getTime() - b.startDate.getTime());
}

/** Throws when the calendar can't be read, so the scrape job records that venue as failed. */
export async function scrapeVenueCalendar(venue: VenueCalendar): Promise<ScrapedEvent[]> {
  const now = new Date();
  const horizon = new Date(now.getTime() + LOOKAHEAD_DAYS * 86400000);
  const raw = await readVenue(venue, now, horizon);
  if (raw.length > 0 && raw.every((event) => isNaN(event.startDate.getTime()))) {
    throw new Error('No event has a readable date');
  }
  const events = toScrapedEvents(venue, raw, now, horizon);
  console.log(`[VenueCalendars] ${venue.name}: ${events.length} events`);
  return events;
}
