import api from "@/lib/api";
import {
  saveAuthorities,
  saveGrievances,
  type AuthorityNode,
  type AuthorityTierLevel,
  type ChecklistItem,
  type GrievanceEventItem,
  type GrievancePriority,
  type GrievanceStatus,
  type GrievanceTier,
  type MatchMetadata,
  type RootIncidentDetail,
  type SimulatedGrievance,
  STORAGE_KEYS,
  type TransferRecord,
  type TriageEvaluationResult,
} from "@/lib/grievance-store";

interface ApiChecklistItem {
  id?: string;
  label?: string;
  completed?: boolean;
  completed_at?: string | null;
}

interface ApiTransferItem {
  from?: string;
  to?: string;
  note?: string;
  at?: string;
}

interface ApiMatchMetadata {
  semantic_score: number;
  distance_km?: number | null;
  hours_apart: number;
  geo_match_mode?: string | null;
}

interface ApiGrievanceEvent {
  id: number;
  grievance_id: number;
  root_incident_id?: string | null;
  event_type: string;
  actor: string;
  previous_status?: string | null;
  new_status?: string | null;
  similarity_score?: number | null;
  distance_km?: number | null;
  hours_apart?: number | null;
  message: string;
  metadata?: Record<string, unknown> | null;
  created_at: string;
}

interface ApiGrievance {
  id: number | string;
  grievance_id?: string | null;
  ticket_id?: string | null;
  description?: string | null;
  category?: string | null;
  priority?: GrievancePriority | string | null;
  region?: string | null;
  latitude?: number | string | null;
  longitude?: number | string | null;
  status?: string | null;
  created_at?: string | null;
  tier?: GrievanceTier | string | null;
  tier_label?: string | null;
  title?: string | null;
  assigned_authority_id?: string | null;
  assigned_authority_name?: string | null;
  assigned_rank?: number | string | null;
  transfer_history?: ApiTransferItem[] | null;
  ward?: string | null;
  landmark?: string | null;
  pin_code?: string | null;
  source?: string | null;
  language?: string | null;
  ai_reasoning?: string | null;
  confidence?: number | string | null;
  action_plan?: string | null;
  work_order_id?: string | null;
  incident_work_order_id?: string | null;
  sla_eta?: string | null;
  transferred_at?: string | null;
  sla_due_at?: string | null;
  resolved_at?: string | null;
  checklist?: ApiChecklistItem[] | null;
  solved_by_local_body?: boolean | null;
  resolution_note?: string | null;
  root_incident_id?: string | number | null;
  root_incident_numeric_id?: number | null;
  incident_root_grievance_id?: number | null;
  incident_member_count?: number | null;
  is_grouped?: boolean | null;
  linked_reports_count?: number | null;
  match_metadata?: ApiMatchMetadata | null;
  duplicate_score?: number | null;
  duplicate_factors?: string[] | null;
  events?: ApiGrievanceEvent[] | null;
  ground_truth_case_id?: string | null;
  precedent_count?: number | null;
  precedent_matches?: {
    ticket_id?: string;
    category?: string;
    similarity?: number;
    resolution_note?: string;
  }[] | null;
  audit_url?: string | null;
  langfuse_trace_url?: string | null;
}

interface ApiEvaluation {
  tier: GrievanceTier;
  tierLabel: string;
  category: string;
  priority: GrievancePriority;
  status: string;
  suggestedAuthorityId: string;
  aiReasoning: string;
  confidence?: number;
  actionPlan: string;
  workOrderId?: string;
  slaEta: string;
  title: string;
  ground_truth_case_id?: string | null;
  policy_version?: string | null;
}

interface ApiAuthority {
  id: string;
  rank?: number;
  tier_level: AuthorityTierLevel;
  parent_authority_id?: string | null;
  name?: string;
  department?: string;
  jurisdiction?: string;
  head_title?: string;
  contact_email?: string;
  sla_hours?: number;
  equipment_status?: string | null;
  is_apex?: boolean;
  active?: boolean;
}

