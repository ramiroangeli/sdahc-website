// Enquiry attribution: validation, first-touch persistence across pages, resilience (no storage, hostile values,
// failing handlers) and the email block. Browser pieces run against stubbed globals; nothing touches a network.
import assert from 'node:assert/strict';
import * as A from '../src/lib/attribution.ts';

let n = 0;
const t = (name, fn) => { fn(); n++; console.log('  ok', name); };

/* ---------- validation ---------- */
t('accepts normal UTM values and trims them', () => {
  assert.equal(A.cleanUtm(' linkedin '), 'linkedin');
  assert.equal(A.cleanUtm('provider_report_2026'), 'provider_report_2026');
  assert.equal(A.cleanUtm('post-1.a~b+c'), 'post-1.a~b+c');
});
t('rejects hostile, empty, spaced, over-long or non-string UTM values', () => {
  for (const v of ['<script>alert(1)</script>', 'a b', '', 'x'.repeat(101), 'a"b', "a'b", 'a;b', 'john@example.com', null, undefined, 5, {}]) assert.equal(A.cleanUtm(v), A.UNKNOWN, String(v));
});
t('landing keeps the path only: query and hash are stripped, odd paths rejected', () => {
  assert.equal(A.cleanPath('/research/sda-provider-report-2026/?email=a@b.com#x'), '/research/sda-provider-report-2026/');
  assert.equal(A.cleanPath('/'), '/');
  assert.equal(A.cleanPath('https://evil.test/'), A.UNKNOWN);
  assert.equal(A.cleanPath('/a b'), A.UNKNOWN);
  assert.equal(A.cleanPath('/' + 'a'.repeat(250)), A.UNKNOWN);
});
t('referrer is a hostname only; our own hosts and junk become unknown', () => {
  assert.equal(A.cleanHost('www.linkedin.com'), 'www.linkedin.com');
  assert.equal(A.cleanHost('LinkedIn.com'), 'linkedin.com');
  for (const v of ['sdahomechoices.com.au', 'www.sdahomechoices.com.au', 'beta.sdahomechoices.com.au', 'localhost', 'a/b.com', 'x.com/?q=1', '', 'a'.repeat(120) + '.com', null]) assert.equal(A.cleanHost(v), A.UNKNOWN, String(v));
});
t('fromLocation: UTM landing with external referrer', () => {
  const a = A.fromLocation('https://sdahomechoices.com.au/research/sda-provider-report-2026/?utm_source=linkedin&utm_medium=social&utm_campaign=provider_report_2026&utm_content=post1&email=x@y.com', 'https://www.linkedin.com/feed/?trk=abc');
  assert.deepEqual(a, { source: 'linkedin', medium: 'social', campaign: 'provider_report_2026', content: 'post1', landing: '/research/sda-provider-report-2026/', referrer: 'www.linkedin.com' });
});
t('fromLocation: no UTM, no referrer is all unknown but keeps the landing path', () => {
  const a = A.fromLocation('https://sdahomechoices.com.au/contact-us/', '');
  assert.deepEqual(a, { source: 'unknown', medium: 'unknown', campaign: 'unknown', content: 'unknown', landing: '/contact-us/', referrer: 'unknown' });
  assert.equal(A.hasSignal(a), false);
});
t('fromLocation: internal referrer is ignored; malformed input never throws', () => {
  assert.equal(A.fromLocation('https://sdahomechoices.com.au/a/', 'https://sdahomechoices.com.au/b/').referrer, 'unknown');
  assert.equal(A.fromLocation('https://sdahc-website-abc.vercel.app/a/', 'https://sdahc-website-abc.vercel.app/b/').referrer, 'unknown'); // preview host
  assert.equal(A.fromLocation('http://127.0.0.1:4321/a/', 'http://127.0.0.1:4321/b/').referrer, 'unknown');
  assert.deepEqual(A.fromLocation('not a url', 'also not'), A.EMPTY);
  assert.equal(A.fromLocation('https://sdahomechoices.com.au/a/', 'garbage').referrer, 'unknown');
});
t('fromFormData re-validates whatever the client sent (a forged POST cannot inject)', () => {
  const fd = new FormData();
  fd.set('attr_source', '<img src=x onerror=alert(1)>'); fd.set('attr_medium', 'social'); fd.set('attr_landing', 'https://evil.test/?token=1'); fd.set('attr_referrer', 'evil.test/path'); fd.set('attr_extra', 'ignored');
  const a = A.fromFormData(fd);
  assert.deepEqual(a, { source: 'unknown', medium: 'social', campaign: 'unknown', content: 'unknown', landing: 'unknown', referrer: 'unknown' });
  assert.deepEqual(A.fromFormData(new FormData()), A.EMPTY);
});
t('only attr_ fields are skipped by the generic email dump', () => {
  assert.ok(A.isAttributionField('attr_source')); assert.ok(!A.isAttributionField('email')); assert.ok(!A.isAttributionField('message'));
});
t('email block: labels origin, shows unknown honestly, escapes', () => {
  const known = A.attributionHtml({ source: 'linkedin', medium: 'social', campaign: 'c1', content: 'p1', landing: '/research/', referrer: 'www.linkedin.com' });
  assert.match(known, /origin:<\/strong> linkedin \/ social/); assert.match(known, /landing page:<\/strong> \/research\//);
  const none = A.attributionHtml(A.EMPTY);
  assert.match(none, /unknown \(direct visit or not recorded\)/);
  const ref = A.attributionHtml({ ...A.EMPTY, referrer: 'news.example.com' });
  assert.match(ref, /referral from news\.example\.com/);
  const direct = A.attributionHtml({ ...A.EMPTY, landing: '/about/' });
  assert.match(direct, /unknown \(direct visit/); // a landing page alone is not an origin
});

/* ---------- browser module, run against stubbed globals ---------- */
const load = async (opts) => {
  const listeners = {};
  const store = new Map();
  globalThis.location = { href: opts.href };
  globalThis.document = { referrer: opts.referrer ?? '' };
  if (opts.storage === 'blocked') Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, get() { throw new Error('SecurityError'); } });
  else Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, value: { getItem: (k) => (opts.shared ?? store).get(k) ?? null, setItem: (k, v) => (opts.shared ?? store).set(k, v) } });
  globalThis.addEventListener = (type, fn) => { listeners[type] = fn; };
  await import(`../src/lib/attribution-client.ts?${Math.random()}`);
  return { listeners, store: opts.shared ?? store };
};
const submit = (listeners, dataset) => {
  const formData = new FormData(); formData.set('email', 'a@b.com');
  listeners.formdata({ target: { dataset }, formData });
  return formData;
};

