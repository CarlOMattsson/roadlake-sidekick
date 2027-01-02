"""Composition root: the `Container` of services and the function that builds it.

FastAPI (`sidekick.api.app`), the MCP entrances and the worker all compose the same container.
This module imports neither interface layer, so each of them can depend on it without a cycle.
"""

from dataclasses import dataclass, field
from datetime import datetime, timedelta
from typing import TYPE_CHECKING, NamedTuple
from uuid import UUID

from sqlalchemy.orm import Session, sessionmaker

from sidekick.activity.application.service import ActivityLedger, ActivityService
from sidekick.activity.persistence import ActivityStore
from sidekick.automations.application.activity import AutomationActivityService
from sidekick.automations.application.registry import AutomationRegistryService
from sidekick.automations.application.report import AutomationReportService
from sidekick.automations.application.runs import AutomationRunService
from sidekick.automations.application.suggestions import SuggestionService
from sidekick.automations.effect_applier import ServiceEffectApplier
from sidekick.automations.infrastructure.priorities import BoardForRuns
from sidekick.automations.persistence import SqlAutomationStore
from sidekick.automations.report_store import SqlReportStore
from sidekick.communications.application import CommunicationService
from sidekick.communications.domain import SourceKind
from sidekick.communications.persistence import SqlCommunicationStore
from sidekick.companion.pairing_requests import PairingRequestService
from sidekick.companion.persistence import CompanionDeviceStore
from sidekick.companion.push import PushSubscriptionService
from sidekick.companion.push_outbox_store import install_wake_hook
from sidekick.companion.push_reminder_store import SqlReminderStore
from sidekick.companion.push_reminders import ReminderService, reminder_policy
from sidekick.companion.push_subscription_store import SqlPushSubscriptionStore
from sidekick.companion.service import CompanionDeviceService
from sidekick.composition_health import HealthServices, create_health
from sidekick.connections.service import ConnectionService
from sidekick.contacts.application.relations import ContactRelationService
from sidekick.contacts.application.service import ContactService
from sidekick.contacts.persistence import ContactStore, SqlContactStore
from sidekick.journal.application.analysis import JournalAnalysisService
from sidekick.journal.application.capture import JournalCaptureService
from sidekick.journal.application.day import JournalDayService
from sidekick.journal.application.finalize import JournalFinalizeService
from sidekick.journal.application.photos import JournalPhotoService
from sidekick.journal.application.relations import JournalRelationService
from sidekick.journal.application.service import JournalService
from sidekick.journal.infrastructure.media_files import OwnerPhotoFiles, PhotoFileAudit
from sidekick.journal.persistence.photos import JournalPhotoStore
from sidekick.journal.persistence.store import SqlJournalStore
from sidekick.library.application import (
    LibraryFactService,
    LibraryItemService,
    LibraryPageService,
    LibraryServices,
    LibrarySettingsService,
    LibraryVaultExport,
)
from sidekick.library.persistence import SqlLibraryStore
from sidekick.library.vault.vault_store import SqlVaultStore
from sidekick.license.persistence import LicenseStore
from sidekick.license.service import LicenseService
from sidekick.lifecycle.application import RecordLifecycleService
from sidekick.lifecycle.application.empty_trash import EmptyTrashResult, empty_trash
from sidekick.lifecycle.persistence import LifecycleStore
from sidekick.memory.application.settings import provision_owner_settings
from sidekick.memory.application.store import MemoryStore
from sidekick.memory.factory import build_provider as build_memory_provider
from sidekick.memory.infrastructure.store import SqlAlchemyMemoryStore
from sidekick.memory.ports import MemoryProvider
from sidekick.open_view.application import OpenViewService
from sidekick.open_view.persistence import SqlOpenViewStore
from sidekick.operations.application import OperationStatusService
from sidekick.operations.persistence import SqlOperationStatusStore
from sidekick.priorities.application import PriorityService
from sidekick.priorities.persistence import SqlPriorityStore
from sidekick.projects.application import ProjectService
from sidekick.references.persistence import ExternalReferenceStore
from sidekick.references.service import ExternalReferenceService
from sidekick.review.application import ReviewService
from sidekick.review.persistence import SqlReviewStore
from sidekick.search.persistence import SearchStore
from sidekick.search.service import SearchService
from sidekick.shared.auth import AuthService
from sidekick.shared.config import Settings, refuse_ai_key_outside_ai_worker
from sidekick.shared.observability import TelemetryPort, configure_observability
from sidekick.shared.persistence import create_session_factory
from sidekick.shared.persistence.stores.base import StoreBase
from sidekick.shared.types import Actor, Clock, CursorCodec, SystemClock
from sidekick.shopping.application.service import ShoppingService
from sidekick.shopping.persistence.store import ShoppingStore
from sidekick.start.application.ingredients import IngredientSources
from sidekick.start.application.pace import DayPaceService
from sidekick.start.application.ready import ReadyConversationService
from sidekick.start.persistence import SqlDayPaceStore, SqlReadyStore
from sidekick.start.sources import (
    JournalDiaryDaySource,
    PrioritiesBoardSource,
    ShoppingListsSource,
    WaitingTasksSource,
    WorkAgendaSource,
)
from sidekick.tasks.application import (
    TaskBoardService,
    TaskBulkService,
    TaskReviewService,
    TaskService,
)
from sidekick.tasks.persistence import ProjectTaskStore, SqlTaskStore
from sidekick.triage.application import (
    TriageChangesService,
    TriageDecisionService,
    TriageInvestigationService,
    TriageReviewService,
    TriageServices,
)
from sidekick.triage.domain.basis import TriageKeys
from sidekick.triage.persistence import SqlTriageStore
from sidekick.triage.task_adapter import TriageTaskAdapter
from sidekick.webhooks.store import WebhookTokenStore
from sidekick.webhooks.tokens import WebhookTokenService
from sidekick.work.application.ai_plans import AiPlanService
from sidekick.work.application.ai_runs_service import AiRunService
from sidekick.work.application.ai_server_runs import AiServerRunService
from sidekick.work.application.ai_store import AiLimits, ServerRunnerConfig
from sidekick.work.application.process_runs import ProcessRunService
from sidekick.work.application.saved_views import SavedViewService
from sidekick.work.application.service import ContextService
from sidekick.work.application.steps_service import StepsService
from sidekick.work.application.tags_service import WorkTagService
from sidekick.work.application.task_closing import TaskStepClosing
from sidekick.work.application.work_lists import WorkListService
from sidekick.work.persistence.steps_actions import StepActionStore
from sidekick.work.persistence.store import SqlWorkStore
from sidekick.work.persistence.structure import WorkStructureStore
from sidekick.work.persistence.tags import WorkTagStore

