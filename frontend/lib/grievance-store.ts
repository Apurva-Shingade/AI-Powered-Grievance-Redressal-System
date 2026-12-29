"use client";

import { useSyncExternalStore } from "react";

export type GrievanceTier =
  | "TYPE_1_SENSITIVE"
  | "TYPE_2_AUTOMATED"
  | "TYPE_3_INVALID";

export type GrievanceStatus =
  | "Pending"
  | "Escalated to Rank #1"
  | "Transferred"
  | "AI Auto-Dispatched"
  | "In Progress"
  | "Resolved"
  | "OPEN"
  | "ASSIGNED"
  | "HUMAN_REVIEW"
  | "HUMAN_VERIFICATION_REQUIRED"
  | "IN_PROGRESS"
  | "RESOLVED"
<<<<<<< Updated upstream
  | "CLOSED"
  | "CLARIFICATION_NEEDED";
=======
  | "CLARIFICATION_NEEDED"
  | "REOPENED_ESCALATED"
  | "HUMAN_INTERVENTION_REQUIRED";
>>>>>>> Stashed changes

export type GrievancePriority = "Critical" | "High" | "Medium" | "Low" | "None";

export type AuthorityTierLevel = "DISTRICT" | "TAHSIL" | "LOCAL_BODY";

export interface ChecklistItem {
  id: string;
  label: string;
  completed: boolean;
  completedAt?: string;
}

export interface AuthorityNode {
  id: string;
  rank: number;
  tierLevel: AuthorityTierLevel;
  parentAuthorityId?: string;
  name: string;
  department: string;
  jurisdiction: string;
  headTitle: string;
  contactEmail: string;
  slaHours: number;
  equipmentStatus?: string;
  isApex: boolean;
  active: boolean;
}

export interface TransferRecord {
  from: string;
  to: string;
  note: string;
  at: string;
}

export interface MatchMetadata {
  semanticScore: number;
  distanceKm: number | null;
  hoursApart: number;
  geoMatchMode?: string;
}

export interface GrievanceEventItem {
  id: number;
  grievanceId: number;
  rootIncidentId?: string;
  eventType: string;
  actor: string;
  previousStatus?: string;
  newStatus?: string;
  similarityScore?: number | null;
  distanceKm?: number | null;
  hoursApart?: number | null;
  message: string;
  metadata?: Record<string, unknown>;
  createdAt: string;
}

export interface IncidentWorkOrderSummary {
  workOrderId?: string;
  authorityId?: string;
  authorityName?: string;
  slaEta?: string;
  status: string;
}

export interface IncidentLinkedGrievanceItem {
  id: number;
  grievanceId: string;
  ticketId: string;
  title?: string;
  description: string;
  category?: string;
  priority?: string;
  status: string;
  ward?: string;
  region?: string;
  latitude?: number | null;
  longitude?: number | null;
  assignedAuthorityId?: string;
  assignedAuthorityName?: string;
  isRoot: boolean;
  semanticScore?: number | null;
  distanceKm?: number | null;
  hoursApart?: number | null;
  geoMatchMode?: string;
  matchedFactors: string[];
  createdAt: string;
}

export interface RootIncidentDetail {
  rootIncidentId: string;
  numericId: number;
  rootGrievanceId: number;
  rootTicketId: string;
  status: string;
  linkedReportsCount: number;
  category?: string;
  ward?: string;
  latitude?: number | null;
  longitude?: number | null;
  createdAt: string;
  updatedAt: string;
  isRecurring?: boolean;
  recurrenceCount?: number;
  recurrenceReason?: string;
  workOrder: IncidentWorkOrderSummary;
  linkedGrievances: IncidentLinkedGrievanceItem[];
}

export type SlaRiskLevel = "LOW" | "MEDIUM" | "HIGH" | "BREACHED";
export type EscalationAlertType = "SLA_PRE_BREACH" | "PREDICTED_OVERRUN" | "CHRONIC_RECURRENCE";
export type EscalationSeverity = "CRITICAL" | "HIGH" | "MEDIUM";

export interface SlaAtRiskItem {
  grievanceDbId: number;
  grievanceId: string;
  rootIncidentId?: string;
  linkedReportsCount: number;
  title?: string;
  department: string;
  authorityId?: string;
  category?: string;
  ward?: string;
  status: string;
  priority?: string;
  slaHours: number;
  elapsedHours: number;
  elapsedPct: number;
  remainingHours: number;
  avgResolutionHours: number;
  p85ResolutionHours: number;
  historicalBreachRate: number;
  historicalSampleCount: number;
  usedDepartmentFallback: boolean;
  prophetSurgeFactor: number;
  predictedCompletionHours: number;
  predictedOverrunHours: number;
  riskLevel: SlaRiskLevel;
  isRecurring: boolean;
  recurrenceCount: number;
  recurrenceReason?: string;
  recommendedAction: string;
  activeAlertIds: number[];
  createdAt: string;
}

