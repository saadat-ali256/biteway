"use client";

import { useState, type FormEvent } from "react";
import { resubmitRiderApplication } from "@/services/riderService";
import type { RiderDashboard } from "@/services/riderService";
import { isRiderLicenseExpiryValid } from "@/services/riderDocumentRequirements";

const REQUIRED_DOCUMENTS = [
  { field: "cnicFront", uploadKey: "cnicFront", label: "CNIC front" },
  { field: "cnicBack", uploadKey: "cnicBack", label: "CNIC back" },
  { field: "profilePhoto", uploadKey: "profilePhoto", label: "Profile photo" },
  { field: "drivingLicenseImage", uploadKey: "drivingLicense", label: "Driving license" },
  { field: "vehicleRegistrationDocument", uploadKey: "vehicleRegistration", label: "Vehicle registration" }
] as const;

type DocumentField = typeof REQUIRED_DOCUMENTS[number]["field"];

const MAX_FILE_SIZE = 10 * 1024 * 1024;
const MAX_TOTAL_FILE_SIZE = 14 * 1024 * 1024;

function minimumLicenseExpiryDate(): string {
  const tomorrow = new Date();
  tomorrow.setDate(tomorrow.getDate() + 1);
  const year = tomorrow.getFullYear();
  const month = String(tomorrow.getMonth() + 1).padStart(2, "0");
  const day = String(tomorrow.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function encodeFile(file: File): Promise<{ fileName: string; mimeType: string; base64: string }> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === "string" ? reader.result : "";
      const separator = result.indexOf(",");
      resolve({
        fileName: file.name,
        mimeType: file.type,
        base64: separator >= 0 ? result.slice(separator + 1) : result
      });
    };
    reader.onerror = () => reject(new Error(`Unable to read ${file.name}.`));
    reader.readAsDataURL(file);
  });
}

export function RiderDocumentResubmissionForm({
  dashboard,
  onSubmitted
}: {
  dashboard: RiderDashboard;
  onSubmitted: (updated: RiderDashboard) => void;
}) {
  const missingDocuments = REQUIRED_DOCUMENTS.filter(
    ({ field, uploadKey }) => !(dashboard.profile.documents[uploadKey] ?? dashboard.profile.documents[field])
  );
  const expiryIsValid = isRiderLicenseExpiryValid(dashboard.profile.licenseExpiryDate);
  const [files, setFiles] = useState<Partial<Record<DocumentField, File>>>({});
  const [licenseExpiryDate, setLicenseExpiryDate] = useState(dashboard.profile.licenseExpiryDate?.slice(0, 10) ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  if (missingDocuments.length === 0 && expiryIsValid) return null;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setError("");

    const selectedFiles = missingDocuments.map(({ field }) => files[field]);
    if (selectedFiles.some((file) => !file)) {
      setError("Choose a file for every missing verification document.");
      return;
    }
    if (selectedFiles.some((file) => file && file.size > MAX_FILE_SIZE)) {
      setError("Each document must be no larger than 10 MB.");
      return;
    }
    const totalSize = selectedFiles.reduce((sum, file) => sum + (file?.size ?? 0), 0);
    if (totalSize > MAX_TOTAL_FILE_SIZE) {
      setError("The selected documents must total 14 MB or less. Reduce the file sizes and try again.");
      return;
    }
    if (!expiryIsValid && !isRiderLicenseExpiryValid(licenseExpiryDate)) {
      setError("Enter a future driving-license expiry date.");
      return;
    }

    setBusy(true);
    try {
      const documents: Record<string, { fileName: string; mimeType: string; base64: string }> = {};
      for (const { field, uploadKey } of missingDocuments) {
        const file = files[field];
        if (file) documents[uploadKey] = await encodeFile(file);
      }
      const updated = await resubmitRiderApplication({
        ...(Object.keys(documents).length ? { documents } : {}),
        ...(!expiryIsValid ? { licenseExpiryDate } : {})
      });
      onSubmitted(updated);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Unable to submit verification documents.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="owner-resubmit rider-document-upload" aria-labelledby="rider-document-upload-heading">
      <h2 id="rider-document-upload-heading">Complete rider verification</h2>
      <p>
        {dashboard.profile.status === "APPROVED"
          ? "Submitting these updates will return your account to Pending while an admin reviews them. You must be approved again before going online."
          : "Upload the missing items below. Admin approval requires every listed document and a valid license expiry date."}
      </p>
      <form className="rider-cash-return-form" onSubmit={(event) => void submit(event)}>
        {missingDocuments.map(({ field, label }) => (
          <label key={field}>
            {label}
            <input
              type="file"
              accept="image/jpeg,image/png,image/webp,application/pdf"
              required
              disabled={busy}
              onChange={(event) => {
                const file = event.currentTarget.files?.[0];
                setFiles((current) => ({ ...current, [field]: file }));
              }}
            />
          </label>
        ))}
        {!expiryIsValid && (
          <label>
            Driving-license expiry date
            <input
              type="date"
              value={licenseExpiryDate}
              min={minimumLicenseExpiryDate()}
              required
              disabled={busy}
              onChange={(event) => setLicenseExpiryDate(event.target.value)}
            />
          </label>
        )}
        <button type="submit" disabled={busy}>
          {busy ? "Submitting documents..." : "Submit for admin review"}
        </button>
        {error && <p className="rider-availability-feedback error" role="alert">{error}</p>}
      </form>
    </section>
  );
}
