import { useRef, useState } from "react";
import { FileUp } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";

/** A box to paste into, or a file to choose; both end up as text. */
export default function PasteOrFile({
  label,
  placeholder,
  button,
  accept,
  busy,
  problem,
  onRead,
}: {
  label: string;
  placeholder: string;
  button: string;
  accept: string;
  busy: boolean;
  problem: string;
  onRead: (text: string) => void;
}) {
  const [text, setText] = useState("");
  const [tooBig, setTooBig] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const shown = tooBig ? "The file is too large (max 5 MB)." : problem;
  return (
    <div className="space-y-2">
      <Textarea
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          setTooBig(false);
        }}
        aria-label={label}
        aria-invalid={shown ? true : undefined}
        placeholder={placeholder}
        spellCheck={false}
        className="min-h-[140px] font-mono text-xs"
      />
      {shown && (
        <p role="alert" className="text-sm text-destructive">
          {shown}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button size="sm" disabled={!text.trim() || busy} onClick={() => onRead(text)}>
          {button}
        </Button>
        <Button
          size="sm"
          variant="outline"
          className="gap-1.5"
          disabled={busy}
          onClick={() => fileRef.current?.click()}
        >
          <FileUp className="h-3.5 w-3.5" aria-hidden="true" />
          Choose file
        </Button>
        <input
          ref={fileRef}
          type="file"
          accept={accept}
          aria-label={`${label}: choose a file`}
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (!file) return;
            if (file.size > 5 * 1024 * 1024) return setTooBig(true);
            setTooBig(false);
            void file.text().then((content) => {
              setText(content);
              onRead(content);
            });
          }}
        />
      </div>
    </div>
  );
}
