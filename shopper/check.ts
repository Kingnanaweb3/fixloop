import { chromium, type Browser, type ConsoleMessage, type Locator, type Page } from 'playwright';
import {
  DEFAULT_JOURNEY, OPTIONAL, looksBroken,
  type ElementName, type Finder, type Journey,
} from '../src/lib/journey';

export type Step = 'home' | 'product' | 'add_to_cart' | 'cart' | 'checkout';

export type CheckResult = {
  status: 'pass' | 'fail';
  failedStep?: Step;
  errorText?: string;
  consoleErrors: string[];
  durationMs: number;
  screenshotPath?: string;
  /** Which finder found each element: the hook, or a fallback. */
  foundBy: Partial<Record<ElementName, string>>;
};

function toLocator(page: Page, f: Finder): Locator {
  switch (f.by) {
    case 'testid': return page.getByTestId(f.value);
    case 'role': return page.getByRole(f.role, { name: new RegExp(f.name, 'i') });
    case 'text': return page.getByText(new RegExp(f.value, 'i'));
    case 'css': return page.locator(f.value);
  }
}

function describe(f: Finder): string {
  return f.by === 'role' ? `role ${f.role} "${f.name}"` : `${f.by} ${f.value}`;
}

/**
 * Click, then let the next page arrive before anything is looked for.
 *
 * Without this the poll below can match an element on the page we are
 * leaving — a product price found on the board we just clicked away from —
 * and the walk passes on the wrong page's content.
 */
async function clickAndSettle(page: Page, locator: Locator): Promise<void> {
  // Short: a click that is going to navigate starts within a moment. Waiting
  // longer just adds that wait to every click that updates in place.
  const navigated = page.waitForNavigation({ waitUntil: 'domcontentloaded', timeout: 2_500 })
    .then(() => true).catch(() => false);
  await locator.click();
  const didNavigate = await navigated;
  if (!didNavigate) {
    // A shop that updates in place: give it a moment to settle instead.
    await page.waitForLoadState('networkidle', { timeout: 5_000 }).catch(() => {});
  }
}

/**
 * The first way of finding this element that actually lands on something
 * visible. Polls, because a shop may render it late.
 */
async function resolve(
  page: Page, finders: Finder[], timeoutMs: number,
): Promise<{ locator: Locator; how: string } | null> {
  const deadline = Date.now() + timeoutMs;
  let lastError: unknown;
  while (Date.now() < deadline) {
    for (const f of finders) {
      try {
        const locator = toLocator(page, f).first();
        if (await locator.count() === 0) continue;
        if (await locator.isVisible()) return { locator, how: describe(f) };
      } catch (err) {
        lastError = err; // a bad selector should not end the walk
      }
    }
    await page.waitForTimeout(250);
  }
  if (lastError) console.warn('[shopper] a finder threw:', lastError);
  return null;
}

/**
 * Walks the shop the way a buyer would and STOPS BEFORE PAYMENT, so it
 * never places a real order. Each element is looked for by the site's hook
 * first and then by what a shopper would look for, so a shop with no hooks
 * at all can still be watched.
 */
export async function runShopperCheck(opts: {
  baseUrl: string;
  journey?: Journey;
  screenshotPath?: string;
  timeoutMs?: number;
  /**
   * Sent with every request. Used to carry a Vercel protection bypass so the
   * shopper can walk a preview build that is still private to the public.
   */
  extraHeaders?: Record<string, string>;
}): Promise<CheckResult> {
  const started = Date.now();
  const journey = opts.journey ?? DEFAULT_JOURNEY;
  const perElement = opts.timeoutMs ?? 12_000;
  const consoleErrors: string[] = [];
  const foundBy: Partial<Record<ElementName, string>> = {};
  let browser: Browser | undefined;
  let step: Step = 'home';

  const find = async (page: Page, name: ElementName): Promise<Locator | null> => {
    // An element many shops do not have is not worth a long wait.
    const budget = OPTIONAL.has(name) ? Math.min(perElement, 2_000) : perElement;
    const hit = await resolve(page, journey[name], budget);
    if (hit) {
      foundBy[name] = hit.how;
      return hit.locator;
    }
    if (OPTIONAL.has(name)) return null;
    throw new Error(`Could not find ${name} on the page`);
  };

  try {
    browser = await chromium.launch();
    const context = await browser.newContext({
      // Tagged so the owner can filter these visits out of analytics.
      userAgent: 'Mozilla/5.0 (compatible; FixloopChecker/0.1; +https://fixloop.dev/checker)',
      ...(opts.extraHeaders ? { extraHTTPHeaders: opts.extraHeaders } : {}),
    });
    const page = await context.newPage();
    page.setDefaultTimeout(perElement);
    page.on('console', (m: ConsoleMessage) => {
      if (m.type() === 'error') consoleErrors.push(m.text());
    });
    page.on('pageerror', (e) => consoleErrors.push(e.message));

    step = 'home';
    const res = await page.goto(opts.baseUrl, { waitUntil: 'domcontentloaded' });
    if (!res || res.status() >= 400) {
      throw new Error(`Home page returned ${res?.status() ?? 'no response'}`);
    }

    step = 'product';
    await clickAndSettle(page, (await find(page, 'productCard'))!);
    const price = ((await (await find(page, 'productPrice'))!.innerText())).trim();
    if (looksBroken(price)) throw new Error(`Product price reads "${price}"`);

    step = 'add_to_cart';
    await clickAndSettle(page, (await find(page, 'addToCart'))!);
    await find(page, 'cartCount'); // optional: not every shop shows one

    step = 'cart';
    await clickAndSettle(page, (await find(page, 'cartLink'))!);
    const total = ((await (await find(page, 'cartTotal'))!.innerText())).trim();
    if (looksBroken(total)) throw new Error(`Cart total reads "${total}"`);

    step = 'checkout';
    await clickAndSettle(page, (await find(page, 'checkoutButton'))!);
    // The payment form must render, and the pay button must be there and
    // usable. A form with no reachable button is a broken checkout even
    // though the page loaded. We never click it.
    await find(page, 'paymentForm');
    const pay = (await find(page, 'payButton'))!;
    if (await pay.isDisabled()) {
      throw new Error('The pay button is on the page but disabled');
    }

    if (opts.screenshotPath) {
      await page.screenshot({ path: opts.screenshotPath, fullPage: true });
    }

    await browser.close();
    return {
      status: 'pass', consoleErrors, durationMs: Date.now() - started,
      screenshotPath: opts.screenshotPath, foundBy,
    };
  } catch (err) {
    const errorText = err instanceof Error ? err.message : String(err);
    if (browser) {
      try {
        const pages = browser.contexts()[0]?.pages() ?? [];
        const page = pages[pages.length - 1];
        if (page && opts.screenshotPath) {
          await page.screenshot({ path: opts.screenshotPath, fullPage: true });
        }
      } catch { /* screenshot is best effort; the failure above is the signal */ }
      await browser.close();
    }
    return {
      status: 'fail', failedStep: step, errorText, consoleErrors,
      durationMs: Date.now() - started, screenshotPath: opts.screenshotPath, foundBy,
    };
  }
}