export interface EscalationAlertItem {
  id: number;
  grievanceDbId: number;
  grievanceId: string;
  rootIncidentId?: string;
  authorityId?: string;
  department: string;
  category?: string;
  ward?: string;
  alertType: EscalationAlertType;
  severity: EscalationSeverity;
  message: string;
  metadata?: Record<string, unknown>;
  createdAt: string;
  acknowledgedBy?: string;
  acknowledgedAt?: string;
}

export interface SlaEvaluateResult {
  scannedCount: number;
  breachedCount: number;
  highRiskCount: number;
  mediumRiskCount: number;
  lowRiskCount: number;
  recurringCount: number;
  alertsCreated: number;
  evaluatedAt: string;
}

export interface DepartmentBottleneckMetric {
  department: string;
  authorityId?: string;
  category: string;
  sampleCount: number;
  slaHours: number;
  avgResolutionHours: number;
  p85ResolutionHours: number;
  historicalBreachRate: number;
  openBacklog: number;
  prophet7dPredicted: number;
  prophetSurgeFactor: number;
  prophetSurgeFlag: boolean;
}

export interface RecurringWardSummary {
  ward: string;
  category: string;
  complaintCount30d: number;
  isChronic: boolean;
}

export interface SlaBottlenecksResponse {
  kpis: {
    atRiskCount: number;
    activeAlertsCount: number;
    chronicRecurringCount: number;
    topBottleneckDepartment?: string;
    topBottleneckBreachRate: number;
  };
  departmentCategoryMetrics: DepartmentBottleneckMetric[];
  topRecurringWards: RecurringWardSummary[];
}

export type NotificationChannel = "EMAIL" | "WHATSAPP";
export type ActionExecutionStatus = "SUCCESS" | "SIMULATED" | "FAILED";

export interface AgentActionLogItem {
  id: number;
  grievanceDbId?: number;
  grievanceId?: string;
  workOrderId?: string;
  toolName: string;
  argumentsJson: Record<string, unknown>;
  resultStatus: string;
  resultSummary: string;
  executionMs: number;
  actor: string;
  traceId?: string;
  createdAt: string;
}

export interface NotificationLogItem {
  id: number;
  grievanceDbId?: number;
  grievanceId?: string;
  recipient: string;
  recipientRole?: string;
  channel: NotificationChannel;
  deliveryStatus: string;
  subject?: string;
  messagePreview: string;
  executionMs: number;
  createdAt: string;
}

export interface WebhookDeliveryItem {
  id: number;
  grievanceDbId?: number;
  grievanceId?: string;
  eventType: string;
  targetUrl: string;
  payloadJson: Record<string, unknown>;
  status: string;
  httpStatusCode?: number | null;
  responsePreview?: string;
  executionMs: number;
  createdAt: string;
}

export interface ActionSummaryResponse {
  totalToolExecutions: number;
  totalNotifications: number;
  totalWebhooks: number;
  deliveredWebhooks: number;
  simulatedWebhooks: number;
  avgExecutionMs: number;
  webhookConfigured: boolean;
  webhookTargetPreview?: string;
  simulateNotifications: boolean;
  assigneeDirectoryCount: number;
  registeredTools: string[];
}

export interface TestWebhookResponse {
  delivery: WebhookDeliveryItem;
  actionLogId?: number;
  executionMs: number;
  message: string;
}

export interface SimulatedGrievance {
  id: string;
  grievanceId?: string;
  numericId: number;
  title: string;
  description: string;
  tier: GrievanceTier;
  tierLabel: string;
  category: string;
  priority: GrievancePriority;
  status: GrievanceStatus;
  assignedAuthorityId: string;
  assignedAuthorityName: string;
  assignedOfficerName?: string;
  assignedOfficerRole?: string;
  assignedRank: number;
  transferHistory: TransferRecord[];
  ward: string;
  landmark: string;
  pinCode: string;
  latitude: number;
  longitude: number;
  source: "Web Portal" | "Voice Dictation";
  language: "en" | "hi" | "mr";
  aiReasoning: string;
  confidence: number;
  actionPlan: string;
  workOrderId?: string;
  incidentWorkOrderId?: string;
  slaEta: string;
  createdAt: string;
  transferredAt?: string;
  slaDueAt?: string;
  resolvedAt?: string;
  checklist?: ChecklistItem[];
  solvedByLocalBody?: boolean;
  resolutionNote?: string;
  rootIncidentId?: string;
  rootIncidentNumericId?: number;
  incidentRootGrievanceId?: number;
  incidentMemberCount?: number;
  isGrouped?: boolean;
  linkedReportsCount?: number;
  matchMetadata?: MatchMetadata;
  duplicateScore?: number;
  duplicateFactors?: string[];
  events?: GrievanceEventItem[];
  groundTruthCaseId?: string;
  precedentCount?: number;
  precedentMatches?: {
    ticket_id?: string;
    category?: string;
    similarity?: number;
    resolution_note?: string;
  }[];
  autonomousActionsCount?: number;
  auditUrl?: string;
  langfuseTraceUrl?: string;
<<<<<<< Updated upstream
  categoryId?: string;
  departmentId?: string;
  policyVersionApplied?: number;
  missingFieldsJson?: PolicyFieldSchema[];
  invalidFieldsJson?: PolicyFieldSchema[];
  customFieldsJson?: Record<string, unknown>;
  slaDeadline?: string;
  taluka?: string;
  identityProtected?: boolean;
  humanReviewRequired?: boolean;
  evidenceMode?: string;
  escalationHours?: string;
  escalationLevel?: number;
  escalationTimerDueAt?: string;
  overdueFlagged?: boolean;
=======
  tasksTotal?: number;
  tasksCompleted?: number;
  requiredTasksTotal?: number;
  requiredTasksCompleted?: number;
  hasEscalatedTask?: boolean;
  escalationLevel?: number;
  ownerRole?: EscalationOwnerRole;
  currentOwnerName?: string;
  currentOwnerEmail?: string;
  originalCreatedAt?: string;
  currentSlaDeadline?: string;
  humanInterventionRequired?: boolean;
  reopenCount?: number;
>>>>>>> Stashed changes
}

