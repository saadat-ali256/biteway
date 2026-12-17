type CheckoutStep = "cart" | "delivery" | "payment" | "confirmation";

const STEPS: Array<{ id: CheckoutStep; label: string }> = [
  { id: "cart", label: "Cart" },
  { id: "delivery", label: "Delivery" },
  { id: "payment", label: "Payment" },
  { id: "confirmation", label: "Confirmation" }
];

export function CheckoutProgress({ currentStep }: { currentStep: CheckoutStep }) {
  const currentIndex = STEPS.findIndex((step) => step.id === currentStep);

  return (
    <nav className="checkout-progress" aria-label="Checkout progress">
      <ol className={`checkout-progress__steps checkout-progress__steps--${currentStep}`}>
        {STEPS.map((step, index) => {
          const state = index < currentIndex ? "complete" : index === currentIndex ? "active" : "upcoming";
          return (
            <li
              key={step.id}
              className={`checkout-progress__step checkout-progress__step--${state}`}
              aria-current={state === "active" ? "step" : undefined}
            >
              <span className="checkout-progress__dot" aria-hidden="true">
                {state === "complete" ? "✓" : index + 1}
              </span>
              <span className="checkout-progress__label">{step.label}</span>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