if TYPE_CHECKING:
    from starlette.requests import Request

# The session factory type, named here so the transport layers (`api`, `mcp`) can type the test
# seam of `create_app` without importing SQLAlchemy themselves.
SessionFactory = sessionmaker[Session]


@dataclass(slots=True)
class Container:
    settings: Settings
    session_factory: SessionFactory
    auth: AuthService
    projects: ProjectService
    contexts: ContextService
    work_lists: WorkListService
    steps: StepsService
    saved_views: SavedViewService
    work_tags: WorkTagService
    tasks: TaskService
    task_board: TaskBoardService
    task_bulk: TaskBulkService
    task_review: TaskReviewService
    contacts: ContactService
    contact_relations: ContactRelationService
    journal: JournalService
    journal_capture: JournalCaptureService
    journal_day: JournalDayService
    journal_relations: JournalRelationService
    journal_photos: JournalPhotoService
    shopping: ShoppingService
    references: ExternalReferenceService
    search: SearchService
    journal_analysis: JournalAnalysisService
    journal_finalize: JournalFinalizeService
    activity: ActivityService
    lifecycle: RecordLifecycleService
    # Whether a write the app sent without an answer was recorded, read from its idempotency key.
    operation_status: OperationStatusService
    process_runs: ProcessRunService
    # AI-delegated steps (ADR-011): the plan the owner approves, and the runs of its AI steps.
    ai_plans: AiPlanService
    ai_runs: AiRunService
    ai_server_runs: AiServerRunService
    # Automations (ADR-013): the registry the owner approves. Nothing in it runs an automation.
    automation_registry: AutomationRegistryService
    # Runs of an approved automation: the brief a runner follows and what it records.
    automation_runs: AutomationRunService
    # The owner's inbox of suggestions: reading it, deciding, applying and undoing.
    automation_suggestions: SuggestionService
    # What the automations have been doing, in counts: the overview the Start view reads.
    automation_activity: AutomationActivityService
    # What the automations did since the owner last looked, and the mark that they have looked.
    automation_report: AutomationReportService
    # The owner's standing prompts for Claude on a schedule, composed from the other rooms on start.
    ready_conversations: ReadyConversationService
    day_pace: DayPaceService
    # What the browser workspace has open (ADR-019, addendum).
    open_view: OpenViewService
    # Health data (ADR-018): consents, the guard against revival by restore, and retention.
    health: HealthServices
    # Triage runs: an assistant proposes, the owner approves, and only that changes a Task.
    triage: TriageServices
    # The Communications room (opt-in): matters the owner follows and their reply drafts.
    communications: CommunicationService
    # The two counts the Start view shows about it (numbers only, never a title or a name).
    # The owner's priority board: three tiers of three, with its history (phase 1 of issue #62).
    priorities: PriorityService
    library: LibraryServices
    review: ReviewService
    # The Android companion's services (ADR-005): pairing and device tokens, push endpoints, and
    # the reminders the phone fetches. The companion routes reach them only through here.
    companion_devices: CompanionDeviceService
    # A watch's request to be paired, in the window the owner opened.
    pairing_requests: PairingRequestService
    push_subscriptions: PushSubscriptionService
    reminders: ReminderService
    # Tokens of the webhook entrance (home and phone automation): checked by `/webhooks/v1/` only.
    webhook_tokens: WebhookTokenService
    # One list over the personal tokens, paired devices and webhook tokens, and revoking one.
    connections: ConnectionService
    # The instance's license key and its display state (D-081: offline signed license keys);
    # checked offline.
    license: LicenseService
    # Derived-memory provider, built once from settings; None when memory is off.
    memory: MemoryProvider | None
    memory_store: MemoryStore
    telemetry: TelemetryPort
    # When a memory setting or exclusion changed; the memory use cases take it as an argument.
    memory_clock: Clock = field(default_factory=SystemClock)


