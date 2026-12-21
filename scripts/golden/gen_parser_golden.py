"""Writes src/__tests__/fixtures/parser-golden.json from the 3.0 back end parser.

Run from the front-end repo root with a checkout of cURL-to-Code-Convertor (the 3.0 back end):
    python scripts/golden/gen_parser_golden.py /path/to/backend
"""
import json
import os
import sys

sys.path.insert(0, sys.argv[1])
sys.path.insert(0, os.path.dirname(__file__))
from corpus import CORPUS  # noqa: E402
from services.curl_parser import CurlParserError, ImprovedCurlTokenizer, parse_curl_command  # noqa: E402

out = []
for case_id, command in CORPUS:
    entry = {"id": case_id, "curl": command}
    try:
        entry["tokens"] = ImprovedCurlTokenizer(command.strip()).tokenize()
    except Exception as e:  # noqa: BLE001
        entry["tokens_error"] = str(e)
    try:
        parsed = parse_curl_command(command)
        entry["parsed"] = {k: v for k, v in parsed.items() if v is not None}
    except CurlParserError as e:
        entry["error"] = {"code": e.code, "message": e.message}
    out.append(entry)

path = os.path.join("src", "__tests__", "fixtures", "parser-golden.json")
with open(path, "w", encoding="utf-8") as f:
    json.dump(out, f, ensure_ascii=False, indent=1)
    f.write("\n")
print(f"wrote {len(out)} cases to {path}")
