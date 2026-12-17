import { redirect } from "next/navigation";

export default function RiderRegisterRedirectPage() {
  redirect("/register?role=rider");
}
