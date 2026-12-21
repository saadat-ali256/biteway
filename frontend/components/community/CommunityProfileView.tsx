"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useState, type ChangeEvent, type FormEvent } from "react";
import { Ban, Bookmark, Calendar, Camera, Edit3, Flag, Heart, PlusSquare, ShieldOff, Store, UserMinus, X } from "lucide-react";
import { useAuth } from "@/components/auth/AuthProvider";
import { AssetImage } from "@/components/common/AssetImage";
import { apiAssetUrl } from "@/services/apiClient";
import {
  blockUser,
  checkUsernameAvailability,
  followUser,
  getBlockedUsers,
  getFollowers,
  getFollowing,
  getMyCommunityProfile,
  getProfilePosts,
  getPublicProfile,
  removeFollower,
  unblockUser,
  unfollowUser,
  updateMyCommunityProfile,
  uploadMyAvatar,
  uploadMyCover
} from "@/services/communityService";
import type { CommunityPost, CommunityProfile } from "@/types/community";
import { CommunityPostCard } from "./CommunityPostCard";
import { CommunityShell, roleBadgeClass } from "./CommunityShell";
import { PostComposerModal } from "./PostComposerModal";
import { ReportModal } from "./ReportModal";

export function CommunityProfileView({ identifier }: { identifier?: string }) {
  const router = useRouter();
  const pathname = usePathname();
  const { user, loading: authLoading } = useAuth();

  const [profile, setProfile] = useState<CommunityProfile | null>(null);
  const [posts, setPosts] = useState<CommunityPost[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [followBusy, setFollowBusy] = useState(false);

  const [editOpen, setEditOpen] = useState(false);
  const [displayName, setDisplayName] = useState("");
  const [username, setUsername] = useState("");
  const [bio, setBio] = useState("");
  const [usernameStatus, setUsernameStatus] = useState<{ checking: boolean; available?: boolean; reason?: string }>({ checking: false });
  const [editBusy, setEditBusy] = useState(false);
  const [editError, setEditError] = useState("");
  const [avatarProgress, setAvatarProgress] = useState<number | null>(null);
  const [coverProgress, setCoverProgress] = useState<number | null>(null);

  const [composerOpen, setComposerOpen] = useState(false);
  const [editingPost, setEditingPost] = useState<CommunityPost | null>(null);
  const [reportOpen, setReportOpen] = useState(false);

  const [connectionsModal, setConnectionsModal] = useState<"followers" | "following" | null>(null);
  const [connections, setConnections] = useState<CommunityProfile[]>([]);
  const [connectionsLoading, setConnectionsLoading] = useState(false);

  const [blockBusy, setBlockBusy] = useState(false);
  const [blockedModalOpen, setBlockedModalOpen] = useState(false);
  const [blockedList, setBlockedList] = useState<CommunityProfile[]>([]);
  const [blockedLoading, setBlockedLoading] = useState(false);

  const load = useCallback(async (signal?: AbortSignal) => {
    setLoading(true);
    setError("");
    try {
      const prof = identifier
        ? await getPublicProfile(identifier, signal)
        : await getMyCommunityProfile(signal);
      if (signal?.aborted) return;
      setProfile(prof);
      setDisplayName(prof.displayName);
      setUsername(prof.username);
      setBio(prof.bio);

      const postRes = await getProfilePosts(prof.username, 1, 20, signal);
      if (!signal?.aborted) setPosts(postRes.posts);
    } catch (err) {
      if (err instanceof Error && err.name === "AbortError") return;
      setError(err instanceof Error ? err.message : "Unable to load profile.");
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, [identifier]);

  useEffect(() => {
    if (authLoading) return;
    if (!identifier && !user) {
      router.replace(`/login?next=${encodeURIComponent("/community/profile")}`);
      return;
    }
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [authLoading, identifier, user, load, router]);

  async function handleFollowToggle() {
    if (!profile) return;
    if (!user) {
      router.push(`/login?next=${encodeURIComponent(pathname || `/community/profile/${profile.username}`)}`);
      return;
    }
    setFollowBusy(true);
    try {
      const res = profile.isFollowing
        ? await unfollowUser(profile.userId)
        : await followUser(profile.userId);
      setProfile((prev) =>
        prev ? { ...prev, isFollowing: res.following, followersCount: res.followersCount } : prev
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to update follow.");
    } finally {
      setFollowBusy(false);
    }
  }

  async function handleUsernameChange(value: string) {
    setUsername(value);
    const clean = value.trim().toLowerCase().replace(/^@+/, "");
    if (!profile || clean === profile.username) {
      setUsernameStatus({ checking: false, available: true });
      return;
    }
    setUsernameStatus({ checking: true });
    try {
      const check = await checkUsernameAvailability(clean);
      setUsernameStatus({ checking: false, available: check.available, reason: check.reason });
    } catch {
      setUsernameStatus({ checking: false });
    }
  }

  async function handleSaveProfile(e: FormEvent) {
    e.preventDefault();
    setEditBusy(true);
    setEditError("");
    try {
      const updated = await updateMyCommunityProfile({
        displayName: displayName.trim(),
        username: username.trim().toLowerCase().replace(/^@+/, ""),
        bio: bio.trim()
      });
      setProfile(updated);
      setEditOpen(false);
      if (identifier && updated.username !== identifier) {
        router.replace(`/community/profile/${encodeURIComponent(updated.username)}`);
      }
    } catch (err) {
      setEditError(err instanceof Error ? err.message : "Unable to save profile.");
    } finally {
      setEditBusy(false);
    }
  }

  async function handleAvatarUpload(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setEditError("");
    setAvatarProgress(5);
    try {
      const updated = await uploadMyAvatar(file, setAvatarProgress);
      setProfile(updated);
    } catch (err) {
      setEditError(err instanceof Error ? err.message : "Unable to upload profile picture.");
    } finally {
      setAvatarProgress(null);
    }
  }

  async function handleCoverUpload(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setEditError("");
    setCoverProgress(5);
    try {
      const updated = await uploadMyCover(file, setCoverProgress);
      setProfile(updated);
    } catch (err) {
      setEditError(err instanceof Error ? err.message : "Unable to upload cover image.");
    } finally {
      setCoverProgress(null);
    }
  }

  async function openConnections(type: "followers" | "following") {
    if (!profile) return;
    setConnectionsModal(type);
    setConnectionsLoading(true);
    try {
      const res = type === "followers"
        ? await getFollowers(profile.username, 1)
        : await getFollowing(profile.username, 1);
      setConnections(res.users);
    } catch {
      setConnections([]);
    } finally {
      setConnectionsLoading(false);
    }
  }

  async function handleRemoveFollower(followerUserId: string) {
    if (!profile) return;
    try {
      await removeFollower(followerUserId);
      setConnections((prev) => prev.filter((u) => u.userId !== followerUserId));
      setProfile((prev) => (prev ? { ...prev, followersCount: Math.max(0, prev.followersCount - 1) } : prev));
    } catch {
      // ignored
    }
  }

  async function handleBlockToggle() {
    if (!profile) return;
    if (!user) {
      router.push(`/login?next=${encodeURIComponent(pathname || `/community/profile/${profile.username}`)}`);
      return;
    }
    setBlockBusy(true);
    try {
      if (profile.isBlocked) {
        await unblockUser(profile.userId);
        setProfile((prev) => (prev ? { ...prev, isBlocked: false } : prev));
        const postRes = await getProfilePosts(profile.username, 1, 20);
        setPosts(postRes.posts);
      } else {
        await blockUser(profile.userId);
        setProfile((prev) => (prev ? { ...prev, isBlocked: true, isFollowing: false } : prev));
        setPosts([]);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to update block status.");
    } finally {
      setBlockBusy(false);
    }
  }

  async function openBlockedModal() {
    setBlockedModalOpen(true);
    setBlockedLoading(true);
    try {
      const res = await getBlockedUsers(1);
      setBlockedList(res.users);
    } catch {
      setBlockedList([]);
    } finally {
      setBlockedLoading(false);
    }
  }

  return (
    <CommunityShell
      onCreatePostClick={() => {
        if (!user) {
          router.push(`/login?next=${encodeURIComponent("/community?compose=1")}`);
          return;
        }
        setEditingPost(null);
        setComposerOpen(true);
      }}
    >
      {loading && (
        <div className="community-card">
          <div className="community-skeleton csp-inline-5ca4783f8b32"  />
          <div className="community-skeleton csp-inline-c3d3d11079ff"  />
        </div>
      )}

      {!loading && error && (
        <div className="community-card" role="alert">
          <h2 className="csp-inline-4b360484c0ef">Profile unavailable</h2>
          <p className="csp-inline-8832150fc69f">{error}</p>
          <Link href="/community" className="community-btn-primary">Back to Community</Link>
        </div>
      )}

      {!loading && profile && (
        <>
          <section className="community-profile-hero" aria-label={`${profile.displayName} community profile`}>
            <div className="community-profile-cover">
              {profile.coverUrl && <AssetImage path={profile.coverUrl} alt={`${profile.displayName} cover`} />}
            </div>

            <div className="community-profile-main">
              <div className="community-profile-avatar-wrap">
                {profile.avatarUrl ? (
                  <AssetImage
                    path={profile.avatarUrl}
                    alt={profile.displayName}
                    className="community-profile-avatar"
                    fallback={<span className="community-profile-avatar-fallback">{profile.displayName.slice(0, 1).toUpperCase()}</span>}
                  />
                ) : (
                  <span className="community-profile-avatar-fallback">{profile.displayName.slice(0, 1).toUpperCase()}</span>
                )}

                <div className="csp-inline-a3acb25bf282">
                  {profile.isOwnProfile ? (
                    <>
                      <button type="button" className="community-btn-secondary" onClick={() => setEditOpen(true)}>
                        <Edit3 size={15} /> Edit profile
                      </button>
                      <button
                        type="button"
                        className="community-btn-primary"
                        onClick={() => {
                          setEditingPost(null);
                          setComposerOpen(true);
                        }}
                      >
                        <PlusSquare size={15} /> Create post
                      </button>
                      <Link href="/community/liked" className="community-btn-secondary">
                        <Heart size={15} /> Liked posts
                      </Link>
                      <Link href="/community/saved" className="community-btn-secondary">
                        <Bookmark size={15} /> Saved posts
                      </Link>
                      <button type="button" className="community-btn-secondary" onClick={() => void openBlockedModal()}>
                        <ShieldOff size={15} /> Blocked users
                      </button>
                    </>
                  ) : (
                    <>
                      {!profile.isBlocked && (
                        <button
                          type="button"
                          className={profile.isFollowing ? "community-btn-secondary" : "community-btn-primary"}
                          disabled={followBusy}
                          onClick={() => void handleFollowToggle()}
                        >
                          {profile.isFollowing ? "Following" : "Follow"}
                        </button>
                      )}
                      <button
                        type="button"
                        className="community-btn-secondary"
                        disabled={blockBusy}
                        onClick={() => void handleBlockToggle()}
                      >
                        <Ban size={15} /> {profile.isBlocked ? "Unblock" : "Block"}
                      </button>
                      <button
                        type="button"
                        className="community-btn-secondary"
                        onClick={() => {
                          if (!user) router.push(`/login?next=${encodeURIComponent(pathname || `/community/profile/${profile.username}`)}`);
                          else setReportOpen(true);
                        }}
                      >
                        <Flag size={15} /> Report
                      </button>
                    </>
                  )}
                </div>
              </div>

              <div className="csp-inline-ff1741cbddcd">
                <h1 className="csp-inline-3bed8bd90550">{profile.displayName}</h1>
                <span className={roleBadgeClass(profile.communityRole)}>{profile.roleBadge}</span>
                {profile.status === "RESTRICTED" && (
                  <span className="bw-badge csp-inline-136f9b13a87c" >
                    Restricted
                  </span>
                )}
              </div>

              <div className="csp-inline-e040e3ff39ee">@{profile.username}</div>

              {profile.bio && (
                <p className="csp-inline-8a4c96cdc281">{profile.bio}</p>
              )}

              <div className="csp-inline-a32e64837e06">
                <span className="csp-inline-146b3484e22a">
                  <Calendar size={14} /> Joined {new Date(profile.createdAt).toLocaleDateString()}
                </span>
                {profile.linkedRestaurant && (
                  <Link
                    href={`/restaurants/${encodeURIComponent(profile.linkedRestaurant.id)}`}
                    className="community-restaurant-tag"
                  >
                    <Store size={14} /> Visit {profile.linkedRestaurant.name}
                  </Link>
                )}
              </div>

              <div className="community-profile-stats">
                <div className="community-profile-stat csp-inline-fe4456fbd2e0" >
                  <strong>{profile.postsCount}</strong>
                  <span>Posts</span>
                </div>
                <button type="button" className="community-profile-stat" onClick={() => void openConnections("followers")}>
                  <strong>{profile.followersCount}</strong>
                  <span>Followers</span>
                </button>
                <button type="button" className="community-profile-stat" onClick={() => void openConnections("following")}>
                  <strong>{profile.followingCount}</strong>
                  <span>Following</span>
                </button>
                <div className="community-profile-stat csp-inline-fe4456fbd2e0" >
                  <strong>{profile.likesReceivedCount}</strong>
                  <span>Likes received</span>
                </div>
                <div className="community-profile-stat csp-inline-fe4456fbd2e0" >
                  <strong>{profile.commentsReceivedCount}</strong>
                  <span>Comments received</span>
                </div>
              </div>
            </div>
          </section>

          <section>
            <h2 className="csp-inline-0d1f3653ef3e">Posts</h2>
            {profile.isBlocked ? (
              <div className="community-card csp-inline-f059b438dffe" >
                <Ban size={24} color="#b81f2b" />
                <strong>You have blocked @{profile.username}</strong>
                <p className="csp-inline-d5041c2380fb">
                  Their posts and comments are hidden from your feed.
                </p>
                <button type="button" className="community-btn-secondary" disabled={blockBusy} onClick={() => void handleBlockToggle()}>
                  Unblock user
                </button>
              </div>
            ) : posts.length === 0 ? (
              <div className="community-card csp-inline-4686e56abe1c" >
                No posts published yet.
              </div>
            ) : (
              posts.map((post) => (
                <CommunityPostCard
                  key={post.id}
                  post={post}
                  onEditClick={(p) => {
                    setEditingPost(p);
                    setComposerOpen(true);
                  }}
                  onPostUpdated={(u) => setPosts((prev) => prev.map((p) => (p.id === u.id ? u : p)))}
                  onPostDeleted={(id) => {
                    setPosts((prev) => prev.filter((p) => p.id !== id));
                    setProfile((prev) => (prev ? { ...prev, postsCount: Math.max(0, prev.postsCount - 1) } : prev));
                  }}
                />
              ))
            )}
          </section>
        </>
      )}

      {/* Edit Profile Modal */}
      {editOpen && profile && (
        <div className="community-modal-backdrop" onClick={() => setEditOpen(false)} role="dialog" aria-modal="true" aria-label="Edit community profile">
          <div className="community-modal csp-inline-7d5c9d2daa3c" onClick={(e) => e.stopPropagation()} >
            <div className="csp-inline-669c1fc857ab">
              <h2 className="csp-inline-452e091dfb9c">Edit community profile</h2>
              <button type="button" className="community-btn-secondary csp-inline-d6ed3d8f48cb"  onClick={() => setEditOpen(false)}>
                <X size={16} />
              </button>
            </div>

            <div className="csp-inline-a129e92afdfe">
              <label className="community-btn-secondary csp-inline-4232e40c2562" >
                <Camera size={15} /> {avatarProgress !== null ? `Uploading ${avatarProgress}%` : "Change profile picture"}
                <input type="file" accept="image/jpeg,image/png,image/webp" className="csp-inline-78092e90d7aa" onChange={(e) => void handleAvatarUpload(e)} />
              </label>
              <label className="community-btn-secondary csp-inline-4232e40c2562" >
                <Camera size={15} /> {coverProgress !== null ? `Uploading ${coverProgress}%` : "Change cover image"}
                <input type="file" accept="image/jpeg,image/png,image/webp" className="csp-inline-78092e90d7aa" onChange={(e) => void handleCoverUpload(e)} />
              </label>
            </div>

            <form onSubmit={(e) => void handleSaveProfile(e)} className="csp-inline-09832fa45fe0">
              <label className="csp-inline-5c8ad433eeae">
                Display name
                <input
                  className="bw-input"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  minLength={2}
                  maxLength={60}
                  required
                />
              </label>

              <label className="csp-inline-5c8ad433eeae">
                Unique username
                <input
                  className="bw-input"
                  value={username}
                  onChange={(e) => void handleUsernameChange(e.target.value)}
                  minLength={3}
                  maxLength={30}
                  required
                />
                {usernameStatus.checking && <small className="csp-inline-cc2b3c70fb3d">Checking availability…</small>}
                {!usernameStatus.checking && usernameStatus.available === false && (
                  <small className="csp-inline-cf69cca4dfc2">{usernameStatus.reason}</small>
                )}
                {!usernameStatus.checking && usernameStatus.available === true && username !== profile.username && (
                  <small className="csp-inline-141ce0eb08eb">Username is available!</small>
                )}
              </label>

              <label className="csp-inline-5c8ad433eeae">
                Bio ({bio.length}/300)
                <textarea
                  className="bw-input csp-inline-c64b4fbaebf8"

                  maxLength={300}
                  value={bio}
                  onChange={(e) => setBio(e.target.value)}
                  placeholder="Tell the community about your favorite food or kitchen…"
                />
              </label>

              {editError && <p className="csp-inline-c1a569a6692d" role="alert">{editError}</p>}

              <div className="csp-inline-820872603b31">
                <button type="button" className="community-btn-secondary" onClick={() => setEditOpen(false)}>Cancel</button>
                <button type="submit" className="community-btn-primary" disabled={editBusy || usernameStatus.available === false}>
                  {editBusy ? "Saving…" : "Save changes"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Followers / Following Modal */}
      {connectionsModal && profile && (
        <div className="community-modal-backdrop" onClick={() => setConnectionsModal(null)}>
          <div className="community-modal csp-inline-d37a8ce21232" onClick={(e) => e.stopPropagation()} >
            <div className="csp-inline-153e5efd33e3">
              <h3 className="csp-inline-3d44166b601b">{connectionsModal}</h3>
              <button type="button" className="community-btn-secondary csp-inline-d0a62023211f"  onClick={() => setConnectionsModal(null)}>
                <X size={15} />
              </button>
            </div>
            {connectionsLoading ? (
              <p className="csp-inline-9a57bf0acea6">Loading…</p>
            ) : connections.length === 0 ? (
              <p className="csp-inline-9a57bf0acea6">No users in this list yet.</p>
            ) : (
              <div className="csp-inline-bb1badad51b4">
                {connections.map((u) => (
                  <div key={u.id} className="csp-inline-7565850f4ccf">
                    <Link
                      href={`/community/profile/${encodeURIComponent(u.username)}`}
                      className="csp-inline-13805b0a0ef2"
                      onClick={() => setConnectionsModal(null)}
                    >
                      {u.avatarUrl ? (
                        <img src={apiAssetUrl(u.avatarUrl)} alt="" className="community-avatar csp-inline-7e714443d03b"  />
                      ) : (
                        <span className="community-avatar-fallback csp-inline-e3177c91c7b7" >
                          {u.displayName.slice(0, 1).toUpperCase()}
                        </span>
                      )}
                      <div className="csp-inline-9bf27b2fcfde">
                        <div className="csp-inline-297a96827887">{u.displayName}</div>
                        <div className="csp-inline-1cd0a9628f9a">@{u.username} · {u.roleBadge}</div>
                      </div>
                    </Link>

                    {profile.isOwnProfile && connectionsModal === "followers" && (
                      <button
                        type="button"
                        className="community-btn-danger csp-inline-762201070892"

                        onClick={() => void handleRemoveFollower(u.userId)}
                      >
                        <UserMinus size={13} /> Remove
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {composerOpen && (
        <PostComposerModal
          editingPost={editingPost}
          onClose={() => {
            setComposerOpen(false);
            setEditingPost(null);
          }}
          onPublished={(saved, isEdit) => {
            setComposerOpen(false);
            setEditingPost(null);
            if (isEdit) {
              setPosts((prev) => prev.map((p) => (p.id === saved.id ? saved : p)));
            } else {
              setPosts((prev) => [saved, ...prev]);
              setProfile((prev) => (prev ? { ...prev, postsCount: prev.postsCount + 1 } : prev));
            }
          }}
        />
      )}

      {reportOpen && profile && (
        <ReportModal targetType="PROFILE" targetId={profile.id} onClose={() => setReportOpen(false)} />
      )}

      {blockedModalOpen && (
        <div className="community-modal-backdrop" onClick={() => setBlockedModalOpen(false)}>
          <div className="community-modal csp-inline-d37a8ce21232" onClick={(e) => e.stopPropagation()} >
            <div className="csp-inline-153e5efd33e3">
              <h3 className="csp-inline-564574067766">Blocked Users</h3>
              <button type="button" className="community-btn-secondary csp-inline-d0a62023211f"  onClick={() => setBlockedModalOpen(false)}>
                <X size={15} />
              </button>
            </div>
            {blockedLoading ? (
              <p className="csp-inline-9a57bf0acea6">Loading…</p>
            ) : blockedList.length === 0 ? (
              <p className="csp-inline-9a57bf0acea6">You have not blocked any users.</p>
            ) : (
              <div className="csp-inline-bb1badad51b4">
                {blockedList.map((u) => (
                  <div key={u.id} className="csp-inline-7565850f4ccf">
                    <div className="csp-inline-9bf27b2fcfde">
                      <div className="csp-inline-2cd718bfc5b6">{u.displayName}</div>
                      <div className="csp-inline-1cd0a9628f9a">@{u.username} · {u.roleBadge}</div>
                    </div>
                    <button
                      type="button"
                      className="community-btn-secondary csp-inline-459d280b9128"

                      onClick={async () => {
                        await unblockUser(u.userId);
                        setBlockedList((prev) => prev.filter((item) => item.userId !== u.userId));
                      }}
                    >
                      Unblock
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </CommunityShell>
  );
}
