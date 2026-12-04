import api from "@/lib/api";
import {
  saveAuthorities,
  saveGrievances,
  type AuthorityNode,
  type GrievanceStatus,
  type GrievanceTier,
  type SimulatedGrievance,
  STORAGE_KEYS,
  type TriageEvaluationResult,
} from "@/lib/grievance-store";

type ApiGrievance = Record<string, any>;
type ApiAuthority = Record<string, any>;

const FALLBACK_LATITUDE = 19.1692;
const FALLBACK_LONGITUDE = 77.3212;
const STATUS_VALUES = new Set<GrievanceStatus>([
  "Pending", "Escalated to Rank #1", "Transferred", "AI Auto-Dispatched", "In Progress", "Resolved",
]);

export function mapAuthorityFromApi(authority: ApiAuthority): AuthorityNode {
  return {
    id: String(authority.id),
    rank: Number(authority.rank ?? 1),
    tierLevel: authority.tier_level,
    parentAuthorityId: authority.parent_authority_id || undefined,
    name: authority.name || "Authority",
    department: authority.department || "",
    jurisdiction: authority.jurisdiction || "",
    headTitle: authority.head_title || "Officer",
    contactEmail: authority.contact_email || "",
    slaHours: Number(authority.sla_hours ?? 24),
    equipmentStatus: authority.equipment_status || undefined,
    isApex: Boolean(authority.is_apex),
    active: Boolean(authority.active),
  };
}

export function mapGrievanceFromApi(value: ApiGrievance): SimulatedGrievance {
  const numericId = Number(value.id);
  const tier = (value.tier || "TYPE_3_INVALID") as GrievanceTier;
  const status = STATUS_VALUES.has(value.status) ? value.status as GrievanceStatus : "Pending";
  const latitude = Number(value.latitude);
  const longitude = Number(value.longitude);
  return {
    id: value.ticket_id || `GRV-${String(numericId).padStart(6, "0")}`,
    numericId,
    title: value.title || value.description || "Grievance",
    description: value.description || "",
    tier,
    tierLabel: value.tier_label || "Manual Review Required",
    category: value.category || "Needs Manual Review",
    priority: value.priority || "None",
    status,
    assignedAuthorityId: value.assigned_authority_id || "",
    assignedAuthorityName: value.assigned_authority_name || "District Authority Review",
    assignedRank: Number(value.assigned_rank ?? 0),
    transferHistory: (value.transfer_history || []).map((item: ApiGrievance) => ({
      from: item.from || "",
      to: item.to || "",
      note: item.note || "",
      at: item.at || "",
    })),
    ward: value.ward || value.region || "Location not provided",
    landmark: value.landmark || "",
    pinCode: value.pin_code || "",
    latitude: Number.isFinite(latitude) ? latitude : FALLBACK_LATITUDE,
    longitude: Number.isFinite(longitude) ? longitude : FALLBACK_LONGITUDE,
    source: value.source === "Voice Dictation" ? "Voice Dictation" : "Web Portal",
    language: value.language === "hi" || value.language === "mr" ? value.language : "en",
    aiReasoning: value.ai_reasoning || "Awaiting authority review.",
    confidence: Number(value.confidence ?? 0),
    actionPlan: value.action_plan || "District Authority review is required.",
    workOrderId: value.work_order_id || undefined,
    slaEta: value.sla_eta || "Pending review",
    createdAt: value.created_at || new Date().toISOString(),
    transferredAt: value.transferred_at || undefined,
    slaDueAt: value.sla_due_at || undefined,
    resolvedAt: value.resolved_at || undefined,
    checklist: (value.checklist || []).map((item: ApiGrievance) => ({
      id: item.id,
      label: item.label,
      completed: Boolean(item.completed),
      completedAt: item.completed_at || undefined,
    })),
    solvedByLocalBody: Boolean(value.solved_by_local_body),
    resolutionNote: value.resolution_note || undefined,
  };
}

