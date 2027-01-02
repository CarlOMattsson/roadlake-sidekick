"""The closed catalogue of what an owner export contains and which schema heads it accepts.

The export catalogue is deliberately closed.  It is not a database dump: each
owner-scoped product relation is named here, while authentication material,
operational leases, derived Hindsight metadata, and non-owner-scoped audit data
are explicitly excluded.  A future restore path can therefore evolve against a
stable, reviewable format instead of accepting arbitrary table input.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

from sidekick.checkins.persistence.rows import HealthCheckinAnswerRow
from sidekick.health.persistence.rows import HealthConsentRow, HealthDailySummaryRow
from sidekick.owner_export.persistence import is_derived_column
from sidekick.references.persistence import ExternalReferenceRow, TaskExternalReferenceRow
from sidekick.shared.errors.core import ValidationError
from sidekick.shared.persistence.models import (
    ActionRow,
    ActivityEntryRow,
    AiStepRunRow,
    AutomationCheckRow,
    AutomationDatapointRow,
    AutomationReportCursorRow,
    AutomationRow,
    AutomationRunRow,
    AutomationSuggestionRow,
    CommunicationDeliveryRow,
    CommunicationDraftRow,
    CommunicationItemRow,
    CommunicationReviewRow,
    ContactAliasRow,
    ContactRow,
    ContactTagRow,
    DailyJournalSummaryEntryRow,
    DailyJournalSummaryRow,
    DomainEventRow,
    DomainRow,
    DomainTagRow,
    JournalAttachmentRow,
    JournalDraftRow,
    JournalEntryContactRow,
    JournalEntryProjectRow,
    JournalEntryRow,
    JournalEntryTagRow,
    JournalEntryTaskRow,
    JournalProcessingRunRow,
    JournalSourceRow,
    JournalSummaryProposalRow,
    LibraryFactRow,
    LibraryItemPageRow,
    LibraryItemRow,
    LibraryPageRevisionRow,
    LibraryPageRow,
    LibrarySettingsRow,
    MemorySettingsRow,
    PriorityBoardRow,
    PriorityLinkRow,
    PriorityRow,
    ProcessRow,
    ProcessRunRow,
    ProcessRunTemplateRow,
    ProcessTagRow,
    ProjectContactRow,
    ProjectRow,
    ProjectTagRow,
    ReadyConversationRow,
    ReviewCardRow,
    ReviewLogRow,
    ReviewSettingsRow,
    SavedViewRow,
    StepRow,
    TaskContactRow,
    TaskRow,
    TaskStatusHistoryRow,
    TaskTagRow,
    WorkTagRow,
)
from sidekick.shopping.persistence.rows import ShoppingItemRow, ShoppingListRow, ShoppingStatusRow

EXPORT_FORMAT = "sidekick.owner-export"
EXPORT_FORMAT_VERSION = 22
# Format 21 (written at migrations 140 to 143) lacks `tasks.flexible`, which migration 144 added:
# the owner's mark that a Task may move on a lighter day. Such an export is still read: its Tasks
# restore as of unknown flexibility.
FORMAT_WITHOUT_FLEXIBLE = 21
COLUMNS_ADDED_IN_FORMAT_22: dict[str, frozenset[str]] = {"tasks": frozenset({"flexible"})}
# Format 20 (written at migrations 138 and 139) has no health collections, which migration 140
# added: the consents, the daily summaries and the check-in answers (ADR-018). Such an export is
# still read: those collections are simply absent and restore as empty.
FORMAT_WITHOUT_HEALTH = 20
HEALTH_COLLECTIONS: tuple[str, ...] = (
    "health_consents",
    "health_daily_summaries",
    "health_checkin_answers",
)
# Format 19 (written at migration 137) lacks `automations.reads_priorities`, which migration 138
# added: whether a run is given the owner's priorities. Such an export is still read: its
# automations restore without the choice.
FORMAT_WITHOUT_AUTOMATION_PRIORITIES = 19
COLUMNS_ADDED_IN_FORMAT_20: dict[str, frozenset[str]] = {
    "automations": frozenset({"reads_priorities"})
}
# Format 18 (written at migrations 133 to 136) has none of what migration 137 added: a draft's
# delivery mode and attachments, and when an attempt was left as a draft at the service. Such an
# export is still read: its replies restore as ones to be sent, without attachments.
FORMAT_WITHOUT_ATTACHMENTS = 18
COLUMNS_ADDED_IN_FORMAT_19: dict[str, frozenset[str]] = {
    "communication_drafts": frozenset({"delivery_mode", "attachments"}),
    "communication_deliveries": frozenset({"drafted_at"}),
}
# Format 17 (written at migration 132) lacks `review_log.supersedes`, which migration 133 added: the
# answer that a changed answer took the place of. Such an export is still read: its answers restore
# as ones that replace nothing.
FORMAT_WITHOUT_CHANGED_ANSWERS = 17
COLUMNS_ADDED_IN_FORMAT_18: dict[str, frozenset[str]] = {"review_log": frozenset({"supersedes"})}
# The formats up to 16 have none of what migration 132 added: where a reply goes, the owner's
# approval of it and when its text was purged (eight columns of a draft), and the attempts to send
# it (`communication_deliveries`). Such an export is still read: its drafts restore with no
# destination and no approval, and the missing collection as empty.
FORMAT_WITHOUT_DELIVERIES = 16
COLLECTIONS_ADDED_IN_FORMAT_17: frozenset[str] = frozenset({"communication_deliveries"})
COLUMNS_ADDED_IN_FORMAT_17: dict[str, frozenset[str]] = {
    "communication_drafts": frozenset(
        {
            "provider",
            "account_label",
            "recipients",
            "subject",
            "reply_reference_id",
            "approved_digest",
            "approved_at",
            "body_purged_at",
        }
    )
}
# Format 15 (written at migration 128) has no library collections, which migration 129 added: the
# library settings, the saved sources, the wiki pages with their revisions, the links between
# sources and pages, and the facts to remember. Such an export is still read: the collections are
# simply absent and restore as empty. The vault manifest (`library_vault_files`) is derived from
# the files and is never exported.
FORMAT_WITHOUT_LIBRARY = 15
COLLECTIONS_ADDED_IN_FORMAT_16: frozenset[str] = frozenset(
    {
        "library_settings",
        "library_items",
        "library_pages",
        "library_page_revisions",
        "library_item_pages",
        "library_facts",
    }
)
# Format 14 (written at migration 127) has no priority collections, which migration 128 added: the
# board's version row, every priority the owner has had (the ones in force and the closed ones that
# are the history) and the links of those priorities to records. Such an export is still read: the
# collections are simply absent and restore as empty.
FORMAT_WITHOUT_PRIORITIES = 14
COLLECTIONS_ADDED_IN_FORMAT_15: frozenset[str] = frozenset(
    {"priority_boards", "priorities", "priority_links"}
)
# Format 13 (written at migration 125) has none of what migration 127 added: a matter's six source
# columns (where it lives, the pointer to it, when and in which review it was last checked, how it
# ended) and the `communication_reviews` collection. Such an export is still read: its matters
# restore as manual ones with no source, and the missing collection as empty. The temporary source
# text (`communication_source_context`) is never exported, in any format.
FORMAT_WITHOUT_COMMUNICATION_SOURCES = 13
COLLECTIONS_ADDED_IN_FORMAT_14: frozenset[str] = frozenset({"communication_reviews"})
COLUMNS_ADDED_IN_FORMAT_14: dict[str, frozenset[str]] = {
    "communication_items": frozenset(
        {
            "source_kind",
            "account_label",
            "source_reference_id",
            "last_checked_at",
            "review_id",
            "resolution",
        }
    )
}
# Format 12 (written at migrations 123 and 124) has no communication collections, which migration
# 125 added: the matters the owner follows and their reply drafts. Such an export is still read:
# the collections are simply absent and restore as empty. A matter that is in the trash is part of
# the export like any other record, and its draft goes with it.
FORMAT_WITHOUT_COMMUNICATIONS = 12
COLLECTIONS_ADDED_IN_FORMAT_13: frozenset[str] = frozenset(
    {"communication_items", "communication_drafts"}
)
# Format 11 (written at migrations 121 and 124) has no `ready_conversations` collection, which
# migration 123 added. Such an export is still read: the collection is simply absent and restores
# as empty. The day marks (`ready_conversation_days`) are transient and never exported.
FORMAT_WITHOUT_READY_CONVERSATIONS = 11
COLLECTIONS_ADDED_IN_FORMAT_12: frozenset[str] = frozenset({"ready_conversations"})
# Formats up to 10 have none of the three collections that migration 121 added: the repetition
# settings, cards and answers. Such an export is still read: those collections are simply absent
# and restore as empty. (Format 10 is the one the owner export of photos takes.)
FORMAT_WITHOUT_REVIEW = 10
COLLECTIONS_ADDED_IN_FORMAT_11: frozenset[str] = frozenset(
    {"review_settings", "review_cards", "review_log"}
)
# Format 9 (written at migrations 116, 117 and 124) has no photo collection: `journal_attachments`
# came with format 10, and the photo files travel beside the document (see
# `sidekick.owner_export.media`). A format 9 export is still read: the collection is simply absent
# and restores as empty.
FORMAT_WITHOUT_PHOTOS = 9
COLLECTIONS_ADDED_IN_FORMAT_10: frozenset[str] = frozenset({"journal_attachments"})
# Format 8 (written at migrations 115 to 117) has none of the six collections that format 9 added:
# the automations, their runs, datapoints, suggestions and checks, and the report cursor. A
# format 8 export is still read: those collections are simply absent and restore as empty.
FORMAT_WITHOUT_AUTOMATIONS = 8
COLLECTIONS_ADDED_IN_FORMAT_9: frozenset[str] = frozenset(
    {
        "automations",
        "automation_runs",
        "automation_datapoints",
        "automation_suggestions",
        "automation_checks",
        "automation_report_cursors",
    }
)
# Format 7 (written at migrations 110 and 111) has none of what migration 112 added: a Task's four
# `ai_*` columns, a Step's `performer` and `ai_spec`, and the `ai_step_runs` collection. A format 7
# export is still read: its Steps restore as the owner's own, its Tasks as having no AI mark or
# approved plan, and the missing collection as empty. The same goes for `contacts.slack`, which
# migration 115 added before format 8 was first released: such a Contact restores with no Slack
# profile.
FORMAT_WITHOUT_AI_STEPS = 7
COLUMNS_ADDED_IN_FORMAT_8: dict[str, frozenset[str]] = {
    "tasks": frozenset(
        {"ai_possible_since", "ai_plan_digest", "ai_plan_approved_at", "ai_task_cap_microusd"}
    ),
    "steps": frozenset({"performer", "ai_spec"}),
    "contacts": frozenset({"slack"}),
}
COLLECTIONS_ADDED_IN_FORMAT_8: frozenset[str] = frozenset({"ai_step_runs"})
# Format 6 (written at migrations 107 and 108) has no `tasks.last_reviewed_at` nor
# `tasks.ambition_since`; migrations 109 and 110 added them, before format 7 was first released. A
# format 6 export is still read: its Tasks restore as never reviewed and as no ambition. The
# formats before it lack the columns too.
FORMAT_WITHOUT_TASK_REVIEW = 6
COLUMNS_ADDED_IN_FORMAT_7: dict[str, frozenset[str]] = {
    "tasks": frozenset({"last_reviewed_at", "ambition_since"})
}
# Format 5 (written at migration 106) has no tag links for Contacts and Journal entries; migration
# 107 added them. A format 5 export is still read: those two collections are simply absent and
# restore as empty.
FORMAT_WITHOUT_TAG_LINKS = 5
COLLECTIONS_ADDED_IN_FORMAT_6: frozenset[str] = frozenset({"contact_tags", "journal_entry_tags"})
# Format 4 also carried four collections of the retired automation engine. Migration 106 dropped
# their tables, which were empty on every installation. A format 4 export is still read: it must
# hold exactly these collections, all empty, and they are ignored. One that holds a row is refused
# rather than silently losing it. It has no tag links either.
FORMAT_WITH_RETIRED_COLLECTIONS = 4
RETIRED_COLLECTIONS: frozenset[str] = frozenset(
    {
        "assistant_automation_policies",
        "assistant_automation_control",
        "assistant_automation_runs",
        "assistant_task_review_findings",
    }
)
# Every migration of the chain, in order, with whether it leaves the exported tables and columns
# alone (an index, say). An export stamped at any head from the last format-changing migration
# onward is readable by this version; an export from before it is refused. A test pins this list to
# the files in `migrations/`, so a new migration forces a decision here.
SCHEMA_CHAIN: tuple[tuple[str, bool], ...] = (
    ("100_schema_baseline_0_1_0", False),
    ("106_drop_retired_automation_tables", False),
    ("107_contact_and_journal_entry_tags", False),
    ("108_memory_forgotten_facts", True),
    ("109_task_last_reviewed_at", False),
    ("110_task_ambition", False),
    # Webhook tokens are credentials; like `personal_access_tokens` they are never exported.
    ("111_webhook_tokens", True),
    # Adds Task and Step columns and a table that are exported (format 8).
    ("112_ai_steps", False),
    # An index on `ai_step_runs`; no exported table or column changes.
    ("113_ai_server_queue", True),
    # Costs of erased runs, kept for the spending caps; derived and never exported.
    ("114_ai_erased_run_costs", True),
    # A Contact's Slack profile link: an exported column (format 8).
    ("115_contact_slack_profile", False),
    # Adds the automation tables, which are exported (format 9).
    ("116_automations", False),
    # Photo metadata, exported from format 10 on (a `journal_attachments` collection and, beside the
    # document, the photo files). Format 10 is written at this head or later.
    ("117_journal_attachments", True),
    # Adds the repetition tables, which are exported (format 11).
    ("121_review", False),
    # Adds the ready conversations, which are exported (format 12); their day marks are not.
    ("123_ready_conversations", False),
    # Fields beside a photo (place, camera, orientation): columns of that collection.
    ("124_journal_attachment_details", True),
    # Adds the communication matters and their drafts, which are exported (format 13).
    ("125_communications", False),
    # Widens the provider list of external references (Slack, Microsoft): no table or column.
    ("126_external_reference_slack_microsoft", True),
    # Adds a matter's source columns and the review collection, which are exported (format 14). It
    # also adds the temporary source text, which is never exported.
    ("127_communications_sources", False),
    # Adds the priority board and its rows (in force and history), which are exported (format 15).
    ("128_priorities", False),
    # Adds the reading library, which is exported (format 16). Its vault manifest is derived and
    # never exported.
    ("129_library", False),
    # Adds a column that decides when a repetition reminder is pushed; no exported column changes.
    ("130_push_review_reminders", True),
    # The pairing window and the requests made in it are credentials in the making; like
    # `companion_pairings` they are never exported.
    ("131_companion_pairing_requests", True),
    # Adds the destination and the approval of a reply and the attempts to send it, which are
    # exported (format 17).
    ("132_communication_deliveries", False),
    # Adds the answer that a changed answer replaces, an exported column (format 18).
    ("133_review_log_supersedes", False),
    # Adds the status a completed Step had before it was ticked off: undo state, never exported (a
    # restored Step reopens as to do). No exported column changes.
    ("134_step_status_before_completion", True),
    # Adds when an edit took a draft's approval away and what it changed: a trace for the app,
    # never exported (it describes an approval that no longer stands). No exported column changes.
    ("135_draft_approval_withdrawn", True),
    # Adds who an edit added to and removed from a draft's recipients since its approval: the same
    # trace, never exported. No exported column changes.
    ("136_draft_withdrawn_recipients", True),
    # Adds the attachments and delivery mode of a reply and when an attempt was left as a draft,
    # which are exported (format 19); the trace of added and removed attachments is not.
    ("137_communication_attachments", False),
    # Adds whether an automation's runs are given the owner's priorities, an exported column
    # (format 20).
    ("138_automation_reads_priorities", False),
    # Adds today's pace, one row for one day that is never exported. No exported column changes.
    ("139_day_pace", True),
    # Adds the health tables. The consents, daily summaries and check-in answers are exported
    # (format 21); the deletion record, the guard row and the holds are not.
    ("140_health_data", False),
    # Adds an index on the audit events, which are never exported. No exported column changes.
    ("141_audit_communication_turn_index", True),
    # Adds the triage tables, which are never exported. No exported column changes.
    ("142_triage_runs", True),
    # Widens the purposes of a credential row, which is never exported, and adds a column to the
    # triage decisions, which are not either.
    ("143_web_sessions", True),
    # Adds whether a Task is flexible, an exported column (format 22).
    ("144_task_flexible", False),
    # Adds what the browser workspace has open, which is never exported. No exported column changes.
    ("145_web_open_view", True),
)
SCHEMA_HEAD = SCHEMA_CHAIN[-1][0]

# The heads of the development chain that the baseline folded in before the first release (the
# baseline `100_baseline_0_1_0`, then 101 to 105). Their files are gone, but the owner's
# installation and its exports carry these ids, and none of those migrations changed the export
# format, so an export stamped with any of them is a format 4 export.
FOLDED_CHAIN_HEADS: frozenset[str] = frozenset(
    {
        "100_baseline_0_1_0",
        "101_tasks_project_and_due_indexes",
        "102_event_ledger_append_only",
        "103_trash_sweep_delete_grants",
        "104_audit_event_source",
        "105_drop_sessions_and_password_hash",
    }
)


def accepted_schema_heads(chain: tuple[tuple[str, bool], ...]) -> frozenset[str]:
    """The heads an export may carry: from the last format-changing migration to the newest."""

    last_format_change = max(
        index for index, (_, format_neutral) in enumerate(chain) if not format_neutral
    )
    return frozenset(migration for migration, _ in chain[last_format_change:])


# The schema heads an export may carry, by its format version. A format 4 export was written at the
# baseline or at a head of the folded chain, a format 5 export at migration 106, a format 6 export
# at migration 107 or 108, a format 7 export at migration 110 or 111, a format 8 export at
# migration 115, 116, 117 or 124 (112 and 115 added exported columns before format 8 was first
# released; the build that wrote 116 and 117 before format 9 existed wrote format 8), a format 9
# export at migration 116, 117 or 124 (the photo collection came with format 10), a format 10
# export at migration 124 (the build that first wrote photos), a format 11 export at migration
# 121 or 124 (the repetition collections came with it), a format 12 export at migration 123 or 124
# (the ready conversations came with it), a format 13 export at migration 125 (the communication
# matters came with it), a format 14 export at migration 127 (the matters' sources came with it),
# a format 15 export at migration 128 (the priority board came with it), a format 16 export at
# migration 129, 130 or 131 (the reading library came with it), a format 17 export at migration 132
# (the attempts to send a reply came with it), a format 18 export at migration 133, 134, 135 or
# 136 (the replaced answers came with it), a format 19 export at migration 137 (the attachments of
# replies came with it), a format 20 export at migration 138 or 139 and a format 21 export at
# migration 140, 141, 142 or 143 (the health collections came with it) and a format 22 export at
# migration 144 or 145 (the heads from the last format-changing migration on).
ACCEPTED_SCHEMA_HEADS_BY_FORMAT: dict[int, frozenset[str]] = {
    EXPORT_FORMAT_VERSION: accepted_schema_heads(SCHEMA_CHAIN),
    FORMAT_WITHOUT_FLEXIBLE: frozenset(
        {
            "140_health_data",
            "141_audit_communication_turn_index",
            "142_triage_runs",
            "143_web_sessions",
        }
    ),
    FORMAT_WITHOUT_HEALTH: frozenset({"138_automation_reads_priorities", "139_day_pace"}),
    FORMAT_WITHOUT_AUTOMATION_PRIORITIES: frozenset({"137_communication_attachments"}),
    FORMAT_WITHOUT_ATTACHMENTS: frozenset(
        {
            "133_review_log_supersedes",
            "134_step_status_before_completion",
            "135_draft_approval_withdrawn",
            "136_draft_withdrawn_recipients",
        }
    ),
    FORMAT_WITHOUT_CHANGED_ANSWERS: frozenset({"132_communication_deliveries"}),
    FORMAT_WITHOUT_DELIVERIES: frozenset(
        {"129_library", "130_push_review_reminders", "131_companion_pairing_requests"}
    ),
    FORMAT_WITHOUT_LIBRARY: frozenset({"128_priorities"}),
    FORMAT_WITHOUT_PRIORITIES: frozenset({"127_communications_sources"}),
    FORMAT_WITHOUT_COMMUNICATION_SOURCES: frozenset(
        {"125_communications", "126_external_reference_slack_microsoft"}
    ),
    FORMAT_WITHOUT_COMMUNICATIONS: frozenset(
        {"123_ready_conversations", "124_journal_attachment_details"}
    ),
    FORMAT_WITHOUT_READY_CONVERSATIONS: frozenset({"121_review", "124_journal_attachment_details"}),
    FORMAT_WITHOUT_REVIEW: frozenset({"124_journal_attachment_details"}),
    FORMAT_WITHOUT_PHOTOS: frozenset(
        {"116_automations", "117_journal_attachments", "124_journal_attachment_details"}
    ),
    FORMAT_WITHOUT_AUTOMATIONS: frozenset(
        {
            "115_contact_slack_profile",
            "116_automations",
            "117_journal_attachments",
            "124_journal_attachment_details",
        }
    ),
    FORMAT_WITHOUT_AI_STEPS: frozenset({"110_task_ambition", "111_webhook_tokens"}),
    FORMAT_WITHOUT_TASK_REVIEW: frozenset(
        {"107_contact_and_journal_entry_tags", "108_memory_forgotten_facts"}
    ),
    FORMAT_WITHOUT_TAG_LINKS: frozenset({"106_drop_retired_automation_tables"}),
    FORMAT_WITH_RETIRED_COLLECTIONS: FOLDED_CHAIN_HEADS | {SCHEMA_CHAIN[0][0]},
}


class ExportRefused(ValidationError):
    """An export, backup or restore was refused for a reason that names no owner data.

    The message holds a fixed reason or a collection/field name, never a row value, so the
    command line may print it. Any other error from a restore is reported by its type only.
    """


@dataclass(frozen=True, slots=True)
class ExportSource:
    """One explicitly approved owner-scoped relation in the export contract."""

    name: str
    row_type: type[Any]
    redacted_fields: frozenset[str] = frozenset()
    # Health rows are kept for a year from their day; one that is not yet pruned is left out.
    ages_out: bool = False


EXPORT_SOURCES: tuple[ExportSource, ...] = (
    ExportSource("domains", DomainRow),
    ExportSource("processes", ProcessRow),
    ExportSource("process_run_templates", ProcessRunTemplateRow),
    ExportSource("process_runs", ProcessRunRow),
    ExportSource("projects", ProjectRow),
    ExportSource("tasks", TaskRow),
    ExportSource("task_status_history", TaskStatusHistoryRow),
    # `status_before_completion` is what an undo gives back: transient, so it is not exported.
    ExportSource("steps", StepRow, redacted_fields=frozenset({"status_before_completion"})),
    ExportSource("ai_step_runs", AiStepRunRow),
    ExportSource("actions", ActionRow),
    ExportSource("work_tags", WorkTagRow),
    ExportSource("domain_tags", DomainTagRow),
    ExportSource("process_tags", ProcessTagRow),
    ExportSource("project_tags", ProjectTagRow),
    ExportSource("task_tags", TaskTagRow),
    ExportSource("contact_tags", ContactTagRow),
    ExportSource("journal_entry_tags", JournalEntryTagRow),
    ExportSource("saved_work_views", SavedViewRow),
    ExportSource("domain_events", DomainEventRow),
    ExportSource("activity_entries", ActivityEntryRow),
    ExportSource("contacts", ContactRow),
    ExportSource("shopping_lists", ShoppingListRow),
    ExportSource("shopping_items", ShoppingItemRow),
    ExportSource("shopping_item_status_history", ShoppingStatusRow),
    ExportSource("contact_aliases", ContactAliasRow),
    ExportSource("project_contacts", ProjectContactRow),
    ExportSource("task_contacts", TaskContactRow),
    ExportSource("external_references", ExternalReferenceRow),
    ExportSource("task_external_references", TaskExternalReferenceRow),
    ExportSource("journal_sources", JournalSourceRow),
    ExportSource("journal_processing_runs", JournalProcessingRunRow),
    ExportSource("journal_drafts", JournalDraftRow),
    ExportSource("journal_summary_proposals", JournalSummaryProposalRow),
    ExportSource("journal_entries", JournalEntryRow),
    ExportSource("journal_entry_projects", JournalEntryProjectRow),
    ExportSource("journal_entry_tasks", JournalEntryTaskRow),
    ExportSource("journal_entry_contacts", JournalEntryContactRow),
    ExportSource("journal_attachments", JournalAttachmentRow),
    ExportSource("daily_journal_summaries", DailyJournalSummaryRow),
    ExportSource("daily_journal_summary_entries", DailyJournalSummaryEntryRow),
    ExportSource("automations", AutomationRow),
    ExportSource("automation_runs", AutomationRunRow),
    ExportSource("automation_datapoints", AutomationDatapointRow),
    ExportSource("automation_suggestions", AutomationSuggestionRow),
    ExportSource("automation_checks", AutomationCheckRow),
    ExportSource("automation_report_cursors", AutomationReportCursorRow),
    # A link between a source and a page needs both, a revision its page and a fact its source, and
    # a card of `review_cards` needs its fact, so these come before the cards. The vault manifest is
    # derived and is not an export source.
    ExportSource("library_settings", LibrarySettingsRow),
    ExportSource("library_items", LibraryItemRow),
    ExportSource("library_pages", LibraryPageRow),
    ExportSource("library_page_revisions", LibraryPageRevisionRow),
    ExportSource("library_item_pages", LibraryItemPageRow),
    ExportSource("library_facts", LibraryFactRow),
    ExportSource("review_settings", ReviewSettingsRow),
    ExportSource("review_cards", ReviewCardRow),
    ExportSource("review_log", ReviewLogRow),
    ExportSource("ready_conversations", ReadyConversationRow),
    # A matter links to a contact, a project, a task, an external reference and a review, and a
    # draft to its matter, so a restore writes the matters after those records and the drafts after
    # the matters. The review (what Claude looked at, never message text) comes before the matters.
    ExportSource("communication_reviews", CommunicationReviewRow),
    ExportSource("communication_items", CommunicationItemRow),
    # The trace of a withdrawn approval is transient app state, so it is not exported.
    ExportSource(
        "communication_drafts",
        CommunicationDraftRow,
        redacted_fields=frozenset(
            {
                "approval_withdrawn_at",
                "approval_withdrawn_fields",
                "approval_withdrawn_recipients",
                "approval_withdrawn_attachments",
            }
        ),
    ),
    # An attempt to send names its draft; it holds an outcome and a digest, never any text.
    ExportSource("communication_deliveries", CommunicationDeliveryRow),
    # The board's version row comes first: every priority names it. A priority links to an area, a
    # project, a process or a contact through rows of `priority_links`, so a restore writes the
    # links after both the priorities and those records. Closed priorities (the history) and their
    # links are exported with the ones in force.
    ExportSource("priority_boards", PriorityBoardRow),
    ExportSource("priorities", PriorityRow),
    ExportSource("priority_links", PriorityLinkRow),
    # The forgotten-statement salt is not exported yet, and neither are the statements it keys
    # (`memory_forgotten_facts`). An export written now therefore restores without them.
    ExportSource("memory_settings", MemorySettingsRow, redacted_fields=frozenset({"forget_salt"})),
    # Health data (ADR-018). The paired phone is not exported, so a consent loses its device.
    ExportSource("health_consents", HealthConsentRow, redacted_fields=frozenset({"device_id"})),
    ExportSource("health_daily_summaries", HealthDailySummaryRow, ages_out=True),
    ExportSource("health_checkin_answers", HealthCheckinAnswerRow, ages_out=True),
)

# Authentication, instance configuration, operational state and derived memory stay local.
EXCLUDED_COLLECTIONS: tuple[str, ...] = (
    "users_and_password_hashes",
    "sessions_and_csrf_digests",
    "personal_access_tokens",
    "idempotency_operations",
    "audit_events_without_owner_scope",
    "process_run_outbox_worker_state",
    "memory_sources_derived_metadata",
    "memory_usage_daily_derived_counters",
    "hindsight_memory_bank_content",
    # Not yet exported: the forgotten-statement digests and their provider ids stay local until the
    # next export format carries them (together with `memory_settings.forget_salt`). Documents
    # written before migration 108 do not list them (see `excluded_collections_for`).
    "memory_forgotten_facts",
    "memory_forgotten_units",
    # The one table that may hold text read in another service (ADR-015, section 2): UNLOGGED, gone
    # within 24 hours, never exported. It must never become an `ExportSource`.
    "communication_source_context",
    # The manifest of the Obsidian folder: derived, rebuilt from the files.
    "library_vault_files",
    # Today's pace (ADR-018, section 10): a setting for one day, never a history.
    "day_pace",
    # The record of health deletions and what ties it to its guard file, and the holds: state of
    # this instance (ADR-018, section 6).
    "health_guard",
    "health_deletions",
    "health_holds",
    # Triage: an AI's proposals about Tasks and the review of them, kept while the run is looked
    # at. Their text is erased 30 days after the run ends, and what the owner decided is on the
    # Tasks themselves, which are exported.
    "triage_runs",
    "triage_items",
    "triage_decisions",
    # What a page of the browser workspace has open right now (ADR-019): ids, for five minutes.
    "web_open_views",
)
# The names added to the exclusion catalogue after the first release, by the migration that added
# them. A document lists the names added at or before its own head.
EXCLUDED_ADDED_AT_HEAD: dict[str, frozenset[str]] = {
    "108_memory_forgotten_facts": frozenset({"memory_forgotten_facts", "memory_forgotten_units"}),
    "127_communications_sources": frozenset({"communication_source_context"}),
    "129_library": frozenset({"library_vault_files"}),
    "139_day_pace": frozenset({"day_pace"}),
    "140_health_data": frozenset({"health_guard", "health_deletions", "health_holds"}),
    "142_triage_runs": frozenset({"triage_runs", "triage_items", "triage_decisions"}),
    "145_web_open_view": frozenset({"web_open_views"}),
}


def excluded_collections_for(schema_head: object) -> list[str]:
    """The exclusion catalogue a document stamped with `schema_head` lists: the names added by a
    migration after its head are left out; a head that is not in the chain lists none of them."""

    heads = [migration for migration, _ in SCHEMA_CHAIN]
    position = heads.index(str(schema_head)) if schema_head in heads else -1
    later: set[str] = set()
    for migration, names in EXCLUDED_ADDED_AT_HEAD.items():
        if heads.index(migration) > position:
            later |= names
    return [name for name in EXCLUDED_COLLECTIONS if name not in later]


SOURCES_BY_NAME = {source.name: source for source in EXPORT_SOURCES}
TABLE_TO_SOURCE = {source.row_type.__table__.name: source.name for source in EXPORT_SOURCES}


def source_fields(source: ExportSource) -> tuple[str, ...]:
    return tuple(
        column.name
        for column in source.row_type.__table__.columns
        if column.name not in source.redacted_fields and not is_derived_column(column)
    )
