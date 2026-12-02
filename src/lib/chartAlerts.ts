import type { StockNotification } from "@/types";
import { formatCurrency } from "@/lib/assets";

/**
 * The price a stock's chart alert is drawn at: its fixed price, or its
 * percentage applied to the buy price it was set against.
 */
export const getNotificationTargetPrice = (notification: StockNotification) => {
  if (notification.targetPrice != null) return notification.targetPrice;
  if (notification.targetPercent == null) return null;

  const multiplier = notification.type === "above" ? 1 + notification.targetPercent / 100 : 1 - notification.targetPercent / 100;

  return notification.referencePrice * multiplier;
};

/** Whether `currentPrice` has reached the alert's target. */
export function notificationIsHit(notification: StockNotification, currentPrice: number | null | undefined) {
  const targetPrice = getNotificationTargetPrice(notification);
  if (targetPrice == null || currentPrice == null) return false;
  return notification.type === "above" ? currentPrice >= targetPrice : currentPrice <= targetPrice;
}

/** "Goes above $200.00", or "Drops below 10% ($135.00)" for a percentage alert. */
export const formatNotification = (notification: StockNotification) => {
  const direction = notification.type === "above" ? "Goes above" : "Drops below";
  const targetPrice = getNotificationTargetPrice(notification);
  const target =
    notification.targetPrice != null ?
      formatCurrency(notification.targetPrice)
    : `${notification.targetPercent}% (${targetPrice ? formatCurrency(targetPrice) : "—"})`;

  return `${direction} ${target}`;
};
