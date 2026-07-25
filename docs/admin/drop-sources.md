# Drop sources — admin help

The **Drop sources** panel (`/admin/drops`) pulls public inventory from
external marketplaces into your `dropped_domains` table. Each source has its
own on/off toggle, a manual **Run now** button (rate-limited to one scan per
source every 5 minutes), and a health-badged run history.

Below is exactly what each source does and does **not** expose — copy from
here when users email asking "why isn't domain X showing?"

---

## Dynadot

- **Pulls:** Public Marketplace listings (Buy Now + Make Offer) and live
  expired-auction inventory currently open for public bidding.
- **Does NOT pull:** Private portfolios, unlisted names, seller drafts, or
  any domain whose owner opted out of public syndication.
- **Seller choice:** Dynadot sellers opt in **per domain** when publishing
  to the marketplace. If a name is not publicly listed, it will not appear.
- **Docs:** https://www.dynadot.com/domain/api3.html
- **Terms of service:** https://www.dynadot.com/terms_conditions.html
- **Support:** https://www.dynadot.com/help/

## GoDaddy Auctions

- **Pulls:** Public GoDaddy **Auctions** catalog only — expiring, closeouts,
  7-day auctions, offer/counter-offer, and buy-now.
- **Does NOT pull:** Afternic-brokered names unless the seller cross-listed
  to Auctions. Private aftermarket inquiries are not exposed.
- **Seller choice:** GoDaddy sellers pick their venue per domain (Auctions,
  Afternic, or both). Only the Auctions surface is public.
- **Docs:** https://developer.godaddy.com/
- **Terms of service:** https://www.godaddy.com/legal/agreements/universal-terms-of-service-agreement
- **Support:** https://www.godaddy.com/help

## Sav

- **Pulls:** Sav Marketplace (Buy Now + Offer) plus expired-drop auctions
  currently open for bidding.
- **Does NOT pull:** Private portfolios, escrow-only deals, or names an
  owner has delisted.
- **Seller choice:** Sav sellers opt in **per domain** when publishing to
  the marketplace or auctioning a drop.
- **Docs:** https://www.sav.com/apis
- **Terms of service:** https://www.sav.com/terms
- **Support:** https://www.sav.com/contact

## ICANN CZDS (stubbed, disabled)

- **Pulls (when enabled):** Raw zone files — every currently-registered
  domain in an approved TLD. This is **registration data only**, NOT
  for-sale data.
- **Does NOT pull:** Any pricing, auction, or sale information. CZDS tells
  you a name exists in the zone, not whether it can be bought.
- **Seller choice:** N/A — this is a registry-operator feed.
- **How to enable:**
  1. Apply for zone file access at https://czds.icann.org/ (one request
     per TLD; approval takes a few days to a few weeks per registry).
  2. Once approved, contact support to flip the CZDS toggle on and load
     credentials.
- **Terms of service:** https://czds.icann.org/terms-and-conditions

---

## FAQ

**"Why isn't my friend's Dynadot domain showing?"**
Because they didn't publicly list it. All three marketplaces are opt-in per
domain. If the owner hasn't put the name on the public marketplace or
auction surface, no source can see it — this is by design.

**"Will this pull EVERY domain registered on GoDaddy?"**
No. That is private customer data. No third-party source offers it legally.
We only pull the subset of names the registrar publicly advertises.

**"Do these cost anything?"**
Dynadot, GoDaddy Auctions, and Sav are all free public feeds — no API keys
required. CZDS is also free but requires ICANN approval per TLD.

**"How do I stop a source without deleting it?"**
Toggle it off in the panel. History and settings are preserved; nothing new
gets pulled until you toggle it back on.

**"What's the rate limit?"**
One manual **Run now** per source every 5 minutes. Automated (scheduled)
runs are separate and configured in the drops schedule panel.

**"How do duplicates behave?"**
The `dropped_domains` table has a UNIQUE constraint on `domain` with a
normalization trigger (lowercase, trimmed). Any name we already have is
counted under **Dup** and left untouched.