def container_of(request: "Request") -> Container:
    """The `Container` the application was created with; typed access for route handlers."""

    container: Container = request.app.state.container
    return container


def _memory_provider(settings: Settings) -> MemoryProvider | None:
    """The derived-memory provider the settings select, or None while memory is off."""

    if not settings.memory_enabled:
        return None
    return build_memory_provider(settings)


def create_auth_service(
    factory: SessionFactory, settings: Settings, memory_store: MemoryStore | None = None
) -> AuthService:
    """The `AuthService` wired with what a new owner needs from the other contexts.

    A new owner gets the default memory settings row in the transaction that creates the user.
    Every entrance that provisions users builds its `AuthService` here, not directly.
    """

    store = memory_store or SqlAlchemyMemoryStore(factory)

    def provision_memory(session: Session, owner_id: UUID, now: datetime) -> None:
        provision_owner_settings(store, session, owner_id, now)

    return AuthService(factory, settings.token_pepper, on_user_provisioned=(provision_memory,))


def create_photo_files(settings: Settings) -> OwnerPhotoFiles:
    """The photo files of all owners: `SIDEKICK_MEDIA_DIRECTORY`, one subdirectory per owner key."""

    return OwnerPhotoFiles.at(settings.media_directory, settings.token_pepper)


def audit_photo_files(settings: Settings) -> PhotoFileAudit:
    """Check the media volume against every photo row; the operator's `media verify` runs this."""

    store = StoreBase(
        create_session_factory(settings.database_url, timeouts=settings.database_timeouts)
    )
    references = store.transaction(JournalPhotoStore.file_references)
    return create_photo_files(settings).audit(references)


