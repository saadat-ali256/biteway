import Link from "next/link";
import type { ReactNode } from "react";
import { BrandLogo } from "@/components/layout/BrandLogo";
import { Header } from "@/components/layout/Header";

export function AuthShell({
  eyebrow,
  title,
  description,
  children,
  footer,
  variant = "workspace",
  loading = false,
  loginMascot = false
}: {
  eyebrow: string;
  title: string;
  description: string;
  children: ReactNode;
  footer: ReactNode;
  variant?: "customer" | "workspace";
  loading?: boolean;
  loginMascot?: boolean;
}) {
  return (
    <>
      {variant === "customer" && <Header />}
      <main className={`auth-page${variant === "customer" ? " auth-page-customer" : ""}${loginMascot ? " auth-page--login" : ""}`}>
        <div className="auth-glow auth-glow-one" />
        <div className="auth-glow auth-glow-two" />
        <div className="auth-frame">
          {!loginMascot && <Link className="auth-brand" href="/" aria-label="BiteWay home"><BrandLogo alt="BiteWay" className="auth-brand-logo" pulse={loading} /></Link>}
          <section className={`auth-card${loginMascot ? " auth-card--login" : ""}`}>
            <div className={`auth-card-aside${loginMascot ? " auth-card-aside--login" : ""}`}>
              {loginMascot
                ? <picture className="auth-login-mascot">
                    <source srcSet="/images/biteway-login-bear-animated.webp" type="image/webp" media="(prefers-reduced-motion: no-preference)" />
                  <img className="auth-login-mascot-image" src="/images/biteway-login-bear.png" alt="" width={373} height={360} loading="eager" />
                  </picture>
                : <BrandLogo className="auth-aside-logo" pulse={loading} />}
              <span className="auth-kicker">GOOD FOOD. GOOD MOOD.</span>
              <h2>Make room<br />for something<br /><em>delicious.</em></h2>
              <p>Your local favourites, a little closer to your table.</p>
              {loginMascot && <div className="auth-mascot-decorations" aria-hidden="true">
                <span className="auth-mascot-decoration auth-mascot-decoration--burger">🍔</span>
                <span className="auth-mascot-decoration auth-mascot-decoration--pizza">🍕</span>
                <span className="auth-mascot-decoration auth-mascot-decoration--fries">🍟</span>
              </div>}
              <div className="auth-aside-foot"><i /> Fresh picks, just for you</div>
            </div>
            <div className="auth-card-main">
              <span className="auth-eyebrow">{eyebrow}</span>
              <h1>{title}</h1>
              <p className="auth-description">{description}</p>
              {children}
              <div className="auth-footer">{footer}</div>
            </div>
          </section>
          <div className="auth-bottom"><span>© BiteWay</span><span>Good food brings us together.</span></div>
        </div>
      </main>
    </>
  );
}
