#!/usr/bin/env python3
"""Decode FIT files written by the FIT activity encoder (packages/ride/src/fit.ts) and by the FIT
workout encoder (packages/ride/src/fitWorkout.ts) with three independent decoders (fitdecode,
fitparse and the official FIT SDK) and compare what they read with the ride or workout that was
encoded.

Setup (disposable, outside the repository):
  python3 -m venv venv && venv/bin/pip install -r packages/ride/fit-roundtrip/requirements.txt
Run (from the repository root):
  FIT_ROUND_TRIP_DIR=$DIR npm test --workspace @openhammy/ride -- fitRoundTrip
  venv/bin/python packages/ride/fit-roundtrip/verify_fit.py $DIR

The expected values are recomputed here from the ride's raw samples (`*.ride.json`), never taken
from the encoder: a sample that does not advance the workout clock is a paused repeat and is not
a record; averages, maxima and work come from the readings that were recorded.

The workout files are in the `workouts` folder beside the rides, each with a `*.workout.json` that
lists the steps the workout is ridden as (repeats played out, ramps cut into one-minute steps), worked
out from the workout document and not from the encoder. Here the file's steps are played out again,
with their repeats, by this script's own reading of the FIT repeat step, and compared with that list.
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


def play_out(steps):
    """The time steps a head unit rides, from the workout_step messages: a step with duration type
    repeat_until_steps_cmplt sends the workout back to step `duration_value` until it has run
    `target_value` times. A repeat starts again when an outer repeat comes round."""
    ridden, remaining, at = [], {}, 0
    while at < len(steps):
        step = steps[at]
        if step["duration_type"] == "repeat_until_steps_cmplt":
            left = remaining.get(at, step["target_value"]) - 1
            if left > 0:
                remaining[at] = left
                at = step["duration_value"]
                continue
            remaining.pop(at, None)
        else:
            ridden.append(step)
        at += 1
        if len(ridden) > 100000:
            raise RuntimeError("repeat does not end")
    return ridden


def cut_name(name, limit=63):
    """The workout name as the encoder writes it: whole characters that fit in 63 bytes."""
    out, size = "", 0
    for character in name:
        size += len(character.encode())
        if size > limit:
            break
        out += character
    return out


def verify_workout(fit_path, spec):
    name = fit_path.stem
    half_unit = 0.25 + 1e-9

    # 1. fitdecode (checks both CRCs while reading).
    with fitdecode.FitReader(str(fit_path), check_crc=fitdecode.CrcCheck.RAISE) as reader:
        frames = [f for f in reader if isinstance(f, fitdecode.FitDataMessage)]
    check(f"{name} fitdecode: only file_id, workout and workout_step messages, in that order",
          [f.name for f in frames] == ["file_id", "workout"] + ["workout_step"] * (len(frames) - 2) and len(frames) > 2,
          str([f.name for f in frames][:6]))
    file_id, workout, steps = frames[0], frames[1], frames[2:]
    check(f"{name} fitdecode: file_id is a workout", file_id.get_value("type") == "workout")
    check(f"{name} fitdecode: cycling, indoor cycling",
          workout.get_value("sport") == "cycling" and workout.get_value("sub_sport") == "indoor_cycling")
    check(f"{name} fitdecode: workout name", workout.get_value("wkt_name") == cut_name(spec["name"]),
          f"{workout.get_value('wkt_name')!r} vs {spec['name']!r}")
    check(f"{name} fitdecode: num_valid_steps is the number of steps", workout.get_value("num_valid_steps") == len(steps))
    check(f"{name} fitdecode: message_index counts from 0",
          [s.get_value("message_index") for s in steps] == list(range(len(steps))))

    def raw(step):
        return {
            "duration_type": step.get_value("duration_type"),
            "duration_value": step.get_value("duration_time") * 1000 if step.has_field("duration_time") else step.get_value("duration_step") if step.has_field("duration_step") else None,
            "target_value": step.get_value("repeat_steps") if step.has_field("repeat_steps") else None,
            "low": step.get_value("custom_target_power_low") if step.has_field("custom_target_power_low") else None,
            "high": step.get_value("custom_target_power_high") if step.has_field("custom_target_power_high") else None,
            "step": step,
        }

    ridden = play_out([raw(s) for s in steps])
    expected = spec["steps"]
    check(f"{name} fitdecode: played out, the file has the workout's {len(expected)} steps", len(ridden) == len(expected),
          f"{len(ridden)} vs {len(expected)}")
    problems = []
    for index, (got, want) in enumerate(zip(ridden, expected)):
        step = got["step"]
        low, high = got["low"], got["high"]
        if got["duration_type"] != "time" or round(got["duration_value"]) != round(want["seconds"] * 1000):
            problems.append(f"step {index}: duration {got['duration_value']} vs {want['seconds']} s")
        elif step.get_value("target_type") != "power" or low is None or high is None or low > high:
            problems.append(f"step {index}: power band {low}..{high}")
        elif spec["relative"]:
            middle, target = (low + high) / 2, want["target"] * 100
            if not (0 <= low and high <= 1000) or abs(middle - target) > half_unit:
                problems.append(f"step {index}: band {low}..{high} vs {target} % of FTP")
            elif low > 0 and high < 1000 and abs((high - low) / 2 - spec["tolerance"] * middle) > 1:
                problems.append(f"step {index}: band {low}..{high} is not the tolerance around {middle}")
        else:
            middle, target = (low + high) / 2 - 1000, want["target"]
            if not low > 1000 or abs(middle - target) > half_unit:
                problems.append(f"step {index}: band {low}..{high} vs {target} W")
            elif low > 1001 and abs((high - low) / 2 - spec["tolerance"] * middle) > 1:
                problems.append(f"step {index}: band {low}..{high} is not the tolerance around {middle} W")
        extra = spec.get("extras", {}).get(str(index), {})
        if "name" in extra and step.get_value("wkt_step_name", fallback=None) != extra["name"]:
            problems.append(f"step {index}: name {step.get_value('wkt_step_name', fallback=None)!r}")
        if "cadence" in extra and not (
            step.get_value("secondary_target_type", fallback=None) == "cadence"
            and [step.get_value("secondary_custom_target_cadence_low", fallback=None),
                 step.get_value("secondary_custom_target_cadence_high", fallback=None)] == extra["cadence"]
        ):
            problems.append(f"step {index}: cadence")
    check(f"{name} fitdecode: every step's duration and power band match the workout", not problems, "; ".join(problems[:3]))

    # 2. fitparse.
    ff = fitparse.FitFile(str(fit_path))
    pw = list(ff.get_messages("workout"))[0]
    psteps = list(ff.get_messages("workout_step"))
    check(f"{name} fitparse: workout name and step count",
          pw.get_value("wkt_name") == cut_name(spec["name"]) and len(psteps) == len(steps))
    check(f"{name} fitparse: power bands",
          [(m.get_value("custom_target_power_low"), m.get_value("custom_target_power_high")) for m in psteps]
          == [(s.get_value("custom_target_power_low", fallback=None), s.get_value("custom_target_power_high", fallback=None)) for s in steps])

    # 3. Garmin FIT SDK (official).
    checker = Decoder(Stream.from_file(str(fit_path)))
    check(f"{name} official sdk: is_fit and integrity (header and file CRC)", checker.is_fit() and checker.check_integrity())
    messages, errors = Decoder(Stream.from_file(str(fit_path))).read(apply_scale_and_offset=True, convert_datetimes_to_dates=False,
                                    expand_sub_fields=True, merge_heart_rates=False)
    check(f"{name} official sdk: no decode errors", not errors, str(errors))
    check(f"{name} official sdk: one workout and {len(steps)} steps, nothing else",
          set(messages) == {"file_id_mesgs", "workout_mesgs", "workout_step_mesgs"}
          and len(messages["workout_mesgs"]) == 1 and len(messages["workout_step_mesgs"]) == len(steps))
    check(f"{name} official sdk: power bands",
          [(m.get("custom_target_value_low"), m.get("custom_target_value_high")) for m in messages["workout_step_mesgs"]
           if m.get("duration_type") == "time"]
          == [(r["low"], r["high"]) for r in [raw(s) for s in steps] if r["duration_type"] == "time"])


def main(directory):
    directory = Path(directory)
    files = sorted(directory.glob("*.fit"))
    check("fixtures present", len(files) >= 3, str(files))
    for fit_path in files:
        verify(fit_path, json.loads(fit_path.with_suffix(".ride.json").read_text()))
    workouts = sorted((directory / "workouts").glob("*.fit"))
    check("workout fixtures present", len(workouts) >= 100, str(len(workouts)))
    for fit_path in workouts:
        verify_workout(fit_path, json.loads(fit_path.with_suffix(".workout.json").read_text()))
    print()
    print("FAILURES:" if failures else "all checks passed", *failures, sep="\n")
    sys.exit(1 if failures else 0)


if __name__ == "__main__":
    main(sys.argv[1])
