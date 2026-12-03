"use client";

import { useRef, useState, useTransition } from "react";
import Image from "next/image";
import Link from "next/link";
import {
  ArrowUpRight,
  ChevronDown,
  ImageIcon,
  Pause,
  Pencil,
  Play,
  ShieldCheck,
  Trash2,
  Wrench,
} from "lucide-react";
import { useToast } from "@/components/ui";
import { getServiceListingPrice } from "@/lib/services/listing-price";
import {
  deleteProviderService,
  setProviderServiceActive,
  type ProviderServiceWithDetails,
} from "./actions";
import styles from "./services.module.css";

const basePath = "/dashboard/provider/services";
type Filter = "all" | "enabled" | "paused";

function ServiceThumbnail({ url }: { url?: string }) {
  const [failed, setFailed] = useState(false);
  return (
    <div className={styles.thumb} aria-hidden="true">
      {url && !failed ? (
        <Image
          src={url}
          alt=""
          fill
          sizes="76px"
          onError={() => setFailed(true)}
        />
      ) : (
        <ImageIcon size={22} />
      )}
    </div>
  );
}

export function ServicesGrid({
  services,
  isVerified,
}: {
  services: ProviderServiceWithDetails[];
  isVerified: boolean;
}) {
  const { error: showError } = useToast();
  const [filter, setFilter] = useState<Filter>("all");
  const [expanded, setExpanded] = useState<string | null>(null);
  const [selected, setSelected] = useState<{ id: string; name: string } | null>(
    null,
  );
  const [announcement, setAnnouncement] = useState("");
  const [deleteError, setDeleteError] = useState("");
  const [isPending, startTransition] = useTransition();
  const dialog = useRef<HTMLDialogElement>(null);
  const dialogTrigger = useRef<HTMLButtonElement | null>(null);

  const enabledCount = services.filter((service) => service.is_active).length;
  const filters: { value: Filter; label: string; count: number }[] = [
    { value: "all", label: "All", count: services.length },
    {
      value: "enabled",
      label: isVerified ? "Active" : "Drafts",
      count: enabledCount,
    },
    { value: "paused", label: "Paused", count: services.length - enabledCount },
  ];
  const byCategory = new Map<string, ProviderServiceWithDetails[]>();
  for (const service of services) {
    if (filter !== "all" && service.is_active !== (filter === "enabled"))
      continue;
    const category =
      service.service?.subcategory?.category?.name || "Other services";
    const group = byCategory.get(category);
    if (group) group.push(service);
    else byCategory.set(category, [service]);
  }

  function changeStatus(service: ProviderServiceWithDetails, name: string) {
    const active = !service.is_active;
    startTransition(async () => {
      try {
        const result = await setProviderServiceActive(service.id, active);
        if (result.success) {
          setAnnouncement(active ? `${name} resumed.` : `${name} paused.`);
          setExpanded(null);
          document.getElementById(`manage-${service.id}`)?.focus();
          if (filter !== "all")
            document.getElementById(`services-filter-${filter}`)?.focus();
          return;
        }
        showError(result.error || "Couldn’t update the service. Try again.");
      } catch {
        showError("Couldn’t update the service. Try again.");
      }
    });
  }

  function confirmDelete() {
    if (!selected) return;
    setDeleteError("");
    startTransition(async () => {
      try {
        const result = await deleteProviderService(selected.id);
        if (result.success) {
          setAnnouncement(`${selected.name} deleted.`);
          setExpanded(null);
          dialogTrigger.current = null;
          dialog.current?.close();
          document.getElementById("my-services")?.focus();
          return;
        }
        setDeleteError(
          result.error || "Couldn’t delete the service. Try again.",
        );
      } catch {
        setDeleteError("Couldn’t delete the service. Try again.");
      }
    });
  }

  return (
    <>
      <p className="sr-only" aria-live="polite">
        {announcement}
      </p>
      {services.length === 0 ? (
        <section className={styles.empty} aria-labelledby="no-services">
          <Wrench size={23} aria-hidden="true" />
          <h2 id="no-services">Add your first service</h2>
          <p>
            Start with what you do. You can add pricing and photos as you go.
          </p>
        </section>
      ) : (
        <>
          {!isVerified && (
            <section
              className={styles.verify}
              aria-labelledby="services-verification"
            >
              <ShieldCheck size={22} aria-hidden="true" />
              <div>
                <h2 id="services-verification">
                  Finish verification to publish
                </h2>
                <p>
                  You can edit and preview your services while you get verified.
                </p>
              </div>
              <Link className={styles.action} href="/dashboard/verify-provider">
                Verify account <ArrowUpRight size={16} aria-hidden="true" />
              </Link>
            </section>
          )}
          <div
            className={styles.filters}
            role="group"
            aria-label="Filter by listing status"
          >
            {filters.map(({ value, label, count }) => (
              <button
                key={value}
                id={`services-filter-${value}`}
                type="button"
                aria-pressed={filter === value}
                onClick={() => {
                  setFilter(value);
                  setExpanded(null);
                }}
                className={styles.filter}
              >
                {label} <span>{count}</span>
              </button>
            ))}
          </div>
          {byCategory.size === 0 && (
            <section
              className={styles.empty}
              aria-labelledby="no-matching-services"
            >
              <h2 id="no-matching-services">
                {filter === "paused"
                  ? "No paused services"
                  : isVerified
                    ? "No active services"
                    : "No drafts"}
              </h2>
              <button
                className={styles.action}
                type="button"
                onClick={() => {
                  setFilter("all");
                  document.getElementById("services-filter-all")?.focus();
                }}
              >
                Show all services
              </button>
            </section>
          )}
          {[...byCategory].map(([category, group]) => (
            <section
              key={category}
              className={styles.category}
              aria-label={category}
            >
              <h2>{category}</h2>
              <ul className={styles.grid}>
                {group.map((service) => {
                  const name = service.service?.name || "Home service";
                  const path = `${basePath}/${service.id}`;
                  const status = !service.is_active
                    ? "Paused"
                    : isVerified
                      ? "Active"
                      : "Draft";
                  const showActions = expanded === service.id;

                  return (
                    <li key={service.id} className={styles.card}>
                      <div className={styles.cardBody}>
                        <ServiceThumbnail
                          key={service.image_urls[0]}
                          url={service.image_urls[0]}
                        />
                        <div className={styles.serviceDetails}>
                          <p
                            className={styles.status}
                            data-active={status === "Active"}
                          >
                            {status}
                          </p>
                          <h3>{name}</h3>
                          <p className={styles.price}>
                            {
                              getServiceListingPrice(service.custom_pricing)
                                .label
                            }
                          </p>
                        </div>
                      </div>
                      <div className={styles.cardActions}>
                        <Link
                          className={styles.action}
                          href={`${path}/edit`}
                          aria-label={`Edit ${name}`}
                        >
                          <Pencil size={16} aria-hidden="true" /> Edit
                        </Link>
                        <Link
                          className={styles.action}
                          href={path}
                          aria-label={`Preview ${name}`}
                        >
                          Preview <ArrowUpRight size={16} aria-hidden="true" />
                        </Link>
                        <button
                          className={styles.action}
                          type="button"
                          id={`manage-${service.id}`}
                          aria-label={`More actions for ${name}`}
                          aria-expanded={showActions}
                          aria-controls={`actions-${service.id}`}
                          onClick={() =>
                            setExpanded(showActions ? null : service.id)
                          }
                        >
                          More <ChevronDown size={15} aria-hidden="true" />
                        </button>
                      </div>
                      <div
                        className={styles.more}
                        id={`actions-${service.id}`}
                        hidden={!showActions}
                      >
                        <button
                          className={styles.action}
                          type="button"
                          disabled={isPending}
                          onClick={() => changeStatus(service, name)}
                        >
                          {service.is_active ? (
                            <Pause size={16} aria-hidden="true" />
                          ) : (
                            <Play size={16} aria-hidden="true" />
                          )}
                          {service.is_active
                            ? "Pause service"
                            : "Resume service"}
                        </button>
                        <button
                          className={`${styles.action} ${styles.dangerLink}`}
                          type="button"
                          disabled={isPending}
                          onClick={(event) => {
                            dialogTrigger.current = event.currentTarget;
                            setSelected({ id: service.id, name });
                            setDeleteError("");
                            dialog.current?.showModal();
                          }}
                        >
                          <Trash2 size={16} aria-hidden="true" /> Delete
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
        </>
      )}

      <dialog
        ref={dialog}
        className={styles.dialog}
        aria-labelledby="delete-service-title"
        aria-describedby="delete-service-description"
        onCancel={(event) => {
          if (isPending) event.preventDefault();
        }}
        onClose={() => {
          dialogTrigger.current?.focus();
          dialogTrigger.current = null;
          setSelected(null);
        }}
      >
        <h2 id="delete-service-title">Delete service?</h2>
        <p id="delete-service-description">
          <strong>{selected?.name}</strong> will be permanently removed from
          your services.
        </p>
        {deleteError && (
          <p className={styles.dangerLink} role="alert">
            {deleteError}
          </p>
        )}
        <div className={styles.dialogActions}>
          <button
            type="button"
            className={styles.action}
            disabled={isPending}
            onClick={() => dialog.current?.close()}
          >
            Cancel
          </button>
          <button
            type="button"
            className={`${styles.action} ${styles.dangerButton}`}
            disabled={isPending}
            onClick={confirmDelete}
          >
            {isPending ? "Deleting…" : "Delete service"}
          </button>
        </div>
      </dialog>
    </>
  );
}