const shared = new Map();
{
  const p1 = await load({ href: 'https://sdahomechoices.com.au/research/sda-provider-report-2026/?utm_source=linkedin&utm_medium=social&utm_campaign=provider_report_2026', referrer: 'https://www.linkedin.com/', shared });
  n++; console.log('  ok  page 1 stores first touch');
  assert.ok(shared.get(A.STORAGE_KEY));
  // second document of the same session: internal referrer, different URL, no UTM
  const p2 = await load({ href: 'https://sdahomechoices.com.au/contact-us/', referrer: 'https://sdahomechoices.com.au/research/', shared });
  const fd = submit(p2.listeners, { endpoint: '/api/contact/' });
  assert.equal(fd.get('attr_source'), 'linkedin'); assert.equal(fd.get('attr_medium'), 'social'); assert.equal(fd.get('attr_campaign'), 'provider_report_2026');
  assert.equal(fd.get('attr_landing'), '/research/sda-provider-report-2026/'); assert.equal(fd.get('attr_referrer'), 'www.linkedin.com');
  assert.equal(fd.get('email'), 'a@b.com'); n++; console.log('  ok  page 2 keeps the first touch (not replaced by our own pages)');
  // listing form uses data-le-form instead of data-endpoint
  const fd2 = submit(p2.listeners, { leForm: '' });
  assert.equal(fd2.get('attr_source'), 'linkedin'); n++; console.log('  ok  listing enquiry form is covered');
  // an unrelated form is left alone
  const fd3 = submit(p2.listeners, {});
  assert.equal(fd3.has('attr_source'), false); n++; console.log('  ok  unrelated forms are not touched');
}
{
  const { listeners } = await load({ href: 'https://sdahomechoices.com.au/opportunities/off-market/', referrer: '' });
  const fd = submit(listeners, { endpoint: '/api/opportunities/' });
  assert.equal(fd.get('attr_source'), 'unknown'); assert.equal(fd.get('attr_landing'), '/opportunities/off-market/'); assert.equal(fd.get('attr_referrer'), 'unknown');
  n++; console.log('  ok  direct visit: unknown, nothing invented');
}
{
  const { listeners } = await load({ href: 'https://sdahomechoices.com.au/about/?utm_source=newsletter&utm_medium=email', referrer: '', storage: 'blocked' });
  const fd = submit(listeners, { endpoint: '/api/contact/' });
  assert.equal(fd.get('attr_source'), 'newsletter'); assert.equal(fd.get('email'), 'a@b.com');
  n++; console.log('  ok  storage unavailable: submission still works, uses the current page only');
}
{
  const bad = new Map([[A.STORAGE_KEY, '{not json']]);
  const { listeners } = await load({ href: 'https://sdahomechoices.com.au/about/', shared: bad });
  const fd = submit(listeners, { endpoint: '/api/contact/' });
  assert.equal(fd.get('attr_source'), 'unknown'); n++; console.log('  ok  corrupted storage is ignored');
  const forged = new Map([[A.STORAGE_KEY, JSON.stringify({ source: '<b>x</b>', landing: 'https://evil/' })]]);
  const l2 = (await load({ href: 'https://sdahomechoices.com.au/about/', shared: forged })).listeners;
  assert.equal(submit(l2, { endpoint: '/api/contact/' }).get('attr_source'), 'unknown'); n++; console.log('  ok  tampered storage is re-validated');
}
{
  const { listeners } = await load({ href: 'https://sdahomechoices.com.au/about/' });
  assert.doesNotThrow(() => listeners.formdata({ target: null, formData: null })); assert.doesNotThrow(() => listeners.formdata({}));
  n++; console.log('  ok  a failing handler never throws into the page');
}

