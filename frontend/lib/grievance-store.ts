"use client";

import { useSyncExternalStore } from "react";

export type GrievanceTier =
  | "TYPE_1_SENSITIVE"
  | "TYPE_2_AUTOMATED"
  | "TYPE_3_INVALID";

export type GrievanceStatus =
  | "Escalated to Rank #1"
  | "Transferred"
  | "AI Auto-Dispatched"
  | "In Progress"
  | "Resolved"
  | "Filtered / Archived";

export type GrievancePriority = "Critical" | "High" | "Medium" | "Low" | "None";

export type AuthorityTierLevel = "DISTRICT" | "TAHSIL" | "LOCAL_BODY";

export interface ChecklistItem {
  id: string;
  label: string;
  completed: boolean;
  completedAt?: string;
}

export interface LocationPreset {
  id: string;
  ward: string;
  landmark: string;
  pinCode: string;
  latitude: number;
  longitude: number;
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

export interface SimulatedGrievance {
  id: string;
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
  slaEta: string;
  createdAt: string;
  transferredAt?: string;
  slaDueAt?: string;
  resolvedAt?: string;
  checklist?: ChecklistItem[];
  solvedByLocalBody?: boolean;
  resolutionNote?: string;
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
}

export const STORAGE_KEYS = {
  grievances: "samadhan_sim_grievances_v2",
  authorities: "samadhan_sim_authorities_v2",
} as const;

export const STORE_EVENT = "samadhan_sim_updated";

export const DISTRICT_LOCATIONS: LocationPreset[] = [
  {
    id: "loc-1",
    ward: "Ward 14 — Vazirabad Central",
    landmark: "Near Vazirabad Main Chowk & Civic Dispensary",
    pinCode: "431601",
    latitude: 19.1626,
    longitude: 77.3197,
  },
  {
    id: "loc-2",
    ward: "Ward 07 — Civil Hospital Road",
    landmark: "Opposite District Civil Hospital Emergency Gate",
    pinCode: "431601",
    latitude: 19.1558,
    longitude: 77.3104,
  },
  {
    id: "loc-3",
    ward: "Ward 19 — MIDC Industrial Zone",
    landmark: "Phase II Water Filtration Plant & Transformer Yard",
    pinCode: "431606",
    latitude: 19.1812,
    longitude: 77.2845,
  },
  {
    id: "loc-4",
    ward: "Ward 03 — Shivaji Nagar",
    landmark: "Railway Overbridge & Station Approach Road",
    pinCode: "431602",
    latitude: 19.1694,
    longitude: 77.3052,
  },
  {
    id: "loc-5",
    ward: "Ward 22 — Taroda Naka",
    landmark: "Sub-Station Chowk & Ring Road Junction",
    pinCode: "431605",
    latitude: 19.1765,
    longitude: 77.3318,
  },
  {
    id: "loc-6",
    ward: "Ward 11 — Itwara Old Market",
    landmark: "Old Vegetable Mandi & Heritage Drain Channel",
    pinCode: "431604",
    latitude: 19.1492,
    longitude: 77.3261,
  },
];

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

export const SEED_GRIEVANCES: SimulatedGrievance[] = [
  {
    id: "GRV-2408",
    numericId: 2408,
    title: "ICU oxygen manifold pressure drop & staff shortage in Maternity Wing",
    description:
      "Urgent medical negligence reported at District Civil Hospital Maternity Wing: backup oxygen pressure alarm has been ringing for 40 minutes with no duty doctor present.",
    tier: "TYPE_1_SENSITIVE",
    tierLabel: "Type 1 · Sensitive Escalation",
    category: "Hospital Negligence & Health",
    priority: "Critical",
    status: "Escalated to Rank #1",
    assignedAuthorityId: "auth-district-collector",
    assignedAuthorityName: "District Collectorate Apex",
    assignedRank: 1,
    transferHistory: [],
    ward: "Ward 07 — Civil Hospital Road",
    landmark: "Opposite District Civil Hospital Emergency Gate",
    pinCode: "431601",
    latitude: 19.1558,
    longitude: 77.3104,
    source: "Voice Dictation",
    language: "en",
    aiReasoning:
      "Detected life-safety medical terms ('oxygen pressure alarm', 'no duty doctor', 'Maternity Wing'). Escalated immediately to Rank #1 District Collectorate for evaluation and routing to Tahsil or District Civil Hospital Management.",
    confidence: 98.4,
    actionPlan:
      "1. Verify emergency manifold backup cylinder bank immediately.\n2. Collector office oversight notice + Medical Superintendent deployment.\n3. Route via Tahsil or directly to Hospital Management body with 4h SLA.",
    slaEta: "4h Mandatory Evaluation",
    createdAt: new Date(Date.now() - 28 * 60 * 1000).toISOString(),
    slaDueAt: new Date(Date.now() + 3.5 * 3600 * 1000).toISOString(),
    checklist: buildDefaultChecklist("Hospital Negligence & Health"),
    solvedByLocalBody: false,
  },
  {
    id: "GRV-2407",
    numericId: 2407,
    title: "Foul chemical contamination in municipal drinking water tap",
    description:
      "Drinking water supply in Ward 14 lane 3 smells strongly of industrial solvent and turned yellowish since 6 AM; two children reported vomiting.",
    tier: "TYPE_1_SENSITIVE",
    tierLabel: "Type 1 · Sensitive Escalation",
    category: "Water Contamination Emergency",
    priority: "Critical",
    status: "Transferred",
    assignedAuthorityId: "auth-tahsil-nanded",
    assignedAuthorityName: "Nanded Urban Tahsil Authority",
    assignedRank: 2,
    transferHistory: [
      {
        from: "District Collectorate Apex (Rank #1)",
        to: "Nanded Urban Tahsil Authority (Rank #2)",
        note: "Collectorate forwarded Ward 14 cluster to Nanded Tahsil to coordinate Water Board valve isolation & Hospital lab dispatch.",
        at: new Date(Date.now() - 42 * 60 * 1000).toISOString(),
      },
    ],
    ward: "Ward 14 — Vazirabad Central",
    landmark: "Near Vazirabad Main Chowk & Civic Dispensary",
    pinCode: "431601",
    latitude: 19.1626,
    longitude: 77.3197,
    source: "Web Portal",
    language: "en",
    aiReasoning:
      "Detected public health hazard ('chemical contamination', 'drinking water', 'children vomiting'). Assigned to Tahsil Town Authority for multi-body town dispatch.",
    confidence: 97.1,
    actionPlan:
      "1. Tahsil inspection team to seal Sector 14B feeder valve.\n2. Transfer leaf execution to Water Supply & Drainage Board or Civil Hospital.",
    slaEta: "6h Tahsil Transfer SLA",
    createdAt: new Date(Date.now() - 85 * 60 * 1000).toISOString(),
    transferredAt: new Date(Date.now() - 42 * 60 * 1000).toISOString(),
    slaDueAt: new Date(Date.now() + 5 * 3600 * 1000).toISOString(),
    checklist: [
      { id: "chk-locate", label: "Verify exact ward GPS pin & field defect on site", completed: true, completedAt: new Date(Date.now() - 35 * 60 * 1000).toISOString() },
      { id: "chk-dispatch", label: "Assign field crew & confirm equipment readiness", completed: false },
      { id: "chk-execute", label: "Execute repair / restoration work order & capture log", completed: false },
      { id: "chk-signoff", label: "Confirm civic resolution & notify complainant", completed: false },
    ],
    solvedByLocalBody: false,
  },
  {
    id: "GRV-2406",
    numericId: 2406,
    title: "ICU backup generator transfer switch fault in Trauma Block",
    description:
      "Secondary hospital wing experienced 9-second ATS switchover delay during grid fluctuation, risking ventilator UPS loads.",
    tier: "TYPE_1_SENSITIVE",
    tierLabel: "Type 1 · Sensitive Escalation",
    category: "Hospital Negligence & Health",
    priority: "High",
    status: "In Progress",
    assignedAuthorityId: "auth-health",
    assignedAuthorityName: "District Civil Hospital Management",
    assignedRank: 3,
    transferHistory: [
      {
        from: "Nanded Urban Tahsil Authority (Rank #2)",
        to: "District Civil Hospital Management (Rank #3)",
        note: "Assigned directly to Hospital biomedical & facility engineering cell for immediate checklist clearance.",
        at: new Date(Date.now() - 90 * 60 * 1000).toISOString(),
      },
    ],
    ward: "Ward 07 — Civil Hospital Road",
    landmark: "Trauma Care Block B, Civil Hospital Campus",
    pinCode: "431601",
    latitude: 19.1564,
    longitude: 77.3112,
    source: "Web Portal",
    language: "en",
    aiReasoning:
      "Critical clinical infrastructure fault assigned directly to Hospital Management body with live checklist verification.",
    confidence: 96.2,
    actionPlan:
      "1. Switch Trauma Block onto dedicated redundant inverter bank.\n2. Replace ATS relay contactor & log load-test verification.",
    slaEta: "4h Hospital SLA",
    createdAt: new Date(Date.now() - 140 * 60 * 1000).toISOString(),
    transferredAt: new Date(Date.now() - 90 * 60 * 1000).toISOString(),
    slaDueAt: new Date(Date.now() + 2 * 3600 * 1000).toISOString(),
    checklist: [
      { id: "chk-locate", label: "Verify ward/ICU telemetry & duty roster at facility", completed: true, completedAt: new Date(Date.now() - 75 * 60 * 1000).toISOString() },
      { id: "chk-dispatch", label: "Assign field crew & confirm equipment readiness", completed: true, completedAt: new Date(Date.now() - 60 * 60 * 1000).toISOString() },
      { id: "chk-execute", label: "Deploy clinical rapid-response team & restock critical supply", completed: false },
      { id: "chk-signoff", label: "Confirm civic resolution & notify complainant", completed: false },
    ],
    solvedByLocalBody: false,
  },
  {
    id: "GRV-2405",
    numericId: 2405,
    title: "High-tension transformer sparking above market stalls",
    description:
      "Oil leaking and loud arcing sparks coming from 11kV pole transformer right above cloth shops in Itwara Old Market. High fire hazard risk.",
    tier: "TYPE_1_SENSITIVE",
    tierLabel: "Type 1 · Sensitive Escalation",
    category: "Fire & Grid Hazard",
    priority: "Critical",
    status: "Transferred",
    assignedAuthorityId: "auth-fire",
    assignedAuthorityName: "Fire Brigade & Emergency Rescue",
    assignedRank: 4,
    transferHistory: [
      {
        from: "District Collectorate Apex (Rank #1)",
        to: "Fire Brigade & Emergency Rescue (Rank #4)",
        note: "Collectorate approved immediate perimeter cordon & foam fire tender standby.",
        at: new Date(Date.now() - 95 * 60 * 1000).toISOString(),
      },
    ],
    ward: "Ward 11 — Itwara Old Market",
    landmark: "Old Vegetable Mandi & Heritage Drain Channel",
    pinCode: "431604",
    latitude: 19.1492,
    longitude: 77.3261,
    source: "Web Portal",
    language: "hi",
    aiReasoning:
      "High-voltage fire hazard inside dense commercial market detected. Initially escalated to Rank #1, then transferred to Fire Brigade & Emergency Rescue.",
    confidence: 95.6,
    actionPlan:
      "1. Position foam fire tender & clear adjacent market lane.\n2. Isolate 11kV feeder remotely via MSEDCL substation.",
    slaEta: "2h Rapid Response",
    createdAt: new Date(Date.now() - 120 * 60 * 1000).toISOString(),
    transferredAt: new Date(Date.now() - 95 * 60 * 1000).toISOString(),
    slaDueAt: new Date(Date.now() + 90 * 60 * 1000).toISOString(),
    checklist: buildDefaultChecklist("Fire & Grid Hazard"),
    solvedByLocalBody: false,
  },
  {
    id: "GRV-2404",
    numericId: 2404,
    title: "Six LED streetlights out along Shivaji Nagar flyover approach",
    description:
      "Six consecutive LED streetlights on the eastbound ramp of Shivaji Nagar railway flyover have been dark for 3 nights.",
    tier: "TYPE_2_AUTOMATED",
    tierLabel: "Type 2 · AI Self-Automated",
    category: "Streetlights & Grid Maintenance",
    priority: "Medium",
    status: "AI Auto-Dispatched",
    assignedAuthorityId: "auth-msedcl",
    assignedAuthorityName: "MSEDCL Electrical & Streetlight Grid",
    assignedRank: 8,
    transferHistory: [],
    ward: "Ward 03 — Shivaji Nagar",
    landmark: "Railway Overbridge & Station Approach Road",
    pinCode: "431602",
    latitude: 19.1694,
    longitude: 77.3052,
    source: "Web Portal",
    language: "en",
    aiReasoning:
      "Routine municipal lighting fault. AI agent generated automated work order WO-8842 and dispatched directly to MSEDCL Electrical & Streetlight Grid.",
    confidence: 94.8,
    actionPlan:
      "Auto Work Order WO-8842: Inspect timer relay box #FB-19 and replace faulty LED drivers within 24h.",
    workOrderId: "WO-8842",
    slaEta: "24h Automated SLA",
    createdAt: new Date(Date.now() - 4 * 3600 * 1000).toISOString(),
    slaDueAt: new Date(Date.now() + 20 * 3600 * 1000).toISOString(),
    checklist: buildDefaultChecklist("Streetlights & Grid Maintenance"),
    solvedByLocalBody: false,
  },
  {
    id: "GRV-2403",
    numericId: 2403,
    title: "Door-to-door garbage collection van missed Taroda Naka Lane 4",
    description:
      "Solid waste collection vehicle has skipped Lane 4 near Sub-Station Chowk for the past two days, causing overflowing bins.",
    tier: "TYPE_2_AUTOMATED",
    tierLabel: "Type 2 · AI Self-Automated",
    category: "Sanitation & Solid Waste",
    priority: "Medium",
    status: "In Progress",
    assignedAuthorityId: "auth-sanitation",
    assignedAuthorityName: "Solid Waste & Sanitation Wing",
    assignedRank: 6,
    transferHistory: [],
    ward: "Ward 22 — Taroda Naka",
    landmark: "Sub-Station Chowk & Ring Road Junction",
    pinCode: "431605",
    latitude: 19.1765,
    longitude: 77.3318,
    source: "Voice Dictation",
    language: "mr",
    aiReasoning:
      "Moderate sanitation scheduling issue. AI agent auto-created route correction ticket WO-8839 and assigned Solid Waste & Sanitation Wing.",
    confidence: 93.2,
    actionPlan:
      "Auto Work Order WO-8839: Re-route Zone D compactor #MH26-G-402 to cover Taroda Naka Lane 4.",
    workOrderId: "WO-8839",
    slaEta: "18h Route Dispatch",
    createdAt: new Date(Date.now() - 7 * 3600 * 1000).toISOString(),
    slaDueAt: new Date(Date.now() + 11 * 3600 * 1000).toISOString(),
    checklist: buildDefaultChecklist("Sanitation & Solid Waste"),
    solvedByLocalBody: false,
  },
  {
    id: "GRV-2402",
    numericId: 2402,
    title: "Pothole cluster near MIDC Phase II gate slowing delivery trucks",
    description:
      "Heavy monsoon wear caused deep potholes outside MIDC Phase II main gate creating traffic slowdown during morning shift.",
    tier: "TYPE_2_AUTOMATED",
    tierLabel: "Type 2 · AI Self-Automated",
    category: "Roads & Civil Patchwork",
    priority: "Low",
    status: "Resolved",
    assignedAuthorityId: "auth-pwd",
    assignedAuthorityName: "PWD Roads & Bridges Division",
    assignedRank: 7,
    transferHistory: [],
    ward: "Ward 19 — MIDC Industrial Zone",
    landmark: "Phase II Water Filtration Plant & Transformer Yard",
    pinCode: "431606",
    latitude: 19.1812,
    longitude: 77.2845,
    source: "Web Portal",
    language: "en",
    aiReasoning:
      "Standard road patchwork request handled autonomously via PWD cold-mix crew queue.",
    confidence: 92.5,
    actionPlan: "Auto Work Order WO-8810: Cold-mix bituminous patchwork completed and verified.",
    workOrderId: "WO-8810",
    slaEta: "Completed in 36h",
    createdAt: new Date(Date.now() - 38 * 3600 * 1000).toISOString(),
    slaDueAt: new Date(Date.now() - 2 * 3600 * 1000).toISOString(),
    resolvedAt: new Date(Date.now() - 4 * 3600 * 1000).toISOString(),
    checklist: buildDefaultChecklist("Roads & Civil Patchwork").map((c) => ({
      ...c,
      completed: true,
      completedAt: new Date(Date.now() - 4 * 3600 * 1000).toISOString(),
    })),
    solvedByLocalBody: true,
    resolutionNote: "Cold-mix resurfacing verified by PWD Junior Engineer & roller compacted.",
  },
  {
    id: "GRV-2400",
    numericId: 2400,
    title: "Burst 6-inch main pipeline flooding Vazirabad Lane 2",
    description:
      "Pressurized drinking water valve joint split near Vazirabad Dispensary causing low pressure across Sector B and ankle-deep waterlogging.",
    tier: "TYPE_2_AUTOMATED",
    tierLabel: "Type 2 · AI Self-Automated",
    category: "Water Supply & Drainage",
    priority: "High",
    status: "AI Auto-Dispatched",
    assignedAuthorityId: "auth-water",
    assignedAuthorityName: "Water Supply & Drainage Board",
    assignedRank: 5,
    transferHistory: [
      {
        from: "Nanded Urban Tahsil Authority (Rank #2)",
        to: "Water Supply & Drainage Board (Rank #5)",
        note: "Assigned to Zone A pipe fitting crew with pressure clamp kit.",
        at: new Date(Date.now() - 190 * 60 * 1000).toISOString(),
      },
    ],
    ward: "Ward 14 — Vazirabad Central",
    landmark: "Near Vazirabad Main Chowk & Civic Dispensary",
    pinCode: "431601",
    latitude: 19.1631,
    longitude: 77.3204,
    source: "Web Portal",
    language: "en",
    aiReasoning:
      "Municipal pipeline rupture routed to Water Supply & Drainage Board for valve repair.",
    confidence: 95.2,
    actionPlan: "Isolate Zone A sluice valve, fit collar clamp, and restore supply within 12h.",
    workOrderId: "WO-8835",
    slaEta: "18h Water Board SLA",
    createdAt: new Date(Date.now() - 5 * 3600 * 1000).toISOString(),
    transferredAt: new Date(Date.now() - 190 * 60 * 1000).toISOString(),
    slaDueAt: new Date(Date.now() + 13 * 3600 * 1000).toISOString(),
    checklist: buildDefaultChecklist("Water Supply & Drainage"),
    solvedByLocalBody: false,
  },
  {
    id: "GRV-2401",
    numericId: 2401,
    title: "Filtered accidental input: 'asdf 1234 hello test check'",
    description: "asdf 1234 hello test check mic checking",
    tier: "TYPE_3_INVALID",
    tierLabel: "Type 3 · Filtered / No-Action",
    category: "Unconscious / Non-Actionable",
    priority: "None",
    status: "Filtered / Archived",
    assignedAuthorityId: "none",
    assignedAuthorityName: "AI Noise Filter (Archived)",
    assignedRank: 0,
    transferHistory: [],
    ward: "Ward 14 — Vazirabad Central",
    landmark: "Near Vazirabad Main Chowk & Civic Dispensary",
    pinCode: "431601",
    latitude: 19.1626,
    longitude: 77.3197,
    source: "Voice Dictation",
    language: "en",
    aiReasoning:
      "Input lacks an identifiable civic issue, location defect, or actionable request ('test check', 'asdf 1234'). Filtered cleanly before entering any authority queue.",
    confidence: 99.1,
    actionPlan: "No administrative action required. Archived automatically.",
    slaEta: "No Action Needed",
    createdAt: new Date(Date.now() - 12 * 3600 * 1000).toISOString(),
    slaDueAt: new Date(Date.now() - 12 * 3600 * 1000).toISOString(),
    checklist: [],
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
    badge: "Type 3 · Filtered",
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
let cachedGrievancesData: SimulatedGrievance[] = SEED_GRIEVANCES;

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
  if (typeof window === "undefined") return SEED_GRIEVANCES;
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.grievances);
    if (!raw) {
      localStorage.setItem(STORAGE_KEYS.grievances, JSON.stringify(SEED_GRIEVANCES));
      cachedGrievancesRaw = null;
      cachedGrievancesData = SEED_GRIEVANCES;
      return SEED_GRIEVANCES;
    }
    if (raw === cachedGrievancesRaw) return cachedGrievancesData;
    const parsed = JSON.parse(raw) as SimulatedGrievance[];
    if (!Array.isArray(parsed)) return SEED_GRIEVANCES;
    cachedGrievancesRaw = raw;
    cachedGrievancesData = parsed;
    return cachedGrievancesData;
  } catch {
    return SEED_GRIEVANCES;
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
    () => SEED_GRIEVANCES
  );
}

