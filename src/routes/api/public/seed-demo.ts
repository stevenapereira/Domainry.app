import { createFileRoute } from "@tanstack/react-router";

// Demo data seeder. Auth: x-cron-secret header (CRON_SECRET).
// All demo rows are tagged by the email suffix @demo.domainry.test so they
// can be removed in one shot with action=delete. Do not use in production.

const DEMO_EMAIL_SUFFIX = "@demo.domainry.test";
const TLDS = ["com", "net", "io", "ai", "co", "app", "dev", "xyz", "shop", "org"];
const TYPES = ["buy", "rent", "auction"] as const;

function buildDemoUsers() {
  const rows: Array<{
    email: string;
    display: string;
    domain: string;
    tld: string;
    listing_type: (typeof TYPES)[number];
    buy_price: number | null;
    monthly_price: number | null;
    reserve_price: number | null;
  }> = [];
  for (let i = 1; i <= 50; i++) {
    const padded = String(i).padStart(3, "0");
    // vary SLD length between 7 and 16 chars
    const suffix = "x".repeat((i - 1) % 10);
    const sld = `test${padded}${suffix}`;
    const tld = TLDS[(i - 1) % TLDS.length];
    const listing_type = TYPES[(i - 1) % TYPES.length];
    const buy_price =
      listing_type === "buy" || listing_type === "auction" ? 500 + i * 25 : null;
    const monthly_price = listing_type === "rent" ? 20 + i : null;
    const reserve_price = listing_type === "auction" ? 400 + i * 20 : null;
    rows.push({
      email: `test${padded}${DEMO_EMAIL_SUFFIX}`,
      display: `Demo User ${padded}`,
      domain: `${sld}.${tld}`,
      tld,
      listing_type,
      buy_price,
      monthly_price,
      reserve_price,
    });
  }
  return rows;
}

async function handleCreate() {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const rows = buildDemoUsers();
  const created: string[] = [];
  const errors: Array<{ email: string; error: string }> = [];
  const listingRows: Array<Record<string, unknown>> = [];

  for (const r of rows) {
    // idempotent: if user exists we reuse it
    const { data: existing } = await supabaseAdmin.auth.admin.listUsers({
      page: 1,
      perPage: 1,
    });
    // listUsers doesn't filter by email; use getUserByEmail via query on auth
    const { data: found } = await supabaseAdmin
      .from("profiles")
      .select("id")
      .eq("display_name", r.display)
      .maybeSingle();

    let userId = found?.id as string | undefined;
    if (!userId) {
      const { data: u, error } = await supabaseAdmin.auth.admin.createUser({
        email: r.email,
        password: "DemoPass!2026",
        email_confirm: true,
        user_metadata: { display_name: r.display, demo: true },
      });
      if (error || !u?.user) {
        errors.push({ email: r.email, error: error?.message ?? "unknown" });
        continue;
      }
      userId = u.user.id;
    }
    created.push(userId!);
    void existing;

    // Flag every 3rd demo row as an official premium domain so visual
    // regression can exercise the corner ribbon + badge collision paths.
    const isPremium = created.length % 3 === 0;
    listingRows.push({
      seller_id: userId,
      domain: r.domain,
      tld: r.tld,
      slug: r.domain.replace(/\./g, "-"),
      listing_type: r.listing_type,
      status: "active",
      verification: "verified",
      description: `Demo listing for ${r.domain}. Safe to delete.`,
      category: "demo",
      buy_price: r.buy_price,
      monthly_price: r.monthly_price,
      reserve_price: r.reserve_price,
      currency: "USD",
      allow_offers: true,
      featured: false,
      is_premium: isPremium,
      premium_price_usd: isPremium ? 2500 + created.length * 50 : null,
    });

  }

  // upsert listings by slug so re-running is idempotent
  const { error: lErr } = await supabaseAdmin
    .from("listings")
    .upsert(listingRows as never, { onConflict: "slug" });

  return {
    ok: true,
    users_processed: created.length,
    listings_upserted: listingRows.length,
    listing_error: lErr?.message ?? null,
    user_errors: errors,
    delete_hint: "POST { action: 'delete' } to remove all @demo.domainry.test users (cascades to listings/profiles).",
  };
}

async function handleDelete() {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  let page = 1;
  const perPage = 200;
  const deleted: string[] = [];
  // paginate through auth users; delete any matching demo suffix
  // hard cap 20 pages to avoid infinite loop
  for (let i = 0; i < 20; i++) {
    const { data, error } = await supabaseAdmin.auth.admin.listUsers({ page, perPage });
    if (error) return { ok: false, error: error.message };
    const users = data?.users ?? [];
    if (users.length === 0) break;
    for (const u of users) {
      if (u.email?.endsWith(DEMO_EMAIL_SUFFIX)) {
        const { error: dErr } = await supabaseAdmin.auth.admin.deleteUser(u.id);
        if (!dErr) deleted.push(u.email);
      }
    }
    if (users.length < perPage) break;
    page += 1;
  }
  return { ok: true, deleted_count: deleted.length, deleted };
}

export const Route = createFileRoute("/api/public/seed-demo")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const secret = process.env.CRON_SECRET;
        if (!secret || request.headers.get("x-cron-secret") !== secret) {
          return new Response("Unauthorized", { status: 401 });
        }
        let body: { action?: string } = {};
        try {
          body = await request.json();
        } catch {
          body = {};
        }
        const action = body.action ?? "create";
        try {
          const result =
            action === "delete" ? await handleDelete() : await handleCreate();
          return new Response(JSON.stringify(result), {
            status: 200,
            headers: { "content-type": "application/json" },
          });
        } catch (e) {
          return new Response(
            JSON.stringify({ ok: false, error: e instanceof Error ? e.message : String(e) }),
            { status: 500, headers: { "content-type": "application/json" } },
          );
        }
      },
    },
  },
});
