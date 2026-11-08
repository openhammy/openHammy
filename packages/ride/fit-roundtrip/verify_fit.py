#!/usr/bin/env python3
"""Decode FIT files written by the FIT activity encoder (packages/ride/src/fit.ts) with three
independent decoders (fitdecode, fitparse and the official FIT SDK) and compare what they read with
the ride that was encoded.

Setup (disposable, outside the repository):
  python3 -m venv venv && venv/bin/pip install -r packages/ride/fit-roundtrip/requirements.txt
Run (from the repository root):
  FIT_ROUND_TRIP_DIR=$DIR npm test --workspace @openhammy/ride -- fitRoundTrip
  venv/bin/python packages/ride/fit-roundtrip/verify_fit.py $DIR

The expected values are recomputed here from the ride's raw samples (`*.ride.json`), never taken
from the encoder: a sample that does not advance the workout clock is a paused repeat and is not
a record; averages, maxima and work come from the readings that were recorded.
"""
import json
import math
import sys
from datetime import timezone
from pathlib import Path

import fitdecode
import fitparse
from garmin_fit_sdk import Decoder, Stream

FIT_EPOCH = 631065600
failures = []


def check(name, condition, detail=""):
    if not condition:
        failures.append(f"{name}: {detail}")
    print(("ok   " if condition else "FAIL ") + name + ("" if condition else f"  {detail}"))


def expected(ride):
    ridden, previous = [], None
    for s in ride["samples"]:
        e = s.get("elapsed")
        if e is not None:
            if previous is not None and e <= previous:
                continue
            previous = e
        ridden.append(s)
    def vals(key):
        return [s[key] for s in ridden if key in s]
    def mean(v):
        return sum(v) / len(v) if v else None
    # Work: each sample after the first covers the seconds since the previous one (at most 2 s).
    covered = work = 0.0
    prev = None
    for s in ridden:
        if prev is not None and s.get("elapsed") is not None:
            dt = s["elapsed"] - prev
            if dt <= 2:
                if "power" in s:
                    covered += dt
                    work += s["power"] * dt
        if s.get("elapsed") is not None:
            prev = s["elapsed"]
    duration = max((s["elapsed"] for s in ridden if s.get("elapsed") is not None), default=0) - (
        ridden[0].get("elapsed") or 0
    )
    return {
        "records": ridden,
        "power": vals("power"), "heartRate": vals("heartRate"), "cadence": vals("cadence"),
        "mean": mean, "duration": duration,
        "work": work if duration > 0 and covered >= 0.95 * duration else None,
    }


def fit_ts(unix):
    return math.floor(unix) - FIT_EPOCH