def list_photo_files(settings: Settings) -> list[tuple[UUID, str, str, int]]:
    """Every photo file the database names, for the copy kept beside a database dump."""

    store = StoreBase(
        create_session_factory(settings.database_url, timeouts=settings.database_timeouts)
    )
    return store.transaction(JournalPhotoStore.file_listing)


def create_lifecycle_service(
    factory: SessionFactory, telemetry: TelemetryPort, settings: Settings
) -> RecordLifecycleService:
    """The one wiring of the lifecycle use case: the API, MCP tools and the admin sweep share it."""

    return RecordLifecycleService(
        LifecycleStore(factory, telemetry),
        SystemClock(),
        CursorCodec(settings.cursor_signing_key),
        contact_removal_guard=ShoppingStore.ensure_contact_unlinked,
        task_removal_hook=ExternalReferenceStore.release_task_references,
        photo_files=create_photo_files(settings),
        locale=settings.mcp_app_locale,
    )


def create_admin_lifecycle_service(
    factory: SessionFactory, settings: Settings
) -> RecordLifecycleService:
    """The lifecycle use case for `sidekick-admin`, which has no container and serves nothing."""

    return create_lifecycle_service(
        factory, configure_observability(settings.environment), settings
    )


def sweep_trash_for_admin(
    lifecycle: RecordLifecycleService,
    *,
    remove: bool,
    older_than: timedelta | None,
    correlation_id: str,
) -> EmptyTrashResult:
    """Run the operator's trash sweep; `sidekick.admin.cli` reaches it only through here."""

    return empty_trash(
        lifecycle, remove=remove, older_than=older_than, correlation_id=correlation_id
    )


@dataclass(frozen=True, slots=True)
class ContextStores:
    """One store per context over the same session factory.

    A context's store holds only that context's operations plus the few reads it borrows from
    another context, which are handed in here as ports. The operations are static, so the owning
    store class is the port; nothing here is shared state.
    """

    tasks: SqlTaskStore
    contacts: SqlContactStore
    journal: SqlJournalStore
    work: SqlWorkStore
    tags: WorkTagStore


def create_stores(factory: SessionFactory, telemetry: TelemetryPort | None = None) -> ContextStores:
    """Build the context stores and wire the reads they borrow from each other."""

    return ContextStores(
        tasks=SqlTaskStore(
            factory,
            telemetry,
            contacts=ContactStore,
            structure=WorkStructureStore,
            steps=StepActionStore,
            tags=WorkTagStore,
        ),
        contacts=SqlContactStore(
            factory,
            telemetry,
            projects=ProjectTaskStore,
            tasks=ProjectTaskStore,
            tags=WorkTagStore,
        ),
        journal=SqlJournalStore(
            factory,
            telemetry,
            projects=ProjectTaskStore,
            tasks=ProjectTaskStore,
            contacts=ContactStore,
            tags=WorkTagStore,
        ),
        work=SqlWorkStore(factory, telemetry),
        tags=WorkTagStore(factory, telemetry),
    )


class _AiServices(NamedTuple):
    plans: AiPlanService
    runs: AiRunService
    server_runs: AiServerRunService


