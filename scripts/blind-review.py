"""Offline paired review. Run 'prepare A.csv B.csv out' or 'score key.json reviewer1.json reviewer2.json'."""
import csv
import hashlib
import json
import random
import sys
from pathlib import Path


def read_csv(path):
    with open(path, encoding="utf-8-sig", newline="") as stream:
        rows = list(csv.DictReader(stream))
    by_id = {row["external_id"]: row for row in rows}
    if not rows or len(rows) != len(by_id) or "" in by_id:
        raise ValueError("Missing or duplicate source IDs")
    return by_id


def prepare(left, right, destination):
    sources = [read_csv(left), read_csv(right)]
    if sources[0].keys() != sources[1].keys():
        raise ValueError("Unpaired sources. Keep failed requests as separate records before comparing.")
    rng = random.Random(20261216)
    key, items = {}, []
    for pair in sorted(sources[0]):
        if sources[0][pair]["context"].strip() != sources[1][pair]["context"].strip():
            raise ValueError("Mismatched context: " + pair)
        for arm, rows in enumerate(sources):
            row = rows[pair]
            code = "%016x" % rng.getrandbits(64)
            if row["answer_declared"] not in list("ABCD") or not all(row[k].strip() for k in ["question", "context", *"ABCD"]):
                raise ValueError("Incomplete candidate: " + pair)
            key[code] = dict(pair=pair, arm=arm, flagged=bool(row.get("validation_errors", "").strip()))
            items.append(dict(code=code, context=row["context"], question=row["question"], options=[row[k] for k in "ABCD"],
                              answer=row["answer_declared"], explanation=row["explanation"]))
    run = hashlib.sha256(json.dumps(items, sort_keys=True).encode()).hexdigest()[:16]
    out = Path(destination)
    out.mkdir(parents=True, exist_ok=False)
    template = Path(__file__).with_name("blind-review.html").read_text(encoding="utf-8")
    for reviewer in ["GV1", "GV2"]:
        rng.shuffle(items)
        data = json.dumps(dict(run=run, reviewer=reviewer, items=items), ensure_ascii=False).replace("<", "\\u003c")
        (out / (reviewer + ".html")).write_text(template.replace("__SESSION__", data), encoding="utf-8")
    (out / "private-key.json").write_text(json.dumps(dict(run=run, key=key, arms=[left, right]), indent=2), encoding="utf-8")
    print(len(items), "candidates,", len(sources[0]), "matched contexts")


def score(keyfile, first, second):
    private, *forms = [json.loads(Path(f).read_text(encoding="utf-8-sig")) for f in [keyfile, first, second]]
    key = private["key"]
    if {f["reviewer"] for f in forms} != {"GV1", "GV2"}:
        raise ValueError("Two independent forms required")
    for form in forms:
        if form["run"] != private["run"] or set(form["grades"]) != set(key):
            raise ValueError("Incorrect run or incomplete review")
        for grade in form["grades"].values():
            if (grade.get("decision") not in ["use", "minor", "major", "reject"] or
                    grade.get("answer") not in [*"ABCD", "unknown"] or grade.get("difficulty") not in ["easy","medium","hard"] or
                    not isinstance(grade.get("criteria"), list) or len(grade["criteria"]) != 6 or
                    any(type(v) is not bool for v in grade["criteria"]) or
                    (grade["decision"] == "use" and not all(grade["criteria"]))):
                raise ValueError("Invalid grade")
    def use(f, k):
        return f["grades"][k]["decision"] == "use"
    margins = [sum(use(f, k) for k in key)/len(key) for f in forms]
    agreement = sum(use(forms[0], k) == use(forms[1], k) for k in key)/len(key)
    a, b = margins
    expected = a*b + (1-a)*(1-b)
    report = dict(agreement=agreement, kappa=(agreement-expected)/(1-expected) if expected < 1 else None,
                  disagreements=[k for k in key if forms[0]["grades"][k]["decision"] != forms[1]["grades"][k]["decision"]])
    for f in forms:
        grouped = {}
        for arm, label in enumerate(private["arms"]):
            keys = [k for k in key if key[k]["arm"] == arm]
            critical = [k for k in keys if not all(f["grades"][k]["criteria"][:3])]
            grouped[label] = dict(n=len(keys), usable=sum(use(f,k) for k in keys), critical=len(critical),
                                  unflagged_critical=sum(not key[k]["flagged"] for k in critical),
                                  unflagged=sum(not key[k]["flagged"] for k in keys),
                                  passed_per_criterion=[sum(f["grades"][k]["criteria"][i] for k in keys) for i in range(6)])
        pairs = {}
        for k, item in key.items():
            pairs.setdefault(item["pair"], {})[item["arm"]] = use(f, k)
        grouped["paired"] = dict(first_only=sum(p[0] and not p[1] for p in pairs.values()),
                                 second_only=sum(p[1] and not p[0] for p in pairs.values()),
                                 ties=sum(p[0] == p[1] for p in pairs.values()))
        report[f["reviewer"]] = grouped
    print(json.dumps(report, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    if len(sys.argv) != 5 or sys.argv[1] not in ("prepare", "score"):
        raise SystemExit(__doc__)
    (prepare if sys.argv[1] == "prepare" else score)(*sys.argv[2:])
