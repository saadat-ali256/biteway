import { redirect } from "next/navigation";

export default function RestaurantRegisterRedirectPage() {
  redirect("/register?role=restaurant");
}
