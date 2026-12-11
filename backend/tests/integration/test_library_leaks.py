"""What the owner reads and learns stays in the library: no log, record, metric or memory has it.

Sources, pages and facts are written, refused, changed, answered, trashed and removed, and then
every place the text could go is searched for it: the logs, the audit rows, the replay records,
the domain events, the activity entries, the metric attributes, the spans and the error texts.
Nothing of the library is read into memory either.
"""

from __future__ import annotations

import json
from pathlib import Path

import pytest
from opentelemetry import metrics, trace
from opentelemetry.sdk.metrics import MeterProvider
from opentelemetry.sdk.metrics.export import InMemoryMetricReader
from opentelemetry.sdk.trace import TracerProvider
from opentelemetry.sdk.trace.export import SimpleSpanProcessor
from opentelemetry.sdk.trace.export.in_memory_span_exporter import InMemorySpanExporter
from sqlalchemy import text

import sidekick.memory
from sidekick.library.domain.capture import LineRange
from sidekick.library.domain.records import CapturedVia, ItemListView
from sidekick.lifecycle.domain import RecordKind
from sidekick.memory.domain import MemoryKind
from sidekick.shared.errors.core import SidekickError
from sidekick.shared.observability import OpenTelemetryAdapter
from tests.support.library_service import World, make_world, next_key
from tests.support.mcp_logging import (
    _all_logs,  # noqa: F401  (the `all_logs` fixture)
    _Collector,
)

pytestmark = pytest.mark.integration

TITLE = "LIB-TITLE-SENTINEL-4c1e"
HOST = "lib-host-sentinel-77aa.example"
PATH = "LIB-PATH-SENTINEL-93bd"
BODY = "LIB-BODY-SENTINEL-2f60"
SUMMARY = "LIB-SUMMARY-SENTINEL-b5d8"
CAPTURE = "LIB-CAPTURE-SENTINEL-e013"
TOPIC = "LIB-TOPIC-SENTINEL-6a49"
PROMPT = "LIB-PROMPT-SENTINEL-8c27"
ANSWER = "LIB-ANSWER-SENTINEL-d1f5"
PAGE = "LIB-PAGE-SENTINEL-30ee"
PAGE_TEXT = "LIB-PAGETEXT-SENTINEL-a8b2"
NOTE = "LIB-NOTE-SENTINEL-5e71"
QUERY = "LIB-QUERY-SENTINEL-c9d4"
SENTINELS = (
    TITLE, HOST, PATH, BODY, SUMMARY, CAPTURE, TOPIC, PROMPT, ANSWER, PAGE, PAGE_TEXT, NOTE, QUERY
)  # fmt: skip


def use_the_library(world: World, errors: list[str]) -> None:
    """Every write, read and refusal of the library, with a sentinel in each text."""

    library, review, actor = world.container.library, world.container.review, world.actor

    def refused(call: object) -> None:
        try:
            call()  # type: ignore[operator]
        except (SidekickError, ValueError) as error:
            errors.append(str(error))

    library.settings.update(actor, idempotency_key=next_key(), guide_note=NOTE)
    url = f"https://{HOST}/{PATH}?utm_source=x"
    saved = world.save(url, title=TITLE, body=f"{BODY} text", summary=SUMMARY, topics=(TOPIC,))
    world.save(url, body="Another text")
    refused(lambda: world.save(f"ftp://{HOST}/{PATH}"))
    refused(lambda: world.save(f"https://{HOST}/{PATH}", topics=(f"[{TOPIC}]",)))
    refused(lambda: world.save(title=TITLE, capture=" "))
    item_id, version = saved.view.head.id, saved.view.head.version
    raw = world.save(title=TITLE, capture=f"{CAPTURE}\nline two", via=CapturedVia.APP)
    library.items.process(
        actor,
        raw.view.head.id,
        expected_version=1,
        idempotency_key=next_key(),
        keep_lines=[LineRange(1, 1)],
    )
    refused(
        lambda: library.items.process(
            actor,
            raw.view.head.id,
            expected_version=9,
            idempotency_key=next_key(),
            keep_lines=[LineRange(1, 1)],
        )
    )
    library.items.update(
        actor, item_id, expected_version=version, idempotency_key=next_key(), title=f"{TITLE} 2"
    )
    library.items.get(actor, item_id, include_body=True)
    library.items.list_items(actor, ItemListView.READ_NEXT)
    library.items.list_topics(actor)
    library.items.search(actor, QUERY)
    library.items.search(actor, "sentinel")
    page = library.pages.save(
        actor,
        title=PAGE,
        body_markdown=f"{PAGE_TEXT} [[{TOPIC}]]",
        item_ids=(item_id,),
        idempotency_key=next_key(),
    )
    refused(
        lambda: library.pages.save(
            actor, title=PAGE.lower(), body_markdown=PAGE_TEXT, idempotency_key=next_key()
        )
    )
    library.pages.get(actor, page_id=page.page.id)
    facts = world.propose((PROMPT, ANSWER), (f"{PROMPT} 2", ANSWER), item_id=item_id)
    decided = world.accept(facts[0])
    world.accept(facts[1], accept=False)
    refused(lambda: world.accept(facts[0]))
    card_id = world.card_of(decided[0])
    world.answer(card_id)
    world.container.review.get_card(actor, card_id)
    review.get_review(actor)
    library.facts.set_trashed(
        actor,
        decided[0].fact.id,
        trashed=True,
        expected_version=decided[0].fact.version,
        idempotency_key=next_key(),
    )
    world.clock.advance(days=40)
    world.propose(("Later?", "Yes"))  # prunes what nobody accepted
    trashed = world.trash(RecordKind.LIBRARY_ITEM, item_id, world.item_version(item_id))
    world.container.lifecycle.list_trash(actor)
    world.restore(RecordKind.LIBRARY_ITEM, item_id, trashed.version)
    gone = world.trash(RecordKind.LIBRARY_ITEM, item_id, world.item_version(item_id))
    world.container.lifecycle.permanently_remove(
        actor,
        RecordKind.LIBRARY_ITEM,
        item_id,
        version=gone.version,
        idempotency_key=next_key(),
    )
    world.save(url)  # the address is free again


