// The fallback chain is what lets the shopper watch a shop that carries
// none of our hooks, so its shape is worth holding still.
import assert from 'node:assert/strict';
import {
  DEFAULT_JOURNEY, OPTIONAL, looksBroken, parseJourney, type ElementName,
} from '../src/lib/journey';

// Every element has a hook first and at least one way a buyer would find it.
for (const [name, finders] of Object.entries(DEFAULT_JOURNEY)) {
  assert.ok(finders.length >= 1, `${name} has no finder`);
  assert.equal(finders[0]?.by, 'testid', `${name} should try its hook first`);
  if (!OPTIONAL.has(name as ElementName)) {
    assert.ok(finders.length >= 2, `${name} must have a fallback for shops without hooks`);
  }
}

// A total a shopper cannot act on
for (const bad of ['', '   ', 'NaN', '₦NaN', 'undefined', 'Total: null', 'no price yet']) {
  assert.equal(looksBroken(bad), true, `should flag "${bad}"`);
}
for (const good of ['₦2,500', '$19.99', 'Total 6,800', '0']) {
  assert.equal(looksBroken(good), false, `should accept "${good}"`);
}

// Overrides merge over the defaults rather than replacing the whole journey
const merged = parseJourney('{"addToCart":[{"by":"css","value":"#buy"}]}');
assert.deepEqual(merged.addToCart, [{ by: 'css', value: '#buy' }]);
assert.deepEqual(merged.cartLink, DEFAULT_JOURNEY.cartLink, 'untouched elements keep their defaults');
assert.deepEqual(parseJourney(undefined), DEFAULT_JOURNEY);
assert.deepEqual(parseJourney('  '), DEFAULT_JOURNEY);

// A bad override fails loudly rather than silently watching nothing
assert.throws(() => parseJourney('{not json'), /not valid JSON/);
assert.throws(() => parseJourney('{"nope":[{"by":"css","value":"x"}]}'), /not an element/);
assert.throws(() => parseJourney('{"addToCart":[]}'), /non-empty/);
assert.throws(() => parseJourney('[]'), /object keyed by element name/);

console.log('journey: fallback chain and overrides pass');
