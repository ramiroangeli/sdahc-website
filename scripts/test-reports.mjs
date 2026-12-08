#!/usr/bin/env node
/*
  Report publication checks (no network, no email, no leads).

    npm run test:reports            registry, PDFs and the /api/report handler (Resend replaced by a stub)
    npm run build && npm run test:reports -- --dist dist/client
                                    also checks the finished build (status text, download list, CSP hashes)

  1. Registry: every report with a PDF points to a real file under public/ that is a complete PDF
     (header and %%EOF trailer). The Provider Report must be byte-identical to the approved PDF
     (size and SHA-256 below), so a different file cannot be swapped in unnoticed.
  2. Handler: src/pages/api/report.ts is bundled with `resend` replaced by a recording stub. It proves the
     allowlist, validation, honeypot and origin rules, and that a valid request for each of the three
     reports would send exactly ONE notification, without sending anything anywhere.
  3. Build (with --dist): the Provider Report is published everywhere (no "In development", "Coming soon"
     or "Register your interest" for it), the thank-you page can deliver it, and every inline script in
     the build is allowed by the CSP hashes in vercel.json.
*/
import { build } from 'esbuild';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { loadTs, repoRoot } from './lib/bundle-ts.mjs';

// The approved Provider Report PDF (see the publication request). Changing the report means changing these deliberately.
const APPROVED = { size: 616796, sha256: '00c44fa2e2d1b4b4a3ea5802dca3b77c44f94fe9e619f89bf37e3339c5e7deb8' };

