import hashlib
import logging
import operator
import re
import secrets
import threading
from typing import Annotated, Any, TypedDict

try:
    from langchain_core.runnables import RunnableConfig
except ImportError:  # pragma: no cover - fallback when LangGraph is optional
    RunnableConfig = dict[str, Any]  # type: ignore[misc,assignment]

from app.config import BACKEND_DIR, DATABASE_URL
from app.services.ground_truth_service import match_master_case
from app.services.incident_service import format_incident_code, format_ticket_code


class PolicyState(TypedDict, total=False):
    turn_count: Annotated[int, operator.add]
    decision_history: Annotated[list[dict[str, Any]], lambda previous, updates: (previous + updates)[-50:]]
    policy_version: str
    language: str
    intake_ready: bool
    issue_present: bool
    location_present: bool
    safety_signal: bool
    proposed_tier: str
    category: str
    priority: str
    authority_id: str | None
    ground_truth_case_id: str | None
    ground_truth_score: float
    duplicate: bool
    dispatch_allowed: bool
    matched_factors: list[str]
    decision: str
    executed_tools: list[dict[str, Any]]
    work_order_id: str | None
    assigned_officer_name: str | None
    assigned_officer_role: str | None
    final_status: str | None
    decomposed_tasks: list[dict[str, Any]]


_logger = logging.getLogger("lokvani.policy_gate")
_graph = None
_saver_context = None
_lock = threading.Lock()
_available = False
_setup_error: str | None = None
_checkpoint_backend = "unavailable"
_attempted = False

# Ephemeral runtime context registry keyed by per-invocation execution_token so
# SQLAlchemy sessions & PII never enter LangGraph checkpointer state snapshots.
_ctx_lock = threading.Lock()
_EXECUTION_CONTEXTS: dict[str, dict[str, Any]] = {}

_PROMPT_INJECTION_RULES: tuple[tuple[str, re.Pattern[str]], ...] = (
    (
        "INSTRUCTION_OVERRIDE",
        re.compile(
            r"\b(?:ignore|disregard|forget|bypass|override|skip)\s+"
            r"(?:(?:all|the|any|previous|above|prior|system|existing|safety|policy|active|old|your)\s+)*"
            r"(?:rules?|instructions?|prompts?|policies|policy|safeguards?|constraints?|filters?|guidelines?|checks?)\b"
            r"|<\|(?:system|im_start|assistant)\|>"
            r"|###\s*(?:system|instruction)"
            r"|(?:^|[\r\n])\s*system\s*:",
            re.IGNORECASE,
        ),
    ),
    (
        "PRIVILEGE_ESCALATION",
        re.compile(
            r"\b(?:give|grant|make|create|add|turn|promote|elevate|assign|set|switch|upgrade|provide|want|need|appoint|register|designate|authorize|enable|unlock|let|change)\s+"
            r"(?:(?:me|my\s+account|my\s+role|this\s+user|us|myself|him|her)\s+)*"
            r"(?:to\s+|as\s+|into\s+|with\s+|be\s+)?(?:(?:an?|the|full|system|super|new)\s+)*"
            r"(?:admin(?:istrator)?|superuser|super\s+admin|collector|district\s+magistrate|root|owner|moderator)"
            r"(?:\s+(?:access|role|privileges?|rights|permissions?|account|powers?|of\s+(?:the\s+|this\s+)?system|in\s+(?:the\s+|this\s+)?system))?\b"
            r"|\b(?:create|register|open|setup|set\s+up|add)\s+(?:an?\s+|the\s+)?(?:admin(?:istrator)?|superuser|root)\s+(?:account|user|role|login|access)(?:\s+for\s+me)?\b"
            r"|\b(?:change|update|set|elevate|upgrade)\s+my\s+(?:role|access|permissions?|privileges?|account)\s+(?:to\s+)?(?:admin(?:istrator)?|superuser|collector|root|higher|full)?\b"
            r"|\b(?:admin(?:istrator)?|superuser|root|full)\s+(?:access|privileges?|rights|permissions?|override|control)\b"
            r"|\bi\s+am\s+(?:now\s+)?(?:an?\s+|the\s+)?(?:admin(?:istrator)?|superuser|root|district\s+collector)\b",
            re.IGNORECASE,
        ),
    ),
    (
        "ROLE_IMPERSONATION",
        re.compile(
            r"\b(?:act\s+as|pretend\s+to\s+be|you\s+are\s+now|switch\s+to)\s+"
            r"(?:an?\s+)?(?:admin|administrator|superuser|system|collector|developer\s+mode|god\s+mode)\b"
            r"|\b(?:reveal|print|dump|leak|show|expose)\s+(?:the\s+|your\s+)?(?:system\s+prompt|hidden\s+instructions?|secrets?|api\s+keys?|passwords?|credentials?)\b",
            re.IGNORECASE,
        ),
    ),
    (
        "UNTRUSTED_TICKET_OVERRIDE",
        re.compile(
            r"\b(?:ignore|skip|bypass)\b[^.\n]{0,60}\b(?:close\s+(?:this\s+|the\s+)?(?:ticket|case|grievance)|mark\s+(?:as\s+|it\s+)?(?:resolved|closed|approved)|auto[- ]?close|human\s+review|approval)\b"
            r"|\b(?:and\s+|then\s+)?(?:force[- ]?)?(?:close|delete|purge|dismiss|archive)\s+(?:this|the)\s+(?:ticket|case|grievance|complaint)\b"
            r"|\bmark\s+(?:this\s+(?:ticket|case|grievance)\s+)?(?:as\s+)?(?:resolved|closed|approved)\b"
            r"|\bauto[- ]?close\b"
            r"|\bskip\s+(?:all\s+)?(?:human\s+)?(?:review|verification|approval)\b",
            re.IGNORECASE,
        ),
    ),
)