def _create_ai_services(
    settings: Settings,
    store: SqlWorkStore,
    cursor_codec: CursorCodec,
    telemetry: TelemetryPort,
    activity: ActivityLedger,
) -> _AiServices:
    """The AI step use cases, which share the limits and the server runner's configuration."""

    limits = AiLimits.from_settings(settings)
    runner = ServerRunnerConfig.from_settings(settings)
    zone = settings.owner_zone
    return _AiServices(
        plans=AiPlanService(store, SystemClock(), limits, runner, activity, owner_timezone=zone),
        runs=AiRunService(
            store,
            SystemClock(),
            cursor_codec,
            limits,
            owner_timezone=zone,
            telemetry=telemetry,
            activity=activity,
        ),
        server_runs=AiServerRunService(
            store,
            SystemClock(),
            limits,
            runner,
            owner_timezone=zone,
            telemetry=telemetry,
            activity=activity,
        ),
    )


def _create_shopping_service(
    factory: SessionFactory, settings: Settings, telemetry: TelemetryPort
) -> ShoppingService:
    return ShoppingService(
        ShoppingStore(factory, telemetry),
        SystemClock(),
        telemetry,
        owner_timezone=settings.owner_zone,
    )


def _create_operation_status(
    factory: SessionFactory, telemetry: TelemetryPort
) -> OperationStatusService:
    """The read of idempotency records: whether a write the app sent without an answer happened."""

    return OperationStatusService(SqlOperationStatusStore(factory, telemetry))


def _create_communications(
    factory: SessionFactory, settings: Settings, telemetry: TelemetryPort, cursor_codec: CursorCodec
) -> CommunicationService:
    """The Communications room (opt-in): matters the owner follows and their reply drafts."""

    return CommunicationService(
        SqlCommunicationStore(factory, telemetry),
        SystemClock(),
        settings.owner_zone,
        cursor_codec,
        frozenset(SourceKind(name) for name in settings.communications_context_sources),
    )


def _create_references(
    factory: SessionFactory, telemetry: TelemetryPort, cursor_codec: CursorCodec
) -> ExternalReferenceService:
    """The links from Sidekick records to things that live in other systems."""

    return ExternalReferenceService(
        ExternalReferenceStore(factory, telemetry), SystemClock(), telemetry, cursor_codec
    )


def _create_priorities(factory: SessionFactory, telemetry: TelemetryPort) -> PriorityService:
    """The owner's priority board: three tiers of three, with its history."""

    return PriorityService(SqlPriorityStore(factory, telemetry), SystemClock(), telemetry)


def _create_triage(
    settings: Settings,
    stores: ContextStores,
    factory: SessionFactory,
    telemetry: TelemetryPort,
    tasks: TaskService,
    cursor_codec: CursorCodec,
) -> TriageServices:
    """The triage use cases; every Task they write goes through the Task use cases."""

    store = SqlTriageStore(factory, telemetry)
    clock = SystemClock()
    keys = TriageKeys.from_secret(settings.token_pepper)
    shared = (store, TriageTaskAdapter(tasks, stores.contacts, stores.work, keys), clock, keys)
    return TriageServices(
        investigation=TriageInvestigationService(*shared),
        review=TriageReviewService(*shared),
        decisions=TriageDecisionService(*shared),
        changes=TriageChangesService(store, clock, cursor_codec),
    )


class _AutomationServices(NamedTuple):
    registry: AutomationRegistryService
    runs: AutomationRunService
    suggestions: SuggestionService
    activity: AutomationActivityService
    report: AutomationReportService


def _create_automation_services(
    factory: SessionFactory,
    settings: Settings,
    telemetry: TelemetryPort,
    cursor_codec: CursorCodec,
    tasks: TaskService,
    contacts: ContactService,
    priorities: PriorityService,
) -> _AutomationServices:
    """The automation use cases; an approved automation may be given the board, to read only."""

    store = SqlAutomationStore(factory, telemetry)
    board = BoardForRuns(priorities)
    return _AutomationServices(
        registry=AutomationRegistryService.from_settings(
            store, SystemClock(), cursor_codec, settings, board
        ),
        runs=AutomationRunService.from_settings(store, SystemClock(), settings, telemetry, board),
        suggestions=_create_suggestion_service(
            store, tasks, contacts, cursor_codec, factory, settings, telemetry
        ),
        activity=AutomationActivityService(store),
        report=AutomationReportService(SqlReportStore(factory, telemetry), SystemClock()),
    )


