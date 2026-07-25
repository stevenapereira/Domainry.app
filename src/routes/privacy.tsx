import { createFileRoute } from "@tanstack/react-router";
import { COMPANY_ADDRESS_LINES } from "@/lib/company";
import { LegalPage } from "@/components/site/LegalPage";

const URL = "https://domainry.app/privacy";
const UPDATED = "July 18, 2026";

export const Route = createFileRoute("/privacy")({
  head: () => ({
    meta: [
      { title: "Privacy Policy — Domainry" },
      { name: "description", content: "How Domainry collects, uses, and protects personal data across accounts, listings, payments, and analytics." },
      { property: "og:title", content: "Domainry Privacy Policy" },
      { property: "og:description", content: "How Domainry collects, uses, and protects personal data." },
      { property: "og:url", content: URL },
      { property: "og:type", content: "article" },
    ],
    links: [{ rel: "canonical", href: URL }],
  }),
  component: PrivacyPage,
});

function PrivacyPage() {
  return (
    <LegalPage
      eyebrow="Your data"
      title="Privacy Policy"
      updated={UPDATED}
      intro="This page is maintained by Domainry to answer common questions about how we handle personal data on the Domainry marketplace. It is app-owner editable content, not an independent certification."
    >
      <h2>1. What we collect</h2>
      <ul>
        <li><strong>Account data</strong>: email address, display name, hashed password (via our auth provider), optional avatar and profile slug.</li>
        <li><strong>Listing data</strong>: domains you list, prices, descriptions, categories, and media you upload.</li>
        <li><strong>Transactional data</strong>: order and lease records, payout preferences, invoice metadata. Card details are handled by Stripe and never touch our servers.</li>
        <li><strong>Usage data</strong>: pages viewed, listings favourited, search terms, click events on drops, and coarse device/viewport information for analytics and abuse-prevention.</li>
        <li><strong>Support &amp; messages</strong>: content of messages, offers, and support tickets you send through the platform.</li>
      </ul>

      <h2>2. How we use it</h2>
      <ul>
        <li>Operate the marketplace (accounts, listings, bidding, checkout, rentals, promotions).</li>
        <li>Prevent fraud, spam, and abuse — including rate limiting, Turnstile challenges, and audit logging.</li>
        <li>Provide analytics dashboards to sellers about their own listings.</li>
        <li>Send transactional email (receipts, bid updates, watch alerts) and, if you opt in, marketing email.</li>
        <li>Improve product quality and diagnose errors via structured logs and correlation IDs.</li>
      </ul>

      <h2>3. Legal bases (GDPR/UK GDPR)</h2>
      <ul>
        <li><strong>Contract</strong> — to provide the marketplace you signed up for.</li>
        <li><strong>Legitimate interests</strong> — fraud prevention, security, product analytics, and communicating about your account.</li>
        <li><strong>Consent</strong> — non-essential cookies and marketing email; you can withdraw at any time.</li>
        <li><strong>Legal obligation</strong> — tax, accounting, and lawful requests.</li>
      </ul>

      <h2>4. Sharing</h2>
      <p>We share the minimum data necessary with the processors that keep the platform running:</p>
      <ul>
        <li><strong>Stripe</strong> — payments, payouts, tax IDs.</li>
        <li><strong>Supabase</strong> — database, storage, and authentication.</li>
        <li><strong>Humbleworth</strong> — domain valuations (domain name only).</li>
        <li><strong>Semrush</strong> — SEO reports you purchase (domain name only).</li>
        <li><strong>RDAP registries</strong> — availability lookups (domain name only).</li>
        <li><strong>Cloudflare Turnstile</strong> — bot protection.</li>
      </ul>
      <p>We do not sell personal data. We may disclose data to comply with law or a valid legal request.</p>

      <h2>5. Retention</h2>
      <p>Account data is kept while your account is open and for up to 24 months after closure for fraud prevention and accounting. Transaction records are kept for the minimum period required by tax and accounting law (typically 6–7 years). Structured logs are retained for up to 90 days.</p>

      <h2>6. Your rights</h2>
      <p>Depending on where you live you may have rights to access, correct, delete, port, or restrict processing of your personal data, and to object to certain processing. Contact us at <a href="mailto:privacy@domainry.app">privacy@domainry.app</a>. You may also lodge a complaint with your local data protection authority (in the UK, the ICO).</p>

      <h2>7. International transfers</h2>
      <p>Our processors may store or process data outside your region. Where applicable, transfers are protected by Standard Contractual Clauses and additional safeguards.</p>

      <h2>8. Security</h2>
      <p>We use industry-standard controls including TLS in transit, row-level security in the database, hashed passwords, rate limiting, admin CSRF protection, and signed CI artefacts (SBOMs). No system is perfectly secure — please use a strong, unique password and enable multi-factor authentication where offered.</p>

      <h2>9. Children</h2>
      <p>Domainry is not directed to children under 16. Do not use the platform if you are under the minimum age.</p>

      <h2>10. Changes</h2>
      <p>We will post material changes here and, where required, notify you by email. Continued use after the effective date constitutes acceptance.</p>

      <h2>11. Contact</h2>
      <p>Data controller: UK Unlimited Apps. Email <a href="mailto:privacy@domainry.app">privacy@domainry.app</a>, or write to us at:</p>
      <address className="not-italic">
        {COMPANY_ADDRESS_LINES.map((line) => (
          <div key={line}>{line}</div>
        ))}
      </address>
    </LegalPage>
  );
}
