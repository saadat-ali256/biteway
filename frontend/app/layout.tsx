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
export const metadata: Metadata = { title: "BiteWay | Food delivery", description: "Discover local restaurants and order food.", icons: { icon: "/icon.png" } };
export default async function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  await connection();
  return <html lang="en" suppressHydrationWarning><body suppressHydrationWarning><AuthProvider><CustomerLocationProvider>{children}<CustomerLocationModal /><StickyCartBar /><FloatingLiveChatWidget /><FoodAssistantWidget hideFab /><FloatingActionDock /><MobileBottomNav /><CustomerFooter /></CustomerLocationProvider></AuthProvider></body></html>;
}
