"""Writes src/__tests__/fixtures/generator-golden.json from the 3.0 back end's REST Assured generator.

Run from the front-end repo root with a checkout of cURL-to-Code-Convertor (the 3.0 back end):
    python scripts/golden/gen_generator_golden.py /path/to/backend

Each case is a cURL command from the parser corpus (plus request bodies that exercise POJOs) run through
the back end's parser and generator with one of a few configurations. The pom.xml outputs depend only on
the configuration, the POJO flag and the data format, so they are stored once each under "poms"; each parsed
request is stored once under "requests", keyed by the case id before the slash.
"""
import hashlib
import json
import os
import sys

sys.path.insert(0, sys.argv[1])
sys.path.insert(0, os.path.dirname(__file__))
from corpus import CORPUS  # noqa: E402
from models.request_models import CodeGenerationConfig  # noqa: E402
from routes.generate import _build_generation_response  # noqa: E402
from services.curl_parser import CurlParserError, parse_curl_command  # noqa: E402
from services.restAssured_code_generator import RestAssuredCodeGenerator  # noqa: E402
from models.response_models import Meta  # noqa: E402

BIG_JSON = json.dumps({"items": [{"id": i, "name": f"n{i}", "tags": ["a", "b"]} for i in range(400)]})
BIG_XML = "<root>" + "".join(f"<item><id>{i}</id><name>n{i}</name></item>" for i in range(800)) + "</root>"

POJO_CASES = [
    ("pojo-nested", """curl -X POST https://api.example.com/users -H 'Content-Type: application/json' -d '{"name":"Ann","age":30,"active":true,"score":9.5,"address":{"city":"Pune","zip":"411001"},"tags":["a","b"],"orders":[{"id":1,"total":12.50},{"id":2,"total":7,"note":"x"}],"meta":null}'"""),
    ("pojo-numbers", """curl -X POST https://api.example.com/n -H 'Content-Type: application/json' -d '{"small":1,"big":3000000000,"huge":123456789012345678901234567890,"neg":-2147483649,"f":0.1,"exp":1e400,"tiny":1.5e-7,"precise":0.10000000000000000001}'"""),
    ("pojo-keywords", """curl -X POST https://api.example.com/k -H 'Content-Type: application/json' -d '{"class":"c","default":1,"first-name":"A","2nd":"b","String":"s","List":[1,"x",true],"empty":[],"objs":[{"a":1},{"b":"y"}]}'"""),
    ("pojo-array-root", """curl -X POST https://api.example.com/a -H 'Content-Type: application/json' -d '[{"id":1},{"id":2}]'"""),
    ("pojo-scalar", """curl -X POST https://api.example.com/s -H 'Content-Type: application/json' -d '"just a string"'"""),
    ("pojo-empty", """curl -X POST https://api.example.com/e -H 'Content-Type: application/json' -d '{}'"""),
    ("pojo-big-json", f"curl -X POST https://api.example.com/big -H 'Content-Type: application/json' -d '{BIG_JSON}'"),
    ("pojo-big-xml", f"curl -X POST https://api.example.com/bigx -H 'Content-Type: application/xml' -d '{BIG_XML}'"),
    ("pojo-xml", """curl -X POST https://api.example.com/orders -H 'Content-Type: application/xml' -d '<?xml version="1.0"?><order id="7" status="new"><customer><name>Ann</name><vip>true</vip></customer><item><sku>A1</sku><qty>2</qty></item><item><sku>B2</sku><qty>1</qty></item><total>19.99</total></order>'"""),
    ("pojo-xml-ns", """curl -X POST https://api.example.com/soap -H 'Content-Type: text/xml' -d '<soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/"><soap:Body><GetUser><Id>1</Id></GetUser></soap:Body></soap:Envelope>'"""),
    ("pojo-bad-xml", """curl -X POST https://api.example.com/bx -H 'Content-Type: application/xml' -d '<a><b></a>'"""),
    ("pojo-form", """curl -X POST https://api.example.com/f -d 'a=1&b=2'"""),
    ("pojo-file", """curl -X POST https://api.example.com/file -H 'Content-Type: application/json' -d @body.json"""),
    ("pojo-files", """curl -X POST https://api.example.com/files -d 'x=' -d @a.txt -d @b.txt"""),
    ("pojo-no-body", """curl https://api.example.com/none"""),
    ("x-timeouts", """curl -k --connect-timeout 2.5 -m 10 https://api.example.com/t"""),
    ("x-timeouts-only", """curl --connect-timeout 0.0005 https://api.example.com/t"""),
    ("x-retry-post", """curl -X POST https://api.example.com/r -H 'Content-Type: application/json' -d '{"a":1}'"""),
    ("x-odd-method", """curl -X PURGE https://api.example.com/cache/{id}?x=1"""),
]

