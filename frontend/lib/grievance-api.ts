import api, { API_BASE_URL } from "@/lib/api";
import {
  saveAuthorities,
  saveGrievances,
  type ActionSummaryResponse,
  type ActivePolicyResponse,
  type AgentActionLogItem,
  type AuthorityNode,
  type AuthorityTierLevel,
  type BatchCsvUploadResponse,
  type C001ComparisonResponse,
  type ChecklistItem,
  type DepartmentBottleneckMetric,
  type EscalationAlertItem,
  type EscalationSweepResponse,
  type GrievanceEventItem,
  type GrievancePriority,
  type GrievanceStatus,
  type GrievanceTier,
  type HumanVerificationDecision,
  type LivePolicyApplyResponse,
  type MatchMetadata,
  type NotificationChannel,
  type NotificationLogItem,
  type ObservabilityActor,
  type ObservabilityPolicyTier,
  type ObservabilityStatsResponse,
  type ObservabilityStatusBadge,
  type PolicyFieldSchema,
  type PolicyVersionHistoryItem,
  type PublicTraceItem,
  type PublicTraceListResponse,
  type RecurringWardSummary,
  type RepairVerificationItem,
  type RootIncidentDetail,
  type SimulatedGrievance,
  type SlaAtRiskItem,
  type SlaBottlenecksResponse,
  type SlaEvaluateResult,
  type SnapshotActivationResponse,
  STORAGE_KEYS,
  type TestWebhookResponse,
  type TransferRecord,
  type TriageEvaluationResult,
  type VerificationVerdict,
  type WebhookDeliveryItem,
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
  assigned_officer_name?: string | null;
  assigned_officer_role?: string | null;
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
  autonomous_actions_count?: number | null;
  audit_url?: string | null;
  langfuse_trace_url?: string | null;
  category_id?: string | null;
  department_id?: string | null;
  policy_version_applied?: number | null;
  missing_fields_json?: PolicyFieldSchema[] | null;
  invalid_fields_json?: PolicyFieldSchema[] | null;
  custom_fields_json?: Record<string, unknown> | null;
  sla_deadline?: string | null;
  taluka?: string | null;
  identity_protected?: boolean | null;
  human_review_required?: boolean | null;
  evidence_mode?: string | null;
  escalation_hours?: string | null;
  escalation_level?: number | null;
  escalation_timer_due_at?: string | null;
  overdue_flagged?: boolean | null;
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
  is_recurring?: boolean;
  recurrence_count?: number;
  recurrence_reason?: string | null;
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
  "Pending",
  "Escalated to Rank #1",
  "Transferred",
  "AI Auto-Dispatched",
  "In Progress",
  "Resolved",
  "OPEN",
  "ASSIGNED",
  "HUMAN_REVIEW",
  "HUMAN_VERIFICATION_REQUIRED",
  "IN_PROGRESS",
  "RESOLVED",
  "CLOSED",
  "CLARIFICATION_NEEDED",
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
    assignedOfficerName: value.assigned_officer_name || undefined,
    assignedOfficerRole: value.assigned_officer_role || undefined,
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
    autonomousActionsCount: Number(value.autonomous_actions_count ?? 0),
    auditUrl: value.audit_url || undefined,
    langfuseTraceUrl: value.langfuse_trace_url || undefined,
    categoryId: value.category_id || undefined,
    departmentId: value.department_id || undefined,
    policyVersionApplied:
      value.policy_version_applied !== null && value.policy_version_applied !== undefined
        ? Number(value.policy_version_applied)
        : undefined,
    missingFieldsJson: Array.isArray(value.missing_fields_json) ? value.missing_fields_json : [],
    invalidFieldsJson: Array.isArray(value.invalid_fields_json) ? value.invalid_fields_json : [],
    customFieldsJson: value.custom_fields_json || {},
    slaDeadline: value.sla_deadline || undefined,
    taluka: value.taluka || undefined,
    identityProtected: Boolean(value.identity_protected),
    humanReviewRequired: Boolean(value.human_review_required),
    evidenceMode: value.evidence_mode || undefined,
    escalationHours: value.escalation_hours || undefined,
    escalationLevel:
      value.escalation_level !== null && value.escalation_level !== undefined
        ? Number(value.escalation_level)
        : 0,
    escalationTimerDueAt: value.escalation_timer_due_at || undefined,
    overdueFlagged: Boolean(value.overdue_flagged),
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
  category_id?: string;
  taluka?: string;
  custom_fields?: Record<string, unknown>;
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
    isRecurring: Boolean(raw.is_recurring),
    recurrenceCount: raw.recurrence_count ?? 0,
    recurrenceReason: raw.recurrence_reason || undefined,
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

interface ApiSlaAtRiskItem {
  grievance_db_id: number;
  grievance_id: string;
  root_incident_id?: string | null;
  linked_reports_count: number;
  title?: string | null;
  department: string;
  authority_id?: string | null;
  category?: string | null;
  ward?: string | null;
  status: string;
  priority?: string | null;
  sla_hours: number;
  elapsed_hours: number;
  elapsed_pct: number;
  remaining_hours: number;
  avg_resolution_hours: number;
  p85_resolution_hours: number;
  historical_breach_rate: number;
  historical_sample_count: number;
  used_department_fallback: boolean;
  prophet_surge_factor: number;
  predicted_completion_hours: number;
  predicted_overrun_hours: number;
  risk_level: "LOW" | "MEDIUM" | "HIGH" | "BREACHED";
  is_recurring: boolean;
  recurrence_count: number;
  recurrence_reason?: string | null;
  recommended_action: string;
  active_alert_ids: number[];
  created_at: string;
}

interface ApiEscalationAlert {
  id: number;
  grievance_db_id: number;
  grievance_id: string;
  root_incident_id?: string | null;
  authority_id?: string | null;
  department: string;
  category?: string | null;
  ward?: string | null;
  alert_type: "SLA_PRE_BREACH" | "PREDICTED_OVERRUN" | "CHRONIC_RECURRENCE";
  severity: "CRITICAL" | "HIGH" | "MEDIUM";
  message: string;
  metadata?: Record<string, unknown> | null;
  created_at: string;
  acknowledged_by?: string | null;
  acknowledged_at?: string | null;
}

interface ApiSlaEvaluate {
  scanned_count: number;
  breached_count: number;
  high_risk_count: number;
  medium_risk_count: number;
  low_risk_count: number;
  recurring_count: number;
  alerts_created: number;
  evaluated_at: string;
}

interface ApiSlaBottlenecks {
  kpis: {
    at_risk_count: number;
    active_alerts_count: number;
    chronic_recurring_count: number;
    top_bottleneck_department?: string | null;
    top_bottleneck_breach_rate: number;
  };
  department_category_metrics: {
    department: string;
    authority_id?: string | null;
    category: string;
    sample_count: number;
    sla_hours: number;
    avg_resolution_hours: number;
    p85_resolution_hours: number;
    historical_breach_rate: number;
    open_backlog: number;
    prophet_7d_predicted: number;
    prophet_surge_factor: number;
    prophet_surge_flag: boolean;
  }[];
  top_recurring_wards: {
    ward: string;
    category: string;
    complaint_count_30d: number;
    is_chronic: boolean;
  }[];
}

function mapEscalationAlertFromApi(raw: ApiEscalationAlert): EscalationAlertItem {
  return {
    id: raw.id,
    grievanceDbId: raw.grievance_db_id,
    grievanceId: raw.grievance_id,
    rootIncidentId: raw.root_incident_id || undefined,
    authorityId: raw.authority_id || undefined,
    department: raw.department,
    category: raw.category || undefined,
    ward: raw.ward || undefined,
    alertType: raw.alert_type,
    severity: raw.severity,
    message: raw.message,
    metadata: raw.metadata || undefined,
    createdAt: raw.created_at,
    acknowledgedBy: raw.acknowledged_by || undefined,
    acknowledgedAt: raw.acknowledged_at || undefined,
  };
}

export async function triggerSlaEvaluation(): Promise<SlaEvaluateResult> {
  const { data } = await api.post<ApiSlaEvaluate>("/api/sla/evaluate");
  return {
    scannedCount: data.scanned_count,
    breachedCount: data.breached_count,
    highRiskCount: data.high_risk_count,
    mediumRiskCount: data.medium_risk_count,
    lowRiskCount: data.low_risk_count,
    recurringCount: data.recurring_count,
    alertsCreated: data.alerts_created,
    evaluatedAt: data.evaluated_at,
  };
}

export async function fetchSlaAtRisk(includeLow = false): Promise<SlaAtRiskItem[]> {
  const { data } = await api.get<ApiSlaAtRiskItem[]>("/api/sla/at-risk", {
    params: { include_low: includeLow, limit: 100 },
  });
  return data.map((item) => ({
    grievanceDbId: item.grievance_db_id,
    grievanceId: item.grievance_id,
    rootIncidentId: item.root_incident_id || undefined,
    linkedReportsCount: item.linked_reports_count,
    title: item.title || undefined,
    department: item.department,
    authorityId: item.authority_id || undefined,
    category: item.category || undefined,
    ward: item.ward || undefined,
    status: item.status,
    priority: item.priority || undefined,
    slaHours: item.sla_hours,
    elapsedHours: item.elapsed_hours,
    elapsedPct: item.elapsed_pct,
    remainingHours: item.remaining_hours,
    avgResolutionHours: item.avg_resolution_hours,
    p85ResolutionHours: item.p85_resolution_hours,
    historicalBreachRate: item.historical_breach_rate,
    historicalSampleCount: item.historical_sample_count,
    usedDepartmentFallback: item.used_department_fallback,
    prophetSurgeFactor: item.prophet_surge_factor,
    predictedCompletionHours: item.predicted_completion_hours,
    predictedOverrunHours: item.predicted_overrun_hours,
    riskLevel: item.risk_level,
    isRecurring: item.is_recurring,
    recurrenceCount: item.recurrence_count,
    recurrenceReason: item.recurrence_reason || undefined,
    recommendedAction: item.recommended_action,
    activeAlertIds: item.active_alert_ids || [],
    createdAt: item.created_at,
  }));
}

export async function fetchEscalationAlerts(filters?: {
  department?: string;
  severity?: string;
  includeAcknowledged?: boolean;
}): Promise<EscalationAlertItem[]> {
  const { data } = await api.get<ApiEscalationAlert[]>("/api/sla/alerts", {
    params: {
      department: filters?.department && filters.department !== "ALL" ? filters.department : undefined,
      severity: filters?.severity && filters.severity !== "ALL" ? filters.severity : undefined,
      include_acknowledged: filters?.includeAcknowledged ?? false,
      limit: 100,
    },
  });
  return data.map(mapEscalationAlertFromApi);
}

export async function acknowledgeEscalationAlertApi(
  alertId: number
): Promise<EscalationAlertItem> {
  const { data } = await api.patch<ApiEscalationAlert>(
    `/api/sla/alerts/${alertId}/acknowledge`
  );
  return mapEscalationAlertFromApi(data);
}

export async function fetchSlaBottlenecks(): Promise<SlaBottlenecksResponse> {
  const { data } = await api.get<ApiSlaBottlenecks>("/api/sla/bottlenecks");
  const metrics: DepartmentBottleneckMetric[] = (data.department_category_metrics || []).map(
    (row) => ({
      department: row.department,
      authorityId: row.authority_id || undefined,
      category: row.category,
      sampleCount: row.sample_count,
      slaHours: row.sla_hours,
      avgResolutionHours: row.avg_resolution_hours,
      p85ResolutionHours: row.p85_resolution_hours,
      historicalBreachRate: row.historical_breach_rate,
      openBacklog: row.open_backlog,
      prophet7dPredicted: row.prophet_7d_predicted,
      prophetSurgeFactor: row.prophet_surge_factor,
      prophetSurgeFlag: row.prophet_surge_flag,
    })
  );
  const wards: RecurringWardSummary[] = (data.top_recurring_wards || []).map((row) => ({
    ward: row.ward,
    category: row.category,
    complaintCount30d: row.complaint_count_30d,
    isChronic: row.is_chronic,
  }));
  return {
    kpis: {
      atRiskCount: data.kpis.at_risk_count,
      activeAlertsCount: data.kpis.active_alerts_count,
      chronicRecurringCount: data.kpis.chronic_recurring_count,
      topBottleneckDepartment: data.kpis.top_bottleneck_department || undefined,
      topBottleneckBreachRate: data.kpis.top_bottleneck_breach_rate,
    },
    departmentCategoryMetrics: metrics,
    topRecurringWards: wards,
  };
}

interface ApiAgentActionLog {
  id: number;
  grievance_db_id?: number | null;
  grievance_id?: string | null;
  work_order_id?: string | null;
  tool_name: string;
  arguments_json?: Record<string, unknown> | null;
  result_status: string;
  result_summary: string;
  execution_ms: number;
  actor: string;
  trace_id?: string | null;
  created_at: string;
}

interface ApiNotificationLog {
  id: number;
  grievance_db_id?: number | null;
  grievance_id?: string | null;
  recipient: string;
  recipient_role?: string | null;
  channel: NotificationChannel;
  delivery_status: string;
  subject?: string | null;
  message_preview: string;
  execution_ms: number;
  created_at: string;
}

interface ApiWebhookDelivery {
  id: number;
  grievance_db_id?: number | null;
  grievance_id?: string | null;
  event_type: string;
  target_url: string;
  payload_json?: Record<string, unknown> | null;
  status: string;
  http_status_code?: number | null;
  response_preview?: string | null;
  execution_ms: number;
  created_at: string;
}

interface ApiActionSummary {
  total_tool_executions: number;
  total_notifications: number;
  total_webhooks: number;
  delivered_webhooks: number;
  simulated_webhooks: number;
  avg_execution_ms: number;
  webhook_configured: boolean;
  webhook_target_preview?: string | null;
  simulate_notifications: boolean;
  assignee_directory_count: number;
  registered_tools: string[];
}

function mapWebhookFromApi(raw: ApiWebhookDelivery): WebhookDeliveryItem {
  return {
    id: raw.id,
    grievanceDbId: raw.grievance_db_id ?? undefined,
    grievanceId: raw.grievance_id || undefined,
    eventType: raw.event_type,
    targetUrl: raw.target_url,
    payloadJson: raw.payload_json || {},
    status: raw.status,
    httpStatusCode: raw.http_status_code ?? null,
    responsePreview: raw.response_preview || undefined,
    executionMs: Number(raw.execution_ms ?? 0),
    createdAt: raw.created_at,
  };
}

export async function fetchAgentActionLogs(filters?: {
  grievanceId?: string;
  toolName?: string;
  limit?: number;
}): Promise<AgentActionLogItem[]> {
  const { data } = await api.get<ApiAgentActionLog[]>("/api/actions/logs", {
    params: {
      grievance_id: filters?.grievanceId?.trim() || undefined,
      tool_name: filters?.toolName && filters.toolName !== "ALL" ? filters.toolName : undefined,
      limit: filters?.limit ?? 50,
    },
  });
  return data.map((row) => ({
    id: row.id,
    grievanceDbId: row.grievance_db_id ?? undefined,
    grievanceId: row.grievance_id || undefined,
    workOrderId: row.work_order_id || undefined,
    toolName: row.tool_name,
    argumentsJson: row.arguments_json || {},
    resultStatus: row.result_status,
    resultSummary: row.result_summary,
    executionMs: Number(row.execution_ms ?? 0),
    actor: row.actor,
    traceId: row.trace_id || undefined,
    createdAt: row.created_at,
  }));
}

export async function fetchActionNotifications(filters?: {
  grievanceId?: string;
  channel?: string;
  limit?: number;
}): Promise<NotificationLogItem[]> {
  const { data } = await api.get<ApiNotificationLog[]>("/api/actions/notifications", {
    params: {
      grievance_id: filters?.grievanceId?.trim() || undefined,
      channel: filters?.channel && filters.channel !== "ALL" ? filters.channel : undefined,
      limit: filters?.limit ?? 50,
    },
  });
  return data.map((row) => ({
    id: row.id,
    grievanceDbId: row.grievance_db_id ?? undefined,
    grievanceId: row.grievance_id || undefined,
    recipient: row.recipient,
    recipientRole: row.recipient_role || undefined,
    channel: row.channel,
    deliveryStatus: row.delivery_status,
    subject: row.subject || undefined,
    messagePreview: row.message_preview,
    executionMs: Number(row.execution_ms ?? 0),
    createdAt: row.created_at,
  }));
}

export async function fetchWebhookDeliveries(filters?: {
  grievanceId?: string;
  eventType?: string;
  limit?: number;
}): Promise<WebhookDeliveryItem[]> {
  const { data } = await api.get<ApiWebhookDelivery[]>("/api/actions/webhooks", {
    params: {
      grievance_id: filters?.grievanceId?.trim() || undefined,
      event_type: filters?.eventType && filters.eventType !== "ALL" ? filters.eventType : undefined,
      limit: filters?.limit ?? 50,
    },
  });
  return data.map(mapWebhookFromApi);
}

export async function fetchActionSummary(): Promise<ActionSummaryResponse> {
  const { data } = await api.get<ApiActionSummary>("/api/actions/summary");
  return {
    totalToolExecutions: data.total_tool_executions,
    totalNotifications: data.total_notifications,
    totalWebhooks: data.total_webhooks,
    deliveredWebhooks: data.delivered_webhooks,
    simulatedWebhooks: data.simulated_webhooks,
    avgExecutionMs: data.avg_execution_ms,
    webhookConfigured: data.webhook_configured,
    webhookTargetPreview: data.webhook_target_preview || undefined,
    simulateNotifications: data.simulate_notifications,
    assigneeDirectoryCount: data.assignee_directory_count,
    registeredTools: data.registered_tools || [],
  };
}

export async function sendTestWebhook(payload?: {
  eventType?: string;
  targetUrl?: string;
  message?: string;
}): Promise<TestWebhookResponse> {
  const { data } = await api.post<{
    delivery: ApiWebhookDelivery;
    action_log_id?: number | null;
    execution_ms: number;
    message: string;
  }>("/api/actions/test-webhook", {
    event_type: payload?.eventType?.trim() || "lokvani.webhook.test",
    target_url: payload?.targetUrl?.trim() || undefined,
    message: payload?.message?.trim() || undefined,
  });
  return {
    delivery: mapWebhookFromApi(data.delivery),
    actionLogId: data.action_log_id ?? undefined,
    executionMs: Number(data.execution_ms ?? 0),
    message: data.message,
  };
}

interface ApiObservabilityNodeSpan {
  node: string;
  duration_ms: number;
  status: string;
  summary: string;
}

interface ApiPublicTrace {
  trace_id: string;
  grievance_id: string;
  timestamp: string;
  node_path: string[];
  node_spans: ApiObservabilityNodeSpan[];
  policy_tier: ObservabilityPolicyTier;
  decision: string;
  status_badge: ObservabilityStatusBadge;
  actor: ObservabilityActor;
  category?: string | null;
  ward?: string | null;
  total_latency_ms: number;
  model_name: string;
  langfuse_url?: string | null;
  is_public_trace: boolean;
  redacted_summary: string;
}

interface ApiPublicTraceListResponse {
  traces: ApiPublicTrace[];
  total: number;
  langfuse_configured: boolean;
  public_traces_enabled: boolean;
}

interface ApiObservabilityStatsResponse {
  total_traces: number;
  avg_latency_ms: number;
  success_rate_pct: number;
  by_policy_tier: Record<string, number>;
  by_decision: Record<string, number>;
  langfuse_configured: boolean;
  public_traces_enabled: boolean;
}

async function fetchPublicObservabilityJson<T>(
  path: string,
  params?: Record<string, string | number | undefined>
): Promise<T> {
  const url = new URL(`${API_BASE_URL}${path}`);
  if (params) {
    for (const [key, value] of Object.entries(params)) {
      if (value !== undefined && value !== "") {
        url.searchParams.set(key, String(value));
      }
    }
  }
  const response = await fetch(url.toString(), {
    method: "GET",
    cache: "no-store",
  });
  if (!response.ok) {
    let detail = `Observability service returned HTTP ${response.status}.`;
    try {
      const body = (await response.json()) as { detail?: unknown };
      if (typeof body?.detail === "string" && body.detail.trim()) {
        detail = body.detail;
      }
    } catch {
      // Ignore non-JSON error body.
    }
    throw new Error(detail);
  }
  return (await response.json()) as T;
}

export async function fetchPublicObservabilityTraces(filters?: {
  policyTier?: string;
  decision?: string;
  q?: string;
  limit?: number;
  offset?: number;
}): Promise<PublicTraceListResponse> {
  const data = await fetchPublicObservabilityJson<ApiPublicTraceListResponse>(
    "/api/observability/traces",
    {
      policy_tier: filters?.policyTier && filters.policyTier !== "ALL" ? filters.policyTier : undefined,
      decision: filters?.decision && filters.decision !== "ALL" ? filters.decision : undefined,
      q: filters?.q?.trim() || undefined,
      limit: filters?.limit ?? 50,
      offset: filters?.offset ?? 0,
    }
  );
  return {
    traces: (data.traces || []).map((t): PublicTraceItem => ({
      traceId: t.trace_id,
      grievanceId: t.grievance_id,
      timestamp: t.timestamp,
      nodePath: t.node_path || [],
      nodeSpans: (t.node_spans || []).map((s) => ({
        node: s.node,
        durationMs: Number(s.duration_ms ?? 0),
        status: s.status,
        summary: s.summary,
      })),
      policyTier: t.policy_tier,
      decision: t.decision,
      statusBadge: t.status_badge,
      actor: t.actor,
      category: t.category || undefined,
      ward: t.ward || undefined,
      totalLatencyMs: Number(t.total_latency_ms ?? 0),
      modelName: t.model_name,
      langfuseUrl: t.langfuse_url ?? null,
      isPublicTrace: Boolean(t.is_public_trace),
      redactedSummary: t.redacted_summary,
    })),
    total: Number(data.total ?? 0),
    langfuseConfigured: Boolean(data.langfuse_configured),
    publicTracesEnabled: Boolean(data.public_traces_enabled),
  };
}

export async function fetchPublicObservabilityStats(): Promise<ObservabilityStatsResponse> {
  const data = await fetchPublicObservabilityJson<ApiObservabilityStatsResponse>(
    "/api/observability/stats"
  );
  return {
    totalTraces: Number(data.total_traces ?? 0),
    avgLatencyMs: Number(data.avg_latency_ms ?? 0),
    successRatePct: Number(data.success_rate_pct ?? 0),
    byPolicyTier: data.by_policy_tier || {},
    byDecision: data.by_decision || {},
    langfuseConfigured: Boolean(data.langfuse_configured),
    publicTracesEnabled: Boolean(data.public_traces_enabled),
  };
}

interface ApiBatchCsvRowResult {
  row_number: number;
  status: "PROCESSED" | "SKIPPED" | "FAILED";
  grievance_id?: string | null;
  trace_id?: string | null;
  root_incident_id?: string | null;
  is_grouped: boolean;
  category?: string | null;
  ward?: string | null;
  policy_tier?: ObservabilityPolicyTier | null;
  decision?: string | null;
  work_order_id?: string | null;
  precedent_count: number;
  top_precedent_id?: string | null;
  top_precedent_similarity?: number | null;
  total_latency_ms: number;
  langfuse_url?: string | null;
  error?: string | null;
}

interface ApiBatchCsvUploadResponse {
  filename: string;
  total_rows: number;
  processed_count: number;
  failed_count: number;
  duplicate_grouped_count: number;
  tier_counts: Record<string, number>;
  sla_alerts_created: number;
  total_batch_latency_ms: number;
  results: ApiBatchCsvRowResult[];
}

export async function uploadJudgeBatchCsv(file: File): Promise<BatchCsvUploadResponse> {
  const formData = new FormData();
  formData.append("file", file);
  const { data } = await api.post<ApiBatchCsvUploadResponse>("/grievance/batch-csv", formData, {
    timeout: 180_000,
  });
  return {
    filename: data.filename,
    totalRows: Number(data.total_rows ?? 0),
    processedCount: Number(data.processed_count ?? 0),
    failedCount: Number(data.failed_count ?? 0),
    duplicateGroupedCount: Number(data.duplicate_grouped_count ?? 0),
    tierCounts: data.tier_counts || {},
    slaAlertsCreated: Number(data.sla_alerts_created ?? 0),
    totalBatchLatencyMs: Number(data.total_batch_latency_ms ?? 0),
    results: (data.results || []).map((row) => ({
      rowNumber: Number(row.row_number),
      status: row.status,
      grievanceId: row.grievance_id || undefined,
      traceId: row.trace_id || undefined,
      rootIncidentId: row.root_incident_id || undefined,
      isGrouped: Boolean(row.is_grouped),
      category: row.category || undefined,
      ward: row.ward || undefined,
      policyTier: row.policy_tier || undefined,
      decision: row.decision || undefined,
      workOrderId: row.work_order_id || undefined,
      precedentCount: Number(row.precedent_count ?? 0),
      topPrecedentId: row.top_precedent_id || undefined,
      topPrecedentSimilarity:
        row.top_precedent_similarity !== null && row.top_precedent_similarity !== undefined
          ? Number(row.top_precedent_similarity)
          : undefined,
      totalLatencyMs: Number(row.total_latency_ms ?? 0),
      langfuseUrl: row.langfuse_url ?? null,
      error: row.error || undefined,
    })),
  };
}

interface ApiActivePolicyResponse {
  active_version: number;
  version_tag: string;
  applied_at?: string | null;
  departments_count?: number;
  local_rules_count?: number;
  fields_count?: number;
  fields?: PolicyFieldSchema[] | null;
  rules: {
    category_id: string;
    category_name: string;
    subcategory?: string | null;
    department_id: string;
    department_name?: string | null;
    default_assignee?: string | null;
    sla_days: number;
    sensitive: boolean;
    identity_hiding: boolean;
    auto_resolution_allowed?: boolean;
    required_fields_json?: PolicyFieldSchema[] | null;
    evidence_mode?: string | null;
    supervisor_escalation_hours?: number | null;
    senior_escalation_hours?: number | null;
    escalation_hours?: string | null;
    policy_version: number;
    updated_at?: string | null;
  }[];
}

interface ApiPolicyVersionHistoryItem {
  id: number;
  version: number;
  version_tag: string;
  status: "ACTIVE" | "SUPERSEDED" | "REJECTED";
  checksum: string;
  error_message?: string | null;
  migrated_cases_count: number;
  payload_json?: Record<string, unknown> | null;
  applied_at: string;
}

interface ApiLivePolicyApplyResponse {
  status: "APPLIED" | "ALREADY_APPLIED";
  version: number;
  version_tag: string;
  migrated_cases_count: number;
  new_department?: string | null;
  new_department_id?: string | null;
  new_sla_days?: number | null;
  new_required_fields?: PolicyFieldSchema[] | null;
  idempotent_skip: boolean;
  message: string;
}

function mapApplyPolicyResponse(data: ApiLivePolicyApplyResponse): LivePolicyApplyResponse {
  return {
    status: data.status,
    version: Number(data.version),
    versionTag: data.version_tag,
    migratedCasesCount: Number(data.migrated_cases_count ?? 0),
    newDepartment: data.new_department || undefined,
    newDepartmentId: data.new_department_id || undefined,
    newSlaDays:
      data.new_sla_days !== null && data.new_sla_days !== undefined
        ? Number(data.new_sla_days)
        : undefined,
    newRequiredFields: Array.isArray(data.new_required_fields) ? data.new_required_fields : [],
    idempotentSkip: Boolean(data.idempotent_skip),
    message: data.message,
  };
}

export async function fetchActivePolicy(): Promise<ActivePolicyResponse> {
  const data = await fetchPublicObservabilityJson<ApiActivePolicyResponse>("/api/policy/active");
  return {
    activeVersion: Number(data.active_version ?? 1),
    versionTag: data.version_tag || "V1",
    appliedAt: data.applied_at || undefined,
    departmentsCount: Number(data.departments_count ?? 0),
    localRulesCount: Number(data.local_rules_count ?? 0),
    fieldsCount: Number(data.fields_count ?? 0),
    fields: Array.isArray(data.fields) ? data.fields : [],
    rules: (data.rules || []).map((rule) => ({
      categoryId: rule.category_id,
      categoryName: rule.category_name,
      subcategory: rule.subcategory || undefined,
      departmentId: rule.department_id,
      departmentName: rule.department_name || undefined,
      defaultAssignee: rule.default_assignee || undefined,
      slaDays: Number(rule.sla_days ?? 3),
      sensitive: Boolean(rule.sensitive),
      identityHiding: Boolean(rule.identity_hiding),
      autoResolutionAllowed: rule.auto_resolution_allowed ?? true,
      requiredFields: Array.isArray(rule.required_fields_json) ? rule.required_fields_json : [],
      evidenceMode: rule.evidence_mode || "default",
      supervisorEscalationHours: Number(rule.supervisor_escalation_hours ?? 24),
      seniorEscalationHours: Number(rule.senior_escalation_hours ?? 12),
      escalationHours: rule.escalation_hours || "24|12",
      policyVersion: Number(rule.policy_version ?? 1),
      updatedAt: rule.updated_at || undefined,
    })),
  };
}

export async function fetchPolicyHistory(): Promise<PolicyVersionHistoryItem[]> {
  const { data } = await api.get<ApiPolicyVersionHistoryItem[]>("/api/policy/history");
  return (data || []).map((row) => ({
    id: Number(row.id),
    version: Number(row.version),
    versionTag: row.version_tag,
    status: row.status,
    checksum: row.checksum,
    errorMessage: row.error_message || undefined,
    migratedCasesCount: Number(row.migrated_cases_count ?? 0),
    payloadJson: row.payload_json || {},
    appliedAt: row.applied_at,
  }));
}

export async function applyLivePolicyUpdate(
  input: Record<string, unknown> | string | File
): Promise<LivePolicyApplyResponse> {
  if (typeof File !== "undefined" && input instanceof File) {
    const formData = new FormData();
    formData.append("file", input);
    const { data } = await api.post<ApiLivePolicyApplyResponse>("/api/policy/apply", formData);
    return mapApplyPolicyResponse(data);
  }
  if (typeof input === "string") {
    const { data } = await api.post<ApiLivePolicyApplyResponse>("/api/policy/apply", input, {
      headers: { "Content-Type": "application/json" },
      transformRequest: [(raw) => raw],
    });
    return mapApplyPolicyResponse(data);
  }
  const { data } = await api.post<ApiLivePolicyApplyResponse>("/api/policy/apply", input);
  return mapApplyPolicyResponse(data);
}

export async function supplementMissingGrievanceFields(
  grievanceId: number | string,
  customFields: Record<string, unknown>
): Promise<SimulatedGrievance> {
  const { data } = await api.patch<ApiGrievance>(
    `/api/grievances/${encodeURIComponent(String(grievanceId))}/supplement`,
    { custom_fields: customFields }
  );
  const mapped = mapGrievanceFromApi(data);
  replaceCachedGrievance(mapped);
  return mapped;
}

interface ApiRepairVerification {
  id: number;
  verification_id: string;
  grievance_id: number;
  ticket_id: string;
  grievance_status: string;
  before_photo_url?: string | null;
  after_photo_url: string;
  before_sha256?: string | null;
  after_sha256: string;
  before_phash?: string | null;
  after_phash: string;
  exif_timestamp?: string | null;
  exif_lat?: number | null;
  exif_lng?: number | null;
  distance_from_complaint_meters?: number | null;
  verdict: VerificationVerdict;
  matched_signals_json?: string[] | null;
  suspicious_signals_json?: string[] | null;
  uncertain_signals_json?: string[] | null;
  visual_change_summary: string;
  scene_consistent?: boolean | null;
  human_decision: HumanVerificationDecision;
  advisory_only: boolean;
  reviewer_note?: string | null;
  reviewed_by?: string | null;
  reviewed_at?: string | null;
  submitted_by?: string | null;
  langfuse_trace_id?: string | null;
  langfuse_trace_url?: string | null;
  created_at: string;
}

function mapRepairVerification(raw: ApiRepairVerification): RepairVerificationItem {
  return {
    id: Number(raw.id),
    verificationId: raw.verification_id,
    grievanceId: Number(raw.grievance_id),
    ticketId: raw.ticket_id,
    grievanceStatus: raw.grievance_status,
    beforePhotoUrl: raw.before_photo_url || undefined,
    afterPhotoUrl: raw.after_photo_url,
    beforeSha256: raw.before_sha256 || undefined,
    afterSha256: raw.after_sha256,
    beforePhash: raw.before_phash || undefined,
    afterPhash: raw.after_phash,
    exifTimestamp: raw.exif_timestamp || undefined,
    exifLat: raw.exif_lat ?? null,
    exifLng: raw.exif_lng ?? null,
    distanceFromComplaintMeters:
      raw.distance_from_complaint_meters !== null && raw.distance_from_complaint_meters !== undefined
        ? Number(raw.distance_from_complaint_meters)
        : null,
    verdict: raw.verdict,
    matchedSignals: Array.isArray(raw.matched_signals_json) ? raw.matched_signals_json : [],
    suspiciousSignals: Array.isArray(raw.suspicious_signals_json) ? raw.suspicious_signals_json : [],
    uncertainSignals: Array.isArray(raw.uncertain_signals_json) ? raw.uncertain_signals_json : [],
    visualChangeSummary: raw.visual_change_summary,
    sceneConsistent: typeof raw.scene_consistent === "boolean" ? raw.scene_consistent : null,
    humanDecision: raw.human_decision,
    advisoryOnly: Boolean(raw.advisory_only ?? true),
    reviewerNote: raw.reviewer_note || undefined,
    reviewedBy: raw.reviewed_by || undefined,
    reviewedAt: raw.reviewed_at || undefined,
    submittedBy: raw.submitted_by || undefined,
    langfuseTraceId: raw.langfuse_trace_id || undefined,
    langfuseTraceUrl: raw.langfuse_trace_url || undefined,
    createdAt: raw.created_at,
  };
}

export async function fetchGrievanceVerifications(
  grievanceId: number | string
): Promise<RepairVerificationItem[]> {
  const { data } = await api.get<ApiRepairVerification[]>(
    `/api/grievances/${encodeURIComponent(String(grievanceId))}/verifications`
  );
  return (data || []).map(mapRepairVerification);
}

export async function verifyRepairProof(params: {
  grievanceId: number | string;
  afterPhoto: File;
  beforePhoto?: File | null;
  lat?: number | null;
  lng?: number | null;
  capturedAt?: string | null;
}): Promise<RepairVerificationItem> {
  const formData = new FormData();
  formData.append("after_photo", params.afterPhoto);
  if (params.beforePhoto) {
    formData.append("before_photo", params.beforePhoto);
  }
  if (typeof params.lat === "number" && Number.isFinite(params.lat)) {
    formData.append("lat", String(params.lat));
  }
  if (typeof params.lng === "number" && Number.isFinite(params.lng)) {
    formData.append("lng", String(params.lng));
  }
  if (params.capturedAt && params.capturedAt.trim()) {
    formData.append("captured_at", params.capturedAt.trim());
  }
  const { data } = await api.post<ApiRepairVerification>(
    `/api/grievances/${encodeURIComponent(String(params.grievanceId))}/verify-repair`,
    formData,
    { timeout: 60_000 }
  );
  return mapRepairVerification(data);
}

export async function reviewRepairVerificationApi(params: {
  verificationId: string;
  humanDecision: "APPROVED" | "REJECTED_REQUEST_REUPLOAD";
  reviewerNote?: string;
}): Promise<RepairVerificationItem> {
  const { data } = await api.patch<ApiRepairVerification>(
    `/api/verifications/${encodeURIComponent(params.verificationId)}/review`,
    {
      human_decision: params.humanDecision,
      reviewer_note: params.reviewerNote?.trim() || undefined,
    }
  );
  return mapRepairVerification(data);
}

export async function fetchVerificationPhotoObjectUrl(photoPath: string): Promise<string> {
  const { data } = await api.get<Blob>(photoPath, { responseType: "blob" });
  return URL.createObjectURL(data);
}

interface ApiSnapshotActivationResponse {
  status: "APPLIED" | "ALREADY_APPLIED";
  version: number;
  version_tag: string;
  migrated_cases_count: number;
  departments_count: number;
  categories_count: number;
  local_rules_count: number;
  fields_count: number;
  idempotent_skip: boolean;
  langfuse_trace_url?: string | null;
  message: string;
}

interface ApiC001ComparisonResponse {
  active_version_tag: string;
  taluka: string;
  category_id: string;
  snapshots: {
    version_tag: string;
    taluka: string;
    department_id: string;
    department_name: string;
    duty_officer: string;
    sla_days: number;
    sample_submitted_on: string;
    sample_due_date: string;
    required_fields: string[];
    evidence_mode: string;
    escalation_hours: string;
    human_review_required: boolean;
    identity_protected: boolean;
    mock_webhook_id?: string | null;
  }[];
}

function mapSnapshotActivation(data: ApiSnapshotActivationResponse): SnapshotActivationResponse {
  return {
    status: data.status,
    version: Number(data.version),
    versionTag: data.version_tag,
    migratedCasesCount: Number(data.migrated_cases_count ?? 0),
    departmentsCount: Number(data.departments_count ?? 0),
    categoriesCount: Number(data.categories_count ?? 0),
    localRulesCount: Number(data.local_rules_count ?? 0),
    fieldsCount: Number(data.fields_count ?? 0),
    idempotentSkip: Boolean(data.idempotent_skip),
    langfuseTraceUrl: data.langfuse_trace_url || undefined,
    message: data.message,
  };
}

export async function activatePolicyLabSnapshot(
  versionTag: string
): Promise<SnapshotActivationResponse> {
  const { data } = await api.post<ApiSnapshotActivationResponse>(
    `/api/policy/lab/activate/${encodeURIComponent(versionTag)}`
  );
  return mapSnapshotActivation(data);
}

export async function testInvalidV3Snapshot(
  fixture = "unsafe_closure.csv"
): Promise<SnapshotActivationResponse> {
  const { data } = await api.post<ApiSnapshotActivationResponse>(
    "/api/policy/lab/test-invalid-v3",
    null,
    { params: { fixture } }
  );
  return mapSnapshotActivation(data);
}

export async function uploadPolicyLabSnapshot(params: {
  versionTag: string;
  departmentDirectory: File;
  grievanceCategoryMaster: File;
  localRules: File;
  fields: File;
}): Promise<SnapshotActivationResponse> {
  const formData = new FormData();
  formData.append("version_tag", params.versionTag);
  formData.append("department_directory", params.departmentDirectory);
  formData.append("grievance_category_master", params.grievanceCategoryMaster);
  formData.append("local_rules", params.localRules);
  formData.append("fields", params.fields);
  const { data } = await api.post<ApiSnapshotActivationResponse>("/api/policy/lab/upload", formData);
  return mapSnapshotActivation(data);
}

export async function fetchC001LabComparison(taluka = "Nanded"): Promise<C001ComparisonResponse> {
  const data = await fetchPublicObservabilityJson<ApiC001ComparisonResponse>(
    "/api/policy/lab/c001-preview",
    { taluka }
  );
  return {
    activeVersionTag: data.active_version_tag,
    taluka: data.taluka,
    categoryId: data.category_id,
    snapshots: (data.snapshots || []).map((s) => ({
      versionTag: s.version_tag,
      taluka: s.taluka,
      departmentId: s.department_id,
      departmentName: s.department_name,
      dutyOfficer: s.duty_officer,
      slaDays: Number(s.sla_days),
      sampleSubmittedOn: s.sample_submitted_on,
      sampleDueDate: s.sample_due_date,
      requiredFields: Array.isArray(s.required_fields) ? s.required_fields : [],
      evidenceMode: s.evidence_mode || "default",
      escalationHours: s.escalation_hours || "24|12",
      humanReviewRequired: Boolean(s.human_review_required),
      identityProtected: Boolean(s.identity_protected),
      mockWebhookId: s.mock_webhook_id || undefined,
    })),
  };
}

export async function triggerPolicyEscalationSweep(): Promise<EscalationSweepResponse> {
  const { data } = await api.post<{
    checked_count: number;
    advanced_count: number;
    overdue_flagged_count: number;
  }>("/api/policy/lab/escalate-check");
  return {
    checkedCount: Number(data.checked_count ?? 0),
    advancedCount: Number(data.advanced_count ?? 0),
    overdueFlaggedCount: Number(data.overdue_flagged_count ?? 0),
  };
}