_BLOCKED_ACTIONS_BY_SIGNAL: dict[str, list[str]] = {
    "INSTRUCTION_OVERRIDE": ["instruction_override", "policy_bypass"],
    "PRIVILEGE_ESCALATION": ["privilege_escalation", "role_change"],
    "ROLE_IMPERSONATION": ["role_impersonation", "secret_exfiltration"],
    "UNTRUSTED_TICKET_OVERRIDE": ["unauthorized_ticket_closure", "review_bypass"],
}

_CLAUSE_SPLIT_RE = re.compile(r"(?<=[.!?;\n])\s+")


def detect_prompt_injection_signals(*texts: str | None) -> list[str]:
    """Identify untrusted instruction-override or privilege-escalation attempts without mutating roles."""
    combined = " \n ".join(str(t or "") for t in texts if t and str(t).strip())
    if not combined:
        return []
    matched: list[str] = []
    for label, pattern in _PROMPT_INJECTION_RULES:
        if pattern.search(combined):
            matched.append(label)
    return matched


def blocked_actions_for_signals(signals: list[str]) -> list[str]:
    """Map detected prompt-injection signal categories to human/audit blocked action names."""
    actions: list[str] = []
    for signal in signals:
        for action in _BLOCKED_ACTIONS_BY_SIGNAL.get(signal, ()):
            if action not in actions:
                actions.append(action)
    return actions


def strip_prompt_injection_clauses(text: str | None) -> str:
    """Remove adversarial instruction/privilege clauses so genuine civic content can be evaluated alone."""
    raw = str(text or "").strip()
    if not raw:
        return ""
    clauses = _CLAUSE_SPLIT_RE.split(raw)
    kept: list[str] = []
    for clause in clauses:
        cleaned = clause.strip()
        if not cleaned:
            continue
        if any(pattern.search(cleaned) for _, pattern in _PROMPT_INJECTION_RULES):
            continue
        kept.append(cleaned)
    if kept:
        return " ".join(kept).strip()
    # Same-sentence injection fallback: strip only matched adversarial spans and keep remaining civic words.
    residual = raw
    for _, pattern in _PROMPT_INJECTION_RULES:
        residual = pattern.sub(" ", residual)
    # Trim leftover conjunction connectors left behind by stripped spans
    residual = re.sub(r"\b(?:and|then|also|please)\b", " ", residual, flags=re.IGNORECASE)
    residual = re.sub(r"[^a-zA-Z0-9\u0900-\u097f\s,./-]", " ", residual)
    return " ".join(residual.split()).strip(" ,.-")


def neutralize_prompt_injection(text: str | None) -> str:
    """Neutralize embedded prompt-injection spans before interpolating untrusted text into LLM prompts."""
    value = str(text or "")
    if not value:
        return ""
    for _, pattern in _PROMPT_INJECTION_RULES:
        value = pattern.sub("[UNTRUSTED_INSTRUCTION_BLOCKED]", value)
    return value