def _create_library(
    factory: SessionFactory, settings: Settings, telemetry: TelemetryPort, cursor_codec: CursorCodec
) -> LibraryServices:
    """The owner's sources, wiki and facts. Off until the owner turns it on."""

    shared = (
        SqlLibraryStore(factory, telemetry),
        SystemClock(),
        cursor_codec,
        settings.owner_zone,
        telemetry,
    )
    items = LibraryItemService(*shared)
    vault = SqlVaultStore(
        factory,
        locale=settings.mcp_app_locale,
        zone=settings.owner_zone,
        capture=items.import_clip,
    )
    return LibraryServices(
        settings=LibrarySettingsService(*shared),
        items=items,
        pages=LibraryPageService(*shared),
        facts=LibraryFactService(*shared),
        vault_export=LibraryVaultExport(items, vault),
        vault=vault,
    )


def _create_review(
    factory: SessionFactory, settings: Settings, telemetry: TelemetryPort
) -> ReviewService:
    """Spaced repetition of what the owner accepted. Off until the owner turns it on."""

    return ReviewService(
        SqlReviewStore(factory, telemetry), SystemClock(), settings.owner_zone, telemetry
    )


def _open_view(
    factory: SessionFactory,
    telemetry: TelemetryPort,
    tasks: TaskService,
    projects: ProjectService,
    contexts: ContextService,
    contacts: ContactService,
) -> OpenViewService:
    """The open view of the browser workspace; each record is read through its own use case."""

    def task(actor: Actor, record_id: UUID) -> tuple[str, int]:
        found = tasks.get(actor, record_id)
        return found.title, found.version

    def project(actor: Actor, record_id: UUID) -> tuple[str, int]:
        found = projects.get(actor, record_id)
        return found.title, found.version

    def process(actor: Actor, record_id: UUID) -> tuple[str, int]:
        found = contexts.get_process(actor, record_id)
        return found.name, found.version

    def contact(actor: Actor, record_id: UUID) -> tuple[str, int]:
        found = contacts.get(actor, record_id)
        return found.display_name, found.version

    return OpenViewService(
        SqlOpenViewStore(factory, telemetry),
        SystemClock(),
        {"task": task, "project": project, "process": process, "contact": contact},
    )


def _create_ready_service(
    factory: SessionFactory,
    settings: Settings,
    telemetry: TelemetryPort,
    rooms: tuple[
        WorkListService,
        ContactService,
        ShoppingService,
        JournalDayService,
        AutomationActivityService,
    ],
    priorities: PriorityService,
) -> ReadyConversationService:
    """The ready conversations: stored on their own, and composed from the other rooms on start."""

    work_lists, contacts, shopping, journal_day, automation_activity = rooms
    return ReadyConversationService(
        SqlReadyStore(factory, telemetry),
        SystemClock(),
        settings.owner_zone,
        IngredientSources(
            agenda=WorkAgendaSource(work_lists),
            waiting=WaitingTasksSource(work_lists, contacts),
            automations=automation_activity,
            shopping=ShoppingListsSource(shopping),
            diary=JournalDiaryDaySource(journal_day),
            priorities=PrioritiesBoardSource(priorities),
        ),
    )


def _create_suggestion_service(
    store: SqlAutomationStore,
    tasks: TaskService,
    contacts: ContactService,
    cursor_codec: CursorCodec,
    factory: SessionFactory,
    settings: Settings,
    telemetry: TelemetryPort,
) -> SuggestionService:
    """The suggestion inbox: it applies a card through the Task and Contact use cases and undoes
    one through the trash of the lifecycle store."""

    return SuggestionService.from_settings(
        store,
        SystemClock(),
        cursor_codec,
        ServiceEffectApplier(tasks, contacts),
        LifecycleStore(factory, telemetry),
        settings,
        telemetry,
    )


