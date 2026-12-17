type BiteWayLoadingVariant = "full-page" | "inline" | "button";

export function BiteWayLoading({
  variant = "inline",
  message = "Loading BiteWay...",
  className
}: {
  variant?: BiteWayLoadingVariant;
  message?: string;
  className?: string;
}) {
  return (
    <div
      className={`bw-loading bw-loading--${variant}${className ? ` ${className}` : ""}`}
      role="status"
      aria-label={message}
      aria-busy="true"
    >
      <span className="bw-loading-orbit" aria-hidden="true">
        <span className="bw-loading-dot bw-loading-dot--primary" />
        <span className="bw-loading-dot bw-loading-dot--light" />
        <span className="bw-loading-dot bw-loading-dot--deep" />
      </span>
      {variant !== "button" && <span className="bw-loading-message">{message}</span>}
    </div>
  );
}
