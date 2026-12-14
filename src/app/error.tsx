"use client";

import { PageState } from "@/components/shared/PageState";
import { Button } from "@/components/ui/Button";

export default function PageError({ reset }: { reset: () => void }) {
  return (
    <PageState
      title="This page couldn’t load"
      message="Try loading the page again, or return to the home page."
    >
      <Button type="button" onClick={reset}>
        Try again
      </Button>
    </PageState>
  );
}
