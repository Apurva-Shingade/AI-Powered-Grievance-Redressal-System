"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { KeyRound, Trash2, UserPlus } from "lucide-react";

import { formatCivicDate } from "@/lib/grievance-store";
import api, { extractApiError } from "@/lib/api";
import { useAdminSession } from "@/lib/admin-auth";

interface AdminTarget {
  id: string;
  name: string;
  tier_level: "TAHSIL" | "LOCAL_BODY";
  rank: number;
  parent_authority_id?: string | null;
}

interface ProvisionedAdmin {
  id: number;
  name: string;
  email: string;
  authority_id: string | null;
  authority_name: string | null;
  tier_level: string | null;
  created_at: string;
}

interface ProvisionAuditEntry {
  id: number;
  actor_email: string | null;
  actor_name: string | null;
  target_email: string | null;
  target_name: string | null;
  authority_id: string;
  authority_name: string | null;
  tier_level: string | null;
  created_at: string;
}

export default function AdminProvisioningPanel() {
  const session = useAdminSession();
  const sessionToken = session?.token;
  const [targets, setTargets] = useState<AdminTarget[]>([]);
  const [admins, setAdmins] = useState<ProvisionedAdmin[]>([]);
  const [auditEntries, setAuditEntries] = useState<ProvisionAuditEntry[]>([]);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [authorityId, setAuthorityId] = useState("");
  const [busy, setBusy] = useState(false);
  const [mutatingId, setMutatingId] = useState<number | null>(null);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    const [targetResponse, adminResponse, auditResponse] = await Promise.all([
      api.get<AdminTarget[]>("/auth/admins/targets"),
      api.get<ProvisionedAdmin[]>("/auth/admins"),
      api.get<ProvisionAuditEntry[]>("/auth/admins/audit"),
    ]);
    setTargets(targetResponse.data);
    setAdmins(adminResponse.data);
    setAuditEntries(auditResponse.data);
    setError("");
    setAuthorityId((current) => current || targetResponse.data[0]?.id || "");
  }, []);

  useEffect(() => {
    if (!sessionToken) return;
    let active = true;
    void Promise.resolve().then(() => {
      if (!active) return;
      load().catch((cause) => {
        if (active) {
          setError(extractApiError(cause, "Could not load administrator assignments."));
        }
      });
    });
    return () => {
      active = false;
    };
  }, [load, sessionToken]);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await api.post("/auth/admins", { name, email, password, authority_id: authorityId });
      setName("");
      setEmail("");
      setPassword("");
      setMessage("Administrator provisioned. They can sign in with the selected authority tier.");
      await load();
    } catch (cause) {
      setError(extractApiError(cause, "Could not provision administrator."));
    } finally {
      setBusy(false);
    }
  };

  const reassignAdmin = async (adminId: number, nextAuthorityId: string) => {
    if (!nextAuthorityId || mutatingId) return;
    setMutatingId(adminId);
    setError("");
    setMessage("");
    try {
      await api.patch(`/auth/admins/${adminId}`, { authority_id: nextAuthorityId });
      setMessage("Administrator authority assignment updated.");
      await load();
    } catch (cause) {
      setError(extractApiError(cause, "Could not reassign administrator."));
    } finally {
      setMutatingId(null);
    }
  };

  const revokeAdmin = async (adminId: number, adminEmail: string) => {
    if (mutatingId) return;
    setMutatingId(adminId);
    setError("");
    setMessage("");
    try {
      await api.delete(`/auth/admins/${adminId}`);
      setMessage(`Revoked administrator access for ${adminEmail}.`);
      await load();
    } catch (cause) {
      setError(extractApiError(cause, "Could not revoke administrator."));
    } finally {
      setMutatingId(null);
    }
  };

  const targetIdSet = new Set(targets.map((target) => target.id));

  return (
    <section className="rounded-lg border border-[#E2DED5] bg-white p-6">
      <div className="flex items-start gap-3">
        <div className="inline-flex h-10 w-10 items-center justify-center rounded-md border border-[#BFDBFE] bg-[#EFF6FF] text-[#1D4ED8]">
          <KeyRound size={18} />
        </div>
        <div>
          <h3 className="text-lg font-extrabold text-[#0B2545]">Tiered administrator provisioning</h3>
          <p className="mt-1 text-sm text-[#4B5563]">
            District administrators may provision Tahsil or Local Body officers. Tahsil administrators may provision Local Body officers in their jurisdiction.
          </p>
        </div>
      </div>

      <form onSubmit={submit} className="mt-5 grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-4">
        <input required maxLength={100} value={name} onChange={(event) => setName(event.target.value)} placeholder="Officer name" className="h-10 rounded-md border border-[#D1CCC0] bg-[#F7F5F0] px-3 text-sm text-[#0B2545]" />
        <input required type="email" maxLength={150} value={email} onChange={(event) => setEmail(event.target.value)} placeholder="Officer email" className="h-10 rounded-md border border-[#D1CCC0] bg-[#F7F5F0] px-3 text-sm text-[#0B2545]" />
        <input required type="password" minLength={12} maxLength={72} value={password} onChange={(event) => setPassword(event.target.value)} placeholder="Temporary password (12+ chars)" className="h-10 rounded-md border border-[#D1CCC0] bg-[#F7F5F0] px-3 text-sm text-[#0B2545]" />
        <select required value={authorityId} onChange={(event) => setAuthorityId(event.target.value)} className="h-10 rounded-md border border-[#D1CCC0] bg-white px-3 text-sm text-[#0B2545]">
          {targets.map((target) => (
            <option key={target.id} value={target.id}>{target.tier_level.replace(/_/g, " ")} · {target.name}</option>
          ))}
        </select>
        <button disabled={busy || !targets.length} type="submit" className="inline-flex h-10 items-center justify-center gap-2 rounded-md bg-[#0B2545] px-4 text-sm font-bold text-white disabled:cursor-not-allowed disabled:opacity-50 md:col-span-2 xl:col-span-4 cursor-pointer">
          <UserPlus size={15} />{busy ? "Provisioning…" : "Create administrator"}
        </button>
      </form>
      {error && <p role="alert" className="mt-3 text-sm font-semibold text-[#B91C1C]">{error}</p>}
      {message && <p role="status" className="mt-3 text-sm font-semibold text-[#047857]">{message}</p>}

      <div className="mt-6 border-t border-[#E2DED5] pt-4">
        <h4 className="mb-3 text-xs font-bold uppercase tracking-wider text-[#4B5563]">Provisioned administrators in your scope</h4>
        {admins.length ? (
          <div className="divide-y divide-[#EFECE6]">
            {admins.map((admin) => {
              const manageable = Boolean(admin.authority_id && targetIdSet.has(admin.authority_id)) && admin.email !== session?.username;
              return (
                <div key={admin.id} className="flex flex-wrap items-center justify-between gap-3 py-2.5 text-sm">
                  <div>
                    <span className="font-semibold text-[#0B2545]">{admin.name} <span className="font-normal text-[#71717A]">· {admin.email}</span></span>
                    <div className="text-xs font-mono text-[#4B5563]">{admin.tier_level?.replace(/_/g, " ")} · {admin.authority_name}</div>
                  </div>
                  {manageable && targets.length > 0 && (
                    <div className="flex items-center gap-2">
                      <select
                        aria-label={`Reassign ${admin.email}`}
                        value={admin.authority_id || ""}
                        disabled={mutatingId === admin.id}
                        onChange={(event) => reassignAdmin(admin.id, event.target.value)}
                        className="h-8 rounded-md border border-[#D1CCC0] bg-white px-2 text-xs font-semibold text-[#0B2545]"
                      >
                        {targets.map((target) => (
                          <option key={target.id} value={target.id}>{target.name}</option>
                        ))}
                      </select>
                      <button
                        type="button"
                        disabled={mutatingId === admin.id}
                        onClick={() => revokeAdmin(admin.id, admin.email)}
                        title={`Revoke ${admin.email}`}
                        className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-[#FECACA] bg-[#FEF2F2] text-[#B91C1C] hover:bg-[#FEE2E2] disabled:opacity-50 cursor-pointer"
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        ) : <p className="text-sm text-[#71717A]">No administrator accounts are assigned to this scope yet.</p>}
      </div>

      {auditEntries.length > 0 && (
        <div className="mt-5 border-t border-[#E2DED5] pt-4">
          <h4 className="mb-2.5 text-xs font-bold uppercase tracking-wider text-[#4B5563]">Recent provisioning audit</h4>
          <div className="space-y-1.5 text-xs text-[#4B5563]">
            {auditEntries.slice(0, 6).map((entry) => (
              <div key={entry.id} className="flex flex-wrap items-center justify-between gap-2 rounded bg-[#F7F5F0] px-3 py-1.5 border border-[#EFECE6]">
                <span>
                  <strong className="text-[#0B2545]">{entry.actor_email || "System"}</strong> assigned{" "}
                  <strong className="text-[#0B2545]">{entry.target_email || "Officer"}</strong> → {entry.authority_name || entry.authority_id}
                </span>
                <span className="font-mono text-[11px] text-[#71717A]">{formatCivicDate(entry.created_at)}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
