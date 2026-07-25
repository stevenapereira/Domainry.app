import type { ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { SiteHeader } from "@/components/site/SiteHeader";
import { SiteFooter } from "@/components/site/SiteFooter";

export interface LegalPageProps {
  eyebrow: string;
  title: string;
  updated: string;
  intro?: string;
  children: ReactNode;
}

const LEGAL_LINKS: Array<[string, string]> = [
  ["Terms of Service", "/terms"],
  ["Privacy Policy", "/privacy"],
  ["Cookie Policy", "/cookies"],
  ["Acceptable Use", "/acceptable-use"],
  ["Refunds & Disputes", "/refunds"],
];

export function LegalPage({ eyebrow, title, updated, intro, children }: LegalPageProps) {
  return (
    <div>
      <SiteHeader />
      <main className="mx-auto grid w-full max-w-6xl gap-10 px-4 py-16 md:grid-cols-[220px_1fr] md:px-8 md:py-24">
        <aside className="hidden md:block">
          <p className="mb-4 font-mono text-[10px] uppercase tracking-[0.3em] text-brass">
            Rules of the house
          </p>
          <nav className="flex flex-col gap-2 border-l border-hairline pl-4">
            {LEGAL_LINKS.map(([label, href]) => (
              <Link
                key={href}
                to={href}
                className="text-sm text-muted-foreground transition-colors hover:text-foreground"
                activeProps={{ className: "text-foreground font-medium" }}
              >
                {label}
              </Link>
            ))}
          </nav>
        </aside>
        <article>
          <p className="font-mono text-xs uppercase tracking-[0.3em] text-brass">{eyebrow}</p>
          <h1 className="mt-4 font-serif text-4xl md:text-6xl">{title}</h1>
          <p className="mt-3 text-xs text-muted-foreground">Last updated · {updated}</p>
          {intro ? (
            <p className="mt-6 max-w-3xl text-base leading-relaxed text-muted-foreground">{intro}</p>
          ) : null}
          <div className="legal-prose mt-10 max-w-3xl space-y-6 text-sm leading-relaxed text-foreground/90 [&_h2]:mt-10 [&_h2]:font-serif [&_h2]:text-2xl [&_h2]:text-foreground [&_h3]:mt-6 [&_h3]:font-serif [&_h3]:text-lg [&_h3]:text-foreground [&_ul]:list-disc [&_ul]:pl-6 [&_ol]:list-decimal [&_ol]:pl-6 [&_li]:mt-1 [&_a]:text-brass [&_a:hover]:underline">
            {children}
          </div>
        </article>
      </main>
      <SiteFooter />
    </div>
  );
}
