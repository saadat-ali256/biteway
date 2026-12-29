"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { FormEvent, Suspense, useEffect, useState } from "react";
import { AuthShell } from "@/components/auth/AuthShell";
import { BiteWayLoading } from "@/components/loading/BiteWayLoading";
import { PasswordInput } from "@/components/auth/PasswordInput";
import { PasswordStrength } from "@/components/auth/PasswordStrength";
import { useAuth } from "@/components/auth/AuthProvider";
import { register, registerRestaurantOwner, registerRider } from "@/services/authService";
import { defaultDestinationForRole, sanitizeNextPath } from "@/services/authRedirect";
import "./register.css";

type RegistrationRole = "customer" | "restaurant" | "rider";

const ROLE_OPTIONS: Array<{ value: RegistrationRole; label: string; hint: string }> = [
  { value: "customer", label: "Customer", hint: "Order meals, track live deliveries, and earn BiteWay rewards." },
  { value: "restaurant", label: "Restaurant Owner", hint: "Submit your restaurant for Super Admin review and manage menus & orders." },
  { value: "rider", label: "Delivery Rider", hint: "Apply to deliver orders. Rider accounts stay pending until Super Admin approval." }
];

export default function RegisterPage() {
  return (
    <Suspense
      fallback={
        <AuthShell
          variant="customer"
          eyebrow="BITEWAY ACCOUNT"
          title="Create Your Account"
          description="Join BiteWay and get started."
          footer={<Link href="/login">Sign in</Link>}
          loading
        >
          <BiteWayLoading variant="inline" />
        </AuthShell>
      }
    >
      <UnifiedRegisterForm />
    </Suspense>
  );
}

function UnifiedRegisterForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const safeNext = sanitizeNextPath(searchParams.get("next"));
  const initialRoleParam = searchParams.get("role");
  const initialRole: RegistrationRole =
    initialRoleParam === "restaurant" || initialRoleParam === "rider" ? initialRoleParam : "customer";

  const { user, loading: sessionLoading } = useAuth();
  const [role, setRole] = useState<RegistrationRole>(initialRole);

  // Shared fields
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [termsAccepted, setTermsAccepted] = useState(false);

  // Restaurant Owner fields
  const [restaurantName, setRestaurantName] = useState("");
  const [restaurantAddress, setRestaurantAddress] = useState("");

  // Delivery Rider fields
  const [cnicNumber, setCnicNumber] = useState("");
  const [vehicleRegistrationNumber, setVehicleRegistrationNumber] = useState("");
  const [drivingLicenseFile, setDrivingLicenseFile] = useState<File | null>(null);

  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!sessionLoading && user) {
      router.replace(defaultDestinationForRole(user.role, safeNext, "/"));
    }
  }, [sessionLoading, user, router, safeNext]);

  function handleRoleChange(nextRole: RegistrationRole) {
    setRole(nextRole);
    setError("");
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setError("");

    if (password !== confirmPassword) {
      setError("Password confirmation does not match.");
      return;
    }
    if (!termsAccepted) {
      setError("Please accept the Terms and Conditions to continue.");
      return;
    }

    setBusy(true);
    try {
      const normalizedEmail = email.trim().toLowerCase();
      const nextParam = safeNext ? `&next=${encodeURIComponent(safeNext)}` : "";

      if (role === "customer") {
        await register({
          name: fullName.trim(),
          email: normalizedEmail,
          phone: phone.trim(),
          password
        });
        router.push(`/verify-email?email=${encodeURIComponent(normalizedEmail)}${nextParam}`);
        return;
      }

      if (role === "restaurant") {
        await registerRestaurantOwner({
          name: fullName.trim(),
          email: normalizedEmail,
          phone: phone.trim(),
          password,
          confirmPassword,
          restaurantName: restaurantName.trim(),
          restaurantAddress: restaurantAddress.trim(),
          contactPhone: phone.trim(),
          contactEmail: normalizedEmail
        });
        router.push(`/verify-email?email=${encodeURIComponent(normalizedEmail)}&restaurantOwner=1${nextParam}`);
        return;
      }

      if (!drivingLicenseFile) {
        setError("Upload a photo or PDF of your driving license.");
        return;
      }
      if (drivingLicenseFile.size > 10 * 1024 * 1024) {
        setError("Driving license file must be 10 MB or smaller.");
        return;
      }
      const licenseBase64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => {
          const result = typeof reader.result === "string" ? reader.result : "";
          const comma = result.indexOf(",");
          if (comma < 0) reject(new Error("Unable to read the selected license file."));
          else resolve(result.slice(comma + 1));
        };
        reader.onerror = () => reject(new Error("Unable to read the selected license file."));
        reader.readAsDataURL(drivingLicenseFile);
      });
      await registerRider({
        name: fullName.trim(),
        email: normalizedEmail,
        phone: phone.trim(),
        cnicNumber: cnicNumber.trim(),
        vehicleType: "Motorbike",
        vehicleRegistrationNumber: vehicleRegistrationNumber.trim(),
        documents: {
          drivingLicense: {
            fileName: drivingLicenseFile.name,
            mimeType: drivingLicenseFile.type,
            base64: licenseBase64
          }
        },
        password,
        confirmPassword
      });
      router.push(`/verify-email?email=${encodeURIComponent(normalizedEmail)}&rider=1${nextParam}`);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Unable to create your account.");
    } finally {
      setBusy(false);
    }
  }

  const nextQueryOnly = safeNext ? `?next=${encodeURIComponent(safeNext)}` : "";
  const activeOption = ROLE_OPTIONS.find((item) => item.value === role) ?? ROLE_OPTIONS[0];

  return (
    <AuthShell
      variant="customer"
      eyebrow="BITEWAY ACCOUNT"
      title="Create Your Account"
      description="Join BiteWay and get started."
      footer={<>Already have an account? <Link href={`/login${nextQueryOnly}`}>Sign in</Link></>}
      loading={busy}
    >
      <div className="register-role-select-wrap">
        <label className="register-role-label" htmlFor="register-role-select">
          What would you like to register as?
        </label>
        <select
          id="register-role-select"
          name="registrationRole"
          className="register-role-select"
          value={role}
          onChange={(event) => handleRoleChange(event.target.value as RegistrationRole)}
        >
          {ROLE_OPTIONS.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
        <p className="register-notice">{activeOption.hint}</p>
      </div>

      <form key={role} className="auth-form register-form-panel" onSubmit={submit}>
        <label className="auth-field">
          <span>{role === "restaurant" ? "Owner Full Name" : "Full Name"}</span>
          <input
            name="name"
            autoComplete="name"
            placeholder={role === "restaurant" ? "Owner full name" : "Your full name"}
            value={fullName}
            onChange={(event) => setFullName(event.target.value)}
            minLength={2}
            maxLength={100}
            required
          />
        </label>

        {role === "restaurant" && (
          <label className="auth-field">
            <span>Restaurant Name</span>
            <input
              name="restaurantName"
              placeholder="e.g. Spice Garden Kitchen"
              value={restaurantName}
              onChange={(event) => setRestaurantName(event.target.value)}
              minLength={2}
              maxLength={150}
              required
            />
          </label>
        )}

        <div className="auth-grid-two">
          <label className="auth-field">
            <span>Email Address</span>
            <input
              name="email"
              type="email"
              autoComplete="email"
              placeholder="you@example.com"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              required
            />
          </label>

          <label className="auth-field">
            <span>Phone Number</span>
            <input
              name="phone"
              type="tel"
              autoComplete="tel"
              placeholder="+92 300 1234567"
              value={phone}
              onChange={(event) => setPhone(event.target.value)}
              minLength={7}
              maxLength={25}
              required
            />
          </label>
        </div>

        {role === "restaurant" && (
          <label className="auth-field">
            <span>Restaurant Address</span>
            <input
              name="restaurantAddress"
              placeholder="Street, area, city"
              value={restaurantAddress}
              onChange={(event) => setRestaurantAddress(event.target.value)}
              minLength={5}
              maxLength={300}
              required
            />
          </label>
        )}

        {role === "rider" && (
          <div className="rider-registration-fields">
            <label className="auth-field">
              <span>CNIC</span>
              <input
                name="cnicNumber"
                placeholder="35202-1234567-1"
                value={cnicNumber}
                onChange={(event) => setCnicNumber(event.target.value)}
                minLength={5}
                maxLength={30}
                required
              />
            </label>
            <label className="auth-field">
              <span>Bike registration number</span>
              <input
                name="vehicleRegistrationNumber"
                autoComplete="off"
                placeholder="e.g. ABC 1234"
                value={vehicleRegistrationNumber}
                onChange={(event) => setVehicleRegistrationNumber(event.target.value)}
                minLength={2}
                maxLength={30}
                required
              />
            </label>
            <label className="auth-field rider-license-upload">
              <span>Driving license upload</span>
              <input
                name="drivingLicense"
                type="file"
                accept="image/jpeg,image/png,image/webp,application/pdf"
                onChange={(event) => setDrivingLicenseFile(event.target.files?.[0] ?? null)}
                required
              />
              <small>JPG, PNG, WebP, or PDF · up to 10 MB · visible to authorized Super Admin reviewers</small>
            </label>
          </div>
        )}

        <PasswordInput
          id="register-password"
          label="Password"
          value={password}
          onChange={setPassword}
          autoComplete="new-password"
        />
        <PasswordStrength password={password} />

        <PasswordInput
          id="register-confirm-password"
          label="Confirm Password"
          value={confirmPassword}
          onChange={setConfirmPassword}
          autoComplete="new-password"
        />

        <label className="auth-checkbox-row">
          <input
            type="checkbox"
            name="termsAccepted"
            checked={termsAccepted}
            onChange={(event) => setTermsAccepted(event.target.checked)}
            required
          />
          <span>
            I agree to BiteWay’s <Link href="/terms" target="_blank" rel="noopener noreferrer">Terms and Conditions</Link>{" "}
            and <Link href="/privacy" target="_blank" rel="noopener noreferrer">Privacy Policy</Link>.
          </span>
        </label>

        {error && <p className="auth-message error" role="alert">{error}</p>}

        <button className="auth-submit" type="submit" disabled={busy}>
          {busy ? (
            <><BiteWayLoading variant="button" message="Creating account" /> Creating account…</>
          ) : role === "restaurant" ? (
            "Register Restaurant"
          ) : role === "rider" ? (
            "Register as Rider"
          ) : (
            "Create Account"
          )}
        </button>
      </form>
    </AuthShell>
  );
}
