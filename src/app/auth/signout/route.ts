import { createClient } from "@/lib/supabase/server";
import { redirect } from "next/navigation";

/**
 * Sign out. POST only, deliberately.
 *
 * There used to be a GET handler here, and it signed people out of the app
 * without anyone clicking anything. Every dashboard sidebar rendered "Sign
 * out" as a Next <Link>, and Next prefetches links in the viewport with a
 * plain GET. So merely opening the dashboard fired a GET at this route, the
 * handler cleared the session cookie, and the next click on any tab found no
 * session and landed on /login. Measured against production on 2026-12-15:
 * one prefetch of /auth/signout answered `set-cookie: sb-<ref>-auth-token=;
 * Max-Age=0` and the request straight after it redirected to
 * /login?redirectTo=%2Fdashboard%2Flandlord.
 *
 * Destroying a session is a state change, so it needs a method that is not
 * safe to repeat on someone's behalf. Prefetchers, crawlers, link scanners
 * and <img> tags all issue GET and none of them issue POST. Callers submit a
 * form to this route; see UserProfileDropdown for the shape.
 *
 * Next answers 405 for the methods this file does not export, which is the
 * correct answer for a GET here. Do not add one back.
 */
export async function POST() {
  const supabase = await createClient();
  await supabase.auth.signOut();
  redirect("/");
}
