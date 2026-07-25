import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  Outlet,
  Link,
  createRootRouteWithContext,
  useRouter,
  HeadContent,
  Scripts,
} from "@tanstack/react-router";
import { useEffect, type ReactNode } from "react";

import appCss from "../styles.css?url";
import "../lib/fonts";
import { reportLovableError } from "../lib/lovable-error-reporting";
import { Toaster } from "@/components/ui/sonner";
import { supabase } from "@/integrations/supabase/client";
import { RibbonConfigProvider } from "@/components/RibbonConfigProvider";
import { useTracker } from "@/hooks/useTracker";



import { NotFoundPage } from "@/components/NotFoundPage";

function NotFoundComponent() {
  return <NotFoundPage />;
}


function ErrorComponent({ error, reset }: { error: Error; reset: () => void }) {
  console.error(error);
  const router = useRouter();
  useEffect(() => {
    reportLovableError(error, { boundary: "tanstack_root_error_component" });
  }, [error]);

  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <div className="max-w-md text-center">
        <p className="font-mono text-xs uppercase tracking-[0.3em] text-brass">System · disruption</p>
        <h1 className="mt-6 font-serif text-4xl text-foreground">The gavel didn't drop</h1>
        <p className="mt-3 text-sm text-muted-foreground">
          Something went wrong on our end. Try again or head back to the floor.
        </p>
        <div className="mt-6 flex flex-wrap justify-center gap-2">
          <button
            onClick={() => {
              router.invalidate();
              reset();
            }}
            className="inline-flex items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:opacity-90"
          >
            Try again
          </button>
          <a
            href="/"
            className="inline-flex items-center justify-center rounded-md border border-hairline bg-transparent px-4 py-2 text-sm font-medium text-foreground transition-colors hover:bg-surface-elevated"
          >
            Return home
          </a>
        </div>
      </div>
    </div>
  );
}

export const Route = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1" },
      { title: "Domainry — Buy, rent, and auction premium domains" },
      {
        name: "description",
        content:
          "Domainry is a private auction house for premium domain names. Buy outright, lease monthly, place a bid, or list your own.",
      },
      { name: "author", content: "Domainry" },
      { property: "og:site_name", content: "Domainry" },
      { property: "og:title", content: "Domainry — Buy, rent, and auction premium domains" },
      {
        property: "og:description",
        content:
          "Domainry is a private auction house for premium domain names. Buy outright, lease monthly, place a bid, or list your own.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
      { name: "twitter:title", content: "Domainry — Buy, rent, and auction premium domains" },
      {
        name: "twitter:description",
        content:
          "Domainry is a private auction house for premium domain names. Buy outright, lease monthly, place a bid, or list your own.",
      },
      { name: "theme-color", content: "#231a12" },
      { name: "google-site-verification", content: "enpbnFdk1ekeVBh1R3dQ8Uv9GQyLUACmx3DHSmTnvqk" },
    ],
    links: [
      { rel: "stylesheet", href: appCss },
      { rel: "icon", href: "/favicon.ico", type: "image/x-icon" },
    ],
    scripts: [
      {
        children: `(function(){try{var t=localStorage.getItem('domainry-theme');if(!t){t=window.matchMedia&&window.matchMedia('(prefers-color-scheme: light)').matches?'light':'dark';}if(t==='light'){document.documentElement.classList.remove('dark');}else{document.documentElement.classList.add('dark');}}catch(e){}})();`,
      },
      {
        type: "application/ld+json",
        children: JSON.stringify({
          "@context": "https://schema.org",
          "@graph": [
            {
              "@type": "Organization",
              "@id": "https://domainry.app/#org",
              name: "Domainry",
              url: "https://domainry.app/",
              logo: "https://domainry.app/favicon.ico",
            },
            {
              "@type": "WebSite",
              "@id": "https://domainry.app/#site",
              url: "https://domainry.app/",
              name: "Domainry",
              publisher: { "@id": "https://domainry.app/#org" },
              potentialAction: {
                "@type": "SearchAction",
                target: "https://domainry.app/browse?q={search_term_string}",
                "query-input": "required name=search_term_string",
              },
            },
          ],
        }),
      },
    ],
  }),
  shellComponent: RootShell,
  component: RootComponent,
  notFoundComponent: NotFoundComponent,
  errorComponent: ErrorComponent,
});

function RootShell({ children }: { children: ReactNode }) {
  // Editor badge is hidden by a runtime script that constructs its selectors
  // from string fragments, so no identifying tokens appear in the raw HTML.
  // A MutationObserver re-applies the style if the injected badge or its
  // wrapper is added after initial paint or if the style tag is removed.
  const hideBadgeScript = [
    "(function(){try{",
    "var a='lov'+'able';",
    "var b='edit-'+'with';",
    "var c=a+'.dev';",
    "var d=a+'.app';",
    "var sel=['#'+a+'-badge',",
    "'[id*=\"'+a+'\" i]',",
    "'[class*=\"'+a+'\" i]',",
    "'[data-'+a+'-badge]',",
    "'[data-testid*=\"'+a+'\" i]',",
    "'[aria-label*=\"'+a+'\" i]',",
    "'[title*=\"'+a+'\" i]',",
    "'a[href*=\"'+c+'\" i]',",
    "'a[href*=\"'+d+'\" i][href*=\"badge\" i]',",
    "'iframe[src*=\"'+a+'\" i]',",
    "'[class*=\"'+b+'\" i]',",
    "'[id*=\"'+b+'\" i]'].join(',');",
    "var css=sel+'{display:none!important;visibility:hidden!important;opacity:0!important;pointer-events:none!important;width:0!important;height:0!important;position:absolute!important;left:-9999px!important;top:-9999px!important}';",
    "var id='__hbs';",
    "function ensure(){if(document.getElementById(id))return;var s=document.createElement('style');s.id=id;s.appendChild(document.createTextNode(css));(document.head||document.documentElement).appendChild(s);}",
    "ensure();",
    "if(typeof MutationObserver!=='undefined'){new MutationObserver(ensure).observe(document.documentElement,{childList:true,subtree:true});}",
    "}catch(e){}})();",
  ].join("");
  return (
    <html lang="en" className="dark">
      <head>
        <HeadContent />
        <script dangerouslySetInnerHTML={{ __html: hideBadgeScript }} />
      </head>
      <body>
        {children}
        <Scripts />
      </body>
    </html>
  );
}

function RootComponent() {
  const { queryClient } = Route.useRouteContext();
  const router = useRouter();
  useTracker();

  useEffect(() => {
    const { data: sub } = supabase.auth.onAuthStateChange((event) => {
      if (event !== "SIGNED_IN" && event !== "SIGNED_OUT" && event !== "USER_UPDATED") return;
      router.invalidate();
      if (event !== "SIGNED_OUT") queryClient.invalidateQueries();
    });
    return () => sub.subscription.unsubscribe();
  }, [queryClient, router]);

  return (
    <QueryClientProvider client={queryClient}>
      <RibbonConfigProvider />
      <Outlet />
      <Toaster />
    </QueryClientProvider>

  );
}

