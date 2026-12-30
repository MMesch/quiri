"""The quiri kernel for Jupyter servers, driven through jupyter_client like any front end would."""
import json
import os
import sys
from pathlib import Path

import pytest
from jupyter_client.manager import start_new_kernel

HERE = Path(__file__).parent
PKG = HERE.parent


@pytest.fixture(scope="module")
def kernel(tmp_path_factory):
    # a kernel spec that runs this source checkout's kernel with this Python
    base = tmp_path_factory.mktemp("jupyter")
    (base / "kernels" / "quiri").mkdir(parents=True)
    (base / "kernels" / "quiri" / "kernel.json").write_text(json.dumps({
        "argv": [sys.executable, "-m", "quiri_kernel", "-f", "{connection_file}"],
        "display_name": "quiri", "language": "quiri",
        "env": {"PYTHONPATH": str(PKG)},
    }))
    work = tmp_path_factory.mktemp("work")
    (work / "data.csv").write_text("x,y\n1,2\n3,4\n")
    os.environ["JUPYTER_PATH"] = str(base)
    km, kc = start_new_kernel(kernel_name="quiri", cwd=str(work), startup_timeout=60)
    yield kc
    kc.stop_channels()
    km.shutdown_kernel(now=True)


def run(kc, code):
    """Execute code; return the reply content and the iopub messages it caused."""
    msg_id = kc.execute(code)
    reply = kc.get_shell_msg(timeout=60)
    while reply["parent_header"].get("msg_id") != msg_id:
        reply = kc.get_shell_msg(timeout=60)
    outputs = []
    while True:
        m = kc.get_iopub_msg(timeout=30)
        if m["parent_header"].get("msg_id") != msg_id:
            continue
        if m["msg_type"] == "status" and m["content"]["execution_state"] == "idle":
            break
        outputs.append(m)
    return reply["content"], outputs


def texts(outputs):
    out = []
    for m in outputs:
        c = m["content"]
        if m["msg_type"] == "stream":
            out.append(c["text"])
        elif m["msg_type"] in ("display_data", "execute_result"):
            out.append(c["data"].get("text/plain", ""))
        elif m["msg_type"] == "error":
            out.append("ERROR " + c["evalue"])
    return "".join(out)


def test_kernel_info(kernel):
    kernel.kernel_info()
    info = kernel.get_shell_msg(timeout=30)["content"]
    assert info["language_info"]["name"] == "quiri"
    assert info["implementation"] == "quiri-kernel"


def test_values_and_types(kernel):
    reply, out = run(kernel, "x := 6 * 7\nx")
    assert reply["status"] == "ok"
    assert "42" in texts(out)


def test_print_goes_to_the_cell(kernel):
    reply, out = run(kernel, 'print "hello"')
    assert reply["status"] == "ok"
    assert "hello" in texts(out)


def test_type_error_is_an_error_reply(kernel):
    reply, out = run(kernel, 'y := 1 + "a"')
    assert reply["status"] == "error"
    assert any(m["msg_type"] == "error" for m in out)


def test_definitions_persist(kernel):
    run(kernel, "double n := n * 2")
    reply, out = run(kernel, "double 21")
    assert reply["status"] == "ok" and "42" in texts(out)


def test_reads_files_from_its_folder(kernel):
    reply, out = run(kernel, 'import frames (readCsv)\nt <- readCsv "data.csv"\nt')
    assert reply["status"] == "ok", texts(out)
    assert any("text/html" in m["content"].get("data", {}) for m in out if m["msg_type"] == "display_data")


def test_complete_and_inspect(kernel):
    kernel.complete("doub", 4)
    c = kernel.get_shell_msg(timeout=30)["content"]
    assert "double" in c["matches"]
    kernel.inspect("double", 3)
    i = kernel.get_shell_msg(timeout=30)["content"]
    assert i["found"] and "Num" in i["data"]["text/plain"]


def test_language_service_channel(kernel):
    # the editor features send JSON-RPC through inspect with cursor -1
    msg = {"jsonrpc": "2.0", "id": 1, "method": "textDocument/hover",
           "params": {"textDocument": {"uri": "cell:a"}, "position": {"line": 0, "character": 1}}}
    kernel.inspect(json.dumps(msg), -1)
    i = kernel.get_shell_msg(timeout=30)["content"]
    assert i["found"] and "application/vnd.quiri.lsp+json" in i["data"]


def test_apps_show_a_note(kernel):
    reply, out = run(kernel, 'import ui\nui.text "an app"')
    assert reply["status"] == "ok", texts(out)
    shown = [m["content"]["data"] for m in out if m["msg_type"] == "display_data"]
    assert shown and all("application/vnd.quiri.app+json" not in d for d in shown)
    assert any("interactive quiri app" in d.get("text/html", "").lower() for d in shown)


def comm_messages(kc, timeout=10):
    """The comm messages on iopub until it is quiet."""
    out = []
    while True:
        try:
            m = kc.get_iopub_msg(timeout=timeout)
        except Exception:
            return out
        timeout = 1
        if m["msg_type"] == "comm_msg":
            out.append(m["content"]["data"])


