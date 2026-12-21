/* Bookings Desk — read every row of a PostgREST query, a page at a time.

   WHY. Supabase's PostgREST returns at most 1,000 rows per request, whatever
   `limit=` asks for, and says nothing when it stops short. The player record
   read `limit=50000` in one request and graded exactly 1,000 forecasts for
   months, reporting a fraction of the season as the whole of it. This pages
   with the Range header until a short page says the table is exhausted. */

const PAGE = 1000;

async function fetchAllRows(url, headers, opts = {}) {
  const fetchImpl = opts.fetchImpl || globalThis.fetch;
  const max = opts.max == null ? 100000 : opts.max;
  const page = opts.pageSize || PAGE;
  const out = [];
  while (out.length < max) {
    const from = out.length;
    const to = Math.min(from + page, max) - 1;
    const r = await fetchImpl(url, { headers: { ...headers, 'Range-Unit': 'items', Range: `${from}-${to}` } });
    if (!r || !r.ok) throw new Error(`PostgREST answered ${r ? r.status : 'nothing'} for rows ${from}-${to}`);
    const rows = await r.json();
    if (!Array.isArray(rows)) throw new Error('PostgREST did not return a list');
    out.push(...rows);
    /* A page shorter than asked for is the end. Pages are PAGE (1,000)
       rows, Supabase's own cap, so a full page always means "ask again". */
    if (rows.length < to - from + 1) break;
  }
  return out.slice(0, max);
}

module.exports = { fetchAllRows };