interface ApiRootIncidentDetail {
  root_incident_id: string;
  numeric_id: number;
  root_grievance_id: number;
  root_ticket_id: string;
  status: string;
  linked_reports_count: number;
  category?: string | null;
  ward?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  created_at: string;
  updated_at: string;
  work_order: {
    work_order_id?: string | null;
    authority_id?: string | null;
    authority_name?: string | null;
    sla_eta?: string | null;
    status: string;
  };
  linked_grievances: {
    id: number;
    grievance_id: string;
    ticket_id: string;
    title?: string | null;
    description: string;
    category?: string | null;
    priority?: string | null;
    status: string;
    ward?: string | null;
    region?: string | null;
    latitude?: number | null;
    longitude?: number | null;
    assigned_authority_id?: string | null;
    assigned_authority_name?: string | null;
    is_root: boolean;
    semantic_score?: number | null;
    distance_km?: number | null;
    hours_apart?: number | null;
    geo_match_mode?: string | null;
    matched_factors?: string[] | null;
    created_at: string;
  }[];
}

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
  const status = value.status && STATUS_VALUES.has(value.status as GrievanceStatus)
    ? (value.status as GrievanceStatus)
    : "Pending";
  const latitude = Number(value.latitude);
  const longitude = Number(value.longitude);
  const transferHistory: TransferRecord[] = (value.transfer_history || []).map((item) => ({
    from: item.from || "",
    to: item.to || "",
    note: item.note || "",
    at: item.at || "",
  }));
  const checklist: ChecklistItem[] = (value.checklist || []).map((item) => ({
    id: item.id || "",
    label: item.label || "",
    completed: Boolean(item.completed),
    completedAt: item.completed_at || undefined,
  }));
  const normalizedIncidentId =
    typeof value.root_incident_id === "string" && value.root_incident_id.trim()
      ? value.root_incident_id.trim()
      : typeof value.root_incident_id === "number"
      ? `INC-${String(value.root_incident_id).padStart(4, "0")}`
      : typeof value.root_incident_numeric_id === "number"
      ? `INC-${String(value.root_incident_numeric_id).padStart(4, "0")}`
      : undefined;
  const linkedCount = Number(value.linked_reports_count ?? value.incident_member_count ?? 1);
  const matchMetadata: MatchMetadata | undefined = value.match_metadata
    ? {
        semanticScore: Number(value.match_metadata.semantic_score ?? 0),
        distanceKm:
          value.match_metadata.distance_km === null || value.match_metadata.distance_km === undefined
            ? null
            : Number(value.match_metadata.distance_km),
        hoursApart: Number(value.match_metadata.hours_apart ?? 0),
        geoMatchMode: value.match_metadata.geo_match_mode || undefined,
      }
    : undefined;
  const events: GrievanceEventItem[] = (value.events || []).map((ev) => ({
    id: Number(ev.id),
    grievanceId: Number(ev.grievance_id),
    rootIncidentId: ev.root_incident_id || undefined,
    eventType: ev.event_type,
    actor: ev.actor,
    previousStatus: ev.previous_status || undefined,
    newStatus: ev.new_status || undefined,
    similarityScore: ev.similarity_score ?? null,
    distanceKm: ev.distance_km ?? null,
    hoursApart: ev.hours_apart ?? null,
    message: ev.message,
    metadata: ev.metadata || undefined,
    createdAt: ev.created_at,
  }));
  const ticketId = value.grievance_id || value.ticket_id || `GRV-${String(numericId).padStart(6, "0")}`;

  return {
    id: ticketId,
    grievanceId: ticketId,
    numericId,
    title: value.title || value.description || "Grievance",
    description: value.description || "",
    tier,
    tierLabel: value.tier_label || "Manual Review Required",
    category: value.category || "Needs Manual Review",
    priority: (value.priority || "None") as GrievancePriority,
    status,
    assignedAuthorityId: value.assigned_authority_id || "",
    assignedAuthorityName: value.assigned_authority_name || "District Authority Review",
    assignedRank: Number(value.assigned_rank ?? 0),
    transferHistory,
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
    incidentWorkOrderId: value.incident_work_order_id || value.work_order_id || undefined,
    slaEta: value.sla_eta || "Pending review",
    createdAt: value.created_at || new Date().toISOString(),
    transferredAt: value.transferred_at || undefined,
    slaDueAt: value.sla_due_at || undefined,
    resolvedAt: value.resolved_at || undefined,
    checklist,
    solvedByLocalBody: Boolean(value.solved_by_local_body),
    resolutionNote: value.resolution_note || undefined,
    rootIncidentId: normalizedIncidentId,
    rootIncidentNumericId: value.root_incident_numeric_id ?? (typeof value.root_incident_id === "number" ? value.root_incident_id : undefined),
    incidentRootGrievanceId: value.incident_root_grievance_id ?? undefined,
    incidentMemberCount: linkedCount,
    isGrouped: Boolean(value.is_grouped ?? (linkedCount > 1 || typeof value.duplicate_score === "number")),
    linkedReportsCount: linkedCount,
    matchMetadata,
    duplicateScore: value.duplicate_score ?? matchMetadata?.semanticScore ?? undefined,
    duplicateFactors: value.duplicate_factors || undefined,
    events,
    groundTruthCaseId: value.ground_truth_case_id || undefined,
    precedentCount: value.precedent_count ?? undefined,
    precedentMatches: value.precedent_matches || undefined,
    auditUrl: value.audit_url || undefined,
    langfuseTraceUrl: value.langfuse_trace_url || undefined,
  };
}

export function mapEvaluationFromApi(value: ApiEvaluation): TriageEvaluationResult {
  return {
    tier: value.tier,
    tierLabel: value.tierLabel,
    category: value.category,
    priority: value.priority,
    status: STATUS_VALUES.has(value.status as GrievanceStatus)
      ? (value.status as GrievanceStatus)
      : "Pending",
    suggestedAuthorityId: value.suggestedAuthorityId,
    aiReasoning: value.aiReasoning,
    confidence: Number(value.confidence ?? 0),
    actionPlan: value.actionPlan,
    workOrderId: value.workOrderId,
    slaEta: value.slaEta,
    title: value.title,
    groundTruthCaseId: value.ground_truth_case_id || undefined,
    policyVersion: value.policy_version || undefined,
  };
}

