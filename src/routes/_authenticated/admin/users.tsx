import { createFileRoute, redirect } from "@tanstack/react-router";
import { useSuspenseQuery, queryOptions, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { toast } from "sonner";
import { RefreshCw, ShieldCheck, ShieldOff, Search } from "lucide-react";
import { SiteHeader } from "@/components/site/SiteHeader";
import { SiteFooter } from "@/components/site/SiteFooter";
import { listAdminUsers, setAdminRole, type AdminUserRow } from "@/lib/admin-users.functions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { supabase } from "@/integrations/supabase/client";
import { PageHelp } from "@/components/admin/HelpTip";

const usersQuery = queryOptions({
  queryKey: ["admin-users"],
  queryFn: () => listAdminUsers({ data: { limit: 100 } }),
});

export const Route = createFileRoute("/_authenticated/admin/users")({
  beforeLoad: ({ context }) => {
    if (!context.access?.isAdmin) throw redirect({ to: "/admin/audit" });
  },
  head: () => ({ meta: [{ title: "Admin users — Domainry" }] }),
  loader: ({ context }) => context.queryClient.ensureQueryData(usersQuery),
  errorComponent: ({ error }) => (
    <div className="p-10 text-center text-muted-foreground">
      {error.message === "Forbidden" ? "Admins only." : error.message}
    </div>
  ),
  notFoundComponent: () => <div className="p-10 text-center">Not found</div>,
  component: AdminUsersPage,
});

function AdminUsersPage() {
  const { data } = useSuspenseQuery(usersQuery);
  const qc = useQueryClient();
  const mutate = useServerFn(setAdminRole);
  const [search, setSearch] = useState("");
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [me, setMe] = useState<string | null>(null);

  if (me === null) {
    supabase.auth.getUser().then(({ data }) => setMe(data.user?.id ?? ""));
  }

  const rows: AdminUserRow[] = search
    ? data.filter(
        (u) =>
          (u.email ?? "").toLowerCase().includes(search.toLowerCase()) ||
          (u.display_name ?? "").toLowerCase().includes(search.toLowerCase()),
      )
    : data;

  const onToggle = async (u: AdminUserRow, role: "admin" | "auditor") => {
    const currently = role === "admin" ? u.is_admin : u.is_auditor;
    const grant = !currently;
    if (!grant && role === "admin" && u.id === me) {
      toast.error("You cannot revoke your own admin role.");
      return;
    }
    if (!confirm(`${grant ? "Grant" : "Revoke"} ${role} role for ${u.email ?? u.id}?`)) return;
    setPendingId(u.id + role);
    try {
      await mutate({ data: { user_id: u.id, grant, role } });
      toast.success(`${role} role ${grant ? "granted" : "revoked"}`);
      await qc.invalidateQueries({ queryKey: ["admin-users"] });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to update role");
    } finally {
      setPendingId(null);
    }
  };

  const onRefresh = async () => {
    setRefreshing(true);
    try {
      await qc.invalidateQueries({ queryKey: ["admin-users"] });
    } finally {
      setRefreshing(false);
    }
  };

  const adminCount = data.filter((u) => u.is_admin).length;
  const auditorCount = data.filter((u) => u.is_auditor).length;

  return (
    <div className="min-h-screen flex flex-col">
      <SiteHeader />
      <main className="flex-1 container max-w-5xl py-10">
        <div className="flex items-center justify-between mb-6">
          <div>
            <div className="flex items-center gap-1"><h1 className="text-3xl font-semibold tracking-tight">Admin users</h1><PageHelp>Grant or revoke admin/moderator roles. Changes are logged in the audit trail.</PageHelp></div>
            <p className="text-muted-foreground text-sm mt-1">
              Grant or revoke roles. {adminCount} admin{adminCount === 1 ? "" : "s"} ·{" "}
              {auditorCount} auditor{auditorCount === 1 ? "" : "s"}. Auditors get view-only access
              to the audit log — no payment or settings permissions.
            </p>
          </div>
          <Button variant="outline" size="sm" onClick={onRefresh} disabled={refreshing}>
            <RefreshCw className={`h-4 w-4 mr-2 ${refreshing ? "animate-spin" : ""}`} />
            Refresh
          </Button>
        </div>

        <div className="relative mb-4">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <Input
            placeholder="Search by email or name"
            className="pl-9"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>

        {rows.length === 0 ? (
          <p className="text-muted-foreground text-sm">No users found.</p>
        ) : (
          <div className="rounded-lg border divide-y">
            {rows.map((u) => (
              <div key={u.id} className="p-4 flex items-center gap-4 flex-wrap">
                <div className="flex-1 min-w-[220px]">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-medium truncate">
                      {u.display_name || u.email || u.id.slice(0, 8)}
                    </span>
                    {u.is_admin && <Badge variant="destructive">admin</Badge>}
                    {u.is_auditor && <Badge variant="secondary">auditor</Badge>}
                    {u.id === me && <Badge variant="outline">you</Badge>}
                  </div>
                  <div className="text-xs text-muted-foreground mt-1 truncate">
                    {u.email ?? "—"} · {u.id.slice(0, 8)}
                    {u.created_at && ` · joined ${new Date(u.created_at).toLocaleDateString()}`}
                  </div>
                </div>
                <div className="flex gap-2">
                  <Button
                    variant={u.is_auditor ? "outline" : "secondary"}
                    size="sm"
                    disabled={pendingId === u.id + "auditor"}
                    onClick={() => onToggle(u, "auditor")}
                  >
                    {u.is_auditor ? (
                      <>
                        <ShieldOff className="h-4 w-4 mr-2" />
                        Revoke auditor
                      </>
                    ) : (
                      <>
                        <ShieldCheck className="h-4 w-4 mr-2" />
                        Make auditor
                      </>
                    )}
                  </Button>
                  <Button
                    variant={u.is_admin ? "outline" : "default"}
                    size="sm"
                    disabled={pendingId === u.id + "admin" || (u.is_admin && u.id === me)}
                    onClick={() => onToggle(u, "admin")}
                  >
                    {u.is_admin ? (
                      <>
                        <ShieldOff className="h-4 w-4 mr-2" />
                        Revoke admin
                      </>
                    ) : (
                      <>
                        <ShieldCheck className="h-4 w-4 mr-2" />
                        Make admin
                      </>
                    )}
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}
      </main>
      <SiteFooter />
    </div>
  );
}

