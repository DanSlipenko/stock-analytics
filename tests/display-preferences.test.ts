import { test } from 'node:test';
import assert from 'node:assert/strict';
import { savedPreference, serializePreference } from '@/lib/cookiePreference';
import { CHART_RANGE_COOKIE } from '@/lib/chartRange';
import { PERFORMANCE_MODE, VIEW_MODE, isViewMode } from '@/lib/displayPreferences';

test('the view type is one cookie for every page that lists stocks', () => {
  assert.equal(VIEW_MODE.cookie, 'sp_view_mode');
  for (const mode of ['list', 'candlestick', 'area']) {
    assert.equal(savedPreference(`sp_session=abc; ${VIEW_MODE.cookie}=${mode}`, VIEW_MODE), mode);
  }
});

test('a missing or unknown view type is not a saved choice', () => {
  assert.equal(savedPreference('', VIEW_MODE), null);
  assert.equal(savedPreference(`${VIEW_MODE.cookie}=grid`, VIEW_MODE), null);
  assert.equal(savedPreference(`${VIEW_MODE.cookie}=`, VIEW_MODE), null);
  assert.equal(savedPreference(`x${VIEW_MODE.cookie}=area`, VIEW_MODE), null);
  assert.equal(isViewMode('LIST'), false);
});

test('each preference reads only its own cookie', () => {
  const cookies = `${CHART_RANGE_COOKIE}=1Y; ${VIEW_MODE.cookie}=area; ${PERFORMANCE_MODE.cookie}=value`;
  assert.equal(savedPreference(cookies, VIEW_MODE), 'area');
  assert.equal(savedPreference(cookies, PERFORMANCE_MODE), 'value');
  assert.equal(savedPreference(`${PERFORMANCE_MODE.cookie}=area`, PERFORMANCE_MODE), null);
  // A range is not a view type, even in the view's cookie.
  assert.equal(savedPreference(`${VIEW_MODE.cookie}=1Y`, VIEW_MODE), null);
});

test('a saved preference is kept for a year, site-wide, and Secure over https', () => {
  const cookie = serializePreference(VIEW_MODE, 'candlestick', { secure: true });
  assert.equal(cookie, 'sp_view_mode=candlestick; Path=/; Max-Age=31536000; SameSite=Lax; Secure');
  assert.equal(serializePreference(PERFORMANCE_MODE, 'pnl', { secure: false }), 'sp_performance_mode=pnl; Path=/; Max-Age=31536000; SameSite=Lax');
  assert.equal(savedPreference(cookie.split(';')[0], VIEW_MODE), 'candlestick');
});