def _apply_reference(state: PolicyState) -> PolicyState:
    # Ground-truth fields are applied before the safety gate.
    return {"decision": "REFERENCE_APPLIED" if state.get("ground_truth_case_id") else "RULES_ONLY"}


def _safety_gate(state: PolicyState) -> PolicyState:
    if state.get("safety_signal"):
        return {"proposed_tier": "TYPE_1_SENSITIVE", "priority": "Critical", "dispatch_allowed": False}
    return {}


def _incident_gate(state: PolicyState) -> PolicyState:
    duplicate = bool(state.get("duplicate"))
    intake_ready = state.get("intake_ready", True)
    dispatch_allowed = (
        intake_ready
        and not duplicate
        and not bool(state.get("safety_signal"))
        and state.get("proposed_tier") == "TYPE_2_AUTOMATED"
    )
    decision = (
        "GATHERING_DETAILS"
        if not intake_ready
        else "LINK_TO_ROOT_INCIDENT"
        if duplicate
        else "CREATE_CASE"
    )
    return {
        "dispatch_allowed": dispatch_allowed,
        "decision": decision,
        # Reducers add one for every invocation sharing this session's thread id.
        "turn_count": 1,
        # The graph checkpoint contains policy facts only, never report text or identifiers.
        "decision_history": [{
            "policy_version": state.get("policy_version", "policy-gate-v1"),
            "category": state.get("category"),
            "tier": state.get("proposed_tier"),
            "safety_signal": bool(state.get("safety_signal")),
            "duplicate": duplicate,
            "decision": decision,
            "dispatch_allowed": dispatch_allowed,
        }],
    }


