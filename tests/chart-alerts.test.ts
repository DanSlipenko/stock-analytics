import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formatNotification, getNotificationTargetPrice, notificationIsHit } from '@/lib/chartAlerts';
import type { StockNotification } from '@/types';

const fixed: StockNotification = { type: 'above', targetPrice: 200, referencePrice: 150 };
const percentUp: StockNotification = { type: 'above', targetPercent: 10, referencePrice: 150 };
const percentDown: StockNotification = { type: 'below', targetPercent: 10, referencePrice: 150 };

test('an alert is drawn at its fixed price, or its percentage of the buy price', () => {
  assert.equal(getNotificationTargetPrice(fixed), 200);
  assert.ok(Math.abs(getNotificationTargetPrice(percentUp)! - 165) < 1e-9);
  assert.ok(Math.abs(getNotificationTargetPrice(percentDown)! - 135) < 1e-9);
  assert.equal(getNotificationTargetPrice({ type: 'above', referencePrice: 150 }), null);
});

test('an alert is hit once the price reaches its line, in its direction', () => {
  assert.equal(notificationIsHit(fixed, 199.99), false);
  assert.equal(notificationIsHit(fixed, 200), true);
  assert.equal(notificationIsHit(percentUp, 164), false);
  assert.equal(notificationIsHit(percentUp, 166), true);
  assert.equal(notificationIsHit(percentDown, 136), false);
  assert.equal(notificationIsHit(percentDown, 134), true);
  // No price yet, or nothing to compare against: not hit.
  assert.equal(notificationIsHit(fixed, undefined), false);
  assert.equal(notificationIsHit(fixed, null), false);
  assert.equal(notificationIsHit({ type: 'below', referencePrice: 150 }, 1), false);
});

test('alerts read as a sentence', () => {
  assert.equal(formatNotification(fixed), 'Goes above $200.00');
  assert.equal(formatNotification(percentDown), 'Drops below 10% ($135.00)');
});
