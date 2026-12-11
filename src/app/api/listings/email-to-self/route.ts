export function POST(_request: Request) {
  return Response.json(
    {
      error:
        "Email sharing is no longer available. Copy the listing link to share it.",
    },
    { status: 410, headers: { "Cache-Control": "no-store" } },
  );
}
