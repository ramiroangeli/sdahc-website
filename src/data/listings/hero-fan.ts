import { STATUS_LABEL, type PublicListing } from './schema';
import { streetLine } from './address';

/*
  What the hero card fan (/opportunities) shows for a listing. Everything comes from PublicListing, so no private data can reach it.

  A card names the listing's PUBLIC place, taken from the approved snapshot and nowhere else:
    - `address` (street name, suburb, state: never a house or unit number): street line, then the suburb line. Exactly as before.
    - `location` (a region or suburb with no street, for example "Greater Darwin NT"): its `label` is shown as approved, on one line, with the state in the pill.
  A listing with neither (a portfolio, which has no single place) is not shown. The CRM address is never an input here and is never a fallback.
  Selection and order are unchanged: featured first, then the catalogue order, at most five.
*/
export const heroEligible = (l: PublicListing): boolean => !!(l.address || l.location);

export const heroListings = (listings: PublicListing[], max = 5): PublicListing[] =>
  [...listings].filter(heroEligible).sort((a, b) => Number(b.featured) - Number(a.featured)).slice(0, max);

export interface HeroCardView { primary: string; secondary: string | null; state: string; name: string; ariaLabel: string }

export const heroCardView = (l: PublicListing): HeroCardView => {
  const status = STATUS_LABEL[l.commercialStatus];
  if (l.address) {
    const primary = streetLine(l.address);
    return { primary, secondary: l.address.suburb, state: l.address.state, name: `${primary}, ${l.address.suburb}`, ariaLabel: `${primary}, ${l.address.suburb} ${l.address.state}. ${status}. View property.` };
  }
  const loc = l.location!;
  return { primary: loc.label, secondary: null, state: loc.state, name: loc.label, ariaLabel: `${loc.label}. ${status}. View property.` };
};
