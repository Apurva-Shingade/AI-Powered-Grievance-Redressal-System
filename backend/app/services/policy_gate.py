import hashlib
import operator
import secrets
import threading
from typing import Annotated, Any, TypedDict

from app.config import BACKEND_DIR, DATABASE_URL
from app.services.ground_truth_service import match_master_case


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


_graph = None
_saver_context = None
_lock = threading.Lock()
_available = False
_setup_error: str | None = None
_checkpoint_backend = "unavailable"
_attempted = False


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
            builder.add_edge(START, "reference")
            builder.add_edge("reference", "safety")
            builder.add_edge("safety", "incident")
            builder.add_edge("incident", END)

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
        output["status"] = "Escalated to Rank #1"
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
    result = dict(graph_state)
    if _graph is not None:
        result.update(
            _graph.invoke(
                graph_state,
                config={"configurable": {"thread_id": _thread_id(session_id)}},
            )
        )
    else:
        result.update(_incident_gate(graph_state))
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
        if output["tier"] == "TYPE_1_SENSITIVE":
            output["status"] = "Escalated to Rank #1"
        elif output["tier"] == "TYPE_3_INVALID":
            output["status"] = "Pending"
        else:
            output["status"] = "AI Auto-Dispatched"
    output["suggestedAuthorityId"] = result.get("authority_id") or output.get("suggestedAuthorityId")
    result["ground_truth_case_id"] = reference.get("case_id") if reference else None
    result["ground_truth_score"] = reference.get("score", 0.0) if reference else 0.0
    result["ground_truth_resolution_note"] = reference.get("resolution_note") if reference else None
    result["dispatch_allowed"] = bool(result.get("dispatch_allowed"))
    return output, result


def policy_gate_status() -> dict[str, Any]:
    return {"ready": _available, "version": "policy-gate-v1", "checkpoint": _checkpoint_backend, "error": _setup_error}
