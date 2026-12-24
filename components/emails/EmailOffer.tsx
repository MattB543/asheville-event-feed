'use client';

import { createContext, useContext, type ReactNode } from 'react';

/** Which email sign-ups this deployment offers (emailOffer in lib/config/env.ts). */
export interface EmailOffer {
  alerts: boolean;
  thursday: boolean;
}

const Offer = createContext<EmailOffer>({ alerts: false, thursday: false });

/** Filled by the root layout, which reads the environment on the server. */
export function EmailOfferProvider({
  offer,
  children,
}: {
  offer: EmailOffer;
  children: ReactNode;
}) {
  return <Offer.Provider value={offer}>{children}</Offer.Provider>;
}

export const useEmailOffer = () => useContext(Offer);
