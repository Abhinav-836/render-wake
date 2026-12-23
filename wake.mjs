// Wakes sleeping free-tier apps with a real (headless) browser.
//
// Why: Render now answers a request to a sleeping free service with a
// "waking up" page (HTTP 503) and only starts the server when that page's
// script runs in a browser. Plain pings (cron-job.org) get the 503 and the
// server stays asleep. Once a server is awake, the cron-job.org pings keep it
// awake for the rest of its window. The workflow runs every hour, so if a run is
// late or the server falls asleep anyway, the next run wakes it again.
//
// Streamlit Community Cloud apps sleep after about 12 hours without a visitor
// and show a "Zzzz ... Yes, get this app back up!" page. Plain pings don't count
// as visits, so they're opened in the browser too: twice a day is enough to keep
// them awake, and a sleeping one gets its wake button clicked.
//
// Each service is woken only inside its keep-awake window (Indian time), so
// free Render hours aren't spent outside it.
import { chromium } from 'playwright';

const SERVICES = [
  // name, URL, text that appears once the real app answers, window [from, to) in IST hours
  //
  // FREE-HOURS BUDGET (changed Nov 30 2026): Render gives 750 free instance hours a month for the
  // whole account. The windows below add up to 21 hours a day: ContractIQ 9 + CodeAtlas 4 +
  // StockVision 2 + UniversalApiHub 2 + CollabEditor 2 + LifeRPG 2. Each service also stays up about
  // 15 minutes after its last cron-job.org ping, so real use is about 22 hours a day, at most about
  // 675 hours in a 31-day month. That leaves about 75 hours for visitors who wake a service outside
  // its window (and the voice assistant). Keep the total at 21 or less; if you widen one, shorten another.
  // cron-job.org pings run in the window's hours minus the last one (e.g. 12-21 -> pings 12:00-20:59).
  // Change the matching cron-job.org ping schedule whenever you change a window here.
  { name: 'ContractIQ', url: 'https://contractiq-1odn.onrender.com/health', ready: 'healthy', from: 12, to: 21 },
  { name: 'CodeAtlas', url: 'https://codeatlas-yygz.onrender.com/health', ready: 'healthy', from: 19, to: 23 },
  // Short evening window: Render's free tier is 750 hours a month for the whole
  // account, and ContractIQ + CodeAtlas already use about 570 of them.
  { name: 'StockVision', url: 'https://stockvision-pro-jbve.onrender.com/health', ready: 'healthy', from: 20, to: 22 },
  // Added Nov 23 2026: short evening window (about 3 hours a day each). The account had used
  // 255 of its 750 free hours by Nov 23, so there is room; check Render billing if you widen these.
  { name: 'UniversalApiHub', url: 'https://universal-api-hub.onrender.com/health', ready: 'healthy', from: 21, to: 23 },
  { name: 'CollabEditor', url: 'https://collab-editor-qib6.onrender.com/health', ready: 'healthy', from: 21, to: 23 },
  { name: 'LifeRPG', url: 'https://life-rpg-hcr7.onrender.com/health', ready: '"ok":true', from: 21, to: 23 },
  // Added Dec 22 2026: the Kavorin Tech site's API (contact form, admin). It runs in the kavorintech
  // Render account, which has its own 750 hours, so it does not count towards the 21 hours above.
  // Its own cron-job.org account pings it all day (up to 744 hours); this only wakes it if it fell asleep.
  { name: 'Kavorin', url: 'https://kavorin-tech.onrender.com/api/v1/health/live', ready: '"status":"ok"', from: 9, to: 23 },
  // Streamlit apps: opened only at these IST hours (no Render hours used)
  { name: 'MonteCarlo', streamlit: true, url: 'https://ai-monte-carlo-simulator-pro.streamlit.app/', ready: 'AI Monte Carlo Pro', hours: [10, 21] },
  { name: 'StockPrediction', streamlit: true, url: 'https://stocks-price-predictions.streamlit.app/', ready: 'Stock Price Prediction Dashboard', hours: [10, 21] },
];

const WAIT_MS = 4 * 60 * 1000; // a Render cold start can take a minute or two
// Streamlit apps reinstall their packages when woken; MonteCarlo (with its GAN
// model) has taken over 4 minutes, and on Dec 5 2026 over 10, so they get longer.
const STREAMLIT_WAIT_MS = 14 * 60 * 1000;
// Streamlit shows this when a boot is slow; the page doesn't always recover on its own
const SLOW_BOOT = /taking longer than normal/i;
// Render answers "Too Many Requests" when several sleeping services are opened at once. That page
// never reloads itself, so on Dec 23 2026 three services sat on it for the full 4 minutes. Services
// are now opened a few seconds apart, and a page that says this is opened again after a pause.
const STAGGER_MS = 4_000;
const RETRY_MS = 20_000;
const only = (process.env.ONLY || '').toLowerCase(); // manual runs: wake one service, or "all"

