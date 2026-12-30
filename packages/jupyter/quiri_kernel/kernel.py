"""The quiri kernel for Jupyter servers (JupyterLab, Notebook, VS Code, nbconvert, papermill, ...).

ipykernel speaks the Jupyter protocol; quiri itself runs in a Node.js process (server/server.mjs),
which this kernel starts and talks to through JSON lines on its stdin and stdout.
"""
from __future__ import annotations

import json
import os
import shutil
import subprocess
import threading
from pathlib import Path
from queue import Empty, Queue

from ipykernel.kernelbase import Kernel

from . import __version__

HERE = Path(__file__).parent
SERVER = HERE / "server" / "server.mjs"
RUN_PLAN_TARGET = "jupyter.run_plan"
REACTIVE_TARGET = "jupyterlab_reactive"  # jupyterlab-reactive's cell graph protocol (its PROTOCOL.md)


def find_node() -> str:
    """The Node.js to run quiri with: $QUIRI_NODE, else node on the PATH."""
    node = os.environ.get("QUIRI_NODE") or shutil.which("node")
    if not node:
        raise RuntimeError(
            "The quiri kernel needs Node.js 18 or later: install it, or set QUIRI_NODE to its path."
        )
    return node


class QuiriKernel(Kernel):
    implementation = "quiri-kernel"
    implementation_version = __version__
    language = "quiri"
    language_version = __version__
    language_info = {
        "name": "quiri",
        "version": __version__,
        "mimetype": "text/x-quiri",
        "file_extension": ".quiri",
        "codemirror_mode": "quiri",
    }
    banner = (
        f"quiri {__version__}: a typed functional language with row-typed records and effects, "
        "compiled to JavaScript. %help for help."
    )
    help_links = [{"text": "quiri", "url": "https://github.com/mmesch/quiri"}]

    def __init__(self, **kwargs):
        super().__init__(**kwargs)
        self._next_id = 0
        self._lines: Queue[str | None] = Queue()
        self._lock = threading.Lock()
        self._plan_comm: str | None = None
        self._start()
        self._register_comm()

    # ---- the Node process

    def _start(self) -> None:
        self._proc = subprocess.Popen(
            [find_node(), str(SERVER)],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=None,  # Node's own messages go to the kernel's log
            text=True,
            encoding="utf-8",
            bufsize=1,
            cwd=os.getcwd(),
        )
        threading.Thread(target=self._read, daemon=True).start()

    def _read(self) -> None:
        assert self._proc.stdout is not None
        for line in self._proc.stdout:
            self._lines.put(line)
        self._lines.put(None)  # the process ended

    def _request(self, msg: dict, on_event=None) -> dict:
        """Send one request and wait for its reply; events before the reply go to on_event."""
        with self._lock:
            self._next_id += 1
            msg = {**msg, "id": self._next_id}
            if self._proc.poll() is not None:
                raise RuntimeError("the quiri process has stopped; restart the kernel")
            assert self._proc.stdin is not None
            self._proc.stdin.write(json.dumps(msg) + "\n")
            self._proc.stdin.flush()
            while True:
                try:
                    line = self._lines.get(timeout=1.0)
                except Empty:
                    if self._proc.poll() is not None:
                        raise RuntimeError("the quiri process stopped while running")
                    continue
                if line is None:
                    raise RuntimeError("the quiri process stopped while running")
                try:
                    event = json.loads(line)
                except json.JSONDecodeError:
                    continue
                if event.get("id") != msg["id"]:
                    continue
                if event.get("type") == "reply":
                    return event
                if on_event:
                    on_event(event)

    # ---- the debugger: the Node side answers (src/debug.ts); a cell with breakpoints runs to the end and the
    # debugger then stops in it as a replay, so a request never has to reach a cell that is still running

    @property
    def kernel_info(self):
        info = super().kernel_info
        features = [f for f in info.get("supported_features", []) if f != "debugger"] + ["debugger"]
        return {**info, "supported_features": features, "debugger": True, "inline_values": True}

    async def do_debug_request(self, msg):
        reply = self._request({"type": "debug", "data": msg})
        for event in reply.get("events") or []:
            self.send_response(self.iopub_socket, "debug_event", event, channel="control")
        return reply.get("reply") or {}

    # ---- requests

    def do_execute(self, code, silent, store_history=True, user_expressions=None, allow_stdin=False, *, cell_id=None, **kwargs):
        parent = self.get_parent() or {}
        meta = parent.get("metadata", {}) or {}
        cell_id = cell_id or meta.get("cellId")

        def on_event(event: dict) -> None:
            kind = event.get("type")
            if silent and kind not in ("plan", "reactive"):
                return
            if kind == "stream":
                self.send_response(self.iopub_socket, "stream", {"name": event["name"], "text": event["text"]})
            elif kind == "display":
                self.send_response(self.iopub_socket, "display_data", {"data": event["data"], "metadata": {}, "transient": {}})
            elif kind == "plan":
                self._send_plan(event["data"])
            elif kind == "reactive":
                self._send_reactive(event["data"])
            elif kind == "debug":
                self.send_response(self.iopub_socket, "debug_event", event["data"])

        try:
            reply = self._request(
                {
                    "type": "execute",
                    "code": code,
                    "cellId": cell_id,
                    "deleted": meta.get("deletedCells"),
                    "storeHistory": store_history,
                    "count": self.execution_count,
                },
                on_event,
            )
        except RuntimeError as e:
            reply = {"status": "error", "ename": "KernelError", "evalue": str(e), "traceback": [str(e)]}

        if reply.get("status") == "ok":
            return {"status": "ok", "execution_count": self.execution_count, "payload": [], "user_expressions": {}}
        content = {
            "ename": reply.get("ename", "Error"),
            "evalue": reply.get("evalue", ""),
            "traceback": reply.get("traceback", []),
        }
        if not silent:
            self.send_response(self.iopub_socket, "error", content)
        return {"status": "error", "execution_count": self.execution_count, **content}

    def do_complete(self, code, cursor_pos):
        cursor = len(code) if cursor_pos is None else cursor_pos
        try:
            reply = self._request({"type": "complete", "code": code, "cursor": cursor})
        except RuntimeError:
            return {"status": "ok", "matches": [], "cursor_start": cursor, "cursor_end": cursor, "metadata": {}}
        reply.pop("id", None)
        reply.pop("type", None)
        return reply

    def do_inspect(self, code, cursor_pos, detail_level=0, omit_sections=()):
        # cursor_pos -1 carries a JSON-RPC message for quiri's language service (the editor features
        # of the quiri-jupyter extension use it); otherwise hover and go to definition
        try:
            reply = self._request({"type": "inspect", "code": code, "cursor": cursor_pos})
        except RuntimeError:
            return {"status": "ok", "found": False, "data": {}, "metadata": {}}
        reply.pop("id", None)
        reply.pop("type", None)
        return reply

    def do_is_complete(self, code):
        return {"status": "complete"}

    def do_shutdown(self, restart):
        try:
            if self._proc.stdin:
                self._proc.stdin.close()
            self._proc.wait(timeout=3)
        except Exception:
            self._proc.kill()
        return {"status": "ok", "restart": restart}

    # ---- run plans: a front end that knows them opens a comm and sends its code cells; the kernel
    # answers with plans (what to run first, what to run again) and previews (see RUN_PLAN.md)

    def _register_comm(self) -> None:
        # the same wiring as ipykernel's own kernel: a comm manager that handles the comm messages
        from ipykernel.comm import CommManager

        self.comm_manager = CommManager(parent=self, kernel=self)
        for msg_type in ("comm_open", "comm_msg", "comm_close"):
            self.shell_handlers[msg_type] = getattr(self.comm_manager, msg_type)
        self.comm_manager.register_target(RUN_PLAN_TARGET, self._on_comm_open)
        self.comm_manager.register_target(REACTIVE_TARGET, self._on_reactive_open)

    # ---- jupyterlab-reactive: the notebook sends its cells; the kernel reports facts (the Node side
    # computes them, replies.ts Reactive) and, after each run, which names changed

    def _on_reactive_open(self, comm, open_msg) -> None:
        self._reactive_comm = comm
        comm.on_msg(lambda msg: self._on_reactive_data(msg["content"]["data"]))
        comm.on_close(lambda msg: self._close_reactive())
        reply = self._request({"type": "reactive-open", "data": open_msg["content"].get("data") or {}})
        for m in reply.get("messages") or []:
            self._send_reactive(m)

    def _on_reactive_data(self, data: dict) -> None:
        if isinstance(data, dict) and data.get("type") == "cells":
            reply = self._request({"type": "reactive-cells", "cells": data.get("cells") or []})
            for m in reply.get("messages") or []:
                self._send_reactive(m)

    def _close_reactive(self) -> None:
        self._reactive_comm = None
        self._request({"type": "reactive-close"})

    def _send_reactive(self, data: dict) -> None:
        comm = getattr(self, "_reactive_comm", None)
        if comm is not None:
            comm.send(data)

    def _on_comm_open(self, comm, open_msg) -> None:
        self._plan_comm_obj = comm
        self._plan_comm = comm.comm_id
        comm.on_msg(lambda msg: self._on_plan_data(msg["content"]["data"]))
        comm.on_close(lambda msg: setattr(self, "_plan_comm", None))
        self._on_plan_data(open_msg["content"].get("data") or {})

    def _on_plan_data(self, data: dict) -> None:
        if not isinstance(data, dict) or data.get("type") != "cells" or not isinstance(data.get("cells"), list):
            return
        reply = self._request({"type": "cells", "cells": data["cells"]})
        if reply.get("preview"):
            self._send_plan(reply["preview"])

    def _send_plan(self, data: dict) -> None:
        if self._plan_comm:
            self._plan_comm_obj.send(data)
        else:
            display_id = "quiri-run-plan-" + str(data.get("type"))
            self.send_response(
                self.iopub_socket,
                "update_display_data",
                {"data": {"application/vnd.jupyter.run-plan+json": data}, "metadata": {}, "transient": {"display_id": display_id}},
            )
