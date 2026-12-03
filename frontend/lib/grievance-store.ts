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
  name: string;
  department: string;
  jurisdiction: string;
  headTitle: string;
  contactEmail: string;
  slaHours: number;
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
  grievances: "samadhan_sim_grievances_v1",
  authorities: "samadhan_sim_authorities_v1",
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

export const DEFAULT_AUTHORITIES: AuthorityNode[] = [
  {
    id: "auth-district-collector",
    rank: 1,
    name: "District Authority / District Collector Office",
    department: "Apex Collectorate & Disaster Control",
    jurisdiction: "Entire District (All 24 Municipal Wards)",
    headTitle: "District Magistrate & Collector",
    contactEmail: "collector.apex@district.gov.in",
    slaHours: 6,
    isApex: true,
    active: true,
  },
  {
    id: "auth-health",
    rank: 2,
    name: "Government Hospital & Health Directorate",
    department: "Public Health, Sanitation Hazard & Hospitals",
    jurisdiction: "Civil Hospital, PHCs & Drinking Water Lab",
    headTitle: "Chief Medical & Health Officer",
    contactEmail: "cmho.health@district.gov.in",
    slaHours: 6,
    isApex: false,
    active: true,
  },
  {
    id: "auth-fire",
    rank: 3,
    name: "Fire & Emergency Services Department",
    department: "Fire Safety, Chemical Spill & Structural Rescue",
    jurisdiction: "District Fire Stations & Industrial Corridors",
    headTitle: "Chief Fire & Rescue Officer",
    contactEmail: "fire.rescue@district.gov.in",
    slaHours: 2,
    isApex: false,
    active: true,
  },
  {
    id: "auth-water",
    rank: 4,
    name: "Municipal Water & Sanitation Board",
    department: "Potable Water Pipelines, Sewage & Solid Waste",
    jurisdiction: "Zones A–D Municipal Distribution Network",
    headTitle: "Executive Water & Sanitation Engineer",
    contactEmail: "water.board@municipal.gov.in",
    slaHours: 24,
    isApex: false,
    active: true,
  },
  {
    id: "auth-pwd",
    rank: 5,
    name: "Public Works & Electricity Department (PWD / MSEDCL)",
    department: "Roads, Streetlights, Bridges & Feeder Lines",
    jurisdiction: "Municipal Roads & Electrical Sub-Divisions",
    headTitle: "Superintending Engineer (PWD)",
    contactEmail: "pwd.grid@municipal.gov.in",
    slaHours: 48,
    isApex: false,
    active: true,
  },
];

