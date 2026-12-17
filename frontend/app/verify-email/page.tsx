import { VerifyEmailForm } from "./VerifyEmailForm";

export default async function VerifyEmailPage({
  searchParams
}: {
  searchParams: Promise<{ email?: string; restaurantOwner?: string; rider?: string; next?: string }>;
}) {
  const query = await searchParams;
  return (
    <VerifyEmailForm
      email={typeof query.email === "string" ? query.email : ""}
      restaurantOwner={query.restaurantOwner === "1"}
      rider={query.rider === "1"}
      nextPath={typeof query.next === "string" ? query.next : undefined}
    />
  );
}
