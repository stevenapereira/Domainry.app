import { createFileRoute } from "@tanstack/react-router";
import { LegalPage } from "@/components/site/LegalPage";

const URL = "https://domainry.app/refunds";
const UPDATED = "July 18, 2026";

export const Route = createFileRoute("/refunds")({
  head: () => ({
    meta: [
      { title: "Refunds & Disputes — Domainry" },
      { name: "description", content: "How refunds, chargebacks, and disputes work on Domainry across sales, rentals, auctions, promotions, and SEO reports." },
      { property: "og:title", content: "Domainry Refunds & Disputes" },
      { property: "og:description", content: "Refunds, chargebacks, and dispute resolution on Domainry." },
      { property: "og:url", content: URL },
      { property: "og:type", content: "article" },
    ],
    links: [{ rel: "canonical", href: URL }],
  }),
  component: RefundsPage,
});

function RefundsPage() {
  return (
    <LegalPage
      eyebrow="If things go sideways"
      title="Refunds &amp; Disputes"
      updated={UPDATED}
      intro="Most Domainry transactions complete cleanly. When they don’t, this page explains what we’ll do, what we won’t, and how to open a case."
    >
      <h2>1. Domain sales</h2>
      <ul>
        <li>If the seller fails to initiate transfer within 5 business days of payment, contact <a href="mailto:support@domainry.app">support@domainry.app</a>. We will attempt to mediate and, if unresolved within 10 business days, issue a full refund.</li>
        <li>If the domain does not match the listing (wrong TLD, subject to a UDRP claim, unresolved lien), you may open a dispute within 7 days of transfer for a full refund on return of the domain.</li>
        <li>Once the domain has been successfully transferred to your account and the 7-day dispute window has closed, sales are final.</li>
      </ul>

      <h2>2. Domain rentals</h2>
      <ul>
        <li>Monthly leases can be cancelled at any time; you will not be charged for future months. Partial months are not refunded.</li>
        <li>If the domain becomes unreachable through the seller’s fault for more than 72 hours, the current month is refundable pro-rata.</li>
      </ul>

      <h2>3. Auctions</h2>
      <ul>
        <li>Winning bids are binding. Refunds only apply where the seller cannot deliver the domain.</li>
        <li>Bid retractions are not permitted except in the case of an obvious typographical error notified within 10 minutes of the bid.</li>
      </ul>

      <h2>4. Promotions &amp; boosts</h2>
      <p>Bumps, homepage placements, and other paid promotions are non-refundable once activated. If a promotion fails to run for a technical reason on our side we will re-run it or credit the same value.</p>

      <h2>5. SEO reports</h2>
      <p>SEO reports are digital goods generated instantly. They are non-refundable once viewed. If a report fails to generate, contact support for a re-run or refund.</p>

      <h2>6. Memberships</h2>
      <p>Membership tiers are billed monthly and cancellable at any time; you retain access until the end of the current billing period. Downgrades take effect at renewal.</p>

      <h2>7. Chargebacks</h2>
      <p>Please contact us before opening a chargeback with your card issuer. Chargebacks bypass our dispute process and may result in suspension while we investigate.</p>

      <h2>8. How to open a dispute</h2>
      <ol>
        <li>Email <a href="mailto:support@domainry.app">support@domainry.app</a> from the address on your account, with the order or auction ID.</li>
        <li>We acknowledge within 2 business days.</li>
        <li>Both parties have 7 days to submit evidence.</li>
        <li>We issue a decision within 10 business days of the evidence deadline.</li>
      </ol>
      <p>Decisions are final on the platform but do not affect any statutory rights you have as a consumer under your local law.</p>
    </LegalPage>
  );
}
