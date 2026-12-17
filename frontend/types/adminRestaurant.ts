export type AdminRestaurantStatus = "PENDING" | "APPROVED" | "ACTIVE" | "REJECTED" | "SUSPENDED";

export interface AdminRestaurantOwner {
  id: string;
  name: string;
  email: string;
  phone?: string;
}

export interface AdminRestaurant {
  _id: string;
  name: string;
  description?: string | null;
  address: string;
  location: { latitude: number; longitude: number } | null;
  status: AdminRestaurantStatus;
  commissionRate: number;
  catalogPreviewEnabled: boolean;
  createdAt: string;
  updatedAt: string;
  owner: AdminRestaurantOwner | null;
}

export interface AdminRestaurantReview {
  action: "APPROVED" | "REJECTED" | "SUSPENDED" | "REACTIVATED";
  administratorId: string;
  at: string;
  reason?: string;
}

export interface AdminRestaurantDetail extends AdminRestaurant {
  approvedBy?: string;
  approvedAt?: string;
  rejectedBy?: string;
  rejectedAt?: string;
  rejectionReason?: string;
  reviewHistory: AdminRestaurantReview[];
  performance?: {
    orderCount: number;
    deliveredCount: number;
    cancelledCount: number;
    grossSubtotalCents: number;
    averageRating: number | null;
    reviewCount: number;
  };
  contactPhone?: string;
  contactEmail?: string;
  cuisineCategory?: string;
  operatingHours?: string;
  emailVerified?: boolean;
  documents?: {
    logo: { documentId: string; originalName: string; mimeType: string } | null;
    coverImage: { documentId: string; originalName: string; mimeType: string } | null;
    businessRegistration: { documentId: string; originalName: string; mimeType: string } | null;
    ownerIdentity: { documentId: string; originalName: string; mimeType: string } | null;
    additional: { documentId: string; originalName: string; mimeType: string } | null;
  };
}

export interface AdminRestaurantSummary {
  total: number;
  pending: number;
  approved: number;
  rejected: number;
  suspended: number;
}