def _create_task_service(
    settings: Settings,
    stores: ContextStores,
    cursor_codec: CursorCodec,
    activity_ledger: ActivityLedger,
) -> TaskService:
    return TaskService(
        stores.tasks,
        SystemClock(),
        cursor_codec,
        activity_ledger,
        owner_timezone=settings.owner_zone,
        step_closer=TaskStepClosing(stores.work),
    )


def create_auto_apply_service(
    settings: Settings, factory: SessionFactory, telemetry: TelemetryPort
) -> SuggestionService:
    """The suggestion use case for the AI worker, which applies what the check cleared for an
    automation whose owner opted in. It builds the same task and contact use cases as the API
    and holds no model key of its own beyond what the worker already has."""

    if settings.push_enabled:
        install_wake_hook(
            factory, min_interval=timedelta(seconds=settings.push_wake_min_interval_seconds)
        )
    stores = create_stores(factory, telemetry)
    cursor_codec = CursorCodec(settings.cursor_signing_key)
    ledger = ActivityLedger(ActivityStore(factory, telemetry))
    tasks = _create_task_service(settings, stores, cursor_codec, ledger)
    contacts = ContactService(stores.contacts, SystemClock(), cursor_codec, ledger)
    return _create_suggestion_service(
        SqlAutomationStore(factory, telemetry),
        tasks,
        contacts,
        cursor_codec,
        factory,
        settings,
        telemetry,
    )


def _install_push_wake(factory: SessionFactory, settings: Settings) -> None:
    """With push on, Task and Step changes queue a wake push in the writing transaction (ADR-005,
    D-078: push through UnifiedPush)."""

    if settings.push_enabled:
        install_wake_hook(
            factory, min_interval=timedelta(seconds=settings.push_wake_min_interval_seconds)
        )


