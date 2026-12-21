import { Facebook, Instagram } from 'lucide-react';
import type { FoodTruck } from '@/lib/food-trucks/types';

export const hasLinks = (truck: FoodTruck) =>
  !!(
    truck.menuUrl ||
    truck.orderUrl ||
    truck.websiteUrl ||
    truck.instagramUrl ||
    truck.facebookUrl
  );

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
  if (!hasLinks(truck)) return null;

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
                className="inline-flex min-h-9 items-center truck-link"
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
                className="truck-social"
              >
                <Icon size={18} aria-hidden="true" />
              </a>
            </li>
          )
      )}
    </ul>
  );
}
