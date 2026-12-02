import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CHART_RANGE_COOKIE, DEFAULT_CHART_RANGE, parseChartRange, savedChartRange, serializeChartRange } from '@/lib/chartRange';
import { assetSlug, buildAssetGroups } from '@/lib/assets';
import type { Campaign } from '@/types';

test('the saved chart range is read back from the cookie string', () => {
  assert.equal(parseChartRange(`${CHART_RANGE_COOKIE}=1Y`), '1Y');
  // Among other cookies, with or without spaces after the separators.
  assert.equal(parseChartRange(`sp_session=abc.def; ${CHART_RANGE_COOKIE}=ALL; other=1`), 'ALL');
  assert.equal(parseChartRange(`other=1;${CHART_RANGE_COOKIE}=1W`), '1W');
});

test('a missing or unknown range falls back to the default', () => {
  assert.equal(DEFAULT_CHART_RANGE, '3M');
  assert.equal(parseChartRange(''), '3M');
  assert.equal(parseChartRange('sp_session=abc'), '3M');
  assert.equal(parseChartRange(`${CHART_RANGE_COOKIE}=5Y`), '3M');
  assert.equal(parseChartRange(`${CHART_RANGE_COOKIE}=`), '3M');
  // A cookie whose name only ends with ours doesn't count.
  assert.equal(parseChartRange(`x${CHART_RANGE_COOKIE}=1Y`), '3M');
  // Only a real saved choice gets renewed on each visit.
  assert.equal(savedChartRange('sp_session=abc'), null);
  assert.equal(savedChartRange(`${CHART_RANGE_COOKIE}=5Y`), null);
  assert.equal(savedChartRange(`${CHART_RANGE_COOKIE}=1M`), '1M');
});

test('the cookie is kept for a year, site-wide, and Secure over https', () => {
  const cookie = serializeChartRange('6M', { secure: true });
  assert.match(cookie, new RegExp(`^${CHART_RANGE_COOKIE}=6M;`));
  assert.match(cookie, /Path=\//);
  assert.match(cookie, /Max-Age=31536000/);
  assert.match(cookie, /SameSite=Lax/);
  assert.match(cookie, /; Secure$/);
  assert.doesNotMatch(serializeChartRange('6M', { secure: false }), /Secure/);
  assert.equal(parseChartRange(cookie.split(';')[0]), '6M');
});

test("a stock card's account link points at that account's asset page", () => {
  const campaign = {
    _id: 'c1',
    name: 'Long Term',
    moneyLocations: [{ _id: 'l1', name: '  Fidelity  Personal Dan ', type: 'Fidelity Dan' }],
    stocks: [{ _id: 's1', symbol: 'TSLA', shares: 8, buyPrice: 324, buyDate: '2026-09-01', locationId: 'l1', transactions: [] }],
  } as unknown as Campaign;

  const [group] = buildAssetGroups([campaign]);
  assert.equal(assetSlug('Fidelity Personal Dan'), 'fidelity-personal-dan');
  assert.equal(assetSlug('  Fidelity  Personal Dan '), group.slug);
});