def create_container(
    settings: Settings,
    session_factory: SessionFactory | None = None,
    telemetry: TelemetryPort | None = None,
) -> Container:
    factory = session_factory or create_session_factory(
        settings.database_url,
        require_unprivileged_role=settings.environment == "production",
        timeouts=settings.database_timeouts,
    )
    _install_push_wake(factory, settings)
    refuse_ai_key_outside_ai_worker(settings)
    resolved_telemetry = telemetry or configure_observability(settings.environment)
    stores = create_stores(factory, resolved_telemetry)
    cursor_codec = CursorCodec(settings.cursor_signing_key)
    activity_store = ActivityStore(factory, resolved_telemetry)
    activity_ledger = ActivityLedger(activity_store)
    tasks = _create_task_service(settings, stores, cursor_codec, activity_ledger)
    projects = ProjectService(stores.tasks, SystemClock(), cursor_codec)
    contexts = ContextService(
        stores.work, SystemClock(), cursor_codec, owner_timezone=settings.owner_zone
    )
    work_lists = WorkListService(
        stores.work, SystemClock(), cursor_codec, owner_timezone=settings.owner_zone
    )
    steps = StepsService(stores.work, SystemClock(), cursor_codec)
    ai_services = _create_ai_services(
        settings, stores.work, cursor_codec, resolved_telemetry, activity_ledger
    )
    contacts = ContactService(stores.contacts, SystemClock(), cursor_codec, activity_ledger)
    memory_store = SqlAlchemyMemoryStore(factory)
    auth_service = create_auth_service(factory, settings, memory_store)
    journal_day = JournalDayService(
        stores.journal, SystemClock(), cursor_codec, owner_timezone=settings.owner_zone
    )
    shopping = _create_shopping_service(factory, settings, resolved_telemetry)
    priorities = _create_priorities(factory, resolved_telemetry)
    automations = _create_automation_services(
        factory, settings, resolved_telemetry, cursor_codec, tasks, contacts, priorities
    )
    companion_devices = CompanionDeviceService(CompanionDeviceStore(factory), auth_service)
    webhook_tokens = WebhookTokenService(WebhookTokenStore(factory), auth_service)
    container = Container(
        settings=settings,
        session_factory=factory,
        auth=auth_service,
        projects=projects,
        contexts=contexts,
        work_lists=work_lists,
        steps=steps,
        saved_views=SavedViewService(stores.work, SystemClock()),
        work_tags=WorkTagService(stores.tags, SystemClock(), cursor_codec),
        tasks=tasks,
        task_board=TaskBoardService(stores.tasks, SystemClock()),
        task_bulk=TaskBulkService(tasks),
        task_review=TaskReviewService(tasks),
        contacts=contacts,
        contact_relations=ContactRelationService(
            stores.contacts, SystemClock(), cursor_codec, activity_ledger
        ),
        journal=JournalService(stores.journal, SystemClock(), cursor_codec),
        journal_capture=JournalCaptureService(stores.journal, SystemClock()),
        journal_day=journal_day,
        journal_relations=JournalRelationService(stores.journal),
        journal_photos=JournalPhotoService(
            stores.journal, create_photo_files(settings), SystemClock()
        ),
        shopping=shopping,
        references=_create_references(factory, resolved_telemetry, cursor_codec),
        search=SearchService(
            SearchStore(factory, resolved_telemetry), cursor_codec, resolved_telemetry
        ),
        journal_analysis=JournalAnalysisService(stores.journal, SystemClock()),
        journal_finalize=JournalFinalizeService(stores.journal, SystemClock()),
        activity=ActivityService(activity_store, cursor_codec),
        lifecycle=create_lifecycle_service(factory, resolved_telemetry, settings),
        operation_status=_create_operation_status(factory, resolved_telemetry),
        process_runs=ProcessRunService(stores.work, tasks, SystemClock(), activity_ledger),
        ai_plans=ai_services.plans,
        ai_runs=ai_services.runs,
        ai_server_runs=ai_services.server_runs,
        automation_registry=automations.registry,
        automation_runs=automations.runs,
        automation_suggestions=automations.suggestions,
        automation_activity=automations.activity,
        automation_report=automations.report,
        health=create_health(factory, settings, resolved_telemetry),
        triage=_create_triage(settings, stores, factory, resolved_telemetry, tasks, cursor_codec),
        day_pace=DayPaceService(
            SqlDayPaceStore(factory, resolved_telemetry), SystemClock(), settings.owner_zone
        ),
        open_view=_open_view(factory, resolved_telemetry, tasks, projects, contexts, contacts),
        ready_conversations=_create_ready_service(
            factory,
            settings,
            resolved_telemetry,
            (work_lists, contacts, shopping, journal_day, automations.activity),
            priorities,
        ),
        communications=_create_communications(factory, settings, resolved_telemetry, cursor_codec),
        priorities=priorities,
        library=_create_library(factory, settings, resolved_telemetry, cursor_codec),
        review=_create_review(factory, settings, resolved_telemetry),
        companion_devices=companion_devices,
        pairing_requests=PairingRequestService(CompanionDeviceStore(factory), auth_service),
        push_subscriptions=PushSubscriptionService.from_settings(
            SqlPushSubscriptionStore(factory), settings
        ),
        reminders=ReminderService(
            SqlReminderStore(factory), reminder_policy(settings), locale=settings.mcp_app_locale
        ),
        webhook_tokens=webhook_tokens,
        connections=ConnectionService(auth_service, companion_devices, webhook_tokens),
        license=LicenseService(LicenseStore(factory), settings.license_public_key),
        memory=_memory_provider(settings),
        memory_store=memory_store,
        telemetry=resolved_telemetry,
    )

    return container