export function useAuthoritiesStore(): AuthorityNode[] {
  return useSyncExternalStore(
    subscribeSimulationStore,
    getAuthoritiesSnapshot,
    () => DEFAULT_AUTHORITIES
  );
}

export function loadAuthorities(): AuthorityNode[] {
  if (typeof window === "undefined") return DEFAULT_AUTHORITIES;
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.authorities);
    if (!raw) {
      localStorage.setItem(STORAGE_KEYS.authorities, JSON.stringify(DEFAULT_AUTHORITIES));
      return DEFAULT_AUTHORITIES;
    }
    const parsed = JSON.parse(raw) as AuthorityNode[];
    if (!Array.isArray(parsed) || parsed.length === 0) return DEFAULT_AUTHORITIES;
    return [...parsed].sort((a, b) => a.rank - b.rank);
  } catch {
    return DEFAULT_AUTHORITIES;
  }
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

export function loadGrievances(): SimulatedGrievance[] {
  if (typeof window === "undefined") return SEED_GRIEVANCES;
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.grievances);
    if (!raw) {
      localStorage.setItem(STORAGE_KEYS.grievances, JSON.stringify(SEED_GRIEVANCES));
      return SEED_GRIEVANCES;
    }
    const parsed = JSON.parse(raw) as SimulatedGrievance[];
    if (!Array.isArray(parsed)) return SEED_GRIEVANCES;
    return parsed;
  } catch {
    return SEED_GRIEVANCES;
  }
}

