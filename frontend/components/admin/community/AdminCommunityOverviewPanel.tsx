"use client";

import { AdminStatCard } from "@/components/admin/AdminStatCard";
import type { AdminCommunityOverview } from "@/services/communityAdminService";

export function AdminCommunityOverviewPanel({
  overview,
  onNavigateTab
}: {
  overview: AdminCommunityOverview;
  onNavigateTab: (tab: string) => void;
}) {
  const { stats, activity } = overview;
  const maxChartVal = Math.max(
    1,
    ...activity.chart.map((d) => Math.max(d.posts, d.comments, d.likes))
  );

  return (
    <div className="csp-inline-2aa4935eccc3">
      {/* Stat Cards */}
      <div className="admin-stats-grid">
        <AdminStatCard label="Community users" value={stats.totalCommunityUsers} detail={`${stats.totalCustomers} customers · ${stats.totalRestaurantOwners} owners · ${stats.totalRiders} riders`} icon="👥" accent="blue" />
        <AdminStatCard label="Published posts" value={stats.totalPublishedPosts} detail={`${stats.totalPosts} non-deleted total`} icon="📸" accent="green" />
        <AdminStatCard label="Uploaded images" value={stats.totalActiveImages} detail={`${stats.totalUploadedImages} total stored`} icon="🖼" accent="blue" />
        <AdminStatCard label="Total comments" value={stats.totalComments} detail={`${stats.totalLikes} total likes recorded`} icon="💬" accent="green" />
        <AdminStatCard label="Follow relationships" value={stats.totalFollowers} detail={`${stats.totalFollowing} following edges`} icon="🔗" accent="blue" />
        <AdminStatCard label="Pending reports" value={stats.pendingReports} detail={`${stats.totalReports} total reports`} icon="🚩" accent={stats.pendingReports > 0 ? "red" : "green"} />
        <AdminStatCard label="Suspended users" value={stats.suspendedUsers} detail={`${stats.restrictedUsers} restricted users`} icon="🛡" accent="amber" />
        <AdminStatCard label="Posts (last 24h)" value={activity.daily.posts} detail={`7d: ${activity.weekly.posts} · 30d: ${activity.monthly.posts} · Likes 24h: ${activity.daily.likes}`} icon="📈" accent="green" />
      </div>

      {/* 7-Day Activity Chart */}
      <section className="admin-activity">
        <div className="admin-section-heading">
          <div>
            <span className="admin-eyebrow">ACTIVITY ANALYTICS</span>
            <h2>7-Day Community Engagement</h2>
          </div>
          <span>Posts · Comments · Likes</span>
        </div>

        <div className="csp-inline-c4f90848044b">
          {activity.chart.map((day) => (
            <div key={day.date} className="csp-inline-6317593c1d67">
              <div className="csp-inline-59b3621561c3">
                <progress
                  className="admin-community-chart-bar posts"
                  value={Math.max(4, Math.round((day.posts / maxChartVal) * 100))}
                  max={100}
                  title={`Posts: ${day.posts}`}
                  aria-label={`Posts: ${day.posts}`}
                />
                <progress
                  className="admin-community-chart-bar comments"
                  value={Math.max(4, Math.round((day.comments / maxChartVal) * 100))}
                  max={100}
                  title={`Comments: ${day.comments}`}
                  aria-label={`Comments: ${day.comments}`}
                />
                <progress
                  className="admin-community-chart-bar likes"
                  value={Math.max(4, Math.round((day.likes / maxChartVal) * 100))}
                  max={100}
                  title={`Likes: ${day.likes}`}
                  aria-label={`Likes: ${day.likes}`}
                />
              </div>
              <small className="csp-inline-a1265090b214">{day.date.slice(5)}</small>
            </div>
          ))}
        </div>
      </section>

      {/* Recent Lists */}
      <div className="csp-inline-da1723071030">
        <section className="admin-activity csp-inline-7498c9d56c4e" >
          <div className="admin-section-heading">
            <div><span className="admin-eyebrow">RECENT USERS</span><h2>New Community Profiles</h2></div>
            <button type="button" className="restaurant-action-secondary" onClick={() => onNavigateTab("users")}>Manage</button>
          </div>
          {overview.recentUsers.length === 0 ? (
            <p className="csp-inline-1cd0a9628f9a">No community profiles yet.</p>
          ) : (
            <div className="admin-activity-list">
              {overview.recentUsers.map((u) => (
                <div key={u.id} className="admin-activity-row csp-inline-9d5ea470332e" >
                  <div className="csp-inline-9830b8685812">
                    <strong>{u.displayName} (@{u.username})</strong>
                    <small>{u.roleBadge} · {u.postsCount} posts · {u.followersCount} followers</small>
                  </div>
                  <span className={`restaurant-status-badge ${u.status.toLowerCase()}`}>{u.status}</span>
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="admin-activity csp-inline-7498c9d56c4e" >
          <div className="admin-section-heading">
            <div><span className="admin-eyebrow">PENDING REPORTS</span><h2>Moderation Queue</h2></div>
            <button type="button" className="restaurant-action-secondary" onClick={() => onNavigateTab("reports")}>Review all</button>
          </div>
          {overview.pendingReportsList.length === 0 ? (
            <p className="csp-inline-1cd0a9628f9a">No pending reports.</p>
          ) : (
            <div className="admin-activity-list">
              {overview.pendingReportsList.map((r) => (
                <div key={r.id} className="admin-activity-row csp-inline-9d5ea470332e" >
                  <div className="csp-inline-9830b8685812">
                    <strong>{r.targetType} · {r.category}</strong>
                    <small>{r.description || "No description provided"}</small>
                  </div>
                  <span className="restaurant-status-badge pending">{r.status}</span>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>

      <div className="csp-inline-da1723071030">
        <section className="admin-activity csp-inline-7498c9d56c4e" >
          <div className="admin-section-heading">
            <div><span className="admin-eyebrow">RECENT POSTS</span><h2>Latest Community Posts</h2></div>
            <button type="button" className="restaurant-action-secondary" onClick={() => onNavigateTab("posts")}>Manage</button>
          </div>
          {overview.recentPosts.length === 0 ? (
            <p className="csp-inline-1cd0a9628f9a">No posts yet.</p>
          ) : (
            <div className="admin-activity-list">
              {overview.recentPosts.map((p) => (
                <div key={p.id} className="admin-activity-row csp-inline-9d5ea470332e" >
                  <div className="csp-inline-9830b8685812">
                    <strong>@{p.author.username} ({p.author.roleBadge})</strong>
                    <small>{p.caption ? p.caption.slice(0, 70) : `${p.images.length} photo(s)`}</small>
                  </div>
                  <span className={`restaurant-status-badge ${p.status.toLowerCase()}`}>{p.status}</span>
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="admin-activity csp-inline-7498c9d56c4e" >
          <div className="admin-section-heading">
            <div><span className="admin-eyebrow">MODERATION LOG</span><h2>Recent Actions</h2></div>
            <button type="button" className="restaurant-action-secondary" onClick={() => onNavigateTab("governance")}>Audit logs</button>
          </div>
          {overview.recentModerationActions.length === 0 ? (
            <p className="csp-inline-1cd0a9628f9a">No moderation actions recorded yet.</p>
          ) : (
            <div className="admin-activity-list">
              {overview.recentModerationActions.map((m) => (
                <div key={m.id} className="admin-activity-row csp-inline-9d5ea470332e" >
                  <div className="csp-inline-9830b8685812">
                    <strong>{m.action} ({m.targetType})</strong>
                    <small>{m.reason}</small>
                  </div>
                  <time>{new Date(m.createdAt).toLocaleDateString()}</time>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
