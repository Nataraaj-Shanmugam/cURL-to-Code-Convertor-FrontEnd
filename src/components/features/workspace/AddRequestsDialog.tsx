import { useState } from "react";
import { FileUp, Plus } from "lucide-react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { readCommands, type Incoming } from "@/lib/design/incoming";

interface AddRequestsDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onAdd: (incoming: Incoming) => void;
  onImport: () => void;
}

export default function AddRequestsDialog({
  open,
  onOpenChange,
  onAdd,
  onImport,
}: AddRequestsDialogProps) {
  const [text, setText] = useState("");
  const [problem, setProblem] = useState("");

  const add = () => {
    const incoming = readCommands([{ curl: text }]);
    if (!incoming.items.length) {
      setProblem(incoming.failures[0]?.message ?? "Paste a cURL command.");
      return;
    }
    onAdd(incoming);
    setText("");
    setProblem("");
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Plus className="h-5 w-5 text-primary" aria-hidden="true" />
            Add requests
          </DialogTitle>
          <DialogDescription>
            Paste one cURL command or several, one after the other. They go in after the chosen
            request.
          </DialogDescription>
        </DialogHeader>
        <div className="overflow-hidden rounded-lg border shadow-sm focus-within:ring-2 focus-within:ring-ring">
          <div
            className="flex items-center gap-1.5 border-b bg-muted/50 px-4 py-2"
            aria-hidden="true"
          >
            <span className="h-2.5 w-2.5 rounded-full bg-red-400/70" />
            <span className="h-2.5 w-2.5 rounded-full bg-yellow-400/70" />
            <span className="h-2.5 w-2.5 rounded-full bg-green-400/70" />
          </div>
          <Textarea
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              setProblem("");
            }}
            onKeyDown={(e) => {
              if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
                e.preventDefault();
                add();
              }
            }}
            aria-label="cURL commands to add"
            aria-invalid={problem ? true : undefined}
            spellCheck={false}
            placeholder={`curl "https://api.example.com/orders/8812" \\\n  -H "Authorization: Bearer <token>"`}
            className="min-h-[180px] resize-y rounded-none border-0 font-mono text-sm focus-visible:ring-0"
          />
        </div>
        {problem && <Alert variant="destructive">{problem}</Alert>}
        <DialogFooter className="sm:justify-between">
          <Button
            variant="outline"
            className="gap-2"
            onClick={() => {
              onOpenChange(false);
              onImport();
            }}
          >
            <FileUp className="h-4 w-4" aria-hidden="true" />
            Import a file
          </Button>
          <Button onClick={add} disabled={!text.trim()} className="gap-2">
            <Plus className="h-4 w-4" aria-hidden="true" />
            Add
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
