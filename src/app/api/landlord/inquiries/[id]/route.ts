/**
 * Landlord Inquiry Detail API
 * 
 * GET opens the exact inquiry for its owner.
 * PATCH updates its status or notes.
 */

import { NextRequest, NextResponse } from "next/server";
import { sanitizeUUID } from "@/lib/security/sanitize";
import { createClient } from "@/lib/supabase/server";
import type { Database } from "@/types/database";
import { formatInquiry, inquirySelection, isInquiryStatus } from "../data";

interface UpdateInquiryBody {
  status?: string;
  landlord_notes?: string | null;
}

const privateHeaders = { "Cache-Control": "private, no-store" };

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const inquiryId = sanitizeUUID((await params).id);
  const unavailable = () =>
    NextResponse.json(
      { error: "Inquiry not found" },
      { status: 404, headers: privateHeaders },
    );
  if (!inquiryId) return unavailable();

  try {
    const supabase = await createClient();
    const { data: { user }, error: authError } = await supabase.auth.getUser();
    if (authError || !user || user.is_anonymous) {
      return NextResponse.json(
        { error: "Authentication required" },
        { status: 401, headers: privateHeaders },
      );
    }

    const { data, error } = await supabase
      .from("inquiries")
      .select(inquirySelection)
      .eq("landlord_id", user.id)
      .eq("id", inquiryId)
      .maybeSingle();
    if (error) throw error;
    if (!data) return unavailable();

    return NextResponse.json(
      { inquiry: formatInquiry(data) },
      { headers: privateHeaders },
    );
  } catch {
    return NextResponse.json(
      { error: "Couldn’t load the inquiry. Try again." },
      { status: 503, headers: privateHeaders },
    );
  }
}

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const inquiryId = sanitizeUUID((await params).id);
    if (!inquiryId) {
      return NextResponse.json({ error: "Inquiry not found" }, { status: 404 });
    }
    const supabase = await createClient();
    
    // Check authentication
    const { data: { user }, error: authError } = await supabase.auth.getUser();
    
    if (authError || !user) {
      return NextResponse.json(
        { error: "Authentication required" },
        { status: 401 }
      );
    }

    const body: UpdateInquiryBody = await request.json();

    // Validate status if provided
    if (body.status && !isInquiryStatus(body.status)) {
      return NextResponse.json(
        { error: "Invalid status" },
        { status: 400 }
      );
    }

    // Check that inquiry belongs to landlord
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data: inquiry, error: fetchError } = await (supabase as any)
      .from("inquiries")
      .select("id, landlord_id")
      .eq("id", inquiryId)
      .single();

    if (fetchError || !inquiry) {
      return NextResponse.json(
        { error: "Inquiry not found" },
        { status: 404 }
      );
    }

    if (inquiry.landlord_id !== user.id) {
      return NextResponse.json(
        { error: "Not authorized to update this inquiry" },
        { status: 403 }
      );
    }

    // Update inquiry
    const updateData: Database["public"]["Tables"]["inquiries"]["Update"] = {};
    if (body.status) updateData.status = body.status;
    if (body.landlord_notes !== undefined) updateData.landlord_notes = body.landlord_notes;

    const { data: updated, error: updateError } = await supabase
      .from("inquiries")
      .update(updateData)
      .eq("id", inquiryId)
      .eq("landlord_id", user.id)
      .select("id")
      .maybeSingle();

    if (updateError) {
      console.error("Error updating inquiry:", updateError);
      return NextResponse.json(
        { error: "Failed to update inquiry" },
        { status: 500 }
      );
    }

    if (!updated) {
      return NextResponse.json({ error: "Inquiry not found" }, { status: 404 });
    }

    return NextResponse.json({
      success: true,
      message: "Inquiry updated successfully",
    });
  } catch (error) {
    console.error("Landlord inquiry update API error:", error);
    return NextResponse.json(
      { error: "An unexpected error occurred" },
      { status: 500 }
    );
  }
}
