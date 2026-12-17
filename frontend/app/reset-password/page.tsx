import { ResetPasswordForm } from "./ResetPasswordForm";

export default async function ResetPasswordPage({ searchParams }: { searchParams: Promise<{ email?: string }> }) {
  const query = await searchParams;
  return <ResetPasswordForm email={typeof query.email === "string" ? query.email : ""} />;
}
