# Enquiry attribution and what counts as a lead

## What is captured

First touch of the browser session, nothing else:

- `utm_source`, `utm_medium`, `utm_campaign`, `utm_content` (letters, digits and `. _ ~ + -`, up to 100 characters)
- landing page path (no query string, no hash)
- referring hostname (never a full URL; our own hosts are ignored, so internal navigation never replaces the real origin)

Anything that fails validation becomes `unknown`. Arbitrary parameters are never read.

How it works: `src/lib/attribution-client.ts` stores the first touch in `sessionStorage` and, through the `formdata` event, adds `attr_*` fields to a submission of any form that posts to our own API. Each of the four handlers (`contact`, `opportunities`, `listing-enquiry`, `report`) re-validates those fields with `src/lib/attribution.ts` and adds a "Where this enquiry came from" block to the existing email. No database, no CRM, no third party.

If storage is unavailable, the current page's own UTM and path are used. If nothing is known, the email says `unknown (direct visit or not recorded)`.

## Privacy policy

`/privacy-policy/` describes exactly this: visit measurement with Vercel Web Analytics (not linked to any enquiry); the first touch kept in `sessionStorage` until the tab or window is closed; the six values above; and their inclusion in the enquiry notification email so we can see which channels generate interest. It states no retention period for the emails, because the code does not define one. If the captured fields or their use change, change that paragraph in the same commit.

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
