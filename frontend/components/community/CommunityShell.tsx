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
import { AssetImage } from "@/components/common/AssetImage";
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
        <div className="csp-inline-91eec0b5489c" role="alert">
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
            <div className="csp-inline-6e82ebe0bbb8">
              <span className="csp-inline-48b599fd7256">BITEWAY COMMUNITY</span>
              <h2 className="csp-inline-fb307be6a227">Food Table</h2>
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
              className="community-btn-primary csp-inline-6a08ed76a0d2"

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
            <Link href="/community/profile" className="community-card csp-inline-16e9c00d49ea" >
              {myProfile.avatarUrl ? (
                <AssetImage
                  path={myProfile.avatarUrl}
                  alt={myProfile.displayName}
                  className="community-avatar"
                  fallback={<span className="community-avatar-fallback">{myProfile.displayName.slice(0, 1).toUpperCase()}</span>}
                />
              ) : (
                <span className="community-avatar-fallback">{myProfile.displayName.slice(0, 1).toUpperCase()}</span>
              )}
              <div className="community-creator-meta">
                <div className="csp-inline-b17a5d73b953">
                  {myProfile.displayName}
                </div>
                <div className="csp-inline-1cd0a9628f9a">@{myProfile.username}</div>
                <span className={[(roleBadgeClass(myProfile.communityRole)), "csp-inline-726d78cefc80"].filter(Boolean).join(" ")} >
                  {myProfile.roleBadge}
                </span>
              </div>
            </Link>
          ) : !authLoading && !user ? (
            <div className="community-card csp-inline-bb1badad51b4" >
              <strong className="csp-inline-7fced492d671">Join BiteWay Community</strong>
              <p className="csp-inline-82785a7d8142">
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
              <div className="csp-inline-2373f07fe007">
                <strong className="csp-inline-8e4466963cf3">
                  <Flame size={16} color="#13b8ac" /> Trending Hashtags
                </strong>
                <Link href="/community/hashtags" className="csp-inline-6cb911afed1b">
                  See all
                </Link>
              </div>
              {trendingHashtags.length === 0 ? (
                <p className="csp-inline-b7185fde9d4d">No trending hashtags yet.</p>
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
              <strong className="csp-inline-dac6bef3d9ad">
                <UserPlus size={16} color="#13b8ac" /> Suggested Creators
              </strong>
              {suggestedProfiles.length === 0 ? (
                <p className="csp-inline-b7185fde9d4d">No suggestions available right now.</p>
              ) : (
                <div className="community-creators-list">
                  {suggestedProfiles.map((profile) => (
                    <div key={profile.id} className="community-creator-row">
                      <Link
                        href={`/community/profile/${encodeURIComponent(profile.username)}`}
                        className="community-creator-link"
                      >
                        {profile.avatarUrl ? (
                          <AssetImage
                            path={profile.avatarUrl}
                            alt={profile.displayName}
                            className="community-avatar csp-inline-b4aa71dbc46f"
                            fallback={
                              <span className="community-avatar-fallback csp-inline-9f6d71ab1d48">
                                {profile.displayName.slice(0, 1).toUpperCase()}
                              </span>
                            }
                          />
                        ) : (
                          <span className="community-avatar-fallback csp-inline-9f6d71ab1d48" >
                            {profile.displayName.slice(0, 1).toUpperCase()}
                          </span>
                        )}
                        <div className="community-creator-meta">
                          <div className="csp-inline-82984ae88df5">
                            {profile.displayName}
                          </div>
                          <div className="csp-inline-cd7646a033af">
                            @{profile.username} · {profile.roleBadge}
                          </div>
                        </div>
                      </Link>
                      <button
                        type="button"
                        className={[(profile.isFollowing ? "community-btn-secondary" : "community-btn-primary"), "csp-inline-b8993619e532 community-creator-follow"].filter(Boolean).join(" ")}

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
                <strong className="csp-inline-dac6bef3d9ad">
                  <Store size={16} color="#b45309" /> Featured Kitchen Posts
                </strong>
                <div className="community-featured-list">
                  {featuredPosts.map((post) => {
                    const fallbackThumb = (
                      <span className="csp-inline-58405fb3405a">
                        <Store size={18} color="#087f78" />
                      </span>
                    );
                    return (
                      <Link
                        key={post.id}
                        href={`/community/posts/${encodeURIComponent(post.id)}`}
                        className="community-featured-item"
                      >
                        {post.images[0] ? (
                          <AssetImage
                            path={post.images[0].thumbnailUrl || post.images[0].url}
                            alt=""
                            className="csp-inline-3ae8b87e43b9"
                            fallback={fallbackThumb}
                          />
                        ) : (
                          fallbackThumb
                        )}
                        <div className="community-featured-meta">
                          <div className="csp-inline-24a6ed18b8dc">
                            {post.author.displayName}
                          </div>
                          <div className="csp-inline-77dde2f4de24">
                            {post.caption || "View food post"}
                          </div>
                        </div>
                      </Link>
                    );
                  })}
                </div>
              </section>
            )}
          </aside>
        )}
      </div>
    </div>
  );
}
