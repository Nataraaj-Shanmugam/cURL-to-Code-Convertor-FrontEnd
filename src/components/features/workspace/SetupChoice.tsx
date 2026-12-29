import { RadioGroup } from "@/components/ui/radio-group";
import RadioCard from "@/components/features/curl/codegen/RadioCard";
import type { SetupChoice as Choice } from "@/types/design";

const CHOICES: Array<{ value: Choice; title: string; text: string }> = [
  {
    value: "shared",
    title: "Shared setup",
    text: "A whole project: host, common headers and helpers are written once in support files.",
  },
  {
    value: "single",
    title: "Everything in one file",
    text: "Each test carries all it needs, to paste into a project you have. Cases, checks and values from elsewhere bring helper files along.",
  },
  {
    value: "framework",
    title: "My framework",
    text: "The tests use your own base class, client or fixture.",
  },
];

/** What the generated tests stand on. */
export default function SetupChoice({
  value,
  onChange,
}: {
  value: Choice;
  onChange: (value: Choice) => void;
}) {
  return (
    <div className="space-y-2">
      <p id="setup-label" className="text-sm font-medium">
        Setup
      </p>
      <RadioGroup
        value={value}
        onValueChange={(next) => onChange(next as Choice)}
        aria-labelledby="setup-label"
        className="grid gap-2 md:grid-cols-3"
      >
        {CHOICES.map((c) => (
          <RadioCard
            key={c.value}
            id={`setup-${c.value}`}
            value={c.value}
            selected={value === c.value}
            title={c.title}
          >
            <p>{c.text}</p>
          </RadioCard>
        ))}
      </RadioGroup>
    </div>
  );
}
