# Enquiry attribution and what counts as a lead

## What is captured

The first identifiable origin of the browser session (not simply the first visit), nothing else:

- `utm_source`, `utm_medium`, `utm_campaign`, `utm_content` (letters, digits and `. _ ~ + -`, up to 100 characters)
- landing page path (no query string, no hash)
- referring hostname (never a full URL). Our own hosts, `localhost`, IP addresses and `*.vercel.app` preview hosts are never an external referrer, so internal navigation never creates or replaces an origin

Anything that fails validation becomes `unknown`. Arbitrary parameters are never read.

The rule (`chooseAttribution` in `src/lib/attribution.ts`):

- Nothing stored yet: keep what this arrival shows, even a direct visit (landing path, everything else `unknown`).
- The stored record already has a valid UTM or an external referrer: keep it. A later campaign, a later referrer, internal navigation or a direct entry never replace it.
- The stored record is unknown and a later arrival carries a valid UTM or an external referrer: replace it with that arrival as a whole, so the campaign, entry path and referrer always come from the same arrival.
- Otherwise keep the stored record.

How it works: `src/lib/attribution-client.ts` applies that rule and stores the result in `sessionStorage` and, through the `formdata` event, adds `attr_*` fields to a submission of any form that posts to our own API. Each of the four handlers (`contact`, `opportunities`, `listing-enquiry`, `report`) re-validates those fields with `src/lib/attribution.ts` and adds a "Where this enquiry came from" block to the existing email. No database, no CRM, no third party.

If storage is unavailable or its data was tampered with (it is re-validated on read), the current page's own UTM and path are used and nothing is blocked. If nothing is known, the email says `unknown (direct visit or not recorded)`.

## Privacy policy

`/privacy-policy/` describes exactly this: visit measurement with Vercel Web Analytics (not linked to any enquiry); the first identifiable source kept in `sessionStorage` until the tab or window is closed (a direct first visit is replaced by a later campaign or external referrer, then kept); the six values above; the four forms (contact, off-market, listing enquiries, report requests); and their inclusion in the enquiry notification email so we can see which channels generate interest. It states no retention period for the emails, because the code does not define one. If the captured fields or their use change, change that paragraph in the same commit.

## What is a lead

| Event | Is it a lead? |
| --- | --- |
| Opening a form, clicking Submit | No |
| Opening or reloading `/thank-you/` | No (the page is reachable by URL and reloads) |
| Clicking the PDF link on `/thank-you/` | No. It shows a click, not a download or a read |
| The server accepts a valid request and Resend accepts the email (HTTP 200 `{ ok: true }`) | Yes: this is the enquiry. Count the emails received in `research@` and `steve@` |
| Resend accepted the email | Provider acceptance only. Delivery to the inbox is not observed by the site |
| Honeypot hit, rejected validation, provider failure | No |

The system of record for leads is the notification email, which now carries the origin. Analytics is used for traffic only.

## Where to look

- Leads and their origin: the enquiry emails.
- Traffic: Vercel > sdahc-website > Analytics (pageviews, pages, referrers, countries, devices).
- UTM breakdown and custom events in Analytics need a higher plan (Web Analytics Plus, Pro or Enterprise), so they are not used.

## Tests

`npm run test:attribution` (validation, persistence, resilience) and `npm run test:enquiry-attribution` (the four real handlers with Resend replaced by a simulator, outbound connections blocked, provider failure covered). Neither reads `.env` nor sends anything.
