import type { HomepageContent } from "@/services/siteSettingsService";

export const categories = [
  { name: "Pizza", emoji: "🍕", imageUrl: null }, { name: "Burgers", emoji: "🍔", imageUrl: null },
  { name: "Sushi", emoji: "🍣", imageUrl: null }, { name: "Healthy", emoji: "🥗", imageUrl: null },
  { name: "Desserts", emoji: "🍰", imageUrl: null }, { name: "Coffee", emoji: "☕", imageUrl: null }
];

export const defaultHomepageContent: HomepageContent = {
  heroEyebrow: "YOUR NEIGHBORHOOD FOOD MARKETPLACE",
  heroTitle: "Good Food.",
  heroHighlight: "Great Mood.",
  heroDescription: "Discover restaurants on BiteWay, find dishes you love, and choose delivery or pickup at checkout.",
  searchPlaceholder: "Search dishes and restaurants",
  searchButtonLabel: "Search menu",
  heroNote: "Browse real menus from restaurants currently on BiteWay.",
  categoriesEyebrow: "WHAT ARE YOU CRAVING?",
  categoriesTitle: "Find your flavour",
  categories,
  accountBannerEyebrow: "A LITTLE MORE BITEWAY",
  accountBannerTitle: "Your orders, all in one place.",
  accountBannerDescription: "Create an account to keep order updates and live delivery tracking close at hand.",
  accountBannerButtonLabel: "Create account",
  reorderBannerEnabled: true,
  reorderBannerEyebrow: "HEY, THERE!",
  reorderBannerTitle: "Your go-to order is waiting.",
  reorderBannerButtonLabel: "Reorder",
  reorderBannerLinkUrl: "/orders",
  reorderBannerImageAlt: "A delicious BiteWay meal",
  featuredEyebrow: "FROM OUR RESTAURANT MENUS",
  featuredTitle: "Featured dishes",
  featuredBrowseLabel: "View full menu",
  exploreEyebrow: "MORE FROM BITEWAY",
  exploreTitle: "Explore the menu",
  exploreBrowseLabel: "See everything",
  restaurantsEyebrow: "REAL RESTAURANTS ON BITEWAY",
  restaurantsTitle: "Restaurants to explore",
  restaurantsBrowseLabel: "View all restaurants",
  howItWorksEyebrow: "A SIMPLE WAY TO ORDER",
  howItWorksTitle: "Your next meal, in three simple steps.",
  howItWorksDescription: "Choose from real restaurant menus, build your cart, and follow recorded order updates from your account.",
  steps: [
    { title: "Find a restaurant", description: "Browse menus and choose what you’re craving." },
    { title: "Build your order", description: "Add available items to your cart and choose pickup or delivery at checkout." },
    { title: "Follow your order", description: "See recorded order updates in your order history." }
  ],
  footerText: "BiteWay · Good food brings us together."
};

