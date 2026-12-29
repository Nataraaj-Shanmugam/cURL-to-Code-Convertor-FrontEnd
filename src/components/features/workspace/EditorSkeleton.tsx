/** Stands where the editor will be while its code loads. */
export default function EditorSkeleton() {
  return (
    <div className="p-6 space-y-4 animate-pulse" aria-busy="true" aria-label="Loading editor…">
      <h1 className="sr-only" data-route-loading>
        Loading editor
      </h1>
      <div className="flex items-center gap-3">
        <div className="h-8 w-40 rounded-md bg-muted" />
        <div className="h-8 w-24 rounded-md bg-muted" />
      </div>
      <div className="space-y-3">
        {[...Array(5)].map((_, i) => (
          <div key={i} className="h-12 rounded-md bg-muted" />
        ))}
      </div>
    </div>
  );
}