export interface TriageEvaluationResult {
  tier: GrievanceTier;
  tierLabel: string;
  category: string;
  priority: GrievancePriority;
  status: GrievanceStatus;
  suggestedAuthorityId: string;
  aiReasoning: string;
  confidence: number;
  actionPlan: string;
  workOrderId?: string;
  slaEta: string;
  title: string;
  groundTruthCaseId?: string;
  policyVersion?: string;
}

export const STORAGE_KEYS = {
  grievances: "lokvani_grievances_cache_v3",
  authorities: "lokvani_authorities_cache_v3",
} as const;

export const STORE_EVENT = "lokvani_sim_updated";
const EMPTY_GRIEVANCES: SimulatedGrievance[] = [];

export function buildDefaultChecklist(category: string): ChecklistItem[] {
  const lower = category.toLowerCase();
  const verification =
    lower.includes("hospital") || lower.includes("health")
      ? "Verify ward/ICU telemetry & duty roster at facility"
      : lower.includes("fire") || lower.includes("grid")
      ? "Isolate hazard perimeter & verify substation/fire clearance"
      : "Verify exact ward GPS pin & field defect on site";
  const action =
    lower.includes("hospital") || lower.includes("health")
      ? "Deploy clinical rapid-response team & restock critical supply"
      : lower.includes("fire")
      ? "Dispatch emergency tender / safety crew & stabilize asset"
      : "Execute repair / restoration work order & capture log";

  return [
    { id: "chk-locate", label: verification, completed: false },
    { id: "chk-dispatch", label: "Assign field crew & confirm equipment readiness", completed: false },
    { id: "chk-execute", label: action, completed: false },
    { id: "chk-signoff", label: "Confirm civic resolution & notify complainant", completed: false },
  ];
}

export function getChecklistForGrievance(g: SimulatedGrievance): ChecklistItem[] {
  if (g.checklist && g.checklist.length > 0) return g.checklist;
  return buildDefaultChecklist(g.category);
}

