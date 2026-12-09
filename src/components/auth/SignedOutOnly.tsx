"use client";

/**
 * Renders its children only for someone who is not signed in.
 *
 * WHY A WRAPPER RATHER THAN A CONDITION IN THE PARENT
 *   The things this hides sit inside server components that are static on
 *   purpose, such as the closing pitch on /services. Reading the session in
 *   the parent would turn the whole section into client JS to hide one line.
 *   This keeps the section static and sends the hook down to the line itself.
 *
 * Nothing is drawn while the session is unknown, which is the server render
 * and the first client frame. That is the point: a prompt to log in, shown to
 * someone who already has, is the defect this exists to stop, and a flash of
 * it is a smaller version of the same thing.
 */

import { useSignedIn } from "@/hooks/useSignedIn";

export function SignedOutOnly({ children }: { children: React.ReactNode }) {
  return useSignedIn() === false ? <>{children}</> : null;
}
