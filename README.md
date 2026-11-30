# Black Friday Hunter

Every Black Friday deal in one searchable place: search, guide pills, category / discount / price filters, a deal-score ranking, an "ends on" calendar strip, and add-to-calendar reminders.

## How deals get here
- `data/brands.csv` is the list of brands to hunt. Add a row to track a new brand.
- `scripts/collect.mjs` runs twice a day (GitHub Actions, `.github/workflows/collect.yml`). It asks Claude (Haiku 5.5, with web search) for each brand's current sale and does discovery searches per category, then updates `data/deals.json`. Vercel redeploys on each commit.
- Deals publish without manual review. Safety checks: a source link is required, discounts over 90% are dropped, missing end dates show as "End date not announced".
- The site's "Hunt the web" button runs a live search (`app/api/search/route.js`) when saved deals don't cover a query.

## Setup
1. `npm install` then `npm run dev`.
2. Set `ANTHROPIC_API_KEY` in Vercel (Project → Settings → Environment Variables) for live search, and as a GitHub Actions secret for the daily hunt.

## Gift guide (/gifts)
- `data/gift-guide.json`: who the default guide is for, with links or short ideas per person (`skip` leaves out a gift by name).
- `scripts/gifts.mjs` (workflow **Gift guide**): opens every gift's product page and keeps it only if the price is printed there, makes the product picture's plain backdrop transparent (`public/gifts/`), and asks the AI gift finder to fill gaps. The daily run only re-checks (free); run it by hand to find new gifts.
- `/api/gifts`: the live gift finder (same bot limits as live search, via `lib/limits.mjs`). Pictures go through `/api/gift-image`, which only serves signed links.
- Owner "Add a gift" box: open `/gifts?key=<owner key>` to see it. Paste a product link, pick or create a section, and `/api/gifts/add` checks the price, makes the picture, and commits the gift straight to `main` (Vercel redeploys in about a minute). Needs `GITHUB_TOKEN` in Vercel: a fine-grained token with Contents read and write on this repository only.
