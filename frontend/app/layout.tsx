import type { Metadata } from "next";
import { connection } from "next/server";
import { AuthProvider } from "@/components/auth/AuthProvider";
import { CustomerLocationProvider } from "@/context/CustomerLocationContext";
import { CustomerLocationModal } from "@/components/location/CustomerLocationModal";
import { CustomerFooter } from "@/components/layout/CustomerFooter";
import { FloatingActionDock } from "@/components/layout/FloatingActionDock";
import { FloatingLiveChatWidget } from "@/components/chat/FloatingLiveChatWidget";
import { FoodAssistantWidget } from "@/components/assistant/FoodAssistantWidget";
import { StickyCartBar } from "@/components/cart/StickyCartBar";
import { MobileBottomNav } from "@/components/layout/MobileBottomNav";
import "./globals.css";
import "./design-system.css";
import "./loading.css";
import "./customer-pages.css";
import "../components/orders/live-tracking-map.css";
import "../components/location/location-picker.css";
import "./dashboard-theme.css";
import "./csp-style-migration.css";
import "./csp-dynamic-styles.css";
const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL?.trim() || "https://globaljob11.com";

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: {
    default: "BiteWay | Fresh local food delivery & restaurant pickup",
    template: "%s | BiteWay"
  },
  description: "Discover verified local restaurants, browse live menus, unlock real deals, and order food for delivery or pickup with real-time order tracking.",
  alternates: {
    canonical: "/"
  },
  openGraph: {
    type: "website",
    siteName: "BiteWay",
    title: "BiteWay | Local food delivery & pickup",
    description: "Discover verified local restaurants, browse live menus, and track your delivery in real time."
  },
  twitter: {
    card: "summary_large_image",
    title: "BiteWay | Local food delivery & pickup",
    description: "Discover verified local restaurants, browse live menus, and track your delivery in real time."
  },
  icons: { icon: "/icon.png" }
};
export default async function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  await connection();
  return <html lang="en" suppressHydrationWarning><body suppressHydrationWarning><AuthProvider><CustomerLocationProvider>{children}<CustomerLocationModal /><StickyCartBar /><FloatingLiveChatWidget /><FoodAssistantWidget hideFab /><FloatingActionDock /><MobileBottomNav /><CustomerFooter /></CustomerLocationProvider></AuthProvider></body></html>;
}
