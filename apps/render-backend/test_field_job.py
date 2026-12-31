"""Exercise the production pipe protocol with the real Rhizo solver."""

import json
import math
import struct
import subprocess
import sys
import unittest
from pathlib import Path

H2 = {
    "schema": "lupine.fields.v1",
    "numbers": [1, 1],
    "positions": [[0, 0, 0], [0.74, 0, 0]],
    "charge": 0,
    "multiplicity": 1,
}
PROBE = {
    "schema": "lupine.probes.v1",
    "calculationId": "b" * 32,
    "probes": [[0, 0, 0], [0.37, 0, 0], [0.74, 0, 0]],
}


def frame(value):
    data = value if isinstance(value, bytes) else json.dumps(value).encode()
    return struct.pack("<I", len(data)) + data


def split(data):
    end = 4 + struct.unpack_from("<I", data)[0]
    if end > len(data):
        raise ValueError("Truncated output")
    return data[4:end], data[end:]


class FieldJobTests(unittest.TestCase):
    def invoke(self, packet, expected=0):
        result = subprocess.run(
            [sys.executable, "-B", "-m", "field_job"],
            cwd=Path(__file__).parent,
            input=packet,
            capture_output=True,
            timeout=30,
            check=False,
        )
        self.assertEqual(result.returncode, expected)
        self.assertEqual(len(result.stderr), 0)
        if expected != 0:
            self.assertEqual(len(result.stdout), 0)
            return None
        return split(result.stdout)

    def test_field_envelope_and_direct_probes_across_processes(self):
        result, state = self.invoke(frame(H2))
        self.assertLessEqual(len(result), 2_785_540)
        self.assertLessEqual(len(state), 1_505_540)
        header, arrays = split(result)
        metadata = json.loads(header)
        self.assertEqual(metadata["input"], H2)
        self.assertEqual(metadata["schema"], H2["schema"])
        self.assertFalse(metadata["cached"])
        self.assertNotIn("calculationId", metadata)
        self.assertIn("DF-RHF/STO-3G", metadata["method"])
        self.assertAlmostEqual(metadata["energyHartree"], -1.1167833, places=6)
        count = 3 * metadata["pointCount"] + 2 * math.prod(metadata["shape"])
        self.assertEqual(len(arrays), 4 * count)
        self.assertTrue(
            all(math.isfinite(x) for (x,) in struct.iter_unpack("<f", arrays))
        )

        geometry, matrices = split(state)
        self.assertEqual(json.loads(geometry), H2)
        self.assertEqual(len(matrices), 2 * 2**2 * 8)
        reply, tail = self.invoke(frame(PROBE) + state)
        self.assertEqual(tail, b"")
        self.assertLessEqual(len(reply), 16_384)
        profile = json.loads(reply)
        self.assertEqual(profile.keys(), {*PROBE, "potential", "deformation"})
        for key, value in PROBE.items():
            self.assertEqual(profile[key], value)
        self.assertIsNone(profile["potential"][0])
        self.assertIsNone(profile["potential"][2])
        self.assertAlmostEqual(profile["potential"][1], 24.3610004, places=5)
        self.assertAlmostEqual(profile["deformation"][1], 0.29424866, places=6)

    def test_invalid_framing_and_requests_fail_silently(self):
        for packet, status in [
            (b"\x01", 2),
            (frame(H2)[:-1], 2),
            (frame(H2) + b"unexpected", 2),
            (frame(b'{"schema":"private","schema":"duplicate"}'), 2),
            (struct.pack("<I", 65_537), 3),
            (frame(dict(H2, multiplicity=2)), 4),
            (frame(dict(PROBE, probes=[[0, 0, 0]] * 65)), 4),
            (frame(PROBE) + bytes(1_505_541), 3),
        ]:
            with self.subTest(size=len(packet), status=status):
                self.invoke(packet, status)

    def test_invalid_state_fails_silently(self):
        for state in [
            b"",
            frame(PROBE) + bytes(64),
            frame(dict(H2, charge=2)) + bytes(64),
            frame(H2) + bytes(63),
            frame(H2) + bytes(65),
            frame(H2) + struct.pack("=d", math.nan) + bytes(56),
        ]:
            with self.subTest(size=len(state)):
                self.invoke(frame(PROBE) + state, 5)


if __name__ == "__main__":
    unittest.main()
