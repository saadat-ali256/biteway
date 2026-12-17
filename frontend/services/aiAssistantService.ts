import { apiClient } from "@/services/apiClient";

export type AssistantLanguage = "english" | "roman_urdu" | "urdu";

export interface AssistantDishRecommendation {
  id: string;
  restaurantId: string;
  restaurantName: string;
  name: string;
  description: string | null;
  category: string | null;
  priceCents: number;
  isAvailable: boolean;
  spiceLevel: string | null;
  dietaryTags: string[];
  averageRating: number | null;
  reviewCount: number;
}

export interface AssistantRestaurantRecommendation {
  id: string;
  name: string;
  cuisineCategory: string | null;
  address: string;
  operatingHours: string | null;
  isAvailable: boolean;
  averageRating: number | null;
  reviewCount: number;
}

export interface AssistantComparison {
  kind: "DISHES" | "RESTAURANTS";
  title: string;
  items: Array<{
    id: string;
    name: string;
    subtitle: string;
    priceCents: number | null;
    averageRating: number | null;
    reviewCount: number;
    isAvailable: boolean;
    highlights: string[];
    href: string;
  }>;
}

export interface AssistantChatResponse {
  conversationId: string | null;
  language: AssistantLanguage;
  reply: string;
  recommendedDishes: AssistantDishRecommendation[];
  recommendedRestaurants: AssistantRestaurantRecommendation[];
  comparison: AssistantComparison | null;
  followUps: string[];
  fallbackUsed: boolean;
  actionNotice: string | null;
  model: string;
}

export interface AssistantConversationSummary {
  id: string;
  title: string;
  language: AssistantLanguage;
  messageCount: number;
  lastMessagePreview: string;
  updatedAt: string;
}

export interface AssistantConversationDetail {
  id: string;
  title: string;
  language: AssistantLanguage;
  preferences: {
    maxBudgetCents?: number | null;
    cuisine?: string;
    dietary?: string;
    spiceLevel?: "MILD" | "MEDIUM" | "HOT" | null;
  };
  messages: Array<{
    id?: string;
    role: "user" | "assistant";
    text: string;
    language?: AssistantLanguage;
    recommendedDishes?: AssistantDishRecommendation[];
    recommendedRestaurants?: AssistantRestaurantRecommendation[];
    followUps?: string[];
    fallbackUsed?: boolean;
    createdAt: string;
  }>;
  updatedAt: string;
}

export interface AssistantPreferencesPayload {
  maxBudgetCents?: number | null;
  cuisine?: string;
  dietary?: string;
  spiceLevel?: "MILD" | "MEDIUM" | "HOT" | null;
}

export async function sendAssistantMessage(input: {
  message: string;
  conversationId?: string | null;
  preferences?: AssistantPreferencesPayload;
  history?: Array<{ role: "user" | "assistant"; text: string }>;
}): Promise<AssistantChatResponse> {
  const res = await apiClient.post<{ success: boolean; data: AssistantChatResponse }>("/api/assistant/chat", input);
  return res.data;
}

export async function listAssistantConversations(signal?: AbortSignal): Promise<AssistantConversationSummary[]> {
  const res = await apiClient.get<{ success: boolean; data: AssistantConversationSummary[] }>(
    "/api/assistant/conversations",
    signal
  );
  return res.data;
}

export async function getAssistantConversation(conversationId: string, signal?: AbortSignal): Promise<AssistantConversationDetail> {
  const res = await apiClient.get<{ success: boolean; data: AssistantConversationDetail }>(
    `/api/assistant/conversations/${encodeURIComponent(conversationId)}`,
    signal
  );
  return res.data;
}

export async function deleteAssistantConversation(conversationId: string): Promise<{ deleted: boolean }> {
  const res = await apiClient.delete<{ success: boolean; data: { deleted: boolean } }>(
    `/api/assistant/conversations/${encodeURIComponent(conversationId)}`
  );
  return res.data;
}
