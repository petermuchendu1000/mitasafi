import Link from "next/link";
import { PageState } from "@/components/shared/PageState";
import { buttonVariants } from "@/components/ui/Button";

export default function NotFound() {
  return (
    <PageState
      title="Page not found"
      message="The address may have changed. You can continue browsing rentals or return to the home page."
    >
      <Link href="/properties" className={buttonVariants()}>
        Browse rentals
      </Link>
    </PageState>
  );
}