export const DEFAULT_AUTHORITIES: AuthorityNode[] = [
  {
    id: "auth-district-collector",
    rank: 1,
    tierLevel: "DISTRICT",
    name: "District Collectorate Apex",
    department: "Apex Collectorate & Disaster Control",
    jurisdiction: "Entire District (All Tahsils & 24 Wards)",
    headTitle: "District Magistrate & Collector",
    contactEmail: "district.collector@nanded.gov.in",
    slaHours: 6,
    equipmentStatus: "EOC Command Desk Active • 24/7 Escalation Ready",
    isApex: true,
    active: true,
  },
  {
    id: "auth-tahsil-nanded",
    rank: 2,
    tierLevel: "TAHSIL",
    parentAuthorityId: "auth-district-collector",
    name: "Nanded Urban Tahsil Authority",
    department: "Sub-Divisional Magistracy & Town Coordination",
    jurisdiction: "Nanded Town Wards 01–24 & Tahsil Revenue Circle",
    headTitle: "Tahsildar & Town Nodal Officer",
    contactEmail: "tahsil.nanded@nanded.gov.in",
    slaHours: 12,
    equipmentStatus: "6 Local Bodies Linked • 3 Mobile Inspection Vans",
    isApex: false,
    active: true,
  },
  {
    id: "auth-health",
    rank: 3,
    tierLevel: "LOCAL_BODY",
    parentAuthorityId: "auth-tahsil-nanded",
    name: "District Civil Hospital Management",
    department: "Hospital Operations, ICU Oxygen & Clinical Safety",
    jurisdiction: "District Civil Hospital, Maternity Wing & PHCs",
    headTitle: "Medical Superintendent",
    contactEmail: "hospital.body@nanded.gov.in",
    slaHours: 4,
    equipmentStatus: "Oxygen Manifold Bank: 94% • 2 Standby Ambulances",
    isApex: false,
    active: true,
  },
  {
    id: "auth-fire",
    rank: 4,
    tierLevel: "LOCAL_BODY",
    parentAuthorityId: "auth-tahsil-nanded",
    name: "Fire Brigade & Emergency Rescue",
    department: "Fire Suppression, Gas Leaks & Structural Rescue",
    jurisdiction: "Nanded City Fire Stations & MIDC Corridors",
    headTitle: "Chief Fire Officer",
    contactEmail: "fire.body@nanded.gov.in",
    slaHours: 2,
    equipmentStatus: "4 Foam Tenders Active • Hazmat Unit On Standby",
    isApex: false,
    active: true,
  },
  {
    id: "auth-water",
    rank: 5,
    tierLevel: "LOCAL_BODY",
    parentAuthorityId: "auth-tahsil-nanded",
    name: "Water Supply & Drainage Board",
    department: "Potable Pipelines, Water Lab & Trunk Sewers",
    jurisdiction: "Zones A–D Water Filtration & Distribution Network",
    headTitle: "Executive Water Engineer",
    contactEmail: "water.body@nanded.gov.in",
    slaHours: 18,
    equipmentStatus: "3 Valve Maintenance Rigs • Mobile Potability Lab Ready",
    isApex: false,
    active: true,
  },
  {
    id: "auth-sanitation",
    rank: 6,
    tierLevel: "LOCAL_BODY",
    parentAuthorityId: "auth-tahsil-nanded",
    name: "Solid Waste & Sanitation Wing",
    department: "Compactor Fleets, Drain Desilting & Hygiene",
    jurisdiction: "All 24 Municipal Sanitation Beats",
    headTitle: "Chief Sanitary Inspector",
    contactEmail: "sanitation.body@nanded.gov.in",
    slaHours: 18,
    equipmentStatus: "18/20 Compactors Deployed • Ward D Desilting Active",
    isApex: false,
    active: true,
  },
  {
    id: "auth-pwd",
    rank: 7,
    tierLevel: "LOCAL_BODY",
    parentAuthorityId: "auth-tahsil-nanded",
    name: "PWD Roads & Bridges Division",
    department: "Road Patchwork, Flyovers, Footpaths & Culverts",
    jurisdiction: "Municipal Arterial Roads & Industrial Corridors",
    headTitle: "Superintending Engineer (PWD)",
    contactEmail: "pwd.body@nanded.gov.in",
    slaHours: 36,
    equipmentStatus: "2 Cold-Mix Paving Crews • 1 Structural Audit Van",
    isApex: false,
    active: true,
  },
  {
    id: "auth-msedcl",
    rank: 8,
    tierLevel: "LOCAL_BODY",
    parentAuthorityId: "auth-tahsil-nanded",
    name: "MSEDCL Electrical & Streetlight Grid",
    department: "11kV Transformers, Feeder Lines & LED Streetlights",
    jurisdiction: "Urban Electrical Sub-Divisions & Ring Road Poles",
    headTitle: "Divisional Electrical Engineer",
    contactEmail: "msedcl.body@nanded.gov.in",
    slaHours: 24,
    equipmentStatus: "2 Hydraulic Bucket Vans • Feeder Telemetry Online",
    isApex: false,
    active: true,
  },
];

export const DEMO_PRESETS: {
  id: string;
  label: string;
  badge: string;
  description: string;
  locationId: string;
  tierHint: GrievanceTier;
}[] = [
  {
    id: "preset-sensitive",
    label: "Test Sensitive Case",
    badge: "Type 1 · Rank #1",
    description:
      "Emergency at District Civil Hospital Maternity Wing: oxygen supply alarm failing and foul chemical contamination suspected in ward drinking water tap.",
    locationId: "loc-2",
    tierHint: "TYPE_1_SENSITIVE",
  },
  {
    id: "preset-automated",
    label: "Test AI Self-Automated Case",
    badge: "Type 2 · Auto-SLA",
    description:
      "Four streetlights along Shivaji Nagar railway flyover ramp are out for 3 days and garbage pickup missed our lane yesterday.",
    locationId: "loc-4",
    tierHint: "TYPE_2_AUTOMATED",
  },
  {
    id: "preset-invalid",
    label: "Test Invalid/Unconscious Case",
    badge: "Type 3 · Manual Review",
    description: "asdfghjkl 12345 testing hello mic accidental pocket press",
    locationId: "loc-1",
    tierHint: "TYPE_3_INVALID",
  },
];

function emitUpdate() {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(STORE_EVENT));
  }
}

let cachedGrievancesRaw: string | null = null;
let cachedGrievancesData: SimulatedGrievance[] = [];

let cachedAuthoritiesRaw: string | null = null;
let cachedAuthoritiesData: AuthorityNode[] = DEFAULT_AUTHORITIES;

