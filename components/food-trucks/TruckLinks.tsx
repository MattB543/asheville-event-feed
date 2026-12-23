import {
  BookOpen,
  Facebook,
  Globe,
  Instagram,
  Phone,
  ShoppingBag,
  type LucideIcon,
} from 'lucide-react';
import type { FoodTruck } from '@/lib/food-trucks/types';

export const hasLinks = (truck: FoodTruck) =>
  !!(
    truck.menuUrl ||
    truck.orderUrl ||
    truck.phone ||
    truck.websiteUrl ||
    truck.instagramUrl ||
    truck.facebookUrl
  );

const BUTTON =
  'inline-flex h-9 items-center justify-center rounded-full border border-gray-300 text-sm font-semibold text-gray-800 hover:border-gray-400 hover:bg-gray-50 dark:border-gray-500 dark:text-gray-200 dark:hover:bg-gray-800';

/**
 * A truck's links, whichever it has. `buttons`: menu, order, website and call, for the popup's row.
 * `social`: Instagram and Facebook as round icons, beside the popup's title. `icons`: website,
 * Instagram and Facebook as small icons, for the list of trucks.
 */
export default function TruckLinks({
  truck,
  show,
}: {
  truck: FoodTruck;
  show: 'buttons' | 'social' | 'icons';
}) {
  const iconsOnly = show === 'icons';
  const website = truck.websiteUrl ?? truck.menuUrl;
  // One link that is both the menu and the ordering page is one button
  const ordersFromMenu = !!truck.menuUrl && truck.menuUrl === truck.orderUrl;
  const text: { label: string; href: string | null; Icon: LucideIcon }[] =
    show !== 'buttons'
      ? []
      : [
          { label: ordersFromMenu ? 'Menu & order' : 'Menu', href: truck.menuUrl, Icon: BookOpen },
          { label: 'Order', href: ordersFromMenu ? null : truck.orderUrl, Icon: ShoppingBag },
          {
            label: 'Website',
            href: truck.websiteUrl === truck.menuUrl ? null : truck.websiteUrl,
            Icon: Globe,
          },
          {
            label: 'Call',
            href: truck.phone ? `tel:+1${truck.phone.replace(/\D/g, '')}` : null,
            Icon: Phone,
          },
        ];
  const icons = (
    show === 'buttons'
      ? []
      : [
          ...(iconsOnly ? [{ label: 'its website', href: website, Icon: Globe }] : []),
          { label: 'Instagram', href: truck.instagramUrl, Icon: Instagram },
          { label: 'Facebook', href: truck.facebookUrl, Icon: Facebook },
        ]
  ).filter((icon) => icon.href);
  if (!hasLinks(truck)) return null;

  return (
    <ul className={show === 'buttons' ? 'contents' : `flex ${iconsOnly ? '' : 'gap-1.5'}`}>
      {text.map(
        ({ label, href, Icon }) =>
          href && (
            <li key={label}>
              <a
                href={href}
                // A phone number opens the phone app, not a tab
                {...(href.startsWith('tel:')
                  ? {}
                  : { target: '_blank', rel: 'noopener noreferrer' })}
                className={`${BUTTON} gap-1.5 px-3.5`}
              >
                <Icon size={16} aria-hidden="true" />
                {label}
                <span className="sr-only"> for {truck.name}</span>
              </a>
            </li>
          )
      )}
      {icons.map(({ label, href, Icon }) => (
        <li key={label}>
          <a
            href={href!}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={`${truck.name} on ${label}`}
            className={iconsOnly ? 'truck-social' : `${BUTTON} w-9`}
          >
            <Icon size={iconsOnly ? 17 : 18} aria-hidden="true" />
          </a>
        </li>
      ))}
    </ul>
  );
}
