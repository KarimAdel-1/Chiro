export function PermissionDenied({ what }: { what: string }) {
  return (
    <div className="max-w-xl rounded-[24px] border border-white/90 bg-white/70 backdrop-blur-xl p-8">
      <h2 className="font-semibold">You don&apos;t have access to {what}</h2>
      <p className="mt-2 text-sm text-muted">
        Ask a workspace owner if you need it. Access depends on your role.
      </p>
    </div>
  );
}