def verify(fit_path, ride):
    name = fit_path.stem
    exp = expected(ride)
    n = len(exp["records"])

    # 1. fitdecode (checks both CRCs while reading).
    with fitdecode.FitReader(str(fit_path), check_crc=fitdecode.CrcCheck.RAISE) as reader:
        frames = [f for f in reader if isinstance(f, fitdecode.FitDataMessage)]
    by = {}
    for f in frames:
        by.setdefault(f.name, []).append(f)
    recs = by["record"]
    check(f"{name} fitdecode: record count", len(recs) == n, f"{len(recs)} != {n}")
    check(f"{name} fitdecode: file_id is an activity", by["file_id"][0].get_value("type") == "activity")
    for i, (r, s) in enumerate(zip(recs, exp["records"])):
        for key, field in (("power", "power"), ("heartRate", "heart_rate"), ("cadence", "cadence")):
            has = r.has_field(field) and r.get_value(field) is not None
            if key in s:
                ok = has and r.get_value(field) == round(s[key])
            else:
                ok = not r.has_field(field)
            if not ok:
                check(f"{name} fitdecode: record {i} {field}", False,
                      f"got {r.get_value(field) if r.has_field(field) else 'absent'} want {s.get(key, 'absent')}")
                break
    else:
        check(f"{name} fitdecode: every record's power, heart rate and cadence match, absent stays absent", True)
    check(f"{name} fitdecode: no speed or distance in any record",
          not any(r.has_field("speed") or r.has_field("distance") or r.has_field("enhanced_speed") for r in recs))
    ts = [r.get_value("timestamp") for r in recs]
    first = ts[0].replace(tzinfo=timezone.utc) if ts[0].tzinfo is None else ts[0]
    check(f"{name} fitdecode: first record at the first sample's whole second (UTC)",
          first.timestamp() == math.floor(exp["records"][0]["t"]), f"{first.timestamp()} vs {exp['records'][0]['t']}")
    check(f"{name} fitdecode: timestamps strictly increase", all(a < b for a, b in zip(ts, ts[1:])))

    session = by["session"][0]
    check(f"{name} fitdecode: sport cycling / indoor_cycling",
          session.get_value("sport") == "cycling" and session.get_value("sub_sport") == "indoor_cycling")
    check(f"{name} fitdecode: timer time", abs(session.get_value("total_timer_time") - exp["duration"]) < 0.01,
          f"{session.get_value('total_timer_time')} vs {exp['duration']}")
    check(f"{name} fitdecode: elapsed >= timer", session.get_value("total_elapsed_time") >= session.get_value("total_timer_time"))
    for key, field_avg, field_max in (
        ("power", "avg_power", "max_power"),
        ("heartRate", "avg_heart_rate", "max_heart_rate"),
        ("cadence", "avg_cadence", "max_cadence"),
    ):
        v = exp[key]
        if v:
            check(f"{name} fitdecode: session {field_avg}/{field_max}",
                  session.get_value(field_avg) == round(sum(v) / len(v)) and session.get_value(field_max) == round(max(v)),
                  f"{session.get_value(field_avg)}/{session.get_value(field_max)} vs {sum(v)/len(v)}/{max(v)}")
        else:
            check(f"{name} fitdecode: session omits {field_avg}/{field_max}",
                  not session.has_field(field_avg) and not session.has_field(field_max))
    if exp["work"] is not None:
        check(f"{name} fitdecode: total_work", session.get_value("total_work") == round(exp["work"]),
              f"{session.get_value('total_work')} vs {exp['work']}")
    else:
        check(f"{name} fitdecode: total_work omitted when power coverage is short", not session.has_field("total_work"))
    if ride["ftp"] is not None:
        check(f"{name} fitdecode: threshold_power is the ride's FTP", session.get_value("threshold_power") == round(ride["ftp"]))
    else:
        # A ride without an FTP (the Ramp Test before one was entered) has no threshold, IF or TSS.
        check(f"{name} fitdecode: no threshold_power, IF or TSS without an FTP",
              not any(session.has_field(f) for f in ("threshold_power", "intensity_factor", "training_stress_score")))
        check(f"{name} fitdecode: normalized_power without an FTP", session.get_value("normalized_power") is not None)
    laps = by["lap"]
    check(f"{name} fitdecode: lap count matches session num_laps", len(laps) == session.get_value("num_laps"))
    # The fixtures' steps cover the whole workout, so lap timer times add up to the session's.
    check(f"{name} fitdecode: lap timer times add up to the session's",
          abs(sum(l.get_value("total_timer_time") for l in laps) - session.get_value("total_timer_time")) < 0.01)
    product = by["file_id"][0].get_value("product_name")
    check(f"{name} fitdecode: product name says simulated iff the ride was",
          product.endswith("(simulated)") == ride["simulated"], product)

    # 2. fitparse.
    ff = fitparse.FitFile(str(fit_path))
    prec = list(ff.get_messages("record"))
    check(f"{name} fitparse: record count", len(prec) == n, f"{len(prec)} != {n}")
    powers = [m.get_value("power") for m in prec]
    check(f"{name} fitparse: power per record",
          powers == [round(s["power"]) if "power" in s else None for s in exp["records"]])
    sess = list(ff.get_messages("session"))[0]
    check(f"{name} fitparse: session sport", sess.get_value("sport") == "cycling")

    # 3. Garmin FIT SDK (official).
    # The SDK's integrity check consumes the stream, so it gets its own decoder.
    checker = Decoder(Stream.from_file(str(fit_path)))
    check(f"{name} official sdk: is_fit", checker.is_fit())
    check(f"{name} official sdk: integrity (header and file CRC)", checker.check_integrity())
    messages, errors = Decoder(Stream.from_file(str(fit_path))).read(apply_scale_and_offset=True, convert_datetimes_to_dates=False,
                                    expand_sub_fields=True, merge_heart_rates=False)
    check(f"{name} official sdk: no decode errors", not errors, str(errors))
    check(f"{name} official sdk: record count", len(messages["record_mesgs"]) == n, str(len(messages["record_mesgs"])))
    check(f"{name} official sdk: power per record",
          [m.get("power") for m in messages["record_mesgs"]] == [round(s["power"]) if "power" in s else None for s in exp["records"]])
    check(f"{name} official sdk: heart rate per record",
          [m.get("heart_rate") for m in messages["record_mesgs"]] == [round(s["heartRate"]) if "heartRate" in s else None for s in exp["records"]])
    check(f"{name} official sdk: cadence per record",
          [m.get("cadence") for m in messages["record_mesgs"]] == [round(s["cadence"]) if "cadence" in s else None for s in exp["records"]])
    gs = messages["session_mesgs"][0]
    check(f"{name} official sdk: session timer time", abs(gs["total_timer_time"] - exp["duration"]) < 0.01)
    check(f"{name} official sdk: one activity message", len(messages["activity_mesgs"]) == 1)


def main(directory):
    directory = Path(directory)
    files = sorted(directory.glob("*.fit"))
    check("fixtures present", len(files) >= 3, str(files))
    for fit_path in files:
        verify(fit_path, json.loads(fit_path.with_suffix(".ride.json").read_text()))
    print()
    print("FAILURES:" if failures else "all checks passed", *failures, sep="\n")
    sys.exit(1 if failures else 0)


if __name__ == "__main__":
    main(sys.argv[1])
