import { Link } from "@tanstack/react-router";
import { Gavel } from "lucide-react";

export function SiteFooter() {
  return (
    <footer className="mt-24 border-t border-hairline bg-surface/40">
      <div className="mx-auto grid w-full max-w-7xl gap-10 px-4 py-14 md:grid-cols-5 md:px-8">
        <div className="md:col-span-1">
          <div className="flex items-center gap-2">
            <span className="grid h-8 w-8 place-items-center rounded-sm bg-brass text-brass-foreground">
              <Gavel className="h-4 w-4" />
            </span>
            <span className="font-serif text-xl">Domainry</span>
          </div>
          <p className="mt-4 max-w-xs text-sm text-muted-foreground">
            A private auction house for premium domain names. Buy, lease, or bid.
          </p>
        </div>
        <FooterCol title="Marketplace" links={[
          ["Browse", "/browse"],
          ["Live auctions", "/auctions"],
          ["Drops", "/drops"],
          ["Sell a domain", "/pricing"],
        ]} />
        <FooterCol title="Company" links={[
          ["How it works", "/how-it-works"],
          ["Pricing", "/pricing"],
          ["Journal", "/blog"],
          ["FAQ", "/faq"],
        ]} />
        <FooterCol title="Legal" links={[
          ["Terms of Service", "/terms"],
          ["Privacy Policy", "/privacy"],
          ["Cookie Policy", "/cookies"],
          ["Acceptable Use", "/acceptable-use"],
          ["Refunds & Disputes", "/refunds"],
        ]} />
        <FooterCol title="Account" links={[
          ["Sign in", "/auth"],
          ["Dashboard", "/dashboard"],
        ]} />
      </div>
      <div className="border-t border-hairline">
        <div className="mx-auto flex w-full max-w-7xl flex-col gap-2 px-4 py-6 text-xs text-muted-foreground md:flex-row md:items-center md:justify-between md:px-8">
          <p>© {new Date().getFullYear()} Domainry. All rights reserved.</p>
          <p className="font-mono uppercase tracking-[0.2em]">Lot 001 · The Vault</p>
        </div>
      </div>
    </footer>
  );
}

function FooterCol({ title, links }: { title: string; links: [string, string][] }) {
  return (
    <div>
      <h4 className="mb-3 text-xs font-semibold uppercase tracking-[0.2em] text-brass">{title}</h4>
      <ul className="space-y-2 text-sm">
        {links.map(([label, href]) => (
          <li key={href}>
            <Link to={href} className="text-muted-foreground transition-colors hover:text-foreground">
              {label}
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
