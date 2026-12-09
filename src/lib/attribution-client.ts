import { EMPTY, STORAGE_KEY, fromLocation, sanitize, toFields, type Attribution } from './attribution.ts';

/*
  Browser side of first-touch attribution. Pages here navigate as full documents (native view transitions), so
  sessionStorage is how the first page's origin survives the visit. Every step is wrapped: a blocked or full
  storage, a malformed value or any other failure only means the origin stays "unknown". It can never stop a form
  from submitting, because the work happens inside the `formdata` event and is guarded.
*/
const read = (): Attribution | null => {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY);
    return raw ? sanitize(JSON.parse(raw)) : null;
  } catch { return null; }
};

let current: Attribution = { ...EMPTY };
try {
  const stored = read();
  if (stored) {
    current = stored;
  } else {
    const first = fromLocation(location.href, document.referrer);
    current = first;
    // Keep the first touch even when it is a direct visit (landing page still useful), so a later internal page cannot replace it.
    try { sessionStorage.setItem(STORAGE_KEY, JSON.stringify(first)); } catch { /* storage unavailable: current page only */ }
  }
} catch { /* leave unknown */ }

// Adds the attribution to any submission of a form that posts to our own API. Re-validated on the server.
addEventListener('formdata', (e) => {
  try {
    const form = (e.target as HTMLFormElement | null);
    if (!form || !(form.dataset && (form.dataset.endpoint || 'leForm' in form.dataset))) return;
    for (const [k, v] of Object.entries(toFields(current))) {
      if (!e.formData.has(k)) e.formData.append(k, v);
    }
  } catch { /* never block a submission */ }
});
