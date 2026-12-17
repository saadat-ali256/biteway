import { BiteWayLoading } from "@/components/loading/BiteWayLoading";

export function AdminSessionLoading({ description }: { description?: string }) {
  return (
    <main className="admin-gate">
      <section>
        <BiteWayLoading variant="inline" className="bw-loading--dark" />
        <h1>Securing your session</h1>
        {description && <p>{description}</p>}
      </section>
    </main>
  );
}