POM = {"pomType": "full", "includeJunit": False, "includeAllure": True, "includeExtent": False, "includeExcel": True,
       "includeFaker": True, "includeLogging": True, "includeCommonsIo": True, "javaVersion": "11"}
BASE = {"option": "full", "serviceName": "UserService", "methodName": "testCreateUser", "assertionRequired": True,
        "statusCode": "200", "loggingRequired": True, "needPojo": False, "useFluentApi": False, "includeRetry": False,
        "testGroups": [], "testPriority": 0, "assertResponseTime": False, "generatePom": False}
CONFIGS = {
    "c1-full": {},
    "c2-method": {"option": "method", "serviceName": "Orders", "methodName": "createOrder", "statusCode": "201",
                  "testGroups": ["smoke", "api \"v2\""], "testPriority": 2, "testDescription": "Creates \"it\""},
    "c3-pojo-pom": {"needPojo": True, "generatePom": True, "pomConfig": POM, "pojoClassName": "UserBody"},
    "c4-retry": {"includeRetry": True, "maxRetries": 5, "retryDelay": 250, "loggingRequired": False,
                 "assertionRequired": False, "assertResponseTime": True, "maxResponseTimeMs": 1500},
    "c5-pojo-java8-xml": {"needPojo": True, "generatePom": True, "dataFormat": "xml",
                          "pomConfig": {**POM, "pomType": "dependencies_only", "javaVersion": "8"}},
    "c6-pojo-method": {"option": "method", "needPojo": True, "dataFormat": "both", "serviceName": "billing_svc"},
}
# The POJO configurations run on the POJO cases only; the others on everything.
POJO_ONLY = {"c3-pojo-pom", "c5-pojo-java8-xml", "c6-pojo-method"}

META = Meta(timestamp="2026-01-01T00:00:00Z", request_id="golden", source="golden", version="3.0.0")
poms = {}
requests = {}
cases = []
for case_id, command in [*CORPUS, *POJO_CASES]:
    try:
        parsed = parse_curl_command(command)
    except CurlParserError:
        continue
    parsed = {k: v for k, v in parsed.items() if v is not None}
    requests[case_id] = parsed
    for config_id, overrides in CONFIGS.items():
        if config_id in POJO_ONLY and not case_id.startswith("pojo"):
            continue
        if case_id.startswith("pojo-big") and config_id not in POJO_ONLY:
            continue  # large bodies matter only to the POJO builder
        fe_config = {**BASE, **overrides}
        config = CodeGenerationConfig.model_validate(fe_config)
        result = RestAssuredCodeGenerator().generate(parsed, config.model_dump(exclude_none=True))
        response = _build_generation_response(result, config, META).model_dump(by_alias=True)
        entry = {"id": f"{case_id}/{config_id}", "config": fe_config,
                 "generated_code": response.get("generated_code") or "",
                 "pojo_code": response.get("pojo_code") or "",
                 "warnings": response.get("warnings") or []}
        for key in ("pomXml", "pom_dependencies"):
            text = response.get(key)
            if text:
                digest = hashlib.sha1(text.encode()).hexdigest()[:12]
                poms[digest] = text
                entry[key] = digest
        cases.append(entry)

path = os.path.join("src", "__tests__", "fixtures", "generator-golden.json")
with open(path, "w", encoding="utf-8") as f:
    json.dump({"requests": requests, "cases": cases, "poms": poms}, f, ensure_ascii=False, separators=(",", ":"))
    f.write("\n")
print(f"wrote {len(cases)} cases and {len(poms)} poms to {path}")