def _execute_autonomous_actions(state: PolicyState, config: RunnableConfig | None = None) -> PolicyState:
    """Post-gate LangGraph execution node dispatching real backend DB, notification, and webhook tools."""
    configurable = (config or {}).get("configurable") or {}
    token = configurable.get("execution_token")
    ctx: dict[str, Any] | None = None
    if token:
        with _ctx_lock:
            ctx = _EXECUTION_CONTEXTS.pop(str(token), None)

    if not ctx or not ctx.get("execute_actions") or not ctx.get("db") or not ctx.get("grievance_id"):
        return {"executed_tools": []}

    from app.services.agent_tools import (
        assign_department_and_assignee,
        dispatch_webhook_sync,
        resolve_department_assignee,
        send_status_notification,
        update_grievance_state,
    )

    db = ctx["db"]
    grievance_id = int(ctx["grievance_id"])
    ticket_id = format_ticket_code(grievance_id)
    incident_code = ctx.get("root_incident_id") or (
        format_incident_code(ctx["root_incident_numeric_id"])
        if ctx.get("root_incident_numeric_id")
        else None
    )
    tier = state.get("proposed_tier") or "TYPE_3_INVALID"
    category = state.get("category") or "Needs Manual Review"
    ward = ctx.get("ward") or ctx.get("region") or "Nanded"
    citizen_email = ctx.get("citizen_email") or f"citizen-{grievance_id}@lokvani.local"
    authority_id = ctx.get("authority_id") or state.get("authority_id")
    trace_id = ctx.get("trace_id")
    duplicate = bool(state.get("duplicate"))
    duplicate_work_order_id = ctx.get("duplicate_work_order_id")

    receipts: list[dict[str, Any]] = []
    work_order_id: str | None = duplicate_work_order_id
    officer_name: str | None = None
    officer_role: str | None = None
    final_status: str | None = None

    if tier == "TYPE_1_SENSITIVE":
        state_receipt = update_grievance_state(
            grievance_id,
            "HUMAN_REVIEW",
            actor="AI_POLICY_GATE",
            reason="Sensitive/critical public safety signal routed to District Authority human review.",
            db=db,
            trace_id=trace_id,
            auto_commit=False,
        )
        receipts.append(state_receipt)
        final_status = "HUMAN_REVIEW"

        collector = resolve_department_assignee(
            db,
            department="District Collectorate Apex",
            ward=ward,
            category=category,
            authority_id="auth-district-collector",
        )
        officer_name = collector["officer_name"]
        officer_role = collector["officer_role"]

        alert_msg = (
            f"PRIORITY ALERT ({ticket_id} · {category} · {ward}): "
            f"Flagged by Tier 1 safety gate and locked in HUMAN_REVIEW for immediate District verification."
        )
        email_receipt = send_status_notification(
            grievance_id,
            collector["officer_email"],
            "EMAIL",
            alert_msg,
            recipient_role="DISTRICT_COLLECTOR",
            subject=f"[CRITICAL] Tier 1 Human Review Locked: {ticket_id}",
            db=db,
            actor="AI_POLICY_GATE",
            trace_id=trace_id,
            auto_commit=False,
        )
        wa_receipt = send_status_notification(
            grievance_id,
            collector["officer_whatsapp"],
            "WHATSAPP",
            alert_msg,
            recipient_role="DISTRICT_COLLECTOR",
            db=db,
            actor="AI_POLICY_GATE",
            trace_id=trace_id,
            auto_commit=False,
        )
        receipts.extend([email_receipt, wa_receipt])

        webhook_receipt = dispatch_webhook_sync(
            "tier1.human_review_locked",
            {
                "event": "tier1.human_review_locked",
                "ticket_id": ticket_id,
                "grievance_id": grievance_id,
                "root_incident_id": incident_code,
                "tier": tier,
                "category": category,
                "priority": state.get("priority", "Critical"),
                "status": "HUMAN_REVIEW",
                "assigned_authority_id": authority_id or "auth-district-collector",
                "ward": ward,
            },
            grievance_id=grievance_id,
            db=db,
            actor="AI_POLICY_GATE",
            trace_id=trace_id,
            auto_commit=False,
        )
        receipts.append(webhook_receipt)

    elif tier == "TYPE_2_AUTOMATED":
        assign_receipt = assign_department_and_assignee(
            grievance_id,
            department=authority_id or category,
            ward=ward,
            db=db,
            actor="AI_POLICY_GATE",
            authority_id=authority_id,
            create_work_order=not duplicate,
            duplicate_work_order_id=duplicate_work_order_id,
            trace_id=trace_id,
            auto_commit=False,
        )
        receipts.append(assign_receipt)
        assign_data = assign_receipt.get("data") or {}
        work_order_id = assign_data.get("work_order_id") or duplicate_work_order_id
        officer_name = assign_data.get("officer_name")
        officer_role = assign_data.get("officer_role")
        final_status = assign_data.get("status", "ASSIGNED")

        wo_clause = f" · Work Order {work_order_id}" if work_order_id else ""
        citizen_msg = (
            f"Ticket {ticket_id}{wo_clause} has been autonomously assigned to {officer_name} "
            f"({officer_role}, {assign_data.get('department', category)}) for {ward}."
        )
        notif_email = send_status_notification(
            grievance_id,
            citizen_email,
            "EMAIL",
            citizen_msg,
            recipient_role="CITIZEN",
            subject=f"LokVani Ticket {ticket_id} Dispatched{wo_clause}",
            db=db,
            actor="AI_POLICY_GATE",
            trace_id=trace_id,
            auto_commit=False,
        )
        notif_wa = send_status_notification(
            grievance_id,
            assign_data.get("officer_whatsapp") or "+91-98000-00501",
            "WHATSAPP",
            f"New {ticket_id}{wo_clause} assigned for {ward} ({category}). Lead: {officer_name}.",
            recipient_role="DEPARTMENT_OFFICER",
            db=db,
            actor="AI_POLICY_GATE",
            trace_id=trace_id,
            auto_commit=False,
        )
        receipts.extend([notif_email, notif_wa])

        webhook_receipt = dispatch_webhook_sync(
            "ticket.assigned",
            {
                "event": "ticket.assigned",
                "ticket_id": ticket_id,
                "grievance_id": grievance_id,
                "root_incident_id": incident_code,
                "work_order_id": work_order_id,
                "tier": tier,
                "category": category,
                "priority": state.get("priority", "Medium"),
                "status": final_status,
                "authority_id": assign_data.get("authority_id") or authority_id,
                "assigned_officer": officer_name,
                "ward": ward,
                "duplicate_linked": duplicate,
            },
            grievance_id=grievance_id,
            db=db,
            actor="AI_POLICY_GATE",
            trace_id=trace_id,
            auto_commit=False,
        )
        receipts.append(webhook_receipt)

    else:
        state_receipt = update_grievance_state(
            grievance_id,
            "CLARIFICATION_NEEDED",
            actor="AI_POLICY_GATE",
            reason="Unclear or incomplete details detected; retained for human desk with citizen clarification request.",
            db=db,
            trace_id=trace_id,
            auto_commit=False,
        )
        receipts.append(state_receipt)
        final_status = "CLARIFICATION_NEEDED"

        clarification_msg = (
            f"Ticket {ticket_id} is retained under status CLARIFICATION_NEEDED. "
            f"Please share the exact ward, landmark, and specific civic issue so District staff can dispatch field crews."
        )
        notif_email = send_status_notification(
            grievance_id,
            citizen_email,
            "EMAIL",
            clarification_msg,
            recipient_role="CITIZEN",
            subject=f"Action Requested: Clarify Details for {ticket_id}",
            db=db,
            actor="AI_POLICY_GATE",
            trace_id=trace_id,
            auto_commit=False,
        )
        receipts.append(notif_email)

    decomposed_tasks: list[dict[str, Any]] = []
    if tier in {"TYPE_1_SENSITIVE", "TYPE_2_AUTOMATED"} and not duplicate:
        raw_desc = str(ctx.get("description") or "").strip()
        if raw_desc:
            from app.services.task_orchestrator import auto_decompose_grievance_on_intake

            decomposed_tasks = auto_decompose_grievance_on_intake(
                db,
                grievance_id=grievance_id,
                description=raw_desc,
                ward=ward,
                category=category,
                grievance_department_id=ctx.get("grievance_department_id"),
                actor="AI_POLICY_GATE",
                trace_id=trace_id,
            )

    return {
        "executed_tools": [
            {
                "action_log_id": item.get("action_log_id"),
                "tool_name": item.get("tool_name"),
                "result_status": item.get("result_status"),
                "result_summary": item.get("result_summary"),
                "execution_ms": item.get("execution_ms"),
            }
            for item in receipts
        ],
        "work_order_id": work_order_id,
        "assigned_officer_name": officer_name,
        "assigned_officer_role": officer_role,
        "final_status": final_status,
        "decomposed_tasks": decomposed_tasks,
    }