export const SEED_GRIEVANCES: SimulatedGrievance[] = [
  {
    id: "GRV-2407",
    numericId: 2407,
    title: "ICU oxygen manifold pressure drop & staff shortage in Maternity Wing",
    description:
      "Urgent medical negligence reported at District Civil Hospital Maternity Wing: backup oxygen pressure alarm has been ringing for 40 minutes with no duty doctor present.",
    tier: "TYPE_1_SENSITIVE",
    tierLabel: "Type 1 · Sensitive Escalation",
    category: "Hospital Negligence & Health",
    priority: "Critical",
    status: "Escalated to Rank #1",
    assignedAuthorityId: "auth-district-collector",
    assignedAuthorityName: "District Authority / District Collector Office",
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
      "Detected life-safety medical terms ('oxygen pressure alarm', 'no duty doctor', 'Maternity Wing'). Escalated immediately to Rank #1 District Authority for mandatory evaluation and transfer to Health Directorate.",
    confidence: 98.4,
    actionPlan:
      "1. Verify emergency manifold backup cylinder bank immediately.\n2. Collector office oversight notice + CMHO deployment within 45 mins.\n3. Transfer execution to Rank #2 Government Hospital Directorate with SLA audit.",
    slaEta: "2h Mandatory Evaluation",
    createdAt: new Date(Date.now() - 28 * 60 * 1000).toISOString(),
  },
  {
    id: "GRV-2406",
    numericId: 2406,
    title: "Foul chemical contamination in municipal drinking water tap",
    description:
      "Drinking water supply in Ward 14 lane 3 smells strongly of industrial solvent and turned yellowish since 6 AM; two children reported vomiting.",
    tier: "TYPE_1_SENSITIVE",
    tierLabel: "Type 1 · Sensitive Escalation",
    category: "Water Contamination Emergency",
    priority: "Critical",
    status: "Escalated to Rank #1",
    assignedAuthorityId: "auth-district-collector",
    assignedAuthorityName: "District Authority / District Collector Office",
    assignedRank: 1,
    transferHistory: [],
    ward: "Ward 14 — Vazirabad Central",
    landmark: "Near Vazirabad Main Chowk & Civic Dispensary",
    pinCode: "431601",
    latitude: 19.1626,
    longitude: 77.3197,
    source: "Web Portal",
    language: "en",
    aiReasoning:
      "Detected public health hazard ('chemical contamination', 'drinking water', 'children vomiting'). Flagged as Type 1 Sensitive for Rank #1 District Authority override.",
    confidence: 97.1,
    actionPlan:
      "1. Shut valve on Sector 14B feeder line immediately.\n2. Dispatch emergency tanker & potable lab testing kit.\n3. Joint transfer between Health Directorate and Water Board.",
    slaEta: "3h Mandatory Evaluation",
    createdAt: new Date(Date.now() - 75 * 60 * 1000).toISOString(),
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
    priority: "High",
    status: "Transferred",
    assignedAuthorityId: "auth-fire",
    assignedAuthorityName: "Fire & Emergency Services Department",
    assignedRank: 3,
    transferHistory: [
      {
        from: "District Authority / District Collector Office (Rank #1)",
        to: "Fire & Emergency Services Department (Rank #3)",
        note: "Collectorate approved immediate perimeter cordon & fire tender standby.",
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
      "High-voltage fire hazard inside dense commercial market detected. Initially escalated to Rank #1, then transferred by Collectorate to Fire & Emergency Services.",
    confidence: 95.6,
    actionPlan:
      "1. Isolate 11kV feeder remotely via MSEDCL substation.\n2. Position foam fire tender & clear adjacent market lane.",
    slaEta: "2h Rapid Response",
    createdAt: new Date(Date.now() - 120 * 60 * 1000).toISOString(),
  },
  {
    id: "GRV-2404",
    numericId: 2404,
    title: "Six LED streetlights out along Shivaji Nagar flyover approach",
    description:
      "Six consecutive LED streetlights on the eastbound ramp of Shivaji Nagar railway flyover have been dark for 3 nights.",
    tier: "TYPE_2_AUTOMATED",
    tierLabel: "Type 2 · AI Self-Automated",
    category: "Streetlights & Feeder Maintenance",
    priority: "Medium",
    status: "AI Auto-Dispatched",
    assignedAuthorityId: "auth-pwd",
    assignedAuthorityName: "Public Works & Electricity Department (PWD / MSEDCL)",
    assignedRank: 5,
    transferHistory: [],
    ward: "Ward 03 — Shivaji Nagar",
    landmark: "Railway Overbridge & Station Approach Road",
    pinCode: "431602",
    latitude: 19.1694,
    longitude: 77.3052,
    source: "Web Portal",
    language: "en",
    aiReasoning:
      "Routine non-emergency municipal lighting fault. AI agent generated automated PWD work order WO-8842 and dispatched directly to Zone B electrical maintenance crew.",
    confidence: 94.8,
    actionPlan:
      "Auto Work Order WO-8842: Inspect timer relay box #FB-19 and replace faulty LED drivers within 24h.",
    workOrderId: "WO-8842",
    slaEta: "24h Automated SLA",
    createdAt: new Date(Date.now() - 4 * 3600 * 1000).toISOString(),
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
    assignedAuthorityId: "auth-water",
    assignedAuthorityName: "Municipal Water & Sanitation Board",
    assignedRank: 4,
    transferHistory: [],
    ward: "Ward 22 — Taroda Naka",
    landmark: "Sub-Station Chowk & Ring Road Junction",
    pinCode: "431605",
    latitude: 19.1765,
    longitude: 77.3318,
    source: "Voice Dictation",
    language: "mr",
    aiReasoning:
      "Moderate sanitation scheduling issue. AI agent auto-created route correction ticket WO-8839 and assigned tomorrow's 7:00 AM compactor shift without Rank #1 involvement.",
    confidence: 93.2,
    actionPlan:
      "Auto Work Order WO-8839: Re-route Zone D compactor #MH26-G-402 to cover Taroda Naka Lane 4.",
    workOrderId: "WO-8839",
    slaEta: "18h Route Dispatch",
    createdAt: new Date(Date.now() - 7 * 3600 * 1000).toISOString(),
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
    assignedAuthorityName: "Public Works & Electricity Department (PWD / MSEDCL)",
    assignedRank: 5,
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
    .map((item, idx) => ({ ...item, rank: idx + 2, isApex: false }));

  const normalized = [{ ...apex, rank: 1, isApex: true }, ...subordinates];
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
    lower.includes("water") ||
    lower.includes("garbage") ||
    lower.includes("waste") ||
    lower.includes("drain") ||
    lower.includes("sanitation") ||
    lower.includes("sewer") ||
    lower.includes("pipeline")
  ) {
    category =
      lower.includes("garbage") || lower.includes("waste") || lower.includes("sanitation")
        ? "Sanitation & Solid Waste"
        : "Water Supply & Drainage";
    targetAuthority =
      authorities.find((a) => !a.isApex && a.id === "auth-water") ?? targetAuthority;
  } else if (
    lower.includes("streetlight") ||
    lower.includes("light") ||
    lower.includes("pothole") ||
    lower.includes("road") ||
    lower.includes("traffic") ||
    lower.includes("electric")
  ) {
    category =
      lower.includes("light") || lower.includes("electric")
        ? "Streetlights & Grid Maintenance"
        : "Roads & Civil Patchwork";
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
