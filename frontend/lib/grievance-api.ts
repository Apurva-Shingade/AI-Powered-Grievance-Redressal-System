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
  type BatchStateBreakdown,
  type C001ComparisonResponse,
  type PolicyBatchCompareResponse,
  type PolicyLabCasesResponse,
  type PolicyLabStage,
  type PolicySurgeForecastResponse,
  type CheckSilentFollowupsResult,
  type ChecklistItem,
  type CitizenReplyStatus,
  type DepartmentBottleneckMetric,
  type DisputeResolutionResult,
  type EscalationAlertItem,
  type EscalationHistoryItem,
  type EscalationOwnerRole,
  type EscalationSweepResponse,
  type EscalationTriggerType,
  type EvaluateSlaEscalationsResult,
  type GrievanceEventItem,
  type GrievancePriority,
  type GrievanceStatus,
  type GrievanceTaskItem,
  type GrievanceTaskPreview,
  type GrievanceTasksBundle,
  type GrievanceTier,
  type GroupableComplaintItem,
  type GroupedRootCauseReport,
  type HotspotAnalysisBundle,
  type HotspotAnalysisItem,
  type HotspotConfidenceLevel,
  type HotspotInspectionApproval,
  type HotspotPatternType,
  type HotspotReviewDecision,
  type HotspotReviewStatus,
  type HumanVerificationDecision,
  type LivePolicyApplyResponse,
  type MarkAwaitingReplyResult,
  type MatchMetadata,
  type NotificationChannel,
  type NotificationLogItem,
  type ObservabilityActor,
  type ObservabilityPolicyTier,
  type ObservabilityStatsResponse,
  type ObservabilityStatusBadge,
  type PolicyFieldSchema,
  type PolicyLabHarnessResponse,
  type PolicyVersionHistoryItem,
  type PublicTraceItem,
  type PublicTraceListResponse,
  type RecurringWardSummary,
  type RepairVerificationItem,
  type RootIncidentDetail,
  type ScheduleInspectionResult,
  type SeedHotspotDemoResult,
  type SimulatedGrievance,
  type SlaAtRiskItem,
  type SlaBottlenecksResponse,
  type SlaEvaluateResult,
  type SnapshotActivationResponse,
  STORAGE_KEYS,
  type TaskStatus,
  type TaskStatusUpdateResult,
  type TaskTransferHistoryItem,
  type TaskTransferResult,
  type TestWebhookResponse,
  type TransferRecord,
  type TriageEvaluationResult,
  type UnifiedGrievanceTimeline,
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
  policy_version_label?: string | null;
  original_description?: string | null;
  translated_description?: string | null;
  translation_applied?: boolean | null;
  translation_method?: string | null;
  policy_version_reason?: string | null;
  policy_version_source?: string | null;
  policy_version_subreason?: string | null;
  matched_policy_category_id?: string | null;
  missing_fields_json?: PolicyFieldSchema[] | null;
  invalid_fields_json?: PolicyFieldSchema[] | null;
  custom_fields_json?: Record<string, unknown> | null;
  sla_deadline?: string | null;
  taluka?: string | null;
  identity_protected?: boolean | null;
  human_review_required?: boolean | null;
  evidence_mode?: string | null;
  escalation_hours?: string | null;
  policy_escalation_level?: number | null;
  escalation_timer_due_at?: string | null;
  overdue_flagged?: boolean | null;
  tasks_total?: number | null;
  tasks_completed?: number | null;
  required_tasks_total?: number | null;
  required_tasks_completed?: number | null;
  has_escalated_task?: boolean | null;
  before_photo_url?: string | null;
  before_photo_filename?: string | null;
  before_photo_sha256?: string | null;
  before_photo_phash?: string | null;
  before_photo_lat?: number | null;
  before_photo_lng?: number | null;
  before_photo_timestamp?: string | null;
  security_action_blocked?: boolean | null;
  security_signal_categories?: string[] | null;
  blocked_actions?: string[] | null;
  security_reason?: string | null;
  dismantled?: boolean | null;
  dismantled_reason?: string | null;
  tasks?: {
    task_id: string;
    title: string;
    owner_department_id: string;
    owner_authority_id?: string | null;
    status: TaskStatus;
    deadline?: string | null;
    depends_on_task_ids?: string[] | null;
    assigned_senior_officer?: string | null;
  }[] | null;
  escalation_level?: number | null;
  owner_role?: EscalationOwnerRole | string | null;
  current_owner_name?: string | null;
  current_owner_email?: string | null;
  original_created_at?: string | null;
  current_sla_deadline?: string | null;
  human_intervention_required?: boolean | null;
  reopen_count?: number | null;
  client_request_id?: string | null;
  already_received?: boolean | null;
  citizen_reply_status?: CitizenReplyStatus | string | null;
  awaiting_reply_since?: string | null;
  reminder_count?: number | null;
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
  detected_language?: "en" | "hi" | "mr" | null;
  original_text?: string | null;
  english_text?: string | null;
  translated_description?: string | null;
  translation_applied?: boolean | null;
  translation_method?: string | null;
  localized_category?: string | null;
  localized_reasoning?: string | null;
  localized_action_plan?: string | null;
  matched_policy_rule?: {
    category_id: string;
    category_name: string;
    department_id: string;
    department_name?: string | null;
    sla_days: number;
    sensitive: boolean;
    identity_hiding: boolean;
    evidence_mode?: string | null;
    policy_version: number;
    required_fields?: PolicyFieldSchema[] | null;
  } | null;
  security_action_blocked?: boolean | null;
  security_signal_categories?: string[] | null;
  blocked_actions?: string[] | null;
  security_reason?: string | null;
  dismantled?: boolean | null;
  is_nonsense?: boolean | null;
  dismantled_reason?: string | null;
  detected_departments?: {
    ref_id: string;
    department_id: string;
    department_name: string;
    title: string;
    initial_status: "READY" | "BLOCKED";
    depends_on?: string[] | null;
    deadline_hours?: number | null;
  }[] | null;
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
  "REOPENED_ESCALATED",
  "HUMAN_INTERVENTION_REQUIRED",
  "NEEDS_SENIOR_INTERVENTION",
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
    policyVersionLabel:
      value.policy_version_label ||
      `V${value.policy_version_applied ?? 1}`,
    policyVersionReason: value.policy_version_reason || undefined,
    policyVersionSource: value.policy_version_source || undefined,
    policyVersionSubreason: value.policy_version_subreason || undefined,
    matchedPolicyCategoryId: value.matched_policy_category_id || undefined,
    originalDescription: value.original_description || undefined,
    translatedDescription: value.translated_description || undefined,
    translationApplied: Boolean(value.translation_applied),
    translationMethod: value.translation_method || undefined,
    missingFieldsJson: Array.isArray(value.missing_fields_json) ? value.missing_fields_json : [],
    invalidFieldsJson: Array.isArray(value.invalid_fields_json) ? value.invalid_fields_json : [],
    customFieldsJson: value.custom_fields_json || {},
    slaDeadline: value.sla_deadline || undefined,
    taluka: value.taluka || undefined,
    identityProtected: Boolean(value.identity_protected),
    humanReviewRequired: Boolean(value.human_review_required),
    evidenceMode: value.evidence_mode || undefined,
    escalationHours: value.escalation_hours || undefined,
    policyEscalationLevel:
      value.policy_escalation_level !== null && value.policy_escalation_level !== undefined
        ? Number(value.policy_escalation_level)
        : 0,
    escalationTimerDueAt: value.escalation_timer_due_at || undefined,
    overdueFlagged: Boolean(value.overdue_flagged),
    tasksTotal: Number(value.tasks_total ?? 0),
    tasksCompleted: Number(value.tasks_completed ?? 0),
    requiredTasksTotal: Number(value.required_tasks_total ?? 0),
    requiredTasksCompleted: Number(value.required_tasks_completed ?? 0),
    hasEscalatedTask: Boolean(value.has_escalated_task),
    beforePhotoUrl: value.before_photo_url || undefined,
    beforePhotoFilename: value.before_photo_filename || undefined,
    beforePhotoSha256: value.before_photo_sha256 || undefined,
    beforePhotoPhash: value.before_photo_phash || undefined,
    beforePhotoLat: value.before_photo_lat ?? null,
    beforePhotoLng: value.before_photo_lng ?? null,
    beforePhotoTimestamp: value.before_photo_timestamp || undefined,
    securityActionBlocked: Boolean(value.security_action_blocked),
    securitySignalCategories: Array.isArray(value.security_signal_categories)
      ? value.security_signal_categories
      : [],
    blockedActions: Array.isArray(value.blocked_actions) ? value.blocked_actions : [],
    securityReason: value.security_reason || undefined,
    dismantled: Boolean(value.dismantled),
    dismantledReason: value.dismantled_reason || undefined,
    tasksPreview: (value.tasks || []).map(
      (t): GrievanceTaskPreview => ({
        taskId: t.task_id,
        title: t.title,
        ownerDepartmentId: t.owner_department_id,
        ownerAuthorityId: t.owner_authority_id || undefined,
        status: t.status,
        deadline: t.deadline || undefined,
        dependsOnTaskIds: Array.isArray(t.depends_on_task_ids) ? t.depends_on_task_ids : [],
        assignedSeniorOfficer: t.assigned_senior_officer || undefined,
      })
    ),
    escalationLevel: Number(value.escalation_level ?? 1),
    ownerRole: (value.owner_role || "DUTY_OFFICER") as EscalationOwnerRole,
    currentOwnerName: value.current_owner_name || undefined,
    currentOwnerEmail: value.current_owner_email || undefined,
    originalCreatedAt: value.original_created_at || value.created_at || undefined,
    currentSlaDeadline: value.current_sla_deadline || value.sla_due_at || undefined,
    humanInterventionRequired: Boolean(value.human_intervention_required),
    reopenCount: Number(value.reopen_count ?? 0),
    clientRequestId: value.client_request_id || undefined,
    alreadyReceived: Boolean(value.already_received),
    citizenReplyStatus: (value.citizen_reply_status || "NONE") as CitizenReplyStatus,
    awaitingReplySince: value.awaiting_reply_since || undefined,
    reminderCount: Number(value.reminder_count ?? 0),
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
    detectedLanguage:
      value.detected_language === "hi" || value.detected_language === "mr"
        ? value.detected_language
        : value.detected_language === "en"
        ? "en"
        : undefined,
    localizedCategory: value.localized_category || undefined,
    localizedReasoning: value.localized_reasoning || undefined,
    localizedActionPlan: value.localized_action_plan || undefined,
    originalText: value.original_text || undefined,
    englishText: value.english_text || value.translated_description || undefined,
    translationApplied: Boolean(value.translation_applied),
    translationMethod: value.translation_method || undefined,
    matchedPolicyRule: value.matched_policy_rule
      ? {
          categoryId: value.matched_policy_rule.category_id,
          categoryName: value.matched_policy_rule.category_name,
          departmentId: value.matched_policy_rule.department_id,
          departmentName: value.matched_policy_rule.department_name || undefined,
          slaDays: Number(value.matched_policy_rule.sla_days ?? 3),
          sensitive: Boolean(value.matched_policy_rule.sensitive),
          identityHiding: Boolean(value.matched_policy_rule.identity_hiding),
          evidenceMode: value.matched_policy_rule.evidence_mode || undefined,
          policyVersion: Number(value.matched_policy_rule.policy_version ?? 1),
          requiredFields: Array.isArray(value.matched_policy_rule.required_fields)
            ? value.matched_policy_rule.required_fields
            : [],
        }
      : null,
    securityActionBlocked: Boolean(value.security_action_blocked),
    securitySignalCategories: Array.isArray(value.security_signal_categories)
      ? value.security_signal_categories
      : [],
    blockedActions: Array.isArray(value.blocked_actions) ? value.blocked_actions : [],
    securityReason: value.security_reason || undefined,
    dismantled: Boolean(value.dismantled),
    isNonsense: Boolean(value.is_nonsense),
    dismantledReason: value.dismantled_reason || undefined,
    detectedDepartments: Array.isArray(value.detected_departments)
      ? value.detected_departments.map((d) => ({
          refId: d.ref_id,
          departmentId: d.department_id,
          departmentName: d.department_name,
          title: d.title,
          initialStatus: d.initial_status === "BLOCKED" ? "BLOCKED" : "READY",
          dependsOn: Array.isArray(d.depends_on) ? d.depends_on : [],
          deadlineHours: Number(d.deadline_hours ?? 24),
        }))
      : [],
  };
}

