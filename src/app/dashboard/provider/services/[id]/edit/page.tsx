import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { homeFont } from "@/components/landing/home-font";
import { getServiceForEdit } from "../../actions";
import headerStyles from "../../../jobs/[id]/job-detail.module.css";
import { ServiceEditForm } from "./ServiceEditForm";
import { readServiceEdit } from "./service-edit-data";
import styles from "./service-edit.module.css";

export const metadata: Metadata = {
  title: "Edit service | MitaSafi Provider",
  robots: { index: false, follow: false },
};

export default async function EditServicePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const { service } = await getServiceForEdit(id);
  if (!service) redirect("/dashboard/provider/services");

  return (
    <article
      className={`${homeFont.variable} ${headerStyles.page} ${styles.page}`}
      aria-labelledby="edit-service"
    >
      <ServiceEditForm
        serviceId={service.id}
        name={service.service.name}
        category={
          service.service.subcategory_name ||
          service.service.category_name ||
          ""
        }
        initial={readServiceEdit(service.custom_pricing)}
        version={service.updated_at}
      />
    </article>
  );
}
