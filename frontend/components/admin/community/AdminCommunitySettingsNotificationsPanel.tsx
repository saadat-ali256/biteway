"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  adminGetCommunitySettings,
  adminGetNotificationActivity,
  adminSendAnnouncement,
  adminToggleAnnouncement,
  adminUpdateCommunitySettings,
  type AdminCommunitySettings
} from "@/services/communityAdminService";

export function AdminCommunitySettingsNotificationsPanel({ initialMode = "settings" }: { initialMode?: "settings" | "notifications" }) {
  const [mode, setMode] = useState<"settings" | "notifications">(initialMode);
  useEffect(() => { setMode(initialMode); }, [initialMode]);

  const [settings, setSettings] = useState<AdminCommunitySettings | null>(null);
  const [blockedHashtagsText, setBlockedHashtagsText] = useState("");
  const [blockedKeywordsText, setBlockedKeywordsText] = useState("");

  const [notifData, setNotifData] = useState<any | null>(null);
  const [annTitle, setAnnTitle] = useState("");
  const [annMessage, setAnnMessage] = useState("");
  const [annRoles, setAnnRoles] = useState<string[]>(["CUSTOMER", "RESTAURANT_OWNER", "RIDER"]);

  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const [s, n] = await Promise.all([adminGetCommunitySettings(), adminGetNotificationActivity()]);
      setSettings(s);
      setBlockedHashtagsText(s.blockedHashtags.join(", "));
      setBlockedKeywordsText(s.blockedKeywords.join(", "));
      setNotifData(n);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to load configuration.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function saveSettings(e: FormEvent) {
    e.preventDefault();
    if (!settings) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const saved = await adminUpdateCommunitySettings({
        ...settings,
        blockedHashtags: blockedHashtagsText.split(",").map((t) => t.trim().replace(/^#+/, "").toLowerCase()).filter(Boolean),
        blockedKeywords: blockedKeywordsText.split(",").map((k) => k.trim().toLowerCase()).filter(Boolean),
        reason: "Super Admin updated community settings"
      });
      setSettings(saved);
      setNotice("Community settings saved and active on backend.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to save settings.");
    } finally {
      setBusy(false);
    }
  }

  async function sendAnnouncement(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await adminSendAnnouncement({ title: annTitle, message: annMessage, targetRoles: annRoles, isVisible: true });
      setAnnTitle("");
      setAnnMessage("");
      setNotice("Community announcement sent.");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to send announcement.");
    } finally {
      setBusy(false);
    }
  }

  function toggleFormat(fmt: string) {
    if (!settings) return;
    const exists = settings.allowedImageFormats.includes(fmt);
    const next = exists ? settings.allowedImageFormats.filter((f) => f !== fmt) : [...settings.allowedImageFormats, fmt];
    if (next.length > 0) setSettings({ ...settings, allowedImageFormats: next });
  }

  return (
    <div className="admin-restaurant-panel">
      <div className="restaurant-toolbar">
        <div>
          <h2>{mode === "settings" ? "Community Settings Management" : "Notifications & Announcements"}</h2>
          <p>{mode === "settings" ? "All limits, permissions, moderation rules, and maintenance mode persist in MongoDB." : "Dispatch community announcements and monitor notification delivery."}</p>
        </div>
        <div className="restaurant-filters">
          <button type="button" className={mode === "settings" ? "restaurant-action-approve" : "restaurant-action-secondary"} onClick={() => setMode("settings")}>Settings</button>
          <button type="button" className={mode === "notifications" ? "restaurant-action-approve" : "restaurant-action-secondary"} onClick={() => setMode("notifications")}>Notifications & Announcements</button>
        </div>
      </div>

      {error && <div className="admin-error" style={{ margin: 16 }} role="alert"><span>{error}</span></div>}
      {notice && <div className="restaurant-success"><span>✓</span> {notice} <button type="button" onClick={() => setNotice("")}>×</button></div>}

      {loading ? (
        <div style={{ padding: 20 }}>Loading…</div>
      ) : mode === "settings" && settings ? (
        <form onSubmit={(e) => void saveSettings(e)} style={{ padding: 20, display: "grid", gap: 16 }}>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 12 }}>
            <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13 }}>
              <input type="checkbox" checked={settings.publicFeedVisible} onChange={(e) => setSettings({ ...settings, publicFeedVisible: e.target.checked })} />
              Public feed visible to logged-out visitors
            </label>
            <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13 }}>
              <input type="checkbox" checked={settings.allowComments} onChange={(e) => setSettings({ ...settings, allowComments: e.target.checked })} />
              Allow comments & replies
            </label>
            <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13 }}>
              <input type="checkbox" checked={settings.allowFollows} onChange={(e) => setSettings({ ...settings, allowFollows: e.target.checked })} />
              Allow follow relationships
            </label>
            <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13 }}>
              <input type="checkbox" checked={settings.maintenanceMode} onChange={(e) => setSettings({ ...settings, maintenanceMode: e.target.checked })} />
              Community Maintenance Mode
            </label>
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: 12 }}>
            <label className="restaurant-reason-field"><span>Max image size (MB)</span>
              <input className="bw-input" type="number" min={1} max={20} value={settings.maxImageSizeMb} onChange={(e) => setSettings({ ...settings, maxImageSizeMb: Number(e.target.value) })} />
            </label>
            <label className="restaurant-reason-field"><span>Max images per post</span>
              <input className="bw-input" type="number" min={1} max={12} value={settings.maxImagesPerPost} onChange={(e) => setSettings({ ...settings, maxImagesPerPost: Number(e.target.value) })} />
            </label>
            <label className="restaurant-reason-field"><span>Max caption length</span>
              <input className="bw-input" type="number" min={50} max={5000} value={settings.maxCaptionLength} onChange={(e) => setSettings({ ...settings, maxCaptionLength: Number(e.target.value) })} />
            </label>
            <label className="restaurant-reason-field"><span>Max hashtags per post</span>
              <input className="bw-input" type="number" min={1} max={30} value={settings.maxHashtagsPerPost} onChange={(e) => setSettings({ ...settings, maxHashtagsPerPost: Number(e.target.value) })} />
            </label>
            <label className="restaurant-reason-field"><span>Auto-hide post after N reports (0 = off)</span>
              <input className="bw-input" type="number" min={0} max={100} value={settings.autoHideOnReportCount} onChange={(e) => setSettings({ ...settings, autoHideOnReportCount: Number(e.target.value) })} />
            </label>
          </div>

          <div style={{ display: "grid", gap: 8 }}>
            <strong style={{ fontSize: 12 }}>Allowed Image Formats</strong>
            <div style={{ display: "flex", flexWrap: "wrap", gap: "10px 16px" }}>
              {["image/jpeg", "image/png", "image/webp"].map((fmt) => (
                <label key={fmt} style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12 }}>
                  <input type="checkbox" checked={settings.allowedImageFormats.includes(fmt)} onChange={() => toggleFormat(fmt)} />
                  {fmt}
                </label>
              ))}
            </div>
          </div>

          <div style={{ display: "grid", gap: 8 }}>
            <strong style={{ fontSize: 12 }}>Posting Permissions by Role</strong>
            <div style={{ display: "flex", flexWrap: "wrap", gap: "10px 16px" }}>
              <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12 }}>
                <input type="checkbox" checked={settings.postingPermissions.customer} onChange={(e) => setSettings({ ...settings, postingPermissions: { ...settings.postingPermissions, customer: e.target.checked } })} /> Customers
              </label>
              <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12 }}>
                <input type="checkbox" checked={settings.postingPermissions.restaurantOwner} onChange={(e) => setSettings({ ...settings, postingPermissions: { ...settings.postingPermissions, restaurantOwner: e.target.checked } })} /> Restaurant Owners
              </label>
              <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12 }}>
                <input type="checkbox" checked={settings.postingPermissions.rider} onChange={(e) => setSettings({ ...settings, postingPermissions: { ...settings.postingPermissions, rider: e.target.checked } })} /> Riders
              </label>
            </div>
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", gap: 12 }}>
            <label className="restaurant-reason-field"><span>Posts / hour limit</span>
              <input className="bw-input" type="number" min={1} max={200} value={settings.rateLimits.postsPerHour} onChange={(e) => setSettings({ ...settings, rateLimits: { ...settings.rateLimits, postsPerHour: Number(e.target.value) } })} />
            </label>
            <label className="restaurant-reason-field"><span>Comments / hour limit</span>
              <input className="bw-input" type="number" min={1} max={500} value={settings.rateLimits.commentsPerHour} onChange={(e) => setSettings({ ...settings, rateLimits: { ...settings.rateLimits, commentsPerHour: Number(e.target.value) } })} />
            </label>
            <label className="restaurant-reason-field"><span>Likes / minute limit</span>
              <input className="bw-input" type="number" min={1} max={500} value={settings.rateLimits.likesPerMinute} onChange={(e) => setSettings({ ...settings, rateLimits: { ...settings.rateLimits, likesPerMinute: Number(e.target.value) } })} />
            </label>
            <label className="restaurant-reason-field"><span>Reports / hour limit</span>
              <input className="bw-input" type="number" min={1} max={200} value={settings.rateLimits.reportsPerHour} onChange={(e) => setSettings({ ...settings, rateLimits: { ...settings.rateLimits, reportsPerHour: Number(e.target.value) } })} />
            </label>
          </div>

          <label className="restaurant-reason-field"><span>Blocked Hashtags (comma separated)</span>
            <input className="bw-input" value={blockedHashtagsText} onChange={(e) => setBlockedHashtagsText(e.target.value)} placeholder="spamtag, badtag" />
          </label>
          <label className="restaurant-reason-field"><span>Blocked Moderation Keywords (comma separated)</span>
            <input className="bw-input" value={blockedKeywordsText} onChange={(e) => setBlockedKeywordsText(e.target.value)} placeholder="scamword, bannedterm" />
          </label>
          <label className="restaurant-reason-field"><span>Global Announcement Banner (top of community feed)</span>
            <input className="bw-input" value={settings.announcementBanner} onChange={(e) => setSettings({ ...settings, announcementBanner: e.target.value })} maxLength={300} />
          </label>
          <label className="restaurant-reason-field"><span>Maintenance Mode Message</span>
            <input className="bw-input" value={settings.maintenanceMessage} onChange={(e) => setSettings({ ...settings, maintenanceMessage: e.target.value })} maxLength={300} />
          </label>

          <div>
            <button type="submit" className="restaurant-action-approve" disabled={busy}>{busy ? "Saving…" : "Save community settings"}</button>
          </div>
        </form>
      ) : notifData ? (
        <div style={{ padding: 20, display: "grid", gap: 18 }}>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(120px, 1fr))", gap: 10 }}>
            <div className="restaurant-detail-field"><span>Total Sent</span><strong>{notifData.summary.totalSent}</strong></div>
            <div className="restaurant-detail-field"><span>Delivered</span><strong>{notifData.summary.totalDelivered}</strong></div>
            <div className="restaurant-detail-field"><span>Failed</span><strong>{notifData.summary.totalFailed}</strong></div>
            <div className="restaurant-detail-field"><span>Read</span><strong>{notifData.summary.totalRead}</strong></div>
          </div>

          <form onSubmit={(e) => void sendAnnouncement(e)} className="admin-activity" style={{ marginTop: 0, display: "grid", gap: 10 }}>
            <h3 style={{ margin: 0 }}>Send Community Announcement</h3>
            <input className="bw-input" value={annTitle} onChange={(e) => setAnnTitle(e.target.value)} placeholder="Announcement title" required />
            <textarea className="bw-input" style={{ minHeight: 75, padding: 10 }} value={annMessage} onChange={(e) => setAnnMessage(e.target.value)} placeholder="Announcement message…" required />
            <div style={{ display: "flex", gap: 14, flexWrap: "wrap" }}>
              {["CUSTOMER", "RESTAURANT_OWNER", "RIDER"].map((r) => (
                <label key={r} style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12 }}>
                  <input
                    type="checkbox"
                    checked={annRoles.includes(r)}
                    onChange={() => setAnnRoles((prev) => prev.includes(r) ? prev.filter((x) => x !== r) : [...prev, r])}
                  />
                  {r}
                </label>
              ))}
            </div>
            <div><button type="submit" className="restaurant-action-approve" disabled={busy}>Send announcement</button></div>
          </form>

          <section>
            <h3>Announcements ({notifData.announcements.length})</h3>
            <div className="restaurant-table-wrap">
              <table className="admin-restaurant-table">
                <thead><tr><th>Title & Message</th><th>Delivered</th><th>Visibility</th><th>Action</th></tr></thead>
                <tbody>
                  {notifData.announcements.map((a: any) => (
                    <tr key={a.id}>
                      <td data-label="Announcement"><strong>{a.title}</strong><small>{a.message}</small></td>
                      <td data-label="Delivered">{a.deliveredCount}/{a.recipientCount}</td>
                      <td data-label="Visibility">{a.isVisible ? "Visible" : "Hidden"}</td>
                      <td data-label="Action">
                        <button
                          type="button"
                          className="restaurant-action-secondary"
                          onClick={async () => {
                            await adminToggleAnnouncement(a.id, !a.isVisible);
                            await load();
                          }}
                        >
                          {a.isVisible ? "Hide" : "Show"}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          {notifData.failedRecords.length > 0 && (
            <section>
              <h3>Failed Notification Records ({notifData.failedRecords.length})</h3>
              <div className="restaurant-table-wrap">
                <table className="admin-restaurant-table">
                  <thead><tr><th>Type</th><th>Title</th><th>Reason</th><th>Date</th></tr></thead>
                  <tbody>
                    {notifData.failedRecords.map((f: any) => (
                      <tr key={f.id}><td data-label="Type">{f.type}</td><td data-label="Title">{f.title}</td><td data-label="Reason">{f.failureReason}</td><td data-label="Date">{new Date(f.createdAt).toLocaleString()}</td></tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}
        </div>
      ) : null}
    </div>
  );
}
