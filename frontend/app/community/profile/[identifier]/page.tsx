"use client";

import { useParams } from "next/navigation";
import { CommunityProfileView } from "@/components/community/CommunityProfileView";

export default function PublicCommunityProfilePage() {
  const params = useParams<{ identifier: string }>();
  const identifier = Array.isArray(params.identifier) ? params.identifier[0] : params.identifier;
  return <CommunityProfileView identifier={decodeURIComponent(identifier || "")} />;
}
