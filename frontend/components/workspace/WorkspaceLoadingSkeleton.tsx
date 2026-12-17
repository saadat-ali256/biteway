import { BrandLogo } from "@/components/layout/BrandLogo";
import { BiteWayLoading } from "@/components/loading/BiteWayLoading";

export function WorkspaceLoadingSkeleton({ label }: { label: string }) {
  return (
    <main className="owner-dashboard workspace-loading-page" aria-label={label} aria-busy="true">
      <div className="workspace-loading-sidebar">
        <BrandLogo className="workspace-loading-logo" pulse />
        <span className="workspace-skeleton workspace-skeleton-link" />
        <span className="workspace-skeleton workspace-skeleton-link" />
        <span className="workspace-skeleton workspace-skeleton-link" />
        <span className="workspace-skeleton workspace-skeleton-link" />
      </div>
      <div className="workspace-loading-main">
        <div className="workspace-loading-topbar">
          <span className="workspace-skeleton workspace-skeleton-short" />
          <span className="workspace-skeleton workspace-skeleton-avatar" />
        </div>
        <div className="workspace-loading-content">
          <BiteWayLoading variant="inline" />
          <span className="workspace-skeleton workspace-skeleton-title" />
          <div className="workspace-loading-stats">
            {Array.from({ length: 4 }, (_, index) => <span className="workspace-skeleton workspace-skeleton-card" key={index} />)}
          </div>
          <span className="workspace-skeleton workspace-skeleton-panel" />
          <span className="workspace-skeleton workspace-skeleton-panel workspace-skeleton-panel-short" />
        </div>
      </div>
    </main>
  );
}