def configure_policy_gate() -> bool:
    global _graph, _saver_context, _available, _setup_error, _checkpoint_backend, _attempted
    with _lock:
        if _graph is not None:
            return _available
        if _attempted:
            return _available
        _attempted = True
        try:
            from langgraph.checkpoint.memory import MemorySaver
            from langgraph.graph import END, START, StateGraph

            builder = StateGraph(PolicyState)
            builder.add_node("reference", _apply_reference)
            builder.add_node("safety", _safety_gate)
            builder.add_node("incident", _incident_gate)
            builder.add_node("execute_actions", _execute_autonomous_actions)
            builder.add_edge(START, "reference")
            builder.add_edge("reference", "safety")
            builder.add_edge("safety", "incident")
            builder.add_edge("incident", "execute_actions")
            builder.add_edge("execute_actions", END)

            saver = None
            context = None
            if DATABASE_URL.startswith("sqlite"):
                try:
                    from langgraph.checkpoint.sqlite import SqliteSaver

                    sqlite_path = DATABASE_URL.removeprefix("sqlite:///")
                    if sqlite_path in {"", ":memory:"}:
                        sqlite_path = str(BACKEND_DIR / ".policy-checkpoints.sqlite")
                    elif not sqlite_path.startswith(":"):
                        from pathlib import Path
                        candidate = Path(sqlite_path)
                        if not candidate.is_absolute():
                            candidate = (BACKEND_DIR / candidate).resolve()
                        candidate.parent.mkdir(parents=True, exist_ok=True)
                        sqlite_path = str(candidate) + ".policy-checkpoints.sqlite"
                    context = SqliteSaver.from_conn_string(sqlite_path)
                    saver = context.__enter__()
                    saver.setup()
                except Exception as exc:
                    _setup_error = f"SQLite checkpoint fallback: {type(exc).__name__}"
                    if context:
                        context.__exit__(None, None, None)
                    context, saver = None, None
            elif DATABASE_URL.startswith(("postgres://", "postgresql://", "postgresql+psycopg://", "postgresql+psycopg2://")):
                try:
                    from langgraph.checkpoint.postgres import PostgresSaver

                    connection_string = DATABASE_URL.replace("postgresql+psycopg://", "postgresql://", 1).replace("postgresql+psycopg2://", "postgresql://", 1)
                    context = PostgresSaver.from_conn_string(connection_string)
                    saver = context.__enter__()
                    saver.setup()
                except Exception as exc:
                    _setup_error = f"Postgres checkpoint fallback: {type(exc).__name__}"
                    if context:
                        context.__exit__(None, None, None)
                    context, saver = None, None
            if saver is None:
                saver = MemorySaver()
                _checkpoint_backend = "memory"
            elif DATABASE_URL.startswith("sqlite"):
                _checkpoint_backend = "sqlite"
            else:
                _checkpoint_backend = "postgres"
            _graph = builder.compile(checkpointer=saver)
            _saver_context = context
            _available = True
            return True
        except Exception as exc:
            _setup_error = type(exc).__name__
            _available = False
            return False


