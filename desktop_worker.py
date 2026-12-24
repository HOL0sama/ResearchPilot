"""Desktop transport: in-process ASGI requests over a private pair of pipes."""

import asyncio
import json
import sys
import traceback

# Reserve stdout for protocol frames even if an imported library logs a warning.
out = sys.stdout.buffer
sys.stdout = sys.stderr

import httpx
from app import app, lifespan


def emit(**frame):
    out.write(json.dumps(frame, ensure_ascii=False).encode("utf-8") + b"\n")
    out.flush()


async def serve():
    transport = httpx.ASGITransport(app=app)
    async with lifespan(app), httpx.AsyncClient(
        transport=transport, base_url="http://127.0.0.1", headers={"X-Pilot": "1"}
    ) as client:
        tasks = set()

        async def handle(message):
            key = message["id"]
            try:
                route = message["path"]
                if not route.startswith("/api/"):
                    raise ValueError("Invalid desktop route")
                method = message["method"]
                response = await client.request(
                    method,
                    route,
                    content=message.get("body", "").encode("utf-8"),
                    headers={"Content-Type": "application/json"},
                )
                emit(
                    id=key,
                    status=response.status_code,
                    body=response.text,
                    mime=response.headers.get("content-type", "application/json"),
                )
            except Exception:
                traceback.print_exc()
                emit(
                    id=key,
                    status=500,
                    body='{"detail":"本地请求失败，请检查应用日志"}',
                    mime="application/json",
                )

        emit(ready=True)
        while line := await asyncio.to_thread(sys.stdin.buffer.readline):
            task = asyncio.create_task(handle(json.loads(line)))
            tasks.add(task)
            task.add_done_callback(tasks.discard)
        if tasks:
            await asyncio.gather(*tasks, return_exceptions=True)


if __name__ == "__main__":
    asyncio.run(serve())
