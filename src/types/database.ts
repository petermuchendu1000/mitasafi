export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[];

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "14.18";
  };
  public: {
    Tables: {
      analytics_events: {
        Row: {
          created_at: string;
          event_name: string;
          id: string;
          page_path: string | null;
          properties: Json | null;
          referrer: string | null;
          session_id: string | null;
          user_agent: string | null;
          user_id: string | null;
        };
        Insert: {
          created_at?: string;
          event_name: string;
          id?: string;
          page_path?: string | null;
          properties?: Json | null;
          referrer?: string | null;
          session_id?: string | null;
          user_agent?: string | null;
          user_id?: string | null;
        };
        Update: {
          created_at?: string;
          event_name?: string;
          id?: string;
          page_path?: string | null;
          properties?: Json | null;
          referrer?: string | null;
          session_id?: string | null;
          user_agent?: string | null;
          user_id?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "analytics_events_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "analytics_events_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: false;
            referencedRelation: "profiles_public";
            referencedColumns: ["id"];
          },
        ];
      };
      api_keys: {
        Row: {
          created_at: string | null;
          expires_at: string | null;
          id: string;
          is_active: boolean | null;
          key_hash: string;
          key_name: string;
          last_used_at: string | null;
          permissions: Json;
          provider_id: string | null;
          updated_at: string | null;
          usage_count: number | null;
        };
        Insert: {
          created_at?: string | null;
          expires_at?: string | null;
          id?: string;
          is_active?: boolean | null;
          key_hash: string;
          key_name: string;
          last_used_at?: string | null;
          permissions: Json;
          provider_id?: string | null;
          updated_at?: string | null;
          usage_count?: number | null;
        };
        Update: {
          created_at?: string | null;
          expires_at?: string | null;
          id?: string;
          is_active?: boolean | null;
          key_hash?: string;
          key_name?: string;
          last_used_at?: string | null;
          permissions?: Json;
          provider_id?: string | null;
          updated_at?: string | null;
          usage_count?: number | null;
        };
        Relationships: [
          {
            foreignKeyName: "api_keys_provider_id_fkey";
            columns: ["provider_id"];
            isOneToOne: false;
            referencedRelation: "provider_capacity_status";
            referencedColumns: ["provider_id"];
          },
          {
            foreignKeyName: "api_keys_provider_id_fkey";
            columns: ["provider_id"];
            isOneToOne: false;
            referencedRelation: "service_providers";
            referencedColumns: ["id"];
          },
        ];
      };
      audit_log: {
        Row: {
          action: string;
          created_at: string | null;
          details: Json | null;
          entity_id: string;
          entity_type: string;
          id: string;
          ip_address: unknown;
          user_agent: string | null;
          user_id: string | null;
          user_role: string | null;
        };
        Insert: {
          action: string;
          created_at?: string | null;
          details?: Json | null;
          entity_id: string;
          entity_type: string;
          id?: string;
          ip_address?: unknown;
          user_agent?: string | null;
          user_id?: string | null;
          user_role?: string | null;
        };
        Update: {
          action?: string;
          created_at?: string | null;
          details?: Json | null;
          entity_id?: string;
          entity_type?: string;
          id?: string;
          ip_address?: unknown;
          user_agent?: string | null;
          user_id?: string | null;
          user_role?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "audit_log_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "audit_log_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: false;
            referencedRelation: "profiles_public";
            referencedColumns: ["id"];
          },
        ];
      };
      blocked_users: {
        Row: {
          blocked_id: string;
          blocker_id: string;
          created_at: string | null;
          id: string;
          reason: string | null;
        };
        Insert: {
          blocked_id: string;
          blocker_id: string;
          created_at?: string | null;
          id?: string;
          reason?: string | null;
        };
        Update: {
          blocked_id?: string;
          blocker_id?: string;
          created_at?: string | null;
          id?: string;
          reason?: string | null;
        };
        Relationships: [];
      };
      booking_commitments: {
        Row: {
          booking_id: string;
          capacity_scope: Database["public"]["Enums"]["capacity_scope_type"];
          committed_from: string;
          committed_to: string;
          completed_at: string | null;
          concurrent_units_reserved: number;
          created_at: string;
          created_by: string | null;
          id: string;
          provider_id: string;
          released_at: string | null;
          released_reason: string | null;
          service_id: string;
          status: string;
        };
        Insert: {
          booking_id: string;
          capacity_scope: Database["public"]["Enums"]["capacity_scope_type"];
          committed_from: string;
          committed_to: string;
          completed_at?: string | null;
          concurrent_units_reserved: number;
          created_at?: string;
          created_by?: string | null;
          id?: string;
          provider_id: string;
          released_at?: string | null;
          released_reason?: string | null;
          service_id: string;
          status?: string;
        };
        Update: {
          booking_id?: string;
          capacity_scope?: Database["public"]["Enums"]["capacity_scope_type"];
          committed_from?: string;
          committed_to?: string;
          completed_at?: string | null;
          concurrent_units_reserved?: number;
          created_at?: string;
          created_by?: string | null;
          id?: string;
          provider_id?: string;
          released_at?: string | null;
          released_reason?: string | null;
          service_id?: string;
          status?: string;
        };
        Relationships: [
          {
            foreignKeyName: "booking_commitments_booking_id_fkey";
            columns: ["booking_id"];
            isOneToOne: true;
            referencedRelation: "booking_full_details";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "booking_commitments_booking_id_fkey";
            columns: ["booking_id"];
            isOneToOne: true;
            referencedRelation: "bookings";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "booking_commitments_booking_id_fkey";
            columns: ["booking_id"];
            isOneToOne: true;
            referencedRelation: "bookings_with_legacy_busy";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "booking_commitments_created_by_fkey";
            columns: ["created_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "booking_commitments_created_by_fkey";
            columns: ["created_by"];
            isOneToOne: false;
            referencedRelation: "profiles_public";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "booking_commitments_provider_id_fkey";
            columns: ["provider_id"];
            isOneToOne: false;
            referencedRelation: "provider_capacity_status";
            referencedColumns: ["provider_id"];
          },
          {
            foreignKeyName: "booking_commitments_provider_id_fkey";
            columns: ["provider_id"];
            isOneToOne: false;
            referencedRelation: "service_providers";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "booking_commitments_service_id_fkey";
            columns: ["service_id"];
            isOneToOne: false;
            referencedRelation: "services";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "booking_commitments_service_id_fkey";
            columns: ["service_id"];
            isOneToOne: false;
            referencedRelation: "services_with_categories";
            referencedColumns: ["id"];
          },
        ];
      };
      booking_delivery_details: {
        Row: {
          booking_id: string;
          created_at: string | null;
          delivery_photos: Json | null;
          delivery_type: string | null;
          dropoff_instructions: string | null;
          dropoff_location_id: string;
          dropoff_time_window_end: string | null;
          dropoff_time_window_start: string | null;
          item_description: string;
          pickup_instructions: string | null;
          pickup_location_id: string;
          pickup_photos: Json | null;
          pickup_time_window_end: string | null;
          pickup_time_window_start: string | null;
          proof_of_delivery_required: boolean | null;
          quantity: number;
          requires_signature: boolean | null;
          special_instructions: string | null;
          unit: string;
          updated_at: string | null;
        };
        Insert: {
          booking_id: string;
          created_at?: string | null;
          delivery_photos?: Json | null;
          delivery_type?: string | null;
          dropoff_instructions?: string | null;
          dropoff_location_id: string;
          dropoff_time_window_end?: string | null;
          dropoff_time_window_start?: string | null;
          item_description: string;
          pickup_instructions?: string | null;
          pickup_location_id: string;
          pickup_photos?: Json | null;
          pickup_time_window_end?: string | null;
          pickup_time_window_start?: string | null;
          proof_of_delivery_required?: boolean | null;
          quantity: number;
          requires_signature?: boolean | null;
          special_instructions?: string | null;
          unit: string;
          updated_at?: string | null;
        };
        Update: {
          booking_id?: string;
          created_at?: string | null;
          delivery_photos?: Json | null;
          delivery_type?: string | null;
          dropoff_instructions?: string | null;
          dropoff_location_id?: string;
          dropoff_time_window_end?: string | null;
          dropoff_time_window_start?: string | null;
          item_description?: string;
          pickup_instructions?: string | null;
          pickup_location_id?: string;
          pickup_photos?: Json | null;
          pickup_time_window_end?: string | null;
          pickup_time_window_start?: string | null;
          proof_of_delivery_required?: boolean | null;
          quantity?: number;
          requires_signature?: boolean | null;
          special_instructions?: string | null;
          unit?: string;
          updated_at?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "booking_delivery_details_booking_id_fkey";
            columns: ["booking_id"];
            isOneToOne: true;
            referencedRelation: "booking_full_details";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "booking_delivery_details_booking_id_fkey";
            columns: ["booking_id"];
            isOneToOne: true;
            referencedRelation: "bookings";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "booking_delivery_details_booking_id_fkey";
            columns: ["booking_id"];
            isOneToOne: true;
            referencedRelation: "bookings_with_legacy_busy";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "booking_delivery_details_dropoff_location_id_fkey";
            columns: ["dropoff_location_id"];
            isOneToOne: false;
            referencedRelation: "locations";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "booking_delivery_details_pickup_location_id_fkey";
            columns: ["pickup_location_id"];
            isOneToOne: false;
            referencedRelation: "locations";
            referencedColumns: ["id"];
          },
        ];
      };
      booking_disputes: {
        Row: {
          booking_id: string;
          booking_status_before_dispute:
            | Database["public"]["Enums"]["booking_status"]
            | null;
          created_at: string | null;
          description: string;
          desired_resolution: string | null;
          dispute_type: string;
          evidence_urls: Json | null;
          id: string;
          refund_amount: number | null;
          refund_confirmed_at: string | null;
          refund_payment_id: string | null;
          refund_review_reason: string | null;
          refund_status: string | null;
          reported_by: string;
          reported_by_role: string;
          resolution: string | null;
          resolved_at: string | null;
          resolved_by: string | null;
          severity: Database["public"]["Enums"]["dispute_severity"] | null;
          status: string | null;
          updated_at: string | null;
        };
        Insert: {
          booking_id: string;
          booking_status_before_dispute?:
            | Database["public"]["Enums"]["booking_status"]
            | null;
          created_at?: string | null;
          description: string;
          desired_resolution?: string | null;
          dispute_type: string;
          evidence_urls?: Json | null;
          id?: string;
          refund_amount?: number | null;
          refund_confirmed_at?: string | null;
          refund_payment_id?: string | null;
          refund_review_reason?: string | null;
          refund_status?: string | null;
          reported_by: string;
          reported_by_role: string;
          resolution?: string | null;
          resolved_at?: string | null;
          resolved_by?: string | null;
          severity?: Database["public"]["Enums"]["dispute_severity"] | null;
          status?: string | null;
          updated_at?: string | null;
        };
        Update: {
          booking_id?: string;
          booking_status_before_dispute?:
            | Database["public"]["Enums"]["booking_status"]
            | null;
          created_at?: string | null;
          description?: string;
          desired_resolution?: string | null;
          dispute_type?: string;
          evidence_urls?: Json | null;
          id?: string;
          refund_amount?: number | null;
          refund_confirmed_at?: string | null;
          refund_payment_id?: string | null;
          refund_review_reason?: string | null;
          refund_status?: string | null;
          reported_by?: string;
          reported_by_role?: string;
          resolution?: string | null;
          resolved_at?: string | null;
          resolved_by?: string | null;
          severity?: Database["public"]["Enums"]["dispute_severity"] | null;
          status?: string | null;
          updated_at?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "booking_disputes_booking_id_fkey";
            columns: ["booking_id"];
            isOneToOne: false;
            referencedRelation: "booking_full_details";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "booking_disputes_booking_id_fkey";
            columns: ["booking_id"];
            isOneToOne: false;
            referencedRelation: "bookings";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "booking_disputes_booking_id_fkey";
            columns: ["booking_id"];
            isOneToOne: false;
            referencedRelation: "bookings_with_legacy_busy";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "booking_disputes_reported_by_fkey";
            columns: ["reported_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "booking_disputes_reported_by_fkey";
            columns: ["reported_by"];
            isOneToOne: false;
            referencedRelation: "profiles_public";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "booking_disputes_resolved_by_fkey";
            columns: ["resolved_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "booking_disputes_resolved_by_fkey";
            columns: ["resolved_by"];
            isOneToOne: false;
            referencedRelation: "profiles_public";
            referencedColumns: ["id"];
          },
        ];
      };
      booking_dispute_refund_outcomes: {
        Row: {
          amount: number;
          approval_case_version: string;
          approved_at: string;
          approved_by: string;
          booking_payment_id: string;
          confirmation_case_version: string | null;
          confirmed_at: string | null;
          confirmed_by: string | null;
          currency: string;
          destination_last_four: string;
          dispute_id: string;
          original_receipt: string;
          proof_reference: string | null;
          recorded_at: string | null;
        };
        Insert: {
          amount: number;
          approval_case_version: string;
          approved_at: string;
          approved_by: string;
          booking_payment_id: string;
          confirmation_case_version?: string | null;
          confirmed_at?: string | null;
          confirmed_by?: string | null;
          currency?: string;
          destination_last_four: string;
          dispute_id: string;
          original_receipt: string;
          proof_reference?: string | null;
          recorded_at?: string | null;
        };
        Update: {
          amount?: number;
          approval_case_version?: string;
          approved_at?: string;
          approved_by?: string;
          booking_payment_id?: string;
          confirmation_case_version?: string | null;
          confirmed_at?: string | null;
          confirmed_by?: string | null;
          currency?: string;
          destination_last_four?: string;
          dispute_id?: string;
          original_receipt?: string;
          proof_reference?: string | null;
          recorded_at?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "booking_dispute_refund_outcomes_approved_by_fkey";
            columns: ["approved_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "booking_dispute_refund_outcomes_approved_by_fkey";
            columns: ["approved_by"];
            isOneToOne: false;
            referencedRelation: "profiles_public";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "booking_dispute_refund_outcomes_booking_payment_id_fkey";
            columns: ["booking_payment_id"];
            isOneToOne: false;
            referencedRelation: "booking_payments";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "booking_dispute_refund_outcomes_confirmed_by_fkey";
            columns: ["confirmed_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "booking_dispute_refund_outcomes_confirmed_by_fkey";
            columns: ["confirmed_by"];
            isOneToOne: false;
            referencedRelation: "profiles_public";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "booking_dispute_refund_outcomes_dispute_id_fkey";
            columns: ["dispute_id"];
            isOneToOne: true;
            referencedRelation: "booking_disputes";
            referencedColumns: ["id"];
          },
        ];
      };
      booking_emergency_details: {
        Row: {
          access_notes: string | null;
          booking_id: string;
          created_at: string | null;
          damage_risk_level: Database["public"]["Enums"]["damage_risk_level"];
          is_immediate: boolean | null;
          problem_description: string;
          problem_photos: Json | null;
          updated_at: string | null;
        };
        Insert: {
          access_notes?: string | null;
          booking_id: string;
          created_at?: string | null;
          damage_risk_level: Database["public"]["Enums"]["damage_risk_level"];
          is_immediate?: boolean | null;
          problem_description: string;
          problem_photos?: Json | null;
          updated_at?: string | null;
        };
        Update: {
          access_notes?: string | null;
          booking_id?: string;
          created_at?: string | null;
          damage_risk_level?: Database["public"]["Enums"]["damage_risk_level"];
          is_immediate?: boolean | null;
          problem_description?: string;
          problem_photos?: Json | null;
          updated_at?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "booking_emergency_details_booking_id_fkey";
            columns: ["booking_id"];
            isOneToOne: true;
            referencedRelation: "booking_full_details";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "booking_emergency_details_booking_id_fkey";
            columns: ["booking_id"];
            isOneToOne: true;
            referencedRelation: "bookings";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "booking_emergency_details_booking_id_fkey";
            columns: ["booking_id"];
            isOneToOne: true;
            referencedRelation: "bookings_with_legacy_busy";
            referencedColumns: ["id"];
          },
        ];
      };
      booking_followups: {
        Row: {
          created_at: string | null;
          followup_booking_id: string | null;
          followup_sequence: number;
          id: string;
          notes: string | null;
          original_booking_id: string;
          scheduled_date: string;
          status: string | null;
          updated_at: string | null;
        };
        Insert: {
          created_at?: string | null;
          followup_booking_id?: string | null;
          followup_sequence: number;
          id?: string;
          notes?: string | null;
          original_booking_id: string;
          scheduled_date: string;
          status?: string | null;
          updated_at?: string | null;
        };
        Update: {
          created_at?: string | null;
          followup_booking_id?: string | null;
          followup_sequence?: number;
          id?: string;
          notes?: string | null;
          original_booking_id?: string;
          scheduled_date?: string;
          status?: string | null;
          updated_at?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "booking_followups_followup_booking_id_fkey";
            columns: ["followup_booking_id"];
            isOneToOne: false;
            referencedRelation: "booking_full_details";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "booking_followups_followup_booking_id_fkey";
            columns: ["followup_booking_id"];
            isOneToOne: false;
            referencedRelation: "bookings";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "booking_followups_followup_booking_id_fkey";
            columns: ["followup_booking_id"];
            isOneToOne: false;
            referencedRelation: "bookings_with_legacy_busy";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "booking_followups_original_booking_id_fkey";
            columns: ["original_booking_id"];
            isOneToOne: false;
            referencedRelation: "booking_full_details";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "booking_followups_original_booking_id_fkey";
            columns: ["original_booking_id"];
            isOneToOne: false;
            referencedRelation: "bookings";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "booking_followups_original_booking_id_fkey";
            columns: ["original_booking_id"];
            isOneToOne: false;
            referencedRelation: "bookings_with_legacy_busy";
            referencedColumns: ["id"];
          },
        ];
      };
      booking_media: {
        Row: {
          booking_id: string;
          caption: string | null;
          created_at: string | null;
          id: string;
          media_type: string;
          media_url: string;
          stage: string;
          uploaded_by: string;
          uploaded_by_role: string;
        };
        Insert: {
          booking_id: string;
          caption?: string | null;
          created_at?: string | null;
          id?: string;
          media_type: string;
          media_url: string;
          stage: string;
          uploaded_by: string;
          uploaded_by_role: string;
        };
        Update: {
          booking_id?: string;
          caption?: string | null;
          created_at?: string | null;
          id?: string;
          media_type?: string;
          media_url?: string;
          stage?: string;
          uploaded_by?: string;
          uploaded_by_role?: string;
        };
        Relationships: [
          {
            foreignKeyName: "booking_media_booking_id_fkey";
            columns: ["booking_id"];
            isOneToOne: false;
            referencedRelation: "booking_full_details";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "booking_media_booking_id_fkey";
            columns: ["booking_id"];
            isOneToOne: false;
            referencedRelation: "bookings";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "booking_media_booking_id_fkey";
            columns: ["booking_id"];
            isOneToOne: false;
            referencedRelation: "bookings_with_legacy_busy";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "booking_media_uploaded_by_fkey";
            columns: ["uploaded_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "booking_media_uploaded_by_fkey";
            columns: ["uploaded_by"];
            isOneToOne: false;
            referencedRelation: "profiles_public";
            referencedColumns: ["id"];
          },
        ];
      };
      booking_messages: {
        Row: {
          attachment_mime: string | null;
          attachment_path: string | null;
          booking_id: string;
          created_at: string | null;
          delivered_at: string | null;
          id: string;
          is_read: boolean | null;
          message: string;
          read_at: string | null;
          sender_id: string;
          sender_role: string;
        };
        Insert: {
          attachment_mime?: string | null;
          attachment_path?: string | null;
          booking_id: string;
          created_at?: string | null;
          delivered_at?: string | null;
          id?: string;
          is_read?: boolean | null;
          message: string;
          read_at?: string | null;
          sender_id: string;
          sender_role: string;
        };
        Update: {
          attachment_mime?: string | null;
          attachment_path?: string | null;
          booking_id?: string;
          created_at?: string | null;
          delivered_at?: string | null;
          id?: string;
          is_read?: boolean | null;
          message?: string;
          read_at?: string | null;
          sender_id?: string;
          sender_role?: string;
        };
        Relationships: [
          {
            foreignKeyName: "booking_messages_booking_id_fkey";
            columns: ["booking_id"];
            isOneToOne: false;
            referencedRelation: "booking_full_details";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "booking_messages_booking_id_fkey";
            columns: ["booking_id"];
            isOneToOne: false;
            referencedRelation: "bookings";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "booking_messages_booking_id_fkey";
            columns: ["booking_id"];
            isOneToOne: false;
            referencedRelation: "bookings_with_legacy_busy";
            referencedColumns: ["id"];
          },
        ];
      };
      booking_payments: {
        Row: {
          amount: number;
          amount_mismatch: boolean;
          booking_id: string;
          claimed_amount: number | null;
          collection_gateway: string;
          commission_config_id: string | null;
          commission_max_fee_cents: number | null;
          commission_min_fee_cents: number | null;
          commission_min_job_amount_cents: number | null;
          commission_rate_bps: number | null;
          confirmed_at: string | null;
          created_at: string;
          currency: string;
          expires_at: string | null;
          failed_at: string | null;
          failure_reason: string | null;
          id: string;
          idempotency_key: string | null;
          initiated_at: string;
          metadata: Json | null;
          mpesa_checkout_request_id: string | null;
          mpesa_merchant_request_id: string | null;
          mpesa_phone: string | null;
          mpesa_receipt_number: string | null;
          mpesa_result_code: number | null;
          mpesa_result_desc: string | null;
          needs_reconciliation: boolean;
          palpluss_channel_id: string | null;
          palpluss_last_checked_at: string | null;
          palpluss_reference: string | null;
          palpluss_transaction_id: string | null;
          payer_id: string;
          payment_method: Database["public"]["Enums"]["payment_method_type"];
          platform_fee: number;
          provider_amount: number;
          provider_id: string;
          reconciliation_note: string | null;
          reconciliation_reviewed_at: string | null;
          refunded_at: string | null;
          settlement_verified_by: string | null;
          status: Database["public"]["Enums"]["payment_transaction_status"];
          updated_at: string;
        };
        Insert: {
          amount: number;
          amount_mismatch?: boolean;
          booking_id: string;
          claimed_amount?: number | null;
          collection_gateway?: string;
          commission_config_id?: string | null;
          commission_max_fee_cents?: number | null;
          commission_min_fee_cents?: number | null;
          commission_min_job_amount_cents?: number | null;
          commission_rate_bps?: number | null;
          confirmed_at?: string | null;
          created_at?: string;
          currency?: string;
          expires_at?: string | null;
          failed_at?: string | null;
          failure_reason?: string | null;
          id?: string;
          idempotency_key?: string | null;
          initiated_at?: string;
          metadata?: Json | null;
          mpesa_checkout_request_id?: string | null;
          mpesa_merchant_request_id?: string | null;
          mpesa_phone?: string | null;
          mpesa_receipt_number?: string | null;
          mpesa_result_code?: number | null;
          mpesa_result_desc?: string | null;
          needs_reconciliation?: boolean;
          palpluss_channel_id?: string | null;
          palpluss_last_checked_at?: string | null;
          palpluss_reference?: string | null;
          palpluss_transaction_id?: string | null;
          payer_id: string;
          payment_method?: Database["public"]["Enums"]["payment_method_type"];
          platform_fee?: number;
          provider_amount: number;
          provider_id: string;
          reconciliation_note?: string | null;
          reconciliation_reviewed_at?: string | null;
          refunded_at?: string | null;
          settlement_verified_by?: string | null;
          status?: Database["public"]["Enums"]["payment_transaction_status"];
          updated_at?: string;
        };
        Update: {
          amount?: number;
          amount_mismatch?: boolean;
          booking_id?: string;
          claimed_amount?: number | null;
          collection_gateway?: string;
          commission_config_id?: string | null;
          commission_max_fee_cents?: number | null;
          commission_min_fee_cents?: number | null;
          commission_min_job_amount_cents?: number | null;
          commission_rate_bps?: number | null;
          confirmed_at?: string | null;
          created_at?: string;
          currency?: string;
          expires_at?: string | null;
          failed_at?: string | null;
          failure_reason?: string | null;
          id?: string;
          idempotency_key?: string | null;
          initiated_at?: string;
          metadata?: Json | null;
          mpesa_checkout_request_id?: string | null;
          mpesa_merchant_request_id?: string | null;
          mpesa_phone?: string | null;
          mpesa_receipt_number?: string | null;
          mpesa_result_code?: number | null;
          mpesa_result_desc?: string | null;
          needs_reconciliation?: boolean;
          palpluss_channel_id?: string | null;
          palpluss_last_checked_at?: string | null;
          palpluss_reference?: string | null;
          palpluss_transaction_id?: string | null;
          payer_id?: string;
          payment_method?: Database["public"]["Enums"]["payment_method_type"];
          platform_fee?: number;
          provider_amount?: number;
          provider_id?: string;
          reconciliation_note?: string | null;
          reconciliation_reviewed_at?: string | null;
          refunded_at?: string | null;
          settlement_verified_by?: string | null;
          status?: Database["public"]["Enums"]["payment_transaction_status"];
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "booking_payments_booking_id_fkey";
            columns: ["booking_id"];
            isOneToOne: false;
            referencedRelation: "booking_full_details";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "booking_payments_booking_id_fkey";
            columns: ["booking_id"];
            isOneToOne: false;
            referencedRelation: "bookings";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "booking_payments_booking_id_fkey";
            columns: ["booking_id"];
            isOneToOne: false;
            referencedRelation: "bookings_with_legacy_busy";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "booking_payments_commission_config_id_fkey";
            columns: ["commission_config_id"];
            isOneToOne: false;
            referencedRelation: "commission_config";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "booking_payments_payer_id_fkey";
            columns: ["payer_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "booking_payments_payer_id_fkey";
            columns: ["payer_id"];
            isOneToOne: false;
            referencedRelation: "profiles_public";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "booking_payments_provider_id_fkey";
            columns: ["provider_id"];
            isOneToOne: false;
            referencedRelation: "provider_capacity_status";
            referencedColumns: ["provider_id"];
          },
          {
            foreignKeyName: "booking_payments_provider_id_fkey";
            columns: ["provider_id"];
            isOneToOne: false;
            referencedRelation: "service_providers";
            referencedColumns: ["id"];
          },
        ];
      };
      booking_personal_details: {
        Row: {
          booking_id: string;
          child_age_group: string | null;
          created_at: string | null;
          duration_hours: number;
          emergency_contact_name: string;
          emergency_contact_phone: string;
          luggage_count: number | null;
          parent_present: boolean | null;
          passenger_count: number | null;
          preferences: Json | null;
          products_provided_by: string | null;
          route_description: string | null;
          service_area: string | null;
          service_location_id: string;
          share_location_with_emergency_contact: boolean | null;
          special_needs: string | null;
          special_notes: string | null;
          updated_at: string | null;
          vehicle_type: string | null;
        };
        Insert: {
          booking_id: string;
          child_age_group?: string | null;
          created_at?: string | null;
          duration_hours: number;
          emergency_contact_name: string;
          emergency_contact_phone: string;
          luggage_count?: number | null;
          parent_present?: boolean | null;
          passenger_count?: number | null;
          preferences?: Json | null;
          products_provided_by?: string | null;
          route_description?: string | null;
          service_area?: string | null;
          service_location_id: string;
          share_location_with_emergency_contact?: boolean | null;
          special_needs?: string | null;
          special_notes?: string | null;
          updated_at?: string | null;
          vehicle_type?: string | null;
        };
        Update: {
          booking_id?: string;
          child_age_group?: string | null;
          created_at?: string | null;
          duration_hours?: number;
          emergency_contact_name?: string;
          emergency_contact_phone?: string;
          luggage_count?: number | null;
          parent_present?: boolean | null;
          passenger_count?: number | null;
          preferences?: Json | null;
          products_provided_by?: string | null;
          route_description?: string | null;
          service_area?: string | null;
          service_location_id?: string;
          share_location_with_emergency_contact?: boolean | null;
          special_needs?: string | null;
          special_notes?: string | null;
          updated_at?: string | null;
          vehicle_type?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "booking_personal_details_booking_id_fkey";
            columns: ["booking_id"];
            isOneToOne: true;
            referencedRelation: "booking_full_details";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "booking_personal_details_booking_id_fkey";
            columns: ["booking_id"];
            isOneToOne: true;
            referencedRelation: "bookings";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "booking_personal_details_booking_id_fkey";
            columns: ["booking_id"];
            isOneToOne: true;
            referencedRelation: "bookings_with_legacy_busy";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "booking_personal_details_service_location_id_fkey";
            columns: ["service_location_id"];
            isOneToOne: false;
            referencedRelation: "locations";
            referencedColumns: ["id"];
          },
        ];
      };
      booking_pest_control_details: {
        Row: {
          affected_areas: Json | null;
          booking_id: string;
          chemical_used: string | null;
          created_at: string | null;
          followup_schedule: Json | null;
          human_evacuation_duration_hours: number | null;
          infestation_level: string;
          pest_type: string;
          pet_evacuation_required: boolean | null;
          post_treatment_instructions: string | null;
          preparation_instructions: string | null;
          property_size_sqm: number | null;
          requires_followup: boolean | null;
          safety_level: string | null;
          updated_at: string | null;
          ventilation_hours: number | null;
        };
        Insert: {
          affected_areas?: Json | null;
          booking_id: string;
          chemical_used?: string | null;
          created_at?: string | null;
          followup_schedule?: Json | null;
          human_evacuation_duration_hours?: number | null;
          infestation_level: string;
          pest_type: string;
          pet_evacuation_required?: boolean | null;
          post_treatment_instructions?: string | null;
          preparation_instructions?: string | null;
          property_size_sqm?: number | null;
          requires_followup?: boolean | null;
          safety_level?: string | null;
          updated_at?: string | null;
          ventilation_hours?: number | null;
        };
        Update: {
          affected_areas?: Json | null;
          booking_id?: string;
          chemical_used?: string | null;
          created_at?: string | null;
          followup_schedule?: Json | null;
          human_evacuation_duration_hours?: number | null;
          infestation_level?: string;
          pest_type?: string;
          pet_evacuation_required?: boolean | null;
          post_treatment_instructions?: string | null;
          preparation_instructions?: string | null;
          property_size_sqm?: number | null;
          requires_followup?: boolean | null;
          safety_level?: string | null;
          updated_at?: string | null;
          ventilation_hours?: number | null;
        };
        Relationships: [
          {
            foreignKeyName: "booking_pest_control_details_booking_id_fkey";
            columns: ["booking_id"];
            isOneToOne: true;
            referencedRelation: "booking_full_details";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "booking_pest_control_details_booking_id_fkey";
            columns: ["booking_id"];
            isOneToOne: true;
            referencedRelation: "bookings";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "booking_pest_control_details_booking_id_fkey";
            columns: ["booking_id"];
            isOneToOne: true;
            referencedRelation: "bookings_with_legacy_busy";
            referencedColumns: ["id"];
          },
        ];
      };
      booking_project_details: {
        Row: {
          booking_id: string;
          budget_notes: string | null;
          budget_range_max: number | null;
          budget_range_min: number | null;
          created_at: string | null;
          estimated_duration_days: number | null;
          expected_start_window: string | null;
          flexible_timeline: boolean | null;
          floor_count: number | null;
          floor_plans: Json | null;
          milestone_based: boolean | null;
          milestone_descriptions: Json | null;
          other_documents: Json | null;
          preferred_site_visit_date: string | null;
          preferred_site_visit_time: string | null;
          project_scope: string | null;
          project_summary: string;
          property_condition: string | null;
          property_size_sqm: number | null;
          property_type: Database["public"]["Enums"]["property_type"] | null;
          reference_photos: Json | null;
          room_count: number | null;
          site_visit_required: boolean | null;
          updated_at: string | null;
        };
        Insert: {
          booking_id: string;
          budget_notes?: string | null;
          budget_range_max?: number | null;
          budget_range_min?: number | null;
          created_at?: string | null;
          estimated_duration_days?: number | null;
          expected_start_window?: string | null;
          flexible_timeline?: boolean | null;
          floor_count?: number | null;
          floor_plans?: Json | null;
          milestone_based?: boolean | null;
          milestone_descriptions?: Json | null;
          other_documents?: Json | null;
          preferred_site_visit_date?: string | null;
          preferred_site_visit_time?: string | null;
          project_scope?: string | null;
          project_summary: string;
          property_condition?: string | null;
          property_size_sqm?: number | null;
          property_type?: Database["public"]["Enums"]["property_type"] | null;
          reference_photos?: Json | null;
          room_count?: number | null;
          site_visit_required?: boolean | null;
          updated_at?: string | null;
        };
        Update: {
          booking_id?: string;
          budget_notes?: string | null;
          budget_range_max?: number | null;
          budget_range_min?: number | null;
          created_at?: string | null;
          estimated_duration_days?: number | null;
          expected_start_window?: string | null;
          flexible_timeline?: boolean | null;
          floor_count?: number | null;
          floor_plans?: Json | null;
          milestone_based?: boolean | null;
          milestone_descriptions?: Json | null;
          other_documents?: Json | null;
          preferred_site_visit_date?: string | null;
          preferred_site_visit_time?: string | null;
          project_scope?: string | null;
          project_summary?: string;
          property_condition?: string | null;
          property_size_sqm?: number | null;
          property_type?: Database["public"]["Enums"]["property_type"] | null;
          reference_photos?: Json | null;
          room_count?: number | null;
          site_visit_required?: boolean | null;
          updated_at?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "booking_project_details_booking_id_fkey";
            columns: ["booking_id"];
            isOneToOne: true;
            referencedRelation: "booking_full_details";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "booking_project_details_booking_id_fkey";
            columns: ["booking_id"];
            isOneToOne: true;
            referencedRelation: "bookings";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "booking_project_details_booking_id_fkey";
            columns: ["booking_id"];
            isOneToOne: true;
            referencedRelation: "bookings_with_legacy_busy";
            referencedColumns: ["id"];
          },
        ];
      };
      booking_quotes: {
        Row: {
          booking_id: string;
          breakdown: Json | null;
          created_at: string | null;
          currency: string | null;
          customer_response: string | null;
          description: string | null;
          id: string;
          offer_version: string | null;
          provider_id: string;
          quoted_price: number;
          responded_at: string | null;
          revision_count: number;
          sent_at: string | null;
          status: string | null;
          superseded_at: string | null;
          updated_at: string | null;
          valid_until: string | null;
          validity_days: number | null;
          viewed_at: string | null;
        };
        Insert: {
          booking_id: string;
          breakdown?: Json | null;
          created_at?: string | null;
          currency?: string | null;
          customer_response?: string | null;
          description?: string | null;
          id?: string;
          offer_version?: string | null;
          provider_id: string;
          quoted_price: number;
          responded_at?: string | null;
          revision_count?: number;
          sent_at?: string | null;
          status?: string | null;
          superseded_at?: string | null;
          updated_at?: string | null;
          valid_until?: string | null;
          validity_days?: number | null;
          viewed_at?: string | null;
        };
        Update: {
          booking_id?: string;
          breakdown?: Json | null;
          created_at?: string | null;
          currency?: string | null;
          customer_response?: string | null;
          description?: string | null;
          id?: string;
          offer_version?: string | null;
          provider_id?: string;
          quoted_price?: number;
          responded_at?: string | null;
          revision_count?: number;
          sent_at?: string | null;
          status?: string | null;
          superseded_at?: string | null;
          updated_at?: string | null;
          valid_until?: string | null;
          validity_days?: number | null;
          viewed_at?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "booking_quotes_booking_id_fkey";
            columns: ["booking_id"];
            isOneToOne: false;
            referencedRelation: "booking_full_details";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "booking_quotes_booking_id_fkey";
            columns: ["booking_id"];
            isOneToOne: false;
            referencedRelation: "bookings";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "booking_quotes_booking_id_fkey";
            columns: ["booking_id"];
            isOneToOne: false;
            referencedRelation: "bookings_with_legacy_busy";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "booking_quotes_provider_id_fkey";
            columns: ["provider_id"];
            isOneToOne: false;
            referencedRelation: "provider_capacity_status";
            referencedColumns: ["provider_id"];
          },
          {
            foreignKeyName: "booking_quotes_provider_id_fkey";
            columns: ["provider_id"];
            isOneToOne: false;
            referencedRelation: "service_providers";
            referencedColumns: ["id"];
          },
        ];
      };
      booking_recurring_rules: {
        Row: {
          capacity_policy: string | null;
          created_at: string | null;
          customer_acknowledged_risk: boolean | null;
          day_of_month: number | null;
          day_of_week: number | null;
          ends_at: string | null;
          enforce_capacity_at_generation: boolean | null;
          frequency: string;
          id: string;
          interval: number;
          is_active: boolean | null;
          is_paused: boolean | null;
          last_generated_at: string | null;
          next_run_at: string;
          parent_booking_id: string;
          paused_until: string | null;
          preferred_time: string | null;
          starts_at: string;
          total_cancelled: number | null;
          total_completed: number | null;
          total_generated: number | null;
          updated_at: string | null;
          weekly_laundry_count: number | null;
          weekly_laundry_last_skip_reason: string | null;
          weekly_laundry_next_sequence: number | null;
          weekly_laundry_notice_hours: number | null;
          weekly_laundry_offer_id: string | null;
          weekly_laundry_request_digest: string | null;
          weekly_laundry_request_key: string | null;
        };
        Insert: {
          capacity_policy?: string | null;
          created_at?: string | null;
          customer_acknowledged_risk?: boolean | null;
          day_of_month?: number | null;
          day_of_week?: number | null;
          ends_at?: string | null;
          enforce_capacity_at_generation?: boolean | null;
          frequency: string;
          id?: string;
          interval?: number;
          is_active?: boolean | null;
          is_paused?: boolean | null;
          last_generated_at?: string | null;
          next_run_at: string;
          parent_booking_id: string;
          paused_until?: string | null;
          preferred_time?: string | null;
          starts_at: string;
          total_cancelled?: number | null;
          total_completed?: number | null;
          total_generated?: number | null;
          updated_at?: string | null;
          weekly_laundry_count?: number | null;
          weekly_laundry_last_skip_reason?: string | null;
          weekly_laundry_next_sequence?: number | null;
          weekly_laundry_notice_hours?: number | null;
          weekly_laundry_offer_id?: string | null;
          weekly_laundry_request_digest?: string | null;
          weekly_laundry_request_key?: string | null;
        };
        Update: {
          capacity_policy?: string | null;
          created_at?: string | null;
          customer_acknowledged_risk?: boolean | null;
          day_of_month?: number | null;
          day_of_week?: number | null;
          ends_at?: string | null;
          enforce_capacity_at_generation?: boolean | null;
          frequency?: string;
          id?: string;
          interval?: number;
          is_active?: boolean | null;
          is_paused?: boolean | null;
          last_generated_at?: string | null;
          next_run_at?: string;
          parent_booking_id?: string;
          paused_until?: string | null;
          preferred_time?: string | null;
          starts_at?: string;
          total_cancelled?: number | null;
          total_completed?: number | null;
          total_generated?: number | null;
          updated_at?: string | null;
          weekly_laundry_count?: number | null;
          weekly_laundry_last_skip_reason?: string | null;
          weekly_laundry_next_sequence?: number | null;
          weekly_laundry_notice_hours?: number | null;
          weekly_laundry_offer_id?: string | null;
          weekly_laundry_request_digest?: string | null;
          weekly_laundry_request_key?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "booking_recurring_rules_parent_booking_id_fkey";
            columns: ["parent_booking_id"];
            isOneToOne: false;
            referencedRelation: "booking_full_details";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "booking_recurring_rules_parent_booking_id_fkey";
            columns: ["parent_booking_id"];
            isOneToOne: false;
            referencedRelation: "bookings";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "booking_recurring_rules_parent_booking_id_fkey";
            columns: ["parent_booking_id"];
            isOneToOne: false;
            referencedRelation: "bookings_with_legacy_busy";
            referencedColumns: ["id"];
          },
        ];
      };
      booking_standard_details: {
        Row: {
          booking_id: string;
          created_at: string | null;
          is_flexible_timing: boolean | null;
          is_recurring: boolean | null;
          job_description: string;
          job_type: string | null;
          materials_notes: string | null;
          materials_provided_by: string | null;
          preferred_date: string | null;
          preferred_time_end: string | null;
          preferred_time_start: string | null;
          recurrence_end_date: string | null;
          recurrence_pattern: Json | null;
          reference_photos: Json | null;
          requires_site_visit: boolean | null;
          updated_at: string | null;
        };
        Insert: {
          booking_id: string;
          created_at?: string | null;
          is_flexible_timing?: boolean | null;
          is_recurring?: boolean | null;
          job_description: string;
          job_type?: string | null;
          materials_notes?: string | null;
          materials_provided_by?: string | null;
          preferred_date?: string | null;
          preferred_time_end?: string | null;
          preferred_time_start?: string | null;
          recurrence_end_date?: string | null;
          recurrence_pattern?: Json | null;
          reference_photos?: Json | null;
          requires_site_visit?: boolean | null;
          updated_at?: string | null;
        };
        Update: {
          booking_id?: string;
          created_at?: string | null;
          is_flexible_timing?: boolean | null;
          is_recurring?: boolean | null;
          job_description?: string;
          job_type?: string | null;
          materials_notes?: string | null;
          materials_provided_by?: string | null;
          preferred_date?: string | null;
          preferred_time_end?: string | null;
          preferred_time_start?: string | null;
          recurrence_end_date?: string | null;
          recurrence_pattern?: Json | null;
          reference_photos?: Json | null;
          requires_site_visit?: boolean | null;
          updated_at?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "booking_standard_details_booking_id_fkey";
            columns: ["booking_id"];
            isOneToOne: true;
            referencedRelation: "booking_full_details";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "booking_standard_details_booking_id_fkey";
            columns: ["booking_id"];
            isOneToOne: true;
            referencedRelation: "bookings";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "booking_standard_details_booking_id_fkey";
            columns: ["booking_id"];
            isOneToOne: true;
            referencedRelation: "bookings_with_legacy_busy";
            referencedColumns: ["id"];
          },
        ];
      };
      booking_state_transitions: {
        Row: {
          allowed: boolean;
          from_status: Database["public"]["Enums"]["booking_status"];
          notes: string | null;
          requires_payment: boolean | null;
          requires_provider: boolean | null;
          to_status: Database["public"]["Enums"]["booking_status"];
        };
        Insert: {
          allowed?: boolean;
          from_status: Database["public"]["Enums"]["booking_status"];
          notes?: string | null;
          requires_payment?: boolean | null;
          requires_provider?: boolean | null;
          to_status: Database["public"]["Enums"]["booking_status"];
        };
        Update: {
          allowed?: boolean;
          from_status?: Database["public"]["Enums"]["booking_status"];
          notes?: string | null;
          requires_payment?: boolean | null;
          requires_provider?: boolean | null;
          to_status?: Database["public"]["Enums"]["booking_status"];
        };
        Relationships: [];
      };
      booking_status_history: {
        Row: {
          booking_id: string;
          changed_by: string;
          changed_by_role: string;
          created_at: string | null;
          from_status: Database["public"]["Enums"]["booking_status"] | null;
          id: string;
          notes: string | null;
          reason: string | null;
          to_status: Database["public"]["Enums"]["booking_status"];
        };
        Insert: {
          booking_id: string;
          changed_by: string;
          changed_by_role: string;
          created_at?: string | null;
          from_status?: Database["public"]["Enums"]["booking_status"] | null;
          id?: string;
          notes?: string | null;
          reason?: string | null;
          to_status: Database["public"]["Enums"]["booking_status"];
        };
        Update: {
          booking_id?: string;
          changed_by?: string;
          changed_by_role?: string;
          created_at?: string | null;
          from_status?: Database["public"]["Enums"]["booking_status"] | null;
          id?: string;
          notes?: string | null;
          reason?: string | null;
          to_status?: Database["public"]["Enums"]["booking_status"];
        };
        Relationships: [
          {
            foreignKeyName: "booking_status_history_booking_id_fkey";
            columns: ["booking_id"];
            isOneToOne: false;
            referencedRelation: "booking_full_details";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "booking_status_history_booking_id_fkey";
            columns: ["booking_id"];
            isOneToOne: false;
            referencedRelation: "bookings";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "booking_status_history_booking_id_fkey";
            columns: ["booking_id"];
            isOneToOne: false;
            referencedRelation: "bookings_with_legacy_busy";
            referencedColumns: ["id"];
          },
        ];
      };
      bookings: {
        Row: {
          abandoned_at: string | null;
          abandonment_reason: string | null;
          actual_end: string | null;
          actual_start: string | null;
          agreed_price: number | null;
          booking_flow_type: Database["public"]["Enums"]["booking_flow_type"];
          cancellation_reason: string | null;
          commitment_level: string | null;
          completed_at: string | null;
          completion_percentage: number | null;
          created_at: string | null;
          currency: string | null;
          customer_id: string;
          customer_notes: string | null;
          estimated_busy_from: string | null;
          estimated_busy_to: string | null;
          estimated_duration_minutes: number | null;
          followup_scheduled_at: string | null;
          id: string;
          is_recurring_instance: boolean | null;
          metadata: Json | null;
          parent_booking_id: string | null;
          payment_method: string | null;
          payment_ref: string | null;
          payment_status: string | null;
          pricing_snapshot: Json | null;
          provider_id: string | null;
          provider_notes: string | null;
          provider_responded_at: string | null;
          provider_viewed_at: string | null;
          quoted_price: number | null;
          recurrence_sequence: number | null;
          requested_at: string | null;
          reschedule_count: number | null;
          scheduled_end: string | null;
          scheduled_start: string | null;
          service_id: string;
          service_location_id: string | null;
          service_type_id: string;
          status: Database["public"]["Enums"]["booking_status"];
          updated_at: string | null;
        };
        Insert: {
          abandoned_at?: string | null;
          abandonment_reason?: string | null;
          actual_end?: string | null;
          actual_start?: string | null;
          agreed_price?: number | null;
          booking_flow_type: Database["public"]["Enums"]["booking_flow_type"];
          cancellation_reason?: string | null;
          commitment_level?: string | null;
          completed_at?: string | null;
          completion_percentage?: number | null;
          created_at?: string | null;
          currency?: string | null;
          customer_id: string;
          customer_notes?: string | null;
          estimated_busy_from?: string | null;
          estimated_busy_to?: string | null;
          estimated_duration_minutes?: number | null;
          followup_scheduled_at?: string | null;
          id?: string;
          is_recurring_instance?: boolean | null;
          metadata?: Json | null;
          parent_booking_id?: string | null;
          payment_method?: string | null;
          payment_ref?: string | null;
          payment_status?: string | null;
          pricing_snapshot?: Json | null;
          provider_id?: string | null;
          provider_notes?: string | null;
          provider_responded_at?: string | null;
          provider_viewed_at?: string | null;
          quoted_price?: number | null;
          recurrence_sequence?: number | null;
          requested_at?: string | null;
          reschedule_count?: number | null;
          scheduled_end?: string | null;
          scheduled_start?: string | null;
          service_id: string;
          service_location_id?: string | null;
          service_type_id: string;
          status?: Database["public"]["Enums"]["booking_status"];
          updated_at?: string | null;
        };
        Update: {
          abandoned_at?: string | null;
          abandonment_reason?: string | null;
          actual_end?: string | null;
          actual_start?: string | null;
          agreed_price?: number | null;
          booking_flow_type?: Database["public"]["Enums"]["booking_flow_type"];
          cancellation_reason?: string | null;
          commitment_level?: string | null;
          completed_at?: string | null;
          completion_percentage?: number | null;
          created_at?: string | null;
          currency?: string | null;
          customer_id?: string;
          customer_notes?: string | null;
          estimated_busy_from?: string | null;
          estimated_busy_to?: string | null;
          estimated_duration_minutes?: number | null;
          followup_scheduled_at?: string | null;
          id?: string;
          is_recurring_instance?: boolean | null;
          metadata?: Json | null;
          parent_booking_id?: string | null;
          payment_method?: string | null;
          payment_ref?: string | null;
          payment_status?: string | null;
          pricing_snapshot?: Json | null;
          provider_id?: string | null;
          provider_notes?: string | null;
          provider_responded_at?: string | null;
          provider_viewed_at?: string | null;
          quoted_price?: number | null;
          recurrence_sequence?: number | null;
          requested_at?: string | null;
          reschedule_count?: number | null;
          scheduled_end?: string | null;
          scheduled_start?: string | null;
          service_id?: string;
          service_location_id?: string | null;
          service_type_id?: string;
          status?: Database["public"]["Enums"]["booking_status"];
          updated_at?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "bookings_customer_id_fkey";
            columns: ["customer_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "bookings_customer_id_fkey";
            columns: ["customer_id"];
            isOneToOne: false;
            referencedRelation: "profiles_public";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "bookings_parent_booking_id_fkey";
            columns: ["parent_booking_id"];
            isOneToOne: false;
            referencedRelation: "booking_full_details";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "bookings_parent_booking_id_fkey";
            columns: ["parent_booking_id"];
            isOneToOne: false;
            referencedRelation: "bookings";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "bookings_parent_booking_id_fkey";
            columns: ["parent_booking_id"];
            isOneToOne: false;
            referencedRelation: "bookings_with_legacy_busy";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "bookings_provider_id_fkey";
            columns: ["provider_id"];
            isOneToOne: false;
            referencedRelation: "provider_capacity_status";
            referencedColumns: ["provider_id"];
          },
          {
            foreignKeyName: "bookings_provider_id_fkey";
            columns: ["provider_id"];
            isOneToOne: false;
            referencedRelation: "service_providers";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "bookings_service_id_fkey";
            columns: ["service_id"];
            isOneToOne: false;
            referencedRelation: "services";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "bookings_service_id_fkey";
            columns: ["service_id"];
            isOneToOne: false;
            referencedRelation: "services_with_categories";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "bookings_service_location_id_fkey";
            columns: ["service_location_id"];
            isOneToOne: false;
            referencedRelation: "locations";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "bookings_service_type_id_fkey";
            columns: ["service_type_id"];
            isOneToOne: false;
            referencedRelation: "service_types";
            referencedColumns: ["id"];
          },
        ];
      };
      building_resident_contacts: {
        Row: {
          building_id: string;
          landlord_id: string;
          name: string;
          phone: string;
        };
        Insert: {
          building_id: string;
          landlord_id: string;
          name: string;
          phone: string;
        };
        Update: {
          building_id?: string;
          landlord_id?: string;
          name?: string;
          phone?: string;
        };
        Relationships: [
          {
            foreignKeyName: "building_resident_contacts_building_id_fkey";
            columns: ["building_id"];
            isOneToOne: false;
            referencedRelation: "buildings";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "building_resident_contacts_landlord_id_fkey";
            columns: ["landlord_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      buildings: {
        Row: {
          access_instructions: string | null;
          address: string;
          area: string;
          bank_details: Json | null;
          building_type: string;
          city: string | null;
          collection_via_mitasafi: boolean | null;
          common_facilities: Json | null;
          cover_photo: string | null;
          created_at: string | null;
          id: string;
          landlord_id: string;
          landmarks: string | null;
          latitude: number | null;
          longitude: number | null;
          management_type: string | null;
          metadata: Json | null;
          name: string;
          parking: Json | null;
          photos: string[] | null;
          plot_number: string | null;
          policies: Json | null;
          security_features: Json | null;
          service_charge: number | null;
          service_charge_includes: string[] | null;
          services: Json | null;
          status: string | null;
          total_floors: number | null;
          total_units: number | null;
          updated_at: string | null;
          water_power: Json | null;
          year_built: number | null;
        };
        Insert: {
          access_instructions?: string | null;
          address: string;
          area: string;
          bank_details?: Json | null;
          building_type: string;
          city?: string | null;
          collection_via_mitasafi?: boolean | null;
          common_facilities?: Json | null;
          cover_photo?: string | null;
          created_at?: string | null;
          id?: string;
          landlord_id: string;
          landmarks?: string | null;
          latitude?: number | null;
          longitude?: number | null;
          management_type?: string | null;
          metadata?: Json | null;
          name: string;
          parking?: Json | null;
          photos?: string[] | null;
          plot_number?: string | null;
          policies?: Json | null;
          security_features?: Json | null;
          service_charge?: number | null;
          service_charge_includes?: string[] | null;
          services?: Json | null;
          status?: string | null;
          total_floors?: number | null;
          total_units?: number | null;
          updated_at?: string | null;
          water_power?: Json | null;
          year_built?: number | null;
        };
        Update: {
          access_instructions?: string | null;
          address?: string;
          area?: string;
          bank_details?: Json | null;
          building_type?: string;
          city?: string | null;
          collection_via_mitasafi?: boolean | null;
          common_facilities?: Json | null;
          cover_photo?: string | null;
          created_at?: string | null;
          id?: string;
          landlord_id?: string;
          landmarks?: string | null;
          latitude?: number | null;
          longitude?: number | null;
          management_type?: string | null;
          metadata?: Json | null;
          name?: string;
          parking?: Json | null;
          photos?: string[] | null;
          plot_number?: string | null;
          policies?: Json | null;
          security_features?: Json | null;
          service_charge?: number | null;
          service_charge_includes?: string[] | null;
          services?: Json | null;
          status?: string | null;
          total_floors?: number | null;
          total_units?: number | null;
          updated_at?: string | null;
          water_power?: Json | null;
          year_built?: number | null;
        };
        Relationships: [
          {
            foreignKeyName: "buildings_landlord_id_fkey";
            columns: ["landlord_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "buildings_landlord_id_fkey";
            columns: ["landlord_id"];
            isOneToOne: false;
            referencedRelation: "profiles_public";
            referencedColumns: ["id"];
          },
        ];
      };
      cluster_adjacency: {
        Row: {
          cluster_id: string;
          created_at: string | null;
          id: string;
          primary_category_id: string;
          secondary_category_id: string;
        };
        Insert: {
          cluster_id: string;
          created_at?: string | null;
          id?: string;
          primary_category_id: string;
          secondary_category_id: string;
        };
        Update: {
          cluster_id?: string;
          created_at?: string | null;
          id?: string;
          primary_category_id?: string;
          secondary_category_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "cluster_adjacency_cluster_id_fkey";
            columns: ["cluster_id"];
            isOneToOne: false;
            referencedRelation: "clusters";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "cluster_adjacency_primary_category_id_fkey";
            columns: ["primary_category_id"];
            isOneToOne: false;
            referencedRelation: "service_categories";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "cluster_adjacency_primary_category_id_fkey";
            columns: ["primary_category_id"];
            isOneToOne: false;
            referencedRelation: "services_with_categories";
            referencedColumns: ["category_id"];
          },
          {
            foreignKeyName: "cluster_adjacency_secondary_category_id_fkey";
            columns: ["secondary_category_id"];
            isOneToOne: false;
            referencedRelation: "service_categories";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "cluster_adjacency_secondary_category_id_fkey";
            columns: ["secondary_category_id"];
            isOneToOne: false;
            referencedRelation: "services_with_categories";
            referencedColumns: ["category_id"];
          },
        ];
      };
      cluster_categories: {
        Row: {
          allows_individual: boolean | null;
          category_id: string;
          cluster_id: string;
          created_at: string | null;
          display_order: number | null;
          is_hub: boolean | null;
          requires_company_verification: boolean | null;
        };
        Insert: {
          allows_individual?: boolean | null;
          category_id: string;
          cluster_id: string;
          created_at?: string | null;
          display_order?: number | null;
          is_hub?: boolean | null;
          requires_company_verification?: boolean | null;
        };
        Update: {
          allows_individual?: boolean | null;
          category_id?: string;
          cluster_id?: string;
          created_at?: string | null;
          display_order?: number | null;
          is_hub?: boolean | null;
          requires_company_verification?: boolean | null;
        };
        Relationships: [
          {
            foreignKeyName: "cluster_categories_category_id_fkey";
            columns: ["category_id"];
            isOneToOne: false;
            referencedRelation: "service_categories";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "cluster_categories_category_id_fkey";
            columns: ["category_id"];
            isOneToOne: false;
            referencedRelation: "services_with_categories";
            referencedColumns: ["category_id"];
          },
          {
            foreignKeyName: "cluster_categories_cluster_id_fkey";
            columns: ["cluster_id"];
            isOneToOne: false;
            referencedRelation: "clusters";
            referencedColumns: ["id"];
          },
        ];
      };
      clusters: {
        Row: {
          adjacency_model: string | null;
          code: string;
          created_at: string | null;
          id: string;
          identity_label_en: string | null;
          identity_label_sw: string | null;
          is_single_identity: boolean | null;
          max_categories_individual: number | null;
          name: string;
          updated_at: string | null;
        };
        Insert: {
          adjacency_model?: string | null;
          code: string;
          created_at?: string | null;
          id?: string;
          identity_label_en?: string | null;
          identity_label_sw?: string | null;
          is_single_identity?: boolean | null;
          max_categories_individual?: number | null;
          name: string;
          updated_at?: string | null;
        };
        Update: {
          adjacency_model?: string | null;
          code?: string;
          created_at?: string | null;
          id?: string;
          identity_label_en?: string | null;
          identity_label_sw?: string | null;
          is_single_identity?: boolean | null;
          max_categories_individual?: number | null;
          name?: string;
          updated_at?: string | null;
        };
        Relationships: [];
      };
      commission_bands: {
        Row: {
          config_id: string;
          created_at: string;
          id: string;
          max_job_cents: number | null;
          min_job_cents: number;
          rate_bps: number;
        };
        Insert: {
          config_id: string;
          created_at?: string;
          id?: string;
          max_job_cents?: number | null;
          min_job_cents: number;
          rate_bps: number;
        };
        Update: {
          config_id?: string;
          created_at?: string;
          id?: string;
          max_job_cents?: number | null;
          min_job_cents?: number;
          rate_bps?: number;
        };
        Relationships: [
          {
            foreignKeyName: "commission_bands_config_id_fkey";
            columns: ["config_id"];
            isOneToOne: false;
            referencedRelation: "commission_config";
            referencedColumns: ["id"];
          },
        ];
      };
      commission_config: {
        Row: {
          created_at: string;
          created_by: string | null;
          currency: string;
          effective: unknown;
          id: string;
          max_fee_cents: number | null;
          min_fee_cents: number;
          min_job_amount_cents: number;
          notes: string | null;
          rate_bps: number;
          scope: string;
          version: number;
        };
        Insert: {
          created_at?: string;
          created_by?: string | null;
          currency?: string;
          effective?: unknown;
          id?: string;
          max_fee_cents?: number | null;
          min_fee_cents?: number;
          min_job_amount_cents?: number;
          notes?: string | null;
          rate_bps: number;
          scope?: string;
          version: number;
        };
        Update: {
          created_at?: string;
          created_by?: string | null;
          currency?: string;
          effective?: unknown;
          id?: string;
          max_fee_cents?: number | null;
          min_fee_cents?: number;
          min_job_amount_cents?: number;
          notes?: string | null;
          rate_bps?: number;
          scope?: string;
          version?: number;
        };
        Relationships: [
          {
            foreignKeyName: "commission_config_created_by_fkey";
            columns: ["created_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "commission_config_created_by_fkey";
            columns: ["created_by"];
            isOneToOne: false;
            referencedRelation: "profiles_public";
            referencedColumns: ["id"];
          },
        ];
      };
      feature_flags: {
        Row: {
          created_at: string | null;
          description: string | null;
          enabled_for_provider_ids: Json | null;
          enabled_for_user_ids: Json | null;
          flag_key: string;
          flag_name: string;
          id: string;
          is_enabled: boolean | null;
          revision: number;
          rollout_percentage: number | null;
          updated_at: string | null;
        };
        Insert: {
          created_at?: string | null;
          description?: string | null;
          enabled_for_provider_ids?: Json | null;
          enabled_for_user_ids?: Json | null;
          flag_key: string;
          flag_name: string;
          id?: string;
          is_enabled?: boolean | null;
          revision?: number;
          rollout_percentage?: number | null;
          updated_at?: string | null;
        };
        Update: {
          created_at?: string | null;
          description?: string | null;
          enabled_for_provider_ids?: Json | null;
          enabled_for_user_ids?: Json | null;
          flag_key?: string;
          flag_name?: string;
          id?: string;
          is_enabled?: boolean | null;
          revision?: number;
          rollout_percentage?: number | null;
          updated_at?: string | null;
        };
        Relationships: [];
      };
      inquiries: {
        Row: {
          created_at: string | null;
          email: string | null;
          id: string;
          landlord_id: string;
          landlord_notes: string | null;
          listing_id: string;
          message: string | null;
          name: string;
          phone: string;
          preferred_viewing_day: string | null;
          preferred_viewing_time: string | null;
          request_viewing: boolean | null;
          source: string | null;
          status: string | null;
          updated_at: string | null;
          user_id: string | null;
        };
        Insert: {
          created_at?: string | null;
          email?: string | null;
          id?: string;
          landlord_id: string;
          landlord_notes?: string | null;
          listing_id: string;
          message?: string | null;
          name: string;
          phone: string;
          preferred_viewing_day?: string | null;
          preferred_viewing_time?: string | null;
          request_viewing?: boolean | null;
          source?: string | null;
          status?: string | null;
          updated_at?: string | null;
          user_id?: string | null;
        };
        Update: {
          created_at?: string | null;
          email?: string | null;
          id?: string;
          landlord_id?: string;
          landlord_notes?: string | null;
          listing_id?: string;
          message?: string | null;
          name?: string;
          phone?: string;
          preferred_viewing_day?: string | null;
          preferred_viewing_time?: string | null;
          request_viewing?: boolean | null;
          source?: string | null;
          status?: string | null;
          updated_at?: string | null;
          user_id?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "inquiries_landlord_id_fkey";
            columns: ["landlord_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "inquiries_landlord_id_fkey";
            columns: ["landlord_id"];
            isOneToOne: false;
            referencedRelation: "profiles_public";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "inquiries_listing_id_fkey";
            columns: ["listing_id"];
            isOneToOne: false;
            referencedRelation: "listings";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "inquiries_listing_id_fkey";
            columns: ["listing_id"];
            isOneToOne: false;
            referencedRelation: "listings_public";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "inquiries_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "inquiries_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: false;
            referencedRelation: "profiles_public";
            referencedColumns: ["id"];
          },
        ];
      };
      landlord_payout_methods: {
        Row: {
          id: string;
          landlord_id: string;
          label: string;
          method: string;
          paybill_number: string | null;
          till_number: string | null;
          mpesa_phone: string | null;
          account_reference_mode: string;
          account_reference: string | null;
          bank_name: string | null;
          bank_account_name: string | null;
          bank_account_number: string | null;
          bank_branch: string | null;
          instructions: string | null;
          is_default: boolean;
          all_properties: boolean;
          building_ids: string[];
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          landlord_id: string;
          label: string;
          method: string;
          paybill_number?: string | null;
          till_number?: string | null;
          mpesa_phone?: string | null;
          account_reference_mode?: string;
          account_reference?: string | null;
          bank_name?: string | null;
          bank_account_name?: string | null;
          bank_account_number?: string | null;
          bank_branch?: string | null;
          instructions?: string | null;
          is_default?: boolean;
          all_properties?: boolean;
          building_ids?: string[];
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          landlord_id?: string;
          label?: string;
          method?: string;
          paybill_number?: string | null;
          till_number?: string | null;
          mpesa_phone?: string | null;
          account_reference_mode?: string;
          account_reference?: string | null;
          bank_name?: string | null;
          bank_account_name?: string | null;
          bank_account_number?: string | null;
          bank_branch?: string | null;
          instructions?: string | null;
          is_default?: boolean;
          all_properties?: boolean;
          building_ids?: string[];
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      landlord_settings: {
        Row: {
          landlord_id: string;
          tenant_maintenance_access: boolean;
          application_screening: boolean;
          accept_partial_payment: boolean;
          accept_future_payments: boolean;
          enable_chat: boolean;
          lease_messaging_enabled: boolean;
          require_renters_insurance: boolean;
          enable_staff_access: boolean;
          late_fee_enabled: boolean;
          late_fee_type: string;
          late_fee_amount: number | null;
          late_fee_percentage: number | null;
          grace_period_days: number;
          late_fee_applies_to: string;
          mpesa_fee_payer: string;
          card_fee_payer: string;
          notify_all_tenants_signed: boolean;
          notify_any_tenant_signs: boolean;
          notify_lease_expiring: boolean;
          lease_expiry_notice_days: number;
          notify_payment_made: boolean;
          notify_payment_failed: boolean;
          notify_payment_resubmitted: boolean;
          notify_overdue_summary: boolean;
          overdue_summary_day_1: number;
          overdue_summary_day_2: number;
          notify_refund_debited: boolean;
          notify_refund_received: boolean;
          notify_funds_disbursed: boolean;
          notify_maintenance_submitted: boolean;
          notify_maintenance_resolved: boolean;
          notify_maintenance_reopened: boolean;
          notify_maintenance_updated: boolean;
          notify_maintenance_comment: boolean;
          notify_application_submitted: boolean;
          notify_insurance_provided_requested: boolean;
          notify_insurance_provided_unrequested: boolean;
          marketing_sms_opt_in: boolean;
          tenant_notify_invoice_due_day: boolean;
          tenant_notify_invoice_late: boolean;
          tenant_notify_invoice_due_soon: boolean;
          tenant_invoice_due_notice_days: number;
          tenant_notify_lease_expiring: boolean;
          tenant_lease_expiry_notice_days: number;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          landlord_id: string;
          tenant_maintenance_access?: boolean;
          application_screening?: boolean;
          accept_partial_payment?: boolean;
          accept_future_payments?: boolean;
          enable_chat?: boolean;
          lease_messaging_enabled?: boolean;
          require_renters_insurance?: boolean;
          enable_staff_access?: boolean;
          late_fee_enabled?: boolean;
          late_fee_type?: string;
          late_fee_amount?: number | null;
          late_fee_percentage?: number | null;
          grace_period_days?: number;
          late_fee_applies_to?: string;
          mpesa_fee_payer?: string;
          card_fee_payer?: string;
          notify_all_tenants_signed?: boolean;
          notify_any_tenant_signs?: boolean;
          notify_lease_expiring?: boolean;
          lease_expiry_notice_days?: number;
          notify_payment_made?: boolean;
          notify_payment_failed?: boolean;
          notify_payment_resubmitted?: boolean;
          notify_overdue_summary?: boolean;
          overdue_summary_day_1?: number;
          overdue_summary_day_2?: number;
          notify_refund_debited?: boolean;
          notify_refund_received?: boolean;
          notify_funds_disbursed?: boolean;
          notify_maintenance_submitted?: boolean;
          notify_maintenance_resolved?: boolean;
          notify_maintenance_reopened?: boolean;
          notify_maintenance_updated?: boolean;
          notify_maintenance_comment?: boolean;
          notify_application_submitted?: boolean;
          notify_insurance_provided_requested?: boolean;
          notify_insurance_provided_unrequested?: boolean;
          marketing_sms_opt_in?: boolean;
          tenant_notify_invoice_due_day?: boolean;
          tenant_notify_invoice_late?: boolean;
          tenant_notify_invoice_due_soon?: boolean;
          tenant_invoice_due_notice_days?: number;
          tenant_notify_lease_expiring?: boolean;
          tenant_lease_expiry_notice_days?: number;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          landlord_id?: string;
          tenant_maintenance_access?: boolean;
          application_screening?: boolean;
          accept_partial_payment?: boolean;
          accept_future_payments?: boolean;
          enable_chat?: boolean;
          lease_messaging_enabled?: boolean;
          require_renters_insurance?: boolean;
          enable_staff_access?: boolean;
          late_fee_enabled?: boolean;
          late_fee_type?: string;
          late_fee_amount?: number | null;
          late_fee_percentage?: number | null;
          grace_period_days?: number;
          late_fee_applies_to?: string;
          mpesa_fee_payer?: string;
          card_fee_payer?: string;
          notify_all_tenants_signed?: boolean;
          notify_any_tenant_signs?: boolean;
          notify_lease_expiring?: boolean;
          lease_expiry_notice_days?: number;
          notify_payment_made?: boolean;
          notify_payment_failed?: boolean;
          notify_payment_resubmitted?: boolean;
          notify_overdue_summary?: boolean;
          overdue_summary_day_1?: number;
          overdue_summary_day_2?: number;
          notify_refund_debited?: boolean;
          notify_refund_received?: boolean;
          notify_funds_disbursed?: boolean;
          notify_maintenance_submitted?: boolean;
          notify_maintenance_resolved?: boolean;
          notify_maintenance_reopened?: boolean;
          notify_maintenance_updated?: boolean;
          notify_maintenance_comment?: boolean;
          notify_application_submitted?: boolean;
          notify_insurance_provided_requested?: boolean;
          notify_insurance_provided_unrequested?: boolean;
          marketing_sms_opt_in?: boolean;
          tenant_notify_invoice_due_day?: boolean;
          tenant_notify_invoice_late?: boolean;
          tenant_notify_invoice_due_soon?: boolean;
          tenant_invoice_due_notice_days?: number;
          tenant_notify_lease_expiring?: boolean;
          tenant_lease_expiry_notice_days?: number;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      property_staff: {
        Row: {
          id: string;
          landlord_id: string;
          user_id: string | null;
          full_name: string;
          phone: string;
          email: string | null;
          staff_role: string;
          status: string;
          building_ids: string[];
          can_view_tenants: boolean;
          can_manage_maintenance: boolean;
          can_record_payments: boolean;
          notes: string | null;
          invited_at: string;
          accepted_at: string | null;
          created_at: string;
          updated_at: string;
          all_properties: boolean;
          access_property: string;
          access_tenant: string;
          access_lease: string;
          access_invoice: string;
          access_application: string;
          access_maintenance: string;
          access_listing: string;
          access_expense: string;
          access_report: string;
          access_messaging: string;
          access_bank: string;
          access_settings: string;
          maintenance_categories: string[];
          first_name: string | null;
          last_name: string | null;
          maintenance_category_mode: string;
          allow_custom_category: boolean;
        };
        Insert: {
          id?: string;
          landlord_id: string;
          user_id?: string | null;
          full_name: string;
          phone: string;
          email?: string | null;
          staff_role?: string;
          status?: string;
          building_ids?: string[];
          can_view_tenants?: boolean;
          can_manage_maintenance?: boolean;
          can_record_payments?: boolean;
          notes?: string | null;
          invited_at?: string;
          accepted_at?: string | null;
          created_at?: string;
          updated_at?: string;
          all_properties?: boolean;
          access_property?: string;
          access_tenant?: string;
          access_lease?: string;
          access_invoice?: string;
          access_application?: string;
          access_maintenance?: string;
          access_listing?: string;
          access_expense?: string;
          access_report?: string;
          access_messaging?: string;
          access_bank?: string;
          access_settings?: string;
          maintenance_categories?: string[];
          first_name?: string | null;
          last_name?: string | null;
          maintenance_category_mode?: string;
          allow_custom_category?: boolean;
        };
        Update: {
          id?: string;
          landlord_id?: string;
          user_id?: string | null;
          full_name?: string;
          phone?: string;
          email?: string | null;
          staff_role?: string;
          status?: string;
          building_ids?: string[];
          can_view_tenants?: boolean;
          can_manage_maintenance?: boolean;
          can_record_payments?: boolean;
          notes?: string | null;
          invited_at?: string;
          accepted_at?: string | null;
          created_at?: string;
          updated_at?: string;
          all_properties?: boolean;
          access_property?: string;
          access_tenant?: string;
          access_lease?: string;
          access_invoice?: string;
          access_application?: string;
          access_maintenance?: string;
          access_listing?: string;
          access_expense?: string;
          access_report?: string;
          access_messaging?: string;
          access_bank?: string;
          access_settings?: string;
          maintenance_categories?: string[];
          first_name?: string | null;
          last_name?: string | null;
          maintenance_category_mode?: string;
          allow_custom_category?: boolean;
        };
        Relationships: [];
      };
      late_fee_rules: {
        Row: {
          id: string;
          landlord_id: string;
          enabled: boolean;
          fee_type: string;
          amount: number | null;
          percentage: number | null;
          grace_period_days: number;
          applies_to: string;
          all_properties: boolean;
          building_ids: string[];
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          landlord_id: string;
          enabled?: boolean;
          fee_type?: string;
          amount?: number | null;
          percentage?: number | null;
          grace_period_days?: number;
          applies_to?: string;
          all_properties?: boolean;
          building_ids?: string[];
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          landlord_id?: string;
          enabled?: boolean;
          fee_type?: string;
          amount?: number | null;
          percentage?: number | null;
          grace_period_days?: number;
          applies_to?: string;
          all_properties?: boolean;
          building_ids?: string[];
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      leases: {
        Row: {
          building_id: string | null;
          created_at: string | null;
          deposit_amount: number | null;
          deposit_deducted: number;
          deposit_deductions: Json | null;
          deposit_refunded: number | null;
          deposit_status: string | null;
          end_date: string | null;
          grace_period_days: number | null;
          id: string;
          inclusions: Json | null;
          landlord_id: string;
          late_fee_amount: number | null;
          late_fee_percentage: number | null;
          late_fee_type: string | null;
          lease_document_url: string | null;
          lease_type: string | null;
          metadata: Json | null;
          monthly_rent: number;
          move_in_checklist: Json | null;
          move_out_checklist: Json | null;
          notice_period_months: number | null;
          occupants: Json | null;
          other_documents: string[] | null;
          payment_account: Json | null;
          payment_method: string | null;
          renewal_terms: string | null;
          rent_billing_active_from: string | null;
          rent_due_day: number | null;
          special_conditions: string | null;
          start_date: string;
          status: string | null;
          tenant_id: string;
          terminated_at: string | null;
          terminated_by: string | null;
          termination_reason: string | null;
          unit_id: string;
          updated_at: string | null;
        };
        Insert: {
          building_id?: string | null;
          created_at?: string | null;
          deposit_amount?: number | null;
          deposit_deducted?: number;
          deposit_deductions?: Json | null;
          deposit_refunded?: number | null;
          deposit_status?: string | null;
          end_date?: string | null;
          grace_period_days?: number | null;
          id?: string;
          inclusions?: Json | null;
          landlord_id: string;
          late_fee_amount?: number | null;
          late_fee_percentage?: number | null;
          late_fee_type?: string | null;
          lease_document_url?: string | null;
          lease_type?: string | null;
          metadata?: Json | null;
          monthly_rent: number;
          move_in_checklist?: Json | null;
          move_out_checklist?: Json | null;
          notice_period_months?: number | null;
          occupants?: Json | null;
          other_documents?: string[] | null;
          payment_account?: Json | null;
          payment_method?: string | null;
          renewal_terms?: string | null;
          rent_billing_active_from?: string | null;
          rent_due_day?: number | null;
          special_conditions?: string | null;
          start_date: string;
          status?: string | null;
          tenant_id: string;
          terminated_at?: string | null;
          terminated_by?: string | null;
          termination_reason?: string | null;
          unit_id: string;
          updated_at?: string | null;
        };
        Update: {
          building_id?: string | null;
          created_at?: string | null;
          deposit_amount?: number | null;
          deposit_deducted?: number;
          deposit_deductions?: Json | null;
          deposit_refunded?: number | null;
          deposit_status?: string | null;
          end_date?: string | null;
          grace_period_days?: number | null;
          id?: string;
          inclusions?: Json | null;
          landlord_id?: string;
          late_fee_amount?: number | null;
          late_fee_percentage?: number | null;
          late_fee_type?: string | null;
          lease_document_url?: string | null;
          lease_type?: string | null;
          metadata?: Json | null;
          monthly_rent?: number;
          move_in_checklist?: Json | null;
          move_out_checklist?: Json | null;
          notice_period_months?: number | null;
          occupants?: Json | null;
          other_documents?: string[] | null;
          payment_account?: Json | null;
          payment_method?: string | null;
          renewal_terms?: string | null;
          rent_billing_active_from?: string | null;
          rent_due_day?: number | null;
          special_conditions?: string | null;
          start_date?: string;
          status?: string | null;
          tenant_id?: string;
          terminated_at?: string | null;
          terminated_by?: string | null;
          termination_reason?: string | null;
          unit_id?: string;
          updated_at?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "leases_landlord_id_fkey";
            columns: ["landlord_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "leases_landlord_id_fkey";
            columns: ["landlord_id"];
            isOneToOne: false;
            referencedRelation: "profiles_public";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "leases_tenant_id_fkey";
            columns: ["tenant_id"];
            isOneToOne: false;
            referencedRelation: "tenants";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "leases_unit_id_fkey";
            columns: ["unit_id"];
            isOneToOne: false;
            referencedRelation: "units";
            referencedColumns: ["id"];
          },
        ];
      };
      listing_inquiries: {
        Row: {
          created_at: string | null;
          email: string | null;
          id: string;
          landlord_response: string | null;
          listing_id: string;
          message: string;
          name: string;
          phone: string;
          preferred_viewing_date: string | null;
          preferred_viewing_time: string | null;
          responded_at: string | null;
          status: string | null;
          updated_at: string | null;
          user_id: string | null;
        };
        Insert: {
          created_at?: string | null;
          email?: string | null;
          id?: string;
          landlord_response?: string | null;
          listing_id: string;
          message: string;
          name: string;
          phone: string;
          preferred_viewing_date?: string | null;
          preferred_viewing_time?: string | null;
          responded_at?: string | null;
          status?: string | null;
          updated_at?: string | null;
          user_id?: string | null;
        };
        Update: {
          created_at?: string | null;
          email?: string | null;
          id?: string;
          landlord_response?: string | null;
          listing_id?: string;
          message?: string;
          name?: string;
          phone?: string;
          preferred_viewing_date?: string | null;
          preferred_viewing_time?: string | null;
          responded_at?: string | null;
          status?: string | null;
          updated_at?: string | null;
          user_id?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "listing_inquiries_listing_id_fkey";
            columns: ["listing_id"];
            isOneToOne: false;
            referencedRelation: "listings";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "listing_inquiries_listing_id_fkey";
            columns: ["listing_id"];
            isOneToOne: false;
            referencedRelation: "listings_public";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "listing_inquiries_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "listing_inquiries_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: false;
            referencedRelation: "profiles_public";
            referencedColumns: ["id"];
          },
        ];
      };
      listing_waitlist: {
        Row: {
          confirmation_requested_at: string | null;
          cycle_id: string | null;
          email_confirmed_at: string | null;
          last_public_activation_at: string | null;
          created_at: string | null;
          email: string;
          id: string;
          is_active: boolean | null;
          listing_id: string;
          name: string | null;
          notified_at: string | null;
          notify_email: boolean | null;
          notify_sms: boolean | null;
          phone: string | null;
          user_id: string | null;
        };
        Insert: {
          confirmation_requested_at?: string | null;
          cycle_id?: string | null;
          email_confirmed_at?: string | null;
          last_public_activation_at?: string | null;
          created_at?: string | null;
          email: string;
          id?: string;
          is_active?: boolean | null;
          listing_id: string;
          name?: string | null;
          notified_at?: string | null;
          notify_email?: boolean | null;
          notify_sms?: boolean | null;
          phone?: string | null;
          user_id?: string | null;
        };
        Update: {
          confirmation_requested_at?: string | null;
          cycle_id?: string | null;
          email_confirmed_at?: string | null;
          last_public_activation_at?: string | null;
          created_at?: string | null;
          email?: string;
          id?: string;
          is_active?: boolean | null;
          listing_id?: string;
          name?: string | null;
          notified_at?: string | null;
          notify_email?: boolean | null;
          notify_sms?: boolean | null;
          phone?: string | null;
          user_id?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "listing_waitlist_listing_id_fkey";
            columns: ["listing_id"];
            isOneToOne: false;
            referencedRelation: "listings";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "listing_waitlist_listing_id_fkey";
            columns: ["listing_id"];
            isOneToOne: false;
            referencedRelation: "listings_public";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "listing_waitlist_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "listing_waitlist_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: false;
            referencedRelation: "profiles_public";
            referencedColumns: ["id"];
          },
        ];
      };
      listings: {
        Row: {
          address: string;
          amenities: string[] | null;
          applications_count: number | null;
          area: string;
          available_from: string | null;
          available_now: boolean | null;
          bathrooms: number;
          bedrooms: number;
          building_grade: string | null;
          building_id: string | null;
          building_name: string | null;
          ceiling_height_m: number | null;
          city: string | null;
          classroom_count: number | null;
          clear_height_m: number | null;
          commercial_attributes: Json | null;
          commercial_subtype: string | null;
          commercial_type: string | null;
          condition: string | null;
          consultation_rooms: number | null;
          cover_photo: string | null;
          created_at: string | null;
          currency: string | null;
          deposit_amount: number | null;
          deposit_months: number | null;
          description: string;
          drive_in_doors: number | null;
          ev_charging_stations: number | null;
          event_capacity_seated: number | null;
          event_capacity_standing: number | null;
          expires_at: string | null;
          featured_until: string | null;
          fitout_level: string | null;
          floor_level: string | null;
          floor_load_capacity: number | null;
          frontage_width_m: number | null;
          furnishing: string | null;
          has_display_windows: boolean | null;
          has_dock_levelers: boolean | null;
          has_exhaust_system: boolean | null;
          has_grease_trap: boolean | null;
          has_pharmacy_license: boolean | null;
          has_reception: boolean | null;
          has_server_room: boolean | null;
          hide_exact_address: boolean | null;
          id: string;
          inquiries_count: number | null;
          intent: string;
          sale_price: number | null;
          is_verified: boolean | null;
          kitchen_area_sqm: number | null;
          landlord_id: string;
          landmarks: string | null;
          latitude: number | null;
          lease_term: string | null;
          listing_category: string | null;
          loading_docks: number | null;
          longitude: number | null;
          meeting_rooms: number | null;
          min_lease_months: number | null;
          ministry_approved: boolean | null;
          parking: string | null;
          parking_spaces: number | null;
          parking_spaces_count: number | null;
          payment_methods: string[] | null;
          permitted_uses: string[] | null;
          pet_policy: string | null;
          photos: Json | null;
          plot_size_acres: number | null;
          plot_size_sqm: number | null;
          private_offices: number | null;
          property_type: string;
          published_at: string | null;
          rent_amount: number;
          rent_includes: string[] | null;
          rent_negotiable: boolean | null;
          room_count: number | null;
          seating_capacity: number | null;
          security_features: Json | null;
          service_charge: number | null;
          size_sqft: number | null;
          size_sqm: number | null;
          size_unit: string | null;
          smoking_policy: string | null;
          star_rating: number | null;
          status: string | null;
          title: string;
          total_floors: number | null;
          total_student_capacity: number | null;
          treatment_rooms: number | null;
          unit_id: string | null;
          updated_at: string | null;
          utilities: Json | null;
          vehicle_access: string[] | null;
          verified_at: string | null;
          verified_by: string | null;
          video_url: string | null;
          has_tour: boolean | null;
          tour_duration_seconds: number | null;
          tour_path: string | null;
          tour_size_bytes: number | null;
          tour_uploaded_at: string | null;
          views_count: number | null;
          work_bays: number | null;
          workstation_capacity: number | null;
          year_built: number | null;
          zoning_type: string | null;
        };
        Insert: {
          address: string;
          amenities?: string[] | null;
          applications_count?: number | null;
          area: string;
          available_from?: string | null;
          available_now?: boolean | null;
          bathrooms?: number;
          bedrooms?: number;
          building_grade?: string | null;
          building_id?: string | null;
          building_name?: string | null;
          ceiling_height_m?: number | null;
          city?: string | null;
          classroom_count?: number | null;
          clear_height_m?: number | null;
          commercial_attributes?: Json | null;
          commercial_subtype?: string | null;
          commercial_type?: string | null;
          condition?: string | null;
          consultation_rooms?: number | null;
          cover_photo?: string | null;
          created_at?: string | null;
          currency?: string | null;
          deposit_amount?: number | null;
          deposit_months?: number | null;
          description: string;
          drive_in_doors?: number | null;
          ev_charging_stations?: number | null;
          event_capacity_seated?: number | null;
          event_capacity_standing?: number | null;
          expires_at?: string | null;
          featured_until?: string | null;
          fitout_level?: string | null;
          floor_level?: string | null;
          floor_load_capacity?: number | null;
          frontage_width_m?: number | null;
          furnishing?: string | null;
          has_display_windows?: boolean | null;
          has_dock_levelers?: boolean | null;
          has_exhaust_system?: boolean | null;
          has_grease_trap?: boolean | null;
          has_pharmacy_license?: boolean | null;
          has_reception?: boolean | null;
          has_server_room?: boolean | null;
          hide_exact_address?: boolean | null;
          id?: string;
          inquiries_count?: number | null;
          intent?: string;
          sale_price?: number | null;
          is_verified?: boolean | null;
          kitchen_area_sqm?: number | null;
          landlord_id: string;
          landmarks?: string | null;
          latitude?: number | null;
          lease_term?: string | null;
          listing_category?: string | null;
          loading_docks?: number | null;
          longitude?: number | null;
          meeting_rooms?: number | null;
          min_lease_months?: number | null;
          ministry_approved?: boolean | null;
          parking?: string | null;
          parking_spaces?: number | null;
          parking_spaces_count?: number | null;
          payment_methods?: string[] | null;
          permitted_uses?: string[] | null;
          pet_policy?: string | null;
          photos?: Json | null;
          plot_size_acres?: number | null;
          plot_size_sqm?: number | null;
          private_offices?: number | null;
          property_type: string;
          published_at?: string | null;
          rent_amount: number;
          rent_includes?: string[] | null;
          rent_negotiable?: boolean | null;
          room_count?: number | null;
          seating_capacity?: number | null;
          security_features?: Json | null;
          service_charge?: number | null;
          size_sqft?: number | null;
          size_sqm?: number | null;
          size_unit?: string | null;
          smoking_policy?: string | null;
          star_rating?: number | null;
          status?: string | null;
          title: string;
          total_floors?: number | null;
          total_student_capacity?: number | null;
          treatment_rooms?: number | null;
          unit_id?: string | null;
          updated_at?: string | null;
          utilities?: Json | null;
          vehicle_access?: string[] | null;
          verified_at?: string | null;
          verified_by?: string | null;
          video_url?: string | null;
          tour_duration_seconds?: number | null;
          tour_path?: string | null;
          tour_uploaded_at?: string | null;
          views_count?: number | null;
          work_bays?: number | null;
          workstation_capacity?: number | null;
          year_built?: number | null;
          zoning_type?: string | null;
        };
        Update: {
          address?: string;
          amenities?: string[] | null;
          applications_count?: number | null;
          area?: string;
          available_from?: string | null;
          available_now?: boolean | null;
          bathrooms?: number;
          bedrooms?: number;
          building_grade?: string | null;
          building_id?: string | null;
          building_name?: string | null;
          ceiling_height_m?: number | null;
          city?: string | null;
          classroom_count?: number | null;
          clear_height_m?: number | null;
          commercial_attributes?: Json | null;
          commercial_subtype?: string | null;
          commercial_type?: string | null;
          condition?: string | null;
          consultation_rooms?: number | null;
          cover_photo?: string | null;
          created_at?: string | null;
          currency?: string | null;
          deposit_amount?: number | null;
          deposit_months?: number | null;
          description?: string;
          drive_in_doors?: number | null;
          ev_charging_stations?: number | null;
          event_capacity_seated?: number | null;
          event_capacity_standing?: number | null;
          expires_at?: string | null;
          featured_until?: string | null;
          fitout_level?: string | null;
          floor_level?: string | null;
          floor_load_capacity?: number | null;
          frontage_width_m?: number | null;
          furnishing?: string | null;
          has_display_windows?: boolean | null;
          has_dock_levelers?: boolean | null;
          has_exhaust_system?: boolean | null;
          has_grease_trap?: boolean | null;
          has_pharmacy_license?: boolean | null;
          has_reception?: boolean | null;
          has_server_room?: boolean | null;
          hide_exact_address?: boolean | null;
          id?: string;
          inquiries_count?: number | null;
          intent?: string;
          sale_price?: number | null;
          is_verified?: boolean | null;
          kitchen_area_sqm?: number | null;
          landlord_id?: string;
          landmarks?: string | null;
          latitude?: number | null;
          lease_term?: string | null;
          listing_category?: string | null;
          loading_docks?: number | null;
          longitude?: number | null;
          meeting_rooms?: number | null;
          min_lease_months?: number | null;
          ministry_approved?: boolean | null;
          parking?: string | null;
          parking_spaces?: number | null;
          parking_spaces_count?: number | null;
          payment_methods?: string[] | null;
          permitted_uses?: string[] | null;
          pet_policy?: string | null;
          photos?: Json | null;
          plot_size_acres?: number | null;
          plot_size_sqm?: number | null;
          private_offices?: number | null;
          property_type?: string;
          published_at?: string | null;
          rent_amount?: number;
          rent_includes?: string[] | null;
          rent_negotiable?: boolean | null;
          room_count?: number | null;
          seating_capacity?: number | null;
          security_features?: Json | null;
          service_charge?: number | null;
          size_sqft?: number | null;
          size_sqm?: number | null;
          size_unit?: string | null;
          smoking_policy?: string | null;
          star_rating?: number | null;
          status?: string | null;
          title?: string;
          total_floors?: number | null;
          total_student_capacity?: number | null;
          treatment_rooms?: number | null;
          unit_id?: string | null;
          updated_at?: string | null;
          utilities?: Json | null;
          vehicle_access?: string[] | null;
          verified_at?: string | null;
          verified_by?: string | null;
          video_url?: string | null;
          tour_duration_seconds?: number | null;
          tour_path?: string | null;
          tour_uploaded_at?: string | null;
          views_count?: number | null;
          work_bays?: number | null;
          workstation_capacity?: number | null;
          year_built?: number | null;
          zoning_type?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "listings_building_id_fkey";
            columns: ["building_id"];
            isOneToOne: false;
            referencedRelation: "buildings";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "listings_landlord_id_fkey";
            columns: ["landlord_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "listings_landlord_id_fkey";
            columns: ["landlord_id"];
            isOneToOne: false;
            referencedRelation: "profiles_public";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "listings_unit_id_fkey";
            columns: ["unit_id"];
            isOneToOne: false;
            referencedRelation: "units";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "listings_verified_by_fkey";
            columns: ["verified_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "listings_verified_by_fkey";
            columns: ["verified_by"];
            isOneToOne: false;
            referencedRelation: "profiles_public";
            referencedColumns: ["id"];
          },
        ];
      };
      locations: {
        Row: {
          access_notes: string | null;
          address_line1: string;
          address_line2: string | null;
          area: string | null;
          city: string | null;
          country: string | null;
          county: string | null;
          created_at: string | null;
          id: string;
          is_saved: boolean | null;
          label: string | null;
          latitude: number | null;
          location_type: Database["public"]["Enums"]["location_type"] | null;
          longitude: number | null;
          postal_code: string | null;
          updated_at: string | null;
          user_id: string | null;
        };
        Insert: {
          access_notes?: string | null;
          address_line1: string;
          address_line2?: string | null;
          area?: string | null;
          city?: string | null;
          country?: string | null;
          county?: string | null;
          created_at?: string | null;
          id?: string;
          is_saved?: boolean | null;
          label?: string | null;
          latitude?: number | null;
          location_type?: Database["public"]["Enums"]["location_type"] | null;
          longitude?: number | null;
          postal_code?: string | null;
          updated_at?: string | null;
          user_id?: string | null;
        };
        Update: {
          access_notes?: string | null;
          address_line1?: string;
          address_line2?: string | null;
          area?: string | null;
          city?: string | null;
          country?: string | null;
          county?: string | null;
          created_at?: string | null;
          id?: string;
          is_saved?: boolean | null;
          label?: string | null;
          latitude?: number | null;
          location_type?: Database["public"]["Enums"]["location_type"] | null;
          longitude?: number | null;
          postal_code?: string | null;
          updated_at?: string | null;
          user_id?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "locations_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "locations_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: false;
            referencedRelation: "profiles_public";
            referencedColumns: ["id"];
          },
        ];
      };
      maintenance_requests: {
        Row: {
          access_instructions: string | null;
          acknowledged_at: string | null;
          actual_cost: number | null;
          assigned_at: string | null;
          assigned_phone: string | null;
          assigned_to: string | null;
          category: string;
          completed_at: string | null;
          completion_photos: string[] | null;
          completion_responded_at: string | null;
          completion_response: "fixed" | "needs_attention" | null;
          completion_version: string;
          cost_paid_by: string | null;
          created_at: string | null;
          description: string;
          diagnosis: string | null;
          due_date: string | null;
          estimated_cost: number | null;
          id: string;
          landlord_id: string;
          lease_id: string | null;
          metadata: Json | null;
          parts_used: string[] | null;
          photos: string[] | null;
          preferred_time: string | null;
          reported_at: string | null;
          scheduled_date: string | null;
          scheduled_time_slot: string | null;
          status: string | null;
          tenant_feedback: string | null;
          tenant_id: string | null;
          tenant_rating: number | null;
          title: string;
          unit_id: string;
          updated_at: string | null;
          urgency: string | null;
          visit_responded_at: string | null;
          visit_response: "confirmed" | "change_requested" | null;
          visit_version: string;
          work_performed: string | null;
        };
        Insert: {
          access_instructions?: string | null;
          acknowledged_at?: string | null;
          actual_cost?: number | null;
          assigned_at?: string | null;
          assigned_phone?: string | null;
          assigned_to?: string | null;
          category: string;
          completed_at?: string | null;
          completion_photos?: string[] | null;
          completion_responded_at?: string | null;
          completion_response?: "fixed" | "needs_attention" | null;
          completion_version?: string;
          cost_paid_by?: string | null;
          created_at?: string | null;
          description: string;
          diagnosis?: string | null;
          due_date?: string | null;
          estimated_cost?: number | null;
          id?: string;
          /**
           * NOT NULL in the schema, but a TENANT must not send it: the
           * BEFORE INSERT trigger derives it for legacy tenant inserts.
           * New tenant reports use report_tenant_repair.
           */
          landlord_id?: string;
          lease_id?: string | null;
          metadata?: Json | null;
          parts_used?: string[] | null;
          photos?: string[] | null;
          preferred_time?: string | null;
          reported_at?: string | null;
          scheduled_date?: string | null;
          scheduled_time_slot?: string | null;
          status?: string | null;
          tenant_feedback?: string | null;
          tenant_id?: string | null;
          tenant_rating?: number | null;
          title: string;
          /** Derived from the tenant's lease; see landlord_id above. */
          unit_id?: string;
          updated_at?: string | null;
          urgency?: string | null;
          visit_responded_at?: string | null;
          visit_response?: "confirmed" | "change_requested" | null;
          visit_version?: string;
          work_performed?: string | null;
        };
        Update: {
          access_instructions?: string | null;
          acknowledged_at?: string | null;
          actual_cost?: number | null;
          assigned_at?: string | null;
          assigned_phone?: string | null;
          assigned_to?: string | null;
          category?: string;
          completed_at?: string | null;
          completion_photos?: string[] | null;
          completion_responded_at?: string | null;
          completion_response?: "fixed" | "needs_attention" | null;
          completion_version?: string;
          cost_paid_by?: string | null;
          created_at?: string | null;
          description?: string;
          diagnosis?: string | null;
          due_date?: string | null;
          estimated_cost?: number | null;
          id?: string;
          landlord_id?: string;
          lease_id?: string | null;
          metadata?: Json | null;
          parts_used?: string[] | null;
          photos?: string[] | null;
          preferred_time?: string | null;
          reported_at?: string | null;
          scheduled_date?: string | null;
          scheduled_time_slot?: string | null;
          status?: string | null;
          tenant_feedback?: string | null;
          tenant_id?: string | null;
          tenant_rating?: number | null;
          title?: string;
          unit_id?: string;
          updated_at?: string | null;
          urgency?: string | null;
          visit_responded_at?: string | null;
          visit_response?: "confirmed" | "change_requested" | null;
          visit_version?: string;
          work_performed?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "maintenance_requests_landlord_id_fkey";
            columns: ["landlord_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "maintenance_requests_landlord_id_fkey";
            columns: ["landlord_id"];
            isOneToOne: false;
            referencedRelation: "profiles_public";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "maintenance_requests_tenant_id_fkey";
            columns: ["tenant_id"];
            isOneToOne: false;
            referencedRelation: "tenants";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "maintenance_requests_unit_id_fkey";
            columns: ["unit_id"];
            isOneToOne: false;
            referencedRelation: "units";
            referencedColumns: ["id"];
          },
        ];
      };
      notification_log: {
        Row: {
          id: string;
          landlord_id: string;
          recipient_kind: string;
          tenant_id: string | null;
          channel: string;
          kind: string;
          dedupe_key: string;
          subject_type: string | null;
          subject_id: string | null;
          period: string | null;
          status: string;
          error: string | null;
          sent_at: string;
        };
        Insert: {
          id?: string;
          landlord_id: string;
          recipient_kind: string;
          tenant_id?: string | null;
          channel?: string;
          kind: string;
          dedupe_key: string;
          subject_type?: string | null;
          subject_id?: string | null;
          period?: string | null;
          status?: string;
          error?: string | null;
          sent_at?: string;
        };
        Update: {
          id?: string;
          landlord_id?: string;
          recipient_kind?: string;
          tenant_id?: string | null;
          channel?: string;
          kind?: string;
          dedupe_key?: string;
          subject_type?: string | null;
          subject_id?: string | null;
          period?: string | null;
          status?: string;
          error?: string | null;
          sent_at?: string;
        };
        Relationships: [];
      };
      palpluss_webhook_deliveries: {
        Row: {
          id: string;
          evidence: Json | null;
          received_at: string;
          next_check_at: string;
          completed_at: string | null;
        };
        Insert: {
          id: string;
          evidence: Json;
          received_at?: string;
          next_check_at?: string;
        };
        Update: {
          evidence?: Json | null;
          completed_at?: string;
          next_check_at?: string;
        };
        Relationships: [];
      };
      landlord_palpluss_channels: {
        Row: {
          landlord_id: string;
          channel_id: string;
          enabled: boolean;
          verified_at: string;
        };
        Insert: {
          landlord_id: string;
          channel_id: string;
          enabled?: boolean;
          verified_at: string;
        };
        Update: {
          channel_id?: string;
          enabled?: boolean;
          verified_at?: string;
        };
        Relationships: [];
      };
      landlord_rent_billing: {
        Row: { landlord_id: string; starts_on: string; activated_at: string };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      rent_bills: {
        Row: {
          id: string;
          landlord_id: string;
          tenant_id: string;
          lease_id: string;
          unit_id: string;
          period_start: string;
          due_on: string;
          grace_ends_on: string;
          amount: number;
          currency: string;
          issued_at: string;
        };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      rent_credit_lots: {
        Row: {
          attempt_id: string;
          source_bill_id: string;
          lease_id: string;
          amount: number;
          currency: string;
          available_at: string;
        };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      rent_credit_applications: {
        Row: {
          id: string;
          credit_attempt_id: string;
          target_bill_id: string;
          amount: number;
          applied_at: string;
        };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      tenant_rent_payment_attempts: {
        Row: {
          id: string;
          actor_id: string | null;
          bill_id: string | null;
          lease_id: string | null;
          landlord_id: string | null;
          period_year: number;
          period_month: number;
          amount: number;
          currency: string;
          status: string;
          receipt: string | null;
          payment_id: string | null;
          review_reason: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      tenant_rent_receipts: {
        Row: {
          attempt_id: string;
          bill_id: string | null;
          payment_id: string;
          paid_on: string;
          verified_at: string;
          amount: number;
          currency: string;
          receipt: string;
          period_year: number;
          period_month: number;
        };
        Insert: never;
        Update: never;
        Relationships: [
          {
            foreignKeyName: "tenant_rent_receipts_attempt_id_fkey";
            columns: ["attempt_id"];
            isOneToOne: true;
            referencedRelation: "tenant_rent_payment_attempts";
            referencedColumns: ["id"];
          },
        ];
      };
      mpesa_inbox: {
        Row: {
          id: string;
          landlord_id: string;
          trans_id: string;
          trans_amount: number;
          bill_ref: string | null;
          short_code: string | null;
          msisdn: string | null;
          payer_name: string | null;
          trans_time: string;
          receipt_date: string | null;
          raw: Json | null;
          source: string;
          status: string;
          match_reason: string | null;
          matched_lease_id: string | null;
          matched_payment_id: string | null;
          matched_at: string | null;
          matched_by: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          landlord_id?: string;
          trans_id: string;
          trans_amount: number;
          bill_ref?: string | null;
          short_code?: string | null;
          msisdn?: string | null;
          payer_name?: string | null;
          trans_time?: string;
          receipt_date?: string | null;
          raw?: Json | null;
          source?: string;
          status?: string;
          match_reason?: string | null;
          matched_lease_id?: string | null;
          matched_payment_id?: string | null;
          matched_at?: string | null;
          matched_by?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          landlord_id?: string;
          trans_id?: string;
          trans_amount?: number;
          bill_ref?: string | null;
          short_code?: string | null;
          msisdn?: string | null;
          payer_name?: string | null;
          trans_time?: string;
          receipt_date?: string | null;
          raw?: Json | null;
          source?: string;
          status?: string;
          match_reason?: string | null;
          matched_lease_id?: string | null;
          matched_payment_id?: string | null;
          matched_at?: string | null;
          matched_by?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      neighborhoods: {
        Row: {
          city: string | null;
          cluster: string | null;
          county: string | null;
          created_at: string | null;
          display_order: number | null;
          id: string;
          is_active: boolean | null;
          latitude: number | null;
          longitude: number | null;
          name: string;
          slug: string;
          updated_at: string | null;
        };
        Insert: {
          city?: string | null;
          cluster?: string | null;
          county?: string | null;
          created_at?: string | null;
          display_order?: number | null;
          id?: string;
          is_active?: boolean | null;
          latitude?: number | null;
          longitude?: number | null;
          name: string;
          slug: string;
          updated_at?: string | null;
        };
        Update: {
          city?: string | null;
          cluster?: string | null;
          county?: string | null;
          created_at?: string | null;
          display_order?: number | null;
          id?: string;
          is_active?: boolean | null;
          latitude?: number | null;
          longitude?: number | null;
          name?: string;
          slug?: string;
          updated_at?: string | null;
        };
        Relationships: [];
      };
      notifications: {
        Row: {
          action_url: string | null;
          booking_id: string | null;
          created_at: string | null;
          email: boolean | null;
          email_failed_at: string | null;
          email_sent: boolean | null;
          email_sent_at: string | null;
          entity_id: string | null;
          entity_type: string | null;
          id: string;
          in_app: boolean | null;
          is_read: boolean | null;
          message: string;
          metadata: Json;
          provider_id: string | null;
          read_at: string | null;
          review_id: string | null;
          sms: boolean | null;
          sms_failed_at: string | null;
          sms_sent: boolean | null;
          sms_sent_at: string | null;
          title: string;
          type: string;
          user_id: string;
          user_role: string;
        };
        Insert: {
          action_url?: string | null;
          booking_id?: string | null;
          created_at?: string | null;
          email?: boolean | null;
          email_failed_at?: string | null;
          email_sent?: boolean | null;
          email_sent_at?: string | null;
          entity_id?: string | null;
          entity_type?: string | null;
          id?: string;
          in_app?: boolean | null;
          is_read?: boolean | null;
          message: string;
          metadata?: Json;
          provider_id?: string | null;
          read_at?: string | null;
          review_id?: string | null;
          sms?: boolean | null;
          sms_failed_at?: string | null;
          sms_sent?: boolean | null;
          sms_sent_at?: string | null;
          title: string;
          type: string;
          user_id: string;
          user_role: string;
        };
        Update: {
          action_url?: string | null;
          booking_id?: string | null;
          created_at?: string | null;
          email?: boolean | null;
          email_failed_at?: string | null;
          email_sent?: boolean | null;
          email_sent_at?: string | null;
          entity_id?: string | null;
          entity_type?: string | null;
          id?: string;
          in_app?: boolean | null;
          is_read?: boolean | null;
          message?: string;
          metadata?: Json;
          provider_id?: string | null;
          read_at?: string | null;
          review_id?: string | null;
          sms?: boolean | null;
          sms_failed_at?: string | null;
          sms_sent?: boolean | null;
          sms_sent_at?: string | null;
          title?: string;
          type?: string;
          user_id?: string;
          user_role?: string;
        };
        Relationships: [
          {
            foreignKeyName: "notifications_provider_id_fkey";
            columns: ["provider_id"];
            isOneToOne: false;
            referencedRelation: "provider_capacity_status";
            referencedColumns: ["provider_id"];
          },
          {
            foreignKeyName: "notifications_provider_id_fkey";
            columns: ["provider_id"];
            isOneToOne: false;
            referencedRelation: "service_providers";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "notifications_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "notifications_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: false;
            referencedRelation: "profiles_public";
            referencedColumns: ["id"];
          },
        ];
      };
      payments: {
        Row: {
          amount: number;
          auto_matched: boolean | null;
          confirmed_at: string | null;
          confirmed_by: string | null;
          created_at: string | null;
          id: string;
          lease_id: string;
          metadata: Json | null;
          mpesa_name: string | null;
          mpesa_phone: string | null;
          mpesa_receipt: string | null;
          notes: string | null;
          payment_date: string;
          payment_method: string;
          payment_type: string;
          period_end: string | null;
          period_month: number | null;
          period_start: string | null;
          period_year: number | null;
          receipt_issued: boolean | null;
          receipt_number: string | null;
          received_by: string | null;
          reference_number: string | null;
          status: string | null;
          updated_at: string | null;
        };
        Insert: {
          amount: number;
          auto_matched?: boolean | null;
          confirmed_at?: string | null;
          confirmed_by?: string | null;
          created_at?: string | null;
          id?: string;
          lease_id: string;
          metadata?: Json | null;
          mpesa_name?: string | null;
          mpesa_phone?: string | null;
          mpesa_receipt?: string | null;
          notes?: string | null;
          payment_date: string;
          payment_method: string;
          payment_type: string;
          period_end?: string | null;
          period_month?: number | null;
          period_start?: string | null;
          period_year?: number | null;
          receipt_issued?: boolean | null;
          receipt_number?: string | null;
          received_by?: string | null;
          reference_number?: string | null;
          status?: string | null;
          updated_at?: string | null;
        };
        Update: {
          amount?: number;
          auto_matched?: boolean | null;
          confirmed_at?: string | null;
          confirmed_by?: string | null;
          created_at?: string | null;
          id?: string;
          lease_id?: string;
          metadata?: Json | null;
          mpesa_name?: string | null;
          mpesa_phone?: string | null;
          mpesa_receipt?: string | null;
          notes?: string | null;
          payment_date?: string;
          payment_method?: string;
          payment_type?: string;
          period_end?: string | null;
          period_month?: number | null;
          period_start?: string | null;
          period_year?: number | null;
          receipt_issued?: boolean | null;
          receipt_number?: string | null;
          received_by?: string | null;
          reference_number?: string | null;
          status?: string | null;
          updated_at?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "payments_confirmed_by_fkey";
            columns: ["confirmed_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "payments_confirmed_by_fkey";
            columns: ["confirmed_by"];
            isOneToOne: false;
            referencedRelation: "profiles_public";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "payments_lease_id_fkey";
            columns: ["lease_id"];
            isOneToOne: false;
            referencedRelation: "leases";
            referencedColumns: ["id"];
          },
        ];
      };
      phone_verifications: {
        Row: {
          attempts: number;
          code: string | null;
          code_hash: string | null;
          created_at: string;
          expires_at: string;
          id: string;
          max_attempts: number;
          phone: string;
          status: string;
          updated_at: string;
          user_id: string;
          verified_at: string | null;
        };
        Insert: {
          attempts?: number;
          code?: string | null;
          code_hash?: string | null;
          created_at?: string;
          expires_at: string;
          id?: string;
          max_attempts?: number;
          phone: string;
          status?: string;
          updated_at?: string;
          user_id: string;
          verified_at?: string | null;
        };
        Update: {
          attempts?: number;
          code?: string | null;
          code_hash?: string | null;
          created_at?: string;
          expires_at?: string;
          id?: string;
          max_attempts?: number;
          phone?: string;
          status?: string;
          updated_at?: string;
          user_id?: string;
          verified_at?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "phone_verifications_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "phone_verifications_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: false;
            referencedRelation: "profiles_public";
            referencedColumns: ["id"];
          },
        ];
      };
      profiles: {
        Row: {
          avatar_url: string | null;
          created_at: string | null;
          email: string;
          full_name: string | null;
          id: string;
          is_verified: boolean | null;
          metadata: Json | null;
          phone: string | null;
          primary_role: string | null;
          updated_at: string | null;
          verification_level: string | null;
        };
        Insert: {
          avatar_url?: string | null;
          created_at?: string | null;
          email: string;
          full_name?: string | null;
          id: string;
          is_verified?: boolean | null;
          metadata?: Json | null;
          phone?: string | null;
          primary_role?: string | null;
          updated_at?: string | null;
          verification_level?: string | null;
        };
        Update: {
          avatar_url?: string | null;
          created_at?: string | null;
          email?: string;
          full_name?: string | null;
          id?: string;
          is_verified?: boolean | null;
          metadata?: Json | null;
          phone?: string | null;
          primary_role?: string | null;
          updated_at?: string | null;
          verification_level?: string | null;
        };
        Relationships: [];
      };
      provider_availability: {
        Row: {
          created_at: string | null;
          day_of_week: number;
          end_time: string;
          id: string;
          is_active: boolean | null;
          provider_id: string;
          service_id: string | null;
          start_time: string;
          updated_at: string | null;
        };
        Insert: {
          created_at?: string | null;
          day_of_week: number;
          end_time: string;
          id?: string;
          is_active?: boolean | null;
          provider_id: string;
          service_id?: string | null;
          start_time: string;
          updated_at?: string | null;
        };
        Update: {
          created_at?: string | null;
          day_of_week?: number;
          end_time?: string;
          id?: string;
          is_active?: boolean | null;
          provider_id?: string;
          service_id?: string | null;
          start_time?: string;
          updated_at?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "provider_availability_provider_id_fkey";
            columns: ["provider_id"];
            isOneToOne: false;
            referencedRelation: "provider_capacity_status";
            referencedColumns: ["provider_id"];
          },
          {
            foreignKeyName: "provider_availability_provider_id_fkey";
            columns: ["provider_id"];
            isOneToOne: false;
            referencedRelation: "service_providers";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "provider_availability_service_id_fkey";
            columns: ["service_id"];
            isOneToOne: false;
            referencedRelation: "services";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "provider_availability_service_id_fkey";
            columns: ["service_id"];
            isOneToOne: false;
            referencedRelation: "services_with_categories";
            referencedColumns: ["id"];
          },
        ];
      };
      provider_availability_intervals: {
        Row: {
          available_from: string;
          available_to: string;
          created_at: string | null;
          id: string;
          is_active: boolean | null;
          is_exception: boolean | null;
          provider_id: string;
          recurrence_rule: string | null;
          service_id: string | null;
        };
        Insert: {
          available_from: string;
          available_to: string;
          created_at?: string | null;
          id?: string;
          is_active?: boolean | null;
          is_exception?: boolean | null;
          provider_id: string;
          recurrence_rule?: string | null;
          service_id?: string | null;
        };
        Update: {
          available_from?: string;
          available_to?: string;
          created_at?: string | null;
          id?: string;
          is_active?: boolean | null;
          is_exception?: boolean | null;
          provider_id?: string;
          recurrence_rule?: string | null;
          service_id?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "provider_availability_intervals_provider_id_fkey";
            columns: ["provider_id"];
            isOneToOne: false;
            referencedRelation: "provider_capacity_status";
            referencedColumns: ["provider_id"];
          },
          {
            foreignKeyName: "provider_availability_intervals_provider_id_fkey";
            columns: ["provider_id"];
            isOneToOne: false;
            referencedRelation: "service_providers";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "provider_availability_intervals_service_id_fkey";
            columns: ["service_id"];
            isOneToOne: false;
            referencedRelation: "services";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "provider_availability_intervals_service_id_fkey";
            columns: ["service_id"];
            isOneToOne: false;
            referencedRelation: "services_with_categories";
            referencedColumns: ["id"];
          },
        ];
      };
      provider_category_attempts: {
        Row: {
          attempted_primary: string | null;
          attempted_secondary: string | null;
          created_at: string | null;
          id: string;
          metadata: Json | null;
          provider_id: string | null;
          reason_code: string;
        };
        Insert: {
          attempted_primary?: string | null;
          attempted_secondary?: string | null;
          created_at?: string | null;
          id?: string;
          metadata?: Json | null;
          provider_id?: string | null;
          reason_code: string;
        };
        Update: {
          attempted_primary?: string | null;
          attempted_secondary?: string | null;
          created_at?: string | null;
          id?: string;
          metadata?: Json | null;
          provider_id?: string | null;
          reason_code?: string;
        };
        Relationships: [
          {
            foreignKeyName: "provider_category_attempts_provider_id_fkey";
            columns: ["provider_id"];
            isOneToOne: false;
            referencedRelation: "provider_capacity_status";
            referencedColumns: ["provider_id"];
          },
          {
            foreignKeyName: "provider_category_attempts_provider_id_fkey";
            columns: ["provider_id"];
            isOneToOne: false;
            referencedRelation: "service_providers";
            referencedColumns: ["id"];
          },
        ];
      };
      provider_clusters: {
        Row: {
          assigned_at: string | null;
          cluster_id: string;
          policy_version: string | null;
          primary_category_id: string;
          provider_id: string;
          secondary_category_id: string | null;
          updated_at: string | null;
        };
        Insert: {
          assigned_at?: string | null;
          cluster_id: string;
          policy_version?: string | null;
          primary_category_id: string;
          provider_id: string;
          secondary_category_id?: string | null;
          updated_at?: string | null;
        };
        Update: {
          assigned_at?: string | null;
          cluster_id?: string;
          policy_version?: string | null;
          primary_category_id?: string;
          provider_id?: string;
          secondary_category_id?: string | null;
          updated_at?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "provider_clusters_cluster_id_fkey";
            columns: ["cluster_id"];
            isOneToOne: false;
            referencedRelation: "clusters";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "provider_clusters_primary_category_id_fkey";
            columns: ["primary_category_id"];
            isOneToOne: false;
            referencedRelation: "service_categories";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "provider_clusters_primary_category_id_fkey";
            columns: ["primary_category_id"];
            isOneToOne: false;
            referencedRelation: "services_with_categories";
            referencedColumns: ["category_id"];
          },
          {
            foreignKeyName: "provider_clusters_provider_id_fkey";
            columns: ["provider_id"];
            isOneToOne: true;
            referencedRelation: "provider_capacity_status";
            referencedColumns: ["provider_id"];
          },
          {
            foreignKeyName: "provider_clusters_provider_id_fkey";
            columns: ["provider_id"];
            isOneToOne: true;
            referencedRelation: "service_providers";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "provider_clusters_secondary_category_id_fkey";
            columns: ["secondary_category_id"];
            isOneToOne: false;
            referencedRelation: "service_categories";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "provider_clusters_secondary_category_id_fkey";
            columns: ["secondary_category_id"];
            isOneToOne: false;
            referencedRelation: "services_with_categories";
            referencedColumns: ["category_id"];
          },
        ];
      };
      provider_documents: {
        Row: {
          created_at: string;
          document_type: string;
          document_url: string;
          id: string;
          provider_id: string;
          rejection_reason: string | null;
          reviewed_at: string | null;
          reviewed_by: string | null;
          status: string;
          updated_at: string;
        };
        Insert: {
          created_at?: string;
          document_type: string;
          document_url: string;
          id?: string;
          provider_id: string;
          rejection_reason?: string | null;
          reviewed_at?: string | null;
          reviewed_by?: string | null;
          status?: string;
          updated_at?: string;
        };
        Update: {
          created_at?: string;
          document_type?: string;
          document_url?: string;
          id?: string;
          provider_id?: string;
          rejection_reason?: string | null;
          reviewed_at?: string | null;
          reviewed_by?: string | null;
          status?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "provider_documents_provider_id_fkey";
            columns: ["provider_id"];
            isOneToOne: false;
            referencedRelation: "provider_capacity_status";
            referencedColumns: ["provider_id"];
          },
          {
            foreignKeyName: "provider_documents_provider_id_fkey";
            columns: ["provider_id"];
            isOneToOne: false;
            referencedRelation: "service_providers";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "provider_documents_reviewed_by_fkey";
            columns: ["reviewed_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "provider_documents_reviewed_by_fkey";
            columns: ["reviewed_by"];
            isOneToOne: false;
            referencedRelation: "profiles_public";
            referencedColumns: ["id"];
          },
        ];
      };
      provider_verification_reviews: {
        Row: {
          booking_id: string | null;
          provider_id: string;
          status: string;
          submitted_at: string;
          updated_at: string;
        };
        Insert: {
          booking_id?: string | null;
          provider_id: string;
          status: string;
          submitted_at?: string;
          updated_at?: string;
        };
        Update: {
          booking_id?: string | null;
          provider_id?: string;
          status?: string;
          submitted_at?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "provider_verification_reviews_booking_id_fkey";
            columns: ["booking_id"];
            isOneToOne: false;
            referencedRelation: "bookings";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "provider_verification_reviews_provider_id_fkey";
            columns: ["provider_id"];
            isOneToOne: true;
            referencedRelation: "service_providers";
            referencedColumns: ["id"];
          },
        ];
      };
      provider_driver_licenses: {
        Row: {
          background_check_date: string | null;
          background_check_provider: string | null;
          background_check_status:
            | Database["public"]["Enums"]["verification_status"]
            | null;
          created_at: string | null;
          expiry_date: string;
          id: string;
          is_active: boolean | null;
          issue_date: string | null;
          license_number: string;
          license_photo_url: string | null;
          license_type: string | null;
          police_clearance_certificate_url: string | null;
          provider_id: string;
          updated_at: string | null;
        };
        Insert: {
          background_check_date?: string | null;
          background_check_provider?: string | null;
          background_check_status?:
            | Database["public"]["Enums"]["verification_status"]
            | null;
          created_at?: string | null;
          expiry_date: string;
          id?: string;
          is_active?: boolean | null;
          issue_date?: string | null;
          license_number: string;
          license_photo_url?: string | null;
          license_type?: string | null;
          police_clearance_certificate_url?: string | null;
          provider_id: string;
          updated_at?: string | null;
        };
        Update: {
          background_check_date?: string | null;
          background_check_provider?: string | null;
          background_check_status?:
            | Database["public"]["Enums"]["verification_status"]
            | null;
          created_at?: string | null;
          expiry_date?: string;
          id?: string;
          is_active?: boolean | null;
          issue_date?: string | null;
          license_number?: string;
          license_photo_url?: string | null;
          license_type?: string | null;
          police_clearance_certificate_url?: string | null;
          provider_id?: string;
          updated_at?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "provider_driver_licenses_provider_id_fkey";
            columns: ["provider_id"];
            isOneToOne: false;
            referencedRelation: "provider_capacity_status";
            referencedColumns: ["provider_id"];
          },
          {
            foreignKeyName: "provider_driver_licenses_provider_id_fkey";
            columns: ["provider_id"];
            isOneToOne: false;
            referencedRelation: "service_providers";
            referencedColumns: ["id"];
          },
        ];
      };
      provider_payouts: {
        Row: {
          amount: number;
          approved_at: string | null;
          approved_by: string | null;
          bank_account: string | null;
          bank_name: string | null;
          created_at: string;
          currency: string;
          failure_reason: string | null;
          id: string;
          mpesa_conversation_id: string | null;
          mpesa_originator_id: string | null;
          mpesa_phone: string | null;
          mpesa_receipt_number: string | null;
          payout_method: Database["public"]["Enums"]["payment_method_type"];
          processed_at: string | null;
          provider_id: string;
          reference: string | null;
          requested_at: string;
          review_required: boolean;
          reviewed_at: string | null;
          status: Database["public"]["Enums"]["payout_status"];
          updated_at: string;
        };
        Insert: {
          amount: number;
          approved_at?: string | null;
          approved_by?: string | null;
          bank_account?: string | null;
          bank_name?: string | null;
          created_at?: string;
          currency?: string;
          failure_reason?: string | null;
          id?: string;
          mpesa_conversation_id?: string | null;
          mpesa_originator_id?: string | null;
          mpesa_phone?: string | null;
          mpesa_receipt_number?: string | null;
          payout_method?: Database["public"]["Enums"]["payment_method_type"];
          processed_at?: string | null;
          provider_id: string;
          reference?: string | null;
          requested_at?: string;
          review_required?: boolean;
          reviewed_at?: string | null;
          status?: Database["public"]["Enums"]["payout_status"];
          updated_at?: string;
        };
        Update: {
          amount?: number;
          approved_at?: string | null;
          approved_by?: string | null;
          bank_account?: string | null;
          bank_name?: string | null;
          created_at?: string;
          currency?: string;
          failure_reason?: string | null;
          id?: string;
          mpesa_conversation_id?: string | null;
          mpesa_originator_id?: string | null;
          mpesa_phone?: string | null;
          mpesa_receipt_number?: string | null;
          payout_method?: Database["public"]["Enums"]["payment_method_type"];
          processed_at?: string | null;
          provider_id?: string;
          reference?: string | null;
          requested_at?: string;
          review_required?: boolean;
          reviewed_at?: string | null;
          status?: Database["public"]["Enums"]["payout_status"];
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "provider_payouts_approved_by_fkey";
            columns: ["approved_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "provider_payouts_approved_by_fkey";
            columns: ["approved_by"];
            isOneToOne: false;
            referencedRelation: "profiles_public";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "provider_payouts_provider_id_fkey";
            columns: ["provider_id"];
            isOneToOne: false;
            referencedRelation: "provider_capacity_status";
            referencedColumns: ["provider_id"];
          },
          {
            foreignKeyName: "provider_payouts_provider_id_fkey";
            columns: ["provider_id"];
            isOneToOne: false;
            referencedRelation: "service_providers";
            referencedColumns: ["id"];
          },
        ];
      };
      provider_portfolio: {
        Row: {
          created_at: string | null;
          description: string | null;
          display_order: number | null;
          id: string;
          is_featured: boolean | null;
          location: string | null;
          photos: Json;
          project_date: string | null;
          provider_id: string;
          service_id: string | null;
          title: string;
          updated_at: string | null;
        };
        Insert: {
          created_at?: string | null;
          description?: string | null;
          display_order?: number | null;
          id?: string;
          is_featured?: boolean | null;
          location?: string | null;
          photos: Json;
          project_date?: string | null;
          provider_id: string;
          service_id?: string | null;
          title: string;
          updated_at?: string | null;
        };
        Update: {
          created_at?: string | null;
          description?: string | null;
          display_order?: number | null;
          id?: string;
          is_featured?: boolean | null;
          location?: string | null;
          photos?: Json;
          project_date?: string | null;
          provider_id?: string;
          service_id?: string | null;
          title?: string;
          updated_at?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "provider_portfolio_provider_id_fkey";
            columns: ["provider_id"];
            isOneToOne: false;
            referencedRelation: "provider_capacity_status";
            referencedColumns: ["provider_id"];
          },
          {
            foreignKeyName: "provider_portfolio_provider_id_fkey";
            columns: ["provider_id"];
            isOneToOne: false;
            referencedRelation: "service_providers";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "provider_portfolio_service_id_fkey";
            columns: ["service_id"];
            isOneToOne: false;
            referencedRelation: "services";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "provider_portfolio_service_id_fkey";
            columns: ["service_id"];
            isOneToOne: false;
            referencedRelation: "services_with_categories";
            referencedColumns: ["id"];
          },
        ];
      };
      provider_service_areas: {
        Row: {
          area_name: string;
          area_type: string | null;
          created_at: string | null;
          currency: string | null;
          id: string;
          is_primary_area: boolean | null;
          provider_id: string;
          service_id: string | null;
          travel_fee: number | null;
        };
        Insert: {
          area_name: string;
          area_type?: string | null;
          created_at?: string | null;
          currency?: string | null;
          id?: string;
          is_primary_area?: boolean | null;
          provider_id: string;
          service_id?: string | null;
          travel_fee?: number | null;
        };
        Update: {
          area_name?: string;
          area_type?: string | null;
          created_at?: string | null;
          currency?: string | null;
          id?: string;
          is_primary_area?: boolean | null;
          provider_id?: string;
          service_id?: string | null;
          travel_fee?: number | null;
        };
        Relationships: [
          {
            foreignKeyName: "provider_service_areas_provider_id_fkey";
            columns: ["provider_id"];
            isOneToOne: false;
            referencedRelation: "provider_capacity_status";
            referencedColumns: ["provider_id"];
          },
          {
            foreignKeyName: "provider_service_areas_provider_id_fkey";
            columns: ["provider_id"];
            isOneToOne: false;
            referencedRelation: "service_providers";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "provider_service_areas_service_id_fkey";
            columns: ["service_id"];
            isOneToOne: false;
            referencedRelation: "services";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "provider_service_areas_service_id_fkey";
            columns: ["service_id"];
            isOneToOne: false;
            referencedRelation: "services_with_categories";
            referencedColumns: ["id"];
          },
        ];
      };
      provider_services: {
        Row: {
          capacity_scope: Database["public"]["Enums"]["capacity_scope_type"];
          capacity_time_window: string | null;
          certification_document_url: string | null;
          certification_expiry_date: string | null;
          certification_ref: string | null;
          certification_type: string | null;
          concurrent_units: number;
          created_at: string | null;
          custom_pricing: Json | null;
          emergency_capacity_reserved: number | null;
          experience_years: number | null;
          has_certification: boolean | null;
          id: string;
          is_active: boolean | null;
          max_concurrent_bookings: number | null;
          max_daily_bookings: number | null;
          max_weekly_bookings: number | null;
          provider_id: string;
          service_id: string;
          updated_at: string | null;
          verification_expires_at: string | null;
          verification_notes: string | null;
          verification_status:
            | Database["public"]["Enums"]["verification_status"]
            | null;
          verified_at: string | null;
          verified_by: string | null;
        };
        Insert: {
          capacity_scope: Database["public"]["Enums"]["capacity_scope_type"];
          capacity_time_window?: string | null;
          certification_document_url?: string | null;
          certification_expiry_date?: string | null;
          certification_ref?: string | null;
          certification_type?: string | null;
          concurrent_units?: number;
          created_at?: string | null;
          custom_pricing?: Json | null;
          emergency_capacity_reserved?: number | null;
          experience_years?: number | null;
          has_certification?: boolean | null;
          id?: string;
          is_active?: boolean | null;
          max_concurrent_bookings?: number | null;
          max_daily_bookings?: number | null;
          max_weekly_bookings?: number | null;
          provider_id: string;
          service_id: string;
          updated_at?: string | null;
          verification_expires_at?: string | null;
          verification_notes?: string | null;
          verification_status?:
            | Database["public"]["Enums"]["verification_status"]
            | null;
          verified_at?: string | null;
          verified_by?: string | null;
        };
        Update: {
          capacity_scope?: Database["public"]["Enums"]["capacity_scope_type"];
          capacity_time_window?: string | null;
          certification_document_url?: string | null;
          certification_expiry_date?: string | null;
          certification_ref?: string | null;
          certification_type?: string | null;
          concurrent_units?: number;
          created_at?: string | null;
          custom_pricing?: Json | null;
          emergency_capacity_reserved?: number | null;
          experience_years?: number | null;
          has_certification?: boolean | null;
          id?: string;
          is_active?: boolean | null;
          max_concurrent_bookings?: number | null;
          max_daily_bookings?: number | null;
          max_weekly_bookings?: number | null;
          provider_id?: string;
          service_id?: string;
          updated_at?: string | null;
          verification_expires_at?: string | null;
          verification_notes?: string | null;
          verification_status?:
            | Database["public"]["Enums"]["verification_status"]
            | null;
          verified_at?: string | null;
          verified_by?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "provider_services_provider_id_fkey";
            columns: ["provider_id"];
            isOneToOne: false;
            referencedRelation: "provider_capacity_status";
            referencedColumns: ["provider_id"];
          },
          {
            foreignKeyName: "provider_services_provider_id_fkey";
            columns: ["provider_id"];
            isOneToOne: false;
            referencedRelation: "service_providers";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "provider_services_service_id_fkey";
            columns: ["service_id"];
            isOneToOne: false;
            referencedRelation: "services";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "provider_services_service_id_fkey";
            columns: ["service_id"];
            isOneToOne: false;
            referencedRelation: "services_with_categories";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "provider_services_verified_by_fkey";
            columns: ["verified_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "provider_services_verified_by_fkey";
            columns: ["verified_by"];
            isOneToOne: false;
            referencedRelation: "profiles_public";
            referencedColumns: ["id"];
          },
        ];
      };
      provider_vehicles: {
        Row: {
          color: string | null;
          created_at: string | null;
          id: string;
          inspection_certificate_url: string | null;
          inspection_expiry: string | null;
          insurance_expiry: string | null;
          insurance_policy_number: string | null;
          insurance_provider: string | null;
          is_active: boolean | null;
          make: string | null;
          model: string | null;
          provider_id: string;
          registration_number: string;
          updated_at: string | null;
          vehicle_photos: Json | null;
          vehicle_type: string | null;
          verified: boolean | null;
          year: number | null;
        };
        Insert: {
          color?: string | null;
          created_at?: string | null;
          id?: string;
          inspection_certificate_url?: string | null;
          inspection_expiry?: string | null;
          insurance_expiry?: string | null;
          insurance_policy_number?: string | null;
          insurance_provider?: string | null;
          is_active?: boolean | null;
          make?: string | null;
          model?: string | null;
          provider_id: string;
          registration_number: string;
          updated_at?: string | null;
          vehicle_photos?: Json | null;
          vehicle_type?: string | null;
          verified?: boolean | null;
          year?: number | null;
        };
        Update: {
          color?: string | null;
          created_at?: string | null;
          id?: string;
          inspection_certificate_url?: string | null;
          inspection_expiry?: string | null;
          insurance_expiry?: string | null;
          insurance_policy_number?: string | null;
          insurance_provider?: string | null;
          is_active?: boolean | null;
          make?: string | null;
          model?: string | null;
          provider_id?: string;
          registration_number?: string;
          updated_at?: string | null;
          vehicle_photos?: Json | null;
          vehicle_type?: string | null;
          verified?: boolean | null;
          year?: number | null;
        };
        Relationships: [
          {
            foreignKeyName: "provider_vehicles_provider_id_fkey";
            columns: ["provider_id"];
            isOneToOne: false;
            referencedRelation: "provider_capacity_status";
            referencedColumns: ["provider_id"];
          },
          {
            foreignKeyName: "provider_vehicles_provider_id_fkey";
            columns: ["provider_id"];
            isOneToOne: false;
            referencedRelation: "service_providers";
            referencedColumns: ["id"];
          },
        ];
      };
      provider_verification_documents: {
        Row: {
          created_at: string | null;
          document_name: string | null;
          document_type: string;
          document_url: string;
          expires_at: string | null;
          id: string;
          provider_id: string;
          review_notes: string | null;
          reviewed_at: string | null;
          reviewed_by: string | null;
          service_id: string | null;
          status: Database["public"]["Enums"]["verification_status"] | null;
          updated_at: string | null;
        };
        Insert: {
          created_at?: string | null;
          document_name?: string | null;
          document_type: string;
          document_url: string;
          expires_at?: string | null;
          id?: string;
          provider_id: string;
          review_notes?: string | null;
          reviewed_at?: string | null;
          reviewed_by?: string | null;
          service_id?: string | null;
          status?: Database["public"]["Enums"]["verification_status"] | null;
          updated_at?: string | null;
        };
        Update: {
          created_at?: string | null;
          document_name?: string | null;
          document_type?: string;
          document_url?: string;
          expires_at?: string | null;
          id?: string;
          provider_id?: string;
          review_notes?: string | null;
          reviewed_at?: string | null;
          reviewed_by?: string | null;
          service_id?: string | null;
          status?: Database["public"]["Enums"]["verification_status"] | null;
          updated_at?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "provider_verification_documents_provider_id_fkey";
            columns: ["provider_id"];
            isOneToOne: false;
            referencedRelation: "provider_capacity_status";
            referencedColumns: ["provider_id"];
          },
          {
            foreignKeyName: "provider_verification_documents_provider_id_fkey";
            columns: ["provider_id"];
            isOneToOne: false;
            referencedRelation: "service_providers";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "provider_verification_documents_reviewed_by_fkey";
            columns: ["reviewed_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "provider_verification_documents_reviewed_by_fkey";
            columns: ["reviewed_by"];
            isOneToOne: false;
            referencedRelation: "profiles_public";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "provider_verification_documents_service_id_fkey";
            columns: ["service_id"];
            isOneToOne: false;
            referencedRelation: "services";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "provider_verification_documents_service_id_fkey";
            columns: ["service_id"];
            isOneToOne: false;
            referencedRelation: "services_with_categories";
            referencedColumns: ["id"];
          },
        ];
      };
      provider_wallet_ledger: {
        Row: {
          amount: number;
          balance_after: number;
          created_at: string;
          entry_type: string;
          id: string;
          note: string | null;
          payment_id: string | null;
          payout_id: string | null;
          provider_id: string;
        };
        Insert: {
          amount: number;
          balance_after: number;
          created_at?: string;
          entry_type: string;
          id?: string;
          note?: string | null;
          payment_id?: string | null;
          payout_id?: string | null;
          provider_id: string;
        };
        Update: {
          amount?: number;
          balance_after?: number;
          created_at?: string;
          entry_type?: string;
          id?: string;
          note?: string | null;
          payment_id?: string | null;
          payout_id?: string | null;
          provider_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "provider_wallet_ledger_payment_id_fkey";
            columns: ["payment_id"];
            isOneToOne: false;
            referencedRelation: "booking_payments";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "provider_wallet_ledger_payment_id_fkey";
            columns: ["payment_id"];
            isOneToOne: false;
            referencedRelation: "commission_payment_audit";
            referencedColumns: ["payment_id"];
          },
          {
            foreignKeyName: "provider_wallet_ledger_payout_id_fkey";
            columns: ["payout_id"];
            isOneToOne: false;
            referencedRelation: "provider_payouts";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "provider_wallet_ledger_provider_id_fkey";
            columns: ["provider_id"];
            isOneToOne: false;
            referencedRelation: "provider_capacity_status";
            referencedColumns: ["provider_id"];
          },
          {
            foreignKeyName: "provider_wallet_ledger_provider_id_fkey";
            columns: ["provider_id"];
            isOneToOne: false;
            referencedRelation: "service_providers";
            referencedColumns: ["id"];
          },
        ];
      };
      rental_applications: {
        Row: {
          applicant_id: string;
          created_at: string;
          decided_at: string | null;
          email: string | null;
          employer: string | null;
          full_name: string;
          household_size: number | null;
          id: string;
          landlord_id: string;
          landlord_notes: string | null;
          lease_months: number | null;
          listing_id: string;
          message: string | null;
          monthly_income: number | null;
          move_in_date: string | null;
          occupation: string | null;
          phone: string;
          status: string;
          updated_at: string;
        };
        Insert: {
          email?: string | null;
          employer?: string | null;
          full_name: string;
          household_size?: number | null;
          lease_months?: number | null;
          listing_id: string;
          message?: string | null;
          monthly_income?: number | null;
          move_in_date?: string | null;
          occupation?: string | null;
          phone: string;
        };
        Update: {
          landlord_notes?: string | null;
          status?: string;
        };
        Relationships: [
          {
            foreignKeyName: "rental_applications_applicant_id_fkey";
            columns: ["applicant_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "rental_applications_landlord_id_fkey";
            columns: ["landlord_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "rental_applications_listing_id_fkey";
            columns: ["listing_id"];
            isOneToOne: false;
            referencedRelation: "listings";
            referencedColumns: ["id"];
          },
        ];
      };
      review_helpful_votes: {
        Row: {
          created_at: string | null;
          id: string;
          is_helpful: boolean;
          review_id: string;
          user_id: string;
        };
        Insert: {
          created_at?: string | null;
          id?: string;
          is_helpful: boolean;
          review_id: string;
          user_id: string;
        };
        Update: {
          created_at?: string | null;
          id?: string;
          is_helpful?: boolean;
          review_id?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "review_helpful_votes_review_id_fkey";
            columns: ["review_id"];
            isOneToOne: false;
            referencedRelation: "reviews";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "review_helpful_votes_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "review_helpful_votes_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: false;
            referencedRelation: "profiles_public";
            referencedColumns: ["id"];
          },
        ];
      };
      review_report_submissions: {
        Row: {
          id: string;
          report_id: string;
          reporter_id: string | null;
          reason: string;
          reported_at: string;
        };
        Insert: {
          id?: string;
          report_id: string;
          reporter_id?: string | null;
          reason: string;
          reported_at?: string;
        };
        Update: {
          id?: string;
          report_id?: string;
          reporter_id?: string | null;
          reason?: string;
          reported_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "review_report_submissions_report_id_fkey";
            columns: ["report_id"];
            isOneToOne: false;
            referencedRelation: "review_reports";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "review_report_submissions_reporter_id_fkey";
            columns: ["reporter_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      review_reports: {
        Row: {
          restored_at: string | null;
          restored_by: string | null;
          restore_reason: string | null;
          reviewed_evidence: Json | null;
          warning_target: string | null;
          id: string;
          review_id: string;
          reporter_id: string | null;
          reason: string;
          status: string;
          reported_at: string;
          decided_at: string | null;
          decided_by: string | null;
          decision_reason: string | null;
        };
        Insert: {
          restored_at?: string | null;
          restored_by?: string | null;
          restore_reason?: string | null;
          reviewed_evidence?: Json | null;
          warning_target?: string | null;
          id?: string;
          review_id: string;
          reporter_id?: string | null;
          reason: string;
          status?: string;
          reported_at?: string;
          decided_at?: string | null;
          decided_by?: string | null;
          decision_reason?: string | null;
        };
        Update: {
          restored_at?: string | null;
          restored_by?: string | null;
          restore_reason?: string | null;
          reviewed_evidence?: Json | null;
          warning_target?: string | null;
          id?: string;
          review_id?: string;
          reporter_id?: string | null;
          reason?: string;
          status?: string;
          reported_at?: string;
          decided_at?: string | null;
          decided_by?: string | null;
          decision_reason?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "review_reports_restored_by_fkey";
            columns: ["restored_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "review_reports_decided_by_fkey";
            columns: ["decided_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "review_reports_decided_by_fkey";
            columns: ["decided_by"];
            isOneToOne: false;
            referencedRelation: "profiles_public";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "review_reports_reporter_id_fkey";
            columns: ["reporter_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "review_reports_reporter_id_fkey";
            columns: ["reporter_id"];
            isOneToOne: false;
            referencedRelation: "profiles_public";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "review_reports_review_id_fkey";
            columns: ["review_id"];
            isOneToOne: false;
            referencedRelation: "reviews";
            referencedColumns: ["id"];
          },
        ];
      };
      reviews: {
        Row: {
          booking_id: string;
          communication_rating:
            | Database["public"]["Enums"]["review_rating"]
            | null;
          created_at: string | null;
          flag_reason: string | null;
          id: string;
          is_flagged: boolean | null;
          is_hidden: boolean | null;
          is_verified_booking: boolean | null;
          professionalism_rating:
            | Database["public"]["Enums"]["review_rating"]
            | null;
          provider_id: string;
          provider_responded_at: string | null;
          provider_response: string | null;
          quality_rating: Database["public"]["Enums"]["review_rating"] | null;
          rating: Database["public"]["Enums"]["review_rating"];
          review_photos: Json | null;
          review_text: string | null;
          reviewer_id: string;
          service_id: string;
          timeliness_rating:
            | Database["public"]["Enums"]["review_rating"]
            | null;
          title: string | null;
          updated_at: string | null;
          value_rating: Database["public"]["Enums"]["review_rating"] | null;
        };
        Insert: {
          booking_id: string;
          communication_rating?:
            | Database["public"]["Enums"]["review_rating"]
            | null;
          created_at?: string | null;
          flag_reason?: string | null;
          id?: string;
          is_flagged?: boolean | null;
          is_hidden?: boolean | null;
          is_verified_booking?: boolean | null;
          professionalism_rating?:
            | Database["public"]["Enums"]["review_rating"]
            | null;
          provider_id: string;
          provider_responded_at?: string | null;
          provider_response?: string | null;
          quality_rating?: Database["public"]["Enums"]["review_rating"] | null;
          rating: Database["public"]["Enums"]["review_rating"];
          review_photos?: Json | null;
          review_text?: string | null;
          reviewer_id: string;
          service_id: string;
          timeliness_rating?:
            | Database["public"]["Enums"]["review_rating"]
            | null;
          title?: string | null;
          updated_at?: string | null;
          value_rating?: Database["public"]["Enums"]["review_rating"] | null;
        };
        Update: {
          booking_id?: string;
          communication_rating?:
            | Database["public"]["Enums"]["review_rating"]
            | null;
          created_at?: string | null;
          flag_reason?: string | null;
          id?: string;
          is_flagged?: boolean | null;
          is_hidden?: boolean | null;
          is_verified_booking?: boolean | null;
          professionalism_rating?:
            | Database["public"]["Enums"]["review_rating"]
            | null;
          provider_id?: string;
          provider_responded_at?: string | null;
          provider_response?: string | null;
          quality_rating?: Database["public"]["Enums"]["review_rating"] | null;
          rating?: Database["public"]["Enums"]["review_rating"];
          review_photos?: Json | null;
          review_text?: string | null;
          reviewer_id?: string;
          service_id?: string;
          timeliness_rating?:
            | Database["public"]["Enums"]["review_rating"]
            | null;
          title?: string | null;
          updated_at?: string | null;
          value_rating?: Database["public"]["Enums"]["review_rating"] | null;
        };
        Relationships: [
          {
            foreignKeyName: "reviews_booking_id_fkey";
            columns: ["booking_id"];
            isOneToOne: true;
            referencedRelation: "booking_full_details";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "reviews_booking_id_fkey";
            columns: ["booking_id"];
            isOneToOne: true;
            referencedRelation: "bookings";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "reviews_booking_id_fkey";
            columns: ["booking_id"];
            isOneToOne: true;
            referencedRelation: "bookings_with_legacy_busy";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "reviews_provider_id_fkey";
            columns: ["provider_id"];
            isOneToOne: false;
            referencedRelation: "provider_capacity_status";
            referencedColumns: ["provider_id"];
          },
          {
            foreignKeyName: "reviews_provider_id_fkey";
            columns: ["provider_id"];
            isOneToOne: false;
            referencedRelation: "service_providers";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "reviews_reviewer_id_fkey";
            columns: ["reviewer_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "reviews_reviewer_id_fkey";
            columns: ["reviewer_id"];
            isOneToOne: false;
            referencedRelation: "profiles_public";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "reviews_service_id_fkey";
            columns: ["service_id"];
            isOneToOne: false;
            referencedRelation: "services";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "reviews_service_id_fkey";
            columns: ["service_id"];
            isOneToOne: false;
            referencedRelation: "services_with_categories";
            referencedColumns: ["id"];
          },
        ];
      };
      saved_listings: {
        Row: {
          created_at: string | null;
          id: string;
          listing_id: string;
          notes: string | null;
          user_id: string;
        };
        Insert: {
          created_at?: string | null;
          id?: string;
          listing_id: string;
          notes?: string | null;
          user_id: string;
        };
        Update: {
          created_at?: string | null;
          id?: string;
          listing_id?: string;
          notes?: string | null;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "saved_listings_listing_id_fkey";
            columns: ["listing_id"];
            isOneToOne: false;
            referencedRelation: "listings";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "saved_listings_listing_id_fkey";
            columns: ["listing_id"];
            isOneToOne: false;
            referencedRelation: "listings_public";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "saved_listings_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "saved_listings_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: false;
            referencedRelation: "profiles_public";
            referencedColumns: ["id"];
          },
        ];
      };
      saved_providers: {
        Row: {
          created_at: string | null;
          id: string;
          notes: string | null;
          provider_id: string;
          user_id: string;
        };
        Insert: {
          created_at?: string | null;
          id?: string;
          notes?: string | null;
          provider_id: string;
          user_id: string;
        };
        Update: {
          created_at?: string | null;
          id?: string;
          notes?: string | null;
          provider_id?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "saved_providers_provider_id_fkey";
            columns: ["provider_id"];
            isOneToOne: false;
            referencedRelation: "provider_capacity_status";
            referencedColumns: ["provider_id"];
          },
          {
            foreignKeyName: "saved_providers_provider_id_fkey";
            columns: ["provider_id"];
            isOneToOne: false;
            referencedRelation: "service_providers";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "saved_providers_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "saved_providers_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: false;
            referencedRelation: "profiles_public";
            referencedColumns: ["id"];
          },
        ];
      };
      search_alerts: {
        Row: {
          areas: string[] | null;
          available_now: boolean | null;
          has_tour: boolean;
          search_query: string | null;
          browse_filters: Json | null;
          bedrooms_max: number | null;
          bedrooms_min: number | null;
          city: string | null;
          created_at: string | null;
          email: string | null;
          frequency: string | null;
          id: string;
          intent: string;
          is_active: boolean | null;
          email_confirmed_at: string | null;
          sms_confirmed_at: string | null;
          last_notified_at: string | null;
          last_sms_notified_at: string | null;
          last_email_sent_at: string | null;
          last_sms_sent_at: string | null;
          last_sent_at: string | null;
          email_delivery_needs_review: boolean;
          sms_delivery_needs_review: boolean;
          matches_count: number | null;
          name: string | null;
          notify_email: boolean | null;
          notify_sms: boolean | null;
          phone: string | null;
          price_max: number | null;
          price_min: number | null;
          property_types: string[] | null;
          source: string | null;
          source_listing_id: string | null;
          updated_at: string | null;
          user_id: string | null;
          verification_token: string | null;
          verified_at: string | null;
          verified_only: boolean | null;
        };
        Insert: {
          areas?: string[] | null;
          available_now?: boolean | null;
          has_tour?: boolean;
          search_query?: string | null;
          browse_filters?: Json | null;
          bedrooms_max?: number | null;
          bedrooms_min?: number | null;
          city?: string | null;
          created_at?: string | null;
          email?: string | null;
          frequency?: string | null;
          id?: string;
          intent?: string;
          is_active?: boolean | null;
          email_confirmed_at?: string | null;
          sms_confirmed_at?: string | null;
          last_notified_at?: string | null;
          last_sms_notified_at?: string | null;
          last_email_sent_at?: string | null;
          last_sms_sent_at?: string | null;
          last_sent_at?: string | null;
          email_delivery_needs_review?: boolean;
          sms_delivery_needs_review?: boolean;
          matches_count?: number | null;
          name?: string | null;
          notify_email?: boolean | null;
          notify_sms?: boolean | null;
          phone?: string | null;
          price_max?: number | null;
          price_min?: number | null;
          property_types?: string[] | null;
          source?: string | null;
          source_listing_id?: string | null;
          updated_at?: string | null;
          user_id?: string | null;
          verification_token?: string | null;
          verified_at?: string | null;
          verified_only?: boolean | null;
        };
        Update: {
          areas?: string[] | null;
          available_now?: boolean | null;
          has_tour?: boolean;
          search_query?: string | null;
          browse_filters?: Json | null;
          bedrooms_max?: number | null;
          bedrooms_min?: number | null;
          city?: string | null;
          created_at?: string | null;
          email?: string | null;
          frequency?: string | null;
          id?: string;
          intent?: string;
          is_active?: boolean | null;
          email_confirmed_at?: string | null;
          sms_confirmed_at?: string | null;
          last_notified_at?: string | null;
          last_sms_notified_at?: string | null;
          last_email_sent_at?: string | null;
          last_sms_sent_at?: string | null;
          last_sent_at?: string | null;
          email_delivery_needs_review?: boolean;
          sms_delivery_needs_review?: boolean;
          matches_count?: number | null;
          name?: string | null;
          notify_email?: boolean | null;
          notify_sms?: boolean | null;
          phone?: string | null;
          price_max?: number | null;
          price_min?: number | null;
          property_types?: string[] | null;
          source?: string | null;
          source_listing_id?: string | null;
          updated_at?: string | null;
          user_id?: string | null;
          verification_token?: string | null;
          verified_at?: string | null;
          verified_only?: boolean | null;
        };
        Relationships: [
          {
            foreignKeyName: "search_alerts_source_listing_id_fkey";
            columns: ["source_listing_id"];
            isOneToOne: false;
            referencedRelation: "listings";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "search_alerts_source_listing_id_fkey";
            columns: ["source_listing_id"];
            isOneToOne: false;
            referencedRelation: "listings_public";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "search_alerts_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "search_alerts_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: false;
            referencedRelation: "profiles_public";
            referencedColumns: ["id"];
          },
        ];
      };
      search_queries: {
        Row: {
          category_context: string | null;
          clicked_provider_id: string | null;
          created_at: string;
          id: string;
          query: string;
          results_count: number;
          user_id: string | null;
        };
        Insert: {
          category_context?: string | null;
          clicked_provider_id?: string | null;
          created_at?: string;
          id?: string;
          query: string;
          results_count?: number;
          user_id?: string | null;
        };
        Update: {
          category_context?: string | null;
          clicked_provider_id?: string | null;
          created_at?: string;
          id?: string;
          query?: string;
          results_count?: number;
          user_id?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "search_queries_clicked_provider_id_fkey";
            columns: ["clicked_provider_id"];
            isOneToOne: false;
            referencedRelation: "provider_capacity_status";
            referencedColumns: ["provider_id"];
          },
          {
            foreignKeyName: "search_queries_clicked_provider_id_fkey";
            columns: ["clicked_provider_id"];
            isOneToOne: false;
            referencedRelation: "service_providers";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "search_queries_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "search_queries_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: false;
            referencedRelation: "profiles_public";
            referencedColumns: ["id"];
          },
        ];
      };
      service_capabilities: {
        Row: {
          allows_remote_service: boolean | null;
          created_at: string | null;
          emergency_response_sla_minutes: number | null;
          is_immutable: boolean | null;
          is_recurring_capable: boolean | null;
          materials_provided_by_customer: boolean | null;
          materials_provided_by_provider: boolean | null;
          min_booking_notice_hours: number | null;
          requires_site_visit_default: boolean | null;
          service_id: string;
          supports_emergency: boolean | null;
          supports_multi_location: boolean | null;
          travel_fee_applies: boolean | null;
          updated_at: string | null;
        };
        Insert: {
          allows_remote_service?: boolean | null;
          created_at?: string | null;
          emergency_response_sla_minutes?: number | null;
          is_immutable?: boolean | null;
          is_recurring_capable?: boolean | null;
          materials_provided_by_customer?: boolean | null;
          materials_provided_by_provider?: boolean | null;
          min_booking_notice_hours?: number | null;
          requires_site_visit_default?: boolean | null;
          service_id: string;
          supports_emergency?: boolean | null;
          supports_multi_location?: boolean | null;
          travel_fee_applies?: boolean | null;
          updated_at?: string | null;
        };
        Update: {
          allows_remote_service?: boolean | null;
          created_at?: string | null;
          emergency_response_sla_minutes?: number | null;
          is_immutable?: boolean | null;
          is_recurring_capable?: boolean | null;
          materials_provided_by_customer?: boolean | null;
          materials_provided_by_provider?: boolean | null;
          min_booking_notice_hours?: number | null;
          requires_site_visit_default?: boolean | null;
          service_id?: string;
          supports_emergency?: boolean | null;
          supports_multi_location?: boolean | null;
          travel_fee_applies?: boolean | null;
          updated_at?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "service_capabilities_service_id_fkey";
            columns: ["service_id"];
            isOneToOne: true;
            referencedRelation: "services";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "service_capabilities_service_id_fkey";
            columns: ["service_id"];
            isOneToOne: true;
            referencedRelation: "services_with_categories";
            referencedColumns: ["id"];
          },
        ];
      };
      service_categories: {
        Row: {
          created_at: string | null;
          description: string | null;
          display_order: number;
          icon: string | null;
          id: string;
          is_active: boolean | null;
          is_primary: boolean | null;
          meta_description: string | null;
          meta_title: string | null;
          name: string;
          slug: string;
          updated_at: string | null;
        };
        Insert: {
          created_at?: string | null;
          description?: string | null;
          display_order: number;
          icon?: string | null;
          id?: string;
          is_active?: boolean | null;
          is_primary?: boolean | null;
          meta_description?: string | null;
          meta_title?: string | null;
          name: string;
          slug: string;
          updated_at?: string | null;
        };
        Update: {
          created_at?: string | null;
          description?: string | null;
          display_order?: number;
          icon?: string | null;
          id?: string;
          is_active?: boolean | null;
          is_primary?: boolean | null;
          meta_description?: string | null;
          meta_title?: string | null;
          name?: string;
          slug?: string;
          updated_at?: string | null;
        };
        Relationships: [];
      };
      service_pricing: {
        Row: {
          base_amount: number | null;
          created_at: string | null;
          currency: string | null;
          description: string | null;
          id: string;
          is_active: boolean | null;
          pricing_display_type: Database["public"]["Enums"]["pricing_type"];
          service_id: string;
          unit: string | null;
          updated_at: string | null;
        };
        Insert: {
          base_amount?: number | null;
          created_at?: string | null;
          currency?: string | null;
          description?: string | null;
          id?: string;
          is_active?: boolean | null;
          pricing_display_type: Database["public"]["Enums"]["pricing_type"];
          service_id: string;
          unit?: string | null;
          updated_at?: string | null;
        };
        Update: {
          base_amount?: number | null;
          created_at?: string | null;
          currency?: string | null;
          description?: string | null;
          id?: string;
          is_active?: boolean | null;
          pricing_display_type?: Database["public"]["Enums"]["pricing_type"];
          service_id?: string;
          unit?: string | null;
          updated_at?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "service_pricing_service_id_fkey";
            columns: ["service_id"];
            isOneToOne: false;
            referencedRelation: "services";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "service_pricing_service_id_fkey";
            columns: ["service_id"];
            isOneToOne: false;
            referencedRelation: "services_with_categories";
            referencedColumns: ["id"];
          },
        ];
      };
      service_pricing_components: {
        Row: {
          amount: number;
          component_type: Database["public"]["Enums"]["pricing_component_type"];
          created_at: string | null;
          description: string;
          display_order: number;
          id: string;
          service_id: string;
          unit: string | null;
        };
        Insert: {
          amount: number;
          component_type: Database["public"]["Enums"]["pricing_component_type"];
          created_at?: string | null;
          description: string;
          display_order: number;
          id?: string;
          service_id: string;
          unit?: string | null;
        };
        Update: {
          amount?: number;
          component_type?: Database["public"]["Enums"]["pricing_component_type"];
          created_at?: string | null;
          description?: string;
          display_order?: number;
          id?: string;
          service_id?: string;
          unit?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "service_pricing_components_service_id_fkey";
            columns: ["service_id"];
            isOneToOne: false;
            referencedRelation: "services";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "service_pricing_components_service_id_fkey";
            columns: ["service_id"];
            isOneToOne: false;
            referencedRelation: "services_with_categories";
            referencedColumns: ["id"];
          },
        ];
      };
      service_providers: {
        Row: {
          acceptance_rate: number | null;
          account_status: string | null;
          account_status_changed_at: string | null;
          average_rating: number | null;
          bio: string | null;
          business_name: string;
          business_photos: Json | null;
          business_type: string | null;
          capacity_mode: string | null;
          cover_photo_url: string | null;
          created_at: string | null;
          email: string | null;
          emergency_available: boolean | null;
          emergency_capacity_reserved: number | null;
          emergency_hard_ceiling: number | null;
          emergency_surcharge_amount: number | null;
          emergency_surcharge_type: string | null;
          headline: string | null;
          id: string;
          instant_booking: boolean | null;
          is_active: boolean | null;
          is_verified: boolean | null;
          languages: string[] | null;
          last_active_at: string | null;
          max_concurrent_bookings: number;
          max_simultaneous_emergencies: number | null;
          min_price: number | null;
          phone: string | null;
          portfolio_images: string[] | null;
          primary_location: string | null;
          profile_photo_url: string | null;
          provider_type: string | null;
          registration_number: string | null;
          response_time: string | null;
          response_time_minutes: number | null;
          search_vector: unknown;
          service_radius_km: number | null;
          social_links: Json | null;
          tagline: string | null;
          tax_id: string | null;
          team_size: number | null;
          total_earnings: number;
          total_jobs_completed: number | null;
          total_reviews: number | null;
          updated_at: string | null;
          user_id: string;
          verification_badge: string | null;
          wallet_balance: number;
          whatsapp: string | null;
          years_experience: string | null;
          years_in_business: number | null;
        };
        Insert: {
          acceptance_rate?: number | null;
          account_status?: string | null;
          account_status_changed_at?: string | null;
          average_rating?: number | null;
          bio?: string | null;
          business_name: string;
          business_photos?: Json | null;
          business_type?: string | null;
          capacity_mode?: string | null;
          cover_photo_url?: string | null;
          created_at?: string | null;
          email?: string | null;
          emergency_available?: boolean | null;
          emergency_capacity_reserved?: number | null;
          emergency_hard_ceiling?: number | null;
          emergency_surcharge_amount?: number | null;
          emergency_surcharge_type?: string | null;
          headline?: string | null;
          id?: string;
          instant_booking?: boolean | null;
          is_active?: boolean | null;
          is_verified?: boolean | null;
          languages?: string[] | null;
          last_active_at?: string | null;
          max_concurrent_bookings?: number;
          max_simultaneous_emergencies?: number | null;
          min_price?: number | null;
          phone?: string | null;
          portfolio_images?: string[] | null;
          primary_location?: string | null;
          profile_photo_url?: string | null;
          provider_type?: string | null;
          registration_number?: string | null;
          response_time?: string | null;
          response_time_minutes?: number | null;
          search_vector?: unknown;
          service_radius_km?: number | null;
          social_links?: Json | null;
          tagline?: string | null;
          tax_id?: string | null;
          team_size?: number | null;
          total_earnings?: number;
          total_jobs_completed?: number | null;
          total_reviews?: number | null;
          updated_at?: string | null;
          user_id: string;
          verification_badge?: string | null;
          wallet_balance?: number;
          whatsapp?: string | null;
          years_experience?: string | null;
          years_in_business?: number | null;
        };
        Update: {
          acceptance_rate?: number | null;
          account_status?: string | null;
          account_status_changed_at?: string | null;
          average_rating?: number | null;
          bio?: string | null;
          business_name?: string;
          business_photos?: Json | null;
          business_type?: string | null;
          capacity_mode?: string | null;
          cover_photo_url?: string | null;
          created_at?: string | null;
          email?: string | null;
          emergency_available?: boolean | null;
          emergency_capacity_reserved?: number | null;
          emergency_hard_ceiling?: number | null;
          emergency_surcharge_amount?: number | null;
          emergency_surcharge_type?: string | null;
          headline?: string | null;
          id?: string;
          instant_booking?: boolean | null;
          is_active?: boolean | null;
          is_verified?: boolean | null;
          languages?: string[] | null;
          last_active_at?: string | null;
          max_concurrent_bookings?: number;
          max_simultaneous_emergencies?: number | null;
          min_price?: number | null;
          phone?: string | null;
          portfolio_images?: string[] | null;
          primary_location?: string | null;
          profile_photo_url?: string | null;
          provider_type?: string | null;
          registration_number?: string | null;
          response_time?: string | null;
          response_time_minutes?: number | null;
          search_vector?: unknown;
          service_radius_km?: number | null;
          social_links?: Json | null;
          tagline?: string | null;
          tax_id?: string | null;
          team_size?: number | null;
          total_earnings?: number;
          total_jobs_completed?: number | null;
          total_reviews?: number | null;
          updated_at?: string | null;
          user_id?: string;
          verification_badge?: string | null;
          wallet_balance?: number;
          whatsapp?: string | null;
          years_experience?: string | null;
          years_in_business?: number | null;
        };
        Relationships: [
          {
            foreignKeyName: "service_providers_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: true;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "service_providers_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: true;
            referencedRelation: "profiles_public";
            referencedColumns: ["id"];
          },
        ];
      };
      service_subcategories: {
        Row: {
          category_id: string | null;
          created_at: string | null;
          description: string | null;
          display_order: number;
          id: string;
          is_active: boolean | null;
          name: string;
          slug: string;
          updated_at: string | null;
        };
        Insert: {
          category_id?: string | null;
          created_at?: string | null;
          description?: string | null;
          display_order?: number;
          id?: string;
          is_active?: boolean | null;
          name: string;
          slug: string;
          updated_at?: string | null;
        };
        Update: {
          category_id?: string | null;
          created_at?: string | null;
          description?: string | null;
          display_order?: number;
          id?: string;
          is_active?: boolean | null;
          name?: string;
          slug?: string;
          updated_at?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "service_subcategories_category_id_fkey";
            columns: ["category_id"];
            isOneToOne: false;
            referencedRelation: "service_categories";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "service_subcategories_category_id_fkey";
            columns: ["category_id"];
            isOneToOne: false;
            referencedRelation: "services_with_categories";
            referencedColumns: ["category_id"];
          },
        ];
      };
      service_types: {
        Row: {
          booking_flow: Database["public"]["Enums"]["booking_flow_type"];
          code: string;
          created_at: string | null;
          description: string | null;
          id: string;
          name: string;
          requires_quote: boolean | null;
          risk_level: number | null;
          trust_level: number | null;
          updated_at: string | null;
        };
        Insert: {
          booking_flow: Database["public"]["Enums"]["booking_flow_type"];
          code: string;
          created_at?: string | null;
          description?: string | null;
          id?: string;
          name: string;
          requires_quote?: boolean | null;
          risk_level?: number | null;
          trust_level?: number | null;
          updated_at?: string | null;
        };
        Update: {
          booking_flow?: Database["public"]["Enums"]["booking_flow_type"];
          code?: string;
          created_at?: string | null;
          description?: string | null;
          id?: string;
          name?: string;
          requires_quote?: boolean | null;
          risk_level?: number | null;
          trust_level?: number | null;
          updated_at?: string | null;
        };
        Relationships: [];
      };
      service_verification_requirements: {
        Row: {
          auto_approve_conditions: Json | null;
          background_check_required: boolean | null;
          certification_description: string | null;
          certification_required: boolean | null;
          created_at: string | null;
          insurance_required: boolean | null;
          min_experience_years: number | null;
          min_verification_level: Database["public"]["Enums"]["verification_level"];
          reference_count_required: number | null;
          review_sla_hours: number | null;
          service_id: string;
          updated_at: string | null;
        };
        Insert: {
          auto_approve_conditions?: Json | null;
          background_check_required?: boolean | null;
          certification_description?: string | null;
          certification_required?: boolean | null;
          created_at?: string | null;
          insurance_required?: boolean | null;
          min_experience_years?: number | null;
          min_verification_level: Database["public"]["Enums"]["verification_level"];
          reference_count_required?: number | null;
          review_sla_hours?: number | null;
          service_id: string;
          updated_at?: string | null;
        };
        Update: {
          auto_approve_conditions?: Json | null;
          background_check_required?: boolean | null;
          certification_description?: string | null;
          certification_required?: boolean | null;
          created_at?: string | null;
          insurance_required?: boolean | null;
          min_experience_years?: number | null;
          min_verification_level?: Database["public"]["Enums"]["verification_level"];
          reference_count_required?: number | null;
          review_sla_hours?: number | null;
          service_id?: string;
          updated_at?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "service_verification_requirements_service_id_fkey";
            columns: ["service_id"];
            isOneToOne: true;
            referencedRelation: "services";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "service_verification_requirements_service_id_fkey";
            columns: ["service_id"];
            isOneToOne: true;
            referencedRelation: "services_with_categories";
            referencedColumns: ["id"];
          },
        ];
      };
      services: {
        Row: {
          category_id: string;
          created_at: string | null;
          description: string | null;
          id: string;
          is_active: boolean | null;
          keywords: string[];
          meta_description: string | null;
          meta_title: string | null;
          name: string;
          requires_site_visit: boolean | null;
          service_type_id: string;
          short_description: string | null;
          slug: string;
          subcategory_id: string | null;
          updated_at: string | null;
        };
        Insert: {
          category_id: string;
          created_at?: string | null;
          description?: string | null;
          id?: string;
          is_active?: boolean | null;
          keywords?: string[];
          meta_description?: string | null;
          meta_title?: string | null;
          name: string;
          requires_site_visit?: boolean | null;
          service_type_id: string;
          short_description?: string | null;
          slug: string;
          subcategory_id?: string | null;
          updated_at?: string | null;
        };
        Update: {
          category_id?: string;
          created_at?: string | null;
          description?: string | null;
          id?: string;
          is_active?: boolean | null;
          keywords?: string[];
          meta_description?: string | null;
          meta_title?: string | null;
          name?: string;
          requires_site_visit?: boolean | null;
          service_type_id?: string;
          short_description?: string | null;
          slug?: string;
          subcategory_id?: string | null;
          updated_at?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "services_category_id_fkey";
            columns: ["category_id"];
            isOneToOne: false;
            referencedRelation: "service_categories";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "services_category_id_fkey";
            columns: ["category_id"];
            isOneToOne: false;
            referencedRelation: "services_with_categories";
            referencedColumns: ["category_id"];
          },
          {
            foreignKeyName: "services_service_type_id_fkey";
            columns: ["service_type_id"];
            isOneToOne: false;
            referencedRelation: "service_types";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "services_subcategory_id_fkey";
            columns: ["subcategory_id"];
            isOneToOne: false;
            referencedRelation: "service_subcategories";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "services_subcategory_id_fkey";
            columns: ["subcategory_id"];
            isOneToOne: false;
            referencedRelation: "services_with_categories";
            referencedColumns: ["subcategory_id"];
          },
        ];
      };
      shopping_list_items: {
        Row: {
          actual_brand: string | null;
          booking_id: string;
          brand_preference: string | null;
          created_at: string | null;
          customer_notes: string | null;
          id: string;
          item_delivered: string | null;
          item_requested: string;
          max_price: number | null;
          quantity_delivered: number | null;
          quantity_requested: number;
          receipt_line_item_url: string | null;
          total_price_paid: number | null;
          unit: string;
          unit_price_paid: number | null;
          updated_at: string | null;
          verified_by_customer: boolean | null;
        };
        Insert: {
          actual_brand?: string | null;
          booking_id: string;
          brand_preference?: string | null;
          created_at?: string | null;
          customer_notes?: string | null;
          id?: string;
          item_delivered?: string | null;
          item_requested: string;
          max_price?: number | null;
          quantity_delivered?: number | null;
          quantity_requested: number;
          receipt_line_item_url?: string | null;
          total_price_paid?: number | null;
          unit: string;
          unit_price_paid?: number | null;
          updated_at?: string | null;
          verified_by_customer?: boolean | null;
        };
        Update: {
          actual_brand?: string | null;
          booking_id?: string;
          brand_preference?: string | null;
          created_at?: string | null;
          customer_notes?: string | null;
          id?: string;
          item_delivered?: string | null;
          item_requested?: string;
          max_price?: number | null;
          quantity_delivered?: number | null;
          quantity_requested?: number;
          receipt_line_item_url?: string | null;
          total_price_paid?: number | null;
          unit?: string;
          unit_price_paid?: number | null;
          updated_at?: string | null;
          verified_by_customer?: boolean | null;
        };
        Relationships: [
          {
            foreignKeyName: "shopping_list_items_booking_id_fkey";
            columns: ["booking_id"];
            isOneToOne: false;
            referencedRelation: "booking_full_details";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "shopping_list_items_booking_id_fkey";
            columns: ["booking_id"];
            isOneToOne: false;
            referencedRelation: "bookings";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "shopping_list_items_booking_id_fkey";
            columns: ["booking_id"];
            isOneToOne: false;
            referencedRelation: "bookings_with_legacy_busy";
            referencedColumns: ["id"];
          },
        ];
      };
      shopping_receipts: {
        Row: {
          booking_id: string;
          id: string;
          receipt_number: string | null;
          receipt_photo_url: string;
          store_name: string | null;
          total_amount: number;
          uploaded_at: string | null;
          verification_notes: string | null;
          verified: boolean | null;
        };
        Insert: {
          booking_id: string;
          id?: string;
          receipt_number?: string | null;
          receipt_photo_url: string;
          store_name?: string | null;
          total_amount: number;
          uploaded_at?: string | null;
          verification_notes?: string | null;
          verified?: boolean | null;
        };
        Update: {
          booking_id?: string;
          id?: string;
          receipt_number?: string | null;
          receipt_photo_url?: string;
          store_name?: string | null;
          total_amount?: number;
          uploaded_at?: string | null;
          verification_notes?: string | null;
          verified?: boolean | null;
        };
        Relationships: [
          {
            foreignKeyName: "shopping_receipts_booking_id_fkey";
            columns: ["booking_id"];
            isOneToOne: false;
            referencedRelation: "booking_full_details";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "shopping_receipts_booking_id_fkey";
            columns: ["booking_id"];
            isOneToOne: false;
            referencedRelation: "bookings";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "shopping_receipts_booking_id_fkey";
            columns: ["booking_id"];
            isOneToOne: false;
            referencedRelation: "bookings_with_legacy_busy";
            referencedColumns: ["id"];
          },
        ];
      };
      social_publication_posts: {
        Row: {
          id: string;
          channel_id: string;
          text: string;
          media_url: string | null;
          scheduled_at: string | null;
          status: string;
          error_code: string | null;
          remote_post_id: string | null;
          created_by: string | null;
          approved_by: string | null;
          approved_at: string | null;
          claim_token: string | null;
          claim_expires_at: string | null;
          last_checked_at: string | null;
          published_at: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          channel_id: string;
          text: string;
          media_url?: string | null;
          scheduled_at?: string | null;
          status?: string;
          error_code?: string | null;
          remote_post_id?: string | null;
          created_by?: string | null;
          approved_by?: string | null;
          approved_at?: string | null;
          claim_token?: string | null;
          claim_expires_at?: string | null;
          last_checked_at?: string | null;
          published_at?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          channel_id?: string;
          text?: string;
          media_url?: string | null;
          scheduled_at?: string | null;
          status?: string;
          error_code?: string | null;
          remote_post_id?: string | null;
          created_by?: string | null;
          approved_by?: string | null;
          approved_at?: string | null;
          claim_token?: string | null;
          claim_expires_at?: string | null;
          last_checked_at?: string | null;
          published_at?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      social_link_clicks: {
        Row: {
          clicked_at: string;
          country: string | null;
          destination_url: string;
          id: string;
          platform: string;
          provider_id: string;
          referrer: string | null;
          session_id: string | null;
          user_agent: string | null;
        };
        Insert: {
          clicked_at?: string;
          country?: string | null;
          destination_url: string;
          id?: string;
          platform: string;
          provider_id: string;
          referrer?: string | null;
          session_id?: string | null;
          user_agent?: string | null;
        };
        Update: {
          clicked_at?: string;
          country?: string | null;
          destination_url?: string;
          id?: string;
          platform?: string;
          provider_id?: string;
          referrer?: string | null;
          session_id?: string | null;
          user_agent?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "social_link_clicks_provider_id_fkey";
            columns: ["provider_id"];
            isOneToOne: false;
            referencedRelation: "provider_capacity_status";
            referencedColumns: ["provider_id"];
          },
          {
            foreignKeyName: "social_link_clicks_provider_id_fkey";
            columns: ["provider_id"];
            isOneToOne: false;
            referencedRelation: "service_providers";
            referencedColumns: ["id"];
          },
        ];
      };
      admin_system_announcements: {
        Row: {
          id: string;
          title: string;
          message: string;
          audience: string;
          status: string;
          created_at: string;
          updated_at: string;
          published_at: string | null;
          archived_at: string | null;
          recipient_count: number | null;
        };
        Insert: {
          id: string;
          title: string;
          message: string;
          audience: string;
          status?: string;
          created_at?: string;
          updated_at?: string;
          published_at?: string | null;
          archived_at?: string | null;
          recipient_count?: number | null;
        };
        Update: Partial<
          Database["public"]["Tables"]["admin_system_announcements"]["Insert"]
        >;
        Relationships: [];
      };
      system_announcements: {
        Row: {
          announcement_type: string | null;
          created_at: string | null;
          ends_at: string | null;
          id: string;
          is_active: boolean | null;
          is_dismissible: boolean | null;
          message: string;
          starts_at: string | null;
          target_audience: string;
          target_user_ids: Json | null;
          title: string;
          updated_at: string | null;
        };
        Insert: {
          announcement_type?: string | null;
          created_at?: string | null;
          ends_at?: string | null;
          id?: string;
          is_active?: boolean | null;
          is_dismissible?: boolean | null;
          message: string;
          starts_at?: string | null;
          target_audience: string;
          target_user_ids?: Json | null;
          title: string;
          updated_at?: string | null;
        };
        Update: {
          announcement_type?: string | null;
          created_at?: string | null;
          ends_at?: string | null;
          id?: string;
          is_active?: boolean | null;
          is_dismissible?: boolean | null;
          message?: string;
          starts_at?: string | null;
          target_audience?: string;
          target_user_ids?: Json | null;
          title?: string;
          updated_at?: string | null;
        };
        Relationships: [];
      };
      system_authority_model: {
        Row: {
          authority: string;
          component: string;
          enforcement: string;
          locked_at: string | null;
          notes: string | null;
        };
        Insert: {
          authority: string;
          component: string;
          enforcement: string;
          locked_at?: string | null;
          notes?: string | null;
        };
        Update: {
          authority?: string;
          component?: string;
          enforcement?: string;
          locked_at?: string | null;
          notes?: string | null;
        };
        Relationships: [];
      };
      system_metrics: {
        Row: {
          dimensions: Json | null;
          id: string;
          metric_name: string;
          metric_unit: string | null;
          metric_value: number;
          recorded_at: string | null;
        };
        Insert: {
          dimensions?: Json | null;
          id?: string;
          metric_name: string;
          metric_unit?: string | null;
          metric_value: number;
          recorded_at?: string | null;
        };
        Update: {
          dimensions?: Json | null;
          id?: string;
          metric_name?: string;
          metric_unit?: string | null;
          metric_value?: number;
          recorded_at?: string | null;
        };
        Relationships: [];
      };
      tenants: {
        Row: {
          blacklist_reason: string | null;
          created_at: string | null;
          created_by: string;
          default_occupants: Json | null;
          email: string | null;
          emergency_contact: Json | null;
          employer: string | null;
          employer_phone: string | null;
          full_name: string;
          id: string;
          id_document_url: string | null;
          id_number: string | null;
          id_type: string | null;
          metadata: Json | null;
          notes: string | null;
          occupation: string | null;
          phone: string;
          phone_secondary: string | null;
          status: string | null;
          updated_at: string | null;
          user_id: string | null;
          verification_level: string | null;
          verified_at: string | null;
        };
        Insert: {
          blacklist_reason?: string | null;
          created_at?: string | null;
          created_by: string;
          default_occupants?: Json | null;
          email?: string | null;
          emergency_contact?: Json | null;
          employer?: string | null;
          employer_phone?: string | null;
          full_name: string;
          id?: string;
          id_document_url?: string | null;
          id_number?: string | null;
          id_type?: string | null;
          metadata?: Json | null;
          notes?: string | null;
          occupation?: string | null;
          phone: string;
          phone_secondary?: string | null;
          status?: string | null;
          updated_at?: string | null;
          user_id?: string | null;
          verification_level?: string | null;
          verified_at?: string | null;
        };
        Update: {
          blacklist_reason?: string | null;
          created_at?: string | null;
          created_by?: string;
          default_occupants?: Json | null;
          email?: string | null;
          emergency_contact?: Json | null;
          employer?: string | null;
          employer_phone?: string | null;
          full_name?: string;
          id?: string;
          id_document_url?: string | null;
          id_number?: string | null;
          id_type?: string | null;
          metadata?: Json | null;
          notes?: string | null;
          occupation?: string | null;
          phone?: string;
          phone_secondary?: string | null;
          status?: string | null;
          updated_at?: string | null;
          user_id?: string | null;
          verification_level?: string | null;
          verified_at?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "tenants_created_by_fkey";
            columns: ["created_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "tenants_created_by_fkey";
            columns: ["created_by"];
            isOneToOne: false;
            referencedRelation: "profiles_public";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "tenants_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "tenants_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: false;
            referencedRelation: "profiles_public";
            referencedColumns: ["id"];
          },
        ];
      };
      units: {
        Row: {
          available_from: string | null;
          balconies: number | null;
          bathroom_features: Json | null;
          bathrooms: number | null;
          bedrooms: number;
          building_id: string | null;
          ceiling_type: string | null;
          climate_control: Json | null;
          cover_photo: string | null;
          created_at: string | null;
          currency: string | null;
          deposit_amount: number | null;
          deposit_months: number | null;
          dining_area: string | null;
          dsq_details: Json | null;
          electricity_info: Json | null;
          facing: string | null;
          floor_level: string | null;
          floor_plan: string | null;
          flooring: string | null;
          furnished_items: Json | null;
          furnishing: string | null;
          has_dsq: boolean | null;
          id: string;
          kitchen_features: Json | null;
          kitchen_type: string | null;
          landlord_id: string;
          last_renovated: number | null;
          listing_status: string | null;
          living_rooms: number | null;
          maximum_lease_months: number | null;
          metadata: Json | null;
          minimum_lease_months: number | null;
          monthly_rent: number;
          natural_light: string | null;
          notice_period_months: number | null;
          other_fees: Json | null;
          overall_condition: string | null;
          parking_fee: number | null;
          pet_deposit: number | null;
          photos: string[] | null;
          position: string | null;
          rent_negotiable: boolean | null;
          security_features: Json | null;
          service_charge: number | null;
          size_sqm: number | null;
          status: string | null;
          storage_features: Json | null;
          store_room: boolean | null;
          unit_number: string;
          unit_type: string;
          updated_at: string | null;
          ventilation: string | null;
          video_tour: string | null;
          water_charge: Json | null;
          wing_block: string | null;
        };
        Insert: {
          available_from?: string | null;
          balconies?: number | null;
          bathroom_features?: Json | null;
          bathrooms?: number | null;
          bedrooms?: number;
          building_id?: string | null;
          ceiling_type?: string | null;
          climate_control?: Json | null;
          cover_photo?: string | null;
          created_at?: string | null;
          currency?: string | null;
          deposit_amount?: number | null;
          deposit_months?: number | null;
          dining_area?: string | null;
          dsq_details?: Json | null;
          electricity_info?: Json | null;
          facing?: string | null;
          floor_level?: string | null;
          floor_plan?: string | null;
          flooring?: string | null;
          furnished_items?: Json | null;
          furnishing?: string | null;
          has_dsq?: boolean | null;
          id?: string;
          kitchen_features?: Json | null;
          kitchen_type?: string | null;
          landlord_id: string;
          last_renovated?: number | null;
          listing_status?: string | null;
          living_rooms?: number | null;
          maximum_lease_months?: number | null;
          metadata?: Json | null;
          minimum_lease_months?: number | null;
          monthly_rent: number;
          natural_light?: string | null;
          notice_period_months?: number | null;
          other_fees?: Json | null;
          overall_condition?: string | null;
          parking_fee?: number | null;
          pet_deposit?: number | null;
          photos?: string[] | null;
          position?: string | null;
          rent_negotiable?: boolean | null;
          security_features?: Json | null;
          service_charge?: number | null;
          size_sqm?: number | null;
          status?: string | null;
          storage_features?: Json | null;
          store_room?: boolean | null;
          unit_number: string;
          unit_type: string;
          updated_at?: string | null;
          ventilation?: string | null;
          video_tour?: string | null;
          water_charge?: Json | null;
          wing_block?: string | null;
        };
        Update: {
          available_from?: string | null;
          balconies?: number | null;
          bathroom_features?: Json | null;
          bathrooms?: number | null;
          bedrooms?: number;
          building_id?: string | null;
          ceiling_type?: string | null;
          climate_control?: Json | null;
          cover_photo?: string | null;
          created_at?: string | null;
          currency?: string | null;
          deposit_amount?: number | null;
          deposit_months?: number | null;
          dining_area?: string | null;
          dsq_details?: Json | null;
          electricity_info?: Json | null;
          facing?: string | null;
          floor_level?: string | null;
          floor_plan?: string | null;
          flooring?: string | null;
          furnished_items?: Json | null;
          furnishing?: string | null;
          has_dsq?: boolean | null;
          id?: string;
          kitchen_features?: Json | null;
          kitchen_type?: string | null;
          landlord_id?: string;
          last_renovated?: number | null;
          listing_status?: string | null;
          living_rooms?: number | null;
          maximum_lease_months?: number | null;
          metadata?: Json | null;
          minimum_lease_months?: number | null;
          monthly_rent?: number;
          natural_light?: string | null;
          notice_period_months?: number | null;
          other_fees?: Json | null;
          overall_condition?: string | null;
          parking_fee?: number | null;
          pet_deposit?: number | null;
          photos?: string[] | null;
          position?: string | null;
          rent_negotiable?: boolean | null;
          security_features?: Json | null;
          service_charge?: number | null;
          size_sqm?: number | null;
          status?: string | null;
          storage_features?: Json | null;
          store_room?: boolean | null;
          unit_number?: string;
          unit_type?: string;
          updated_at?: string | null;
          ventilation?: string | null;
          video_tour?: string | null;
          water_charge?: Json | null;
          wing_block?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "units_building_id_fkey";
            columns: ["building_id"];
            isOneToOne: false;
            referencedRelation: "buildings";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "units_landlord_id_fkey";
            columns: ["landlord_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "units_landlord_id_fkey";
            columns: ["landlord_id"];
            isOneToOne: false;
            referencedRelation: "profiles_public";
            referencedColumns: ["id"];
          },
        ];
      };
      user_preferences: {
        Row: {
          allow_reviews_publicly: boolean | null;
          created_at: string | null;
          email_notifications: boolean | null;
          notify_booking_updates: boolean | null;
          notify_messages: boolean | null;
          notify_promotions: boolean | null;
          notify_reviews: boolean | null;
          preferred_language: string | null;
          push_notifications: boolean | null;
          show_profile_publicly: boolean | null;
          sms_notifications: boolean | null;
          updated_at: string | null;
          user_id: string;
        };
        Insert: {
          allow_reviews_publicly?: boolean | null;
          created_at?: string | null;
          email_notifications?: boolean | null;
          notify_booking_updates?: boolean | null;
          notify_messages?: boolean | null;
          notify_promotions?: boolean | null;
          notify_reviews?: boolean | null;
          preferred_language?: string | null;
          push_notifications?: boolean | null;
          show_profile_publicly?: boolean | null;
          sms_notifications?: boolean | null;
          updated_at?: string | null;
          user_id: string;
        };
        Update: {
          allow_reviews_publicly?: boolean | null;
          created_at?: string | null;
          email_notifications?: boolean | null;
          notify_booking_updates?: boolean | null;
          notify_messages?: boolean | null;
          notify_promotions?: boolean | null;
          notify_reviews?: boolean | null;
          preferred_language?: string | null;
          push_notifications?: boolean | null;
          show_profile_publicly?: boolean | null;
          sms_notifications?: boolean | null;
          updated_at?: string | null;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "user_preferences_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: true;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "user_preferences_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: true;
            referencedRelation: "profiles_public";
            referencedColumns: ["id"];
          },
        ];
      };
      user_roles: {
        Row: {
          created_at: string | null;
          id: string;
          is_active: boolean | null;
          is_verified: boolean | null;
          role: string;
          updated_at: string | null;
          user_id: string;
        };
        Insert: {
          created_at?: string | null;
          id?: string;
          is_active?: boolean | null;
          is_verified?: boolean | null;
          role: string;
          updated_at?: string | null;
          user_id: string;
        };
        Update: {
          created_at?: string | null;
          id?: string;
          is_active?: boolean | null;
          is_verified?: boolean | null;
          role?: string;
          updated_at?: string | null;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "user_roles_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "user_roles_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: false;
            referencedRelation: "profiles_public";
            referencedColumns: ["id"];
          },
        ];
      };
    };
    Views: {
      admin_booking_payment_queue: {
        Row: {
          payment_id: string | null;
          booking_id: string | null;
          amount: number | null;
          currency: string | null;
          payment_status:
            | Database["public"]["Enums"]["payment_transaction_status"]
            | null;
          created_at: string | null;
          booking_status: Database["public"]["Enums"]["booking_status"] | null;
          receipt_number: string | null;
          checkout_request_id: string | null;
          service_name: string | null;
          provider_name: string | null;
          awaiting_confirmation: boolean | null;
          stale: boolean | null;
          amount_mismatch: boolean | null;
          booking_out_of_sync: boolean | null;
          needs_review: boolean | null;
          reviewed_at: string | null;
        };
        Relationships: [];
      };
      booking_full_details: {
        Row: {
          actual_end: string | null;
          actual_start: string | null;
          agreed_price: number | null;
          booking_flow_type:
            | Database["public"]["Enums"]["booking_flow_type"]
            | null;
          budget_range_max: number | null;
          budget_range_min: number | null;
          cancellation_reason: string | null;
          completed_at: string | null;
          created_at: string | null;
          currency: string | null;
          customer_id: string | null;
          customer_notes: string | null;
          damage_risk_level:
            | Database["public"]["Enums"]["damage_risk_level"]
            | null;
          delivery_type: string | null;
          dropoff_location_id: string | null;
          duration_hours: number | null;
          emergency_access_notes: string | null;
          emergency_contact_name: string | null;
          emergency_contact_phone: string | null;
          flexible_timeline: boolean | null;
          id: string | null;
          is_recurring: boolean | null;
          is_recurring_instance: boolean | null;
          item_description: string | null;
          job_description: string | null;
          job_type: string | null;
          metadata: Json | null;
          parent_booking_id: string | null;
          payment_method: string | null;
          payment_ref: string | null;
          payment_status: string | null;
          personal_preferences: Json | null;
          personal_service_location_id: string | null;
          pickup_location_id: string | null;
          pricing_snapshot: Json | null;
          problem_description: string | null;
          project_summary: string | null;
          property_type: Database["public"]["Enums"]["property_type"] | null;
          provider_id: string | null;
          provider_notes: string | null;
          provider_responded_at: string | null;
          provider_viewed_at: string | null;
          quantity: number | null;
          quoted_price: number | null;
          recurrence_pattern: Json | null;
          recurrence_sequence: number | null;
          requested_at: string | null;
          scheduled_end: string | null;
          scheduled_start: string | null;
          service_id: string | null;
          service_location_id: string | null;
          service_type_id: string | null;
          site_visit_required: boolean | null;
          status: Database["public"]["Enums"]["booking_status"] | null;
          unit: string | null;
          updated_at: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "booking_delivery_details_dropoff_location_id_fkey";
            columns: ["dropoff_location_id"];
            isOneToOne: false;
            referencedRelation: "locations";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "booking_delivery_details_pickup_location_id_fkey";
            columns: ["pickup_location_id"];
            isOneToOne: false;
            referencedRelation: "locations";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "booking_personal_details_service_location_id_fkey";
            columns: ["personal_service_location_id"];
            isOneToOne: false;
            referencedRelation: "locations";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "bookings_customer_id_fkey";
            columns: ["customer_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "bookings_customer_id_fkey";
            columns: ["customer_id"];
            isOneToOne: false;
            referencedRelation: "profiles_public";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "bookings_parent_booking_id_fkey";
            columns: ["parent_booking_id"];
            isOneToOne: false;
            referencedRelation: "booking_full_details";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "bookings_parent_booking_id_fkey";
            columns: ["parent_booking_id"];
            isOneToOne: false;
            referencedRelation: "bookings";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "bookings_parent_booking_id_fkey";
            columns: ["parent_booking_id"];
            isOneToOne: false;
            referencedRelation: "bookings_with_legacy_busy";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "bookings_provider_id_fkey";
            columns: ["provider_id"];
            isOneToOne: false;
            referencedRelation: "provider_capacity_status";
            referencedColumns: ["provider_id"];
          },
          {
            foreignKeyName: "bookings_provider_id_fkey";
            columns: ["provider_id"];
            isOneToOne: false;
            referencedRelation: "service_providers";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "bookings_service_id_fkey";
            columns: ["service_id"];
            isOneToOne: false;
            referencedRelation: "services";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "bookings_service_id_fkey";
            columns: ["service_id"];
            isOneToOne: false;
            referencedRelation: "services_with_categories";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "bookings_service_location_id_fkey";
            columns: ["service_location_id"];
            isOneToOne: false;
            referencedRelation: "locations";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "bookings_service_type_id_fkey";
            columns: ["service_type_id"];
            isOneToOne: false;
            referencedRelation: "service_types";
            referencedColumns: ["id"];
          },
        ];
      };
      bookings_with_legacy_busy: {
        Row: {
          abandoned_at: string | null;
          abandonment_reason: string | null;
          actual_end: string | null;
          actual_start: string | null;
          agreed_price: number | null;
          booking_flow_type:
            | Database["public"]["Enums"]["booking_flow_type"]
            | null;
          busy_from: string | null;
          busy_to: string | null;
          cancellation_reason: string | null;
          commitment_level: string | null;
          completed_at: string | null;
          completion_percentage: number | null;
          created_at: string | null;
          currency: string | null;
          customer_id: string | null;
          customer_notes: string | null;
          estimated_busy_from: string | null;
          estimated_busy_to: string | null;
          estimated_duration_minutes: number | null;
          followup_scheduled_at: string | null;
          id: string | null;
          is_recurring_instance: boolean | null;
          metadata: Json | null;
          parent_booking_id: string | null;
          payment_method: string | null;
          payment_ref: string | null;
          payment_status: string | null;
          pricing_snapshot: Json | null;
          provider_id: string | null;
          provider_notes: string | null;
          provider_responded_at: string | null;
          provider_viewed_at: string | null;
          quoted_price: number | null;
          recurrence_sequence: number | null;
          requested_at: string | null;
          reschedule_count: number | null;
          scheduled_end: string | null;
          scheduled_start: string | null;
          service_id: string | null;
          service_location_id: string | null;
          service_type_id: string | null;
          status: Database["public"]["Enums"]["booking_status"] | null;
          updated_at: string | null;
        };
        Insert: {
          abandoned_at?: string | null;
          abandonment_reason?: string | null;
          actual_end?: string | null;
          actual_start?: string | null;
          agreed_price?: number | null;
          booking_flow_type?:
            | Database["public"]["Enums"]["booking_flow_type"]
            | null;
          busy_from?: string | null;
          busy_to?: string | null;
          cancellation_reason?: string | null;
          commitment_level?: string | null;
          completed_at?: string | null;
          completion_percentage?: number | null;
          created_at?: string | null;
          currency?: string | null;
          customer_id?: string | null;
          customer_notes?: string | null;
          estimated_busy_from?: string | null;
          estimated_busy_to?: string | null;
          estimated_duration_minutes?: number | null;
          followup_scheduled_at?: string | null;
          id?: string | null;
          is_recurring_instance?: boolean | null;
          metadata?: Json | null;
          parent_booking_id?: string | null;
          payment_method?: string | null;
          payment_ref?: string | null;
          payment_status?: string | null;
          pricing_snapshot?: Json | null;
          provider_id?: string | null;
          provider_notes?: string | null;
          provider_responded_at?: string | null;
          provider_viewed_at?: string | null;
          quoted_price?: number | null;
          recurrence_sequence?: number | null;
          requested_at?: string | null;
          reschedule_count?: number | null;
          scheduled_end?: string | null;
          scheduled_start?: string | null;
          service_id?: string | null;
          service_location_id?: string | null;
          service_type_id?: string | null;
          status?: Database["public"]["Enums"]["booking_status"] | null;
          updated_at?: string | null;
        };
        Update: {
          abandoned_at?: string | null;
          abandonment_reason?: string | null;
          actual_end?: string | null;
          actual_start?: string | null;
          agreed_price?: number | null;
          booking_flow_type?:
            | Database["public"]["Enums"]["booking_flow_type"]
            | null;
          busy_from?: string | null;
          busy_to?: string | null;
          cancellation_reason?: string | null;
          commitment_level?: string | null;
          completed_at?: string | null;
          completion_percentage?: number | null;
          created_at?: string | null;
          currency?: string | null;
          customer_id?: string | null;
          customer_notes?: string | null;
          estimated_busy_from?: string | null;
          estimated_busy_to?: string | null;
          estimated_duration_minutes?: number | null;
          followup_scheduled_at?: string | null;
          id?: string | null;
          is_recurring_instance?: boolean | null;
          metadata?: Json | null;
          parent_booking_id?: string | null;
          payment_method?: string | null;
          payment_ref?: string | null;
          payment_status?: string | null;
          pricing_snapshot?: Json | null;
          provider_id?: string | null;
          provider_notes?: string | null;
          provider_responded_at?: string | null;
          provider_viewed_at?: string | null;
          quoted_price?: number | null;
          recurrence_sequence?: number | null;
          requested_at?: string | null;
          reschedule_count?: number | null;
          scheduled_end?: string | null;
          scheduled_start?: string | null;
          service_id?: string | null;
          service_location_id?: string | null;
          service_type_id?: string | null;
          status?: Database["public"]["Enums"]["booking_status"] | null;
          updated_at?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "bookings_customer_id_fkey";
            columns: ["customer_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "bookings_customer_id_fkey";
            columns: ["customer_id"];
            isOneToOne: false;
            referencedRelation: "profiles_public";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "bookings_parent_booking_id_fkey";
            columns: ["parent_booking_id"];
            isOneToOne: false;
            referencedRelation: "booking_full_details";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "bookings_parent_booking_id_fkey";
            columns: ["parent_booking_id"];
            isOneToOne: false;
            referencedRelation: "bookings";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "bookings_parent_booking_id_fkey";
            columns: ["parent_booking_id"];
            isOneToOne: false;
            referencedRelation: "bookings_with_legacy_busy";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "bookings_provider_id_fkey";
            columns: ["provider_id"];
            isOneToOne: false;
            referencedRelation: "provider_capacity_status";
            referencedColumns: ["provider_id"];
          },
          {
            foreignKeyName: "bookings_provider_id_fkey";
            columns: ["provider_id"];
            isOneToOne: false;
            referencedRelation: "service_providers";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "bookings_service_id_fkey";
            columns: ["service_id"];
            isOneToOne: false;
            referencedRelation: "services";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "bookings_service_id_fkey";
            columns: ["service_id"];
            isOneToOne: false;
            referencedRelation: "services_with_categories";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "bookings_service_location_id_fkey";
            columns: ["service_location_id"];
            isOneToOne: false;
            referencedRelation: "locations";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "bookings_service_type_id_fkey";
            columns: ["service_type_id"];
            isOneToOne: false;
            referencedRelation: "service_types";
            referencedColumns: ["id"];
          },
        ];
      };
      commission_payment_audit: {
        Row: {
          booking_id: string | null;
          commission_config_id: string | null;
          expected_fee_cents: number | null;
          fee_matches: boolean | null;
          parts_sum: boolean | null;
          payment_id: string | null;
          snapshot_missing: boolean | null;
          status:
            | Database["public"]["Enums"]["payment_transaction_status"]
            | null;
          stored_fee_cents: number | null;
          stored_provider_cents: number | null;
          total_cents: number | null;
        };
        Insert: {
          booking_id?: string | null;
          commission_config_id?: string | null;
          expected_fee_cents?: never;
          fee_matches?: never;
          parts_sum?: never;
          payment_id?: string | null;
          snapshot_missing?: never;
          status?:
            | Database["public"]["Enums"]["payment_transaction_status"]
            | null;
          stored_fee_cents?: never;
          stored_provider_cents?: never;
          total_cents?: never;
        };
        Update: {
          booking_id?: string | null;
          commission_config_id?: string | null;
          expected_fee_cents?: never;
          fee_matches?: never;
          parts_sum?: never;
          payment_id?: string | null;
          snapshot_missing?: never;
          status?:
            | Database["public"]["Enums"]["payment_transaction_status"]
            | null;
          stored_fee_cents?: never;
          stored_provider_cents?: never;
          total_cents?: never;
        };
        Relationships: [
          {
            foreignKeyName: "booking_payments_booking_id_fkey";
            columns: ["booking_id"];
            isOneToOne: false;
            referencedRelation: "booking_full_details";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "booking_payments_booking_id_fkey";
            columns: ["booking_id"];
            isOneToOne: false;
            referencedRelation: "bookings";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "booking_payments_booking_id_fkey";
            columns: ["booking_id"];
            isOneToOne: false;
            referencedRelation: "bookings_with_legacy_busy";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "booking_payments_commission_config_id_fkey";
            columns: ["commission_config_id"];
            isOneToOne: false;
            referencedRelation: "commission_config";
            referencedColumns: ["id"];
          },
        ];
      };
      listings_public: {
        Row: {
          address: string | null;
          amenities: string[] | null;
          applications_count: number | null;
          area: string | null;
          available_from: string | null;
          available_now: boolean | null;
          bathrooms: number | null;
          bedrooms: number | null;
          building_grade: string | null;
          building_id: string | null;
          building_name: string | null;
          ceiling_height_m: number | null;
          city: string | null;
          classroom_count: number | null;
          clear_height_m: number | null;
          commercial_attributes: Json | null;
          commercial_subtype: string | null;
          commercial_type: string | null;
          condition: string | null;
          consultation_rooms: number | null;
          cover_photo: string | null;
          created_at: string | null;
          currency: string | null;
          deposit_amount: number | null;
          deposit_months: number | null;
          description: string | null;
          drive_in_doors: number | null;
          ev_charging_stations: number | null;
          event_capacity_seated: number | null;
          event_capacity_standing: number | null;
          expires_at: string | null;
          featured_until: string | null;
          fitout_level: string | null;
          floor_level: string | null;
          floor_load_capacity: number | null;
          frontage_width_m: number | null;
          furnishing: string | null;
          has_display_windows: boolean | null;
          has_dock_levelers: boolean | null;
          has_exhaust_system: boolean | null;
          has_grease_trap: boolean | null;
          has_pharmacy_license: boolean | null;
          has_reception: boolean | null;
          has_server_room: boolean | null;
          hide_exact_address: boolean | null;
          id: string | null;
          inquiries_count: number | null;
          intent: string | null;
          sale_price: number | null;
          is_verified: boolean | null;
          kitchen_area_sqm: number | null;
          landlord_id: string | null;
          landmarks: string | null;
          latitude: number | null;
          lease_term: string | null;
          listing_category: string | null;
          loading_docks: number | null;
          longitude: number | null;
          meeting_rooms: number | null;
          min_lease_months: number | null;
          ministry_approved: boolean | null;
          parking: string | null;
          parking_spaces: number | null;
          parking_spaces_count: number | null;
          payment_methods: string[] | null;
          permitted_uses: string[] | null;
          pet_policy: string | null;
          photos: Json | null;
          plot_size_acres: number | null;
          plot_size_sqm: number | null;
          private_offices: number | null;
          property_type: string | null;
          published_at: string | null;
          rent_amount: number | null;
          rent_includes: string[] | null;
          rent_negotiable: boolean | null;
          room_count: number | null;
          seating_capacity: number | null;
          security_features: Json | null;
          service_charge: number | null;
          size_sqft: number | null;
          size_sqm: number | null;
          size_unit: string | null;
          smoking_policy: string | null;
          star_rating: number | null;
          status: string | null;
          title: string | null;
          total_floors: number | null;
          total_student_capacity: number | null;
          treatment_rooms: number | null;
          unit_id: string | null;
          updated_at: string | null;
          utilities: Json | null;
          vehicle_access: string[] | null;
          verified_at: string | null;
          verified_by: string | null;
          video_url: string | null;
          has_tour: boolean | null;
          tour_duration_seconds: number | null;
          tour_path: string | null;
          tour_size_bytes: number | null;
          tour_uploaded_at: string | null;
          views_count: number | null;
          work_bays: number | null;
          workstation_capacity: number | null;
          year_built: number | null;
          zoning_type: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "listings_building_id_fkey";
            columns: ["building_id"];
            isOneToOne: false;
            referencedRelation: "buildings";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "listings_landlord_id_fkey";
            columns: ["landlord_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "listings_landlord_id_fkey";
            columns: ["landlord_id"];
            isOneToOne: false;
            referencedRelation: "profiles_public";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "listings_unit_id_fkey";
            columns: ["unit_id"];
            isOneToOne: false;
            referencedRelation: "units";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "listings_verified_by_fkey";
            columns: ["verified_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "listings_verified_by_fkey";
            columns: ["verified_by"];
            isOneToOne: false;
            referencedRelation: "profiles_public";
            referencedColumns: ["id"];
          },
        ];
      };
      profiles_public: {
        Row: {
          avatar_url: string | null;
          full_name: string | null;
          id: string | null;
          is_verified: boolean | null;
        };
        Insert: {
          avatar_url?: string | null;
          full_name?: string | null;
          id?: string | null;
          is_verified?: boolean | null;
        };
        Update: {
          avatar_url?: string | null;
          full_name?: string | null;
          id?: string | null;
          is_verified?: boolean | null;
        };
        Relationships: [];
      };
      tenant_self: {
        Row: {
          created_at: string | null;
          email: string | null;
          full_name: string | null;
          id: string | null;
          phone: string | null;
          phone_secondary: string | null;
        };
        Insert: {
          created_at?: string | null;
          email?: string | null;
          full_name?: string | null;
          id?: string | null;
          phone?: string | null;
          phone_secondary?: string | null;
        };
        Update: {
          created_at?: string | null;
          email?: string | null;
          full_name?: string | null;
          id?: string | null;
          phone?: string | null;
          phone_secondary?: string | null;
        };
        Relationships: [];
      };
      rental_application_owner_notes: {
        Row: {
          application_id: string | null;
          landlord_notes: string | null;
        };
        Relationships: [];
      };
      tenant_private_notes: {
        Row: {
          blacklist_reason: string | null;
          notes: string | null;
          tenant_id: string | null;
        };
        Insert: {
          blacklist_reason?: string | null;
          notes?: string | null;
          tenant_id?: string | null;
        };
        Update: {
          blacklist_reason?: string | null;
          notes?: string | null;
          tenant_id?: string | null;
        };
        Relationships: [];
      };
      provider_capacity_status: {
        Row: {
          available_for_regular: number | null;
          business_name: string | null;
          capacity_mode: string | null;
          capacity_status: string | null;
          capacity_time_window: string | null;
          current_bookings: number | null;
          current_emergency_bookings: number | null;
          emergency_capacity_reserved: number | null;
          max_capacity: number | null;
          provider_active: boolean | null;
          provider_id: string | null;
          service_active: boolean | null;
          service_id: string | null;
          service_name: string | null;
          service_slug: string | null;
          slots_available: number | null;
          utilization_percent: number | null;
        };
        Relationships: [
          {
            foreignKeyName: "provider_services_service_id_fkey";
            columns: ["service_id"];
            isOneToOne: false;
            referencedRelation: "services";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "provider_services_service_id_fkey";
            columns: ["service_id"];
            isOneToOne: false;
            referencedRelation: "services_with_categories";
            referencedColumns: ["id"];
          },
        ];
      };
      service_catalog_public: {
        Row: {
          category_icon: string | null;
          category_id: string | null;
          category_name: string | null;
          category_slug: string | null;
          created_at: string | null;
          description: string | null;
          full_path: string | null;
          id: string | null;
          is_active: boolean | null;
          keywords: string[] | null;
          meta_description: string | null;
          meta_title: string | null;
          name: string | null;
          requires_site_visit: boolean | null;
          search_vector: unknown;
          service_type_id: string | null;
          short_description: string | null;
          slug: string | null;
          subcategory_id: string | null;
          subcategory_name: string | null;
          subcategory_slug: string | null;
          updated_at: string | null;
        };
        Relationships: [];
      };
      services_with_categories: {
        Row: {
          category_icon: string | null;
          category_id: string | null;
          category_name: string | null;
          category_slug: string | null;
          created_at: string | null;
          description: string | null;
          full_path: string | null;
          id: string | null;
          name: string | null;
          search_vector: unknown;
          slug: string | null;
          subcategory_id: string | null;
          subcategory_name: string | null;
          subcategory_slug: string | null;
          updated_at: string | null;
        };
        Relationships: [];
      };
      verification_queue: {
        Row: {
          age_hours: number | null;
          business_name: string | null;
          created_at: string | null;
          is_overdue: boolean | null;
          provider_service_id: string | null;
          review_sla_hours: number | null;
          service_name: string | null;
          sla_deadline: string | null;
          verification_status:
            | Database["public"]["Enums"]["verification_status"]
            | null;
        };
        Relationships: [];
      };
    };
    Functions: {
      admin_list_users: {
        Args: {
          p_admin: string;
          p_query: string;
          p_category: string;
          p_status: string;
          p_page: number;
        };
        Returns: Json;
      };
      admin_get_user: {
        Args: { p_admin: string; p_user_id: string };
        Returns: Json;
      };
      admin_manage_user_sign_in: {
        Args: {
          p_admin: string;
          p_user_id: string;
          p_action: string;
          p_days: number | null;
          p_expected_version: string | null;
          p_reason: string;
        };
        Returns: Json;
      };
      admin_note_user: {
        Args: { p_admin: string; p_user_id: string; p_note: string };
        Returns: Json;
      };
      count_due_social_publications: { Args: never; Returns: number };
      claim_social_publications: {
        Args: { p_limit: number };
        Returns: {
          id: string;
          claim_token: string;
          channel_id: string;
          text: string;
          media_url: string | null;
        }[];
      };
      create_weekly_household_laundry: {
        Args: {
          p_acknowledged_risk: boolean;
          p_customer_id: string;
          p_item_description: string;
          p_location_id: string | null;
          p_new_location?: Json | null;
          p_occurrences: number;
          p_offer_id: string;
          p_pickup_end: string;
          p_pickup_start: string;
          p_quantity: number;
          p_request_key: string;
          p_return_end: string;
          p_return_start: string;
        };
        Returns: {
          outcome:
            | "created"
            | "existing"
            | "conflict"
            | "invalid_request"
            | "not_available"
            | "capacity_unavailable";
          booking_id?: string;
          series_id?: string;
        };
      };
      finish_social_publication: {
        Args: {
          p_id: string;
          p_claim_token: string;
          p_outcome: string;
          p_remote_post_id: string | null;
          p_error_code: string | null;
        };
        Returns: boolean;
      };
      generate_due_weekly_household_laundry: {
        Args: { p_limit?: number };
        Returns: {
          generated: number;
          processed: number;
          remaining: boolean;
          skipped: number;
        };
      };
      get_social_publications_to_sync: {
        Args: { p_limit: number };
        Returns: { id: string; remote_post_id: string }[];
      };
      read_weekly_household_laundry: {
        Args: { p_booking_id?: string | null; p_customer_id: string };
        Returns: {
          booking_id: string;
          generated_count: number;
          last_skip_reason: string | null;
          next_pickup_at: string | null;
          occurrence_count: number;
          occurrences: {
            booking_id: string;
            occurrence: number;
            pickup_start: string;
            status: Database["public"]["Enums"]["booking_status"];
          }[];
          provider_name: string;
          series_id: string;
          skipped_count: number;
          state: "waiting_for_first_visit" | "active" | "paused" | "finished";
        }[];
      };
      read_weekly_household_laundry_booking: {
        Args: { p_actor_id: string; p_booking_id: string };
        Returns: {
          item_description: string;
          occurrence: number;
          occurrence_count: number;
          pickup_end: string;
          pickup_start: string;
          quantity: number;
          return_end: string;
          return_start: string;
        } | null;
      };
      set_weekly_household_laundry_pause: {
        Args: { p_customer_id: string; p_paused: boolean; p_series_id: string };
        Returns: { outcome: "paused" | "resumed" | "not_found" | "finished" };
      };
      sync_social_publication: {
        Args: {
          p_id: string;
          p_remote_post_id: string;
          p_outcome: string;
          p_error_code: string | null;
        };
        Returns: boolean;
      };
      submit_home_journey_lead: {
        Args: { p_lead: Json };
        Returns: Json;
      };
      list_home_journey_leads: {
        Args: {
          p_admin_id: string;
          p_status: string;
          p_limit?: number;
          p_after_at?: string | null;
          p_after_id?: string | null;
        };
        Returns: {
          id: string;
          lead_type: string;
          intent: string;
          listing_id: string | null;
          name: string;
          status: string;
          created_at: string;
          updated_at: string;
        }[];
      };
      get_home_journey_lead: {
        Args: { p_admin_id: string; p_lead_id: string };
        Returns: {
          id: string;
          lead_type: string;
          intent: string;
          listing_id: string | null;
          name: string;
          email: string | null;
          phone: string | null;
          criteria: Json;
          message: string | null;
          status: string;
          admin_notes: string | null;
          created_at: string;
          updated_at: string;
        }[];
      };
      update_home_journey_lead: {
        Args: {
          p_admin_id: string;
          p_lead_id: string;
          p_expected_status: string;
          p_status: string;
          p_admin_notes?: string | null;
        };
        Returns: Json;
      };
      join_listing_waitlist: {
        Args: { p_listing_id: string; p_email: string; p_actor_id?: string };
        Returns: Json;
      };
      get_listing_waitlist_status: {
        Args: { p_listing_id: string; p_actor_id: string };
        Returns: Json;
      };
      leave_listing_waitlist: {
        Args: { p_listing_id: string; p_actor_id: string };
        Returns: Json;
      };
      apply_listing_waitlist_link: {
        Args: { p_entry_id: string; p_cycle_id: string; p_action: string };
        Returns: Json;
      };
      claim_listing_waitlist_delivery: {
        Args: { p_limit?: number; p_email_enabled?: boolean };
        Returns: Json;
      };
      begin_listing_waitlist_delivery: {
        Args: { p_id: string; p_lease_token: string };
        Returns: Json;
      };
      finish_listing_waitlist_delivery: {
        Args: {
          p_id: string;
          p_lease_token: string;
          p_outcome: string;
          p_provider_id?: string;
        };
        Returns: Json;
      };
      create_search_alert: {
        Args: { p_alert: Json; p_actor_id?: string };
        Returns: Json;
      };
      request_search_alert_confirmation: {
        Args: { p_alert_id: string; p_actor_id: string };
        Returns: Json;
      };
      apply_search_alert_action: {
        Args: { p_alert_id: string; p_action: string; p_expected_email?: string };
        Returns: Json;
      };
      reserve_search_alert_digest: {
        Args: { p_alert_id: string; p_channel: string; p_expected_cursor: string | null; p_next_cursor: string; p_payload: Json };
        Returns: Json;
      };
      claim_search_alert_digest: {
        Args: { p_frequency: string; p_channels: string[]; p_limit: number };
        Returns: Json;
      };
      begin_search_alert_digest: {
        Args: { p_id: string; p_lease_token: string };
        Returns: Json;
      };
      finish_search_alert_digest: {
        Args: { p_id: string; p_lease_token: string; p_outcome: string };
        Returns: Json;
      };
      submit_public_contact: {
        Args: { p_submission_id: string; p_topic: string; p_name: string; p_email: string; p_message: string };
        Returns: Json;
      };
      claim_due_public_contact: {
        Args: { p_limit?: number; p_submission_id?: string };
        Returns: Json;
      };
      finish_public_contact_delivery: {
        Args: { p_submission_id: string; p_lease_token: string; p_outcome: string };
        Returns: Json;
      };
      list_public_contact_support_review: {
        Args: { p_admin_id: string; p_state: string; p_limit?: number; p_after_at?: string; p_after_id?: string };
        Returns: Array<{
          submission_id: string;
          topic: string;
          accepted_at: string;
          attempt_count: number;
          review_outcome: string | null;
          reviewed_at: string | null;
        }>;
      };
      get_public_contact_support_review: {
        Args: { p_admin_id: string; p_submission_id: string };
        Returns: Array<{
          submission_id: string;
          topic: string;
          status: string;
          accepted_at: string;
          available_at: string | null;
          sent_at: string | null;
          attempt_count: number;
          review_outcome: string | null;
          reviewed_at: string | null;
          reviewed_by: string | null;
          name: string | null;
          email: string | null;
          message: string | null;
        }>;
      };
      record_public_contact_support_review: {
        Args: { p_admin_id: string; p_submission_id: string; p_expected_state: string; p_outcome: string };
        Returns: Json;
      };
      get_tenant_account_link: {
        Args: { p_actor_id: string; p_tenant_id: string };
        Returns: Json;
      };
      issue_tenant_account_invite: {
        Args: { p_actor_id: string; p_tenant_id: string; p_email: string };
        Returns: Json;
      };
      revoke_tenant_account_invite: {
        Args: { p_actor_id: string; p_tenant_id: string };
        Returns: Json;
      };
      unlink_tenant_account: {
        Args: { p_actor_id: string; p_tenant_id: string };
        Returns: Json;
      };
      claim_tenant_account: {
        Args: { p_actor_id: string; p_code: string };
        Returns: Json;
      };
      issue_property_staff_invite: {
        Args: { p_actor_id: string; p_staff_id: string; p_expected_expires_at: string | null };
        Returns: Json;
      };
      list_property_staff_invites: {
        Args: { p_actor_id: string };
        Returns: Json;
      };
      revoke_property_staff_invite: {
        Args: { p_actor_id: string; p_staff_id: string; p_expected_expires_at: string };
        Returns: Json;
      };
      claim_property_staff_invite: {
        Args: { p_actor_id: string; p_code: string };
        Returns: Json;
      };
      update_landlord_repair: {
        Args: {
          p_actor_id: string;
          p_request_id: string;
          p_displayed_status: string | null;
          p_displayed_updated_at: string | null;
          p_action: string;
          p_scheduled_date: string | null;
          p_scheduled_time_slot: string | null;
        };
        Returns: Json;
      };
      report_tenant_repair: {
        Args: {
          p_actor_id: string;
          p_lease_id: string;
          p_submission_id: string;
          p_category: string;
          p_title: string;
          p_description: string;
          p_urgency: string;
          p_preferred_time: string | null;
          p_access_instructions: string | null;
        };
        Returns: Json;
      };
      list_owned_lease_agreement_revisions: {
        Args: { p_actor_id: string; p_lease_ids: string[] }
        Returns: Json
      }
      stop_private_lease_agreement: {
        Args: { p_actor_id: string; p_lease_id: string; p_revision: string }
        Returns: Json
      }
      list_shared_lease_agreements: {
        Args: { p_actor_id: string; p_lease_ids: string[] }
        Returns: string[]
      }
      get_private_lease_agreement: {
        Args: { p_actor_id: string; p_lease_id: string }
        Returns: string | null
      }
      share_private_lease_agreement: {
        Args: {
          p_actor_id: string
          p_lease_id: string
          p_tenant_id: string
          p_unit_id: string
          p_object_id: string
        }
        Returns: Json
      }
      list_repair_photos: {
        Args: { p_actor_id: string; p_request_id: string };
        Returns: Json;
      };
      add_repair_photo: {
        Args: {
          p_actor_id: string;
          p_request_id: string;
          p_photo_id: string;
          p_bytes_base64: string;
          p_width: number;
          p_height: number;
        };
        Returns: Json;
      };
      get_repair_photo: {
        Args: { p_actor_id: string; p_request_id: string; p_photo_id: string };
        Returns: string | null;
      };
      remove_repair_photo: {
        Args: { p_actor_id: string; p_request_id: string; p_photo_id: string };
        Returns: Json;
      };
      respond_to_repair_visit: {
        Args: {
          p_actor_id: string;
          p_request_id: string;
          p_lease_id: string;
          p_visit_version: string;
          p_response: "confirmed" | "change_requested";
        };
        Returns: Json;
      };
      update_staff_repair_progress: {
        Args: {
          p_actor_id: string;
          p_assignment_id: string;
          p_request_id: string;
          p_displayed_status: string | null;
          p_displayed_updated_at: string | null;
          p_next_status: "in_progress" | "completed";
        };
        Returns: Json;
      };
      respond_to_repair_completion: {
        Args: {
          p_actor_id: string;
          p_request_id: string;
          p_lease_id: string;
          p_completion_version: string;
          p_response: "fixed" | "needs_attention";
        };
        Returns: Json;
      };
      activate_landlord_rent_billing: {
        Args: { p_actor_id: string; p_first_period: string };
        Returns: Json;
      };
      issue_due_rent_bills: { Args: { p_limit?: number }; Returns: Json };
      issue_my_rent_bills: {
        Args: { p_actor_id: string; p_limit?: number };
        Returns: Json;
      };
      prepare_tenant_rent_bill_payment: {
        Args: {
          p_actor_id: string;
          p_lease_id: string;
          p_period_year: number;
          p_period_month: number;
          p_bill_id: string;
          p_expected_balance: number;
          p_amount: number;
          p_phone: string;
        };
        Returns: Json;
      };
      prepare_tenant_rent_plan_payment: {
        Args: {
          p_actor_id: string;
          p_lease_id: string;
          p_period_year: number;
          p_period_month: number;
          p_bill_id: string;
          p_expected_balance: number;
          p_amount: number;
          p_phone: string;
          p_plan_id: string;
        };
        Returns: Json;
      };
      get_rent_payment_plans: {
        Args: { p_actor_id: string; p_side: string; p_bill_id?: string };
        Returns: Json;
      };
      propose_rent_payment_plan: {
        Args: { p_actor_id: string; p_bill_id: string; p_installments: Json };
        Returns: Json;
      };
      decide_rent_payment_plan: {
        Args: { p_actor_id: string; p_plan_id: string; p_action: string };
        Returns: Json;
      };
      get_tenant_rent_payment_receipt: {
        Args: { p_actor_id: string; p_attempt_id: string };
        Returns: Json;
      };
      get_landlord_rent_credit_holds: {
        Args: { p_actor_id: string; p_attempt_ids: string[] };
        Returns: Json;
      };
      ingest_rent_settlement_entry: {
        Args: {
          p_source_id: string;
          p_external_id: string;
          p_posted_on: string;
          p_amount: number;
          p_currency: string;
          p_receipt?: string;
        };
        Returns: Json;
      };
      reconcile_rent_settlement_entries: {
        Args: { p_limit?: number };
        Returns: Json;
      };
      get_landlord_rent_settlements: {
        Args: {
          p_actor_id: string;
          p_month: string;
          p_limit?: number;
          p_offset?: number;
        };
        Returns: Json;
      };
      export_landlord_rent_settlements: {
        Args: { p_actor_id: string; p_month: string };
        Returns: Json;
      };
      close_rent_settlement_months: {
        Args: { p_limit?: number };
        Returns: Json;
      };
      queue_rent_etims_invoices: { Args: { p_limit?: number }; Returns: Json };
      claim_rent_etims_invoices: { Args: { p_limit?: number }; Returns: Json };
      finish_rent_etims_invoice: {
        Args: {
          p_id: string;
          p_token: string;
          p_status: string;
          p_invoice_number?: string;
          p_issued_on?: string;
          p_verification_code?: string;
        };
        Returns: Json;
      };
      get_landlord_rent_etims: {
        Args: { p_actor_id: string; p_limit?: number; p_offset?: number };
        Returns: Json;
      };
      inspect_rent_etims_pilot_lease: {
        Args: { p_lease_id: string };
        Returns: Json;
      };
      get_tenant_rent_etims: {
        Args: { p_actor_id: string; p_bill_id: string };
        Returns: Json;
      };
      get_tenant_rent_etims_list: {
        Args: { p_actor_id: string; p_limit?: number; p_offset?: number };
        Returns: Json;
      };
      get_rent_etims_document: {
        Args: { p_actor_id: string; p_bill_id: string };
        Returns: Json;
      };
      request_rent_etims_credit_note: {
        Args: {
          p_actor_id: string;
          p_invoice_id: string;
          p_kind: string;
          p_amount: number;
          p_reason: string;
          p_request_key: string;
        };
        Returns: Json;
      };
      cancel_rent_etims_credit_note: {
        Args: { p_actor_id: string; p_note_id: string };
        Returns: Json;
      };
      claim_rent_etims_credit_notes: {
        Args: { p_limit?: number };
        Returns: Json;
      };
      finish_rent_etims_credit_note: {
        Args: {
          p_id: string;
          p_token: string;
          p_status: string;
          p_note_number?: string;
          p_issued_on?: string;
          p_verification_code?: string;
        };
        Returns: Json;
      };
      get_landlord_rent_etims_credit_notes: {
        Args: { p_actor_id: string; p_invoice_id: string };
        Returns: Json;
      };
      get_tenant_rent_etims_credit_notes: {
        Args: { p_actor_id: string; p_bill_id: string };
        Returns: Json;
      };
      get_rent_etims_credit_note_document: {
        Args: { p_actor_id: string; p_note_id: string };
        Returns: Json;
      };
      get_landlord_erits_collections: {
        Args: {
          p_actor_id: string;
          p_month: string;
          p_limit?: number;
          p_offset?: number;
          p_scope?: string;
        };
        Returns: Json;
      };
      export_landlord_erits_collections: {
        Args: { p_actor_id: string; p_month: string; p_scope?: string };
        Returns: Json;
      };
      get_landlord_erits_review: {
        Args: { p_actor_id: string; p_month: string; p_scope: string };
        Returns: Json;
      };
      save_landlord_erits_review: {
        Args: {
          p_actor_id: string;
          p_month: string;
          p_scope: string;
          p_revision: string;
        };
        Returns: Json;
      };
      export_landlord_erits_review: {
        Args: { p_actor_id: string; p_review_id: string };
        Returns: Json;
      };
      get_utility_invoices: {
        Args: {
          p_actor_id: string;
          p_side: string;
          p_limit?: number;
          p_offset?: number;
          p_lease_id?: string;
        };
        Returns: Json;
      };
      issue_utility_invoice: {
        Args: {
          p_actor_id: string;
          p_lease_id: string;
          p_category: string;
          p_period: string;
          p_due_on: string;
          p_terms: Json;
        };
        Returns: Json;
      };
      void_utility_invoice: {
        Args: { p_actor_id: string; p_invoice_id: string };
        Returns: Json;
      };
      get_utility_fixed_schedules: {
        Args: { p_actor_id: string; p_lease_id?: string; p_offset?: number };
        Returns: Json;
      };
      save_utility_fixed_schedule: {
        Args: {
          p_actor_id: string;
          p_lease_id: string;
          p_category: string;
          p_amount: number;
          p_due_day: number;
        };
        Returns: Json;
      };
      stop_utility_fixed_schedule: {
        Args: { p_actor_id: string; p_schedule_id: string };
        Returns: Json;
      };
      issue_due_utility_invoices: { Args: { p_limit?: number }; Returns: Json };
      get_lease_deposits: {
        Args: {
          p_actor_id: string;
          p_side: string;
          p_lease_id?: string;
          p_offset?: number;
        };
        Returns: Json;
      };
      get_lease_move_out_settlements: {
        Args: {
          p_actor_id: string;
          p_side: string;
          p_lease_id?: string;
          p_offset?: number;
        };
        Returns: Json;
      };
      post_lease_deposit_deductions: {
        Args: { p_actor_id: string; p_statement_id: string };
        Returns: Json;
      };
      publish_lease_move_out_settlement: {
        Args: {
          p_actor_id: string;
          p_lease_id: string;
          p_expected_held: number;
          p_items: Json;
          p_draft_scope: string;
          p_note?: string;
          p_previous_id?: string;
        };
        Returns: Json;
      };
      decide_lease_move_out_settlement: {
        Args: {
          p_actor_id: string;
          p_statement_id: string;
          p_action: string;
          p_reason?: string;
        };
        Returns: Json;
      };
      get_lease_deposit_refund_sources: {
        Args: { p_actor_id: string; p_landlord_id?: string; p_offset?: number };
        Returns: Json;
      };
      review_lease_deposit_refund_source: {
        Args: {
          p_actor_id: string;
          p_landlord_id: string;
          p_merchant_id: string;
          p_action: string;
          p_expected_source_id?: string;
          p_verification_reference?: string;
        };
        Returns: Json;
      };
      get_lease_deposit_refund_readiness: {
        Args: { p_actor_id: string; p_side: string; p_statement_id: string };
        Returns: Json;
      };
      get_lease_deposit_refund_evidence: {
        Args: { p_actor_id: string; p_side: string; p_statement_id: string };
        Returns: Json;
      };
      get_lease_deposit_refund_monitoring: {
        Args: { p_actor_id: string; p_side: string; p_statement_id: string };
        Returns: Json;
      };
      claim_lease_deposit_refund_checks: {
        Args: { p_merchant_id: string; p_limit?: number };
        Returns: Json;
      };
      finish_lease_deposit_refund_check: {
        Args: { p_merchant_id: string; p_authorization_id: string; p_claim_token: string; p_outcome: string };
        Returns: Json;
      };
      close_returned_lease_deposit_refund_attempt: {
        Args: {
          p_merchant_id: string;
          p_authorization_id: string;
          p_claim_token: string;
          p_transaction_id: string;
          p_reference: string;
          p_amount: number;
          p_currency: string;
          p_phone: string;
          p_debit_id: string;
          p_debit_at: string;
          p_credit_id: string;
          p_credit_at: string;
          p_reversed_at: string;
          p_created_at: string;
        };
        Returns: Json;
      };
      get_admin_lease_deposit_refund_evidence: {
        Args: {
          p_actor_id: string;
          p_statement_id?: string;
          p_offset?: number;
        };
        Returns: Json;
      };
      get_admin_lease_deposit_refund_monitoring: {
        Args: { p_actor_id: string; p_statement_id?: string; p_offset?: number };
        Returns: Json;
      };
      get_admin_lease_deposit_refund_cases: {
        Args: { p_actor_id: string; p_statement_id?: string; p_state?: string; p_offset?: number };
        Returns: Json;
      };
      get_admin_lease_deposit_refund_case: {
        Args: { p_actor_id: string; p_authorization_id: string; p_offset?: number };
        Returns: Json;
      };
      record_admin_lease_deposit_refund_case_action: {
        Args: {
          p_actor_id: string;
          p_authorization_id: string;
          p_statement_id: string;
          p_expected_revision: string;
          p_expected_action_id?: string;
          p_request_id: string;
          p_action: string;
          p_note: string;
        };
        Returns: Json;
      };
      request_admin_lease_deposit_refund_recheck: {
        Args: {
          p_actor_id: string;
          p_authorization_id: string;
          p_statement_id: string;
          p_expected_revision: string;
          p_expected_action_id?: string;
        };
        Returns: Json;
      };
      get_lease_deposit_refund_dispatch: {
        Args: { p_actor_id: string; p_side: string; p_statement_id: string };
        Returns: Json;
      };
      queue_lease_deposit_refund_dispatch: {
        Args: {
          p_actor_id: string;
          p_authorization_id: string;
          p_authorization_token: string;
          p_merchant_id: string;
          p_provider_key_id: string;
        };
        Returns: Json;
      };
      claim_lease_deposit_refund_dispatch: {
        Args: { p_merchant_id: string; p_provider_key_id: string; p_limit: number };
        Returns: Json;
      };
      begin_lease_deposit_refund_dispatch: {
        Args: {
          p_merchant_id: string;
          p_provider_key_id: string;
          p_authorization_id: string;
          p_claim_token: string;
        };
        Returns: Json;
      };
      finish_lease_deposit_refund_dispatch: {
        Args: {
          p_merchant_id: string;
          p_provider_key_id: string;
          p_authorization_id: string;
          p_claim_token: string;
          p_outcome: string;
          p_provider_id?: string;
        };
        Returns: Json;
      };
      record_lease_deposit_refund_non_send: {
        Args: {
          p_merchant_id: string;
          p_provider_key_id: string;
          p_authorization_id: string;
          p_claim_token: string;
          p_evidence: Json;
        };
        Returns: Json;
      };
      finish_lease_deposit_refund_recheck: {
        Args: {
          p_merchant_id: string;
          p_provider_key_id: string;
          p_authorization_id: string;
          p_claim_token: string;
        };
        Returns: Json;
      };
      confirm_lease_deposit_refund_recipient: {
        Args: {
          p_actor_id: string;
          p_statement_id: string;
          p_recipient_token: string;
        };
        Returns: Json;
      };
      authorize_lease_deposit_refund: {
        Args: {
          p_actor_id: string;
          p_statement_id: string;
          p_authorization_token: string;
        };
        Returns: Json;
      };
      inspect_lease_deposit_refund_pilot_source: {
        Args: { p_merchant_id: string };
        Returns: string;
      };
      cancel_lease_deposit_refund_authorization: {
        Args: { p_actor_id: string; p_authorization_id: string };
        Returns: Json;
      };
      apply_lease_deposit_refund_evidence: {
        Args: {
          p_authorization_id: string;
          p_event_id: string;
          p_merchant_id: string;
          p_transaction_id: string;
          p_reference: string;
          p_amount: number;
          p_currency: string;
          p_phone: string;
          p_status: string;
          p_receipt: string;
          p_occurred_at: string;
          p_wallet_entry_id?: string;
        };
        Returns: Json;
      };
      create_commercial_laundry_request: {
        Args: {
          p_actor: string
          p_provider_service_id: string
          p_request_key: string
          p_location_id: string | null
          p_new_location: Json
          p_description: string
          p_cadence: string
          p_quantity: number
          p_quantity_unit: string
          p_pickup_start: string
          p_pickup_end: string
          p_return_start: string
          p_return_end: string
        }
        Returns: Json
      }
      read_commercial_laundry_request: {
        Args: { p_actor: string; p_booking_id: string }
        Returns: Json
      }
      read_lease_conversation: {
        Args: {
          p_actor: string
          p_lease_id: string
          p_before_id?: string
          p_summary_only?: boolean
        }
        Returns: Json
      }
      send_lease_message: {
        Args: { p_actor: string; p_lease_id: string; p_request_key: string; p_body: string }
        Returns: Json
      }
      prune_lease_messages: {
        Args: { p_limit?: number }
        Returns: Json
      }
      publish_building_notice: {
        Args: {
          p_actor: string
          p_property_id: string
          p_request_key: string
          p_title: string
          p_body: string
        }
        Returns: Json
      }
      withdraw_building_notice: {
        Args: { p_actor: string; p_property_id: string; p_notice_id: string }
        Returns: Json
      }
      list_building_notices_for_owner: {
        Args: { p_actor: string; p_property_id: string; p_before_id?: string }
        Returns: Json
      }
      list_building_notices_for_resident: {
        Args: { p_actor: string; p_lease_id: string; p_before_id?: string }
        Returns: Json
      }
      prune_building_notices: {
        Args: { p_limit?: number }
        Returns: Json
      }
      get_my_home_contact: {
        Args: { p_actor_id: string; p_lease_id: string };
        Returns: { name: string; phone: string }[];
      };
      get_my_rent_notices: {
        Args: { p_actor_id: string };
        Returns: Json;
      };
      get_landlord_rent_notice_delivery: {
        Args: { p_actor_id: string };
        Returns: Json;
      };
      set_my_rent_notice_channel: {
        Args: { p_actor_id: string; p_channel: string };
        Returns: Json;
      };
      queue_rent_notices: {
        Args: { p_limit?: number };
        Returns: Json;
      };
      claim_rent_notice_deliveries: {
        Args: { p_limit: number; p_channels: string[] };
        Returns: Json;
      };
      finish_rent_notice_delivery: {
        Args: {
          p_delivery_id: string;
          p_claim_token: string;
          p_outcome: string;
          p_provider_id?: string;
        };
        Returns: Json;
      };
      apply_rent_notice_receipt: {
        Args: {
          p_channel: string;
          p_provider_id: string;
          p_status: string;
          p_delivery_id?: string;
        };
        Returns: Json;
      };
      stop_rent_notice_whatsapp: {
        Args: { p_phone: string; p_received_at: string };
        Returns: undefined;
      };
      get_tenant_rent_reversal: {
        Args: { p_actor_id: string; p_attempt_id: string };
        Returns: Json;
      };
      request_tenant_rent_reversal: {
        Args: { p_actor_id: string; p_attempt_id: string; p_reason: string };
        Returns: Json;
      };
      update_tenant_rent_reversal: {
        Args: {
          p_actor_id: string;
          p_attempt_id: string;
          p_action: string;
          p_case_reference?: string;
        };
        Returns: Json;
      };
      list_landlord_rent_reversals: {
        Args: {
          p_actor_id: string;
          p_limit?: number;
          p_offset?: number;
          p_status?: string;
        };
        Returns: Json;
      };
      ensure_tenant_rent_bill: {
        Args: { p_actor_id: string; p_lease_id: string };
        Returns: Json;
      };
      get_tenant_rent_bill_checkout: {
        Args: {
          p_actor_id: string;
          p_lease_id: string;
          p_period_year?: number | null;
          p_period_month?: number | null;
        };
        Returns: Json;
      };
      claim_palpluss_webhook_deliveries: {
        Args: { p_limit?: number };
        Returns: { id: string; evidence: Json }[];
      };
      get_tenant_rent_checkout: {
        Args: { p_actor_id: string; p_lease_id: string };
        Returns: Json;
      };
      prepare_tenant_rent_payment: {
        Args: {
          p_actor_id: string;
          p_lease_id: string;
          p_period_year: number;
          p_period_month: number;
          p_expected_amount: number;
          p_phone: string;
        };
        Returns: Json;
      };
      bind_tenant_rent_payment: {
        Args: {
          p_attempt_id: string;
          p_provider_transaction_id: string;
          p_merchant_reference: string;
          p_channel_id: string;
          p_amount: number;
          p_currency: string;
        };
        Returns: Json;
      };
      apply_tenant_rent_payment: {
        Args: {
          p_provider_transaction_id: string;
          p_merchant_reference: string;
          p_status: string;
          p_amount: number;
          p_currency: string;
          p_receipt?: string | null;
          p_occurred_at?: string | null;
          p_channel_id?: string | null;
        };
        Returns: Json;
      };
      fail_tenant_rent_payment_start: {
        Args: { p_attempt_id: string };
        Returns: Json;
      };
      claim_tenant_rent_payment_poll: {
        Args: { p_actor_id: string; p_lease_id: string };
        Returns: Json;
      };
      claim_due_tenant_rent_payment_polls: {
        Args: { p_limit?: number };
        Returns: Json;
      };
      get_utility_checkout: {
        Args: { p_actor_id: string; p_invoice_id: string };
        Returns: Json;
      };
      prepare_utility_payment: {
        Args: {
          p_actor_id: string;
          p_invoice_id: string;
          p_expected_amount: number;
          p_phone: string;
        };
        Returns: Json;
      };
      bind_utility_payment: {
        Args: {
          p_attempt_id: string;
          p_provider_transaction_id: string;
          p_merchant_reference: string;
          p_channel_id: string;
          p_amount: number;
          p_currency: string;
        };
        Returns: Json;
      };
      fail_utility_payment_start: {
        Args: { p_attempt_id: string };
        Returns: Json;
      };
      apply_utility_payment: {
        Args: {
          p_merchant_reference: string;
          p_provider_transaction_id: string;
          p_channel_id: string;
          p_amount: number;
          p_currency: string;
          p_status: string;
          p_receipt?: string;
          p_occurred_at?: string;
        };
        Returns: Json;
      };
      claim_utility_payment_poll: {
        Args: { p_actor_id: string; p_invoice_id: string };
        Returns: Json;
      };
      claim_due_utility_payment_polls: {
        Args: { p_limit?: number };
        Returns: Json;
      };
      get_utility_receipt: {
        Args: { p_actor_id: string; p_invoice_id: string };
        Returns: Json;
      };
      get_lease_deposit_checkout: {
        Args: { p_actor_id: string; p_lease_id: string };
        Returns: Json;
      };
      prepare_lease_deposit_payment: {
        Args: {
          p_actor_id: string;
          p_lease_id: string;
          p_expected_amount: number;
          p_phone: string;
        };
        Returns: Json;
      };
      bind_lease_deposit_payment: {
        Args: {
          p_attempt_id: string;
          p_provider_transaction_id: string;
          p_merchant_reference: string;
          p_channel_id: string;
          p_amount: number;
          p_currency: string;
        };
        Returns: Json;
      };
      fail_lease_deposit_payment_start: {
        Args: { p_attempt_id: string };
        Returns: Json;
      };
      apply_lease_deposit_payment: {
        Args: {
          p_merchant_reference: string;
          p_provider_transaction_id: string;
          p_channel_id: string;
          p_amount: number;
          p_currency: string;
          p_status: string;
          p_receipt?: string;
          p_occurred_at?: string;
        };
        Returns: Json;
      };
      claim_lease_deposit_payment_poll: {
        Args: { p_actor_id: string; p_lease_id: string };
        Returns: Json;
      };
      claim_due_lease_deposit_payment_polls: {
        Args: { p_limit?: number };
        Returns: Json;
      };
      get_lease_deposit_receipt: {
        Args: { p_actor_id: string; p_lease_id: string };
        Returns: Json;
      };
      find_landlord_mpesa_rent_matches: {
        Args: { p_actor_id: string; p_inbox_ids: string[] };
        Returns: Json;
      };
      import_landlord_mpesa_rent: {
        Args: {
          p_actor_id: string;
          p_receipt: string;
          p_amount: number;
          p_receipt_date?: string | null;
          p_bill_ref?: string | null;
          p_phone?: string | null;
          p_payer_name?: string | null;
        };
        Returns: Json;
      };
      act_on_landlord_mpesa_rent: {
        Args: {
          p_actor_id: string;
          p_inbox_id: string;
          p_action: string;
          p_lease_id?: string;
          p_paid_on?: string;
          p_period_year?: number;
          p_period_month?: number;
          p_verified?: boolean;
          p_reason?: string;
        };
        Returns: Json;
      };
      record_landlord_rent_payment: {
        Args: {
          p_actor_id: string;
          p_lease_id: string;
          p_amount: number;
          p_payment_type: string;
          p_payment_method: string;
          p_payment_date: string;
          p_period_year?: number | null;
          p_period_month?: number | null;
          p_reference?: string | null;
          p_notes?: string | null;
          p_receipt?: string | null;
        };
        Returns: Json;
      };
      schedule_provider_booking_visit: {
        Args: {
          p_actor_id: string;
          p_booking_id: string;
          p_expected_updated_at: string | null;
          p_scheduled_end?: string | null;
          p_scheduled_start: string;
        };
        Returns: {
          customer_id: string | null;
          email_enabled: boolean;
          notification_id: string | null;
          outcome:
            | "scheduled"
            | "already_scheduled"
            | "stale"
            | "invalid_window"
            | "not_found"
            | "unavailable"
            | "capacity_unavailable"
            | "invalid_state";
          provider_name: string | null;
          scheduled_start: string | null;
          service_id: string | null;
        }[];
      };
      send_service_quote: {
        Args: {
          p_booking_id: string;
          p_provider_user_id: string;
          p_quoted_price: number;
          p_breakdown: Json;
          p_description: string | null;
          p_validity_days: number;
          p_allow_revision: boolean;
        };
        Returns: Json;
      };
      accept_service_booking_quote: {
        Args: {
          p_booking_id: string;
          p_customer_id: string;
          p_offer_version: string;
          p_quote_id: string;
        };
        Returns: number;
      };
      decline_service_booking_quote: {
        Args: {
          p_booking_id: string;
          p_quote_id: string;
          p_customer_id: string;
          p_revision_count: number;
          p_reason: string | null;
        };
        Returns: Json;
      };
      decide_service_review_report: {
        Args: {
          p_action: string;
          p_admin_id: string;
          p_expected_review_updated_at?: string;
          p_reason?: string;
          p_report_id: string;
          p_warning_target?: string;
        };
        Returns: boolean;
      };
      record_booking_dispute_refund_outcome: {
        Args: {
          p_dispute_id: string;
          p_admin_id: string;
          p_expected_updated_at: string;
          p_action: "approve" | "confirm";
          p_amount: number | null;
          p_reference: string | null;
          p_original_receipt: string | null;
          p_destination_last_four: string | null;
          p_confirmed_at: string | null;
        };
        Returns: string;
      };
      record_dispute_refund_review: {
        Args: {
          p_dispute_id: string;
          p_admin_id: string;
          p_expected_updated_at: string | null;
          p_action: "refer" | "decline";
          p_amount?: number | null;
          p_reason?: string | null;
        };
        Returns: string;
      };
      reconcile_booking_payment: {
        Args: {
          p_payment_id: string;
          p_admin_id: string;
          p_expected_updated_at: string;
          p_action:
            | "record_settlement"
            | "attach_receipt"
            | "sync_booking"
            | "dismiss_no_charge"
            | "flag_for_review"
            | "add_note";
          p_reason: string;
          p_receipt_number?: string | null;
          p_amount?: number | null;
          p_currency?: string | null;
        };
        Returns: string;
      };
      review_booking_dispute: {
        Args: {
          p_dispute_id: string;
          p_admin_id: string;
          p_expected_updated_at: string | null;
          p_action: "investigate" | "resolve" | "close";
          p_resolution?: string | null;
        };
        Returns: boolean;
      };
      update_admin_feature_flag: {
        Args: {
          p_admin_id: string;
          p_flag_key: string;
          p_expected_revision: number;
          p_enabled: boolean;
          p_rollout_percentage: number;
          p_reason: string;
        };
        Returns: string;
      };
      request_my_account_erasure: {
        Args: { p_subject_id: string };
        Returns: string;
      };
      account_data_export_sections: {
        Args: { p_user_id: string };
        Returns: string[] | null;
      };
      build_account_data_export: {
        Args: {
          p_user_id: string;
          p_sections: string[];
          p_from?: string;
          p_to?: string;
        };
        Returns: Json;
      };
      list_admin_privacy_requests: {
        Args: {
          p_admin_id: string;
          p_status: string;
          p_before_requested_at?: string;
          p_before_id?: string;
          p_limit?: number;
        };
        Returns: {
          id: string;
          requested_at: string | null;
          erased_at: string | null;
        }[];
      };
      admin_privacy_case: {
        Args: { p_admin_id: string; p_subject_id: string };
        Returns: Json;
      };
      complete_admin_privacy_request: {
        Args: {
          p_admin_id: string;
          p_subject_id: string;
          p_expected_request: string;
          p_confirmation: string;
          p_reference: string;
        };
        Returns: string;
      };
      preview_admin_announcement: {
        Args: { p_admin_id: string; p_audience: string };
        Returns: number;
      };
      mutate_admin_announcement: {
        Args: {
          p_admin_id: string;
          p_action: string;
          p_announcement_id: string;
          p_title?: string | null;
          p_message?: string | null;
          p_audience?: string | null;
          p_expected_updated_at?: string | null;
          p_expected_recipient_count?: number | null;
        };
        Returns: Json;
      };
      get_admin_platform_analytics: {
        Args: { p_admin_id: string; p_from: string; p_to: string };
        Returns: Json;
      };
      record_marketplace_signal: {
        Args: { p_surface: string; p_event: string; p_device?: string };
        Returns: undefined;
      };
      get_admin_marketplace_signals: {
        Args: { p_admin_id: string; p_days: number };
        Returns: Json;
      };
      get_admin_marketplace_engagement: {
        Args: {
          p_admin_id: string;
          p_start: string;
          p_end: string;
          p_metric: string;
          p_surface?: string | null;
        };
        Returns: Json;
      };
      record_marketplace_journey: {
        Args: {
          p_surface: string;
          p_kind: string;
          p_bucket: string;
          p_value: number;
        };
        Returns: undefined;
      };
      get_admin_marketplace_journey: {
        Args: { p_admin_id: string; p_start: string; p_end: string };
        Returns: Json;
      };
      get_admin_marketplace_progression: {
        Args: { p_admin_id: string; p_start: string; p_end: string };
        Returns: Json;
      };
      record_marketplace_demand: {
        Args: {
          p_market: string;
          p_area: string;
          p_category: string;
          p_budget: string;
          p_outcome: string;
        };
        Returns: undefined;
      };
      get_admin_marketplace_demand: {
        Args: {
          p_admin_id: string;
          p_start: string;
          p_end: string;
          p_market: string;
          p_axis: string;
        };
        Returns: Json;
      };
      record_marketplace_experience: {
        Args: {
          p_surface: string;
          p_device: string;
          p_metric: string;
          p_bucket: string;
        };
        Returns: undefined;
      };
      get_admin_marketplace_experience: {
        Args: {
          p_admin_id: string;
          p_start: string;
          p_end: string;
          p_device?: string | null;
        };
        Returns: Json;
      };
      record_marketplace_growth: {
        Args: { p_kind: string; p_bucket: string };
        Returns: undefined;
      };
      get_admin_marketplace_growth: {
        Args: { p_admin_id: string; p_start: string; p_end: string };
        Returns: Json;
      };
      get_provider_marketplace_analytics: {
        Args: { p_actor_id: string; p_start: string; p_end: string };
        Returns: Json;
      };
      record_provider_marketplace_touch: {
        Args: { p_provider_id: string; p_metric: string };
        Returns: boolean;
      };
      get_landlord_marketplace_analytics: {
        Args: {
          p_actor_id: string;
          p_start: string;
          p_end: string;
          p_page?: number;
        };
        Returns: Json;
      };
      record_rental_marketplace_touch: {
        Args: { p_listing_id: string; p_metric: string };
        Returns: boolean;
      };
      list_admin_audit_events: {
        Args: {
          p_admin_id: string;
          p_family?: string;
          p_action?: string;
          p_reference_id?: string;
          p_actor_id?: string;
          p_from?: string;
          p_until?: string;
          p_before_at?: string;
          p_before_id?: string;
          p_limit?: number;
        };
        Returns: {
          id: string;
          occurred_at: string;
          family: string;
          action: string;
          subject_type: string;
          subject_id: string | null;
          actor_role: string | null;
          actor_id: string | null;
          previous_status: string | null;
          new_status: string | null;
          amount: number | null;
          currency: string | null;
        }[];
      };
      queue_provider_payout_dispatch: {
        Args: {
          p_payout_id: string;
          p_admin_id: string;
          p_expected_updated_at: string;
          p_merchant_id: string;
          p_channel_id: string;
          p_dispatch_key_id: string;
          p_read_key_id: string;
        };
        Returns: Json;
      };
      cancel_provider_payout_dispatch: {
        Args: {
          p_payout_id: string;
          p_admin_id: string;
          p_expected_updated_at: string;
        };
        Returns: Json;
      };
      request_provider_payout_recheck: {
        Args: {
          p_payout_id: string;
          p_admin_id: string;
          p_expected_updated_at: string;
        };
        Returns: Json;
      };
      get_provider_payout_dispatch: {
        Args: { p_payout_id: string; p_actor_id: string; p_admin: boolean };
        Returns: Json;
      };
      get_provider_payout_dispatches: {
        Args: { p_payout_ids: string[]; p_actor_id: string };
        Returns: Json;
      };
      claim_provider_payout_dispatch: {
        Args: {
          p_merchant_id: string;
          p_channel_id: string;
          p_dispatch_key_id: string;
          p_read_key_id: string;
          p_allow_dispatch?: boolean;
          p_limit?: number;
        };
        Returns: Json;
      };
      begin_provider_payout_dispatch: {
        Args: {
          p_merchant_id: string;
          p_channel_id: string;
          p_dispatch_key_id: string;
          p_read_key_id: string;
          p_payout_id: string;
          p_claim_token: string;
        };
        Returns: Json;
      };
      record_provider_payout_receipt: {
        Args: {
          p_payout_id: string;
          p_merchant_id: string;
          p_transaction_id: string;
          p_channel_id: string | null;
          p_amount: number;
          p_phone: string;
          p_receipt: string;
          p_created_at: string;
          p_occurred_at: string;
        };
        Returns: string;
      };
      get_provider_payout_receipt: {
        Args: { p_payout_id: string; p_merchant_id: string; p_transaction_id: string };
        Returns: Json;
      };
      finish_provider_payout_dispatch: {
        Args: {
          p_merchant_id: string;
          p_channel_id: string;
          p_dispatch_key_id: string;
          p_read_key_id: string;
          p_payout_id: string;
          p_claim_token: string;
          p_outcome: string;
          p_provider_id?: string | null;
          p_proof?: Json;
        };
        Returns: Json;
      };
      review_provider_payout: {
        Args: {
          p_payout_id: string;
          p_admin_id: string;
          p_expected_updated_at: string;
          p_action:
            | "add_note"
            | "flag_for_review"
            | "clear_flag"
            | "record_paid"
            | "record_no_transfer";
          p_reason: string;
          p_evidence_reference?: string | null;
          p_amount?: number | null;
          p_destination_last_four?: string | null;
          p_statement_confirmed?: boolean;
        };
        Returns: string;
      };
      file_booking_dispute: {
        Args: {
          p_booking_id: string;
          p_customer_id: string;
          p_dispute_id: string;
          p_dispute_type: string;
          p_description: string;
          p_desired_resolution: string;
          p_evidence_paths?: string[];
        };
        Returns: {
          outcome: string;
          dispute_id: string | null;
          provider_id: string | null;
          service_id: string | null;
        }[];
      };
      search_published_service_catalog: {
        Args: {
          p_limit?: number;
          p_query: string;
        };
        Returns: {
          id: string;
          name: string;
          category_id: string;
          category_name: string;
          category_slug: string;
          subcategory_id: string | null;
          subcategory_name: string | null;
          subcategory_slug: string | null;
        }[];
      };
      save_service_catalog_entry: {
        Args: {
          p_admin_id: string;
          p_expected_updated_at?: string;
          p_id?: string;
          p_kind: string;
          p_values: Json;
        };
        Returns: string | null;
      };
      set_service_provider_account_status: {
        Args: {
          p_admin_id: string;
          p_expected_status: string;
          p_expected_status_changed_at?: string;
          p_provider_id: string;
          p_reason: string;
          p_target_status: string;
        };
        Returns: boolean;
      };
      report_service_review: {
        Args: {
          p_review_id: string;
          p_reporter_id: string;
          p_reason: string;
        };
        Returns: boolean;
      };
      review_provider_verification: {
        Args: {
          p_provider_id: string;
          p_reviewer_id: string;
          p_submitted_at: string;
          p_reasons?: Json;
        };
        Returns: boolean;
      };
      submit_provider_verification: {
        Args: {
          p_provider_id: string;
          p_user_id: string;
          p_document_ids: string[];
          p_booking_id?: string;
        };
        Returns: boolean;
      };
      verify_provider_phone: {
        Args: { p_code: string; p_phone: string; p_user_id: string };
        Returns: Json;
      };
      active_min_job_amount: {
        Args: { p_at?: string; p_currency?: string; p_scope?: string };
        Returns: number;
      };
      auto_confirm_completed_bookings: { Args: never; Returns: number };
      calculate_provider_profile_completion: {
        Args: { p_provider_id: string };
        Returns: number;
      };
      check_capacity_availability: {
        Args: {
          p_from: string;
          p_provider_id: string;
          p_service_id: string;
          p_to: string;
          p_units_needed?: number;
        };
        Returns: {
          available: boolean;
          available_units: number;
          current_usage: number;
          max_capacity: number;
        }[];
      };
      check_emergency_eligibility: {
        Args: { p_provider_id: string; p_service_id: string };
        Returns: {
          current_usage: number;
          eligible: boolean;
          emergency_max: number;
          reason: string;
          regular_max: number;
        }[];
      };
      check_provider_availability_interval: {
        Args: {
          p_busy_from: string;
          p_busy_to: string;
          p_is_emergency?: boolean;
          p_provider_id: string;
          p_service_id: string;
        };
        Returns: boolean;
      };
      check_provider_can_accept: {
        Args: {
          p_busy_from: string;
          p_busy_to: string;
          p_exclude_booking_id?: string;
          p_is_emergency?: boolean;
          p_provider_id: string;
          p_service_id: string;
        };
        Returns: {
          availability_ok: boolean;
          can_accept: boolean;
          capacity_ok: boolean;
          reason: string;
        }[];
      };
      check_provider_can_accept_v2: {
        Args: {
          p_busy_from: string;
          p_busy_to: string;
          p_is_emergency?: boolean;
          p_provider_id: string;
          p_service_id: string;
        };
        Returns: {
          availability_ok: boolean;
          can_accept: boolean;
          capacity_ok: boolean;
          reason: string;
        }[];
      };
      check_provider_capacity: {
        Args: {
          p_is_emergency?: boolean;
          p_provider_id: string;
          p_scheduled_start: string;
          p_service_id: string;
        };
        Returns: {
          available_slots: number;
          capacity_available: boolean;
          current_bookings: number;
          max_bookings: number;
          reason: string;
        }[];
      };
      check_provider_capacity_locked: {
        Args: {
          p_busy_from: string;
          p_busy_to: string;
          p_exclude_booking_id?: string;
          p_is_emergency?: boolean;
          p_provider_id: string;
          p_service_id: string;
        };
        Returns: {
          available_slots: number;
          capacity_available: boolean;
          current_bookings: number;
          max_bookings: number;
          reason: string;
        }[];
      };
      check_provider_capacity_with_units: {
        Args: {
          p_busy_from: string;
          p_busy_to: string;
          p_is_emergency?: boolean;
          p_provider_id: string;
          p_service_id: string;
        };
        Returns: {
          available_slots: number;
          capacity_available: boolean;
          current_bookings: number;
          max_bookings: number;
          reason: string;
        }[];
      };
      cleanup_old_notifications: { Args: never; Returns: number };
      commission_bands_active: {
        Args: { p_at?: string; p_currency?: string; p_scope?: string };
        Returns: {
          max_job_cents: number;
          min_job_cents: number;
          rate_bps: number;
        }[];
      };
      commission_breakdown: {
        Args: {
          p_at?: string;
          p_currency?: string;
          p_scope?: string;
          p_total: number;
        };
        Returns: {
          config_id: string;
          config_version: number;
          currency: string;
          max_fee_cents: number;
          min_fee_cents: number;
          min_job_amount_cents: number;
          platform_fee_cents: number;
          provider_amount_cents: number;
          rate_bps: number;
          total_cents: number;
        }[];
      };
      commission_config_active: {
        Args: { p_at?: string; p_currency?: string; p_scope?: string };
        Returns: {
          created_at: string;
          created_by: string | null;
          currency: string;
          effective: unknown;
          id: string;
          max_fee_cents: number | null;
          min_fee_cents: number;
          min_job_amount_cents: number;
          notes: string | null;
          rate_bps: number;
          scope: string;
          version: number;
        }[];
        SetofOptions: {
          from: "*";
          to: "commission_config";
          isOneToOne: false;
          isSetofReturn: true;
        };
      };
      apply_booking_palpluss_transaction: {
        Args: {
          p_amount: number;
          p_channel_id: string | null;
          p_currency: string;
          p_phone: string | null;
          p_receipt?: string;
          p_reference: string;
          p_status: string;
          p_transaction_id: string;
        };
        Returns: Json;
      };
      claim_booking_palpluss_recovery: {
        Args: Record<PropertyKey, never>;
        Returns: {
          palpluss_channel_id: string | null;
          palpluss_reference: string | null;
          palpluss_transaction_id: string | null;
        }[];
      };
      commission_fee_cents: {
        Args: {
          p_max_fee_cents: number;
          p_min_fee_cents: number;
          p_min_job_amount_cents?: number;
          p_rate_bps: number;
          p_total_cents: number;
        };
        Returns: number;
      };
      commission_to_cents: { Args: { p_amount: number }; Returns: number };
      complete_commitment: { Args: { p_booking_id: string }; Returns: boolean };
      create_booking_with_capacity_check: {
        Args: {
          p_booking_flow_type: Database["public"]["Enums"]["booking_flow_type"];
          p_busy_from: string;
          p_busy_to: string;
          p_customer_id: string;
          p_is_emergency?: boolean;
          p_provider_id: string;
          p_service_id: string;
          p_service_type_id: string;
        };
        Returns: string;
      };
      create_commitment_and_confirm_booking: {
        Args: {
          p_booking_id: string;
          p_committed_from: string;
          p_committed_to: string;
          p_concurrent_units_reserved?: number;
        };
        Returns: string;
      };
      create_tenancy: {
        Args: { p_lease: Json; p_tenant: Json; p_unit_id: string };
        Returns: Json;
      };
      credit_provider_wallet: {
        Args: { p_amount: number; p_provider_id: string };
        Returns: undefined;
      };
      current_user_has_role: { Args: { p_role: string }; Returns: boolean };
      current_user_has_verified_role: {
        Args: { p_role: string };
        Returns: boolean;
      };
      debit_provider_wallet: {
        Args: { p_amount: number; p_provider_id: string };
        Returns: undefined;
      };
      derive_primary_role: { Args: { p_user_id: string }; Returns: string };
      erase_account: {
        Args: { p_reason: string; p_user_id: string };
        Returns: Json;
      };
      expire_phone_verifications: { Args: never; Returns: number };
      expire_stale_booking_payments: {
        Args: { p_booking_id?: string; p_older_than?: string };
        Returns: number;
      };
      fail_booking_payment: {
        Args: {
          p_payment_id: string;
          p_result_code: number;
          p_result_desc: string;
        };
        Returns: Json;
      };
      find_listing_by_id_prefix: {
        Args: { id_prefix: string };
        Returns: {
          area: string;
          bedrooms: number;
          city: string;
          cover_photo: string;
          currency: string;
          description: string;
          id: string;
          property_type: string;
          rent_amount: number;
          title: string;
        }[];
      };
      get_building_stats: { Args: { p_building_id: string }; Returns: Json };
      get_landlord_portfolio_stats: {
        Args: { p_landlord_id: string };
        Returns: Json;
      };
      get_lease_landlord: { Args: { p_lease_id: string }; Returns: string };
      get_listing_display_metrics: {
        Args: { p_listing_id: string };
        Returns: Json;
      };
      get_platform_stats: {
        Args: Record<PropertyKey, never>;
        Returns: {
          active_categories: number;
          average_rating: number | null;
          completed_jobs: number;
          verified_providers: number;
        }[];
      };
      get_unit_payment_history: {
        Args: { p_months?: number; p_unit_id: string };
        Returns: {
          month_year: string;
          payment_status: string;
          rent_due: number;
          rent_paid: number;
        }[];
      };
      get_unread_notification_count: {
        Args: { p_user_id: string };
        Returns: number;
      };
      get_user_roles: { Args: { p_user_id: string }; Returns: string[] };
      grant_admin_role: {
        Args: { p_reason: string; p_user_id: string };
        Returns: Json;
      };
      increment_listing_views: {
        Args: { listing_id: string };
        Returns: undefined;
      };
      mark_all_notifications_read: { Args: never; Returns: undefined };
      mark_notification_read: {
        Args: { p_notification_id: string };
        Returns: undefined;
      };
      match_listing_to_alerts: {
        Args: { p_listing_id: string };
        Returns: {
          alert_id: string;
          email: string;
          phone: string;
        }[];
      };
      provision_identity: {
        Args: {
          p_avatar_url?: string;
          p_email: string;
          p_full_name?: string;
          p_phone?: string;
          p_role?: string;
        };
        Returns: Json;
      };
      save_provider_profile_areas: {
        Args: {
          p_provider_id: string;
          p_base_id: string;
          p_area_ids: string[];
          p_radius: number;
        };
        Returns: undefined;
      };
      save_provider_working_hours: {
        Args: {
          p_provider_id: string;
          p_intervals: Json;
          p_emergency_available: boolean;
          p_surcharge_type: string | null;
          p_surcharge_amount: number | null;
          p_response_time: string;
        };
        Returns: undefined;
      };
      release_commitment: {
        Args: { p_booking_id: string; p_reason: string };
        Returns: boolean;
      };
      request_phone_otp: {
        Args: {
          p_expiry_minutes?: number;
          p_max_sends?: number;
          p_phone: string;
          p_user_id: string;
          p_window_minutes?: number;
        };
        Returns: Json;
      };
      request_provider_payout: {
        Args: {
          p_amount: number;
          p_mpesa_phone: string;
          p_payout_method: string;
          p_provider_id: string;
          p_reference: string;
        };
        Returns: Json;
      };
      revoke_admin_role: {
        Args: { p_reason: string; p_user_id: string };
        Returns: Json;
      };
      set_config: { Args: { setting: string; value: string }; Returns: string };
      reject_booking_palpluss_start: {
        Args: { p_payment_id: string };
        Returns: boolean;
      };
      reserve_booking_palpluss_payment: {
        Args: {
          p_booking_id: string;
          p_channel_id: string;
          p_customer_id: string;
          p_idempotency_key: string;
          p_phone: string;
          p_reference: string;
        };
        Returns: Json;
      };
      settle_booking_payment: {
        Args: {
          p_claimed_amount?: number;
          p_operator_id?: string;
          p_payment_id: string;
          p_receipt_number?: string;
          p_result_code?: number;
          p_result_desc?: string;
          p_verified_by?: string;
        };
        Returns: Json;
      };
      user_has_role: {
        Args: { p_role: string; p_user_id: string };
        Returns: boolean;
      };
      verify_phone_otp: {
        Args: { p_code: string; p_phone: string; p_user_id: string };
        Returns: Json;
      };
      weekly_household_laundry_account_active: {
        Args: { p_actor_id: string };
        Returns: boolean;
      };
      weekly_household_laundry_confirmed: {
        Args: { p_booking_id: string };
        Returns: boolean;
      };
      weekly_household_laundry_slot: {
        Args: { p_initial_at: string; p_sequence: number };
        Returns: string;
      };
      write_weekly_household_laundry_visit: {
        Args: {
          p_customer_id: string;
          p_item_description: string;
          p_location_id: string;
          p_offer_id: string;
          p_parent_booking_id: string | null;
          p_pickup_end: string;
          p_pickup_start: string;
          p_quantity: number;
          p_return_end: string;
          p_return_start: string;
          p_sequence: number;
        };
        Returns: string;
      };
    };
    Enums: {
      booking_flow_type:
        | "emergency"
        | "standard"
        | "delivery"
        | "project"
        | "personal";
      booking_status:
        | "draft"
        | "submitted"
        | "provider_viewed"
        | "quote_pending"
        | "quote_sent"
        | "quote_accepted"
        | "quote_rejected"
        | "confirmed"
        | "scheduled"
        | "in_progress"
        | "completed"
        | "partially_completed"
        | "requires_followup"
        | "provider_no_show"
        | "customer_no_show"
        | "customer_confirmed"
        | "payment_pending"
        | "payment_failed"
        | "cancelled_customer"
        | "cancelled_provider"
        | "needs_reassignment"
        | "abandoned"
        | "disputed"
        | "rework_required"
        | "resolved";
      capacity_scope_type: "per_service" | "provider_wide";
      damage_risk_level: "low" | "medium" | "high" | "critical";
      dispute_severity: "low" | "medium" | "high";
      location_type:
        | "home"
        | "office"
        | "public_place"
        | "in_vehicle"
        | "other";
      payment_method_type: "mpesa" | "card" | "cash" | "bank_transfer";
      payment_transaction_status:
        | "pending"
        | "processing"
        | "completed"
        | "failed"
        | "cancelled"
        | "refunded";
      payout_status:
        | "pending"
        | "processing"
        | "completed"
        | "failed"
        | "cancelled";
      pricing_component_type:
        | "base"
        | "unit"
        | "time"
        | "distance"
        | "pass_through";
      pricing_type:
        | "fixed"
        | "starting_from"
        | "per_unit"
        | "quote_only"
        | "hourly"
        | "daily";
      property_type:
        | "apartment"
        | "house"
        | "townhouse"
        | "villa"
        | "office"
        | "commercial"
        | "warehouse"
        | "land"
        | "other";
      review_rating: "1" | "2" | "3" | "4" | "5";
      verification_level:
        | "basic"
        | "standard"
        | "certified"
        | "background_checked";
      verification_status:
        | "draft"
        | "not_started"
        | "pending"
        | "under_review"
        | "verified"
        | "revoked"
        | "rejected"
        | "resubmitted"
        | "expired";
    };
    CompositeTypes: {
      [_ in never]: never;
    };
  };
};

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">;

type DefaultSchema = DatabaseWithoutInternals[Extract<
  keyof Database,
  "public"
>];

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R;
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R;
      }
      ? R
      : never
    : never;

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I;
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I;
      }
      ? I
      : never
    : never;

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U;
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U;
      }
      ? U
      : never
    : never;

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never;

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never;

