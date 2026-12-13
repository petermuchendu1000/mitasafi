/**
 * Landlord Inquiries API
 * 
 * GET /api/landlord/inquiries
 * 
 * Returns all inquiries for the authenticated landlord's listings.
 */

import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { formatInquiry, inquirySelection } from "./data";

export async function GET() {
  try {
    const supabase = await createClient();
    
    // Check authentication
    const { data: { user }, error: authError } = await supabase.auth.getUser();
    
    if (authError || !user) {
      return NextResponse.json(
        { error: "Authentication required" },
        { status: 401 }
      );
    }

    // Get all inquiries for landlord's listings
    const { data: inquiries, error } = await supabase
      .from("inquiries")
      .select(inquirySelection)
      .eq("landlord_id", user.id)
      .order("created_at", { ascending: false });

    if (error) {
      console.error("Error fetching inquiries:", error);
      return NextResponse.json(
        { error: "Failed to fetch inquiries" },
        { status: 500 }
      );
    }

    return NextResponse.json({
      inquiries: (inquiries ?? []).map(formatInquiry),
    });
  } catch (error) {
    console.error("Landlord inquiries API error:", error);
    return NextResponse.json(
      { error: "An unexpected error occurred" },
      { status: 500 }
    );
  }
}
