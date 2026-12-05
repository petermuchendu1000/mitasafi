import type { Metadata } from "next";
import Link from "next/link";
import Image from "next/image";
import { redirect } from "next/navigation";
import {
  ArrowLeft,
  ArrowUpRight,
  Camera,
  ChevronRight,
  Clock3,
  Link2,
  MapPin,
  UserRound,
} from "lucide-react";
import { homeFont } from "@/components/landing/home-font";
import { getCachedUser, getProviderWithProfile } from "@/lib/cache/queries";
import { getProviderProfile, getNeighborhoodsByCluster } from "./actions";
import { ProfileBasicsForm } from "./ProfileBasicsForm";
import { ProfilePhotoUpload } from "./ProfilePhotoUpload";
import { ServiceAreasForm } from "./ServiceAreasForm";
import { SocialLinksForm } from "./SocialLinksForm";
import styles from "./profile.module.css";

const profilePath = "/dashboard/provider/profile";

export const metadata: Metadata = {
  title: "My profile | MitaSafi Provider",
  robots: { index: false, follow: false },
};

export default async function ProviderProfilePage({
  searchParams,
}: {
  searchParams: Promise<{ edit?: string | string[] }>;
}) {
  const { user } = await getCachedUser();
  if (!user) redirect("/login?redirectTo=%2Fdashboard%2Fprovider%2Fprofile");

  const { edit } = await searchParams;
  const [details, { profile, areas }, locations] = await Promise.all([
    getProviderWithProfile(user.id),
    getProviderProfile(),
    edit === "areas" ? getNeighborhoodsByCluster() : null,
  ]);

  const name =
    profile?.business_name?.trim() ||
    details.data?.profile.full_name?.trim() ||
    "Your provider profile";
  const headline = profile?.headline?.trim();
  const bio = profile?.bio?.trim();
  const photo = profile?.profile_photo_url;
  const areaNames = [...new Set(areas.map((area) => area.area_name))];
  const openDays =
    profile?.working_hours?.filter((day) => day.is_available).length ?? 0;
  const linkCount = Object.values(profile?.social_links ?? {}).filter(
    Boolean,
  ).length;
  const basicsReady = Boolean(
    headline &&
    headline.length >= 10 &&
    bio &&
    bio.length >= 100 &&
    profile?.years_experience &&
    profile?.languages?.length,
  );
  const essentials = [
    Boolean(photo),
    basicsReady,
    areaNames.length > 0,
    openDays > 0,
  ];
  const completed = essentials.filter(Boolean).length;

  const sections = [
    {
      id: "about",
      title: "About you",
      detail: basicsReady
        ? "Bio, experience and languages"
        : "Add a headline and bio",
      icon: UserRound,
    },
    {
      id: "photo",
      title: "Profile photo",
      detail: photo ? "Photo added" : "Add a clear photo",
      icon: Camera,
    },
    {
      id: "areas",
      title: "Service areas",
      detail:
        areaNames.slice(0, 2).join(", ") +
          (areaNames.length > 2 ? ` +${areaNames.length - 2} more` : "") ||
        "Choose where you work",
      icon: MapPin,
    },
    {
      id: "availability",
      title: "Working hours",
      detail: openDays
        ? `Open ${openDays} ${openDays === 1 ? "day" : "days"} a week`
        : "Add your weekly hours",
      icon: Clock3,
    },
    {
      id: "links",
      title: "Online links",
      detail: linkCount
        ? `${linkCount} ${linkCount === 1 ? "link" : "links"} added`
        : "Website and social links · Optional",
      icon: Link2,
    },
  ];
  const active = sections.find(
    (section) => section.id !== "availability" && section.id === edit,
  );
  const currentUrl = active ? `${profilePath}?edit=${active.id}` : profilePath;
  const initials = name
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0])
    .join("")
    .toUpperCase();

  return (
    <article
      className={`${homeFont.variable} ${styles.page}`}
      aria-labelledby="profile-title"
    >
      <header className={styles.header}>
        <Link
          className={styles.back}
          href={active ? profilePath : "/dashboard/provider"}
        >
          <ArrowLeft size={16} aria-hidden="true" />{" "}
          {active ? "My profile" : "Dashboard"}
        </Link>
        <h1 id="profile-title">{active?.title ?? "My profile"}</h1>
        {!active && <p>Manage what clients see when they find you.</p>}
      </header>

      {!profile || locations?.error ? (
        <section className={styles.edit}>
          <h2>
            {locations?.error
              ? "We couldn’t load your service areas"
              : "We couldn’t load your profile"}
          </h2>
          <a className={styles.back} href={currentUrl}>
            Try again
          </a>
        </section>
      ) : active ? (
        <div className={styles.edit} key={active.id}>
          {active.id === "about" && (
            <ProfileBasicsForm
              initialData={{
                headline: profile.headline ?? "",
                bio: profile.bio ?? "",
                years_experience: profile.years_experience ?? "",
                languages: profile.languages ?? ["English", "Swahili"],
              }}
            />
          )}
          {active.id === "photo" && (
            <ProfilePhotoUpload initialPhotoUrl={photo ?? null} />
          )}
          {active.id === "links" && (
            <SocialLinksForm initialData={profile.social_links} />
          )}
          {active.id === "areas" && locations && (
            <ServiceAreasForm
              clusters={locations.clusters}
              initialAreas={areas}
              initialRadius={profile.service_radius_km ?? 10}
            />
          )}
        </div>
      ) : (
        <div className={styles.overview}>
          <section className={styles.summary} aria-labelledby="provider-name">
            <div className={styles.identity}>
              <div className={styles.avatar}>
                {photo ? (
                  <Image
                    src={photo}
                    unoptimized
                    alt=""
                    width={72}
                    height={72}
                  />
                ) : (
                  <span aria-hidden="true">{initials}</span>
                )}
              </div>
              <div>
                <h2 id="provider-name">{name}</h2>
                {headline && <p>{headline}</p>}
              </div>
            </div>
            <div className={styles.progress}>
              <div>
                <label htmlFor="profile-progress">Profile essentials</label>
                <span>
                  {completed} of {essentials.length} ready
                </span>
              </div>
              <progress
                id="profile-progress"
                max={essentials.length}
                value={completed}
              />
            </div>
            {profile.account_status === "active" && (
              <Link
                className={styles.publicLink}
                href={`/services/provider/${profile.id}`}
              >
                View public profile{" "}
                <ArrowUpRight size={16} aria-hidden="true" />
              </Link>
            )}
          </section>

          <section
            className={styles.sectionList}
            aria-labelledby="edit-profile-title"
          >
            <h2 id="edit-profile-title">Edit profile</h2>
            <ul>
              {sections.map(({ id, title, detail, icon: Icon }) => (
                <li key={id}>
                  <Link
                    href={
                      id === "availability"
                        ? "/dashboard/provider/availability"
                        : `${profilePath}?edit=${id}`
                    }
                    prefetch={false}
                  >
                    <Icon size={20} strokeWidth={1.7} aria-hidden="true" />
                    <span>
                      <strong>{title}</strong>
                      <span>{detail}</span>
                    </span>
                    <ChevronRight size={17} aria-hidden="true" />
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        </div>
      )}
    </article>
  );
}