export async function fetchMyGrievances(
  limit = 25,
  offset = 0,
  options?: { signal?: AbortSignal },
): Promise<SimulatedGrievance[]> {
  const safeLimit = Math.min(50, Math.max(1, limit));
  const { data } = await api.get<ApiGrievance[]>("/grievance/my-grievances", {
    params: { limit: safeLimit, offset },
    signal: options?.signal,
  });
  const mapped = data.map(mapGrievanceFromApi);
  saveGrievances(mapped);
  return mapped;
}

export async function fetchAdminGrievances(
  limit = 50,
  offset = 0,
  options?: { signal?: AbortSignal },
): Promise<SimulatedGrievance[]> {
  const safeLimit = Math.min(50, Math.max(1, limit));
  const { data } = await api.get<ApiGrievance[]>("/grievance/all", {
    params: { limit: safeLimit, offset },
    signal: options?.signal,
  });
  const mapped = data.map(mapGrievanceFromApi);
  saveGrievances(mapped);
  return mapped;
}

export async function fetchAdminGrievanceById(
  numericId: number,
  options?: { signal?: AbortSignal },
): Promise<SimulatedGrievance> {
  const { data } = await api.get<ApiGrievance>(`/grievance/${numericId}`, {
    signal: options?.signal,
  });
  const mapped = mapGrievanceFromApi(data);
  replaceCachedGrievance(mapped);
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
  reference_id?: string;
  missing_id_flag?: boolean;
  corrected_from_id?: string;
  target_policy_stage?: "V1" | "V2" | "V3" | "V4";
  custom_fields?: Record<string, unknown>;
  client_request_id?: string;
  turnstile_token?: string;
  evidencePhoto?: File | null;
}): Promise<SimulatedGrievance> {
  const { evidencePhoto, ...jsonBody } = payload;
  let data: ApiGrievance;
  if (evidencePhoto) {
    const formData = new FormData();
    formData.append("description", jsonBody.description);
    formData.append("ward", jsonBody.ward);
    formData.append("landmark", jsonBody.landmark);
    formData.append("pin_code", jsonBody.pin_code);
    formData.append("latitude", String(jsonBody.latitude));
    formData.append("longitude", String(jsonBody.longitude));
    formData.append("source", jsonBody.source);
    formData.append("language", jsonBody.language);
    if (jsonBody.session_id) formData.append("session_id", jsonBody.session_id);
    if (jsonBody.category_id) formData.append("category_id", jsonBody.category_id);
    if (jsonBody.taluka) formData.append("taluka", jsonBody.taluka);
    if (jsonBody.reference_id) formData.append("reference_id", jsonBody.reference_id);
    if (jsonBody.missing_id_flag) formData.append("missing_id_flag", "true");
    if (jsonBody.corrected_from_id) {
      formData.append("corrected_from_id", jsonBody.corrected_from_id);
    }
    if (jsonBody.target_policy_stage) {
      formData.append("target_policy_stage", jsonBody.target_policy_stage);
    }
    if (jsonBody.client_request_id) {
      formData.append("client_request_id", jsonBody.client_request_id);
    }
    if (jsonBody.turnstile_token) {
      formData.append("turnstile_token", jsonBody.turnstile_token);
    }
    if (jsonBody.custom_fields && Object.keys(jsonBody.custom_fields).length > 0) {
      formData.append("custom_fields_json", JSON.stringify(jsonBody.custom_fields));
    }
    formData.append("evidence_photo", evidencePhoto);
    const res = await api.post<ApiGrievance>("/grievances/with-photo", formData, {
      timeout: 60_000,
    });
    data = res.data;
  } else {
    const res = await api.post<ApiGrievance>("/grievances", jsonBody);
    data = res.data;
  }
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
  offset?: number;
  signal?: AbortSignal;
}): Promise<AgentActionLogItem[]> {
  const safeLimit = Math.min(50, Math.max(1, filters?.limit ?? 25));
  const { data } = await api.get<ApiAgentActionLog[]>("/api/actions/logs", {
    params: {
      grievance_id: filters?.grievanceId?.trim() || undefined,
      tool_name: filters?.toolName && filters.toolName !== "ALL" ? filters.toolName : undefined,
      limit: safeLimit,
      offset: filters?.offset ?? 0,
    },
    signal: filters?.signal,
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
  offset?: number;
  signal?: AbortSignal;
}): Promise<NotificationLogItem[]> {
  const safeLimit = Math.min(50, Math.max(1, filters?.limit ?? 25));
  const { data } = await api.get<ApiNotificationLog[]>("/api/actions/notifications", {
    params: {
      grievance_id: filters?.grievanceId?.trim() || undefined,
      channel: filters?.channel && filters.channel !== "ALL" ? filters.channel : undefined,
      limit: safeLimit,
      offset: filters?.offset ?? 0,
    },
    signal: filters?.signal,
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
  offset?: number;
  signal?: AbortSignal;
}): Promise<WebhookDeliveryItem[]> {
  const safeLimit = Math.min(50, Math.max(1, filters?.limit ?? 25));
  const { data } = await api.get<ApiWebhookDelivery[]>("/api/actions/webhooks", {
    params: {
      grievance_id: filters?.grievanceId?.trim() || undefined,
      event_type: filters?.eventType && filters.eventType !== "ALL" ? filters.eventType : undefined,
      limit: safeLimit,
      offset: filters?.offset ?? 0,
    },
    signal: filters?.signal,
  });
  return data.map(mapWebhookFromApi);
}

export async function fetchActionSummary(options?: {
  signal?: AbortSignal;
}): Promise<ActionSummaryResponse> {
  const { data } = await api.get<ApiActionSummary>("/api/actions/summary", {
    signal: options?.signal,
  });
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
  policy_version_label?: string | null;
  policy_version_reason?: string | null;
  redacted_summary: string;
}

interface ApiPublicTraceListResponse {
  traces: ApiPublicTrace[];
  total: number;
  langfuse_configured: boolean;
  public_traces_enabled: boolean;
  stats?: ApiObservabilityStatsResponse | null;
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
  params?: Record<string, string | number | boolean | undefined>,
  signal?: AbortSignal,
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
    signal,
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
  includeStats?: boolean;
  signal?: AbortSignal;
}): Promise<PublicTraceListResponse> {
  const data = await fetchPublicObservabilityJson<ApiPublicTraceListResponse>(
    "/api/observability/traces",
    {
      policy_tier: filters?.policyTier && filters.policyTier !== "ALL" ? filters.policyTier : undefined,
      decision: filters?.decision && filters.decision !== "ALL" ? filters.decision : undefined,
      q: filters?.q?.trim() || undefined,
      limit: filters?.limit ?? 25,
      offset: filters?.offset ?? 0,
      include_stats: filters?.includeStats ? "true" : undefined,
    },
    filters?.signal,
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
      policyVersionLabel: t.policy_version_label || null,
      policyVersionReason: t.policy_version_reason || null,
      redactedSummary: t.redacted_summary,
    })),
    total: Number(data.total ?? 0),
    langfuseConfigured: Boolean(data.langfuse_configured),
    publicTracesEnabled: Boolean(data.public_traces_enabled),
    stats: data.stats
      ? {
          totalTraces: Number(data.stats.total_traces ?? 0),
          avgLatencyMs: Number(data.stats.avg_latency_ms ?? 0),
          successRatePct: Number(data.stats.success_rate_pct ?? 0),
          byPolicyTier: data.stats.by_policy_tier || {},
          byDecision: data.stats.by_decision || {},
          langfuseConfigured: Boolean(data.stats.langfuse_configured),
          publicTracesEnabled: Boolean(data.stats.public_traces_enabled),
        }
      : undefined,
  };
}