export const Constants = {
  public: {
    Enums: {
      booking_flow_type: [
        "emergency",
        "standard",
        "delivery",
        "project",
        "personal",
      ],
      booking_status: [
        "draft",
        "submitted",
        "provider_viewed",
        "quote_pending",
        "quote_sent",
        "quote_accepted",
        "quote_rejected",
        "confirmed",
        "scheduled",
        "in_progress",
        "completed",
        "partially_completed",
        "requires_followup",
        "provider_no_show",
        "customer_no_show",
        "customer_confirmed",
        "payment_pending",
        "payment_failed",
        "cancelled_customer",
        "cancelled_provider",
        "needs_reassignment",
        "abandoned",
        "disputed",
        "rework_required",
        "resolved",
      ],
      capacity_scope_type: ["per_service", "provider_wide"],
      damage_risk_level: ["low", "medium", "high", "critical"],
      dispute_severity: ["low", "medium", "high"],
      location_type: ["home", "office", "public_place", "in_vehicle", "other"],
      payment_method_type: ["mpesa", "card", "cash", "bank_transfer"],
      payment_transaction_status: [
        "pending",
        "processing",
        "completed",
        "failed",
        "cancelled",
        "refunded",
      ],
      payout_status: [
        "pending",
        "processing",
        "completed",
        "failed",
        "cancelled",
      ],
      pricing_component_type: [
        "base",
        "unit",
        "time",
        "distance",
        "pass_through",
      ],
      pricing_type: [
        "fixed",
        "starting_from",
        "per_unit",
        "quote_only",
        "hourly",
        "daily",
      ],
      property_type: [
        "apartment",
        "house",
        "townhouse",
        "villa",
        "office",
        "commercial",
        "warehouse",
        "land",
        "other",
      ],
      review_rating: ["1", "2", "3", "4", "5"],
      verification_level: [
        "basic",
        "standard",
        "certified",
        "background_checked",
      ],
      verification_status: [
        "draft",
        "not_started",
        "pending",
        "under_review",
        "verified",
        "revoked",
        "rejected",
        "resubmitted",
        "expired",
      ],
    },
  },
} as const;
