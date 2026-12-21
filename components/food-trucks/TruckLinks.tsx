import { Facebook, Instagram } from 'lucide-react';
import type { FoodTruck } from '@/lib/food-trucks/types';

export const LINK_CLASS =
  'font-medium text-brand-700 dark:text-brand-300 underline decoration-brand-600/30 dark:decoration-brand-300/40 underline-offset-2 hover:decoration-current rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500';

/** Menu, order, website, Instagram and Facebook, whichever the truck has */
export default function TruckLinks({ truck }: { truck: FoodTruck }) {
  const text = [
    { label: 'Menu', href: truck.menuUrl },
    { label: 'Order', href: truck.orderUrl },
    { label: 'Website', href: truck.websiteUrl === truck.menuUrl ? null : truck.websiteUrl },
  ];
  const icons = [
    { label: 'Instagram', href: truck.instagramUrl, Icon: Instagram },
    { label: 'Facebook', href: truck.facebookUrl, Icon: Facebook },
  ];
  if (![...text, ...icons].some(({ href }) => href)) return null;

  return (
    <ul className="flex flex-wrap items-center gap-x-3 text-sm">
      {text.map(
        ({ label, href }) =>
          href && (
            <li key={label}>
              <a
                href={href}
                target="_blank"
                rel="noopener noreferrer"
                className={`inline-flex min-h-9 items-center ${LINK_CLASS}`}
              >
                {label}
                <span className="sr-only"> for {truck.name}</span>
              </a>
            </li>
          )
      )}
      {icons.map(
        ({ label, href, Icon }) =>
          href && (
            <li key={label} className="-mx-1.5">
              <a
                href={href}
                target="_blank"
                rel="noopener noreferrer"
                aria-label={`${truck.name} on ${label}`}
                title={label}
                className="flex size-9 items-center justify-center rounded text-gray-600 hover:text-brand-700 dark:text-gray-400 dark:hover:text-brand-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
              >
                <Icon size={18} aria-hidden="true" />
              </a>
            </li>
          )
      )}
    </ul>
  );
}
