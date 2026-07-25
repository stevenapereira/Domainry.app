import { createFileRoute } from "@tanstack/react-router";
import { LegalPage } from "@/components/site/LegalPage";

const URL = "https://domainry.app/acceptable-use";
const UPDATED = "July 18, 2026";

export const Route = createFileRoute("/acceptable-use")({
  head: () => ({
    meta: [
      { title: "Acceptable Use Policy — Domainry" },
      { name: "description", content: "Rules for what you can and cannot list, bid on, or do on Domainry, and how we enforce them." },
      { property: "og:title", content: "Domainry Acceptable Use Policy" },
      { property: "og:description", content: "House rules for listings, bids, promotions, and conduct on Domainry." },
      { property: "og:url", content: URL },
      { property: "og:type", content: "article" },
    ],
    links: [{ rel: "canonical", href: URL }],
  }),
  component: AupPage,
});

function AupPage() {
  return (
    <LegalPage
      eyebrow="House rules"
      title="Acceptable Use Policy"
      updated={UPDATED}
      intro="Domainry is a curated marketplace. To keep it that way we enforce these rules alongside the Terms of Service. Break them and we may take down listings, cancel bids, withhold payouts, or suspend accounts."
    >
      <h2>1. Listings</h2>
      <ul>
        <li>Only list domains you own or are authorised to transfer.</li>
        <li>No trademark infringement, typosquatting on protected marks, or bad-faith cybersquatting.</li>
        <li>No domains associated with malware, phishing, CSAM, terrorism, illegal drugs, weapons, or human trafficking.</li>
        <li>No misleading titles, fake valuations, or fabricated traffic claims. Humbleworth and SEO figures shown on the site are estimates and must be presented as such.</li>
        <li>Category, keyword, and description fields must accurately reflect the domain.</li>
      </ul>

      <h2>2. Auctions &amp; bidding</h2>
      <ul>
        <li>No shill bidding, ring bidding, or bidding from accounts you control on your own auctions.</li>
        <li>No manipulation of reserve, extension, or ending-soon logic.</li>
        <li>Winning bids are binding. Repeated non-payment leads to suspension.</li>
      </ul>

      <h2>3. Rentals &amp; advertise-my-domain</h2>
      <ul>
        <li>Advertised monthly rentals must be honoured for the term stated at checkout.</li>
        <li>You must be able to point the domain to the renter’s DNS within 3 business days.</li>
      </ul>

      <h2>4. Payments &amp; promotions</h2>
      <ul>
        <li>No chargeback abuse. Contact us first — see <a href="/refunds">Refunds &amp; Disputes</a>.</li>
        <li>No stacking identical active promotions on the same listing.</li>
        <li>Boost and homepage promotions do not guarantee a sale.</li>
      </ul>

      <h2>5. Content &amp; messaging</h2>
      <ul>
        <li>No harassment, hate speech, spam, or unsolicited marketing via the messages, offers, or inquiry system.</li>
        <li>No sharing of personal data of other users.</li>
      </ul>

      <h2>6. Technical abuse</h2>
      <ul>
        <li>No scraping, mass-downloading, or unauthorised access to admin, API, or database resources.</li>
        <li>No attempts to bypass rate limits, Turnstile challenges, or CSRF protections.</li>
        <li>Report vulnerabilities to <a href="mailto:security@domainry.app">security@domainry.app</a>; do not test in production against other users’ data.</li>
      </ul>

      <h2>7. Reporting &amp; enforcement</h2>
      <p>Report listings or users that violate this policy to <a href="mailto:abuse@domainry.app">abuse@domainry.app</a>. Enforcement actions include warnings, listing removal, bid cancellation, fee forfeiture, withheld payouts, account suspension, and permanent bans. We keep an admin audit log of enforcement actions.</p>
    </LegalPage>
  );
}