export function saveGrievances(list: SimulatedGrievance[]): SimulatedGrievance[] {
  if (typeof window !== "undefined") {
    localStorage.setItem(STORAGE_KEYS.grievances, JSON.stringify(list));
    emitUpdate();
  }
  return list;
}

export function resetSimulationStore(): {
  grievances: SimulatedGrievance[];
  authorities: AuthorityNode[];
} {
  if (typeof window !== "undefined") {
    localStorage.setItem(STORAGE_KEYS.grievances, JSON.stringify(SEED_GRIEVANCES));
    localStorage.setItem(STORAGE_KEYS.authorities, JSON.stringify(DEFAULT_AUTHORITIES));
    emitUpdate();
  }
  return { grievances: SEED_GRIEVANCES, authorities: DEFAULT_AUTHORITIES };
}

export function classifyCitizenGrievance(
  rawText: string,
  authorities: AuthorityNode[]
): TriageEvaluationResult {
  const text = rawText.trim();
  const lower = text.toLowerCase();

  // Type 3: Invalid / accidental / non-actionable check
  const invalidKeywords = [
    "asdf",
    "qwerty",
    "testing",
    "test check",
    "pocket press",
    "accidental",
    "mic check",
    "hello world",
    "12345",
    "nothing",
    "spam",
    "lol",
    "haha",
  ];
  const lettersOnly = lower.replace(/[^a-z\u0900-\u097f]/g, "");
  const isGibberish =
    text.length < 12 ||
    lettersOnly.length < 8 ||
    invalidKeywords.some((kw) => lower.includes(kw)) ||
    /^(.)\1{4,}$/.test(lettersOnly);

  if (isGibberish) {
    return {
      tier: "TYPE_3_INVALID",
      tierLabel: "Type 3 · Filtered / No-Action",
      category: "Unconscious / Invalid Submission",
      priority: "None",
      status: "Filtered / Archived",
      suggestedAuthorityId: "none",
      aiReasoning:
        "AI Triage detected incomplete, accidental, or test phrasing without an actionable municipal defect. Filtered cleanly so District Authority bandwidth stays focused.",
      confidence: 98.7,
      actionPlan:
        "No field dispatch created. Resident can edit and resubmit if an actual issue occurred.",
      slaEta: "No Action Required",
      title: `Filtered notice: "${text.slice(0, 48)}${text.length > 48 ? "…" : ""}"`,
    };
  }

  // Type 1: High-sensitivity / Critical civic risk -> Rank #1 District Authority
  const sensitiveKeywords = [
    "hospital",
    "negligence",
    "oxygen",
    "icu",
    "patient",
    "contamination",
    "toxic",
    "chemical",
    "poison",
    "fire",
    "explosion",
    "gas leak",
    "collapse",
    "live wire",
    "electrocution",
    "sparking",
    "sewage in drinking",
    "vomiting",
    "bribe",
    "corruption",
    "emergency",
    "unsafe",
    "bridge crack",
    "flooded",
  ];

  const isSensitive = sensitiveKeywords.some((kw) => lower.includes(kw));
  const apex = authorities.find((a) => a.isApex) ?? authorities[0];

  if (isSensitive) {
    let category = "Critical Civic Escalation";
    if (lower.includes("hospital") || lower.includes("oxygen") || lower.includes("patient") || lower.includes("icu")) {
      category = "Hospital Negligence & Health";
    } else if (lower.includes("fire") || lower.includes("spark") || lower.includes("gas") || lower.includes("wire")) {
      category = "Fire & Electrical Hazard";
    } else if (lower.includes("water") || lower.includes("contamin") || lower.includes("chemical") || lower.includes("toxic")) {
      category = "Water Contamination Emergency";
    } else if (lower.includes("collapse") || lower.includes("crack")) {
      category = "Structural Safety Hazard";
    }

    return {
      tier: "TYPE_1_SENSITIVE",
      tierLabel: "Type 1 · Sensitive Escalation",
      category,
      priority: "Critical",
      status: "Escalated to Rank #1",
      suggestedAuthorityId: apex.id,
      aiReasoning:
        "Critical health, public safety, or institutional risk signals detected. Escalated to Rank #1 District Authority for mandatory evaluation & subordinate transfer.",
      confidence: 97.4,
      actionPlan:
        "1. Mandatory District Collectorate evaluation logged immediately.\n2. Dispatch emergency inspection officer & verify site coordinates.\n3. Ready for 1-click Collector transfer to subordinate directorate.",
      slaEta: `${apex.slaHours}h Mandatory Evaluation`,
      title: text.length > 74 ? `${text.slice(0, 74).trim()}…` : text,
    };
  }

  // Type 2: Moderate / Routine actionable -> AI Self-Automated Resolution
  let category = "Municipal Civic Maintenance";
  let targetAuthority =
    authorities.find((a) => !a.isApex && a.id === "auth-pwd") ??
    authorities.find((a) => !a.isApex) ??
    apex;

  if (
    lower.includes("garbage") ||
    lower.includes("waste") ||
    lower.includes("sanitation") ||
    lower.includes("toilet") ||
    lower.includes("trash")
  ) {
    category = "Sanitation & Solid Waste";
    targetAuthority =
      authorities.find((a) => !a.isApex && a.id === "auth-sanitation") ??
      authorities.find((a) => !a.isApex && a.id === "auth-water") ??
      targetAuthority;
  } else if (
    lower.includes("water") ||
    lower.includes("drain") ||
    lower.includes("sewer") ||
    lower.includes("pipeline")
  ) {
    category = "Water Supply & Drainage";
    targetAuthority =
      authorities.find((a) => !a.isApex && a.id === "auth-water") ?? targetAuthority;
  } else if (
    lower.includes("streetlight") ||
    lower.includes("light") ||
    lower.includes("electric") ||
    lower.includes("power") ||
    lower.includes("feeder")
  ) {
    category = "Streetlights & Grid Maintenance";
    targetAuthority =
      authorities.find((a) => !a.isApex && a.id === "auth-msedcl") ??
      authorities.find((a) => !a.isApex && a.id === "auth-pwd") ??
      targetAuthority;
  } else if (
    lower.includes("pothole") ||
    lower.includes("road") ||
    lower.includes("traffic") ||
    lower.includes("bridge")
  ) {
    category = "Roads & Civil Patchwork";
    targetAuthority =
      authorities.find((a) => !a.isApex && a.id === "auth-pwd") ?? targetAuthority;
  }

  const woNumber = `WO-${Math.floor(8850 + Math.random() * 140)}`;
  return {
    tier: "TYPE_2_AUTOMATED",
    tierLabel: "Type 2 · AI Self-Automated",
    category,
    priority: lower.includes("days") || lower.includes("no water") ? "High" : "Medium",
    status: "AI Auto-Dispatched",
    suggestedAuthorityId: targetAuthority.id,
    aiReasoning:
      `Routine civic maintenance classified with high clarity. AI Self-Automation generated Work Order ${woNumber} and dispatched directly to ${targetAuthority.name} without escalating to District Collector.`,
    confidence: 94.6,
    actionPlan: `Automated Work Order ${woNumber}: Local field crew scheduled under ${targetAuthority.slaHours}h routine SLA.`,
    workOrderId: woNumber,
    slaEta: `${targetAuthority.slaHours}h Automated SLA`,
    title: text.length > 74 ? `${text.slice(0, 74).trim()}…` : text,
  };
}