export async function fetchPublicObservabilityStats(options?: {
  signal?: AbortSignal;
}): Promise<ObservabilityStatsResponse> {
  const data = await fetchPublicObservabilityJson<ApiObservabilityStatsResponse>(
    "/api/observability/stats",
    undefined,
    options?.signal,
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
  status: "ACTIVE" | "SUPERSEDED" | "REJECTED" | "ROLLED_BACK";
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
  advisory_note?: string | null;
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
    advisoryNote:
      raw.advisory_note || "Advisory Only — AI assessment alone cannot prove a repair happened",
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
  live_open_case?: {
    id: number;
    case_id: string;
    taluka: string;
    submission_date?: string | null;
    owner: string;
    department_id?: string | null;
    deadline?: string | null;
    status: string;
    policy_version_applied: number;
    work_order_id?: string | null;
    evidence_mode: string;
    escalation_hours: string;
    human_review_required: boolean;
    identity_protected: boolean;
    missing_fields?: string[];
  } | null;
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

export async function runPolicyLabHarness(
  activateValidSequence = false
): Promise<PolicyLabHarnessResponse> {
  const { data } = await api.post<{
    active_version_before: string;
    active_version_after_invalid_tests: string;
    active_version_preserved: boolean;
    final_active_version: string;
    all_invalid_rejected: boolean;
    supplied_folders_unmodified: boolean;
    invalid_tests: {
      fixture: string;
      rejected: boolean;
      row_number?: number | null;
      reason: string;
      active_version_after: string;
    }[];
    sequence_steps: {
      version_tag: string;
      status: string;
      migrated_cases_count: number;
      idempotent_skip: boolean;
      message: string;
    }[];
  }>("/api/policy/lab/run-harness", null, {
    params: { activate_valid_sequence: activateValidSequence },
  });
  return {
    activeVersionBefore: data.active_version_before,
    activeVersionAfterInvalidTests: data.active_version_after_invalid_tests,
    activeVersionPreserved: Boolean(data.active_version_preserved),
    finalActiveVersion: data.final_active_version,
    allInvalidRejected: Boolean(data.all_invalid_rejected),
    suppliedFoldersUnmodified: Boolean(data.supplied_folders_unmodified),
    invalidTests: (data.invalid_tests || []).map((t) => ({
      fixture: t.fixture,
      rejected: Boolean(t.rejected),
      rowNumber: t.row_number ?? null,
      reason: t.reason,
      activeVersionAfter: t.active_version_after,
    })),
    sequenceSteps: (data.sequence_steps || []).map((s) => ({
      versionTag: s.version_tag,
      status: s.status,
      migratedCasesCount: Number(s.migrated_cases_count ?? 0),
      idempotentSkip: Boolean(s.idempotent_skip),
      message: s.message,
    })),
  };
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
    liveOpenCase: data.live_open_case
      ? {
          id: data.live_open_case.id,
          caseId: data.live_open_case.case_id,
          taluka: data.live_open_case.taluka,
          submissionDate: data.live_open_case.submission_date || undefined,
          owner: data.live_open_case.owner,
          departmentId: data.live_open_case.department_id || undefined,
          deadline: data.live_open_case.deadline || undefined,
          status: data.live_open_case.status,
          policyVersionApplied: Number(data.live_open_case.policy_version_applied ?? 1),
          workOrderId: data.live_open_case.work_order_id || undefined,
          evidenceMode: data.live_open_case.evidence_mode || "default",
          escalationHours: data.live_open_case.escalation_hours || "24|12",
          humanReviewRequired: Boolean(data.live_open_case.human_review_required),
          identityProtected: Boolean(data.live_open_case.identity_protected),
          missingFields: Array.isArray(data.live_open_case.missing_fields)
            ? data.live_open_case.missing_fields
            : [],
        }
      : undefined,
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

export async function fetchPolicyBatchCompare(
  demoDate = "2026-12-29"
): Promise<PolicyBatchCompareResponse> {
  const data = await fetchPublicObservabilityJson<{
    demo_date: string;
    invalid_v3_rejected_count: number;
    llm_calls_made: number;
    db_writes_made: number;
    versions: {
      version_tag: string;
      demo_date: string;
      total_evaluated: number;
      departments_count: number;
      categories_count: number;
      local_rules_table_count: number;
      fields_count: number;
      overdue_open_count: number;
      overdue_new_count: number;
      elapsed_ms: number;
      by_state: Record<
        string,
        {
          total: number;
          local_rule_overrides_hit: number;
          master_fallback_hits: number;
          human_review_required_count: number;
          identity_protected_count: number;
          overdue_count: number;
          valid_answers_count: number;
          missing_or_invalid_count: number;
          invalid_type_or_range_count: number;
          evidence_mode_counts: Record<string, number>;
          escalation_hours_counts: Record<string, number>;
        }
      >;
    }[];
  }>("/api/policy/lab/batch-compare", { demo_date: demoDate });

  const mapState = (
    raw: (typeof data.versions)[number]["by_state"][string]
  ): BatchStateBreakdown => ({
    total: Number(raw?.total ?? 0),
    localRuleOverridesHit: Number(raw?.local_rule_overrides_hit ?? 0),
    masterFallbackHits: Number(raw?.master_fallback_hits ?? 0),
    humanReviewRequiredCount: Number(raw?.human_review_required_count ?? 0),
    identityProtectedCount: Number(raw?.identity_protected_count ?? 0),
    overdueCount: Number(raw?.overdue_count ?? 0),
    validAnswersCount: Number(raw?.valid_answers_count ?? 0),
    missingOrInvalidCount: Number(raw?.missing_or_invalid_count ?? 0),
    invalidTypeOrRangeCount: Number(raw?.invalid_type_or_range_count ?? 0),
    evidenceModeCounts: raw?.evidence_mode_counts ?? {},
    escalationHoursCounts: raw?.escalation_hours_counts ?? {},
  });

  return {
    demoDate: data.demo_date,
    invalidV3RejectedCount: Number(data.invalid_v3_rejected_count ?? 0),
    llmCallsMade: Number(data.llm_calls_made ?? 0),
    dbWritesMade: Number(data.db_writes_made ?? 0),
    versions: (data.versions || []).map((v) => ({
      versionTag: v.version_tag,
      demoDate: v.demo_date,
      totalEvaluated: Number(v.total_evaluated ?? 0),
      departmentsCount: Number(v.departments_count ?? 0),
      categoriesCount: Number(v.categories_count ?? 0),
      localRulesTableCount: Number(v.local_rules_table_count ?? 0),
      fieldsCount: Number(v.fields_count ?? 0),
      overdueOpenCount: Number(v.overdue_open_count ?? 0),
      overdueNewCount: Number(v.overdue_new_count ?? 0),
      elapsedMs: Number(v.elapsed_ms ?? 0),
      byState: Object.fromEntries(
        Object.entries(v.by_state || {}).map(([k, val]) => [k, mapState(val)])
      ),
    })),
  };
}

export async function fetchPolicySurgeForecast(
  daysAhead = 7
): Promise<PolicySurgeForecastResponse> {
  const data = await fetchPublicObservabilityJson<{
    engine: string;
    engine_note: string;
    anchor_date: string;
    days_ahead: number;
    historical_days_observed: number;
    daily_forecast: {
      date: string;
      predicted_grievances: number;
      lower_bound: number;
      upper_bound: number;
    }[];
    taluka_sla_risks: {
      taluka: string;
      open_cases: number;
      overdue_cases: number;
      risk_level: string;
    }[];
    department_sla_risks: {
      department_id: string;
      department_name: string;
      open_cases: number;
      overdue_cases: number;
      risk_level: string;
    }[];
  }>("/api/policy/lab/surge-forecast", { days_ahead: daysAhead });

  return {
    engine: data.engine,
    engineNote: data.engine_note,
    anchorDate: data.anchor_date,
    daysAhead: Number(data.days_ahead ?? daysAhead),
    historicalDaysObserved: Number(data.historical_days_observed ?? 0),
    dailyForecast: (data.daily_forecast || []).map((pt) => ({
      date: pt.date,
      predictedGrievances: Number(pt.predicted_grievances ?? 0),
      lowerBound: Number(pt.lower_bound ?? 0),
      upperBound: Number(pt.upper_bound ?? 0),
    })),
    talukaSlaRisks: (data.taluka_sla_risks || []).map((t) => ({
      taluka: t.taluka,
      openCases: Number(t.open_cases ?? 0),
      overdueCases: Number(t.overdue_cases ?? 0),
      riskLevel: t.risk_level,
    })),
    departmentSlaRisks: (data.department_sla_risks || []).map((d) => ({
      departmentId: d.department_id,
      departmentName: d.department_name,
      openCases: Number(d.open_cases ?? 0),
      overdueCases: Number(d.overdue_cases ?? 0),
      riskLevel: d.risk_level,
    })),
  };
}

interface ApiGrievanceTask {
  task_id: string;
  grievance_db_id: number;
  grievance_id: string;
  title: string;
  description: string;
  owner_department_id: string;
  owner_department_name: string;
  deadline: string;
  status: TaskStatus;
  computed_readiness: TaskStatus;
  depends_on_task_ids: string[];
  blocking_tasks: {
    task_id: string;
    title: string;
    status: string;
    owner_department_id?: string | null;
    owner_department_name?: string | null;
  }[];
  is_required: boolean;
  progress_version: number;
  assigned_senior_officer?: string | null;
  latest_progress_note?: string | null;
  evidence_note?: string | null;
  created_at: string;
  updated_at: string;
  completed_at?: string | null;
}

interface ApiTaskTransferHistory {
  id: number;
  task_id: string;
  grievance_db_id: number;
  grievance_id: string;
  from_department_id: string;
  from_department_name: string;
  to_department_id: string;
  to_department_name: string;
  reason: string;
  progress_version_snapshot: number;
  loop_detected: boolean;
  escalated_to?: string | null;
  transferred_at: string;
}

interface ApiGrievanceTasksBundle {
  grievance_db_id: number;
  grievance_id: string;
  parent_status: string;
  can_close_parent: boolean;
  blocking_close_reason?: string | null;
  summary: {
    total_tasks: number;
    completed_tasks: number;
    required_tasks: number;
    required_completed_tasks: number;
    blocked_tasks: number;
    ready_tasks: number;
    in_progress_tasks: number;
    escalated_tasks: number;
  };
  tasks: ApiGrievanceTask[];
  transfer_history: ApiTaskTransferHistory[];
  departments: {
    department_id: string;
    department_name: string;
    service_scope?: string | null;
  }[];
  loop_escalation_alert?: {
    detected: boolean;
    task_id: string;
    escalated_to: string;
    message: string;
    transferred_at: string;
    langfuse_trace_url?: string | null;
  } | null;
}

function mapTaskFromApi(raw: ApiGrievanceTask): GrievanceTaskItem {
  return {
    taskId: raw.task_id,
    grievanceDbId: Number(raw.grievance_db_id),
    grievanceId: raw.grievance_id,
    title: raw.title,
    description: raw.description || "",
    ownerDepartmentId: raw.owner_department_id,
    ownerDepartmentName: raw.owner_department_name,
    deadline: raw.deadline,
    status: raw.status,
    computedReadiness: raw.computed_readiness,
    dependsOnTaskIds: raw.depends_on_task_ids || [],
    blockingTasks: (raw.blocking_tasks || []).map((b) => ({
      taskId: b.task_id,
      title: b.title,
      status: b.status,
      ownerDepartmentId: b.owner_department_id || undefined,
      ownerDepartmentName: b.owner_department_name || undefined,
    })),
    isRequired: Boolean(raw.is_required),
    progressVersion: Number(raw.progress_version ?? 0),
    assignedSeniorOfficer: raw.assigned_senior_officer || undefined,
    latestProgressNote: raw.latest_progress_note || undefined,
    evidenceNote: raw.evidence_note || undefined,
    createdAt: raw.created_at,
    updatedAt: raw.updated_at,
    completedAt: raw.completed_at || undefined,
  };
}

function mapTransferFromApi(raw: ApiTaskTransferHistory): TaskTransferHistoryItem {
  return {
    id: Number(raw.id),
    taskId: raw.task_id,
    grievanceDbId: Number(raw.grievance_db_id),
    grievanceId: raw.grievance_id,
    fromDepartmentId: raw.from_department_id,
    fromDepartmentName: raw.from_department_name,
    toDepartmentId: raw.to_department_id,
    toDepartmentName: raw.to_department_name,
    reason: raw.reason,
    progressVersionSnapshot: Number(raw.progress_version_snapshot ?? 0),
    loopDetected: Boolean(raw.loop_detected),
    escalatedTo: raw.escalated_to || undefined,
    transferredAt: raw.transferred_at,
  };
}

function mapTasksBundleFromApi(raw: ApiGrievanceTasksBundle): GrievanceTasksBundle {
  return {
    grievanceDbId: Number(raw.grievance_db_id),
    grievanceId: raw.grievance_id,
    parentStatus: raw.parent_status,
    canCloseParent: Boolean(raw.can_close_parent),
    blockingCloseReason: raw.blocking_close_reason || undefined,
    summary: {
      totalTasks: Number(raw.summary?.total_tasks ?? 0),
      completedTasks: Number(raw.summary?.completed_tasks ?? 0),
      requiredTasks: Number(raw.summary?.required_tasks ?? 0),
      requiredCompletedTasks: Number(raw.summary?.required_completed_tasks ?? 0),
      blockedTasks: Number(raw.summary?.blocked_tasks ?? 0),
      readyTasks: Number(raw.summary?.ready_tasks ?? 0),
      inProgressTasks: Number(raw.summary?.in_progress_tasks ?? 0),
      escalatedTasks: Number(raw.summary?.escalated_tasks ?? 0),
    },
    tasks: (raw.tasks || []).map(mapTaskFromApi),
    transferHistory: (raw.transfer_history || []).map(mapTransferFromApi),
    departments: (raw.departments || []).map((d) => ({
      departmentId: d.department_id,
      departmentName: d.department_name,
      serviceScope: d.service_scope || undefined,
    })),
    loopEscalationAlert: raw.loop_escalation_alert
      ? {
          detected: Boolean(raw.loop_escalation_alert.detected),
          taskId: raw.loop_escalation_alert.task_id,
          escalatedTo: raw.loop_escalation_alert.escalated_to,
          message: raw.loop_escalation_alert.message,
          transferredAt: raw.loop_escalation_alert.transferred_at,
          langfuseTraceUrl: raw.loop_escalation_alert.langfuse_trace_url || undefined,
        }
      : null,
  };
}

export async function fetchGrievanceTasks(
  grievanceId: number | string
): Promise<GrievanceTasksBundle> {
  const { data } = await api.get<ApiGrievanceTasksBundle>(
    `/api/grievances/${grievanceId}/tasks`
  );
  return mapTasksBundleFromApi(data);
}

export async function decomposeGrievanceTasks(
  grievanceId: number | string,
  payload?: {
    preset?: "auto" | "burst_pipe_demo";
    tasks?: {
      ref_id?: string;
      title: string;
      description?: string;
      owner_department_id: string;
      depends_on?: string[];
      deadline_hours?: number;
      is_required?: boolean;
    }[];
  }
): Promise<GrievanceTasksBundle> {
  const { data } = await api.post<ApiGrievanceTasksBundle>(
    `/api/grievances/${grievanceId}/tasks/decompose`,
    payload ?? { preset: "auto" }
  );
  return mapTasksBundleFromApi(data);
}

export async function updateTaskStatusApi(
  taskId: string,
  payload: {
    status?: TaskStatus;
    progressNote?: string;
    evidenceNote?: string;
  }
): Promise<TaskStatusUpdateResult> {
  const { data } = await api.patch<{
    task: ApiGrievanceTask;
    unblocked_task_ids: string[];
    bundle: ApiGrievanceTasksBundle;
  }>(`/api/tasks/${encodeURIComponent(taskId)}/status`, {
    status: payload.status,
    progress_note: payload.progressNote,
    evidence_note: payload.evidenceNote,
  });
  return {
    task: mapTaskFromApi(data.task),
    unblockedTaskIds: data.unblocked_task_ids || [],
    bundle: mapTasksBundleFromApi(data.bundle),
  };
}

export async function transferTaskApi(
  taskId: string,
  payload: {
    toDepartmentId: string;
    fromDepartmentId?: string;
    reason: string;
  }
): Promise<TaskTransferResult> {
  const { data } = await api.post<{
    loop_detected: boolean;
    transfer_stopped: boolean;
    escalated_to?: string | null;
    message: string;
    task: ApiGrievanceTask;
    transfer_record: ApiTaskTransferHistory;
    bundle: ApiGrievanceTasksBundle;
    langfuse_trace_id?: string | null;
    langfuse_trace_url?: string | null;
  }>(`/api/tasks/${encodeURIComponent(taskId)}/transfer`, {
    to_department_id: payload.toDepartmentId,
    from_department_id: payload.fromDepartmentId,
    reason: payload.reason,
  });
  return {
    loopDetected: Boolean(data.loop_detected),
    transferStopped: Boolean(data.transfer_stopped),
    escalatedTo: data.escalated_to || undefined,
    message: data.message,
    task: mapTaskFromApi(data.task),
    transferRecord: mapTransferFromApi(data.transfer_record),
    bundle: mapTasksBundleFromApi(data.bundle),
    langfuseTraceId: data.langfuse_trace_id || undefined,
    langfuseTraceUrl: data.langfuse_trace_url || undefined,
  };
}

interface ApiCitedHotspotCase {
  grievance_id: string;
  grievance_db_id?: number | null;
  incident_id?: string | null;
  root_incident_id?: string | null;
  category: string;
  submitted_at: string;
  resolved_at?: string | null;
  gap_since_last_fix_days?: number | null;
  locality: string;
  status: string;
  source_origin: "live_grievance" | "mock_history";
}

interface ApiHotspotInspectionApproval {
  hotspot_id: string;
  status: HotspotReviewDecision;
  decision?: HotspotReviewDecision | null;
  actor: string;
  approved_by_email: string;
  reviewed_by?: string | null;
  inspection_plan: string;
  notes?: string | null;
  officer_note?: string | null;
  audit_event_id?: number | null;
  primary_grievance_id?: number | null;
  langfuse_trace_url?: string | null;
  approved_at: string;
  reviewed_at?: string | null;
}

interface ApiHotspotAnalysisItem {
  hotspot_id: string;
  locality: string;
  taluka?: string | null;
  latitude: number;
  longitude: number;
  centroid_lat?: number | null;
  centroid_lng?: number | null;
  categories_involved: string[];
  category_group: string;
  pattern_type: HotspotPatternType;
  distinct_incidents_count: number;
  total_reports_count: number;
  comparison_summary: string;
  recurrence_span_days: number;
  avg_days_between_incidents?: number | null;
  post_repair_recurrences: number;
  min_post_repair_gap_days?: number | null;
  max_post_repair_gap_days?: number | null;
  confidence_level?: HotspotConfidenceLevel | null;
  cited_cases: ApiCitedHotspotCase[];
  possible_root_cause: string;
  uncertainty_note: string;
  recommended_preventive_inspection: string;
  review_status: HotspotReviewStatus;
  inspection_approval?: ApiHotspotInspectionApproval | null;
}

interface ApiHotspotAnalysisBundle {
  generated_at: string;
  methodology_note?: string | null;
  summary: {
    recurring_hotspots_count: number;
    single_incident_clusters_count: number;
    total_cited_cases: number;
    total_analyzed_cases?: number;
    inspections_approved_count: number;
    pending_officer_review_count?: number;
    dismissed_count?: number;
    min_gap_days: number;
    min_incidents?: number;
    cluster_window_hours: number;
    cluster_radius_km: number;
  };
  recurring_hotspots: ApiHotspotAnalysisItem[];
  single_incident_clusters: ApiHotspotAnalysisItem[];
}

function mapApprovalFromApi(
  raw: ApiHotspotInspectionApproval
): HotspotInspectionApproval {
  return {
    hotspotId: raw.hotspot_id,
    status: raw.status,
    decision: raw.decision || raw.status,
    actor: raw.actor,
    approvedByEmail: raw.approved_by_email,
    reviewedBy: raw.reviewed_by || raw.approved_by_email,
    inspectionPlan: raw.inspection_plan,
    notes: raw.notes || undefined,
    officerNote: raw.officer_note || raw.notes || undefined,
    auditEventId: raw.audit_event_id ?? undefined,
    primaryGrievanceId: raw.primary_grievance_id ?? undefined,
    langfuseTraceUrl: raw.langfuse_trace_url || undefined,
    approvedAt: raw.approved_at,
    reviewedAt: raw.reviewed_at || raw.approved_at,
  };
}

function mapHotspotItemFromApi(
  raw: ApiHotspotAnalysisItem
): HotspotAnalysisItem {
  return {
    hotspotId: raw.hotspot_id,
    locality: raw.locality,
    taluka: raw.taluka || undefined,
    latitude: Number(raw.latitude),
    longitude: Number(raw.longitude),
    centroidLat: raw.centroid_lat ?? Number(raw.latitude),
    centroidLng: raw.centroid_lng ?? Number(raw.longitude),
    categoriesInvolved: raw.categories_involved || [],
    categoryGroup: raw.category_group,
    patternType: raw.pattern_type,
    distinctIncidentsCount: Number(raw.distinct_incidents_count ?? 0),
    totalReportsCount: Number(raw.total_reports_count ?? 0),
    comparisonSummary: raw.comparison_summary,
    recurrenceSpanDays: Number(raw.recurrence_span_days ?? 0),
    avgDaysBetweenIncidents: raw.avg_days_between_incidents ?? undefined,
    postRepairRecurrences: Number(raw.post_repair_recurrences ?? 0),
    minPostRepairGapDays: raw.min_post_repair_gap_days ?? undefined,
    maxPostRepairGapDays: raw.max_post_repair_gap_days ?? undefined,
    confidenceLevel: raw.confidence_level || undefined,
    citedCases: (raw.cited_cases || []).map((c) => ({
      grievanceId: c.grievance_id,
      grievanceDbId: c.grievance_db_id ?? undefined,
      incidentId: c.incident_id || undefined,
      rootIncidentId: c.root_incident_id || undefined,
      category: c.category,
      submittedAt: c.submitted_at,
      resolvedAt: c.resolved_at || undefined,
      gapSinceLastFixDays: c.gap_since_last_fix_days ?? null,
      locality: c.locality,
      status: c.status,
      sourceOrigin: c.source_origin,
    })),
    possibleRootCause: raw.possible_root_cause,
    uncertaintyNote: raw.uncertainty_note,
    recommendedPreventiveInspection: raw.recommended_preventive_inspection,
    reviewStatus: raw.review_status,
    inspectionApproval: raw.inspection_approval
      ? mapApprovalFromApi(raw.inspection_approval)
      : null,
  };
}

function mapHotspotAnalysisFromApi(
  raw: ApiHotspotAnalysisBundle
): HotspotAnalysisBundle {
  return {
    generatedAt: raw.generated_at,
    methodologyNote: raw.methodology_note || undefined,
    summary: {
      recurringHotspotsCount: Number(raw.summary?.recurring_hotspots_count ?? 0),
      singleIncidentClustersCount: Number(
        raw.summary?.single_incident_clusters_count ?? 0
      ),
      totalCitedCases: Number(raw.summary?.total_cited_cases ?? 0),
      totalAnalyzedCases: Number(raw.summary?.total_analyzed_cases ?? 0),
      inspectionsApprovedCount: Number(
        raw.summary?.inspections_approved_count ?? 0
      ),
      pendingOfficerReviewCount: Number(
        raw.summary?.pending_officer_review_count ?? 0
      ),
      dismissedCount: Number(raw.summary?.dismissed_count ?? 0),
      minGapDays: Number(raw.summary?.min_gap_days ?? 14),
      minIncidents: Number(raw.summary?.min_incidents ?? 2),
      clusterWindowHours: Number(raw.summary?.cluster_window_hours ?? 72),
      clusterRadiusKm: Number(raw.summary?.cluster_radius_km ?? 1),
    },
    recurringHotspots: (raw.recurring_hotspots || []).map(mapHotspotItemFromApi),
    singleIncidentClusters: (raw.single_incident_clusters || []).map(
      mapHotspotItemFromApi
    ),
  };
}

export async function fetchHotspotAnalysis(params?: {
  includeHistory?: boolean;
  minGapDays?: number;
  minIncidents?: number;
  radiusKm?: number;
  includeDismissed?: boolean;
  pattern?: "ALL" | HotspotPatternType;
}): Promise<HotspotAnalysisBundle> {
  const { data } = await api.get<ApiHotspotAnalysisBundle>(
    "/api/hotspots/analysis",
    {
      params: {
        include_history: params?.includeHistory ?? true,
        min_gap_days: params?.minGapDays ?? 14,
        min_incidents: params?.minIncidents ?? 2,
        radius_km: params?.radiusKm ?? 1.0,
        include_dismissed: params?.includeDismissed ?? false,
        pattern: params?.pattern ?? "ALL",
      },
    }
  );
  return mapHotspotAnalysisFromApi(data);
}

export async function reviewHotspotApi(
  hotspotId: string,
  payload: {
    decision: HotspotReviewDecision;
    officerNote?: string;
    inspectionPlan?: string;
  }
): Promise<ScheduleInspectionResult> {
  const { data } = await api.post<{
    hotspot_id: string;
    already_approved: boolean;
    decision?: HotspotReviewDecision;
    event_type: "INSPECTION_APPROVED" | "HOTSPOT_DISMISSED";
    actor: string;
    message: string;
    langfuse_trace_url?: string | null;
    approval: ApiHotspotInspectionApproval;
    hotspot: ApiHotspotAnalysisItem;
  }>(`/api/hotspots/${encodeURIComponent(hotspotId)}/review`, {
    decision: payload.decision,
    officer_note: payload.officerNote,
    inspection_plan: payload.inspectionPlan,
  });
  return {
    hotspotId: data.hotspot_id,
    alreadyApproved: Boolean(data.already_approved),
    decision: data.decision,
    eventType: data.event_type,
    actor: data.actor,
    message: data.message,
    langfuseTraceUrl: data.langfuse_trace_url || undefined,
    approval: mapApprovalFromApi(data.approval),
    hotspot: mapHotspotItemFromApi(data.hotspot),
  };
}

export async function scheduleHotspotInspectionApi(
  hotspotId: string,
  payload?: { notes?: string; inspectionPlan?: string }
): Promise<ScheduleInspectionResult> {
  return reviewHotspotApi(hotspotId, {
    decision: "INSPECTION_APPROVED",
    officerNote: payload?.notes,
    inspectionPlan: payload?.inspectionPlan,
  });
}

export async function seedHotspotDemoApi(): Promise<SeedHotspotDemoResult> {
  const { data } = await api.post<{
    seeded_pattern_a: boolean;
    seeded_pattern_b: boolean;
    created_grievance_ids: string[];
    message: string;
    analysis: ApiHotspotAnalysisBundle;
  }>("/api/hotspots/seed-demo");
  return {
    seededPatternA: Boolean(data.seeded_pattern_a),
    seededPatternB: Boolean(data.seeded_pattern_b),
    createdGrievanceIds: data.created_grievance_ids || [],
    message: data.message,
    analysis: mapHotspotAnalysisFromApi(data.analysis),
  };
}

interface ApiEscalationHistoryItem {
  id: number;
  grievance_db_id: number;
  grievance_id: string;
  trigger_key: string;
  trigger_type: EscalationTriggerType;
  from_level: number;
  to_level: number;
  from_owner: string;
  to_owner: string;
  previous_deadline?: string | null;
  new_deadline?: string | null;
  reason: string;
  notification_status: string;
  notification_logged?: boolean;
  triggered_at: string;
}

interface ApiUnifiedTimelineResponse {
  grievance_db_id: number;
  grievance_id: string;
  title: string;
  description: string;
  category?: string | null;
  priority?: string | null;
  ward?: string | null;
  status: string;
  escalation_level: number;
  owner_role: EscalationOwnerRole;
  current_owner_name?: string | null;
  current_owner_email?: string | null;
  original_created_at: string;
  original_age_hours: number;
  current_sla_deadline?: string | null;
  human_intervention_required: boolean;
  reopen_count: number;
  work_order_id?: string | null;
  resolution_note?: string | null;
  solution?: string | null;
  action_plan?: string | null;
  before_photo_url?: string | null;
  before_photo_filename?: string | null;
  checklist?: ApiChecklistItem[];
  escalation_history: ApiEscalationHistoryItem[];
  notifications: {
    id: number;
    recipient: string;
    recipient_role?: string | null;
    channel: string;
    delivery_status: string;
    subject?: string | null;
    message_preview: string;
    created_at: string;
  }[];
  timeline_items: {
    node_id: string;
    node_type:
      | "SUBMISSION"
      | "EVIDENCE"
      | "ESCALATION"
      | "NOTIFICATION"
      | "HUMAN_INTERVENTION"
      | "AUDIT_EVENT";
    title: string;
    subtitle?: string | null;
    description: string;
    actor: string;
    timestamp: string;
    level?: number | null;
    owner_label?: string | null;
    previous_deadline?: string | null;
    new_deadline?: string | null;
    notification_status?: string | null;
    trigger_key?: string | null;
    badge_tone: "neutral" | "info" | "warning" | "danger" | "success";
  }[];
}

function mapEscalationHistoryItem(
  raw: ApiEscalationHistoryItem
): EscalationHistoryItem {
  return {
    id: Number(raw.id),
    grievanceDbId: Number(raw.grievance_db_id),
    grievanceId: raw.grievance_id,
    triggerKey: raw.trigger_key,
    triggerType: raw.trigger_type,
    fromLevel: Number(raw.from_level),
    toLevel: Number(raw.to_level),
    fromOwner: raw.from_owner,
    toOwner: raw.to_owner,
    previousDeadline: raw.previous_deadline || undefined,
    newDeadline: raw.new_deadline || undefined,
    reason: raw.reason,
    notificationStatus: raw.notification_status,
    notificationLogged: raw.notification_logged ?? true,
    triggeredAt: raw.triggered_at,
  };
}

export async function disputeGrievanceApi(
  grievanceId: number | string,
  payload: {
    reason: string;
    simulatedNow?: string;
    clientTriggerId?: string;
  }
): Promise<DisputeResolutionResult> {
  const { data } = await api.post<{
    already_processed: boolean;
    trigger_key: string;
    message: string;
    grievance_db_id: number;
    grievance_id: string;
    status: string;
    escalation_level: number;
    owner_role: EscalationOwnerRole;
    current_owner_name?: string | null;
    current_owner_email?: string | null;
    original_created_at: string;
    current_sla_deadline?: string | null;
    human_intervention_required: boolean;
    reopen_count: number;
    escalation_event: ApiEscalationHistoryItem;
    langfuse_trace_url?: string | null;
  }>(`/api/grievances/${encodeURIComponent(String(grievanceId))}/dispute`, {
    reason: payload.reason,
    simulated_now: payload.simulatedNow,
    client_trigger_id: payload.clientTriggerId,
  });
  return {
    alreadyProcessed: Boolean(data.already_processed),
    triggerKey: data.trigger_key,
    message: data.message,
    grievanceDbId: Number(data.grievance_db_id),
    grievanceId: data.grievance_id,
    status: data.status,
    escalationLevel: Number(data.escalation_level),
    ownerRole: data.owner_role,
    currentOwnerName: data.current_owner_name || undefined,
    currentOwnerEmail: data.current_owner_email || undefined,
    originalCreatedAt: data.original_created_at,
    currentSlaDeadline: data.current_sla_deadline || undefined,
    humanInterventionRequired: Boolean(data.human_intervention_required),
    reopenCount: Number(data.reopen_count ?? 0),
    escalationEvent: mapEscalationHistoryItem(data.escalation_event),
    langfuseTraceUrl: data.langfuse_trace_url ?? null,
  };
}

export async function evaluateSlaEscalationsApi(payload?: {
  simulatedNow?: string;
  grievanceId?: string;
}): Promise<EvaluateSlaEscalationsResult> {
  const { data } = await api.post<{
    evaluated_at: string;
    simulated_now: string;
    scanned_count: number;
    escalated_count: number;
    skipped_duplicate_count: number;
    human_intervention_count: number;
    escalations: {
      grievance_db_id: number;
      grievance_id: string;
      trigger_key: string;
      trigger_type: EscalationTriggerType;
      from_level: number;
      to_level: number;
      from_owner: string;
      to_owner: string;
      previous_deadline?: string | null;
      new_deadline?: string | null;
      new_status: string;
      human_intervention_required: boolean;
      notification_status: string;
      reason: string;
      triggered_at: string;
    }[];
    langfuse_trace_url?: string | null;
  }>("/api/escalations/check-deadlines", {
    simulated_now: payload?.simulatedNow,
    grievance_id: payload?.grievanceId,
  });
  return {
    evaluatedAt: data.evaluated_at,
    simulatedNow: data.simulated_now,
    scannedCount: Number(data.scanned_count ?? 0),
    escalatedCount: Number(data.escalated_count ?? 0),
    skippedDuplicateCount: Number(data.skipped_duplicate_count ?? 0),
    humanInterventionCount: Number(data.human_intervention_count ?? 0),
    escalations: (data.escalations || []).map((item) => ({
      grievanceDbId: Number(item.grievance_db_id),
      grievanceId: item.grievance_id,
      triggerKey: item.trigger_key,
      triggerType: item.trigger_type,
      fromLevel: Number(item.from_level),
      toLevel: Number(item.to_level),
      fromOwner: item.from_owner,
      toOwner: item.to_owner,
      previousDeadline: item.previous_deadline || undefined,
      newDeadline: item.new_deadline || undefined,
      newStatus: item.new_status,
      humanInterventionRequired: Boolean(item.human_intervention_required),
      notificationStatus: item.notification_status,
      reason: item.reason,
      triggeredAt: item.triggered_at,
    })),
    langfuseTraceUrl: data.langfuse_trace_url ?? null,
  };
}

export async function fetchUnifiedGrievanceTimeline(
  grievanceId: number | string,
  simulatedNow?: string
): Promise<UnifiedGrievanceTimeline> {
  const { data } = await api.get<ApiUnifiedTimelineResponse>(
    `/api/grievances/${encodeURIComponent(String(grievanceId))}/timeline`,
    {
      params: simulatedNow ? { simulated_now: simulatedNow } : undefined,
    }
  );
  return {
    grievanceDbId: Number(data.grievance_db_id),
    grievanceId: data.grievance_id,
    title: data.title,
    description: data.description,
    category: data.category || undefined,
    priority: data.priority || undefined,
    ward: data.ward || undefined,
    status: data.status,
    escalationLevel: Number(data.escalation_level ?? 1),
    ownerRole: data.owner_role,
    currentOwnerName: data.current_owner_name || undefined,
    currentOwnerEmail: data.current_owner_email || undefined,
    originalCreatedAt: data.original_created_at,
    originalAgeHours: Number(data.original_age_hours ?? 0),
    currentSlaDeadline: data.current_sla_deadline || undefined,
    humanInterventionRequired: Boolean(data.human_intervention_required),
    reopenCount: Number(data.reopen_count ?? 0),
    workOrderId: data.work_order_id || undefined,
    resolutionNote: data.resolution_note || undefined,
    solution: data.solution || undefined,
    actionPlan: data.action_plan || undefined,
    beforePhotoUrl: data.before_photo_url || undefined,
    beforePhotoFilename: data.before_photo_filename || undefined,
    checklist: (data.checklist || []).map((c) => ({
      id: c.id || "",
      label: c.label || "",
      completed: Boolean(c.completed),
      completedAt: c.completed_at || undefined,
    })),
    escalationHistory: (data.escalation_history || []).map(mapEscalationHistoryItem),
    notifications: (data.notifications || []).map((n) => ({
      id: Number(n.id),
      recipient: n.recipient,
      recipientRole: n.recipient_role || undefined,
      channel: n.channel,
      deliveryStatus: n.delivery_status,
      subject: n.subject || undefined,
      messagePreview: n.message_preview,
      createdAt: n.created_at,
    })),
    timelineItems: (data.timeline_items || []).map((node) => ({
      nodeId: node.node_id,
      nodeType: node.node_type,
      title: node.title,
      subtitle: node.subtitle || undefined,
      description: node.description,
      actor: node.actor,
      timestamp: node.timestamp,
      level: node.level ?? undefined,
      ownerLabel: node.owner_label || undefined,
      previousDeadline: node.previous_deadline || undefined,
      newDeadline: node.new_deadline || undefined,
      notificationStatus: node.notification_status || undefined,
      triggerKey: node.trigger_key || undefined,
      badgeTone: node.badge_tone,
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

export async function markAwaitingCitizenReplyApi(
  grievanceId: number | string,
  note?: string
): Promise<MarkAwaitingReplyResult> {
  const { data } = await api.post<{
    grievance_db_id: number;
    grievance_id: string;
    status: string;
    citizen_reply_status: CitizenReplyStatus;
    awaiting_reply_since: string;
    reminder_count: number;
    message: string;
  }>(`/api/grievances/${encodeURIComponent(String(grievanceId))}/mark-awaiting-reply`, {
    note: note || undefined,
  });
  return {
    grievanceDbId: Number(data.grievance_db_id),
    grievanceId: data.grievance_id,
    status: data.status,
    citizenReplyStatus: data.citizen_reply_status,
    awaitingReplySince: data.awaiting_reply_since,
    reminderCount: Number(data.reminder_count ?? 0),
    message: data.message,
  };
}

export async function submitCitizenReplyApi(
  grievanceId: number | string,
  message: string,
  options?: { inputMode?: "TEXT" | "VOICE"; language?: "en" | "hi" | "mr" }
): Promise<{
  grievanceDbId: number;
  status: string;
  citizenReplyStatus: CitizenReplyStatus;
  reopened?: boolean;
  inputMode?: "TEXT" | "VOICE";
  language?: "en" | "hi" | "mr";
  replyMessage?: string;
  message: string;
}> {
  const { data } = await api.post<{
    grievance_db_id: number;
    status: string;
    citizen_reply_status: CitizenReplyStatus;
    reopened?: boolean;
    input_mode?: "TEXT" | "VOICE";
    language?: "en" | "hi" | "mr";
    reply_message?: string;
    message: string;
  }>(`/api/grievances/${encodeURIComponent(String(grievanceId))}/citizen-reply`, {
    message,
    input_mode: options?.inputMode ?? "TEXT",
    language: options?.language ?? "en",
  });
  return {
    grievanceDbId: Number(data.grievance_db_id),
    status: data.status,
    citizenReplyStatus: data.citizen_reply_status,
    reopened: Boolean(data.reopened),
    inputMode: data.input_mode,
    language: data.language,
    replyMessage: data.reply_message,
    message: data.message,
  };
}

export async function correctGrievanceToV4Api(
  grievanceId: number | string,
  payload: {
    description: string;
    landmark?: string;
    category_id?: string;
    reference_id?: string;
    correction_note?: string;
  }
): Promise<SimulatedGrievance> {
  const { data } = await api.patch<ApiGrievance>(
    `/api/grievances/${encodeURIComponent(String(grievanceId))}/correct-to-v4`,
    payload
  );
  const mapped = mapGrievanceFromApi(data);
  replaceCachedGrievance(mapped);
  return mapped;
}

export async function checkSilentFollowupsApi(
  simulateTimeout = true
): Promise<CheckSilentFollowupsResult> {
  const { data } = await api.post<{
    checked_at: string;
    simulate_timeout: boolean;
    scanned_count: number;
    reminders_sent_count: number;
    needs_attention_count: number;
    auto_closed_count: number;
    note: string;
    items: {
      grievance_db_id: number;
      grievance_id: string;
      priority?: string | null;
      status: string;
      previous_reply_status: string;
      citizen_reply_status: CitizenReplyStatus;
      reminder_count: number;
      reminder_logged: boolean;
      needs_human_attention: boolean;
      message: string;
    }[];
    langfuse_trace_url?: string | null;
  }>("/api/followups/check-silent", null, {
    params: { simulate_timeout: simulateTimeout },
  });
  return {
    checkedAt: data.checked_at,
    simulateTimeout: Boolean(data.simulate_timeout),
    scannedCount: Number(data.scanned_count ?? 0),
    remindersSentCount: Number(data.reminders_sent_count ?? 0),
    needsAttentionCount: Number(data.needs_attention_count ?? 0),
    autoClosedCount: Number(data.auto_closed_count ?? 0),
    note: data.note,
    items: (data.items || []).map((item) => ({
      grievanceDbId: Number(item.grievance_db_id),
      grievanceId: item.grievance_id,
      priority: item.priority || undefined,
      status: item.status,
      previousReplyStatus: item.previous_reply_status,
      citizenReplyStatus: item.citizen_reply_status,
      reminderCount: Number(item.reminder_count ?? 0),
      reminderLogged: Boolean(item.reminder_logged),
      needsHumanAttention: Boolean(item.needs_human_attention),
      message: item.message,
    })),
    langfuseTraceUrl: data.langfuse_trace_url ?? null,
  };
}

export interface VoiceCleanupApiResult {
  language: "en" | "hi" | "mr";
  rawText: string;
  cleanedText: string;
  removedCount: number;
  correctedWords: string[];
  method: "gemini_refiner" | "deterministic_cleanup";
  changed: boolean;
  injectionDetected: boolean;
  securitySignals: string[];
}

export async function cleanVoiceTranscriptApi(
  rawText: string,
  language: "en" | "hi" | "mr" = "en",
  useAi = true
): Promise<VoiceCleanupApiResult> {
  const { data } = await api.post<{
    language: "en" | "hi" | "mr";
    raw_text: string;
    cleaned_text: string;
    removed_count: number;
    corrected_words: string[];
    method: "gemini_refiner" | "deterministic_cleanup";
    changed: boolean;
    injection_detected: boolean;
    security_signals: string[];
  }>("/intake/clean-voice", {
    raw_text: rawText,
    language,
    use_ai: useAi,
  });
  return {
    language: data.language,
    rawText: data.raw_text,
    cleanedText: data.cleaned_text,
    removedCount: Number(data.removed_count ?? 0),
    correctedWords: Array.isArray(data.corrected_words) ? data.corrected_words : [],
    method: data.method,
    changed: Boolean(data.changed),
    injectionDetected: Boolean(data.injection_detected),
    securitySignals: Array.isArray(data.security_signals) ? data.security_signals : [],
  };
}

export async function fetchPolicyLabCases(
  stage: "ALL" | PolicyLabStage = "ALL",
  limit = 60
): Promise<PolicyLabCasesResponse> {
  const { data } = await api.get<{
    stage_filter: string;
    total: number;
    counts_by_stage: Record<string, number>;
    cases: {
      id: number;
      grievance_id: string;
      category: string;
      taluka: string;
      status: string;
      landmark?: string | null;
      description_preview: string;
      policy_version_label: string;
      policy_version_reason?: string | null;
      allowed_transitions: string[];
      created_at: string;
    }[];
  }>("/api/policy/lab/cases", { params: { stage, limit } });
  return {
    stageFilter: data.stage_filter,
    total: Number(data.total ?? 0),
    countsByStage: data.counts_by_stage ?? {},
    cases: (data.cases || []).map((c) => ({
      id: Number(c.id),
      grievanceId: c.grievance_id,
      category: c.category,
      taluka: c.taluka,
      status: c.status,
      landmark: c.landmark ?? null,
      descriptionPreview: c.description_preview || "",
      policyVersionLabel: c.policy_version_label || "V1",
      policyVersionReason: c.policy_version_reason ?? null,
      allowedTransitions: Array.isArray(c.allowed_transitions) ? c.allowed_transitions : [],
      createdAt: c.created_at,
    })),
  };
}

export async function transitionPolicyLabCaseStage(
  grievanceRef: number | string,
  payload: {
    targetStage: PolicyLabStage;
    reason: string;
    landmark?: string;
  }
): Promise<{
  id: number;
  grievanceId: string;
  previousStage: string;
  newStage: string;
  reason: string;
  landmark?: string | null;
  allowedTransitions: string[];
  langfuseTraceUrl?: string | null;
}> {
  const { data } = await api.post<{
    id: number;
    grievance_id: string;
    previous_stage: string;
    new_stage: string;
    reason: string;
    landmark?: string | null;
    allowed_transitions: string[];
    langfuse_trace_url?: string | null;
  }>(`/api/policy/lab/cases/${encodeURIComponent(String(grievanceRef))}/transition`, {
    target_stage: payload.targetStage,
    reason: payload.reason,
    landmark: payload.landmark || undefined,
  });
  return {
    id: Number(data.id),
    grievanceId: data.grievance_id,
    previousStage: data.previous_stage,
    newStage: data.new_stage,
    reason: data.reason,
    landmark: data.landmark ?? null,
    allowedTransitions: Array.isArray(data.allowed_transitions) ? data.allowed_transitions : [],
    langfuseTraceUrl: data.langfuse_trace_url ?? null,
  };
}

export interface IntakeDraftApiResult {
  language: "en" | "hi" | "mr";
  originalDescription: string;
  cleanedOriginal: string;
  normalizedDescription: string;
  category: string;
  description: string;
  location: string | null;
  urgency: "Critical" | "High" | "Medium" | "Low";
  missingDetails: Array<"issue" | "location">;
  readyToSubmit: boolean;
  assistantMessage: string;
  injectionDetected: boolean;
}

export async function createIntakeDraftApi(
  message: string,
  language: "en" | "hi" | "mr" = "en",
  sessionId?: string
): Promise<IntakeDraftApiResult> {
  const { data } = await api.post<{
    language: "en" | "hi" | "mr";
    original_description: string;
    cleaned_original?: string;
    normalized_description: string;
    category?: string;
    description?: string;
    location?: string | null;
    urgency?: "Critical" | "High" | "Medium" | "Low";
    missing_details?: Array<"issue" | "location">;
    ready_to_submit?: boolean;
    assistant_message?: string;
    injection_detected?: boolean;
  }>("/intake/draft", {
    message,
    language,
    session_id: sessionId,
    conversation: [],
  });
  return {
    language: data.language,
    originalDescription: data.original_description,
    cleanedOriginal: data.cleaned_original || data.original_description,
    normalizedDescription: data.normalized_description,
    category: data.category || "General",
    description: data.description || data.normalized_description,
    location: data.location || null,
    urgency: data.urgency || "Medium",
    missingDetails: Array.isArray(data.missing_details) ? data.missing_details : [],
    readyToSubmit: Boolean(data.ready_to_submit),
    assistantMessage: data.assistant_message || "",
    injectionDetected: Boolean(data.injection_detected),
  };
}

export async function fetchGroupableComplaintsApi(
  search?: string,
  limit = 80
): Promise<GroupableComplaintItem[]> {
  const { data } = await api.get<
    {
      id: number;
      grievance_id: string;
      category: string;
      taluka: string;
      locality: string;
      status: string;
      description_preview: string;
      created_at: string;
    }[]
  >("/api/hotspots/groupable-cases", {
    params: { search: search || undefined, limit },
  });
  return (data || []).map((row) => ({
    id: Number(row.id),
    grievanceId: row.grievance_id,
    category: row.category,
    taluka: row.taluka,
    locality: row.locality,
    status: row.status,
    descriptionPreview: row.description_preview || "",
    createdAt: row.created_at,
  }));
}

export async function createGroupedRootCauseReportApi(payload: {
  grievanceIds: string[];
  title?: string;
  locality?: string;
  officerNote?: string;
  useAi?: boolean;
}): Promise<GroupedRootCauseReport> {
  const { data } = await api.post<{
    report_id: string;
    title: string;
    locality: string;
    pattern_type: "RECURRING_HOTSPOT" | "SINGLE_INCIDENT_CLUSTER";
    pattern_explanation: string;
    date_span_days: number;
    distinct_incidents_count: number;
    total_cases_count: number;
    categories_involved: string[];
    departments_to_involve: string[];
    possible_root_cause: string;
    uncertainty_note: string;
    recommended_inspection: string;
    officer_note?: string | null;
    engine: "gemini_synthesis" | "deterministic_rules";
    cited_cases: {
      id: number;
      grievance_id: string;
      category: string;
      locality: string;
      status: string;
      submitted_at: string;
      description_preview: string;
    }[];
    created_by: string;
    created_at: string;
    langfuse_trace_url?: string | null;
  }>("/api/hotspots/group-report", {
    grievance_ids: payload.grievanceIds,
    title: payload.title || undefined,
    locality: payload.locality || undefined,
    officer_note: payload.officerNote || undefined,
    use_ai: payload.useAi ?? true,
  });
  return {
    reportId: data.report_id,
    title: data.title,
    locality: data.locality,
    patternType: data.pattern_type,
    patternExplanation: data.pattern_explanation,
    dateSpanDays: Number(data.date_span_days ?? 0),
    distinctIncidentsCount: Number(data.distinct_incidents_count ?? 1),
    totalCasesCount: Number(data.total_cases_count ?? 0),
    categoriesInvolved: Array.isArray(data.categories_involved) ? data.categories_involved : [],
    departmentsToInvolve: Array.isArray(data.departments_to_involve) ? data.departments_to_involve : [],
    possibleRootCause: data.possible_root_cause,
    uncertaintyNote: data.uncertainty_note,
    recommendedInspection: data.recommended_inspection,
    officerNote: data.officer_note ?? null,
    engine: data.engine,
    citedCases: (data.cited_cases || []).map((c) => ({
      id: Number(c.id),
      grievanceId: c.grievance_id,
      category: c.category,
      locality: c.locality,
      status: c.status,
      submittedAt: c.submitted_at,
      descriptionPreview: c.description_preview || "",
    })),
    createdBy: data.created_by,
    createdAt: data.created_at,
    langfuseTraceUrl: data.langfuse_trace_url ?? null,
  };
}
