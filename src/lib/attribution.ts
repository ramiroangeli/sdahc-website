/*
  First-identifiable-origin attribution for enquiries. Shared by the browser (capture) and the API handlers (validation).

  Captured, and nothing else: utm_source, utm_medium, utm_campaign, utm_content, the landing PATH (no query string,
  no hash) and the referring HOSTNAME (never a full URL). Every value is validated and length-limited on both sides;
  anything that does not pass becomes "unknown". The data travels only inside the enquiry POST to our own API and
  into the enquiry email. It is never sent to analytics and never stored anywhere else.

  This file has no imports so it runs in the browser bundle, in the API routes and in plain node tests.
*/

export const UNKNOWN = 'unknown';
export const FIELD_PREFIX = 'attr_';
export const STORAGE_KEY = 'sdahc_attr_v1';

export interface Attribution {
  source: string;
  medium: string;
  campaign: string;
  content: string;
  /** Path of the first page of the session, e.g. /research/sda-provider-report-2026/. No query, no hash. */
  landing: string;
  /** Hostname of the external site that sent the visitor, or "unknown" (direct, hidden or internal). */
  referrer: string;
}

export const EMPTY: Attribution = { source: UNKNOWN, medium: UNKNOWN, campaign: UNKNOWN, content: UNKNOWN, landing: UNKNOWN, referrer: UNKNOWN };

// Own hostnames are never a "referrer": navigating between our pages must not replace the real origin.
export const isOwnHost = (host: string) => host === 'sdahomechoices.com.au' || host.endsWith('.sdahomechoices.com.au');

const UTM_RE = /^[A-Za-z0-9._~+-]{1,100}$/;
export const cleanUtm = (v: unknown): string => {
  if (typeof v !== 'string') return UNKNOWN;
  const t = v.trim();
  return UTM_RE.test(t) ? t : UNKNOWN;
};

const PATH_RE = /^\/[A-Za-z0-9/_.~-]{0,199}$/;
export const cleanPath = (v: unknown): string => {
  if (typeof v !== 'string') return UNKNOWN;
  const t = v.split(/[?#]/)[0].trim();
  return PATH_RE.test(t) ? t : UNKNOWN;
};

const HOST_RE = /^[a-z0-9]([a-z0-9.-]{0,98}[a-z0-9])?$/;
// Not an external origin: local hosts, IP addresses and Vercel preview deployments.
const notExternal = (h: string) => h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local') || h.endsWith('.vercel.app') || /^\d{1,3}(\.\d{1,3}){3}$/.test(h);
export const cleanHost = (v: unknown): string => {
  if (typeof v !== 'string') return UNKNOWN;
  const t = v.trim().toLowerCase();
  return HOST_RE.test(t) && t.includes('.') && !isOwnHost(t) && !notExternal(t) ? t : UNKNOWN;
};

export const sanitize = (a: Partial<Record<keyof Attribution, unknown>> | null | undefined): Attribution => ({
  source: cleanUtm(a?.source),
  medium: cleanUtm(a?.medium),
  campaign: cleanUtm(a?.campaign),
  content: cleanUtm(a?.content),
  landing: cleanPath(a?.landing),
  referrer: cleanHost(a?.referrer),
});

/** Build attribution from a page URL and document.referrer (both strings; never throws). */
export const fromLocation = (href: string, referrer: string): Attribution => {
  try {
    const u = new URL(href);
    const q = u.searchParams;
    let ref: string = UNKNOWN;
    try {
      const rh = referrer ? new URL(referrer).hostname : '';
      // a referrer on the page's own host (including a preview or local host) is internal navigation, not an origin
      ref = rh && rh !== u.hostname ? cleanHost(rh) : UNKNOWN;
    } catch { /* malformed referrer */ }
    return sanitize({ source: q.get('utm_source'), medium: q.get('utm_medium'), campaign: q.get('utm_campaign'), content: q.get('utm_content'), landing: u.pathname, referrer: ref });
  } catch {
    return { ...EMPTY };
  }
};

/** True when there is any real signal worth keeping as the session's origin. */
export const hasSignal = (a: Attribution) => a.source !== UNKNOWN || a.medium !== UNKNOWN || a.campaign !== UNKNOWN || a.content !== UNKNOWN || a.referrer !== UNKNOWN;

/**
  Which attribution the session keeps: the FIRST IDENTIFIABLE one, not simply the first visit.
  - nothing stored yet: keep what this arrival shows (even if it is a direct visit);
  - stored one already has a valid UTM or an external referrer: keep it, whatever arrives later;
  - stored one is unknown and this arrival carries a valid UTM or external referrer: replace it with this arrival as a whole,
    so campaign, entry path and referrer always come from the same arrival (never a new campaign with an old path);
  - otherwise keep the stored one (internal navigation and direct entries never create or replace an origin).
*/
export const chooseAttribution = (stored: Attribution | null, arrival: Attribution): { value: Attribution; persist: boolean } => {
  if (!stored) return { value: arrival, persist: true };
  if (hasSignal(stored)) return { value: stored, persist: false };
  if (hasSignal(arrival)) return { value: arrival, persist: true };
  return { value: stored, persist: false };
};

/** Form fields the browser adds to an enquiry POST. */
export const toFields = (a: Attribution): Record<string, string> => ({
  [`${FIELD_PREFIX}source`]: a.source, [`${FIELD_PREFIX}medium`]: a.medium, [`${FIELD_PREFIX}campaign`]: a.campaign,
  [`${FIELD_PREFIX}content`]: a.content, [`${FIELD_PREFIX}landing`]: a.landing, [`${FIELD_PREFIX}referrer`]: a.referrer,
});

/** Server side: read and re-validate the fields from the submitted form. Missing or invalid values are "unknown". */
export const fromFormData = (data: { get(k: string): unknown }): Attribution =>
  sanitize({
    source: data.get(`${FIELD_PREFIX}source`), medium: data.get(`${FIELD_PREFIX}medium`), campaign: data.get(`${FIELD_PREFIX}campaign`),
    content: data.get(`${FIELD_PREFIX}content`), landing: data.get(`${FIELD_PREFIX}landing`), referrer: data.get(`${FIELD_PREFIX}referrer`),
  });

/** Field names the generic email dump must skip, because the validated block replaces them. */
export const isAttributionField = (k: string) => k.startsWith(FIELD_PREFIX);

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

/** HTML rows for the enquiry email. Values are already validated; they are escaped as well. */
export const attributionHtml = (a: Attribution): string => {
  const known = hasSignal(a);
  const rows: [string, string][] = [
    ['origin', known ? (a.source !== UNKNOWN ? `${a.source} / ${a.medium}` : a.referrer !== UNKNOWN ? `referral from ${a.referrer}` : UNKNOWN) : 'unknown (direct visit or not recorded)'],
    ['utm_source', a.source], ['utm_medium', a.medium], ['utm_campaign', a.campaign], ['utm_content', a.content],
    ['referring site', a.referrer], ['landing page', a.landing],
  ];
  return `<h3>Where this enquiry came from</h3>${rows.map(([k, v]) => `<p><strong>${esc(k)}:</strong> ${esc(v)}</p>`).join('')}`;
};
