/**
 * Food truck logos the weekly check found, for the admins to approve or reject.
 */

import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import Header from '@/components/Header';
import AdminNav from '@/components/admin/AdminNav';
import LogoReview from '@/components/food-trucks/admin/LogoReview';
import { createClient } from '@/lib/supabase/server';
import { isAdmin } from '@/lib/utils/admin';
import { listLogosForReview, logoUrl } from '@/lib/db/queries/foodTruckLogos';
import { truckPicture } from '@/components/food-trucks/food';
import { FOOD_TRUCKS } from '@/lib/food-trucks/directory';

export const metadata: Metadata = {
  title: 'Food truck logos',
  robots: { index: false, follow: false },
};

// A review has to show on the very next request
export const dynamic = 'force-dynamic';

export default async function AdminFoodTruckLogosPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!isAdmin(user?.id)) redirect('/');

  const trucks = new Map(FOOD_TRUCKS.map((truck) => [truck.key, truck]));
  const rows = await listLogosForReview();
  const live = new Map(
    rows.filter((row) => row.status === 'approved').map((row) => [row.truckKey, row])
  );
  const logos = rows
    .flatMap(({ id, truckKey, status, source, bg }) => {
      const truck = trucks.get(truckKey);
      if (!truck) return [];
      const now = status === 'pending' ? live.get(truckKey) : undefined;
      return [
        {
          id,
          name: truck.name,
          live: status === 'approved',
          url: logoUrl(id),
          bg,
          // What approving would replace: the live logo, or the emoji the truck shows without one
          current: now
            ? { url: logoUrl(now.id), bg: now.bg, logo: true }
            : (({ src, bg }) => ({ url: src, bg, logo: false }))(
                truckPicture(truck, truck.category, {})
              ),
          // Where to see it in its own place
          page:
            source === 'facebook'
              ? truck.facebookUrl
              : source === 'instagram'
                ? truck.instagramUrl
                : truck.websiteUrl,
          site:
            source === 'facebook'
              ? 'Facebook'
              : source === 'instagram'
                ? 'Instagram'
                : 'its website',
        },
      ];
    })
    .sort((a, b) => a.name.localeCompare(b.name, 'en'));

  return (
    <main className="min-h-screen flex flex-col bg-gray-50 dark:bg-gray-950">
      <Header />

      <div className="flex-grow w-full max-w-4xl mx-auto px-3 sm:px-6 lg:px-8 py-6 sm:py-8">
        <AdminNav current="/admin/food-truck-logos" />
        <p className="text-sm text-gray-600 dark:text-gray-400">
          Each Monday the site looks for trucks&apos; new or changed logos on Facebook, Instagram
          and their websites. A logo shows on the food trucks page once approved; until then the
          truck shows an emoji of its food.
        </p>
        <LogoReview logos={logos} />
      </div>
    </main>
  );
}
