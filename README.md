# bytie-site

The bytie.ai landing page. Plain HTML, CSS and two small scripts (no build step, no libraries), served by GitHub Pages from `main` with the custom domain in `CNAME`.

Fonts: VT323 and IBM Plex Mono, SIL Open Font License (texts in `fonts/`).

- `bg.js`: the app's background trace on a fixed canvas. Off under reduced motion, parked on a hidden tab.
- `waitlist.js`: the waitlist form. Sends email, `consent_version` and `source` to the Supabase `waitlist` table (insert only). No cookies, storage or analytics. `__SUPABASE_ANON_KEY__` is filled in before publishing.
- `privacy/`: the waitlist notice. The form wording and this page change together (`consent_version`).
