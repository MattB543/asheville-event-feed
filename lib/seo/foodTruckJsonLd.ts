import type { DayPlan } from '@/components/food-trucks/dayPlan';
import { CUISINES } from '@/components/food-trucks/food';
import type { FoodTruck } from '@/lib/food-trucks/types';
import { buildBreadcrumbs } from './groupSeo';

/** A truck as Google reads it: its own pages as sameAs, and where it is that day */
function truckItem(truck: FoodTruck, place: { name: string; address: string | null } | null) {
  const links = [truck.websiteUrl, truck.instagramUrl, truck.facebookUrl].filter(Boolean);
  return {
    '@type': 'FoodEstablishment',
    name: truck.name,
    servesCuisine: CUISINES[truck.category].label,
    ...(truck.serves && { description: truck.serves }),
    ...(links.length > 0 && { sameAs: links }),
    ...(truck.phone && { telephone: `+1-${truck.phone}` }),
    ...(place && {
      location: {
        '@type': 'Place',
        name: place.name,
        ...(place.address && { address: place.address }),
      },
    }),
  };
}

/** The page, its breadcrumbs and the trucks out today, each once */
export function buildFoodTrucksJsonLd(
  plan: DayPlan,
  trucks: FoodTruck[],
  pageUrl: string,
  siteUrl: string
) {
  const byKey = new Map(trucks.map((truck) => [truck.key, truck]));
  const out = new Map<string, ReturnType<typeof truckItem>>();
  for (const { place, stops } of plan.places) {
    for (const stop of stops) {
      const truck = stop.truckKey && byKey.get(stop.truckKey);
      if (truck && !out.has(truck.key)) out.set(truck.key, truckItem(truck, place));
    }
  }
  if (!plan.holiday) {
    for (const { truck, spot } of plan.spots) {
      if (!out.has(truck.key)) out.set(truck.key, truckItem(truck, spot));
    }
  }
  return {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'CollectionPage',
        '@id': pageUrl,
        url: pageUrl,
        name: 'Asheville food trucks',
        breadcrumb: buildBreadcrumbs(siteUrl, [{ name: 'Food trucks', path: '/food-trucks' }]),
        mainEntity: {
          '@type': 'ItemList',
          name: 'Food trucks out today',
          itemListElement: [...out.values()].map((item, index) => ({
            '@type': 'ListItem',
            position: index + 1,
            item,
          })),
        },
      },
    ],
  };
}