def test_no_text_of_the_library_reaches_a_log_a_record_a_metric_or_a_span(
    all_logs: _Collector, monkeypatch: pytest.MonkeyPatch
) -> None:
    spans = InMemorySpanExporter()
    tracer_provider = TracerProvider()
    tracer_provider.add_span_processor(SimpleSpanProcessor(spans))
    reader = InMemoryMetricReader()
    meter_provider = MeterProvider(metric_readers=[reader])
    # The adapter gets providers of its own: the process-wide ones can be set only once.
    monkeypatch.setattr(
        trace, "get_tracer", lambda name, *_, **__: tracer_provider.get_tracer(name)
    )
    monkeypatch.setattr(metrics, "get_meter", lambda name, *_, **__: meter_provider.get_meter(name))
    world = make_world(telemetry=OpenTelemetryAdapter())
    errors: list[str] = []
    use_the_library(world, errors)

    with world.container.session_factory.begin() as session:
        searched = {
            "audit": "SELECT coalesce(string_agg(t::text, ' '), '') FROM sidekick.audit_events t",
            "replays": "SELECT coalesce(string_agg(result::text || payload_hash, ' '), '') "
            "FROM sidekick.idempotency_operations",
            "events": "SELECT coalesce(string_agg(t::text, ' '), '') FROM sidekick.domain_events t",
            "activity": "SELECT coalesce(string_agg(t::text, ' '), '') "
            "FROM sidekick.activity_entries t",
        }
        found = {name: session.execute(text(sql)).scalar_one() for name, sql in searched.items()}
    metric_text = ""
    data = reader.get_metrics_data()
    if data is not None:
        metric_text = json.dumps(data.to_json(), default=str)
    span_text = " ".join(
        json.dumps(dict(span.attributes or {}), default=str) + span.name
        for span in spans.get_finished_spans()
    )
    # Not vacuous: the recorders saw the calls, the refusals happened, and the rows are there.
    assert len(errors) >= 4
    assert all(record.exc_info is None for record in all_logs.records)
    assert "library_item.saved" in found["audit"] and "library_fact.accepted" in found["audit"]
    assert "library_item.permanently_removed" in found["audit"]
    assert found["replays"].strip() and spans.get_finished_spans()
    assert "sidekick.library.changes" in metric_text
    places = {
        "logs": all_logs.rendered(),
        "metrics": metric_text,
        "spans": span_text,
        "errors": " ".join(errors),
        **found,
    }
    for sentinel in SENTINELS:
        for name, where in places.items():
            assert sentinel.lower() not in where.lower(), (sentinel, name)


def test_nothing_of_the_library_can_reach_the_memory() -> None:
    """The memory has four sources and the library is none of them."""

    assert {kind.value for kind in MemoryKind} == {"journal_entry", "contact", "project", "task"}
    package = Path(sidekick.memory.__file__).parent
    sources = sorted(package.rglob("*.py"))
    assert sources
    for path in sources:
        lowered = path.read_text(encoding="utf-8").lower()
        for word in ("library", "review_card", "libraryfact", "libraryitem", "librarypage"):
            assert word not in lowered, (path, word)


def test_an_actor_without_the_scopes_learns_nothing_of_the_text_from_the_refusal() -> None:
    world = make_world()
    saved = world.save(f"https://{HOST}/{PATH}", title=TITLE, body=BODY)
    blind = world.actor_with("tasks:read")
    for call in (
        lambda: world.container.library.items.get(blind, saved.view.head.id),
        lambda: world.container.library.items.search(blind, QUERY),
        lambda: world.container.library.facts.list_facts(blind),
        lambda: world.container.review.get_card(blind, saved.view.head.id),
    ):
        with pytest.raises(SidekickError) as caught:
            call()
        assert not any(sentinel in str(caught.value) for sentinel in SENTINELS)