function istHourNow() {
  const now = new Date();
  return (now.getUTCHours() + (now.getUTCMinutes() + 30 >= 60 ? 6 : 5)) % 24;
}

function inWindow(s, hour) {
  if (s.hours) return s.hours.includes(hour);
  // Start up to an hour early so the server is up when the window opens
  return hour >= s.from - 1 && hour < s.to;
}

// Streamlit renders the app inside an iframe, so look for the text in every frame
async function pageHasText(page, text) {
  for (const frame of page.frames()) {
    const found = await frame
      .evaluate((t) => !!document.body && document.body.innerText.includes(t), text)
      .catch(() => false);
    if (found) return true;
  }
  return false;
}

async function wakeStreamlit(page, s) {
  await page.goto(s.url, { waitUntil: 'domcontentloaded', timeout: 60_000 });
  const deadline = Date.now() + STREAMLIT_WAIT_MS;
  let clicked = false;
  let lastReload = Date.now();
  while (Date.now() < deadline) {
    if (await pageHasText(page, s.ready)) return;
    if (!clicked) {
      const button = page.getByRole('button', { name: /get this app back up/i });
      if (await button.isVisible().catch(() => false)) {
        await button.click();
        clicked = true;
        lastReload = Date.now();
        console.log(`  ${s.name} was asleep, clicked the wake button`);
      }
    }
    // Slow boot: reload at most once a minute so the page picks up the app once it's ready
    const text = await page.evaluate(() => document.body?.innerText || '').catch(() => '');
    if (SLOW_BOOT.test(text) && Date.now() - lastReload > 60_000) {
      console.log(`  ${s.name} is still booting, reloading the page`);
      await page.reload({ waitUntil: 'domcontentloaded', timeout: 60_000 }).catch(() => {});
      lastReload = Date.now();
    }
    await page.waitForTimeout(3000);
  }
  // Once the wake button is clicked, Streamlit keeps booting on its own servers even after this
  // page closes, so a slow boot isn't a failure: the next hourly run checks it again.
  if (clicked) return 'booting';
  throw new Error(`"${s.ready}" never appeared`);
}

async function wakeRender(page, s) {
  await page.goto(s.url, { waitUntil: 'domcontentloaded', timeout: 60_000 });
  const deadline = Date.now() + WAIT_MS;
  while (Date.now() < deadline) {
    if (await pageHasText(page, s.ready)) return;
    // Render's waking page polls the server and reloads itself when it's up; the busy page doesn't
    if (await pageHasText(page, 'Too Many Requests')) {
      console.log(`  ${s.name}: Render says too many requests, trying again in ${RETRY_MS / 1000}s`);
      await page.waitForTimeout(RETRY_MS);
      await page.goto(s.url, { waitUntil: 'domcontentloaded', timeout: 60_000 }).catch(() => {});
      continue;
    }
    await page.waitForTimeout(2000);
  }
  throw new Error(`"${s.ready}" never appeared`);
}

async function wake(browser, s, delay = 0) {
  await new Promise((resolve) => setTimeout(resolve, delay));
  const page = await browser.newPage();
  const started = Date.now();
  try {
    if (s.streamlit) {
      if ((await wakeStreamlit(page, s)) === 'booting') {
        console.log(`⚠ ${s.name} is still booting after ${STREAMLIT_WAIT_MS / 60000} min (wake button was clicked); the next run checks it again`);
        return true;
      }
    } else {
      await wakeRender(page, s);
    }
    console.log(`✓ ${s.name} is awake (${Math.round((Date.now() - started) / 1000)}s)`);
    return true;
  } catch (err) {
    const text = await page.evaluate(() => document.body?.innerText?.slice(0, 200) || '').catch(() => '');
    console.error(`✗ ${s.name} did not wake within ${(s.streamlit ? STREAMLIT_WAIT_MS : WAIT_MS) / 60000} min: ${err.message.split('\n')[0]}\n  page said: ${text.replace(/\s+/g, ' ')}`);
    return false;
  } finally {
    await page.close();
  }
}

const hour = istHourNow();
const targets = SERVICES.filter((s) =>
  only === 'all' ? true : only ? s.name.toLowerCase().includes(only) : inWindow(s, hour),
);
console.log(`IST hour ${hour}: waking ${targets.map((s) => s.name).join(', ') || 'nothing (all outside their windows)'}`);

if (targets.length) {
  const browser = await chromium.launch();
  const results = await Promise.all(targets.map((s, i) => wake(browser, s, i * STAGGER_MS)));
  await browser.close();
  if (results.includes(false)) process.exit(1); // a failed run shows red on GitHub and emails you
}
