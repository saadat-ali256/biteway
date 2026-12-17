export function PasswordStrength({ password }: { password: string }) {
  const checks = [
    password.length >= 12,
    /[a-z]/.test(password) && /[A-Z]/.test(password),
    /\d/.test(password),
    /[^A-Za-z0-9]/.test(password)
  ];
  const strength = checks.filter(Boolean).length;
  const label = password.length === 0 ? "Use 12+ characters with mixed case, a number and a symbol." :
    strength < 3 ? "Add more character variety." : strength === 3 ? "Almost there — add one more requirement." : "Strong password";
  return <div className="password-strength" aria-live="polite">
    <div className="strength-bars">{checks.map((passed, index) => <i className={index < strength ? "filled" : ""} key={index} />)}</div>
    <small>{label}</small>
  </div>;
}
