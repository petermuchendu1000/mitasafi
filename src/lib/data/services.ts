import { createClient } from "@/lib/supabase/client";

export interface ServiceWithCategory {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  keywords?: string[];
  subcategory_id: string;
  subcategory_name: string;
  subcategory_slug: string;
  category_id: string;
  category_name: string;
  category_slug: string;
  full_path: string;
}

export interface ServiceCategory {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  icon: string | null;
  display_order: number;
  is_primary: boolean;
  is_active: boolean;
}

export interface ServiceSubcategory {
  id: string;
  name: string;
  description: string | null;
  category_id: string;
}

const serviceColumns = `
  id, name, slug, description, keywords, category_id, category_name, category_slug,
  subcategory_id, subcategory_name, subcategory_slug, full_path
`;

function selectableService(row: {
  id: string | null;
  name: string | null;
  slug: string | null;
  description: string | null;
  keywords?: string[] | null;
  category_id: string | null;
  category_name: string | null;
  category_slug: string | null;
  subcategory_id: string | null;
  subcategory_name: string | null;
  subcategory_slug: string | null;
  full_path: string | null;
}): ServiceWithCategory[] {
  if (!row.id || !row.name || !row.slug || !row.category_id) return [];
  return [{
    id: row.id,
    name: row.name,
    slug: row.slug,
    description: row.description,
    ...(row.keywords?.length ? { keywords: row.keywords } : {}),
    category_id: row.category_id,
    category_name: row.category_name ?? "",
    category_slug: row.category_slug ?? "",
    subcategory_id: row.subcategory_id ?? "",
    subcategory_name: row.subcategory_name ?? "",
    subcategory_slug: row.subcategory_slug ?? "",
    full_path: row.full_path ?? "",
  }];
}

export async function getAllServicesWithCategories(): Promise<{
  data: ServiceWithCategory[];
  error: string | null;
}> {
  const supabase = createClient();
  const { data, error } = await supabase
    .from("service_catalog_public")
    .select(serviceColumns)
    .order("category_id")
    .order("created_at")
    .order("id");

  if (error) return { data: [], error: error.message };
  return { data: data.flatMap(selectableService), error: null };
}

export async function getServicesByCategoryIds(categoryIds: string[]): Promise<{
  data: ServiceWithCategory[];
  error: string | null;
}> {
  if (!categoryIds.length) return { data: [], error: null };

  const supabase = createClient();
  const { data, error } = await supabase
    .from("service_catalog_public")
    .select(serviceColumns)
    .in("category_id", categoryIds)
    .order("created_at")
    .order("id");

  if (error) return { data: [], error: error.message };
  return { data: data.flatMap(selectableService), error: null };
}

/**
 * Get published services by category
 */
export async function getServicesByCategory(categorySlug: string): Promise<{
  data: ServiceWithCategory[];
  error: string | null;
}> {
  const supabase = createClient();
  
  const { data, error } = await supabase
    .from("service_catalog_public")
    .select(serviceColumns)
    .eq("category_slug", categorySlug)
    .order("subcategory_name", { ascending: true })
    .order("name", { ascending: true });

  if (error) {
    console.error("Error fetching services by category:", error);
    return { data: [], error: error.message };
  }

  return { data: data.flatMap(selectableService), error: null };
}

/**
 * Get published services by subcategory
 */
export async function getServicesBySubcategory(subcategoryId: string): Promise<{
  data: ServiceWithCategory[];
  error: string | null;
}> {
  const supabase = createClient();
  
  const { data, error } = await supabase
    .from("service_catalog_public")
    .select(serviceColumns)
    .eq("subcategory_id", subcategoryId)
    .order("name", { ascending: true });

  if (error) {
    console.error("Error fetching services by subcategory:", error);
    return { data: [], error: error.message };
  }

  return { data: data.flatMap(selectableService), error: null };
}

/**
 * Search published services using full-text search
 */
export async function searchServices(query: string): Promise<{
  data: ServiceWithCategory[];
  error: string | null;
}> {
  if (!query.trim()) {
    return { data: [], error: null };
  }

  const supabase = createClient();
  
  const { data, error } = await supabase
    .from("service_catalog_public")
    .select(serviceColumns)
    .textSearch("search_vector", query, {
      type: "websearch",
      config: "english",
    })
    .limit(50);

  if (error) {
    console.error("Error searching services:", error);
    return { data: [], error: error.message };
  }

  return { data: data.flatMap(selectableService), error: null };
}

/**
 * Get published categories
 */
export async function getAllCategories(): Promise<{
  data: ServiceCategory[];
  error: string | null;
}> {
  const supabase = createClient();
  
  const { data, error } = await supabase
    .from("service_categories")
    .select("id, name, slug, description, icon, display_order, is_primary, is_active")
    .eq("is_active", true)
    .order("display_order", { ascending: true });

  if (error) {
    console.error("Error fetching categories:", error);
    return { data: [], error: error.message };
  }

  return { data: (data || []) as unknown as ServiceCategory[], error: null };
}

/**
 * Get subcategories for a specific category
 */
export async function getSubcategoriesByCategory(categoryId: string): Promise<{
  data: ServiceSubcategory[];
  error: string | null;
}> {
  const supabase = createClient();
  
  const { data, error } = await supabase
    .from("service_subcategories")
    .select("id, name, description, category_id, category:service_categories!inner(id)")
    .eq("category_id", categoryId)
    .eq("is_active", true)
    .eq("category.is_active", true)
    .order("name", { ascending: true });

  if (error) {
    console.error("Error fetching subcategories:", error);
    return { data: [], error: error.message };
  }

  return { data: (data || []) as unknown as ServiceSubcategory[], error: null };
}