export function subscribeSimulationStore(onStoreChange: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  window.addEventListener(STORE_EVENT, onStoreChange);
  window.addEventListener("storage", onStoreChange);
  return () => {
    window.removeEventListener(STORE_EVENT, onStoreChange);
    window.removeEventListener("storage", onStoreChange);
  };
}

export function getGrievancesSnapshot(): SimulatedGrievance[] {
  if (typeof window === "undefined") return EMPTY_GRIEVANCES;
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.grievances);
    if (!raw) {
      localStorage.setItem(STORAGE_KEYS.grievances, JSON.stringify([]));
      cachedGrievancesRaw = null;
      cachedGrievancesData = [];
      return EMPTY_GRIEVANCES;
    }
    if (raw === cachedGrievancesRaw) return cachedGrievancesData;
    const parsed = JSON.parse(raw) as SimulatedGrievance[];
    if (!Array.isArray(parsed)) return EMPTY_GRIEVANCES;
    cachedGrievancesRaw = raw;
    cachedGrievancesData = parsed;
    return cachedGrievancesData;
  } catch {
    return EMPTY_GRIEVANCES;
  }
}

export function getAuthoritiesSnapshot(): AuthorityNode[] {
  if (typeof window === "undefined") return DEFAULT_AUTHORITIES;
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.authorities);
    if (!raw) {
      localStorage.setItem(STORAGE_KEYS.authorities, JSON.stringify(DEFAULT_AUTHORITIES));
      cachedAuthoritiesRaw = null;
      cachedAuthoritiesData = DEFAULT_AUTHORITIES;
      return DEFAULT_AUTHORITIES;
    }
    if (raw === cachedAuthoritiesRaw) return cachedAuthoritiesData;
    const parsed = JSON.parse(raw) as AuthorityNode[];
    if (!Array.isArray(parsed) || parsed.length === 0) return DEFAULT_AUTHORITIES;
    cachedAuthoritiesRaw = raw;
    cachedAuthoritiesData = [...parsed].sort((a, b) => a.rank - b.rank);
    return cachedAuthoritiesData;
  } catch {
    return DEFAULT_AUTHORITIES;
  }
}

export function useGrievancesStore(): SimulatedGrievance[] {
  return useSyncExternalStore(
    subscribeSimulationStore,
    getGrievancesSnapshot,
    () => EMPTY_GRIEVANCES
  );
}

export function useAuthoritiesStore(): AuthorityNode[] {
  return useSyncExternalStore(
    subscribeSimulationStore,
    getAuthoritiesSnapshot,
    () => DEFAULT_AUTHORITIES
  );
}

export function saveAuthorities(list: AuthorityNode[]): AuthorityNode[] {
  const apex = list.find((a) => a.isApex) ?? DEFAULT_AUTHORITIES[0];
  const subordinates = list
    .filter((a) => a.id !== apex.id)
    .sort((a, b) => a.rank - b.rank)
    .map((item, idx) => ({
      ...item,
      rank: idx + 2,
      isApex: false,
      tierLevel: item.tierLevel ?? (idx === 0 ? "TAHSIL" : "LOCAL_BODY"),
    }));

  const normalized = [
    { ...apex, rank: 1, isApex: true, tierLevel: "DISTRICT" as const },
    ...subordinates,
  ];
  if (typeof window !== "undefined") {
    localStorage.setItem(STORAGE_KEYS.authorities, JSON.stringify(normalized));
    emitUpdate();
  }
  return normalized;
}

export function saveGrievances(list: SimulatedGrievance[]): SimulatedGrievance[] {
  if (typeof window !== "undefined") {
    localStorage.setItem(STORAGE_KEYS.grievances, JSON.stringify(list));
    emitUpdate();
  }
  return list;
}

export function formatCivicDate(iso?: string): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export type ObservabilityPolicyTier =
  | "TIER_1_SENSITIVE"
  | "TIER_2_ROUTINE"
  | "TIER_3_CLARIFICATION";

export type ObservabilityStatusBadge =
  | "SUCCESS"
  | "HUMAN_REVIEW"
  | "CLARIFICATION";

export type ObservabilityActor = "AI_SYSTEM" | "HUMAN_OFFICER";

export interface ObservabilityNodeSpan {
  node: string;
  durationMs: number;
  status: string;
  summary: string;
}

export interface PublicTraceItem {
  traceId: string;
  grievanceId: string;
  timestamp: string;
  nodePath: string[];
  nodeSpans: ObservabilityNodeSpan[];
  policyTier: ObservabilityPolicyTier;
  decision: string;
  statusBadge: ObservabilityStatusBadge;
  actor: ObservabilityActor;
  category?: string;
  ward?: string;
  totalLatencyMs: number;
  modelName: string;
  langfuseUrl?: string | null;
  isPublicTrace: boolean;
  redactedSummary: string;
}

