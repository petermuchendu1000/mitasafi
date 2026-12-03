import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getServicePreview } from "../actions";
import { ServicePreview } from "./ServicePreview";

export const metadata: Metadata = {
  title: "Service preview | MitaSafi Provider",
  robots: { index: false, follow: false },
};

export default async function ServicePreviewPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const { data } = await getServicePreview(id);
  if (!data) redirect("/dashboard/provider/services");

  return <ServicePreview data={data} />;
}
