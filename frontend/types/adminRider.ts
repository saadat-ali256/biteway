export type RiderStatus = "PENDING" | "APPROVED" | "REJECTED" | "SUSPENDED";
export type RiderAvailabilityStatus = "OFFLINE" | "ONLINE" | "BUSY";

export interface RiderDocument {
  documentId: string;
  kind: string;
  originalName: string;
  mimeType: string;
  size: number;
  uploadedAt: string;
}

export interface RiderReview {
  action: "APPROVED" | "REJECTED" | "SUSPENDED" | "REACTIVATED";
  administratorId: string;
  at: string;
  reason?: string;
  notes?: string;
}

export interface RiderProfile {
  _id: string;
  userId: string;
  name: string;
  email: string;
  phone: string;
  address?: string;
  dateOfBirth?: string;
  status: RiderStatus;
  accountStatus?: string;
  emailVerified?: boolean;
  availabilityStatus: RiderAvailabilityStatus;
  availabilityUpdatedAt?: string;
  lastOnlineAt?: string;
  lastOfflineAt?: string;
  cnicMasked?: string;
  licenseMasked?: string;
  vehicleRegistrationMasked?: string;
  licenseExpiryDate?: string;
  vehicleType?: string;
  vehicleMake?: string;
  vehicleModel?: string;
  vehicleMakeModel?: string;
  vehicleColor?: string;
  reviewedBy?: string;
  reviewDate?: string;
  rejectionReason?: string;
  verificationNotes?: string;
  documents: {
    profilePhoto: RiderDocument | null;
    cnicFront: RiderDocument | null;
    cnicBack: RiderDocument | null;
    drivingLicenseImage: RiderDocument | null;
    vehicleRegistrationDocument: RiderDocument | null;
    insuranceDocument: RiderDocument | null;
  };
  reviewHistory: RiderReview[];
  createdAt: string;
  updatedAt: string;
}

export interface RiderSummary {
  total: number;
  pending: number;
  approved: number;
  rejected: number;
  suspended: number;
  availability: {
    online: number;
    offline: number;
    busy: number;
  };
}