export interface PublicTraceListResponse {
  traces: PublicTraceItem[];
  total: number;
  langfuseConfigured: boolean;
  publicTracesEnabled: boolean;
}

export interface ObservabilityStatsResponse {
  totalTraces: number;
  avgLatencyMs: number;
  successRatePct: number;
  byPolicyTier: Record<string, number>;
  byDecision: Record<string, number>;
  langfuseConfigured: boolean;
  publicTracesEnabled: boolean;
}

export interface BatchCsvRowResult {
  rowNumber: number;
  status: "PROCESSED" | "SKIPPED" | "FAILED";
  grievanceId?: string;
  traceId?: string;
  rootIncidentId?: string;
  isGrouped: boolean;
  category?: string;
  ward?: string;
  policyTier?: ObservabilityPolicyTier;
  decision?: string;
  workOrderId?: string;
  precedentCount: number;
  topPrecedentId?: string;
  topPrecedentSimilarity?: number;
  totalLatencyMs: number;
  langfuseUrl?: string | null;
  error?: string;
}

export interface BatchCsvUploadResponse {
  filename: string;
  totalRows: number;
  processedCount: number;
  failedCount: number;
  duplicateGroupedCount: number;
  tierCounts: Record<string, number>;
  slaAlertsCreated: number;
  totalBatchLatencyMs: number;
  results: BatchCsvRowResult[];
}

<<<<<<< Updated upstream
export interface PolicyFieldSchema {
  name: string;
  label: string;
  type: string;
  constraint?: string;
  validationError?: string;
  required: boolean;
  placeholder?: string;
}

export interface CategoryPolicyRuleItem {
  categoryId: string;
  categoryName: string;
  subcategory?: string;
  departmentId: string;
  departmentName?: string;
  defaultAssignee?: string;
  slaDays: number;
  sensitive: boolean;
  identityHiding: boolean;
  autoResolutionAllowed?: boolean;
  requiredFields: PolicyFieldSchema[];
  evidenceMode?: string;
  supervisorEscalationHours?: number;
  seniorEscalationHours?: number;
  escalationHours?: string;
  policyVersion: number;
  updatedAt?: string;
}

export interface ActivePolicyResponse {
  activeVersion: number;
  versionTag: string;
  appliedAt?: string;
  departmentsCount?: number;
  localRulesCount?: number;
  fieldsCount?: number;
  fields?: PolicyFieldSchema[];
  rules: CategoryPolicyRuleItem[];
}

export interface PolicyVersionHistoryItem {
  id: number;
  version: number;
  versionTag: string;
  status: "ACTIVE" | "SUPERSEDED" | "REJECTED";
  checksum: string;
  errorMessage?: string;
  migratedCasesCount: number;
  payloadJson: Record<string, unknown>;
  appliedAt: string;
}

export interface LivePolicyApplyResponse {
  status: "APPLIED" | "ALREADY_APPLIED";
  version: number;
  versionTag: string;
  migratedCasesCount: number;
  newDepartment?: string;
  newDepartmentId?: string;
  newSlaDays?: number;
  newRequiredFields: PolicyFieldSchema[];
  idempotentSkip: boolean;
  message: string;
}

export type VerificationVerdict =
  | "PLAUSIBLE_FOR_REVIEW"
  | "NEEDS_MORE_EVIDENCE"
  | "SUSPICIOUS_HOLD";

export type HumanVerificationDecision =
  | "PENDING"
  | "APPROVED"
  | "REJECTED_REQUEST_REUPLOAD";

export interface RepairVerificationItem {
  id: number;
  verificationId: string;
  grievanceId: number;
  ticketId: string;
  grievanceStatus: string;
  beforePhotoUrl?: string;
  afterPhotoUrl: string;
  beforeSha256?: string;
  afterSha256: string;
  beforePhash?: string;
  afterPhash: string;
  exifTimestamp?: string;
  exifLat?: number | null;
  exifLng?: number | null;
  distanceFromComplaintMeters?: number | null;
  verdict: VerificationVerdict;
  matchedSignals: string[];
  suspiciousSignals: string[];
  uncertainSignals: string[];
  visualChangeSummary: string;
  sceneConsistent?: boolean | null;
  humanDecision: HumanVerificationDecision;
  advisoryOnly: boolean;
  reviewerNote?: string;
  reviewedBy?: string;
  reviewedAt?: string;
  submittedBy?: string;
  langfuseTraceId?: string;
  langfuseTraceUrl?: string;
  createdAt: string;
}

export interface SnapshotActivationResponse {
  status: "APPLIED" | "ALREADY_APPLIED";
  version: number;
  versionTag: string;
  migratedCasesCount: number;
  departmentsCount: number;
  categoriesCount: number;
  localRulesCount: number;
  fieldsCount: number;
  idempotentSkip: boolean;
  langfuseTraceUrl?: string;
  message: string;
}

