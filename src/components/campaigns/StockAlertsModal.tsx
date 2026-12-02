"use client";

import React, { useState } from "react";
import { Button, Divider, Empty, Form, InputNumber, List, Modal, Popconfirm, Radio, Space, Tag, Typography, message } from "antd";
import { BellOutlined, DeleteOutlined } from "@ant-design/icons";
import { useStore } from "@/context/StoreContext";
import type { Campaign, StockNotification, StockQuote } from "@/types";
import { formatCurrency } from "@/lib/assets";
import { formatNotification, getNotificationTargetPrice, notificationIsHit } from "@/lib/chartAlerts";

type StockAlertsModalProps = {
  /** The campaign holding the stock; alerts are saved back to it. */
  campaign: Campaign;
  /**
   * The stock whose alerts to show. It is looked up in `campaign` rather than
   * passed in, so the list updates as soon as a save comes back. Null keeps the
   * dialog closed.
   */
  stockId: string | null;
  quotes: Record<string, StockQuote>;
  onClose: () => void;
  /** Gets the saved campaign, for a page that keeps its own copy as well as the store's. */
  onSaved?: (campaign: Campaign) => void;
};

type AlertFormValues = {
  direction: StockNotification["type"];
  thresholdType: "price" | "percent";
  targetValue: number;
};

const INITIAL_VALUES: Partial<AlertFormValues> = { thresholdType: "price", direction: "above" };

/** Price lines drawn on a stock's chart, and highlighted once the price reaches them. */
export default function StockAlertsModal({ campaign, stockId, quotes, onClose, onSaved }: StockAlertsModalProps) {
  const { dispatch } = useStore();
  const [saving, setSaving] = useState(false);
  const stock = stockId ? campaign.stocks.find((candidate) => candidate._id === stockId) : undefined;
  const notifications = stock?.notifications ?? [];

  const saveNotifications = async (next: StockNotification[]) => {
    if (!stock?._id) return false;
    // The API replaces the campaign's whole list of stocks, so it is built from this campaign alone.
    const stocks = campaign.stocks.map((candidate) => (candidate._id === stock._id ? { ...candidate, notifications: next } : candidate));

    setSaving(true);
    try {
      const res = await fetch(`/api/campaigns/${campaign._id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ stocks }),
      });

      if (res.ok) {
        const updated: Campaign = await res.json();
        dispatch({ type: "UPDATE_CAMPAIGN", payload: updated });
        onSaved?.(updated);
        return true;
      }

      message.error("Unable to save notification");
      return false;
    } catch (e) {
      console.error("Save notifications error:", e);
      message.error("Unable to save notification");
      return false;
    } finally {
      setSaving(false);
    }
  };

  const addNotification = async (notification: StockNotification) => {
    const saved = await saveNotifications([...notifications, notification]);
    if (saved) message.success("Notification added");
    return saved;
  };

  const deleteNotification = async (index: number) => {
    const saved = await saveNotifications(notifications.filter((_, notificationIndex) => notificationIndex !== index));
    if (saved) message.success("Notification removed");
  };

  return (
    <Modal
      title={<span style={{ fontSize: 18, fontWeight: 600 }}>{stock?.symbol} Chart Alerts</span>}
      open={!!stock}
      onCancel={onClose}
      footer={null}
      width={540}
      className="chart-alert-modal"
      destroyOnHidden>
      {stock && (
        <div style={{ marginTop: 16 }}>
          <Typography.Text type="secondary">
            Percentage alerts use the buy price as the reference: {formatCurrency(stock.buyPrice)}.
          </Typography.Text>

          <AddAlertForm buyPrice={stock.buyPrice} saving={saving} onAdd={addNotification} />

          <Divider titlePlacement="start" style={{ margin: "24px 0 12px" }}>
            <span style={{ fontSize: 14, color: "var(--text-secondary)" }}>Active alerts</span>
          </Divider>

          {notifications.length === 0 ?
            <Empty
              description={<span style={{ color: "var(--text-secondary)" }}>No chart alerts for this stock yet.</span>}
              image={Empty.PRESENTED_IMAGE_SIMPLE}
            />
          : <List
              size="small"
              dataSource={notifications}
              renderItem={(notification, index) => {
                const targetPrice = getNotificationTargetPrice(notification);

                return (
                  <List.Item
                    actions={[
                      <Popconfirm key="delete" title="Delete alert?" onConfirm={() => deleteNotification(index)}>
                        <Button size="small" type="text" danger icon={<DeleteOutlined />} aria-label="Delete alert" />
                      </Popconfirm>,
                    ]}>
                    <List.Item.Meta
                      title={
                        <Space>
                          <Typography.Text strong>{formatNotification(notification)}</Typography.Text>
                          {notificationIsHit(notification, quotes[stock.symbol]?.currentPrice) && <Tag color="red">Hit</Tag>}
                        </Space>
                      }
                      description={`Target chart line: ${targetPrice ? formatCurrency(targetPrice) : "—"}`}
                    />
                  </List.Item>
                );
              }}
              style={{ background: "#0f1629", borderRadius: 8, border: "1px solid #1e2a3a", padding: "0 8px" }}
            />
          }
        </div>
      )}
    </Modal>
  );
}

/** Mounted with the dialog's content, so every opening starts from an empty form. */
function AddAlertForm({
  buyPrice,
  saving,
  onAdd,
}: {
  buyPrice: number;
  saving: boolean;
  onAdd: (notification: StockNotification) => Promise<boolean>;
}) {
  const [form] = Form.useForm<AlertFormValues>();
  const thresholdType = Form.useWatch("thresholdType", form) ?? "price";

  const add = async () => {
    // Invalid fields show their own messages.
    const values = await form.validateFields().catch(() => null);
    if (!values) return;

    const added = await onAdd({
      type: values.direction,
      referencePrice: buyPrice,
      targetPrice: values.thresholdType === "price" ? values.targetValue : undefined,
      targetPercent: values.thresholdType === "percent" ? values.targetValue : undefined,
      createdAt: new Date().toISOString(),
    });
    if (added) form.resetFields();
  };

  return (
    <Form form={form} layout="vertical" initialValues={INITIAL_VALUES} style={{ marginTop: 16 }}>
      <Form.Item name="direction" label="Highlight when price...">
        <Radio.Group>
          <Radio.Button value="above">Goes Above</Radio.Button>
          <Radio.Button value="below">Drops Below</Radio.Button>
        </Radio.Group>
      </Form.Item>

      <Form.Item name="thresholdType" label="Target Type">
        <Radio.Group>
          <Radio value="price">Fixed Price ($)</Radio>
          <Radio value="percent">Percentage from Buy Price (%)</Radio>
        </Radio.Group>
      </Form.Item>

      <Form.Item name="targetValue" label="Value" rules={[{ required: true, message: "Enter a target value" }]}>
        <InputNumber
          prefix={thresholdType === "price" ? "$" : undefined}
          suffix={thresholdType === "percent" ? "%" : undefined}
          style={{ width: "100%" }}
          size="large"
          min={0.01}
          step={thresholdType === "price" ? 0.01 : 0.1}
        />
      </Form.Item>

      <Button type="primary" icon={<BellOutlined />} onClick={add} loading={saving} block>
        Add Chart Alert
      </Button>
    </Form>
  );
}