/* ---------- first identifiable origin ---------- */
const HOME = 'https://sdahomechoices.com.au';
const visit = async (shared, path, referrer = '') => {
  const { listeners } = await load({ href: HOME + path, referrer, shared });
  const fd = submit(listeners, { endpoint: '/api/contact/' });
  return Object.fromEntries(['source', 'medium', 'campaign', 'content', 'landing', 'referrer'].map((k) => [k, fd.get('attr_' + k)]));
};
const U = 'unknown';
const camp = (c, landing, ref = U) => ({ source: 'linkedin', medium: 'social', campaign: c, content: U, landing, referrer: ref });
const scenario = async (name, steps) => { const sh = new Map(); let last; for (const [path, ref, expected] of steps) { last = await visit(sh, path, ref); if (expected) assert.deepEqual(last, expected, `${name}: ${path}`); } n++; console.log('  ok  ' + name); return { sh, last }; };

await scenario('direct/unknown then UTM arrival: the campaign is incorporated with its own entry path', [
  ['/about/', '', { source: U, medium: U, campaign: U, content: U, landing: '/about/', referrer: U }],
  ['/research/sda-provider-report-2026/?utm_source=linkedin&utm_medium=social&utm_campaign=a', '', camp('a', '/research/sda-provider-report-2026/')],
  ['/contact-us/', HOME + '/research/', camp('a', '/research/sda-provider-report-2026/')], // not mixed with the old /about/ path
]);
await scenario('direct/unknown then external referrer: it is incorporated', [
  ['/about/', ''],
  ['/research/', 'https://www.linkedin.com/feed/', { source: U, medium: U, campaign: U, content: U, landing: '/research/', referrer: 'www.linkedin.com' }],
  ['/contact-us/', HOME + '/research/', { source: U, medium: U, campaign: U, content: U, landing: '/research/', referrer: 'www.linkedin.com' }],
]);
await scenario('campaign A then campaign B: A is kept', [
  ['/research/?utm_source=linkedin&utm_medium=social&utm_campaign=a', '', camp('a', '/research/')],
  ['/about/?utm_source=newsletter&utm_medium=email&utm_campaign=b', '', camp('a', '/research/')],
]);
await scenario('external referrer first, campaign later: the first is kept', [
  ['/research/', 'https://news.example.com/story', { source: U, medium: U, campaign: U, content: U, landing: '/research/', referrer: 'news.example.com' }],
  ['/about/?utm_source=linkedin&utm_medium=social&utm_campaign=a', '', { source: U, medium: U, campaign: U, content: U, landing: '/research/', referrer: 'news.example.com' }],
]);
await scenario('identified origin is not replaced by a direct entry or by internal navigation', [
  ['/research/?utm_source=linkedin&utm_medium=social&utm_campaign=a', '', camp('a', '/research/')],
  ['/about/', '', camp('a', '/research/')],
  ['/contact-us/', HOME + '/about/', camp('a', '/research/')],
]);
await scenario('internal navigation never creates or replaces an origin (direct stays unknown, even with our own referrer)', [
  ['/about/', ''],
  ['/contact-us/', HOME + '/about/', { source: U, medium: U, campaign: U, content: U, landing: '/about/', referrer: U }],
  ['/research/', 'https://www.sdahomechoices.com.au/about/', { source: U, medium: U, campaign: U, content: U, landing: '/about/', referrer: U }],
]);
await scenario('local, IP and preview referrers are not external: they do not replace an unknown record', [
  ['/about/', ''],
  ['/research/', 'http://localhost:4321/x', { source: U, medium: U, campaign: U, content: U, landing: '/about/', referrer: U }],
  ['/research/', 'http://127.0.0.1:4321/x', { source: U, medium: U, campaign: U, content: U, landing: '/about/', referrer: U }],
  ['/research/', 'https://sdahc-website-abc-team.vercel.app/x', { source: U, medium: U, campaign: U, content: U, landing: '/about/', referrer: U }],
]);
await scenario('invalid UTM values are not a signal: an unknown record is not replaced by them', [
  ['/about/', ''],
  ['/research/?utm_source=%3Cscript%3E&utm_medium=a%20b&utm_campaign=' + 'x'.repeat(200), '', { source: U, medium: U, campaign: U, content: U, landing: '/about/', referrer: U }],
]);
await scenario('a partly valid UTM set is kept as valid values with the rest unknown', [
  ['/about/', ''],
  ['/research/?utm_source=linkedin&utm_medium=bad%20value', '', { source: 'linkedin', medium: U, campaign: U, content: U, landing: '/research/', referrer: U }],
]);
{
  const bad = new Map([[A.STORAGE_KEY, '{not json']]);
  const l = await visit(bad, '/research/?utm_source=linkedin&utm_medium=social&utm_campaign=a');
  assert.deepEqual(l, camp('a', '/research/')); n++; console.log('  ok  corrupted storage is replaced by a valid arrival');
  const forged = new Map([[A.STORAGE_KEY, JSON.stringify({ source: '<b>x</b>', campaign: 'y z', landing: 'https://evil/' })]]);
  assert.deepEqual(await visit(forged, '/research/?utm_source=linkedin&utm_medium=social&utm_campaign=a'), camp('a', '/research/')); n++; console.log('  ok  tampered storage counts as unknown and is replaced by a valid arrival');
}
{
  const { listeners } = await load({ href: HOME + '/research/?utm_source=linkedin&utm_medium=social&utm_campaign=a', referrer: '', storage: 'blocked' });
  assert.equal(submit(listeners, { endpoint: '/api/contact/' }).get('attr_campaign'), 'a'); n++; console.log('  ok  blocked storage: still the current arrival, form unaffected');
}
t('chooseAttribution: all four branches', () => {
  const unk = { ...A.EMPTY, landing: '/a/' }, utm = { ...A.EMPTY, source: 's', landing: '/b/' }, ref = { ...A.EMPTY, referrer: 'x.example.com', landing: '/c/' };
  assert.deepEqual(A.chooseAttribution(null, unk), { value: unk, persist: true });
  assert.deepEqual(A.chooseAttribution(utm, ref), { value: utm, persist: false });
  assert.deepEqual(A.chooseAttribution(unk, utm), { value: utm, persist: true });
  assert.deepEqual(A.chooseAttribution(unk, { ...A.EMPTY, landing: '/z/' }), { value: unk, persist: false });
});
t('local, IP and preview hosts are never an external referrer', () => {
  for (const h of ['localhost', 'app.localhost', '127.0.0.1', '10.0.0.5', 'sdahc-website-abc.vercel.app', 'printer.local']) assert.equal(A.cleanHost(h), A.UNKNOWN, h);
  assert.equal(A.cleanHost('lnkd.in'), 'lnkd.in'); assert.equal(A.cleanHost('www.google.com'), 'www.google.com');
});

console.log(`attribution: ${n} checks passed`);