export async function fetchMyGrievances(limit = 50, offset = 0): Promise<SimulatedGrievance[]> {
  const { data } = await api.get<ApiGrievance[]>("/grievance/my-grievances", {
    params: { limit, offset },
  });
  const mapped = data.map(mapGrievanceFromApi);
  saveGrievances(mapped);
  return mapped;
}

export async function fetchAdminGrievances(limit = 100, offset = 0): Promise<SimulatedGrievance[]> {
  const { data } = await api.get<ApiGrievance[]>("/grievance/all", {
    params: { limit, offset },
  });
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

export async function batchUpdateAuthorityRanks(
  ranks: { id: string; rank: number }[],
): Promise<AuthorityNode[]> {
  const { data } = await api.patch<ApiAuthority[]>("/authorities/ranks", { ranks });
  const mapped = data.map(mapAuthorityFromApi).sort((a, b) => a.rank - b.rank);
  saveAuthorities(mapped);
  return mapped;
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
  session_id?: string;
}): Promise<SimulatedGrievance> {
  const { data } = await api.post<ApiGrievance>("/grievance/submit", payload);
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
  const { data } = await api.put<ApiGrievance>(`/grievance/${grievance.numericId}/status`, {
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
  const { data } = await api.post<ApiGrievance>(`/grievance/${grievance.numericId}/transfer`, {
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
  const { data } = await api.patch<ApiGrievance>(
    `/grievance/${grievance.numericId}/checklist/${encodeURIComponent(itemId)}`,
    { completed },
  );
  return mapGrievanceFromApi(data);
}

export async function reopenGrievance(numericId: number): Promise<SimulatedGrievance> {
  const { data } = await api.post<ApiGrievance>(`/grievance/${numericId}/reopen`);
  return mapGrievanceFromApi(data);
}

export function replaceCachedGrievance(updated: SimulatedGrievance): SimulatedGrievance[] {
  const next = getCachedGrievancesWithout(updated.id);
  return saveGrievances([updated, ...next]);
}

function mapIncidentDetailFromApi(raw: ApiRootIncidentDetail): RootIncidentDetail {
  return {
    rootIncidentId: raw.root_incident_id,
    numericId: raw.numeric_id,
    rootGrievanceId: raw.root_grievance_id,
    rootTicketId: raw.root_ticket_id,
    status: raw.status,
    linkedReportsCount: raw.linked_reports_count,
    category: raw.category || undefined,
    ward: raw.ward || undefined,
    latitude: raw.latitude ?? null,
    longitude: raw.longitude ?? null,
    createdAt: raw.created_at,
    updatedAt: raw.updated_at,
    workOrder: {
      workOrderId: raw.work_order?.work_order_id || undefined,
      authorityId: raw.work_order?.authority_id || undefined,
      authorityName: raw.work_order?.authority_name || undefined,
      slaEta: raw.work_order?.sla_eta || undefined,
      status: raw.work_order?.status || raw.status,
    },
    linkedGrievances: (raw.linked_grievances || []).map((item) => ({
      id: item.id,
      grievanceId: item.grievance_id,
      ticketId: item.ticket_id,
      title: item.title || undefined,
      description: item.description,
      category: item.category || undefined,
      priority: item.priority || undefined,
      status: item.status,
      ward: item.ward || undefined,
      region: item.region || undefined,
      latitude: item.latitude ?? null,
      longitude: item.longitude ?? null,
      assignedAuthorityId: item.assigned_authority_id || undefined,
      assignedAuthorityName: item.assigned_authority_name || undefined,
      isRoot: Boolean(item.is_root),
      semanticScore: item.semantic_score ?? null,
      distanceKm: item.distance_km ?? null,
      hoursApart: item.hours_apart ?? null,
      geoMatchMode: item.geo_match_mode || undefined,
      matchedFactors: item.matched_factors || [],
      createdAt: item.created_at,
    })),
  };
}

export async function fetchIncidentDetail(rootIncidentId: string): Promise<RootIncidentDetail> {
  const { data } = await api.get<ApiRootIncidentDetail>(
    `/incidents/${encodeURIComponent(rootIncidentId)}`
  );
  return mapIncidentDetailFromApi(data);
}

export async function updateIncidentStatus(
  rootIncidentId: string,
  status: string,
  resolutionNote?: string
): Promise<RootIncidentDetail> {
  const { data } = await api.patch<ApiRootIncidentDetail>(
    `/incidents/${encodeURIComponent(rootIncidentId)}/status`,
    {
      status,
      resolution_note: resolutionNote,
    }
  );
  return mapIncidentDetailFromApi(data);
}
