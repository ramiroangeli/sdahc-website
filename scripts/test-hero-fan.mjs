// Hero card fan: a featured, published listing with a public REGIONAL location (no street) is shown, as approved; the CRM address never is; the existing rules are unchanged.
// All examples are synthetic fixtures; nothing here reads or writes a real listing.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadTs, repoRoot } from './lib/bundle-ts.mjs';

export default async function run({ t, section }) {
  const L = await loadTs();
  const H = await loadTs('src/data/listings/hero-fan.ts');
  const now = new Date();
  const CRM_ADDRESS = '21 Whipray Circuit, Berrimah NT 0832';
  const ctx = { allowDemo: true };
  const regional = (id, over = {}, label = 'Greater Darwin NT', slug = 'hero-regional-darwin') => {
    const record = { ...structuredClone(L.FIXTURE_RECORDS[0]), id, featured: true, webStatus: 'published', internal: { address: CRM_ADDRESS }, ...over };
    const snap = structuredClone(L.FIXTURE_SNAPSHOTS[0]);
    snap.listingId = id; snap.content.slug = slug; delete snap.content.address; snap.content.location = { label, state: 'NT' };
    snap.contentHash = L.contentHash(snap.content);
    return { record, snap };
  };
  const build = (pairs, extra = {}) => L.buildPublicListings({ records: pairs.map((p) => p.record), snapshots: pairs.map((p) => p.snap), now, ctx, ...extra });
  const streetOnly = L.FIXTURE_RECORDS.map((r) => ({ record: r, snap: L.FIXTURE_SNAPSHOTS.find((s) => s.listingId === r.id) }));

  section('hero fan: regional locations');
  const reg = regional('fx_reg');
  const withReg = build([...streetOnly, reg]);
  const shown = H.heroListings(withReg);
  const card = shown.find((l) => l.id === 'fx_reg');
  t('a featured, published listing with a public regional location and no street address appears in the hero', !!card && !card.address && card.location?.label === 'Greater Darwin NT');
  const v = card ? H.heroCardView(card) : null;
  t('its public location is shown exactly as approved (label on the card, state in the pill, nothing derived)', v?.primary === 'Greater Darwin NT' && v?.secondary === null && v?.state === 'NT' && v?.name === 'Greater Darwin NT' && /^Greater Darwin NT\. /.test(v?.ariaLabel ?? ''), JSON.stringify(v));
  const b = build([regional('fx_b', {}, 'Berrimah NT', 'hero-berrimah')]); t('a suburb label works the same: "Berrimah NT"', H.heroCardView(H.heroListings(b)[0]).primary === 'Berrimah NT');
  const out = JSON.stringify({ shown, views: shown.map(H.heroCardView) });
  t('the private CRM address never reaches what the hero renders (no street, no number, no postcode)', !out.includes('Whipray') && !out.includes('0832') && !out.includes(CRM_ADDRESS));
  const fan = readFileSync(join(repoRoot, 'src/components/HeroCardFan.astro'), 'utf8'); const home = readFileSync(join(repoRoot, 'src/pages/index.astro'), 'utf8');
  t('the component reads only the public listing (no internal record, no CRM field) and the home page loads no listing data', !/\binternal\b|record|crm/i.test(fan.slice(0, fan.indexOf('<script>')).replace(/\/\*[\s\S]*?\*\//, '')) && !/getPublicListings|listings\//.test(home));
  t('the card uses the one helper for selection and text, so regional and street cards cannot drift', /heroListings\(listings\)/.test(fan) && /heroCardView\(l\)/.test(fan) && !/address!/.test(fan));

  section('hero fan: still excluded');
  const noPlace = { ...withReg[0] }; delete noPlace.address; delete noPlace.location;
  t('a listing with no public place (a portfolio, or neither field) is excluded', H.heroListings([noPlace]).length === 0 && !H.heroEligible(noPlace));
  const draft = regional('fx_draft', { webStatus: 'not_published' }, 'Greater Darwin NT', 'hero-draft'); const approved = regional('fx_appr', { webStatus: 'not_published' }, 'Greater Darwin NT', 'hero-approved');
  t('listings with Web Status not published are excluded', !build([draft, approved]).some((l) => l.id === 'fx_draft' || l.id === 'fx_appr'));
  const wd = regional('fx_wd', {}, 'Greater Darwin NT', 'hero-withdrawn');
  t('a withdrawn listing is excluded', build([wd], { withdrawn: new Set(['fx_wd']) }).length === 0);
  const sold = regional('fx_sold', { webStatus: 'withdrawn' }, 'Greater Darwin NT', 'hero-sold'); t('a listing whose Web Status is withdrawn is excluded', build([sold]).length === 0);

  section('hero fan: street addresses behave as before');
  const old = (ls) => [...ls].filter((l) => !!l.address).sort((a, b2) => Number(b2.featured) - Number(a.featured)).slice(0, 5);
  const fx = build(streetOnly);
  t('with street-only listings the selection and the order are identical to the previous rule', JSON.stringify(H.heroListings(fx).map((l) => l.id)) === JSON.stringify(old(fx).map((l) => l.id)) && fx.length > 0);
  const sv = H.heroCardView(fx[0]);
  t('a street card keeps its text: street, suburb, state pill and the same label', sv.primary === fx[0].address.street && sv.secondary === fx[0].address.suburb && sv.state === fx[0].address.state && sv.name === `${fx[0].address.street}, ${fx[0].address.suburb}` && sv.ariaLabel === `${fx[0].address.street}, ${fx[0].address.suburb} ${fx[0].address.state}. ${L.STATUS_LABEL[fx[0].commercialStatus]}. View property.`);
  t('featured regional and street listings mix: featured first, at most five, order otherwise unchanged', (() => { const m = H.heroListings(withReg); return m.length <= 5 && m.every((l, i) => i === 0 || Number(m[i - 1].featured) >= Number(l.featured)); })());
}
