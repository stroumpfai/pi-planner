import asyncio
import json
from typing import Any, AsyncGenerator

from fastapi import Request

#: Events a stream may fall behind by before it is closed (security audit #8).
QUEUE_SIZE = 256
#: Streams one user may hold open at once. A page opens one to three; the oldest
#: goes when another would pass this, and a closed tab is only noticed at its
#: next ping, so the cap is generous and evicts rather than refuses.
MAX_STREAMS_PER_USER = 30

# Put in a queue to end its stream. The browser's EventSource reconnects by
# itself, and the client refetches everything the stream covers on reconnect
# (useSSE's onResync), so a closed stream loses nothing.
_CLOSE: dict[str, Any] = {"type": "__close__"}

_Queue = asyncio.Queue[dict[str, Any]]


def team_channel(team_id: str) -> str:
    """The broadcast channel for a team.

    Teams are a separate aggregate from projects and are edited without a project
    lock, so their events need their own channel. Prefixing keeps the two from
    colliding in the one keyspace the broadcaster has.
    """
    return f"team:{team_id}"


def _close(q: _Queue) -> None:
    """End *q*'s stream at its next read, whatever it had still to send."""
    while not q.empty():
        q.get_nowait()
    q.put_nowait(_CLOSE)


class EventBroadcaster:
    """In-process SSE broadcaster keyed by channel.

    A channel is a project's ``system_id`` or, for team data, ``team:<team_id>``
    (see ``team_channel``).

    Bounded on every side (security audit #8): each stream's queue holds at most
    :data:`QUEUE_SIZE` events, and one that falls further behind is closed rather
    than left to grow or to miss events silently; a user holds at most
    :data:`MAX_STREAMS_PER_USER` streams, their oldest closed to make room; and a
    channel nobody listens to holds no entry.
    """

    def __init__(self) -> None:
        self._queues: dict[str, list[_Queue]] = {}
        self._by_owner: dict[str, list[_Queue]] = {}

    def _subscribe(self, channel: str, owner: str | None = None) -> _Queue:
        q: _Queue = asyncio.Queue(maxsize=QUEUE_SIZE)
        self._queues.setdefault(channel, []).append(q)
        if owner is not None:
            streams = self._by_owner.setdefault(owner, [])
            streams.append(q)
            while len(streams) > MAX_STREAMS_PER_USER:
                _close(streams.pop(0))
        return q

    def _unsubscribe(self, channel: str, q: _Queue, owner: str | None = None) -> None:
        for key, index in ((channel, self._queues), (owner, self._by_owner)):
            if key is None:
                continue
            queues = index.get(key)
            if queues is None:
                continue
            if q in queues:
                queues.remove(q)
            if not queues:
                del index[key]

    async def broadcast(self, channel: str, event_type: str, data: dict[str, Any]) -> None:
        payload = {"type": event_type, "data": data}
        for q in self._queues.get(channel, ()):
            try:
                q.put_nowait(payload)
            except asyncio.QueueFull:
                # It stopped reading. Dropping one event would leave its page
                # showing a board that never was; closing makes it reconnect and
                # refetch.
                _close(q)

    async def stream(
        self, channel: str, request: Request, owner: str | None = None
    ) -> AsyncGenerator[str, None]:
        q = self._subscribe(channel, owner)
        try:
            yield f"data: {json.dumps({'type': 'connected'})}\n\n"
            while True:
                if await request.is_disconnected():
                    break
                try:
                    event = await asyncio.wait_for(q.get(), timeout=15.0)
                except asyncio.TimeoutError:
                    # A named event, not an SSE comment: comments are invisible to
                    # the browser's EventSource, and the client's watchdog needs to
                    # see the stream is alive to notice one that has silently died.
                    yield "event: ping\ndata: {}\n\n"
                    continue
                if event is _CLOSE:
                    break
                yield f"data: {json.dumps(event)}\n\n"
        finally:
            self._unsubscribe(channel, q, owner)


broadcaster = EventBroadcaster()
