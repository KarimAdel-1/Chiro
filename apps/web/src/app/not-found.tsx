import { ButtonLink } from "@/components/ui";

export default function NotFound() {
  return (
    <main
      id="main"
      className="flex min-h-dvh flex-col items-center justify-center px-4 text-center"
    >
      <p className="font-mono text-sm text-accent">404</p>
      <h1 className="mt-2 text-2xl font-semibold tracking-tight">We couldn't find that page</h1>
      <p className="mt-2 max-w-sm text-sm text-muted">
        It may have moved, or you may not have access to it.
      </p>
      <div className="mt-6 flex gap-3">
        <ButtonLink href="/">Go home</ButtonLink>
        <ButtonLink href="/app" variant="secondary">
          Open the app
        </ButtonLink>
      </div>
    </main>
  );
}
