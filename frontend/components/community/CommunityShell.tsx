"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import {
  Bell,
  Bookmark,
  Compass,
  Flame,
  Hash,
  Heart,
  Home,
  PlusSquare,
  Store,
  UserRound,
  UserPlus
} from "lucide-react";
import { Header } from "@/components/layout/Header";
import { useAuth } from "@/components/auth/AuthProvider";
import { apiAssetUrl } from "@/services/apiClient";
import {
  COMMUNITY_NOTIFICATION_COUNT_CHANGED_EVENT,
  COMMUNITY_NOTIFICATION_RECEIVED_EVENT,
  followUser,
  getCommunityConfig,
  getCommunityDiscovery,
  getMyCommunityProfile,
  getUnreadCommunityNotificationCount,
  unfollowUser
} from "@/services/communityService";
import type {
  CommunityHashtagItem,
  CommunityPost,
  CommunityProfile,
  PublicCommunityConfig
} from "@/types/community";
import "./community.css";

export function roleBadgeClass(role: string): string {
  if (role === "RESTAURANT_OWNER" || role === "RESTAURANT") return "community-role-badge community-role-badge--restaurant";
  if (role === "RIDER") return "community-role-badge community-role-badge--rider";
  if (role === "SUPER_ADMIN" || role === "ADMIN") return "community-role-badge community-role-badge--admin";
  return "community-role-badge community-role-badge--customer";
}

