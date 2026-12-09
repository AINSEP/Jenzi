# Tovu copy first launch resolved the REAL site
- What: the first `npm run dev` in the Tovu copy, run without TOVU_SITE_DIR, resolved ~/Documents/Tovu/tovu-dev, the owner's real site. The agent killed it within seconds. Checked afterwards: no file in the real site changed after 09:00.
- Cost: a near-miss on the owner's real data.
- Guard idea (idea only): any brief that runs a Tovu copy must set TOVU_SITE_DIR to a copied site and a new site id BEFORE the first launch.
