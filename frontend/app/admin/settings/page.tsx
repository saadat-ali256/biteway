"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import { AdminHeader } from "@/components/admin/AdminHeader";
import { AdminSidebar } from "@/components/admin/AdminSidebar";
import { useAuth } from "@/components/auth/AuthProvider";
import { AdminSessionLoading } from "@/components/admin/AdminSessionLoading";
import { logout } from "@/services/authService";
import { getAdminInfrastructure, getPlatformConfig, updateAdminInfrastructure, updatePlatformConfig, type AdminInfrastructureOverview, type AiRuntimeConfig, type PlatformFeatureFlags } from "@/services/marketplaceService";

export default function AdminSettingsPage() {
  const router = useRouter();
  const { user, loading: sessionLoading, clearUser } = useAuth();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const [deliveryFeeDollars, setDeliveryFeeDollars] = useState("0.00");
  const [platformFeePercent, setPlatformFeePercent] = useState("0");
  const [orderingEnabled, setOrderingEnabled] = useState(true);
  const [maintenanceMessage, setMaintenanceMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [configLoaded, setConfigLoaded] = useState(false);
  const [settingsReload, setSettingsReload] = useState(0);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [infra, setInfra] = useState<AdminInfrastructureOverview | null>(null);
  const [featureFlags, setFeatureFlags] = useState<PlatformFeatureFlags | null>(null);
  const [aiRuntimeConfig, setAiRuntimeConfig] = useState<AiRuntimeConfig | null>(null);
  const [infraBusy, setInfraBusy] = useState(false);
  const [infraError, setInfraError] = useState("");
  const [infraNotice, setInfraNotice] = useState("");

  useEffect(() => {
    if (sessionLoading) return;
    if (!user) { router.replace("/login?next=%2Fadmin%2Fsettings"); return; }
    if (user.role !== "SUPER_ADMIN" && user.role !== "ADMIN") return;
    setError("");
    getPlatformConfig()
      .then((cfg) => {
        setDeliveryFeeDollars((cfg.deliveryFeeCents / 100).toFixed(2));
        setPlatformFeePercent(String(cfg.platformFeePercent));
        setOrderingEnabled(cfg.orderingEnabled);
        setMaintenanceMessage(cfg.maintenanceMessage);
        setConfigLoaded(true);
      })
      .catch((err) => setError(err instanceof Error ? err.message : "Unable to load platform settings."));
    if (user.role === "SUPER_ADMIN") {
      setInfraError("");
      getAdminInfrastructure()
        .then((overview) => {
          setInfra(overview);
          setFeatureFlags(overview.featureFlags);
          setAiRuntimeConfig(overview.aiRuntimeConfig);
        })
        .catch((err) => setInfraError(err instanceof Error ? err.message : "Unable to load AI & feature flag controls."));
    }
  }, [router, sessionLoading, settingsReload, user]);

  if (sessionLoading || !user) return <AdminSessionLoading />;
  if (user.role !== "SUPER_ADMIN" && user.role !== "ADMIN") return <main className="admin-gate"><section><span className="admin-gate-icon">403</span><h1>Administrator access required</h1><Link className="admin-primary-button" href="/">Return to BiteWay</Link></section></main>;

  async function signOut() {
    setLoggingOut(true);
    try { await logout(); clearUser(); router.replace("/login"); } finally { setLoggingOut(false); }
  }

  return <div className="admin-shell">
    <AdminSidebar user={user} open={sidebarOpen} onClose={() => setSidebarOpen(false)} onLogout={() => void signOut()} loggingOut={loggingOut} currentSection="settings" />
    <div className="admin-main">
      <AdminHeader user={user} section="Settings" menuOpen={sidebarOpen} onMenuClick={() => setSidebarOpen((o) => !o)} />
      <main className="admin-content bw-dash-view">
        <section className="admin-page-heading">
          <div><span className="admin-eyebrow">PLATFORM CONFIGURATION</span><h1>System Settings</h1><p>Configure delivery fee, platform fee, and ordering availability. Restaurant commission follows configured platform rates.</p></div>
        </section>
        {error && (
          <div className="admin-error" role="alert">
            <div><strong>Settings unavailable</strong><span>{error}</span></div>
            <button type="button" onClick={() => setSettingsReload((c) => c + 1)}>Try again</button>
          </div>
        )}
        {notice && <p className="admin-success" role="status">{notice}</p>}

        <section className="admin-activity">
          <div className="admin-section-heading"><div><span className="admin-eyebrow">FEES &amp; ORDERING</span><h2>Platform Fees &amp; Availability</h2></div></div>
          <form className="admin-payment-filters" onSubmit={async (e: FormEvent) => {
            e.preventDefault();
            setBusy(true); setError(""); setNotice("");
            try {
              const saved = await updatePlatformConfig({
                deliveryFeeCents: Math.round(Number(deliveryFeeDollars) * 100),
                platformFeePercent: Number(platformFeePercent),
                orderingEnabled,
                maintenanceMessage: maintenanceMessage.trim()
              });
              setDeliveryFeeDollars((saved.deliveryFeeCents / 100).toFixed(2));
              setPlatformFeePercent(String(saved.platformFeePercent));
              setNotice("Platform settings saved.");
            } catch (err) {
              setError(err instanceof Error ? err.message : "Unable to save settings.");
            } finally { setBusy(false); }
          }}>
            <label>Delivery fee (USD)<input type="number" min="0" step="0.01" value={deliveryFeeDollars} onChange={(e) => setDeliveryFeeDollars(e.target.value)} required /></label>
            <label>Platform fee (%)<input type="number" min="0" max="50" step="0.1" value={platformFeePercent} onChange={(e) => setPlatformFeePercent(e.target.value)} required /></label>
            <label className="bw-inline-check-md">
              <input type="checkbox" checked={orderingEnabled} onChange={(e) => setOrderingEnabled(e.target.checked)} />
              Ordering enabled
            </label>
            <label>Maintenance notice<input value={maintenanceMessage} onChange={(e) => setMaintenanceMessage(e.target.value)} maxLength={300} placeholder="Optional message when ordering is paused" /></label>
            <button type="submit" className="admin-primary-button" disabled={busy || !configLoaded}>{busy ? "Saving…" : "Save settings"}</button>
          </form>
        </section>

        {user.role === "SUPER_ADMIN" && (
          <section className="admin-activity csp-inline-7510721446d8" >
            <div className="csp-inline-9914947d73f5">
              <span className="admin-eyebrow">SHARED PLATFORM INFRASTRUCTURE</span>
              <h2 className="csp-inline-07ccd04e0198">AI Runtime, Quotas &amp; Feature Flags</h2>
              <p className="csp-inline-b335fe764c67">
                Manage Gemini service limits and platform capabilities. API secrets remain server-side only.
              </p>
            </div>
            {infraError && <div className="admin-error" role="alert"><span>{infraError}</span></div>}
            {infraNotice && <p className="admin-success" role="status">{infraNotice}</p>}

            {infra && (
              <div
                className="csp-inline-2ff2b9fe5cbe"
              >
                <div className="csp-inline-de1acb62e9d1">
                  <small className="csp-inline-c990759284a5">AI Provider &amp; Model</small>
                  <strong>{infra.envStatus.provider} / {infra.envStatus.model}</strong>
                </div>
                <div className="csp-inline-de1acb62e9d1">
                  <small className="csp-inline-c990759284a5">Server Env Status</small>
                  <strong>{infra.envStatus.apiKeyConfigured ? "Key Configured" : "Key Missing"} · {infra.envStatus.envEnabled ? "Enabled" : "Disabled"}</strong>
                </div>
                <div className="csp-inline-de1acb62e9d1">
                  <small className="csp-inline-c990759284a5">24h AI Requests &amp; Tokens</small>
                  <strong>{infra.usage24h.total} total ({infra.usage24h.cached} cached, {infra.usage24h.fallback + infra.usage24h.error} fallback/err, {infra.usage24h.rateLimited} rate-limited)</strong>
                  <small className="csp-inline-2de6cf54e77e">Tokens: {infra.usage24h.promptTokens ?? 0} in / {infra.usage24h.outputTokens ?? 0} out</small>
                </div>
              </div>
            )}

            {featureFlags && aiRuntimeConfig && (
              <form
                onSubmit={async (e: FormEvent) => {
                  e.preventDefault();
                  setInfraBusy(true);
                  setInfraError("");
                  setInfraNotice("");
                  try {
                    const updated = await updateAdminInfrastructure({ featureFlags, aiRuntimeConfig });
                    setFeatureFlags(updated.featureFlags);
                    setAiRuntimeConfig(updated.aiRuntimeConfig);
                    setInfra((prev) => (prev ? { ...prev, featureFlags: updated.featureFlags, aiRuntimeConfig: updated.aiRuntimeConfig } : prev));
                    setInfraNotice("AI & platform feature flags saved.");
                  } catch (err) {
                    setInfraError(err instanceof Error ? err.message : "Unable to update AI & feature flag controls.");
                  } finally {
                    setInfraBusy(false);
                  }
                }}
              >
                <div
                  className="csp-inline-4e3a5d5fb439"
                >
                  {(
                    [
                      ["globalSearchEnabled", "Global Search Enabled"],
                      ["aiSearchEnabled", "AI Smart Search"],
                      ["aiFoodAssistantEnabled", "AI Food & Support Assistant"],
                      ["aiOwnerAssistantEnabled", "AI Restaurant Owner Assistant"],
                      ["aiRiderAssistantEnabled", "AI Rider Assistant"],
                      ["liveChatEnabled", "Live Order Chat"],
                      ["rewardsEnabled", "Customer Rewards & Loyalty"]
                    ] as Array<[keyof PlatformFeatureFlags, string]>
                  ).map(([key, label]) => (
                    <label key={key} className="bw-inline-check-md">
                      <input
                        type="checkbox"
                        checked={featureFlags[key]}
                        onChange={(e) => setFeatureFlags({ ...featureFlags, [key]: e.target.checked })}
                      />
                      {label}
                    </label>
                  ))}
                  <label className="bw-inline-check-md">
                    <input
                      type="checkbox"
                      checked={aiRuntimeConfig.enabled}
                      onChange={(e) => setAiRuntimeConfig({ ...aiRuntimeConfig, enabled: e.target.checked })}
                    />
                    Master AI Runtime Toggle
                  </label>
                </div>

                <div className="admin-payment-filters">
                  <label>
                    Hourly AI Limit / User
                    <input
                      type="number"
                      min={1}
                      max={300}
                      value={aiRuntimeConfig.hourlyRequestLimitPerUser}
                      onChange={(e) => setAiRuntimeConfig({ ...aiRuntimeConfig, hourlyRequestLimitPerUser: Number(e.target.value) })}
                      required
                    />
                  </label>
                  <label>
                    Daily AI Limit / User
                    <input
                      type="number"
                      min={1}
                      max={1000}
                      value={aiRuntimeConfig.dailyRequestLimitPerUser}
                      onChange={(e) => setAiRuntimeConfig({ ...aiRuntimeConfig, dailyRequestLimitPerUser: Number(e.target.value) })}
                      required
                    />
                  </label>
                  <label>
                    Cache TTL (seconds)
                    <input
                      type="number"
                      min={0}
                      max={86400}
                      value={aiRuntimeConfig.cacheTtlSeconds}
                      onChange={(e) => setAiRuntimeConfig({ ...aiRuntimeConfig, cacheTtlSeconds: Number(e.target.value) })}
                      required
                    />
                  </label>
                  <label>
                    AI Timeout (ms)
                    <input
                      type="number"
                      min={2000}
                      max={30000}
                      step={500}
                      value={aiRuntimeConfig.requestTimeoutMs}
                      onChange={(e) => setAiRuntimeConfig({ ...aiRuntimeConfig, requestTimeoutMs: Number(e.target.value) })}
                      required
                    />
                  </label>
                  <button type="submit" className="admin-primary-button" disabled={infraBusy}>
                    {infraBusy ? "Saving…" : "Save AI & feature flags"}
                  </button>
                </div>
              </form>
            )}
            {infra?.recentRequests && infra.recentRequests.length > 0 && (
              <div className="csp-inline-7510721446d8">
                <h3 className="csp-inline-968dc7c40a2f">Recent AI Request Logs ({infra.recentRequests.length})</h3>
                <div className="restaurant-table-wrap">
                  <table className="admin-restaurant-table">
                    <thead>
                      <tr><th>Feature</th><th>Model</th><th>Status</th><th>Latency</th><th>Tokens</th><th>Error</th><th>Timestamp</th></tr>
                    </thead>
                    <tbody>
                      {infra.recentRequests.map((reqLog) => (
                        <tr key={reqLog.id}>
                          <td data-label="Feature"><strong>{reqLog.feature}</strong></td>
                          <td data-label="Model">{reqLog.model}</td>
                          <td data-label="Status">{reqLog.status}{reqLog.cached ? " (cached)" : ""}</td>
                          <td data-label="Latency">{reqLog.latencyMs} ms</td>
                          <td data-label="Tokens">{reqLog.promptTokens} / {reqLog.outputTokens}</td>
                          <td data-label="Error">{reqLog.errorCode || "—"}</td>
                          <td data-label="Timestamp">{new Date(reqLog.createdAt).toLocaleString()}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </section>
        )}
      </main>
    </div>
  </div>;
}