export function CommunityShell({
  children,
  showRightSidebar = true,
  onCreatePostClick
}: {
  children: ReactNode;
  showRightSidebar?: boolean;
  onCreatePostClick?: () => void;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const { user, loading: authLoading } = useAuth();

  const [config, setConfig] = useState<PublicCommunityConfig | null>(null);
  const [myProfile, setMyProfile] = useState<CommunityProfile | null>(null);
  const [unreadCount, setUnreadCount] = useState(0);
  const [trendingHashtags, setTrendingHashtags] = useState<CommunityHashtagItem[]>([]);
  const [suggestedProfiles, setSuggestedProfiles] = useState<CommunityProfile[]>([]);
  const [featuredPosts, setFeaturedPosts] = useState<CommunityPost[]>([]);
  const [followBusyId, setFollowBusyId] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    getCommunityConfig(controller.signal)
      .then(setConfig)
      .catch(() => undefined);

    if (showRightSidebar) {
      getCommunityDiscovery(controller.signal)
        .then((d) => {
          setTrendingHashtags(d.trendingHashtags);
          setSuggestedProfiles(d.suggestedProfiles);
          setFeaturedPosts(d.featuredRestaurantPosts);
        })
        .catch(() => undefined);
    }
    return () => controller.abort();
  }, [showRightSidebar, user?.id]);

  useEffect(() => {
    if (authLoading || !user) {
      setMyProfile(null);
      setUnreadCount(0);
      return;
    }
    const controller = new AbortController();
    getMyCommunityProfile(controller.signal).then(setMyProfile).catch(() => undefined);
    getUnreadCommunityNotificationCount(controller.signal).then(setUnreadCount).catch(() => undefined);

    const refreshUnread = () => {
      getUnreadCommunityNotificationCount().then(setUnreadCount).catch(() => undefined);
    };
    window.addEventListener(COMMUNITY_NOTIFICATION_COUNT_CHANGED_EVENT, refreshUnread);
    window.addEventListener(COMMUNITY_NOTIFICATION_RECEIVED_EVENT, refreshUnread);
    return () => {
      controller.abort();
      window.removeEventListener(COMMUNITY_NOTIFICATION_COUNT_CHANGED_EVENT, refreshUnread);
      window.removeEventListener(COMMUNITY_NOTIFICATION_RECEIVED_EVENT, refreshUnread);
    };
  }, [authLoading, user]);

  function requireAuthAndGo(destination: string) {
    if (!user) {
      router.push(`/login?next=${encodeURIComponent(destination)}`);
      return;
    }
    router.push(destination);
  }

  async function toggleSuggestedFollow(target: CommunityProfile) {
    if (!user) {
      router.push(`/login?next=${encodeURIComponent(pathname || "/community")}`);
      return;
    }
    setFollowBusyId(target.userId);
    try {
      if (target.isFollowing) {
        await unfollowUser(target.userId);
      } else {
        await followUser(target.userId);
      }
      setSuggestedProfiles((prev) =>
        prev.map((p) => (p.userId === target.userId ? { ...p, isFollowing: !p.isFollowing } : p))
      );
    } catch {
      // ignored
    } finally {
      setFollowBusyId(null);
    }
  }

  const navItems = [
    { label: "Feed", href: "/community", icon: Home, active: pathname === "/community" },
    { label: "Explore", href: "/community/hashtags", icon: Compass, active: pathname.startsWith("/community/hashtags") },
    {
      label: "Notifications",
      href: "/community/notifications",
      icon: Bell,
      active: pathname === "/community/notifications",
      badge: unreadCount,
      requiresAuth: true
    },
    {
      label: "Liked Posts",
      href: "/community/liked",
      icon: Heart,
      active: pathname === "/community/liked",
      requiresAuth: true
    },
    {
      label: "Saved Posts",
      href: "/community/saved",
      icon: Bookmark,
      active: pathname === "/community/saved",
      requiresAuth: true
    },
    {
      label: "My Profile",
      href: "/community/profile",
      icon: UserRound,
      active: pathname === "/community/profile" || (myProfile && pathname === `/community/profile/${myProfile.username}`),
      requiresAuth: true
    }
  ];

  const activeAnnouncement = config?.announcements?.[0];

  return (
    <div className="commerce-page community-page">
      <Header />
      {config?.announcementBanner && (
        <div className="community-announcement-strip" role="status">
          {config.announcementBanner}
        </div>
      )}
      {!config?.announcementBanner && activeAnnouncement && (
        <div className="community-announcement-strip" role="status">
          <strong>{activeAnnouncement.title}:</strong> {activeAnnouncement.message}
        </div>
      )}
      {config?.maintenanceMode && (
        <div style={{ background: "#fff4e5", borderBottom: "1px solid #f5d09b", color: "#8a4b00", padding: "10px 20px", textAlign: "center", fontSize: 13, fontWeight: 650 }} role="alert">
          {config.maintenanceMessage}
        </div>
      )}

      <div className={`community-shell${showRightSidebar ? "" : " community-shell--single"}`}>
        {/* Mobile Compact Bar */}
        <nav className="community-mobile-nav" aria-label="Community mobile navigation">
          {navItems.map((item) =>
            item.requiresAuth && !user ? (
              <button
                key={item.label}
                type="button"
                className="community-btn-secondary"
                onClick={() => requireAuthAndGo(item.href)}
              >
                <item.icon size={15} /> {item.label}
              </button>
            ) : (
              <Link
                key={item.label}
                href={item.href}
                className={item.active ? "community-btn-primary" : "community-btn-secondary"}
              >
                <item.icon size={15} /> {item.label}
                {item.badge ? ` (${item.badge})` : ""}
              </Link>
            )
          )}
          <button
            type="button"
            className="community-btn-primary"
            onClick={() => {
              if (!user) {
                router.push(`/login?next=${encodeURIComponent("/community?compose=1")}`);
                return;
              }
              if (onCreatePostClick) onCreatePostClick();
              else router.push("/community?compose=1");
            }}
          >
            <PlusSquare size={15} /> Post
          </button>
        </nav>

        {/* Left Sidebar */}
        <aside className="community-sidebar-left" aria-label="Community navigation">
          <div className="community-card">
            <div style={{ marginBottom: 12 }}>
              <span style={{ fontSize: 10, fontWeight: 800, letterSpacing: "1.4px", color: "#087f78" }}>BITEWAY COMMUNITY</span>
              <h2 style={{ margin: "4px 0 0", fontSize: 18, fontWeight: 800 }}>Food Table</h2>
            </div>

            <nav className="community-nav-list">
              {navItems.map((item) =>
                item.requiresAuth && !user ? (
                  <button
                    key={item.label}
                    type="button"
                    className="community-nav-item"
                    onClick={() => requireAuthAndGo(item.href)}
                  >
                    <item.icon size={18} />
                    <span>{item.label}</span>
                  </button>
                ) : (
                  <Link
                    key={item.label}
                    href={item.href}
                    className={`community-nav-item${item.active ? " active" : ""}`}
                  >
                    <item.icon size={18} />
                    <span>{item.label}</span>
                    {Boolean(item.badge && item.badge > 0) && (
                      <span className="community-nav-badge">{item.badge! > 99 ? "99+" : item.badge}</span>
                    )}
                  </Link>
                )
              )}
            </nav>

            <button
              type="button"
              className="community-btn-primary"
              style={{ width: "100%", marginTop: 14 }}
              onClick={() => {
                if (!user) {
                  router.push(`/login?next=${encodeURIComponent("/community?compose=1")}`);
                  return;
                }
                if (onCreatePostClick) onCreatePostClick();
                else router.push("/community?compose=1");
              }}
            >
              <PlusSquare size={17} /> Create Post
            </button>
          </div>

          {user && myProfile ? (
            <Link href="/community/profile" className="community-card" style={{ display: "flex", alignItems: "center", gap: 10, textDecoration: "none", color: "inherit" }}>
              {myProfile.avatarUrl ? (
                <img src={apiAssetUrl(myProfile.avatarUrl)} alt={myProfile.displayName} className="community-avatar" />
              ) : (
                <span className="community-avatar-fallback">{myProfile.displayName.slice(0, 1).toUpperCase()}</span>
              )}
              <div style={{ minWidth: 0 }}>
                <div style={{ fontWeight: 750, fontSize: 13, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                  {myProfile.displayName}
                </div>
                <div style={{ fontSize: 12, color: "var(--bw-muted)" }}>@{myProfile.username}</div>
                <span className={roleBadgeClass(myProfile.communityRole)} style={{ marginTop: 4 }}>
                  {myProfile.roleBadge}
                </span>
              </div>
            </Link>
          ) : !authLoading && !user ? (
            <div className="community-card" style={{ display: "grid", gap: 10 }}>
              <strong style={{ fontSize: 14 }}>Join BiteWay Community</strong>
              <p style={{ margin: 0, fontSize: 12, color: "var(--bw-muted)", lineHeight: 1.5 }}>
                Share food photos, follow favorite kitchens & riders, and discover local cravings.
              </p>
              <Link href={`/login?next=${encodeURIComponent(pathname || "/community")}`} className="community-btn-primary">
                Sign in to participate
              </Link>
            </div>
          ) : null}
        </aside>

        {/* Main Center Content */}
        <main>{children}</main>

        {/* Right Discovery Sidebar */}
        {showRightSidebar && (
          <aside className="community-sidebar-right" aria-label="Trending and suggestions">
            <section className="community-card">
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 12 }}>
                <strong style={{ fontSize: 14, display: "inline-flex", alignItems: "center", gap: 6 }}>
                  <Flame size={16} color="#13b8ac" /> Trending Hashtags
                </strong>
                <Link href="/community/hashtags" style={{ fontSize: 12, fontWeight: 700, color: "#087f78", textDecoration: "none" }}>
                  See all
                </Link>
              </div>
              {trendingHashtags.length === 0 ? (
                <p style={{ margin: 0, fontSize: 12, color: "var(--bw-muted)" }}>No trending hashtags yet.</p>
              ) : (
                <div className="community-hashtags">
                  {trendingHashtags.map((tag) => (
                    <Link
                      key={tag.id}
                      href={`/community/hashtags/${encodeURIComponent(tag.tag)}`}
                      className="community-hashtag-pill"
                    >
                      <Hash size={12} /> {tag.tag} ({tag.postsCount})
                    </Link>
                  ))}
                </div>
              )}
            </section>

            <section className="community-card">
              <strong style={{ fontSize: 14, display: "inline-flex", alignItems: "center", gap: 6, marginBottom: 12 }}>
                <UserPlus size={16} color="#13b8ac" /> Suggested Creators
              </strong>
              {suggestedProfiles.length === 0 ? (
                <p style={{ margin: 0, fontSize: 12, color: "var(--bw-muted)" }}>No suggestions available right now.</p>
              ) : (
                <div style={{ display: "grid", gap: 11 }}>
                  {suggestedProfiles.map((profile) => (
                    <div key={profile.id} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                      <Link
                        href={`/community/profile/${encodeURIComponent(profile.username)}`}
                        style={{ display: "flex", alignItems: "center", gap: 9, minWidth: 0, textDecoration: "none", color: "inherit" }}
                      >
                        {profile.avatarUrl ? (
                          <img src={apiAssetUrl(profile.avatarUrl)} alt={profile.displayName} className="community-avatar" style={{ width: 36, height: 36 }} />
                        ) : (
                          <span className="community-avatar-fallback" style={{ width: 36, height: 36, fontSize: 13 }}>
                            {profile.displayName.slice(0, 1).toUpperCase()}
                          </span>
                        )}
                        <div style={{ minWidth: 0 }}>
                          <div style={{ fontSize: 13, fontWeight: 700, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                            {profile.displayName}
                          </div>
                          <div style={{ fontSize: 11, color: "var(--bw-muted)" }}>
                            @{profile.username} · {profile.roleBadge}
                          </div>
                        </div>
                      </Link>
                      <button
                        type="button"
                        className={profile.isFollowing ? "community-btn-secondary" : "community-btn-primary"}
                        style={{ minHeight: 30, padding: "0 11px", fontSize: 11 }}
                        disabled={followBusyId === profile.userId}
                        onClick={() => void toggleSuggestedFollow(profile)}
                      >
                        {profile.isFollowing ? "Following" : "Follow"}
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </section>

            {featuredPosts.length > 0 && (
              <section className="community-card">
                <strong style={{ fontSize: 14, display: "inline-flex", alignItems: "center", gap: 6, marginBottom: 12 }}>
                  <Store size={16} color="#b45309" /> Featured Kitchen Posts
                </strong>
                <div style={{ display: "grid", gap: 10 }}>
                  {featuredPosts.map((post) => (
                    <Link
                      key={post.id}
                      href={`/community/posts/${encodeURIComponent(post.id)}`}
                      style={{ display: "flex", alignItems: "center", gap: 10, textDecoration: "none", color: "inherit", padding: 6, borderRadius: 12, border: "1px solid var(--bw-border)" }}
                    >
                      {post.images[0] ? (
                        <img
                          src={apiAssetUrl(post.images[0].thumbnailUrl || post.images[0].url)}
                          alt=""
                          style={{ width: 48, height: 48, borderRadius: 10, objectFit: "cover", flex: "none" }}
                        />
                      ) : (
                        <span style={{ width: 48, height: 48, borderRadius: 10, background: "#e6f7f5", display: "grid", placeItems: "center", flex: "none" }}>
                          <Store size={18} color="#087f78" />
                        </span>
                      )}
                      <div style={{ minWidth: 0 }}>
                        <div style={{ fontSize: 12, fontWeight: 750, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                          {post.author.displayName}
                        </div>
                        <div style={{ fontSize: 11, color: "var(--bw-muted)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                          {post.caption || "View food post"}
                        </div>
                      </div>
                    </Link>
                  ))}
                </div>
              </section>
            )}
          </aside>
        )}
      </div>
    </div>
  );
}
