/**
 * How the test shopper finds its way through a shop.
 *
 * Our demo shop carries `data-testid` hooks, but a real customer's shop
 * will not. So each element is a list of ways to find it, tried in order:
 * the hook first, then what a shopper actually looks for — a button that
 * says "Add to cart", a link to /cart — then a last-resort selector.
 *
 * A site can override any of this (see `parseJourney`) once an owner has
 * recorded their own journey.
 */

export type Finder =
  | { by: 'testid'; value: string }
  | { by: 'role'; role: 'button' | 'link'; name: string }
  | { by: 'text'; value: string }
  | { by: 'css'; value: string };

export type ElementName =
  | 'productCard' | 'productPrice' | 'addToCart' | 'cartCount'
  | 'cartLink' | 'cartTotal' | 'checkoutButton' | 'paymentForm' | 'payButton';

export type Journey = Record<ElementName, Finder[]>;

/** Elements many real shops simply do not have. Missing is not a failure. */
export const OPTIONAL: ReadonlySet<ElementName> = new Set(['cartCount']);

export const DEFAULT_JOURNEY: Journey = {
  productCard: [
    { by: 'testid', value: 'product-card' },
    { by: 'css', value: '[data-product-id], .product-card, li.product' },
    { by: 'css', value: 'a[href*="/product/"], a[href*="/products/"], a[href*="/item/"]' },
  ],
  productPrice: [
    { by: 'testid', value: 'product-price' },
    { by: 'css', value: '[itemprop="price"], [data-price], .product__price, .price' },
    { by: 'css', value: '[class*="price" i]' },
  ],
  addToCart: [
    { by: 'testid', value: 'add-to-cart' },
    { by: 'role', role: 'button', name: 'add to (cart|bag|basket)' },
    { by: 'role', role: 'link', name: 'add to (cart|bag|basket)' },
    { by: 'css', value: 'button[name="add"], form[action*="cart/add"] button[type="submit"]' },
  ],
  cartCount: [
    { by: 'testid', value: 'cart-count' },
    { by: 'css', value: '[data-cart-count], [class*="cart-count" i], [class*="cart-item-count" i]' },
  ],
  cartLink: [
    { by: 'testid', value: 'cart-link' },
    { by: 'role', role: 'link', name: '^\\s*(cart|bag|basket)' },
    { by: 'css', value: 'a[href$="/cart"], a[href*="/cart"], a[href*="/bag"]' },
  ],
  cartTotal: [
    { by: 'testid', value: 'cart-total' },
    { by: 'css', value: '[data-cart-total], [class*="cart-total" i], [class*="order-total" i]' },
    { by: 'css', value: '[class*="total" i]' },
  ],
  checkoutButton: [
    { by: 'testid', value: 'checkout-button' },
    { by: 'role', role: 'button', name: 'check ?out|proceed to (checkout|payment)' },
    { by: 'role', role: 'link', name: 'check ?out|proceed to (checkout|payment)' },
    { by: 'css', value: 'a[href*="checkout"], button[name="checkout"]' },
  ],
  paymentForm: [
    { by: 'testid', value: 'payment-form' },
    { by: 'css', value: 'form[action*="checkout"], form#payment, form[class*="payment" i]' },
    { by: 'css', value: 'form:has(input)' },
  ],
  payButton: [
    { by: 'testid', value: 'pay-button' },
    { by: 'role', role: 'button', name: '^(pay|place order|complete order|confirm order|buy now)' },
    { by: 'css', value: 'button[type="submit"]' },
  ],
};

/**
 * A site's own journey, as JSON, merged over the defaults. Anything the
 * override does not mention keeps its default list.
 */
export function parseJourney(json: string | undefined): Journey {
  if (!json || json.trim() === '') return DEFAULT_JOURNEY;
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch (err) {
    throw new Error(`Journey override is not valid JSON: ${(err as Error).message}`);
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error('Journey override must be an object keyed by element name.');
  }
  const merged: Journey = { ...DEFAULT_JOURNEY };
  for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
    if (!(key in DEFAULT_JOURNEY)) {
      throw new Error(
        `Journey override names "${key}", which is not an element. ` +
        `Known: ${Object.keys(DEFAULT_JOURNEY).join(', ')}.`,
      );
    }
    if (!Array.isArray(value) || value.length === 0) {
      throw new Error(`Journey override for "${key}" must be a non-empty list of finders.`);
    }
    merged[key as ElementName] = value as Finder[];
  }
  return merged;
}

/** A price or total a shopper could not act on. */
export function looksBroken(text: string): boolean {
  const t = text.trim();
  if (t === '') return true;
  if (!/\d/.test(t)) return true;
  return /\bnan\b|\bundefined\b|\bnull\b|\binfinity\b/i.test(t);
}
