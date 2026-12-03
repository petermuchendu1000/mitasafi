import Link from "next/link";
import {
  ArrowLeft,
  ArrowUpRight,
  BadgeCheck,
  Camera,
  MapPin,
  Pencil,
  Star,
} from "lucide-react";
import { homeFont } from "@/components/landing/home-font";
import { ServiceImageGallery } from "@/components/services/ServiceImageGallery";
import { formatRating } from "@/lib/constants";
import { getServiceListingPrice } from "@/lib/services/listing-price";
import type { ServicePreviewData } from "../actions";
import headerStyles from "../../jobs/[id]/job-detail.module.css";
import styles from "./service-preview.module.css";

const servicesPath = "/dashboard/provider/services";

function photoUrls(value: unknown) {
  if (!Array.isArray(value)) return [];
  return [
    ...new Set(
      value.flatMap((item) => {
        if (typeof item !== "string") return [];
        const url = item.trim();
        if (url.startsWith("/images/")) return [url];
        try {
          const parsed = new URL(url);
          const project = process.env.NEXT_PUBLIC_SUPABASE_URL;
          const storage =
            project &&
            parsed.hostname === new URL(project).hostname &&
            parsed.pathname.startsWith("/storage/v1/object/public/");
          return parsed.protocol === "https:" &&
            (storage ||
              parsed.hostname === "images.unsplash.com" ||
              parsed.hostname === "lh3.googleusercontent.com")
            ? [url]
            : [];
        } catch {
          return [];
        }
      }),
    ),
  ];
}

export function ServicePreview({ data }: { data: ServicePreviewData }) {
  const { provider, service, custom_pricing: pricing } = data;
  const images = photoUrls(pricing?.image_urls);
  const customDescription =
    typeof pricing?.description === "string" ? pricing.description.trim() : "";
  const description = customDescription || service.description?.trim();
  const { type, label: price } = getServiceListingPrice(pricing);
  const verification = provider.is_verified;
  const activeAccount =
    provider.is_active && provider.account_status === "active";
  const status = !data.is_active
    ? "Paused"
    : activeAccount
      ? "Active"
      : "Hidden";
  const visibilityNote = !data.is_active
    ? "Resume this service from My services to make it visible again."
    : activeAccount
      ? null
      : verification
        ? "Your provider account is currently hidden from customers."
        : "Finish verifying your account so customers can find your services.";
  const editPath = `${servicesPath}/${data.id}/edit`;
  const publicPath = `/services/provider/${provider.id}/service/${data.id}`;
  const areaCount = provider.service_areas.length;
  const reviewCount = provider.rating_count ?? 0;

  return (
    <article
      className={`${homeFont.variable} ${headerStyles.page} ${styles.page}`}
      aria-labelledby="preview-title"
    >
      <header className={styles.top}>
        <div>
          <Link href={servicesPath} className={headerStyles.back}>
            <ArrowLeft size={17} aria-hidden="true" /> My services
          </Link>
          <p>Service preview</p>
        </div>
        <Link href={editPath} className={`${styles.edit} action-primary`}>
          <Pencil size={16} aria-hidden="true" /> Edit service
        </Link>
      </header>

      <div className={styles.gallery}>
        {images.length ? (
          <ServiceImageGallery
            key={data.id}
            images={images}
            title={service.name}
          />
        ) : (
          <div className={styles.noPhoto}>
            <Camera size={21} aria-hidden="true" />
            <span>No photos added</span>
          </div>
        )}
      </div>

      <div className={styles.layout}>
        <header className={`${headerStyles.heading} ${styles.intro}`}>
          <p className={styles.category}>
            {service.subcategory_name || service.category_name}
          </p>
          <h1 id="preview-title">{service.name}</h1>
          <div className={styles.byline}>
            <span>{provider.business_name?.trim() || "Service provider"}</span>
            {verification && (
              <span className={styles.verified}>
                <BadgeCheck size={17} aria-hidden="true" /> Verified provider
              </span>
            )}
          </div>
        </header>

        <aside className={styles.summary} aria-label="Price and listing status">
          <p className={styles.status} data-active={status === "Active"}>
            {status}
          </p>
          <p className={styles.price}>{price}</p>
          {type === "starting_from" && (
            <p className={styles.hint}>Final price depends on the job.</p>
          )}
          {type === "quote_only" && (
            <p className={styles.hint}>
              Customers request a quote for their job.
            </p>
          )}
          {visibilityNote && <p className={styles.hint}>{visibilityNote}</p>}
          {status === "Active" && (
            <Link className={styles.link} href={publicPath} prefetch={false}>
              View public listing <ArrowUpRight size={16} aria-hidden="true" />
            </Link>
          )}
          {status === "Hidden" && !verification && (
            <Link className={styles.link} href="/dashboard/verify-provider">
              Verify account <ArrowUpRight size={16} aria-hidden="true" />
            </Link>
          )}
        </aside>

        <div className={styles.details}>
          <section aria-labelledby="preview-description">
            <h2 id="preview-description">About this service</h2>
            <p className={styles.description}>
              {description ||
                "Add a description so customers know what’s included."}
            </p>
            {!description && (
              <Link className={styles.link} href={editPath}>
                Add a description <ArrowUpRight size={16} aria-hidden="true" />
              </Link>
            )}
          </section>
          <section aria-labelledby="preview-areas">
            <h2 id="preview-areas">Service areas</h2>
            {areaCount > 0 ? (
              <ul className={styles.areas}>
                {provider.service_areas.map((area) => (
                  <li key={area}>
                    <MapPin size={16} aria-hidden="true" />
                    {area}
                  </li>
                ))}
              </ul>
            ) : (
              <p>
                {provider.primary_location?.trim() ||
                  "No service areas are listed."}
              </p>
            )}
          </section>
          {(reviewCount > 0 || (provider.total_jobs_completed ?? 0) > 0) && (
            <section aria-labelledby="preview-provider">
              <h2 id="preview-provider">Provider track record</h2>
              <div className={styles.track}>
                {reviewCount > 0 && (
                  <Link
                    className={styles.link}
                    href="/dashboard/provider/reviews"
                  >
                    <Star size={17} aria-hidden="true" />
                    {provider.rating_average != null &&
                      `${formatRating(provider.rating_average)} / 5 · `}
                    {reviewCount.toLocaleString("en-KE")}{" "}
                    {reviewCount === 1 ? "review" : "reviews"}
                  </Link>
                )}
                {(provider.total_jobs_completed ?? 0) > 0 && (
                  <p>
                    {provider.total_jobs_completed?.toLocaleString("en-KE")}{" "}
                    completed jobs
                  </p>
                )}
              </div>
            </section>
          )}
        </div>
      </div>
    </article>
  );
}
