#!/usr/bin/env node
/*
  Attribution through the four real enquiry handlers (contact, off-market, listing enquiry, report request),
  with NO network, NO email and NO credentials.

    npm run test:enquiry-attribution

  Isolation: each handler is bundled with esbuild and `resend` replaced by a recording simulator, and
  `import.meta.env` values are compiled in as obvious fakes, so no .env file is read and the real key is never
  loaded. Any attempt to open a socket or call fetch fails the run. A success test passes only when the
  simulator received exactly the expected request; a handler that says ok without reaching it fails.
  A simulated provider failure must be reported as a failure (never a success, never a conversion).
*/
import { build } from 'esbuild';
import net from 'node:net';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { repoRoot } from './lib/bundle-ts.mjs';

let failed = 0, passed = 0;
const t = (name, ok, detail = '') => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${!ok && detail ? `\n       ${detail}` : ''}`); ok ? passed++ : failed++; };

// ---- hard block on outbound connections
let outbound = 0;
net.Socket.prototype.connect = function () { outbound++; throw new Error('outbound connection blocked by test'); };
globalThis.fetch = async () => { outbound++; throw new Error('outbound fetch blocked by test'); };

// ---- simulators
globalThis.__sent = []; globalThis.__mode = 'ok';
const resendStub = {
  name: 'stub-resend',
  setup(b) {
    b.onResolve({ filter: /^resend$/ }, () => ({ path: 'resend', namespace: 'stub' }));
    b.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({
      loader: 'js',
      contents: `export class Resend { constructor(k){ this.k = k; (globalThis.__keys ||= []).push(k); } get emails(){ return { send: async (m) => { (globalThis.__sent ||= []).push(m); return globalThis.__mode === 'fail' ? { data: null, error: { message: 'simulated provider failure' } } : { data: { id: 'stub' }, error: null }; } }; } }`,
    }));
  },
};
// the real listings loader uses import.meta.glob (a Vite feature); one fake published listing stands in for it
const listingsStub = {
  name: 'stub-listings',
  setup(b) {
    b.onResolve({ filter: /data\/listings$/ }, () => ({ path: 'listings', namespace: 'stub-l' }));
    b.onLoad({ filter: /.*/, namespace: 'stub-l' }, () => ({ loader: 'js', contents: `export const getPublicListings = () => [{ id: 'test-listing-1', title: 'Test Listing', commercialStatus: 'available' }];` }));
  },
};

const dir = mkdtempSync(join(tmpdir(), 'sdahc-attr-'));
const load = async (file) => {
  const outfile = join(dir, file.replace(/\W+/g, '_') + '.mjs');
  await build({
    entryPoints: [resolve(repoRoot, file)], bundle: true, platform: 'node', format: 'esm', outfile, logLevel: 'error',
    define: { 'import.meta.env.RESEND_API_KEY': '"stub-key-not-real"', 'import.meta.env.DEV': 'false', 'import.meta.env.LISTINGS_ENQUIRY_MODE': '"email"', 'import.meta.env.LISTINGS_ENQUIRY_TEST_TO': 'undefined', 'import.meta.env.LISTINGS_LOCAL_PREVIEW': 'undefined' },
    plugins: [resendStub, listingsStub],
  });
  return (await import(pathToFileURL(outfile).href)).POST;
};

const POSTS = {
  contact: await load('src/pages/api/contact.ts'),
  offmarket: await load('src/pages/api/opportunities.ts'),
  report: await load('src/pages/api/report.ts'),
  listing: await load('src/pages/api/listing-enquiry.ts'),
};

let ipN = 0;
const call = async (which, fields, { origin = 'https://sdahomechoices.com.au', mode = 'ok' } = {}) => {
  globalThis.__sent = []; globalThis.__mode = mode;
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.append(k, v);
  const res = await POSTS[which]({ request: new Request('https://sdahomechoices.com.au/api/x/', { method: 'POST', body: fd, headers: origin ? { origin } : {} }), clientAddress: `10.0.0.${++ipN}` });
  let body = {}; try { body = await res.json(); } catch {}
  return { status: res.status, body, sent: globalThis.__sent.length, mail: globalThis.__sent[0] };
};

// obviously fake and unroutable
const base = {
  contact: { name: 'Test Only', email: 'test-only@example.invalid', phone: '0400000000', message: 'automated test, nothing is sent', company: '' },
  offmarket: { enquiryType: 'Buyer', name: 'Test Only', email: 'test-only@example.invalid', phone: '0400000000', message: 'automated test, nothing is sent', company: '' },
  report: { report: 'providers', first_name: 'Test', last_name: 'Only', email: 'test-only@example.invalid', phone: '0400000000', role: 'Other', state: 'NSW', comments: 'automated test', company: '' },
  listing: { listing_id: 'test-listing-1', name: 'Test Only', email: 'test-only@example.invalid', phone: '', message: 'automated test, nothing is sent', consent: 'yes', company: '', ts: String(Date.now() - 10000) },
};
const good = { attr_source: 'linkedin', attr_medium: 'social', attr_campaign: 'provider_report_2026', attr_content: 'post1', attr_landing: '/research/sda-provider-report-2026/', attr_referrer: 'www.linkedin.com' };
const hostile = { attr_source: '<script>alert(1)</script>', attr_medium: 'a b', attr_campaign: 'x'.repeat(300), attr_content: 'john@example.com', attr_landing: 'https://evil.test/?token=SECRET', attr_referrer: 'evil.test/path?x=1', attr_extra: 'arbitrary parameter' };

for (const which of Object.keys(base)) {
  const fresh = () => ({ ...base[which], ...(which === 'listing' ? { ts: String(Date.now() - 10000) } : {}) });
  const uniq = (n) => ({ ...fresh(), email: `test-only-${which}-${n}@example.invalid` });

  { const r = await call(which, { ...uniq(1), ...good });
    t(`${which}: accepted request reaches the provider simulator exactly once`, r.status === 200 && r.body.ok === true && r.sent === 1, JSON.stringify({ s: r.status, sent: r.sent }));
    const h = r.mail?.html ?? '';
    t(`${which}: email carries the validated origin block`, /Where this enquiry came from/.test(h) && /origin:<\/strong> linkedin \/ social/.test(h) && /utm_campaign:<\/strong> provider_report_2026/.test(h) && /utm_content:<\/strong> post1/.test(h) && /referring site:<\/strong> www\.linkedin\.com/.test(h) && /landing page:<\/strong> \/research\/sda-provider-report-2026\//.test(h), h.slice(-600));
    t(`${which}: raw attr_ fields are not dumped into the email`, !/attr_/.test(h)); }

  { const r = await call(which, { ...uniq(2), ...hostile });
    const h = r.mail?.html ?? '';
    t(`${which}: hostile attribution is accepted as unknown, never echoed`, r.status === 200 && r.sent === 1 && !/script|evil|SECRET|john@|arbitrary|xxxx/.test(h) && /utm_source:<\/strong> unknown/.test(h) && /landing page:<\/strong> unknown/.test(h) && /referring site:<\/strong> unknown/.test(h), h.slice(-500)); }

  { const r = await call(which, uniq(3));
    const h = r.mail?.html ?? '';
    t(`${which}: no attribution says unknown (direct visit or not recorded), nothing invented`, r.status === 200 && r.sent === 1 && /unknown \(direct visit or not recorded\)/.test(h)); }

  { const r = await call(which, { ...uniq(4), email: 'not-an-email', ...good });
    t(`${which}: a rejected (invalid) submission sends nothing and is not ok`, r.status === 400 && r.body.ok !== true && r.sent === 0, JSON.stringify({ s: r.status, sent: r.sent })); }

  { const r = await call(which, { ...uniq(5), ...good }, { origin: 'https://evil.example' });
    t(`${which}: foreign origin is refused (403), nothing sent`, r.status === 403 && r.sent === 0); }

  { const r = await call(which, { ...uniq(6), ...good, company: 'bot' });
    t(`${which}: honeypot gets a silent ok with NO email (so it can never be a lead)`, r.sent === 0 && (r.status === 200 || r.status === 204)); }

  { const r = await call(which, { ...uniq(7), ...good }, { mode: 'fail' });
    t(`${which}: simulated provider failure is reported as failure (not ok, 502), one attempt, no success`, r.status === 502 && r.body.ok !== true && r.sent === 1, JSON.stringify({ s: r.status, b: r.body, sent: r.sent })); }
}

t('every simulated send used the fake key, never a real credential', (globalThis.__keys ?? []).length > 0 && globalThis.__keys.every((k) => k === 'stub-key-not-real'), JSON.stringify([...new Set(globalThis.__keys ?? [])].map((k) => (k === 'stub-key-not-real' ? k : '<other>'))));
t('no outbound connection or fetch was attempted during the run', outbound === 0, `${outbound} attempts`);
console.log(`\nenquiry attribution: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
