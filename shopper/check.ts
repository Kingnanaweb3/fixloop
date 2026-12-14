import { chromium, type Browser, type ConsoleMessage } from 'playwright';

export type Step = 'home' | 'product' | 'add_to_cart' | 'cart' | 'checkout';

export type CheckResult = {
  status: 'pass' | 'fail';
  failedStep?: Step;
  errorText?: string;
  consoleErrors: string[];
  durationMs: number;
  screenshotPath?: string;
};

/**
 * Walks the shop the way a buyer would and STOPS BEFORE PAYMENT, so it
 * never places a real order. Selectors are data-testid on the demo shop;
 * a real customer's site supplies its own in site settings later.
 */
export async function runShopperCheck(opts: {
  baseUrl: string;
  screenshotPath?: string;
  timeoutMs?: number;
}): Promise<CheckResult> {
  const started = Date.now();
  const consoleErrors: string[] = [];
  let browser: Browser | undefined;
  let step: Step = 'home';

  try {
    browser = await chromium.launch();
    const context = await browser.newContext({
      // Tagged so the owner can filter these visits out of analytics.
      userAgent: 'Mozilla/5.0 (compatible; FixloopChecker/0.1; +https://fixloop.dev/checker)',
    });
    const page = await context.newPage();
    page.setDefaultTimeout(opts.timeoutMs ?? 15_000);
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
    await page.getByTestId('product-card').first().click();
    await page.getByTestId('product-price').waitFor({ state: 'visible' });
    const price = (await page.getByTestId('product-price').innerText()).trim();
    if (!/\d/.test(price) || /nan|undefined|null/i.test(price)) {
      throw new Error(`Product price reads "${price}"`);
    }

    step = 'add_to_cart';
    await page.getByTestId('add-to-cart').click();
    await page.getByTestId('cart-count').waitFor({ state: 'visible' });

    step = 'cart';
    await page.getByTestId('cart-link').click();
    await page.getByTestId('cart-total').waitFor({ state: 'visible' });
    const total = (await page.getByTestId('cart-total').innerText()).trim();
    if (!/\d/.test(total) || /nan|undefined|null/i.test(total)) {
      throw new Error(`Cart total reads "${total}"`);
    }

    step = 'checkout';
    await page.getByTestId('checkout-button').click();
    // The payment form must render, and the pay button must be there and
    // usable. A form with no reachable button is a broken checkout even
    // though the page loaded. We never click it.
    await page.getByTestId('payment-form').waitFor({ state: 'visible' });
    const pay = page.getByTestId('pay-button');
    await pay.waitFor({ state: 'visible' });
    if (await pay.isDisabled()) {
      throw new Error('The pay button is on the page but disabled');
    }

    if (opts.screenshotPath) {
      await page.screenshot({ path: opts.screenshotPath, fullPage: true });
    }

    await browser.close();
    return {
      status: 'pass',
      consoleErrors,
      durationMs: Date.now() - started,
      screenshotPath: opts.screenshotPath,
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
      status: 'fail',
      failedStep: step,
      errorText,
      consoleErrors,
      durationMs: Date.now() - started,
      screenshotPath: opts.screenshotPath,
    };
  }
}