export function mapEvaluationFromApi(value: ApiGrievance): TriageEvaluationResult {
  return {
    tier: value.tier,
    tierLabel: value.tierLabel,
    category: value.category,
    priority: value.priority,
    status: STATUS_VALUES.has(value.status) ? value.status : "Pending",
    suggestedAuthorityId: value.suggestedAuthorityId,
    aiReasoning: value.aiReasoning,
    confidence: Number(value.confidence ?? 0),
    actionPlan: value.actionPlan,
    workOrderId: value.workOrderId,
    slaEta: value.slaEta,
    title: value.title,
  };
}

export async function fetchMyGrievances(): Promise<SimulatedGrievance[]> {
  const { data } = await api.get<ApiGrievance[]>("/grievance/my-grievances");
  const mapped = data.map(mapGrievanceFromApi);
  saveGrievances(mapped);
  return mapped;
}

export async function fetchAdminGrievances(): Promise<SimulatedGrievance[]> {
  const { data } = await api.get<ApiGrievance[]>("/grievance/all");
  const mapped = data.map(mapGrievanceFromApi);
  saveGrievances(mapped);
  return mapped;
}

export async function fetchAuthorities(): Promise<AuthorityNode[]> {
  const { data } = await api.get<ApiAuthority[]>("/authorities");
  const mapped = data.map(mapAuthorityFromApi).sort((a, b) => a.rank - b.rank);
  saveAuthorities(mapped);
  return mapped;
}

export async function fetchPublicAuthorities(): Promise<AuthorityNode[]> {
  const { data } = await api.get<ApiAuthority[]>("/authorities/public");
  return data.map(mapAuthorityFromApi).sort((a, b) => a.rank - b.rank);
}

export async function submitGrievance(payload: {
  description: string;
  ward: string;
  landmark: string;
  pin_code: string;
  latitude: number;
  longitude: number;
  source: "Web Portal" | "Voice Dictation";
  language: "en" | "hi" | "mr";
}): Promise<SimulatedGrievance> {
  const { data } = await api.post("/grievance/submit", payload);
  const grievance = mapGrievanceFromApi(data);
  saveGrievances([grievance, ...getCachedGrievancesWithout(grievance.id)]);
  return grievance;
}

function getCachedGrievancesWithout(ticketId: string): SimulatedGrievance[] {
  if (typeof window === "undefined") return [];
  try {
    const parsed = JSON.parse(localStorage.getItem(STORAGE_KEYS.grievances) || "[]") as SimulatedGrievance[];
    return parsed.filter((grievance) => grievance.id !== ticketId);
  } catch {
    return [];
  }
}

export async function sendAdminStatusUpdate(
  grievance: SimulatedGrievance,
  status: GrievanceStatus,
  resolutionNote?: string,
): Promise<SimulatedGrievance> {
  const { data } = await api.put(`/grievance/${grievance.numericId}/status`, {
    status,
    resolution_note: resolutionNote,
  });
  return mapGrievanceFromApi(data);
}

export async function sendGrievanceTransfer(
  grievance: SimulatedGrievance,
  authorityId: string,
  note: string,
): Promise<SimulatedGrievance> {
  const { data } = await api.post(`/grievance/${grievance.numericId}/transfer`, {
    authority_id: authorityId,
    note,
  });
  return mapGrievanceFromApi(data);
}

export async function sendChecklistUpdate(
  grievance: SimulatedGrievance,
  itemId: string,
  completed: boolean,
): Promise<SimulatedGrievance> {
  const { data } = await api.patch(
    `/grievance/${grievance.numericId}/checklist/${encodeURIComponent(itemId)}`,
    { completed },
  );
  return mapGrievanceFromApi(data);
}

export async function reopenGrievance(numericId: number): Promise<SimulatedGrievance> {
  const { data } = await api.post(`/grievance/${numericId}/reopen`);
  return mapGrievanceFromApi(data);
}

export function replaceCachedGrievance(updated: SimulatedGrievance): SimulatedGrievance[] {
  const next = getCachedGrievancesWithout(updated.id);
  return saveGrievances([updated, ...next]);
}