export interface C001VersionSnapshotPreview {
  versionTag: string;
  taluka: string;
  departmentId: string;
  departmentName: string;
  dutyOfficer: string;
  slaDays: number;
  sampleSubmittedOn: string;
  sampleDueDate: string;
  requiredFields: string[];
  evidenceMode: string;
  escalationHours: string;
  humanReviewRequired: boolean;
  identityProtected: boolean;
  mockWebhookId?: string;
}

export interface C001ComparisonResponse {
  activeVersionTag: string;
  taluka: string;
  categoryId: string;
  snapshots: C001VersionSnapshotPreview[];
}

export interface EscalationSweepResponse {
  checkedCount: number;
  advancedCount: number;
  overdueFlaggedCount: number;
}

=======
export type TaskStatus =
  | "READY"
  | "BLOCKED"
  | "IN_PROGRESS"
  | "COMPLETED"
  | "ESCALATED";

export interface BlockingTaskSummary {
  taskId: string;
  title: string;
  status: string;
}

export interface GrievanceTaskItem {
  taskId: string;
  grievanceDbId: number;
  grievanceId: string;
  title: string;
  description: string;
  ownerDepartmentId: string;
  ownerDepartmentName: string;
  deadline: string;
  status: TaskStatus;
  computedReadiness: TaskStatus;
  dependsOnTaskIds: string[];
  blockingTasks: BlockingTaskSummary[];
  isRequired: boolean;
  progressVersion: number;
  assignedSeniorOfficer?: string;
  latestProgressNote?: string;
  evidenceNote?: string;
  createdAt: string;
  updatedAt: string;
  completedAt?: string;
}

export interface TaskTransferHistoryItem {
  id: number;
  taskId: string;
  grievanceDbId: number;
  grievanceId: string;
  fromDepartmentId: string;
  fromDepartmentName: string;
  toDepartmentId: string;
  toDepartmentName: string;
  reason: string;
  progressVersionSnapshot: number;
  loopDetected: boolean;
  escalatedTo?: string;
  transferredAt: string;
}

export interface GrievanceTasksSummary {
  totalTasks: number;
  completedTasks: number;
  requiredTasks: number;
  requiredCompletedTasks: number;
  blockedTasks: number;
  readyTasks: number;
  inProgressTasks: number;
  escalatedTasks: number;
}

export interface DepartmentDirectoryOption {
  departmentId: string;
  departmentName: string;
  serviceScope?: string;
}

export interface LoopEscalationAlert {
  detected: boolean;
  taskId: string;
  escalatedTo: string;
  message: string;
  transferredAt: string;
}

export interface GrievanceTasksBundle {
  grievanceDbId: number;
  grievanceId: string;
  parentStatus: string;
  canCloseParent: boolean;
  blockingCloseReason?: string;
  summary: GrievanceTasksSummary;
  tasks: GrievanceTaskItem[];
  transferHistory: TaskTransferHistoryItem[];
  departments: DepartmentDirectoryOption[];
  loopEscalationAlert?: LoopEscalationAlert | null;
}

export interface TaskStatusUpdateResult {
  task: GrievanceTaskItem;
  unblockedTaskIds: string[];
  bundle: GrievanceTasksBundle;
}

export interface TaskTransferResult {
  loopDetected: boolean;
  transferStopped: boolean;
  escalatedTo?: string;
  message: string;
  task: GrievanceTaskItem;
  transferRecord: TaskTransferHistoryItem;
  bundle: GrievanceTasksBundle;
}

export type HotspotPatternType =
  | "RECURRING_HOTSPOT"
  | "SINGLE_INCIDENT_CLUSTER";

export type HotspotReviewStatus =
  | "PENDING_OFFICER_REVIEW"
  | "INSPECTION_APPROVED";

export interface CitedHotspotCase {
  grievanceId: string;
  grievanceDbId?: number;
  rootIncidentId?: string;
  category: string;
  submittedAt: string;
  resolvedAt?: string;
  locality: string;
  status: string;
  sourceOrigin: "live_grievance" | "mock_history";
}

export interface HotspotInspectionApproval {
  hotspotId: string;
  status: "INSPECTION_APPROVED";
  actor: string;
  approvedByEmail: string;
  inspectionPlan: string;
  notes?: string;
  auditEventId?: number;
  primaryGrievanceId?: number;
  approvedAt: string;
}

export interface HotspotAnalysisItem {
  hotspotId: string;
  locality: string;
  taluka?: string;
  latitude: number;
  longitude: number;
  categoriesInvolved: string[];
  categoryGroup: string;
  patternType: HotspotPatternType;
  distinctIncidentsCount: number;
  totalReportsCount: number;
  comparisonSummary: string;
  recurrenceSpanDays: number;
  postRepairRecurrences: number;
  minPostRepairGapDays?: number;
  maxPostRepairGapDays?: number;
  citedCases: CitedHotspotCase[];
  possibleRootCause: string;
  uncertaintyNote: string;
  recommendedPreventiveInspection: string;
  reviewStatus: HotspotReviewStatus;
  inspectionApproval?: HotspotInspectionApproval | null;
}

