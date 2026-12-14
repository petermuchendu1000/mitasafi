import Link from "next/link";
import { Logo } from "@/components/ui/Logo";
import { buttonVariants } from "@/components/ui/Button";

export function PageState({
  title,
  message,
  children,
}: {
  title: string;
  message: string;
  children?: React.ReactNode;
}) {
  return (
    <main
      id="main-content"
      tabIndex={-1}
      className="grid min-h-[70svh] content-center bg-[var(--paper)] px-5 py-14 sm:px-8"
    >
      <div className="mx-auto w-full max-w-2xl border-s-2 border-brand-700 ps-4 sm:ps-7">
        <Link
          href="/"
          className="inline-flex min-h-11 items-center gap-2 rounded-md text-sm font-semibold text-brand-800"
          aria-label="MitaSafi home"
        >
          <Logo variant="icon" size="sm" />
          MitaSafi
        </Link>
        <h1 className="mt-3 text-3xl font-bold leading-tight tracking-tight text-[var(--ink)] sm:text-5xl">
          {title}
        </h1>
        <p className="mt-3 max-w-lg leading-relaxed text-[var(--muted)]">
          {message}
        </p>
        <div className="mt-5 flex flex-wrap gap-2">
          {children}
          <Link href="/" className={buttonVariants({ variant: "secondary" })}>
            Go to MitaSafi home
          </Link>
        </div>
      </div>
    </main>
  );
}
