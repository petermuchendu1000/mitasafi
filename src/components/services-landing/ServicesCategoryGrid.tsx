"use client";

import { useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { ChevronDown, ChevronRight } from "lucide-react";
import { Container } from "@/components/ui/Container";
import { Section, SectionHeader } from "@/components/ui/Section";
import { cn } from "@/lib/utils";
import { SERVICES_IMAGES } from "./images";

const primary = [
  { name: "Plumbing", slug: "plumbing", image: SERVICES_IMAGES.catPlumbing },
  {
    name: "Electrical",
    slug: "electrical",
    image: SERVICES_IMAGES.catElectrical,
  },
  {
    name: "Water & Gas Delivery",
    slug: "water-gas-delivery",
    image: SERVICES_IMAGES.catWaterGas,
  },
  { name: "Cleaning", slug: "cleaning", image: SERVICES_IMAGES.catCleaning },
  { name: "Laundry", slug: "laundry", image: SERVICES_IMAGES.catLaundry },
  {
    name: "Pest Control",
    slug: "pest-control",
    image: SERVICES_IMAGES.catPestControl,
  },
  { name: "Carpentry", slug: "carpentry", image: SERVICES_IMAGES.catCarpentry },
  { name: "Painting", slug: "painting", image: SERVICES_IMAGES.catPainting },
  {
    name: "Moving & Relocation",
    slug: "moving-relocation",
    image: SERVICES_IMAGES.catMoving,
  },
  {
    name: "Internet & Networking",
    slug: "internet-networking",
    image: SERVICES_IMAGES.catInternet,
  },
  {
    name: "Gardening & Landscaping",
    slug: "gardening-landscaping",
    image: SERVICES_IMAGES.catGardening,
  },
] as const;

const additional = [
  { name: "Garbage & Junk Removal", slug: "garbage-junk-removal" },
  { name: "IT & Tech Support", slug: "it-tech-support" },
  { name: "Welding & Metal Works", slug: "welding-metal-works" },
  { name: "Glass & Aluminium Works", slug: "glass-aluminium-works" },
  { name: "Beauty at Home", slug: "beauty-home-services" },
  { name: "Events & Planning", slug: "events-planning" },
  { name: "Childcare & Home Care", slug: "childcare-home-care" },
  { name: "Taxi & Rides", slug: "taxi-rides" },
  { name: "Shopping Assistance", slug: "shopping-assistance" },
] as const;

const initialMobileCount = 6;

export function ServicesCategoryGrid() {
  const [showAll, setShowAll] = useState(false);

  return (
    <Section background="white" padding="md" id="service-categories">
      <Container>
        <SectionHeader title="Browse by service" align="left" />

        <ul
          id="featured-service-categories"
          className="mt-6 grid grid-cols-2 gap-x-3 gap-y-5 sm:grid-cols-3 md:gap-x-5 lg:grid-cols-4"
          aria-label="Service categories"
          role="list"
        >
          {primary.map(({ name, slug, image }, index) => (
            <li
              key={slug}
              className={cn(
                "min-w-0",
                index >= initialMobileCount && !showAll && "hidden sm:block",
              )}
            >
              <Link
                href={`/services/browse?category=${slug}`}
                className="group block h-full rounded-lg"
              >
                <div className="relative aspect-[16/10] overflow-hidden rounded-lg bg-[var(--soft)]">
                  <Image
                    src={image}
                    alt=""
                    fill
                    sizes="(max-width: 639px) 50vw, (max-width: 1023px) 33vw, 25vw"
                    className="object-cover"
                  />
                </div>
                <span className="flex min-h-[44px] items-center justify-between gap-2 py-1.5 text-sm font-semibold text-[var(--ink)] group-hover:underline sm:text-base">
                  {name}
                  <ChevronRight
                    size={17}
                    className="shrink-0 text-[var(--brand-link)]"
                    aria-hidden="true"
                  />
                </span>
              </Link>
            </li>
          ))}
        </ul>

        <button
          type="button"
          onClick={() => setShowAll((previous) => !previous)}
          aria-controls="featured-service-categories"
          aria-expanded={showAll}
          className="mt-2 inline-flex min-h-[44px] items-center gap-1.5 text-sm font-semibold text-[var(--brand-link)] sm:hidden"
        >
          {showAll ? "Show fewer photos" : "Show all photo categories"}
          <ChevronDown
            size={17}
            className={cn(showAll && "rotate-180")}
            aria-hidden="true"
          />
        </button>

        <details className="group mt-4 border-y border-[var(--line)]">
          <summary className="flex min-h-[48px] cursor-pointer list-none items-center justify-between gap-2 py-2 font-semibold text-[var(--brand-link)] [&::-webkit-details-marker]:hidden">
            More service categories
            <ChevronDown
              size={18}
              className="shrink-0 group-open:rotate-180"
              aria-hidden="true"
            />
          </summary>
          <ul
            className="grid gap-x-5 pb-2 sm:grid-cols-2 lg:grid-cols-3"
            role="list"
          >
            {additional.map(({ name, slug }) => (
              <li key={slug}>
                <Link
                  href={`/services/browse?category=${slug}`}
                  className="inline-flex min-h-[44px] items-center text-sm text-[var(--ink)] hover:underline"
                >
                  {name}
                </Link>
              </li>
            ))}
          </ul>
        </details>
      </Container>
    </Section>
  );
}