export function toggleGrievanceChecklistItem(
  grievanceId: string,
  itemId: string
): SimulatedGrievance | null {
  const list = loadGrievances();
  let updatedItem: SimulatedGrievance | null = null;
  const now = new Date().toISOString();

  const next = list.map((g) => {
    if (g.id !== grievanceId) return g;
    const baseChecklist = getChecklistForGrievance(g);
    const updatedChecklist = baseChecklist.map((item) =>
      item.id === itemId
        ? {
            ...item,
            completed: !item.completed,
            completedAt: !item.completed ? now : undefined,
          }
        : item
    );
    const allCompleted =
      updatedChecklist.length > 0 && updatedChecklist.every((item) => item.completed);
    updatedItem = {
      ...g,
      checklist: updatedChecklist,
      solvedByLocalBody: allCompleted ? true : g.solvedByLocalBody,
      status: allCompleted
        ? "Resolved"
        : g.status === "Resolved"
        ? "In Progress"
        : g.status,
      resolvedAt: allCompleted ? g.resolvedAt ?? now : undefined,
    };
    return updatedItem;
  });

  saveGrievances(next);
  return updatedItem;
}

export function setGrievanceSolvedState(
  grievanceId: string,
  solved: boolean,
  note?: string
): SimulatedGrievance | null {
  const list = loadGrievances();
  let updatedItem: SimulatedGrievance | null = null;
  const now = new Date().toISOString();

  const next = list.map((g) => {
    if (g.id !== grievanceId) return g;
    const baseChecklist = getChecklistForGrievance(g);
    const updatedChecklist = solved
      ? baseChecklist.map((item) => ({
          ...item,
          completed: true,
          completedAt: item.completedAt ?? now,
        }))
      : baseChecklist;
    updatedItem = {
      ...g,
      solvedByLocalBody: solved,
      status: solved ? "Resolved" : "In Progress",
      resolvedAt: solved ? now : undefined,
      resolutionNote: note !== undefined ? note : g.resolutionNote,
      checklist: updatedChecklist,
    };
    return updatedItem;
  });

  saveGrievances(next);
  return updatedItem;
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