def test_jupyterlab_reactive_protocol(kernel):
    """jupyterlab-reactive's comm: hello and facts for the cells, then a report after each run."""
    cells = [{"id": "r1", "kind": "code", "source": "rx := 2"}, {"id": "r2", "kind": "code", "source": "ry := rx * 10"}]
    msg = kernel.session.msg("comm_open", {"comm_id": "reactive-1", "target_name": "jupyterlab_reactive",
                                           "data": {"type": "open", "version": 1, "cells": cells}})
    kernel.shell_channel.send(msg)
    got = comm_messages(kernel)
    assert got[0]["type"] == "hello" and got[0]["names"] == "page" and got[0]["reports"] is True
    facts = {f["id"]: f for f in got[1]["cells"]}
    assert facts["r1"]["defines"] == ["rx"] and facts["r2"]["uses"] == ["rx"]

    def run_cell(cell_id, code):
        msg = kernel.session.msg("execute_request", {"code": code, "silent": False, "store_history": True,
                                                     "user_expressions": {}, "allow_stdin": False})
        msg["metadata"] = {"cellId": cell_id}
        kernel.shell_channel.send(msg)
        return [m for m in comm_messages(kernel) if m.get("type") == "report"]

    assert run_cell("r1", "rx := 2") == []  # the first run: what changed is unknown, no report
    assert run_cell("r1", "rx := 3") == [{"type": "report", "cell": "r1", "changed": ["rx"]}]
    assert run_cell("r1", "rx := 1 + 2") == [{"type": "report", "cell": "r1", "changed": []}]
    # an edit: facts for the cell whose source is new
    kernel.shell_channel.send(kernel.session.msg("comm_msg", {"comm_id": "reactive-1", "data": {
        "type": "cells", "cells": [cells[0], {"id": "r2", "kind": "code", "source": "ry := rx * 20"}]}}))
    got = comm_messages(kernel)
    assert [f["id"] for f in got[0]["cells"]] == ["r2"]


def test_debugger(kernel):
    """The Jupyter Debug Protocol: breakpoints, a replayed stop, stepping, variables, values beside lines."""
    seq = [0]
    events = []

    def dap(command, **arguments):
        seq[0] += 1
        msg = kernel.session.msg("debug_request", {"type": "request", "seq": seq[0], "command": command,
                                                   "arguments": arguments})
        kernel.control_channel.send(msg)
        while True:
            reply = kernel.control_channel.get_msg(timeout=30)
            if reply["parent_header"].get("msg_id") == msg["header"]["msg_id"]:
                break
        events.extend(iopub_debug_events(kernel, 1))
        return reply["content"]

    info = kernel.kernel_info()
    reply = kernel.get_shell_msg(timeout=30)
    while reply["msg_type"] != "kernel_info_reply":
        reply = kernel.get_shell_msg(timeout=30)
    assert "debugger" in reply["content"]["supported_features"]

    caps = dap("initialize", clientID="test", adapterID="quiri", linesStartAt1=True)
    assert caps["success"] and caps["body"]["supportsInlineValues"]
    assert dap("attach")["success"]
    code = "da := 2\ndb := da * 10\ndc := db + 1"
    path = dap("dumpCell", code=code)["body"]["sourcePath"]
    assert path.startswith("/quiri/cells/") and path.endswith(".qi")
    bp = dap("setBreakpoints", source={"path": path}, breakpoints=[{"line": 2}])
    assert bp["body"]["breakpoints"][0]["verified"]
    dap("configurationDone")

    # running the cell: it runs to the end, then the debugger stops at the breakpoint (line 2)
    msg = kernel.session.msg("execute_request", {"code": code, "silent": False, "store_history": True,
                                                 "user_expressions": {}, "allow_stdin": False})
    msg["metadata"] = {"cellId": "dbg1"}
    kernel.shell_channel.send(msg)
    stops = [e for e in iopub_debug_events(kernel, 10) if e["event"] == "stopped"]
    assert stops and stops[0]["body"]["reason"] == "breakpoint"
    frames = dap("stackTrace", threadId=1)["body"]["stackFrames"]
    assert frames[0]["line"] == 2 and frames[0]["source"]["path"] == path
    scopes = dap("scopes", frameId=frames[0]["id"])["body"]["scopes"]
    cell = dap("variables", variablesReference=scopes[0]["variablesReference"])["body"]["variables"]
    assert [(v["name"], v["value"]) for v in cell] == [("da", "2")]
    events.clear()
    dap("next", threadId=1)
    assert [e["event"] for e in events] == ["continued", "stopped"]
    cell = dap("variables", variablesReference=scopes[0]["variablesReference"])["body"]["variables"]
    assert [v["name"] for v in cell] == ["da", "db"]
    # values beside lines: as of the stop, and after the run
    at_stop = dap("inlineValues", cellId="dbg1", frameId=1)["body"]["values"]
    assert [v["line"] for v in at_stop] == [1, 2]
    events.clear()
    dap("continue", threadId=1)
    assert [e["event"] for e in events] == ["continued"]
    after = dap("inlineValues", cellId="dbg1")["body"]
    # text and fullText: the value alone (the line already starts with its name); name: the name
    assert [(v["line"], v["text"], v["fullText"], v.get("name")) for v in after["values"]] == [
        (1, "2", "2", "da"), (2, "20", "20", "db"), (3, "21", "21", "dc")]
    assert after["executionCount"]
    assert dap("disconnect")["success"]


def iopub_debug_events(kc, timeout=2):
    out = []
    while True:
        try:
            m = kc.get_iopub_msg(timeout=timeout)
        except Exception:
            return out
        timeout = 0.5
        if m["msg_type"] == "debug_event":
            out.append(m["content"])
