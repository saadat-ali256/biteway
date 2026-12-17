export function AdminStatCard({
  label,
  value,
  detail,
  icon,
  accent
}: {
  label: string;
  value: number;
  detail: string;
  icon: string;
  accent: "red" | "amber" | "green" | "blue";
}) {
  return <article className="admin-stat-card">
    <div className="admin-stat-top"><span>{label}</span><span className={`admin-stat-icon ${accent}`}>{icon}</span></div>
    <strong className="admin-stat-value">{value.toLocaleString()}</strong>
    <small>{detail}</small>
  </article>;
}