let failed = 0;
const t = (name, ok, detail = '') => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${!ok && detail ? `\n       ${detail}` : ''}`); if (!ok) failed++; };

const argv = process.argv.slice(2);
const distArg = argv.indexOf('--dist') > -1 ? argv[argv.indexOf('--dist') + 1] : null;

// ---- 1. registry and PDFs
const R = await loadTs('src/data/research-reports.ts');
const ids = Object.keys(R.REPORTS);
t('registry has the three reports', ['sda2026', 'special', 'providers'].every((i) => ids.includes(i)));

for (const id of ids) {
  const r = R.REPORTS[id];
  t(`${id}: published, download mode, registration open`, r.status === 'published' && r.mode === 'download' && r.acceptsRegistration === true);
  t(`${id}: has a PDF entry and a thank-you route that names it`, !!r.pdf && r.thankYou.successUrl === `/thank-you/?report=${id}`);
  if (!r.pdf) continue;
  const file = resolve(repoRoot, 'public', r.pdf.href.replace(/^\//, ''));
  t(`${id}: ${r.pdf.href} exists under public/`, existsSync(file));
  if (!existsSync(file)) continue;
  const buf = readFileSync(file);
  t(`${id}: is a complete PDF (header and %%EOF trailer)`, buf.subarray(0, 5).toString('latin1') === '%PDF-' && buf.subarray(-1024).toString('latin1').includes('%%EOF'), `${buf.length} bytes`);
  for (const key of ['png', 'webp']) {
    const img = resolve(repoRoot, 'public', r.cover[key].replace(/^\//, ''));
    t(`${id}: cover ${key} exists`, existsSync(img) && statSync(img).size > 1000);
  }
}
{
  const p = R.REPORTS.providers;
  const buf = readFileSync(resolve(repoRoot, 'public', p.pdf.href.replace(/^\//, '')));
  t('providers: size matches the approved PDF', buf.length === APPROVED.size, `${buf.length} vs ${APPROVED.size}`);
  t('providers: SHA-256 matches the approved PDF', createHash('sha256').update(buf).digest('hex') === APPROVED.sha256);
  t('providers: title is the singular "SDA Provider Report 2026"', p.title === 'SDA Provider Report 2026' && p.fullTitle === 'SDA Provider Report 2026');
  t('providers: landing URL preserved', p.url === '/research/sda-provider-report-2026/');
}
{
  const hrefs = ids.map((i) => R.REPORTS[i].pdf?.href);
  t('each report has its own PDF path (no sharing)', new Set(hrefs).size === ids.length);
}

// ---- 2. the /api/report handler with Resend stubbed
const dir = mkdtempSync(join(tmpdir(), 'sdahc-report-'));
const outfile = join(dir, 'report-handler.mjs');
const stub = {
  name: 'stub-resend',
  setup(b) {
    b.onResolve({ filter: /^resend$/ }, () => ({ path: 'resend', namespace: 'stub' }));
    b.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({
      loader: 'js',
      contents: `export class Resend { constructor(k){ this.k = k; } get emails(){ return { send: async (m) => { (globalThis.__sent ||= []).push(m); return { data: { id: 'stub' }, error: null }; } }; } }`,
    }));
  },
};
await build({
  entryPoints: [resolve(repoRoot, 'src/pages/api/report.ts')],
  bundle: true, platform: 'node', format: 'esm', outfile, logLevel: 'error',
  define: { 'import.meta.env.RESEND_API_KEY': '"stub-key-not-real"' },
  plugins: [stub],
});
const { POST } = await import(pathToFileURL(outfile).href);

const post = async (fields, origin = 'https://sdahomechoices.com.au') => {
  globalThis.__sent = [];
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.append(k, v);
  const headers = origin ? { origin } : {};
  const res = await POST({ request: new Request('https://sdahomechoices.com.au/api/report/', { method: 'POST', body: fd, headers }) });
  return { status: res.status, body: await res.json(), sent: globalThis.__sent.length, mail: globalThis.__sent[0] };
};
// obviously fake and unroutable: this data never leaves the process
const valid = (report) => ({ report, first_name: 'Test', last_name: 'Only', email: 'test-only@example.invalid', phone: '0400000000', role: 'Other', state: 'NSW', comments: 'automated handler test, nothing is sent', company: '' });

{
  const r = await post(valid('providers'), null);
  t('handler: request with no Origin or Referer is refused (403), nothing sent', r.status === 403 && r.sent === 0);
}
{
  const r = await post(valid('providers'), 'https://evil.example');
  t('handler: foreign Origin is refused (403), nothing sent', r.status === 403 && r.sent === 0);
}
{
  const r = await post({ ...valid('providers'), company: 'bot' });
  t('handler: honeypot returns ok but sends nothing', r.status === 200 && r.body.ok === true && r.sent === 0);
}
{
  const r = await post(valid('nope'));
  t('handler: unknown report id is rejected (400), nothing sent', r.status === 400 && r.sent === 0);
}
{
  const r = await post({ ...valid('providers'), phone: '12345' });
  t('handler: "providers" passes the allowlist and then fails phone validation (400), nothing sent', r.status === 400 && /phone/i.test(r.body.error) && r.sent === 0);
}
for (const id of ['sda2026', 'special', 'providers']) {
  const r = await post(valid(id));
  const title = R.REPORTS[id].fullTitle;
  t(`handler: valid ${id} request succeeds and would send exactly one notification`, r.status === 200 && r.body.ok === true && r.sent === 1);
  t(`handler: ${id} notification is a "${title} download" (not a registration)`, !!r.mail && r.mail.subject === `New ${title} download from Test` && r.mail.html.includes('download'), r.mail?.subject);
}
{
  const r = await post(valid('providers'));
  t('handler: the only recipient is the internal research inbox', r.mail?.to === 'research@sdahomechoices.com.au');
}

// ---- 3. the finished build
if (distArg) {
  const dist = resolve(repoRoot, distArg);
  const read = (p) => readFileSync(join(dist, p), 'utf8');
  const text = (h) => h.replace(/<script[\s\S]*?<\/script>/g, '').replace(/<style[\s\S]*?<\/style>/g, '').replace(/<[^>]+>/g, ' ');

  const landing = read('research/sda-provider-report-2026/index.html');
  const lt = text(landing);
  t('build: landing says Published and offers the report', /Published/.test(lt) && /Access the report/.test(lt));
  t('build: landing has one h1 with the singular title', (landing.match(/<h1[\s>]/g) || []).length === 1 && /<h1[^>]*>SDA Provider Report 2026<\/h1>/.test(landing));
  t('build: landing no longer says in development, coming soon or register your interest', !/in development|coming soon|register your interest|register interest|pre-?registration/i.test(lt));
  t('build: landing form heading and button are for a download', /Request the SDA Provider Report 2026|data-mode="download"/.test(landing) && !/data-mode="preregistration"/.test(landing));
  t('build: landing cover uses the new image, not the old one', landing.includes('/images/reports/report-provider-2026.webp') && !landing.includes('report-providers.'));
  t('build: landing does not preload or link the PDF directly', !/rel="(preload|prefetch)"[^>]*\.pdf/.test(landing) && !/href="\/sda-provider-report-2026\.pdf"/.test(landing));

  const hub = read('research/index.html');
  const ht = text(hub);
  t('build: hub shows no in-development or register-interest wording', !/in development|coming soon|register your interest|pre-?registration/i.test(ht));
  t('build: hub lists three published reports with equal treatment', (hub.match(/rfc-status-published/g) || []).length === 3 && !/rfc-status-coming-soon/.test(hub));
  t('build: hub structured data links the provider report', hub.includes('/research/sda-provider-report-2026/') && /"name":"SDA Provider Report 2026","url"/.test(hub));
  t('build: hub does not embed or preload any PDF', !/\.pdf/.test(hub));

  const ty = read('thank-you/index.html');
  t('build: thank-you can deliver the Provider Report', ty.includes('"providers":{"href":"/sda-provider-report-2026.pdf","filename":"SDA-Provider-Report-2026.pdf"'));
  t('build: thank-you still delivers Market and Administration', ty.includes('/sda-market-report-2026.pdf') && ty.includes('/sda-administration-special-situations-report-2026.pdf'));

  const walk = (d) => readdirSync(d).flatMap((n) => { const p = join(d, n); return statSync(p).isDirectory() ? walk(p) : [p]; });
  const pages = walk(dist).filter((p) => p.endsWith('.html'));
  const stale = pages.filter((p) => { const h = readFileSync(p, 'utf8'); const x = text(h); return /Providers Report/.test(x) || /report-providers\./.test(h) || (/research\//.test(p) && /A planned commercial view of SDA providers/.test(x)); });
  t('build: no page still carries the old "Providers Report" name, image or in-development copy', stale.length === 0, stale.join(', '));
  t('build: the PDF is shipped as a static file and not inlined anywhere', existsSync(join(dist, 'sda-provider-report-2026.pdf')) && statSync(join(dist, 'sda-provider-report-2026.pdf')).size === APPROVED.size);
  t('build: the shipped PDF is byte-identical to the approved one', createHash('sha256').update(readFileSync(join(dist, 'sda-provider-report-2026.pdf'))).digest('hex') === APPROVED.sha256);

  // every inline script must be allowed by the CSP in vercel.json, or the browser silently blocks it
  const vercel = JSON.parse(readFileSync(resolve(repoRoot, 'vercel.json'), 'utf8'));
  const csp = vercel.headers.flatMap((h) => h.headers).find((h) => h.key === 'Content-Security-Policy').value;
  const allowed = new Set([...csp.matchAll(/'sha256-([^']+)'/g)].map((m) => m[1]));
  const blocked = new Map();
  for (const p of pages) {
    for (const m of readFileSync(p, 'utf8').matchAll(/<script([^>]*)>([\s\S]*?)<\/script>/g)) {
      if (/src=|ld\+json/.test(m[1]) || !m[2].trim()) continue;
      const h = createHash('sha256').update(m[2]).digest('base64');
      if (!allowed.has(h)) blocked.set(h, p.replace(dist, ''));
    }
  }
  t('build: every inline script is allowed by the CSP hashes in vercel.json', blocked.size === 0, [...blocked].map(([h, p]) => `${p} sha256-${h}`).join('; '));
}

console.log(failed ? `\n${failed} check(s) FAILED` : '\nAll report checks passed.');
process.exit(failed ? 1 : 0);