export interface HotspotAnalysisSummary {
  recurringHotspotsCount: number;
  singleIncidentClustersCount: number;
  totalCitedCases: number;
  inspectionsApprovedCount: number;
  minGapDays: number;
  clusterWindowHours: number;
  clusterRadiusKm: number;
}

export interface HotspotAnalysisBundle {
  generatedAt: string;
  summary: HotspotAnalysisSummary;
  recurringHotspots: HotspotAnalysisItem[];
  singleIncidentClusters: HotspotAnalysisItem[];
}

export interface ScheduleInspectionResult {
  hotspotId: string;
  alreadyApproved: boolean;
  eventType: "INSPECTION_APPROVED";
  actor: string;
  message: string;
  approval: HotspotInspectionApproval;
  hotspot: HotspotAnalysisItem;
}

export interface SeedHotspotDemoResult {
  seededPatternA: boolean;
  seededPatternB: boolean;
  createdGrievanceIds: string[];
  message: string;
  analysis: HotspotAnalysisBundle;
}

export type EscalationOwnerRole =
  | "DUTY_OFFICER"
  | "SUPERVISOR"
  | "SENIOR_OFFICER";

export type EscalationTriggerType =
  | "CITIZEN_DISPUTE"
  | "SLA_MISSED"
  | "SENIOR_SLA_MISSED";

export interface EscalationHistoryItem {
  id: number;
  grievanceDbId: number;
  grievanceId: string;
  triggerKey: string;
  triggerType: EscalationTriggerType;
  fromLevel: number;
  toLevel: number;
  fromOwner: string;
  toOwner: string;
  previousDeadline?: string;
  newDeadline?: string;
  reason: string;
  notificationStatus: string;
  triggeredAt: string;
}

export interface EscalationNotificationItem {
  id: number;
  recipient: string;
  recipientRole?: string;
  channel: string;
  deliveryStatus: string;
  subject?: string;
  messagePreview: string;
  createdAt: string;
}

export interface DisputeResolutionResult {
  alreadyProcessed: boolean;
  triggerKey: string;
  message: string;
  grievanceDbId: number;
  grievanceId: string;
  status: string;
  escalationLevel: number;
  ownerRole: EscalationOwnerRole;
  currentOwnerName?: string;
  currentOwnerEmail?: string;
  originalCreatedAt: string;
  currentSlaDeadline?: string;
  humanInterventionRequired: boolean;
  reopenCount: number;
  escalationEvent: EscalationHistoryItem;
  langfuseTraceUrl?: string | null;
}

export interface SlaEscalationTriggeredItem {
  grievanceDbId: number;
  grievanceId: string;
  triggerKey: string;
  triggerType: EscalationTriggerType;
  fromLevel: number;
  toLevel: number;
  fromOwner: string;
  toOwner: string;
  previousDeadline?: string;
  newDeadline?: string;
  newStatus: string;
  humanInterventionRequired: boolean;
  notificationStatus: string;
  reason: string;
  triggeredAt: string;
}

export interface EvaluateSlaEscalationsResult {
  evaluatedAt: string;
  simulatedNow: string;
  scannedCount: number;
  escalatedCount: number;
  skippedDuplicateCount: number;
  humanInterventionCount: number;
  escalations: SlaEscalationTriggeredItem[];
  langfuseTraceUrl?: string | null;
}

export interface UnifiedTimelineNode {
  nodeId: string;
  nodeType:
    | "SUBMISSION"
    | "EVIDENCE"
    | "ESCALATION"
    | "NOTIFICATION"
    | "HUMAN_INTERVENTION"
    | "AUDIT_EVENT";
  title: string;
  subtitle?: string;
  description: string;
  actor: string;
  timestamp: string;
  level?: number;
  ownerLabel?: string;
  previousDeadline?: string;
  newDeadline?: string;
  notificationStatus?: string;
  triggerKey?: string;
  badgeTone: "neutral" | "info" | "warning" | "danger" | "success";
}

export interface UnifiedGrievanceTimeline {
  grievanceDbId: number;
  grievanceId: string;
  title: string;
  description: string;
  category?: string;
  ward?: string;
  status: string;
  escalationLevel: number;
  ownerRole: EscalationOwnerRole;
  currentOwnerName?: string;
  currentOwnerEmail?: string;
  originalCreatedAt: string;
  originalAgeHours: number;
  currentSlaDeadline?: string;
  humanInterventionRequired: boolean;
  reopenCount: number;
  workOrderId?: string;
  resolutionNote?: string;
  solution?: string;
  actionPlan?: string;
  checklist: ChecklistItem[];
  escalationHistory: EscalationHistoryItem[];
  notifications: EscalationNotificationItem[];
  timelineItems: UnifiedTimelineNode[];
}


>>>>>>> Stashed changes