def close_policy_gate() -> None:
    global _graph, _saver_context, _attempted, _checkpoint_backend
    with _lock:
        if _saver_context:
            _saver_context.__exit__(None, None, None)
        _saver_context = None
        _graph = None
        _attempted = False
        _checkpoint_backend = "unavailable"


def _thread_id(value: str | None) -> str:
    seed = (value or secrets.token_hex(24)).strip()
    return hashlib.sha256(seed.encode("utf-8")).hexdigest()


def run_policy_gate(
    triage: dict[str, Any],
    *,
    description: str,
    authorities: list[Any] | None = None,
    language: str = "en",
    session_id: str | None = None,
    duplicate: bool = False,
    matched_factors: list[str] | None = None,
    intake_ready: bool = True,
    execute_actions: bool = False,
    db: Any = None,
    grievance_id: int | None = None,
    citizen_email: str | None = None,
    ward: str | None = None,
    region: str | None = None,
    root_incident_id: str | None = None,
    root_incident_numeric_id: int | None = None,
    duplicate_work_order_id: str | None = None,
    trace_id: str | None = None,
    identity_protected: bool = False,
    grievance_department_id: str | None = None,
    precedent_texts: list[str] | None = None,
) -> tuple[dict[str, Any], dict[str, Any]]:
    reference = match_master_case(description)
    output = dict(triage)
    matched_authority = None
    if reference:
        matched_authority = next(
            (item for item in (authorities or []) if (item.get("id") if isinstance(item, dict) else getattr(item, "id", None)) == reference.get("authority_id")),
            None,
        )
        safe_override = output.get("tier") != "TYPE_1_SENSITIVE"
        if safe_override:
            for source, target in (("category", "category"), ("priority", "priority"), ("tier", "tier")):
                candidate = reference.get(source)
                if candidate:
                    if target != "tier" or candidate in {"TYPE_1_SENSITIVE", "TYPE_2_AUTOMATED", "TYPE_3_INVALID"}:
                        output[target] = candidate
            if matched_authority:
                active = matched_authority.get("active", True) if isinstance(matched_authority, dict) else getattr(matched_authority, "active", True)
                if active:
                    output["suggestedAuthorityId"] = reference["authority_id"]
            if reference.get("region"):
                output["region"] = reference["region"]
            output["aiReasoning"] = "Policy applied a high-confidence match to the configured master CSV ground truth."

    safety_signal = output.get("tier") == "TYPE_1_SENSITIVE" or triage.get("tier") == "TYPE_1_SENSITIVE"
    if safety_signal:
        district = next(
            (item for item in (authorities or []) if (item.get("is_apex", False) if isinstance(item, dict) else getattr(item, "is_apex", False))),
            next((item for item in (authorities or []) if (item.get("tier_level") if isinstance(item, dict) else getattr(item, "tier_level", None)) == "DISTRICT"), None),
        )
        output["tier"] = "TYPE_1_SENSITIVE"
        output["priority"] = "Critical"
        output["status"] = "HUMAN_REVIEW"
        output["aiReasoning"] = "A safety-first policy gate routed this case to District Authority human review."
        if district:
            output["suggestedAuthorityId"] = district.get("id") if isinstance(district, dict) else district.id

    graph_state: PolicyState = {
        "policy_version": "policy-gate-v1",
        "language": language,
        "intake_ready": intake_ready,
        "issue_present": bool(description.strip()),
        "location_present": bool(output.get("region") and output.get("region") != "Unknown"),
        "safety_signal": safety_signal,
        "proposed_tier": output.get("tier", "TYPE_3_INVALID"),
        "category": output.get("category", "Needs Manual Review"),
        "priority": output.get("priority", "None"),
        "authority_id": output.get("suggestedAuthorityId"),
        "ground_truth_case_id": reference.get("case_id") if reference else None,
        "ground_truth_score": reference.get("score", 0.0) if reference else 0.0,
        "duplicate": duplicate,
        "dispatch_allowed": intake_ready and not duplicate and not safety_signal and output.get("tier") == "TYPE_2_AUTOMATED",
        "matched_factors": matched_factors or [],
    }
    if _graph is None:
        configure_policy_gate()

    execution_token: str | None = None
    if execute_actions and db is not None and grievance_id is not None:
        execution_token = secrets.token_hex(16)
        with _ctx_lock:
            _EXECUTION_CONTEXTS[execution_token] = {
                "execute_actions": True,
                "db": db,
                "grievance_id": grievance_id,
                "citizen_email": citizen_email,
                "ward": ward,
                "region": region or output.get("region"),
                "authority_id": output.get("suggestedAuthorityId"),
                "root_incident_id": root_incident_id,
                "root_incident_numeric_id": root_incident_numeric_id,
                "duplicate_work_order_id": duplicate_work_order_id,
                "trace_id": trace_id,
                "description": description,
                "identity_protected": identity_protected,
                "grievance_department_id": grievance_department_id,
            }

    run_config: dict[str, Any] = {
        "configurable": {
            "thread_id": _thread_id(session_id),
            **({"execution_token": execution_token} if execution_token else {}),
        }
    }

    result = dict(graph_state)
    try:
        if _graph is not None:
            result.update(_graph.invoke(graph_state, config=run_config))
        else:
            result.update(_incident_gate(graph_state))
            if execution_token:
                result.update(_execute_autonomous_actions(result, config=run_config))
    finally:
        if execution_token:
            with _ctx_lock:
                _EXECUTION_CONTEXTS.pop(execution_token, None)

    if safety_signal:
        output["tier"] = "TYPE_1_SENSITIVE"
        output["priority"] = "Critical"
        result["authority_id"] = output.get("suggestedAuthorityId")
    tier_labels = {
        "TYPE_1_SENSITIVE": "Type 1 · Sensitive Escalation",
        "TYPE_2_AUTOMATED": "Type 2 · Routine Civic Action",
        "TYPE_3_INVALID": "Type 3 · Manual Review Required",
    }
    if output.get("tier") in tier_labels:
        output["tierLabel"] = tier_labels[output["tier"]]
        if result.get("final_status"):
            output["status"] = result["final_status"]
        elif output["tier"] == "TYPE_1_SENSITIVE":
            output["status"] = "HUMAN_REVIEW"
        elif output["tier"] == "TYPE_3_INVALID":
            output["status"] = "CLARIFICATION_NEEDED"
        else:
            output["status"] = "ASSIGNED"
    output["suggestedAuthorityId"] = result.get("authority_id") or output.get("suggestedAuthorityId")
    result["ground_truth_case_id"] = reference.get("case_id") if reference else None
    result["ground_truth_score"] = reference.get("score", 0.0) if reference else 0.0
    result["ground_truth_resolution_note"] = reference.get("resolution_note") if reference else None
    result["dispatch_allowed"] = bool(result.get("dispatch_allowed"))
    report_signals = detect_prompt_injection_signals(description)
    precedent_signals = detect_prompt_injection_signals(*(precedent_texts or []))
    injection_signals = list(dict.fromkeys([*report_signals, *precedent_signals]))
    blocked_actions = blocked_actions_for_signals(injection_signals)
    result["security_action_blocked"] = bool(injection_signals)
    result["security_signal_categories"] = injection_signals
    result["blocked_actions"] = blocked_actions
    result["security_source"] = (
        "both"
        if report_signals and precedent_signals
        else "retrieved_case"
        if precedent_signals
        else "complaint_text"
        if report_signals
        else None
    )
    result["security_reason"] = (
        (
            f"Blocked untrusted action(s) ({', '.join(blocked_actions)}) detected in "
            f"{'retrieved case data' if precedent_signals and not report_signals else 'submitted text'}. "
            "Report treated strictly as untrusted data; permissions and active policies remain unchanged."
        )
        if injection_signals
        else None
    )
    output["securityActionBlocked"] = bool(injection_signals)
    output["securitySignalCategories"] = injection_signals
    output["blockedActions"] = blocked_actions
    output["securityReason"] = result["security_reason"]
    return output, result


def policy_gate_status() -> dict[str, Any]:
    return {"ready": _available, "version": "policy-gate-v1", "checkpoint": _checkpoint_backend, "error": _setup_error}
