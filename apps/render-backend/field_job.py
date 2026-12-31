"""Run one Rhizo request on private pipes, then discard the process.

The supervisor enforces the deadline and authenticates the state before use.
Both pipes carry a little-endian uint32 length, the request or response of
that length, then optional private state. State stays inside the backend.
"""

import json
import os
import struct
import sys

_LENGTH = struct.Struct("<I")
_MAX_MATRICES = 2 * 300**2 * 8  # two float64 matrices in the STO-3G orbital basis
_MAX_ARRAYS = (3 * 60_000 + 2 * 250_000) * 4
_MAX_PROFILE = 16_384
_EXIT = {400: 2, 413: 3, 422: 4, 410: 5}


def _limits():
    if sys.platform == "linux":
        import resource

        resource.setrlimit(resource.RLIMIT_CORE, (0, 0))
        _, hard = resource.getrlimit(resource.RLIMIT_AS)
        cap = 2 * 1024**3
        resource.setrlimit(
            resource.RLIMIT_AS, (cap if hard < 0 else min(hard, cap), hard)
        )
        if os.access("/dev/shm", os.W_OK):
            os.environ["TMPDIR"] = "/dev/shm"


def _frame(data):
    return _LENGTH.pack(len(data)) + data


def _json(data):
    return json.dumps(data, separators=(",", ":"), allow_nan=False).encode()


def _args(req):
    return req["numbers"], req["positions"], req["charge"], req["multiplicity"]


def _read(stream, server):
    prefix = stream.read(_LENGTH.size)
    if len(prefix) != _LENGTH.size:
        raise server.FieldError(400, "Missing length.")
    size = _LENGTH.unpack(prefix)[0]
    if size > server.MAX_BODY:
        raise server.FieldError(413, "Request too large.")
    raw = stream.read(size)
    if len(raw) != size:
        raise server.FieldError(400, "Truncated request.")
    req = server._parse(raw)
    if req["schema"] == server.SCHEMA:
        if stream.read(1):
            raise server.FieldError(400, "Unexpected state.")
        return req, None
    limit = _LENGTH.size + server.MAX_BODY + _MAX_MATRICES
    state = stream.read(limit + 1)
    if len(state) > limit:
        raise server.FieldError(413, "State too large.")
    return req, state


def _job(stream, server):
    req, state = _read(stream, server)
    from lupine_distill import fields

    if state is None:
        result, matrices = fields.calculate_with_state(*_args(req))
        metadata, arrays = server._pack(result)
        header = _json(
            {"schema": server.SCHEMA, "input": req, **metadata, "cached": False}
        )
        if len(header) > server.MAX_BODY or len(arrays) > _MAX_ARRAYS:
            raise RuntimeError("Invalid result size.")
        if len(matrices) != 16 * fields.orbital_count(req["numbers"]) ** 2:
            raise RuntimeError("Invalid state size.")
        return _frame(header) + arrays, _frame(_json(req)) + matrices

    # The private state contains only a framed geometry JSON and two raw
    # matrices. Revalidate their exact shape before passing them to PySCF.
    import numpy as np

    try:
        size = _LENGTH.unpack_from(state)[0]
        if size > server.MAX_BODY:
            raise ValueError
        end = _LENGTH.size + size
        geometry = server._parse(state[_LENGTH.size : end])
        matrices = state[end:]
        if (
            geometry["schema"] != server.SCHEMA
            or len(matrices) != 16 * fields.orbital_count(geometry["numbers"]) ** 2
            or not np.isfinite(np.frombuffer(matrices, dtype=np.float64)).all()
        ):
            raise ValueError
    except (server.FieldError, ValueError, struct.error):
        raise server.FieldError(410, "Invalid state.") from None
    result = fields.probe_fields(*_args(geometry), matrices, req["probes"])
    response = _json({**req, **result})
    if len(response) > _MAX_PROFILE:
        raise RuntimeError("Invalid profile size.")
    return response, b""


def main():
    # Native library output can include coordinates. Keep a private reply
    # descriptor and silence both standard descriptors before importing Rhizo.
    with os.fdopen(os.dup(1), "wb") as reply, open(os.devnull, "wb") as sink:
        os.dup2(sink.fileno(), 1)
        os.dup2(sink.fileno(), 2)
        _limits()
        from lupine_distill import field_server as server

        server._thread_limits()
        try:
            response, state = _job(sys.stdin.buffer, server)
        except server.FieldError as error:
            return _EXIT.get(error.status, 1)
        except (RuntimeError, ValueError):
            return _EXIT[422]
        reply.write(_frame(response))
        reply.write(state)
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except OSError:
        # Even a pipe setup or write failure must not leak a diagnostic.
        sys.exit(1)
