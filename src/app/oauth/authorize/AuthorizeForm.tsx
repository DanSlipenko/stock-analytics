"use client";

import { Button, Input } from "antd";
import { LockOutlined } from "@ant-design/icons";

type Props = {
  clientName: string;
  /** Host the code is sent back to, e.g. chatgpt.com — the part the user can trust. */
  site: string;
  /** The OAuth request, carried through the form unchanged. */
  fields: Record<string, string>;
  failed: boolean;
};

/**
 * A plain form post rather than fetch: the server answers with a redirect to
 * the app's callback, which the browser has to follow itself.
 */
export default function AuthorizeForm({ clientName, site, fields, failed }: Props) {
  return (
    <div className="login-panel">
      <div className="sidebar-brand">
        <div className="sidebar-brand-icon">S</div>
        <span className="sidebar-brand-text">Finances</span>
      </div>
      <h1 className="login-title">Connect {clientName}</h1>
      <p className="login-subtitle">
        <strong>{site}</strong> wants to read and update your portfolio. Enter your password to allow it.
      </p>
      <form className="authorize-form" method="post" action="/api/oauth/authorize">
        {Object.entries(fields).map(([name, value]) => (
          <input key={name} type="hidden" name={name} value={value} />
        ))}
        <label htmlFor="authorize-password" className="authorize-label">
          Password
        </label>
        <Input.Password
          id="authorize-password"
          name="password"
          prefix={<LockOutlined />}
          size="large"
          autoFocus
          autoComplete="current-password"
          required
          status={failed ? "error" : undefined}
        />
        {failed && <p className="authorize-error">Wrong password</p>}
        <div className="authorize-actions">
          <Button type="primary" htmlType="submit" name="decision" value="allow" shape="round" size="large" block style={{ fontWeight: 600 }}>
            Allow
          </Button>
          <Button type="text" htmlType="submit" name="decision" value="deny" formNoValidate shape="round" size="large" block>
            Cancel
          </Button>
        </div>
      </form>
    </div>
  );
}
