# render-wake

Wakes Abhinav's Render free-tier backends (ContractIQ, CodeAtlas, StockVision,
Universal API Hub, Collab Editor and Life RPG)
at the start of their keep-awake windows, using a headless browser.

Render answers plain pings to a sleeping free service with a 503 "waking up"
page and only starts the server when that page runs in a browser, so the
cron-job.org pings can keep a server awake but can't wake it. This GitHub
Actions job runs every hour from 09:07 to 23:07 IST and opens each backend
whose window is open in Chromium; the cron-job.org pings keep it awake in
between. Running hourly matters because GitHub often starts scheduled runs
late, and cron-job.org switches a job off after too many failed pings.

| Service | Window (IST) | Hours/day | cron-job.org ping |
|---|---|---|---|
| ContractIQ | 12:00–22:00 | 10 | every 10 min |
| CodeAtlas | 19:00–23:00 | 4 | every 10 min |
| StockVision | 20:00–22:00 | 2 | every 10 min |
| Universal API Hub | 21:00–23:00 | 2 | every 10 min |
| Collab Editor | 21:00–23:00 | 2 | every 10 min |
| Life RPG | 21:00–23:00 | 2 | every 10 min |
| **Total** | | **22** | |

**Free-hours budget:** Render gives 750 free instance hours a month for the whole account.
22 hours a day is at most 682 hours in a 31-day month, which leaves about 68 hours for
visitors who wake a service outside its window. Keep the total at 22 or less: if you
widen one window, shorten another. The Streamlit apps (Monte Carlo, Stock Prediction)
are also opened twice a day but use no Render hours.

Manual run: Actions → "Wake Render backends" → Run workflow (type a service
name, or `all`). Change windows in `wake.mjs` and in cron-job.org together.
Keep the total under Render's 750 free hours a month (about 24 hours a day
across all services).