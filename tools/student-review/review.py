"""Render a portable review brief or verify citations in a model's JSON reply."""
import argparse
import hashlib
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parent
FIELDS = ("status", "handoff", "strength", "hypothesis", "alternative",
          "suggestion", "student_test", "limits")
STATUSES = ("completed", "assisted", "blocked", "untested")


def brief(task, evidence=None):
    rows = (ROOT / "tasks.md").read_text(encoding="utf8").splitlines()
    row = next(line for line in rows if line.startswith(f"| {task} |"))
    _, _, persona, goal, _ = [s.strip() for s in row.split("|")]
    sections = (ROOT / "context.md").read_text(encoding="utf8").split("\n## ")
    if task in "AF":
        context = sections[1]
    elif task == "D":
        context = sections[1] + "\n" + sections[3]
    else:
        context = sections[1] + "\n" + next(
            line for line in sections[2].splitlines()
            if line.startswith("- [" + persona.split()[0]))
    docs = {}
    if evidence:
        docs = {p.name: p.read_text(encoding="utf8")
                for p in sorted(evidence.glob("*.txt"))
                if not p.is_symlink() and p.is_file()}
        if not any(s.strip() for s in docs.values()):
            raise ValueError("Expected nonempty .txt UI captures")
    packet = dict(protocol=1, task=task, persona=persona, goal=goal,
                  prior_knowledge=context, mode="replay" if docs else "live",
                  evidence=docs)
    instructions = (ROOT / "instructions.md").read_text(encoding="utf8")
    payload = json.dumps(packet, ensure_ascii=False, indent=2)
    key = hashlib.sha256((instructions + payload).encode()).hexdigest()[:16]
    return instructions + f"\nReview ID: {key}\n" + payload, key, docs


def check(reply, key, docs):
    if not isinstance(reply, dict) or reply.get("review_id") != key:
        raise ValueError("Wrong review ID. Regenerate the brief from the same evidence.")
    for field in (*FIELDS, "model"):
        if not isinstance(reply.get(field), str) or not reply[field].strip():
            raise ValueError(f"Missing text field: {field}")
    if reply["status"] not in STATUSES:
        raise ValueError("Invalid status")
    citations = reply.get("citations")
    if not isinstance(citations, list) or (not citations and reply["status"] != "untested"):
        raise ValueError("Cite at least one screen or mark the task untested")
    for item in citations:
        if not isinstance(item, dict):
            raise ValueError("Expected a citation object")
        file, quote = item.get("file"), item.get("quote")
        if not isinstance(file, str) or file not in docs:
            raise ValueError(f"Unknown evidence file: {file}")
        if not isinstance(quote, str) or not quote.strip() or quote not in docs[file]:
            raise ValueError(f"Missing exact quotation in {file}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("task", choices=list("ABCDEF"))
    parser.add_argument("--evidence", type=Path)
    parser.add_argument("--check", type=Path, help="Check a replay response locally")
    args = parser.parse_args()
    try:
        prompt, key, docs = brief(args.task, args.evidence)
        if args.check:
            if not docs:
                parser.error("--check requires --evidence")
            check(json.loads(args.check.read_text(encoding="utf8")), key, docs)
            print("Report fields and cited text verified. Interpretation needs review.")
        else:
            print(prompt)
    except (OSError, ValueError) as exc:
        parser.error(str(exc))
