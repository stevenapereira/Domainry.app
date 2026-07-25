import { createFileRoute } from "@tanstack/react-router";
import { LegalPage } from "@/components/site/LegalPage";
import { COMPANY_ADDRESS_LINES } from "@/lib/company";

const URL = "https://domainry.app/terms";
const UPDATED = "July 18, 2026";

export const Route = createFileRoute("/terms")({
  head: () => ({
    meta: [
      { title: "Terms of Service — Domainry" },
      { name: "description", content: "The rules that govern buying, renting, auctioning, and listing domain names on Domainry, including account, payment, and dispute terms." },
      { property: "og:title", content: "Domainry Terms of Service" },
      { property: "og:description", content: "The rules that govern buying, renting, auctioning, and listing domain names on Domainry." },
      { property: "og:url", content: URL },
      { property: "og:type", content: "article" },
    ],
    links: [{ rel: "canonical", href: URL }],
  }),
  component: TermsPage,
});

function TermsPage() {
  return (
    <LegalPage
      eyebrow="The rulebook"
      title="Terms of Service"
      updated={UPDATED}
      intro="These Terms of Service (‘Terms’) form a binding agreement between you and Domainry (‘we’, ‘us’). By creating an account, browsing listings, or transacting on the platform you agree to them. If you do not agree, do not use Domainry."
    >
      <h2>1. Eligibility &amp; accounts</h2>
      <p>You must be at least 18 years old and legally able to enter contracts in your jurisdiction. You are responsible for the accuracy of your account information, the security of your credentials, and every action taken under your account. We may suspend or close accounts that violate these Terms or create risk for the marketplace.</p>

      <h2>2. Listings, sales &amp; leases</h2>
      <p>Sellers warrant that they own, or are authorised to transfer, every domain they list, and that the domain is free of third-party claims. Prices, reserves, lease terms, and durations shown at checkout are binding. A successful sale, winning bid, or accepted lease creates a binding contract between buyer and seller; Domainry facilitates the transaction but is not itself the seller.</p>

      <h2>3. Auctions</h2>
      <ul>
        <li>Auctions run for the duration selected at creation (3, 7, or 14 days) and may be scheduled to start immediately or within 5 days.</li>
        <li>Bids are binding offers to purchase at the bid amount plus applicable fees.</li>
        <li>If a reserve price is set and not met, the seller is not obliged to complete the sale.</li>
        <li>Retracting or refusing to honour a winning bid may result in fees, suspension, or removal from the platform.</li>
      </ul>

      <h2>4. Fees, payments &amp; taxes</h2>
      <p>Marketplace fees, closing fees, promotion prices, and membership tier pricing are displayed on the pricing page and inside each flow. Payments are processed through Stripe; by transacting you also accept Stripe’s terms. You are responsible for any taxes, VAT, GST, or duties arising from your sales, rentals, or promotions.</p>

      <h2>5. Domain transfer &amp; escrow</h2>
      <p>Sellers must initiate transfer of a sold domain within 5 business days of payment confirmation. Rentals require the seller to point the domain to the buyer’s nameservers or configured DNS within 3 business days. Where escrow is used, funds are released to the seller only after the buyer confirms successful transfer or the escrow window closes without dispute.</p>

      <h2>6. Advertise-my-domain listings</h2>
      <p>Users may submit third-party domains for rental via the ‘Advertise my domain’ flow. You warrant that you control or are authorised by the registrant, and that any monthly lease terms you advertise are accurate. Domainry may remove any submission that appears misleading, infringing, or spammy.</p>

      <h2>7. Prohibited conduct</h2>
      <p>See the <a href="/acceptable-use">Acceptable Use Policy</a>. In short: no fraud, no infringement, no shill bidding, no scraping, no malware, no misuse of another registrant’s trademark.</p>

      <h2>8. Intellectual property</h2>
      <p>Domainry, the wordmark, brass gavel device, art-deco visual identity, and site copy are our intellectual property. Listing content that you submit remains yours, but you grant us a worldwide, non-exclusive licence to display, cache, and syndicate it as needed to operate the marketplace.</p>

      <h2>9. Third-party services</h2>
      <p>We integrate with Stripe (payments), Supabase (data &amp; auth), Humbleworth (valuations), Semrush (SEO reports), and RDAP registries. Their availability affects platform features and their own terms apply where they process your data.</p>

      <h2>10. Disclaimers &amp; limitation of liability</h2>
      <p>Domainry is provided ‘as is’. We do not warrant that any valuation, SEO estimate, or availability check is accurate. To the fullest extent permitted by law, our aggregate liability arising out of or relating to these Terms is limited to the fees you paid us in the 12 months preceding the claim. We are not liable for indirect, incidental, or consequential damages.</p>

      <h2>11. Indemnity</h2>
      <p>You agree to indemnify Domainry against claims arising from your listings, transactions, content, or breach of these Terms.</p>

      <h2>12. Termination</h2>
      <p>Either party may terminate the account relationship at any time. Sections that by their nature should survive termination (fees owed, IP, disclaimers, limitations, dispute resolution) will do so.</p>

      <h2>13. Changes to these Terms</h2>
      <p>We may update these Terms from time to time. Material changes will be notified in-app or by email. Continued use after the effective date constitutes acceptance.</p>

      <h2>14. Governing law &amp; disputes</h2>
      <p>These Terms are governed by the laws of England &amp; Wales, without regard to conflict-of-laws principles. Disputes will first be attempted to be resolved through the process described in <a href="/refunds">Refunds &amp; Disputes</a>, then submitted to the exclusive jurisdiction of the courts of England &amp; Wales unless local mandatory consumer law provides otherwise.</p>

      <h2>15. Contact</h2>
      <p>Questions about these Terms? Email <a href="mailto:legal@domainry.app">legal@domainry.app</a>, or write to us at:</p>
      <address className="not-italic">
        {COMPANY_ADDRESS_LINES.map((line) => (
          <div key={line}>{line}</div>
        ))}
      </address>
    </LegalPage>
  );
}
