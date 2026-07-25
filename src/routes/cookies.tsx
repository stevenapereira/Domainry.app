import { createFileRoute } from "@tanstack/react-router";
import { LegalPage } from "@/components/site/LegalPage";

const URL = "https://domainry.app/cookies";
const UPDATED = "July 18, 2026";

export const Route = createFileRoute("/cookies")({
  head: () => ({
    meta: [
      { title: "Cookie Policy — Domainry" },
      { name: "description", content: "The cookies and similar technologies Domainry uses for authentication, analytics, and abuse prevention." },
      { property: "og:title", content: "Domainry Cookie Policy" },
      { property: "og:description", content: "How Domainry uses cookies for auth, analytics, and abuse prevention." },
      { property: "og:url", content: URL },
      { property: "og:type", content: "article" },
    ],
    links: [{ rel: "canonical", href: URL }],
  }),
  component: CookiesPage,
});

function CookiesPage() {
  return (
    <LegalPage
      eyebrow="Small bites"
      title="Cookie Policy"
      updated={UPDATED}
      intro="Cookies and similar technologies (local storage, session storage) help Domainry keep you signed in, remember your theme, protect against bots, and understand how the marketplace is used."
    >
      <h2>1. Strictly necessary</h2>
      <ul>
        <li>Authentication tokens (via Supabase) — required to sign in and stay signed in.</li>
        <li>CSRF protection cookies on admin routes.</li>
        <li>Cloudflare Turnstile challenges for spam and abuse prevention.</li>
        <li>Theme preference (light/dark) in local storage.</li>
      </ul>

      <h2>2. Analytics</h2>
      <p>We record aggregated, session-scoped analytics events (page views, drop clicks, listing impressions) to improve the product. Where required by law we ask for consent before setting non-essential analytics identifiers.</p>

      <h2>3. Third-party</h2>
      <p>Stripe sets its own cookies on checkout to detect fraud. Cloudflare sets cookies to protect the site from malicious traffic. Their cookie disclosures live on their own websites.</p>

      <h2>4. Managing cookies</h2>
      <p>You can clear cookies and local storage from your browser at any time. Blocking strictly-necessary cookies will break sign-in and other core flows.</p>

      <h2>5. Changes</h2>
      <p>If we add material new technologies we will update this page and, where legally required, ask for renewed consent.</p>
    </LegalPage>
  );
}
