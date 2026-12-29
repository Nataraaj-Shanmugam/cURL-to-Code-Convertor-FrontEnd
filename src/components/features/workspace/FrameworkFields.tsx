import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { targetInfo, type TargetId } from "@/lib/codegen/targets/info";
import type { FrameworkForm } from "@/types/design";

type TextField = "location" | "baseClass" | "client" | "fixtures" | "namePattern";

interface Field {
  key: TextField;
  label: string;
  placeholder: string;
  hint: string;
}

function fieldsOf(target: TargetId): Field[] {
  const { language } = targetInfo(target);
  const pattern: Field = {
    key: "namePattern",
    label: "Test names",
    placeholder: "{name}",
    hint: "{name} is the request's own name, such as it_{name}",
  };
  if (language === "java")
    return [
      {
        key: "location",
        label: "Package",
        placeholder: "com.example.api",
        hint: "The tests and their support files go here",
      },
      {
        key: "baseClass",
        label: "Base class",
        placeholder: "com.example.BaseApiTest",
        hint: "Every test class extends it. Leave empty for none",
      },
      target === "java-restassured"
        ? {
            key: "client",
            label: "Specification",
            placeholder: "RequestFactory.spec()",
            hint: "An expression that gives the RequestSpecification to start from. Name a class of another package in full",
          }
        : {
            key: "client",
            label: target === "java-httpclient" ? "Client" : "Request context",
            placeholder: "client()",
            hint:
              target === "java-httpclient"
                ? "An expression that gives your HttpClient. Name a class of another package in full"
                : "An expression that gives your APIRequestContext. Name a class of another package in full",
          },
      pattern,
    ];
  if (language === "typescript")
    return [
      {
        key: "location",
        label: "Folder of the tests",
        placeholder: "tests",
        hint: "From the folder of your project",
      },
      {
        key: "fixtures",
        label: "Import test and expect from",
        placeholder: "../fixtures",
        hint: "Your file that extends Playwright's test. Empty uses Playwright's own",
      },
      {
        key: "client",
        label: "Fixture that sends",
        placeholder: "request",
        hint: "The name of the fixture that holds the APIRequestContext",
      },
      pattern,
    ];
  return [
    {
      key: "location",
      label: "Folder of the tests",
      placeholder: "tests/api",
      hint: "From the folder of your project. It gets a conftest.py, so choose one that has none of yours",
    },
    {
      key: "client",
      label: "Fixture",
      placeholder: "api_client",
      hint: "The fixture that gives your requests.Session",
    },
    pattern,
  ];
}

/** The form of "My framework": it is saved with the suite. */
export default function FrameworkFields({
  target,
  value,
  onChange,
}: {
  target: TargetId;
  value: FrameworkForm;
  onChange: (value: FrameworkForm) => void;
}) {
  const ticks: Array<["setsBaseUrl" | "addsCredentials", string]> = [
    ["setsBaseUrl", "It already sets the base URL"],
    ["addsCredentials", "It already adds the credentials"],
  ];
  return (
    <fieldset className="space-y-3 rounded-lg border border-primary/30 bg-primary/5 p-3 shadow-sm">
      <legend className="px-1 text-sm font-medium">Your framework</legend>
      <div className="grid gap-3 sm:grid-cols-2">
        {fieldsOf(target).map((f) => (
          <div key={f.key}>
            <label htmlFor={`framework-${f.key}`} className="mb-1 block text-xs font-medium">
              {f.label}
            </label>
            <Input
              // The suite is changed once the field is left, so typing is one step of undo.
              key={`${f.key} ${value[f.key]}`}
              id={`framework-${f.key}`}
              defaultValue={value[f.key]}
              placeholder={f.placeholder}
              aria-describedby={`framework-${f.key}-hint`}
              className="h-9 bg-background font-mono text-xs"
              onBlur={(e) => {
                const next = e.target.value.trim();
                if (next !== value[f.key]) onChange({ ...value, [f.key]: next });
              }}
            />
            <p id={`framework-${f.key}-hint`} className="mt-0.5 text-[11px] text-muted-foreground">
              {f.hint}
            </p>
          </div>
        ))}
      </div>
      <div className="flex flex-wrap gap-x-6 gap-y-2">
        {ticks.map(([key, label]) => (
          <label key={key} className="flex cursor-pointer items-center gap-2 text-sm">
            <Checkbox
              checked={value[key]}
              onCheckedChange={(c) => onChange({ ...value, [key]: !!c })}
            />
            {label}
          </label>
        ))}
      </div>
      {value.addsCredentials && (
        <p className="text-xs text-muted-foreground">
          Access cases are left out: a test can&apos;t leave out credentials that your framework
          adds.
        </p>
      )}
    </fieldset>
  );
}
