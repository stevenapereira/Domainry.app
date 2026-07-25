export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "14.5"
  }
  public: {
    Tables: {
      affiliate_postback_logs: {
        Row: {
          amount_cents: number | null
          created_at: string
          currency: string | null
          error: string | null
          external_ref: string | null
          http_status: number
          id: string
          idempotency_key: string | null
          ip_hash: string | null
          matched_count: number
          method: string
          parsed_params: Json | null
          raw_body: string | null
          raw_query: Json | null
          registrar: string | null
          sid: string | null
          status: string
          url: string
          user_agent: string | null
        }
        Insert: {
          amount_cents?: number | null
          created_at?: string
          currency?: string | null
          error?: string | null
          external_ref?: string | null
          http_status: number
          id?: string
          idempotency_key?: string | null
          ip_hash?: string | null
          matched_count?: number
          method: string
          parsed_params?: Json | null
          raw_body?: string | null
          raw_query?: Json | null
          registrar?: string | null
          sid?: string | null
          status: string
          url: string
          user_agent?: string | null
        }
        Update: {
          amount_cents?: number | null
          created_at?: string
          currency?: string | null
          error?: string | null
          external_ref?: string | null
          http_status?: number
          id?: string
          idempotency_key?: string | null
          ip_hash?: string | null
          matched_count?: number
          method?: string
          parsed_params?: Json | null
          raw_body?: string | null
          raw_query?: Json | null
          registrar?: string | null
          sid?: string | null
          status?: string
          url?: string
          user_agent?: string | null
        }
        Relationships: []
      }
      affiliate_validation_runs: {
        Row: {
          actor_id: string | null
          created_at: string
          detected: boolean
          effective_id_masked: string | null
          effective_source: string
          id: string
          issue_type: string
          marker: string | null
          message: string | null
          registrar: string
          run_id: string
          sample_domain: string
          sample_url: string
        }
        Insert: {
          actor_id?: string | null
          created_at?: string
          detected?: boolean
          effective_id_masked?: string | null
          effective_source: string
          id?: string
          issue_type: string
          marker?: string | null
          message?: string | null
          registrar: string
          run_id: string
          sample_domain: string
          sample_url: string
        }
        Update: {
          actor_id?: string | null
          created_at?: string
          detected?: boolean
          effective_id_masked?: string | null
          effective_source?: string
          id?: string
          issue_type?: string
          marker?: string | null
          message?: string | null
          registrar?: string
          run_id?: string
          sample_domain?: string
          sample_url?: string
        }
        Relationships: []
      }
      analytics_events: {
        Row: {
          bot: boolean
          created_at: string
          event_name: string
          id: string
          path: string | null
          properties: Json
          session_id: string | null
          source: string | null
          user_id: string | null
        }
        Insert: {
          bot?: boolean
          created_at?: string
          event_name: string
          id?: string
          path?: string | null
          properties?: Json
          session_id?: string | null
          source?: string | null
          user_id?: string | null
        }
        Update: {
          bot?: boolean
          created_at?: string
          event_name?: string
          id?: string
          path?: string | null
          properties?: Json
          session_id?: string | null
          source?: string | null
          user_id?: string | null
        }
        Relationships: []
      }
      app_user_connections: {
        Row: {
          connection_key_ciphertext: string
          connector_id: string
          created_at: string
          id: string
          updated_at: string
          user_id: string
        }
        Insert: {
          connection_key_ciphertext: string
          connector_id: string
          created_at?: string
          id?: string
          updated_at?: string
          user_id: string
        }
        Update: {
          connection_key_ciphertext?: string
          connector_id?: string
          created_at?: string
          id?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      auction_events: {
        Row: {
          actor_id: string | null
          auction_id: string
          created_at: string
          event_type: string
          id: string
          payload: Json
        }
        Insert: {
          actor_id?: string | null
          auction_id: string
          created_at?: string
          event_type: string
          id?: string
          payload?: Json
        }
        Update: {
          actor_id?: string | null
          auction_id?: string
          created_at?: string
          event_type?: string
          id?: string
          payload?: Json
        }
        Relationships: [
          {
            foreignKeyName: "auction_events_auction_id_fkey"
            columns: ["auction_id"]
            isOneToOne: false
            referencedRelation: "auctions"
            referencedColumns: ["id"]
          },
        ]
      }
      auction_notifications: {
        Row: {
          auction_id: string
          body: string | null
          created_at: string
          id: string
          kind: string
          listing_id: string | null
          metadata: Json
          read_at: string | null
          title: string
          user_id: string
        }
        Insert: {
          auction_id: string
          body?: string | null
          created_at?: string
          id?: string
          kind: string
          listing_id?: string | null
          metadata?: Json
          read_at?: string | null
          title: string
          user_id: string
        }
        Update: {
          auction_id?: string
          body?: string | null
          created_at?: string
          id?: string
          kind?: string
          listing_id?: string | null
          metadata?: Json
          read_at?: string | null
          title?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "auction_notifications_auction_id_fkey"
            columns: ["auction_id"]
            isOneToOne: false
            referencedRelation: "auctions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "auction_notifications_listing_id_fkey"
            columns: ["listing_id"]
            isOneToOne: false
            referencedRelation: "listings"
            referencedColumns: ["id"]
          },
        ]
      }
      auctions: {
        Row: {
          bid_count: number
          canceled_by: string | null
          canceled_reason: string | null
          created_at: string
          current_bid: number | null
          current_bidder_id: string | null
          ended: boolean
          ends_at: string
          extend_count: number
          id: string
          last_extended_at: string | null
          listing_id: string
          min_increment: number
          paid_at: string | null
          payment_deadline_at: string | null
          reserve_met: boolean
          reserve_price: number | null
          second_chance_bidder_id: string | null
          second_chance_offered_at: string | null
          starting_bid: number
          starts_at: string
          state: string
          timezone: string | null
          updated_at: string
          winner_id: string | null
        }
        Insert: {
          bid_count?: number
          canceled_by?: string | null
          canceled_reason?: string | null
          created_at?: string
          current_bid?: number | null
          current_bidder_id?: string | null
          ended?: boolean
          ends_at: string
          extend_count?: number
          id?: string
          last_extended_at?: string | null
          listing_id: string
          min_increment?: number
          paid_at?: string | null
          payment_deadline_at?: string | null
          reserve_met?: boolean
          reserve_price?: number | null
          second_chance_bidder_id?: string | null
          second_chance_offered_at?: string | null
          starting_bid: number
          starts_at?: string
          state?: string
          timezone?: string | null
          updated_at?: string
          winner_id?: string | null
        }
        Update: {
          bid_count?: number
          canceled_by?: string | null
          canceled_reason?: string | null
          created_at?: string
          current_bid?: number | null
          current_bidder_id?: string | null
          ended?: boolean
          ends_at?: string
          extend_count?: number
          id?: string
          last_extended_at?: string | null
          listing_id?: string
          min_increment?: number
          paid_at?: string | null
          payment_deadline_at?: string | null
          reserve_met?: boolean
          reserve_price?: number | null
          second_chance_bidder_id?: string | null
          second_chance_offered_at?: string | null
          starting_bid?: number
          starts_at?: string
          state?: string
          timezone?: string | null
          updated_at?: string
          winner_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "auctions_listing_id_fkey"
            columns: ["listing_id"]
            isOneToOne: true
            referencedRelation: "listings"
            referencedColumns: ["id"]
          },
        ]
      }
      audit_filter_presets: {
        Row: {
          created_at: string
          filters: Json
          id: string
          name: string
          updated_at: string
          user_id: string
        }
        Insert: {
          created_at?: string
          filters?: Json
          id?: string
          name: string
          updated_at?: string
          user_id: string
        }
        Update: {
          created_at?: string
          filters?: Json
          id?: string
          name?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      audit_logs: {
        Row: {
          action: string
          actor_email: string | null
          actor_id: string | null
          category: string
          created_at: string
          details: Json
          id: string
          ip: string | null
          target_id: string | null
          target_type: string | null
          user_agent: string | null
        }
        Insert: {
          action: string
          actor_email?: string | null
          actor_id?: string | null
          category: string
          created_at?: string
          details?: Json
          id?: string
          ip?: string | null
          target_id?: string | null
          target_type?: string | null
          user_agent?: string | null
        }
        Update: {
          action?: string
          actor_email?: string | null
          actor_id?: string | null
          category?: string
          created_at?: string
          details?: Json
          id?: string
          ip?: string | null
          target_id?: string | null
          target_type?: string | null
          user_agent?: string | null
        }
        Relationships: []
      }
      backup_event_log: {
        Row: {
          created_at: string
          current_item: string | null
          id: number
          job_id: string
          kind: string
          message: string | null
          phase: string | null
          processed_items: number | null
          processed_objects: number | null
          processed_rows: number | null
          total_items: number | null
          total_objects: number | null
          total_rows: number | null
        }
        Insert: {
          created_at?: string
          current_item?: string | null
          id?: number
          job_id: string
          kind: string
          message?: string | null
          phase?: string | null
          processed_items?: number | null
          processed_objects?: number | null
          processed_rows?: number | null
          total_items?: number | null
          total_objects?: number | null
          total_rows?: number | null
        }
        Update: {
          created_at?: string
          current_item?: string | null
          id?: number
          job_id?: string
          kind?: string
          message?: string | null
          phase?: string | null
          processed_items?: number | null
          processed_objects?: number | null
          processed_rows?: number | null
          total_items?: number | null
          total_objects?: number | null
          total_rows?: number | null
        }
        Relationships: []
      }
      backup_progress: {
        Row: {
          cancel_requested: boolean
          cancel_requested_at: string | null
          cancel_requested_by: string | null
          current_item: string | null
          job_id: string
          message: string | null
          phase: string
          processed_items: number
          processed_objects: number
          processed_rows: number
          started_at: string
          total_items: number
          total_objects: number
          total_rows: number
          updated_at: string
        }
        Insert: {
          cancel_requested?: boolean
          cancel_requested_at?: string | null
          cancel_requested_by?: string | null
          current_item?: string | null
          job_id: string
          message?: string | null
          phase?: string
          processed_items?: number
          processed_objects?: number
          processed_rows?: number
          started_at?: string
          total_items?: number
          total_objects?: number
          total_rows?: number
          updated_at?: string
        }
        Update: {
          cancel_requested?: boolean
          cancel_requested_at?: string | null
          cancel_requested_by?: string | null
          current_item?: string | null
          job_id?: string
          message?: string | null
          phase?: string
          processed_items?: number
          processed_objects?: number
          processed_rows?: number
          started_at?: string
          total_items?: number
          total_objects?: number
          total_rows?: number
          updated_at?: string
        }
        Relationships: []
      }
      backup_retention_runs: {
        Row: {
          created_at: string
          deleted_count: number
          deleted_paths: Json
          error: string | null
          id: string
          policy: Json
          scanned_count: number
          trigger_source: string
          triggered_by: string | null
        }
        Insert: {
          created_at?: string
          deleted_count?: number
          deleted_paths?: Json
          error?: string | null
          id?: string
          policy?: Json
          scanned_count?: number
          trigger_source?: string
          triggered_by?: string | null
        }
        Update: {
          created_at?: string
          deleted_count?: number
          deleted_paths?: Json
          error?: string | null
          id?: string
          policy?: Json
          scanned_count?: number
          trigger_source?: string
          triggered_by?: string | null
        }
        Relationships: []
      }
      banner_paid_slot_audit: {
        Row: {
          action: string
          actor_id: string | null
          created_at: string
          currency: string | null
          days_changed: number | null
          domain: string
          id: string
          label_price: number | null
          new_ends_at: string | null
          note: string | null
          previous_ends_at: string | null
          slot_id: string | null
          starts_at: string | null
        }
        Insert: {
          action: string
          actor_id?: string | null
          created_at?: string
          currency?: string | null
          days_changed?: number | null
          domain: string
          id?: string
          label_price?: number | null
          new_ends_at?: string | null
          note?: string | null
          previous_ends_at?: string | null
          slot_id?: string | null
          starts_at?: string | null
        }
        Update: {
          action?: string
          actor_id?: string | null
          created_at?: string
          currency?: string | null
          days_changed?: number | null
          domain?: string
          id?: string
          label_price?: number | null
          new_ends_at?: string | null
          note?: string | null
          previous_ends_at?: string | null
          slot_id?: string | null
          starts_at?: string | null
        }
        Relationships: []
      }
      banner_rotation_audit: {
        Row: {
          actor_id: string | null
          created_at: string
          eligible: Json
          fallback: Json | null
          id: string
          kind: string
          note: string | null
          previous_settings: Json | null
          rotation: Json
          settings: Json
        }
        Insert: {
          actor_id?: string | null
          created_at?: string
          eligible?: Json
          fallback?: Json | null
          id?: string
          kind: string
          note?: string | null
          previous_settings?: Json | null
          rotation?: Json
          settings?: Json
        }
        Update: {
          actor_id?: string | null
          created_at?: string
          eligible?: Json
          fallback?: Json | null
          id?: string
          kind?: string
          note?: string | null
          previous_settings?: Json | null
          rotation?: Json
          settings?: Json
        }
        Relationships: []
      }
      banner_simulator_presets: {
        Row: {
          created_at: string
          id: string
          name: string
          payload: Json
          updated_at: string
          user_id: string
        }
        Insert: {
          created_at?: string
          id?: string
          name: string
          payload: Json
          updated_at?: string
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          name?: string
          payload?: Json
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      bid_failure_log: {
        Row: {
          actor_id: string | null
          auction_id: string | null
          bid_cid: string | null
          code: string | null
          created_at: string
          decision: string
          id: string
          kind: string | null
          raw_message: string | null
          request_cid: string | null
          rule: string
          rule_detail: string | null
          source: string
          status: number | null
        }
        Insert: {
          actor_id?: string | null
          auction_id?: string | null
          bid_cid?: string | null
          code?: string | null
          created_at?: string
          decision: string
          id?: string
          kind?: string | null
          raw_message?: string | null
          request_cid?: string | null
          rule: string
          rule_detail?: string | null
          source: string
          status?: number | null
        }
        Update: {
          actor_id?: string | null
          auction_id?: string | null
          bid_cid?: string | null
          code?: string | null
          created_at?: string
          decision?: string
          id?: string
          kind?: string | null
          raw_message?: string | null
          request_cid?: string | null
          rule?: string
          rule_detail?: string | null
          source?: string
          status?: number | null
        }
        Relationships: []
      }
      bid_idempotency: {
        Row: {
          auction_id: string
          bidder_id: string
          completed_at: string | null
          created_at: string
          key: string
          result: Json | null
        }
        Insert: {
          auction_id: string
          bidder_id: string
          completed_at?: string | null
          created_at?: string
          key: string
          result?: Json | null
        }
        Update: {
          auction_id?: string
          bidder_id?: string
          completed_at?: string | null
          created_at?: string
          key?: string
          result?: Json | null
        }
        Relationships: [
          {
            foreignKeyName: "bid_idempotency_auction_id_fkey"
            columns: ["auction_id"]
            isOneToOne: false
            referencedRelation: "auctions"
            referencedColumns: ["id"]
          },
        ]
      }
      bidder_bans: {
        Row: {
          auction_id: string | null
          created_at: string
          created_by: string | null
          id: string
          reason: string | null
          user_id: string
        }
        Insert: {
          auction_id?: string | null
          created_at?: string
          created_by?: string | null
          id?: string
          reason?: string | null
          user_id: string
        }
        Update: {
          auction_id?: string | null
          created_at?: string
          created_by?: string | null
          id?: string
          reason?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "bidder_bans_auction_id_fkey"
            columns: ["auction_id"]
            isOneToOne: false
            referencedRelation: "auctions"
            referencedColumns: ["id"]
          },
        ]
      }
      bids: {
        Row: {
          amount: number
          auction_id: string
          bidder_id: string
          created_at: string
          id: string
          is_auto: boolean
          max_amount: number | null
        }
        Insert: {
          amount: number
          auction_id: string
          bidder_id: string
          created_at?: string
          id?: string
          is_auto?: boolean
          max_amount?: number | null
        }
        Update: {
          amount?: number
          auction_id?: string
          bidder_id?: string
          created_at?: string
          id?: string
          is_auto?: boolean
          max_amount?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "bids_auction_id_fkey"
            columns: ["auction_id"]
            isOneToOne: false
            referencedRelation: "auctions"
            referencedColumns: ["id"]
          },
        ]
      }
      blog_categories: {
        Row: {
          created_at: string
          id: string
          name: string
          slug: string
          sort_order: number
          updated_at: string
        }
        Insert: {
          created_at?: string
          id?: string
          name: string
          slug: string
          sort_order?: number
          updated_at?: string
        }
        Update: {
          created_at?: string
          id?: string
          name?: string
          slug?: string
          sort_order?: number
          updated_at?: string
        }
        Relationships: []
      }
      blog_news_runs: {
        Row: {
          created_at: string
          details: Json | null
          duration_ms: number | null
          error_message: string | null
          id: string
          inserted_count: number
          skipped_count: number
          source_count: number
          status: string
          triggered_by: string
        }
        Insert: {
          created_at?: string
          details?: Json | null
          duration_ms?: number | null
          error_message?: string | null
          id?: string
          inserted_count?: number
          skipped_count?: number
          source_count?: number
          status: string
          triggered_by?: string
        }
        Update: {
          created_at?: string
          details?: Json | null
          duration_ms?: number | null
          error_message?: string | null
          id?: string
          inserted_count?: number
          skipped_count?: number
          source_count?: number
          status?: string
          triggered_by?: string
        }
        Relationships: []
      }
      blog_post_metrics: {
        Row: {
          post_id: string
          thumbs_down: number
          thumbs_up: number
          updated_at: string
          views: number
        }
        Insert: {
          post_id: string
          thumbs_down?: number
          thumbs_up?: number
          updated_at?: string
          views?: number
        }
        Update: {
          post_id?: string
          thumbs_down?: number
          thumbs_up?: number
          updated_at?: string
          views?: number
        }
        Relationships: [
          {
            foreignKeyName: "blog_post_metrics_post_id_fkey"
            columns: ["post_id"]
            isOneToOne: true
            referencedRelation: "blog_posts"
            referencedColumns: ["id"]
          },
        ]
      }
      blog_post_reactions: {
        Row: {
          created_at: string
          id: string
          post_id: string
          reaction: string
          session_hash: string
        }
        Insert: {
          created_at?: string
          id?: string
          post_id: string
          reaction: string
          session_hash: string
        }
        Update: {
          created_at?: string
          id?: string
          post_id?: string
          reaction?: string
          session_hash?: string
        }
        Relationships: [
          {
            foreignKeyName: "blog_post_reactions_post_id_fkey"
            columns: ["post_id"]
            isOneToOne: false
            referencedRelation: "blog_posts"
            referencedColumns: ["id"]
          },
        ]
      }
      blog_posts: {
        Row: {
          author_id: string | null
          auto_regen_paused: boolean
          body: string
          category_id: string | null
          cover_image_url: string | null
          created_at: string
          excerpt: string | null
          id: string
          published: boolean
          published_at: string | null
          scheduled_publish_at: string | null
          seo_description: string | null
          seo_title: string | null
          slug: string
          source_url: string | null
          title: string
          updated_at: string
        }
        Insert: {
          author_id?: string | null
          auto_regen_paused?: boolean
          body?: string
          category_id?: string | null
          cover_image_url?: string | null
          created_at?: string
          excerpt?: string | null
          id?: string
          published?: boolean
          published_at?: string | null
          scheduled_publish_at?: string | null
          seo_description?: string | null
          seo_title?: string | null
          slug: string
          source_url?: string | null
          title: string
          updated_at?: string
        }
        Update: {
          author_id?: string | null
          auto_regen_paused?: boolean
          body?: string
          category_id?: string | null
          cover_image_url?: string | null
          created_at?: string
          excerpt?: string | null
          id?: string
          published?: boolean
          published_at?: string | null
          scheduled_publish_at?: string | null
          seo_description?: string | null
          seo_title?: string | null
          slug?: string
          source_url?: string | null
          title?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "blog_posts_author_profile_fkey"
            columns: ["author_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "blog_posts_category_id_fkey"
            columns: ["category_id"]
            isOneToOne: false
            referencedRelation: "blog_categories"
            referencedColumns: ["id"]
          },
        ]
      }
      content_flags: {
        Row: {
          content_id: string
          content_type: string
          created_at: string
          id: string
          reasons: string[]
          reviewed_at: string | null
          reviewed_by: string | null
          score: number
          snippet: string | null
          status: string
          user_id: string | null
        }
        Insert: {
          content_id: string
          content_type: string
          created_at?: string
          id?: string
          reasons?: string[]
          reviewed_at?: string | null
          reviewed_by?: string | null
          score?: number
          snippet?: string | null
          status?: string
          user_id?: string | null
        }
        Update: {
          content_id?: string
          content_type?: string
          created_at?: string
          id?: string
          reasons?: string[]
          reviewed_at?: string | null
          reviewed_by?: string | null
          score?: number
          snippet?: string | null
          status?: string
          user_id?: string | null
        }
        Relationships: []
      }
      credential_reencrypt_jobs: {
        Row: {
          actor_email: string | null
          actor_id: string | null
          details: Json
          dry_run: boolean
          error: string | null
          finished_at: string | null
          id: string
          legacy_kids: string[]
          pending_sources: string[]
          primary_kid: string | null
          processed_rows: number
          started_at: string
          status: string
          total_rows: number
          updated_at: string
          updated_fields: number
          updated_rows: number
          verification: Json | null
        }
        Insert: {
          actor_email?: string | null
          actor_id?: string | null
          details?: Json
          dry_run?: boolean
          error?: string | null
          finished_at?: string | null
          id?: string
          legacy_kids?: string[]
          pending_sources?: string[]
          primary_kid?: string | null
          processed_rows?: number
          started_at?: string
          status?: string
          total_rows?: number
          updated_at?: string
          updated_fields?: number
          updated_rows?: number
          verification?: Json | null
        }
        Update: {
          actor_email?: string | null
          actor_id?: string | null
          details?: Json
          dry_run?: boolean
          error?: string | null
          finished_at?: string | null
          id?: string
          legacy_kids?: string[]
          pending_sources?: string[]
          primary_kid?: string | null
          processed_rows?: number
          started_at?: string
          status?: string
          total_rows?: number
          updated_at?: string
          updated_fields?: number
          updated_rows?: number
          verification?: Json | null
        }
        Relationships: []
      }
      domain_category_defs: {
        Row: {
          created_at: string
          enabled: boolean
          font_key: string
          hue: number
          icon_key: string
          key: string
          keywords: string[]
          label: string
          saturation: number
          sort_order: number
          updated_at: string
        }
        Insert: {
          created_at?: string
          enabled?: boolean
          font_key?: string
          hue?: number
          icon_key: string
          key: string
          keywords?: string[]
          label: string
          saturation?: number
          sort_order?: number
          updated_at?: string
        }
        Update: {
          created_at?: string
          enabled?: boolean
          font_key?: string
          hue?: number
          icon_key?: string
          key?: string
          keywords?: string[]
          label?: string
          saturation?: number
          sort_order?: number
          updated_at?: string
        }
        Relationships: []
      }
      domain_valuation_history: {
        Row: {
          domain: string
          dropped_domain_id: string | null
          id: string
          recorded_at: string
          source: string
          valuation_auction: number | null
          valuation_brokerage: number | null
          valuation_marketplace: number | null
        }
        Insert: {
          domain: string
          dropped_domain_id?: string | null
          id?: string
          recorded_at?: string
          source?: string
          valuation_auction?: number | null
          valuation_brokerage?: number | null
          valuation_marketplace?: number | null
        }
        Update: {
          domain?: string
          dropped_domain_id?: string | null
          id?: string
          recorded_at?: string
          source?: string
          valuation_auction?: number | null
          valuation_brokerage?: number | null
          valuation_marketplace?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "domain_valuation_history_dropped_domain_id_fkey"
            columns: ["dropped_domain_id"]
            isOneToOne: false
            referencedRelation: "dropped_domains"
            referencedColumns: ["id"]
          },
        ]
      }
      domain_watches: {
        Row: {
          active: boolean
          created_at: string
          id: string
          last_alerted_at: string | null
          last_available: boolean | null
          last_buy_price: number | null
          last_monthly_price: number | null
          listing_id: string
          max_buy_price: number | null
          max_monthly_price: number | null
          notify_available: boolean
          updated_at: string
          user_id: string
        }
        Insert: {
          active?: boolean
          created_at?: string
          id?: string
          last_alerted_at?: string | null
          last_available?: boolean | null
          last_buy_price?: number | null
          last_monthly_price?: number | null
          listing_id: string
          max_buy_price?: number | null
          max_monthly_price?: number | null
          notify_available?: boolean
          updated_at?: string
          user_id: string
        }
        Update: {
          active?: boolean
          created_at?: string
          id?: string
          last_alerted_at?: string | null
          last_available?: boolean | null
          last_buy_price?: number | null
          last_monthly_price?: number | null
          listing_id?: string
          max_buy_price?: number | null
          max_monthly_price?: number | null
          notify_available?: boolean
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "domain_watches_listing_id_fkey"
            columns: ["listing_id"]
            isOneToOne: false
            referencedRelation: "listings"
            referencedColumns: ["id"]
          },
        ]
      }
      drop_clicks: {
        Row: {
          conversion_amount_cents: number | null
          conversion_currency: string | null
          conversion_external_ref: string | null
          conversion_meta: Json | null
          converted: boolean
          converted_at: string | null
          created_at: string
          domain: string
          dropped_domain_id: string | null
          id: string
          ip_hash: string | null
          referrer: string | null
          registrar: string | null
          target_url: string
          user_agent: string | null
          user_id: string | null
        }
        Insert: {
          conversion_amount_cents?: number | null
          conversion_currency?: string | null
          conversion_external_ref?: string | null
          conversion_meta?: Json | null
          converted?: boolean
          converted_at?: string | null
          created_at?: string
          domain: string
          dropped_domain_id?: string | null
          id?: string
          ip_hash?: string | null
          referrer?: string | null
          registrar?: string | null
          target_url: string
          user_agent?: string | null
          user_id?: string | null
        }
        Update: {
          conversion_amount_cents?: number | null
          conversion_currency?: string | null
          conversion_external_ref?: string | null
          conversion_meta?: Json | null
          converted?: boolean
          converted_at?: string | null
          created_at?: string
          domain?: string
          dropped_domain_id?: string | null
          id?: string
          ip_hash?: string | null
          referrer?: string | null
          registrar?: string | null
          target_url?: string
          user_agent?: string | null
          user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "drop_clicks_dropped_domain_id_fkey"
            columns: ["dropped_domain_id"]
            isOneToOne: false
            referencedRelation: "dropped_domains"
            referencedColumns: ["id"]
          },
        ]
      }
      drop_favorites: {
        Row: {
          created_at: string
          domain: string
          id: string
          user_id: string
        }
        Insert: {
          created_at?: string
          domain: string
          id?: string
          user_id: string
        }
        Update: {
          created_at?: string
          domain?: string
          id?: string
          user_id?: string
        }
        Relationships: []
      }
      drop_source_run_stages: {
        Row: {
          created_at: string
          id: string
          progress_current: number
          progress_total: number
          run_id: string
          stage: string
          stage_detail: string | null
        }
        Insert: {
          created_at?: string
          id?: string
          progress_current?: number
          progress_total?: number
          run_id: string
          stage: string
          stage_detail?: string | null
        }
        Update: {
          created_at?: string
          id?: string
          progress_current?: number
          progress_total?: number
          run_id?: string
          stage?: string
          stage_detail?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "drop_source_run_stages_run_id_fkey"
            columns: ["run_id"]
            isOneToOne: false
            referencedRelation: "drop_source_runs"
            referencedColumns: ["id"]
          },
        ]
      }
      drop_source_runs: {
        Row: {
          auto_approved: number
          cancel_requested: boolean
          correlation_id: string | null
          duplicates_skipped: number
          errors: Json
          fetched: number
          finished_at: string | null
          id: string
          new_inserted: number
          pending_after: number
          progress_current: number | null
          progress_total: number | null
          retry_of_run_id: string | null
          source: string
          stage: string | null
          stage_detail: string | null
          stage_updated_at: string | null
          started_at: string
          status: string
          triggered_by: string | null
        }
        Insert: {
          auto_approved?: number
          cancel_requested?: boolean
          correlation_id?: string | null
          duplicates_skipped?: number
          errors?: Json
          fetched?: number
          finished_at?: string | null
          id?: string
          new_inserted?: number
          pending_after?: number
          progress_current?: number | null
          progress_total?: number | null
          retry_of_run_id?: string | null
          source: string
          stage?: string | null
          stage_detail?: string | null
          stage_updated_at?: string | null
          started_at?: string
          status?: string
          triggered_by?: string | null
        }
        Update: {
          auto_approved?: number
          cancel_requested?: boolean
          correlation_id?: string | null
          duplicates_skipped?: number
          errors?: Json
          fetched?: number
          finished_at?: string | null
          id?: string
          new_inserted?: number
          pending_after?: number
          progress_current?: number | null
          progress_total?: number | null
          retry_of_run_id?: string | null
          source?: string
          stage?: string | null
          stage_detail?: string | null
          stage_updated_at?: string | null
          started_at?: string
          status?: string
          triggered_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "drop_source_runs_retry_of_run_id_fkey"
            columns: ["retry_of_run_id"]
            isOneToOne: false
            referencedRelation: "drop_source_runs"
            referencedColumns: ["id"]
          },
        ]
      }
      drop_source_settings: {
        Row: {
          config: Json
          credentials: Json
          enabled: boolean
          last_run_at: string | null
          notes: string | null
          source: string
          updated_at: string
        }
        Insert: {
          config?: Json
          credentials?: Json
          enabled?: boolean
          last_run_at?: string | null
          notes?: string | null
          source: string
          updated_at?: string
        }
        Update: {
          config?: Json
          credentials?: Json
          enabled?: boolean
          last_run_at?: string | null
          notes?: string | null
          source?: string
          updated_at?: string
        }
        Relationships: []
      }
      dropped_domain_checks: {
        Row: {
          checked_at: string
          domain: string
          id: string
          is_available: boolean | null
          is_premium: boolean | null
          premium_price_usd: number | null
          source: string
        }
        Insert: {
          checked_at?: string
          domain: string
          id?: string
          is_available?: boolean | null
          is_premium?: boolean | null
          premium_price_usd?: number | null
          source?: string
        }
        Update: {
          checked_at?: string
          domain?: string
          id?: string
          is_available?: boolean | null
          is_premium?: boolean | null
          premium_price_usd?: number | null
          source?: string
        }
        Relationships: []
      }
      dropped_domains: {
        Row: {
          affiliate_override_url: string | null
          availability_checked_at: string | null
          created_at: string
          domain: string
          id: string
          is_available: boolean
          is_dictionary_word: boolean
          is_premium: boolean
          length: number
          premium_price_usd: number | null
          rdap_last_attempt_at: string | null
          rdap_last_error: string | null
          rdap_last_status: string | null
          registered_at: string | null
          registered_at_fetched_at: string | null
          registered_at_source: string | null
          registrar: Database["public"]["Enums"]["registrar"]
          reviewed_at: string | null
          reviewed_by: string | null
          score: number
          seen_at: string
          source: string
          status: Database["public"]["Enums"]["drop_status"]
          style_override: Json | null
          taken_at: string | null
          tld: string
          valuation_auction: number | null
          valuation_brokerage: number | null
          valuation_marketplace: number | null
          valuation_updated_at: string | null
        }
        Insert: {
          affiliate_override_url?: string | null
          availability_checked_at?: string | null
          created_at?: string
          domain: string
          id?: string
          is_available?: boolean
          is_dictionary_word?: boolean
          is_premium?: boolean
          length: number
          premium_price_usd?: number | null
          rdap_last_attempt_at?: string | null
          rdap_last_error?: string | null
          rdap_last_status?: string | null
          registered_at?: string | null
          registered_at_fetched_at?: string | null
          registered_at_source?: string | null
          registrar?: Database["public"]["Enums"]["registrar"]
          reviewed_at?: string | null
          reviewed_by?: string | null
          score?: number
          seen_at?: string
          source: string
          status?: Database["public"]["Enums"]["drop_status"]
          style_override?: Json | null
          taken_at?: string | null
          tld: string
          valuation_auction?: number | null
          valuation_brokerage?: number | null
          valuation_marketplace?: number | null
          valuation_updated_at?: string | null
        }
        Update: {
          affiliate_override_url?: string | null
          availability_checked_at?: string | null
          created_at?: string
          domain?: string
          id?: string
          is_available?: boolean
          is_dictionary_word?: boolean
          is_premium?: boolean
          length?: number
          premium_price_usd?: number | null
          rdap_last_attempt_at?: string | null
          rdap_last_error?: string | null
          rdap_last_status?: string | null
          registered_at?: string | null
          registered_at_fetched_at?: string | null
          registered_at_source?: string | null
          registrar?: Database["public"]["Enums"]["registrar"]
          reviewed_at?: string | null
          reviewed_by?: string | null
          score?: number
          seen_at?: string
          source?: string
          status?: Database["public"]["Enums"]["drop_status"]
          style_override?: Json | null
          taken_at?: string | null
          tld?: string
          valuation_auction?: number | null
          valuation_brokerage?: number | null
          valuation_marketplace?: number | null
          valuation_updated_at?: string | null
        }
        Relationships: []
      }
      faqs: {
        Row: {
          answer: string
          created_at: string
          id: string
          published: boolean
          question: string
          sort_order: number
          updated_at: string
        }
        Insert: {
          answer: string
          created_at?: string
          id?: string
          published?: boolean
          question: string
          sort_order?: number
          updated_at?: string
        }
        Update: {
          answer?: string
          created_at?: string
          id?: string
          published?: boolean
          question?: string
          sort_order?: number
          updated_at?: string
        }
        Relationships: []
      }
      favorite_snapshots: {
        Row: {
          checked_at: string
          created_at: string
          last_available: boolean | null
          last_buy_price: number | null
          last_monthly_price: number | null
          last_status: string | null
          listing_id: string
          updated_at: string
          user_id: string
        }
        Insert: {
          checked_at?: string
          created_at?: string
          last_available?: boolean | null
          last_buy_price?: number | null
          last_monthly_price?: number | null
          last_status?: string | null
          listing_id: string
          updated_at?: string
          user_id: string
        }
        Update: {
          checked_at?: string
          created_at?: string
          last_available?: boolean | null
          last_buy_price?: number | null
          last_monthly_price?: number | null
          last_status?: string | null
          listing_id?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "favorite_snapshots_listing_id_fkey"
            columns: ["listing_id"]
            isOneToOne: false
            referencedRelation: "listings"
            referencedColumns: ["id"]
          },
        ]
      }
      favorites: {
        Row: {
          created_at: string
          listing_id: string
          notify_availability: boolean
          notify_price: boolean
          user_id: string
        }
        Insert: {
          created_at?: string
          listing_id: string
          notify_availability?: boolean
          notify_price?: boolean
          user_id: string
        }
        Update: {
          created_at?: string
          listing_id?: string
          notify_availability?: boolean
          notify_price?: boolean
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "favorites_listing_id_fkey"
            columns: ["listing_id"]
            isOneToOne: false
            referencedRelation: "listings"
            referencedColumns: ["id"]
          },
        ]
      }
      feature_flags: {
        Row: {
          description: string | null
          enabled: boolean
          key: string
          label: string
          updated_at: string
          updated_by: string | null
        }
        Insert: {
          description?: string | null
          enabled?: boolean
          key: string
          label: string
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          description?: string | null
          enabled?: boolean
          key?: string
          label?: string
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: []
      }
      homepage_banner_slots: {
        Row: {
          account_name: string | null
          account_number: string | null
          brand_color: string | null
          clicks: number
          color_source: string
          created_at: string
          created_by: string | null
          cta_url: string | null
          currency: string | null
          domain: string
          duration_days: number | null
          ends_at: string
          glow: boolean
          id: string
          impressions: number
          is_paid: boolean
          label_kind: string | null
          label_price: number | null
          last_shown_at: string | null
          listing_id: string | null
          logo_url: string | null
          owner_id: string | null
          promotion_id: string | null
          seconds_shown: number
          sort_order: number
          source: string
          starts_at: string
          status: string
          updated_at: string
        }
        Insert: {
          account_name?: string | null
          account_number?: string | null
          brand_color?: string | null
          clicks?: number
          color_source?: string
          created_at?: string
          created_by?: string | null
          cta_url?: string | null
          currency?: string | null
          domain: string
          duration_days?: number | null
          ends_at: string
          glow?: boolean
          id?: string
          impressions?: number
          is_paid?: boolean
          label_kind?: string | null
          label_price?: number | null
          last_shown_at?: string | null
          listing_id?: string | null
          logo_url?: string | null
          owner_id?: string | null
          promotion_id?: string | null
          seconds_shown?: number
          sort_order?: number
          source?: string
          starts_at?: string
          status?: string
          updated_at?: string
        }
        Update: {
          account_name?: string | null
          account_number?: string | null
          brand_color?: string | null
          clicks?: number
          color_source?: string
          created_at?: string
          created_by?: string | null
          cta_url?: string | null
          currency?: string | null
          domain?: string
          duration_days?: number | null
          ends_at?: string
          glow?: boolean
          id?: string
          impressions?: number
          is_paid?: boolean
          label_kind?: string | null
          label_price?: number | null
          last_shown_at?: string | null
          listing_id?: string | null
          logo_url?: string | null
          owner_id?: string | null
          promotion_id?: string | null
          seconds_shown?: number
          sort_order?: number
          source?: string
          starts_at?: string
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "homepage_banner_slots_listing_id_fkey"
            columns: ["listing_id"]
            isOneToOne: false
            referencedRelation: "listings"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "homepage_banner_slots_promotion_id_fkey"
            columns: ["promotion_id"]
            isOneToOne: false
            referencedRelation: "listing_promotions"
            referencedColumns: ["id"]
          },
        ]
      }
      homepage_banner_slots_history: {
        Row: {
          account_name: string | null
          account_number: string | null
          archived_at: string
          brand_color: string | null
          clicks: number
          created_by: string | null
          cta_url: string | null
          ctr: number | null
          currency: string | null
          domain: string
          duration_days: number | null
          ends_at: string
          id: string
          impressions: number
          is_paid: boolean
          label_kind: string | null
          label_price: number | null
          logo_url: string | null
          seconds_shown: number
          slot_id: string | null
          source: string
          starts_at: string
        }
        Insert: {
          account_name?: string | null
          account_number?: string | null
          archived_at?: string
          brand_color?: string | null
          clicks?: number
          created_by?: string | null
          cta_url?: string | null
          ctr?: number | null
          currency?: string | null
          domain: string
          duration_days?: number | null
          ends_at: string
          id?: string
          impressions?: number
          is_paid?: boolean
          label_kind?: string | null
          label_price?: number | null
          logo_url?: string | null
          seconds_shown?: number
          slot_id?: string | null
          source?: string
          starts_at: string
        }
        Update: {
          account_name?: string | null
          account_number?: string | null
          archived_at?: string
          brand_color?: string | null
          clicks?: number
          created_by?: string | null
          cta_url?: string | null
          ctr?: number | null
          currency?: string | null
          domain?: string
          duration_days?: number | null
          ends_at?: string
          id?: string
          impressions?: number
          is_paid?: boolean
          label_kind?: string | null
          label_price?: number | null
          logo_url?: string | null
          seconds_shown?: number
          slot_id?: string | null
          source?: string
          starts_at?: string
        }
        Relationships: []
      }
      humbleworth_upstream_events: {
        Row: {
          consecutive_failures: number
          cooldown_ms: number | null
          created_at: string
          from_state: string | null
          id: string
          reason: string | null
          to_state: string
          webhook_error: string | null
          webhook_status: string | null
        }
        Insert: {
          consecutive_failures?: number
          cooldown_ms?: number | null
          created_at?: string
          from_state?: string | null
          id?: string
          reason?: string | null
          to_state: string
          webhook_error?: string | null
          webhook_status?: string | null
        }
        Update: {
          consecutive_failures?: number
          cooldown_ms?: number | null
          created_at?: string
          from_state?: string | null
          id?: string
          reason?: string | null
          to_state?: string
          webhook_error?: string | null
          webhook_status?: string | null
        }
        Relationships: []
      }
      issue_reports: {
        Row: {
          contact_email: string | null
          correlation_id: string | null
          created_at: string
          error_message: string | null
          id: string
          message: string
          route: string
          status: string
          url: string | null
          user_agent: string | null
          user_id: string | null
        }
        Insert: {
          contact_email?: string | null
          correlation_id?: string | null
          created_at?: string
          error_message?: string | null
          id?: string
          message: string
          route: string
          status?: string
          url?: string | null
          user_agent?: string | null
          user_id?: string | null
        }
        Update: {
          contact_email?: string | null
          correlation_id?: string | null
          created_at?: string
          error_message?: string | null
          id?: string
          message?: string
          route?: string
          status?: string
          url?: string | null
          user_agent?: string | null
          user_id?: string | null
        }
        Relationships: []
      }
      listing_metric_events: {
        Row: {
          clicks: number
          day: string
          device: string
          id: string
          impressions: number
          listing_id: string
          listing_type: string
          updated_at: string
        }
        Insert: {
          clicks?: number
          day?: string
          device?: string
          id?: string
          impressions?: number
          listing_id: string
          listing_type?: string
          updated_at?: string
        }
        Update: {
          clicks?: number
          day?: string
          device?: string
          id?: string
          impressions?: number
          listing_id?: string
          listing_type?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "listing_metric_events_listing_id_fkey"
            columns: ["listing_id"]
            isOneToOne: false
            referencedRelation: "listings"
            referencedColumns: ["id"]
          },
        ]
      }
      listing_metrics: {
        Row: {
          clicks: number
          impressions: number
          listing_id: string
          updated_at: string
        }
        Insert: {
          clicks?: number
          impressions?: number
          listing_id: string
          updated_at?: string
        }
        Update: {
          clicks?: number
          impressions?: number
          listing_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "listing_metrics_listing_id_fkey"
            columns: ["listing_id"]
            isOneToOne: true
            referencedRelation: "listings"
            referencedColumns: ["id"]
          },
        ]
      }
      listing_promotions: {
        Row: {
          addon_slug: string
          created_at: string
          ends_at: string
          environment: string
          id: string
          listing_id: string
          metadata: Json
          starts_at: string
          stripe_payment_intent_id: string | null
          stripe_session_id: string | null
          user_id: string
        }
        Insert: {
          addon_slug: string
          created_at?: string
          ends_at: string
          environment?: string
          id?: string
          listing_id: string
          metadata?: Json
          starts_at?: string
          stripe_payment_intent_id?: string | null
          stripe_session_id?: string | null
          user_id: string
        }
        Update: {
          addon_slug?: string
          created_at?: string
          ends_at?: string
          environment?: string
          id?: string
          listing_id?: string
          metadata?: Json
          starts_at?: string
          stripe_payment_intent_id?: string | null
          stripe_session_id?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "listing_promotions_listing_id_fkey"
            columns: ["listing_id"]
            isOneToOne: false
            referencedRelation: "listings"
            referencedColumns: ["id"]
          },
        ]
      }
      listings: {
        Row: {
          allow_offers: boolean
          buy_price: number | null
          category: string | null
          created_at: string
          currency: string
          description: string | null
          domain: string
          featured: boolean
          id: string
          idempotency_key: string | null
          is_premium: boolean
          listing_type: Database["public"]["Enums"]["listing_type"]
          min_rental_months: number
          moderation_notes: string | null
          moderation_reviewed_at: string | null
          moderation_reviewed_by: string | null
          moderation_score: number
          monthly_price: number | null
          pending_moderation: boolean
          premium_price_usd: number | null
          reserve_price: number | null
          seller_id: string
          slug: string
          status: Database["public"]["Enums"]["listing_status"]
          tld: string
          updated_at: string
          verification: Database["public"]["Enums"]["verification_status"]
          verification_token: string | null
          view_count: number
        }
        Insert: {
          allow_offers?: boolean
          buy_price?: number | null
          category?: string | null
          created_at?: string
          currency?: string
          description?: string | null
          domain: string
          featured?: boolean
          id?: string
          idempotency_key?: string | null
          is_premium?: boolean
          listing_type: Database["public"]["Enums"]["listing_type"]
          min_rental_months?: number
          moderation_notes?: string | null
          moderation_reviewed_at?: string | null
          moderation_reviewed_by?: string | null
          moderation_score?: number
          monthly_price?: number | null
          pending_moderation?: boolean
          premium_price_usd?: number | null
          reserve_price?: number | null
          seller_id: string
          slug: string
          status?: Database["public"]["Enums"]["listing_status"]
          tld: string
          updated_at?: string
          verification?: Database["public"]["Enums"]["verification_status"]
          verification_token?: string | null
          view_count?: number
        }
        Update: {
          allow_offers?: boolean
          buy_price?: number | null
          category?: string | null
          created_at?: string
          currency?: string
          description?: string | null
          domain?: string
          featured?: boolean
          id?: string
          idempotency_key?: string | null
          is_premium?: boolean
          listing_type?: Database["public"]["Enums"]["listing_type"]
          min_rental_months?: number
          moderation_notes?: string | null
          moderation_reviewed_at?: string | null
          moderation_reviewed_by?: string | null
          moderation_score?: number
          monthly_price?: number | null
          pending_moderation?: boolean
          premium_price_usd?: number | null
          reserve_price?: number | null
          seller_id?: string
          slug?: string
          status?: Database["public"]["Enums"]["listing_status"]
          tld?: string
          updated_at?: string
          verification?: Database["public"]["Enums"]["verification_status"]
          verification_token?: string | null
          view_count?: number
        }
        Relationships: []
      }
      loader_failure_logs: {
        Row: {
          correlation_id: string
          created_at: string
          duration_ms: number | null
          error_message: string | null
          error_name: string | null
          error_stack: string | null
          id: string
          route: string
          url: string | null
          user_agent: string | null
        }
        Insert: {
          correlation_id: string
          created_at?: string
          duration_ms?: number | null
          error_message?: string | null
          error_name?: string | null
          error_stack?: string | null
          id?: string
          route: string
          url?: string | null
          user_agent?: string | null
        }
        Update: {
          correlation_id?: string
          created_at?: string
          duration_ms?: number | null
          error_message?: string | null
          error_name?: string | null
          error_stack?: string | null
          id?: string
          route?: string
          url?: string | null
          user_agent?: string | null
        }
        Relationships: []
      }
      marketing_pages: {
        Row: {
          body: string
          created_at: string
          id: string
          published: boolean
          seo_description: string | null
          slug: string
          subtitle: string | null
          title: string
          updated_at: string
          updated_by: string | null
        }
        Insert: {
          body?: string
          created_at?: string
          id?: string
          published?: boolean
          seo_description?: string | null
          slug: string
          subtitle?: string | null
          title: string
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          body?: string
          created_at?: string
          id?: string
          published?: boolean
          seo_description?: string | null
          slug?: string
          subtitle?: string | null
          title?: string
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: []
      }
      membership_tiers: {
        Row: {
          can_auction: boolean
          can_homepage_banner: boolean
          can_rent: boolean
          can_sell: boolean
          closing_fee_bps: number
          created_at: string
          feature_bullets: Json
          id: string
          max_active_listings: number | null
          most_popular: boolean
          name: string
          perk_editorial_curation: boolean
          perk_priority_support: boolean
          perk_verified_badge: boolean
          price_cents: number
          published: boolean
          show_in_browse: boolean
          show_on_home: boolean
          slug: string
          sort_order: number
          stripe_price_id: string | null
          stripe_product_id: string | null
          tagline: string | null
          updated_at: string
        }
        Insert: {
          can_auction?: boolean
          can_homepage_banner?: boolean
          can_rent?: boolean
          can_sell?: boolean
          closing_fee_bps?: number
          created_at?: string
          feature_bullets?: Json
          id?: string
          max_active_listings?: number | null
          most_popular?: boolean
          name: string
          perk_editorial_curation?: boolean
          perk_priority_support?: boolean
          perk_verified_badge?: boolean
          price_cents?: number
          published?: boolean
          show_in_browse?: boolean
          show_on_home?: boolean
          slug: string
          sort_order?: number
          stripe_price_id?: string | null
          stripe_product_id?: string | null
          tagline?: string | null
          updated_at?: string
        }
        Update: {
          can_auction?: boolean
          can_homepage_banner?: boolean
          can_rent?: boolean
          can_sell?: boolean
          closing_fee_bps?: number
          created_at?: string
          feature_bullets?: Json
          id?: string
          max_active_listings?: number | null
          most_popular?: boolean
          name?: string
          perk_editorial_curation?: boolean
          perk_priority_support?: boolean
          perk_verified_badge?: boolean
          price_cents?: number
          published?: boolean
          show_in_browse?: boolean
          show_on_home?: boolean
          slug?: string
          sort_order?: number
          stripe_price_id?: string | null
          stripe_product_id?: string | null
          tagline?: string | null
          updated_at?: string
        }
        Relationships: []
      }
      messages: {
        Row: {
          body: string
          created_at: string
          hidden_by_moderation: boolean
          id: string
          listing_id: string
          read_at: string | null
          recipient_id: string
          sender_id: string
          spam_score: number
        }
        Insert: {
          body: string
          created_at?: string
          hidden_by_moderation?: boolean
          id?: string
          listing_id: string
          read_at?: string | null
          recipient_id: string
          sender_id: string
          spam_score?: number
        }
        Update: {
          body?: string
          created_at?: string
          hidden_by_moderation?: boolean
          id?: string
          listing_id?: string
          read_at?: string | null
          recipient_id?: string
          sender_id?: string
          spam_score?: number
        }
        Relationships: [
          {
            foreignKeyName: "messages_listing_id_fkey"
            columns: ["listing_id"]
            isOneToOne: false
            referencedRelation: "listings"
            referencedColumns: ["id"]
          },
        ]
      }
      metrics_overview_snapshots: {
        Row: {
          created_at: string
          duration_ms: number
          error_message: string | null
          range_from: string
          range_key: string
          range_to: string
          refreshed_at: string | null
          snapshot: Json
          status: string
          updated_at: string
        }
        Insert: {
          created_at?: string
          duration_ms?: number
          error_message?: string | null
          range_from: string
          range_key: string
          range_to: string
          refreshed_at?: string | null
          snapshot?: Json
          status?: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          duration_ms?: number
          error_message?: string | null
          range_from?: string
          range_key?: string
          range_to?: string
          refreshed_at?: string | null
          snapshot?: Json
          status?: string
          updated_at?: string
        }
        Relationships: []
      }
      offers: {
        Row: {
          amount: number
          buyer_id: string
          counter_amount: number | null
          created_at: string
          id: string
          listing_id: string
          message: string | null
          status: Database["public"]["Enums"]["offer_status"]
          updated_at: string
        }
        Insert: {
          amount: number
          buyer_id: string
          counter_amount?: number | null
          created_at?: string
          id?: string
          listing_id: string
          message?: string | null
          status?: Database["public"]["Enums"]["offer_status"]
          updated_at?: string
        }
        Update: {
          amount?: number
          buyer_id?: string
          counter_amount?: number | null
          created_at?: string
          id?: string
          listing_id?: string
          message?: string | null
          status?: Database["public"]["Enums"]["offer_status"]
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "offers_listing_id_fkey"
            columns: ["listing_id"]
            isOneToOne: false
            referencedRelation: "listings"
            referencedColumns: ["id"]
          },
        ]
      }
      orders: {
        Row: {
          amount: number
          buyer_id: string
          created_at: string
          currency: string
          id: string
          listing_id: string
          platform_fee: number | null
          rent_credit_applied: number | null
          seller_id: string
          seller_net: number | null
          status: Database["public"]["Enums"]["order_status"]
          stripe_payment_intent: string | null
          stripe_session_id: string | null
          updated_at: string
        }
        Insert: {
          amount: number
          buyer_id: string
          created_at?: string
          currency?: string
          id?: string
          listing_id: string
          platform_fee?: number | null
          rent_credit_applied?: number | null
          seller_id: string
          seller_net?: number | null
          status?: Database["public"]["Enums"]["order_status"]
          stripe_payment_intent?: string | null
          stripe_session_id?: string | null
          updated_at?: string
        }
        Update: {
          amount?: number
          buyer_id?: string
          created_at?: string
          currency?: string
          id?: string
          listing_id?: string
          platform_fee?: number | null
          rent_credit_applied?: number | null
          seller_id?: string
          seller_net?: number | null
          status?: Database["public"]["Enums"]["order_status"]
          stripe_payment_intent?: string | null
          stripe_session_id?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "orders_listing_id_fkey"
            columns: ["listing_id"]
            isOneToOne: false
            referencedRelation: "listings"
            referencedColumns: ["id"]
          },
        ]
      }
      page_visibility: {
        Row: {
          enabled: boolean
          page_slug: string
          placeholder_graphic: string | null
          placeholder_message: string | null
          placeholder_title: string | null
          section_key: string
          updated_at: string
          updated_by: string | null
        }
        Insert: {
          enabled?: boolean
          page_slug: string
          placeholder_graphic?: string | null
          placeholder_message?: string | null
          placeholder_title?: string | null
          section_key?: string
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          enabled?: boolean
          page_slug?: string
          placeholder_graphic?: string | null
          placeholder_message?: string | null
          placeholder_title?: string | null
          section_key?: string
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: []
      }
      path_redirects: {
        Row: {
          code: number
          created_at: string
          created_by: string | null
          from_path: string
          hit_count: number
          id: string
          last_hit_at: string | null
          note: string | null
          to_path: string
          updated_at: string
        }
        Insert: {
          code?: number
          created_at?: string
          created_by?: string | null
          from_path: string
          hit_count?: number
          id?: string
          last_hit_at?: string | null
          note?: string | null
          to_path: string
          updated_at?: string
        }
        Update: {
          code?: number
          created_at?: string
          created_by?: string | null
          from_path?: string
          hit_count?: number
          id?: string
          last_hit_at?: string | null
          note?: string | null
          to_path?: string
          updated_at?: string
        }
        Relationships: []
      }
      platform_settings: {
        Row: {
          key: string
          updated_at: string
          updated_by: string | null
          value: Json
        }
        Insert: {
          key: string
          updated_at?: string
          updated_by?: string | null
          value: Json
        }
        Update: {
          key?: string
          updated_at?: string
          updated_by?: string | null
          value?: Json
        }
        Relationships: []
      }
      profiles: {
        Row: {
          avatar_url: string | null
          bio: string | null
          created_at: string
          display_name: string | null
          id: string
          slug: string | null
          updated_at: string
        }
        Insert: {
          avatar_url?: string | null
          bio?: string | null
          created_at?: string
          display_name?: string | null
          id: string
          slug?: string | null
          updated_at?: string
        }
        Update: {
          avatar_url?: string | null
          bio?: string | null
          created_at?: string
          display_name?: string | null
          id?: string
          slug?: string | null
          updated_at?: string
        }
        Relationships: []
      }
      promotion_addons: {
        Row: {
          active: boolean
          created_at: string
          description: string | null
          duration_days: number
          id: string
          metadata: Json
          name: string
          price_cents: number
          slug: string
          sort_order: number
          stripe_price_id: string | null
          stripe_product_id: string | null
          updated_at: string
        }
        Insert: {
          active?: boolean
          created_at?: string
          description?: string | null
          duration_days?: number
          id?: string
          metadata?: Json
          name: string
          price_cents?: number
          slug: string
          sort_order?: number
          stripe_price_id?: string | null
          stripe_product_id?: string | null
          updated_at?: string
        }
        Update: {
          active?: boolean
          created_at?: string
          description?: string | null
          duration_days?: number
          id?: string
          metadata?: Json
          name?: string
          price_cents?: number
          slug?: string
          sort_order?: number
          stripe_price_id?: string | null
          stripe_product_id?: string | null
          updated_at?: string
        }
        Relationships: []
      }
      public_drops_refresh_logs: {
        Row: {
          considered: number
          error_message: string | null
          id: string
          ip_hash: string | null
          new_count: number
          new_domains: Json
          scanned: number
          status: string
          triggered_at: string
          user_agent: string | null
          user_id: string | null
        }
        Insert: {
          considered?: number
          error_message?: string | null
          id?: string
          ip_hash?: string | null
          new_count?: number
          new_domains?: Json
          scanned?: number
          status?: string
          triggered_at?: string
          user_agent?: string | null
          user_id?: string | null
        }
        Update: {
          considered?: number
          error_message?: string | null
          id?: string
          ip_hash?: string | null
          new_count?: number
          new_domains?: Json
          scanned?: number
          status?: string
          triggered_at?: string
          user_agent?: string | null
          user_id?: string | null
        }
        Relationships: []
      }
      rate_limits: {
        Row: {
          action: string
          count: number
          created_at: string
          id: string
          identifier: string
          window_start: string
        }
        Insert: {
          action: string
          count?: number
          created_at?: string
          id?: string
          identifier: string
          window_start?: string
        }
        Update: {
          action?: string
          count?: number
          created_at?: string
          id?: string
          identifier?: string
          window_start?: string
        }
        Relationships: []
      }
      release_log: {
        Row: {
          created_at: string
          environment: string
          id: string
          marked_known_good: boolean
          notes: string | null
          recorded_by: string | null
          recorded_by_email: string | null
          version_tag: string
        }
        Insert: {
          created_at?: string
          environment?: string
          id?: string
          marked_known_good?: boolean
          notes?: string | null
          recorded_by?: string | null
          recorded_by_email?: string | null
          version_tag: string
        }
        Update: {
          created_at?: string
          environment?: string
          id?: string
          marked_known_good?: boolean
          notes?: string | null
          recorded_by?: string | null
          recorded_by_email?: string | null
          version_tag?: string
        }
        Relationships: []
      }
      rentals: {
        Row: {
          created_at: string
          currency: string
          current_period_end: string | null
          grace_until: string | null
          id: string
          last_event_at: string | null
          listing_id: string
          monthly_amount: number
          platform_fee: number | null
          renter_id: string
          seller_id: string
          seller_net: number | null
          status: Database["public"]["Enums"]["rental_status"]
          stripe_subscription_id: string | null
          total_paid: number
          updated_at: string
        }
        Insert: {
          created_at?: string
          currency?: string
          current_period_end?: string | null
          grace_until?: string | null
          id?: string
          last_event_at?: string | null
          listing_id: string
          monthly_amount: number
          platform_fee?: number | null
          renter_id: string
          seller_id: string
          seller_net?: number | null
          status?: Database["public"]["Enums"]["rental_status"]
          stripe_subscription_id?: string | null
          total_paid?: number
          updated_at?: string
        }
        Update: {
          created_at?: string
          currency?: string
          current_period_end?: string | null
          grace_until?: string | null
          id?: string
          last_event_at?: string | null
          listing_id?: string
          monthly_amount?: number
          platform_fee?: number | null
          renter_id?: string
          seller_id?: string
          seller_net?: number | null
          status?: Database["public"]["Enums"]["rental_status"]
          stripe_subscription_id?: string | null
          total_paid?: number
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "rentals_listing_id_fkey"
            columns: ["listing_id"]
            isOneToOne: false
            referencedRelation: "listings"
            referencedColumns: ["id"]
          },
        ]
      }
      restore_progress: {
        Row: {
          cancel_requested: boolean
          cancel_requested_at: string | null
          cancel_requested_by: string | null
          current_item: string | null
          job_id: string
          message: string | null
          phase: string
          processed_items: number
          processed_objects: number
          processed_rows: number
          started_at: string
          total_items: number
          total_objects: number
          total_rows: number
          updated_at: string
        }
        Insert: {
          cancel_requested?: boolean
          cancel_requested_at?: string | null
          cancel_requested_by?: string | null
          current_item?: string | null
          job_id: string
          message?: string | null
          phase?: string
          processed_items?: number
          processed_objects?: number
          processed_rows?: number
          started_at?: string
          total_items?: number
          total_objects?: number
          total_rows?: number
          updated_at?: string
        }
        Update: {
          cancel_requested?: boolean
          cancel_requested_at?: string | null
          cancel_requested_by?: string | null
          current_item?: string | null
          job_id?: string
          message?: string | null
          phase?: string
          processed_items?: number
          processed_objects?: number
          processed_rows?: number
          started_at?: string
          total_items?: number
          total_objects?: number
          total_rows?: number
          updated_at?: string
        }
        Relationships: []
      }
      sbom_snapshots: {
        Row: {
          actor: string | null
          added_count: number
          advisories: Json
          changed_count: number
          commit_sha: string
          component_count: number
          components: Json
          cosign_certificate_identity: string | null
          cosign_certificate_issuer: string | null
          created_at: string
          diff: Json
          event_name: string | null
          github_repository: string | null
          id: string
          new_cves: Json
          ref: string | null
          removed_count: number
          sbom_sha256: string | null
          signature_error: string | null
          signature_status: string | null
          signature_verified: boolean | null
          signature_verified_at: string | null
          violation_count: number
          workflow_run_id: string | null
          workflow_run_url: string | null
        }
        Insert: {
          actor?: string | null
          added_count?: number
          advisories?: Json
          changed_count?: number
          commit_sha: string
          component_count?: number
          components?: Json
          cosign_certificate_identity?: string | null
          cosign_certificate_issuer?: string | null
          created_at?: string
          diff?: Json
          event_name?: string | null
          github_repository?: string | null
          id?: string
          new_cves?: Json
          ref?: string | null
          removed_count?: number
          sbom_sha256?: string | null
          signature_error?: string | null
          signature_status?: string | null
          signature_verified?: boolean | null
          signature_verified_at?: string | null
          violation_count?: number
          workflow_run_id?: string | null
          workflow_run_url?: string | null
        }
        Update: {
          actor?: string | null
          added_count?: number
          advisories?: Json
          changed_count?: number
          commit_sha?: string
          component_count?: number
          components?: Json
          cosign_certificate_identity?: string | null
          cosign_certificate_issuer?: string | null
          created_at?: string
          diff?: Json
          event_name?: string | null
          github_repository?: string | null
          id?: string
          new_cves?: Json
          ref?: string | null
          removed_count?: number
          sbom_sha256?: string | null
          signature_error?: string | null
          signature_status?: string | null
          signature_verified?: boolean | null
          signature_verified_at?: string | null
          violation_count?: number
          workflow_run_id?: string | null
          workflow_run_url?: string | null
        }
        Relationships: []
      }
      seller_badges: {
        Row: {
          created_at: string
          current_period_end: string | null
          environment: string
          id: string
          kind: string
          status: string
          stripe_subscription_id: string | null
          updated_at: string
          user_id: string
        }
        Insert: {
          created_at?: string
          current_period_end?: string | null
          environment?: string
          id?: string
          kind?: string
          status?: string
          stripe_subscription_id?: string | null
          updated_at?: string
          user_id: string
        }
        Update: {
          created_at?: string
          current_period_end?: string | null
          environment?: string
          id?: string
          kind?: string
          status?: string
          stripe_subscription_id?: string | null
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      seo_overrides: {
        Row: {
          canonical_url: string | null
          created_at: string
          description: string | null
          faq_json: Json | null
          h1: string | null
          id: string
          intro_md: string | null
          key: string
          keywords: string | null
          noindex: boolean
          og_description: string | null
          og_image: string | null
          og_title: string | null
          scope: string
          title: string | null
          updated_at: string
          updated_by: string | null
        }
        Insert: {
          canonical_url?: string | null
          created_at?: string
          description?: string | null
          faq_json?: Json | null
          h1?: string | null
          id?: string
          intro_md?: string | null
          key: string
          keywords?: string | null
          noindex?: boolean
          og_description?: string | null
          og_image?: string | null
          og_title?: string | null
          scope: string
          title?: string | null
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          canonical_url?: string | null
          created_at?: string
          description?: string | null
          faq_json?: Json | null
          h1?: string | null
          id?: string
          intro_md?: string | null
          key?: string
          keywords?: string | null
          noindex?: boolean
          og_description?: string | null
          og_image?: string | null
          og_title?: string | null
          scope?: string
          title?: string | null
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: []
      }
      seo_reports: {
        Row: {
          buyer_id: string
          created_at: string
          currency: string
          domain: string
          full_report: Json
          id: string
          listing_id: string | null
          price_cents: number
          purchased_at: string
          source: string
          stripe_session_id: string | null
          teaser: Json
        }
        Insert: {
          buyer_id: string
          created_at?: string
          currency?: string
          domain: string
          full_report?: Json
          id?: string
          listing_id?: string | null
          price_cents?: number
          purchased_at?: string
          source?: string
          stripe_session_id?: string | null
          teaser?: Json
        }
        Update: {
          buyer_id?: string
          created_at?: string
          currency?: string
          domain?: string
          full_report?: Json
          id?: string
          listing_id?: string | null
          price_cents?: number
          purchased_at?: string
          source?: string
          stripe_session_id?: string | null
          teaser?: Json
        }
        Relationships: [
          {
            foreignKeyName: "seo_reports_listing_id_fkey"
            columns: ["listing_id"]
            isOneToOne: false
            referencedRelation: "listings"
            referencedColumns: ["id"]
          },
        ]
      }
      site_content: {
        Row: {
          key: string
          updated_at: string
          updated_by: string | null
          value: Json
        }
        Insert: {
          key: string
          updated_at?: string
          updated_by?: string | null
          value?: Json
        }
        Update: {
          key?: string
          updated_at?: string
          updated_by?: string | null
          value?: Json
        }
        Relationships: []
      }
      smoke_check_runs: {
        Row: {
          created_at: string
          critical_failed: number
          failed: number
          id: string
          kind: string
          ok: boolean
          origin: string
          passed: number
          results: Json
          total: number
          triggered_by: string | null
          warned: number
        }
        Insert: {
          created_at?: string
          critical_failed?: number
          failed?: number
          id?: string
          kind: string
          ok?: boolean
          origin: string
          passed?: number
          results?: Json
          total?: number
          triggered_by?: string | null
          warned?: number
        }
        Update: {
          created_at?: string
          critical_failed?: number
          failed?: number
          id?: string
          kind?: string
          ok?: boolean
          origin?: string
          passed?: number
          results?: Json
          total?: number
          triggered_by?: string | null
          warned?: number
        }
        Relationships: []
      }
      spam_keywords: {
        Row: {
          created_at: string
          id: string
          keyword: string
          weight: number
        }
        Insert: {
          created_at?: string
          id?: string
          keyword: string
          weight?: number
        }
        Update: {
          created_at?: string
          id?: string
          keyword?: string
          weight?: number
        }
        Relationships: []
      }
      ticker_click_events: {
        Row: {
          created_at: string
          href: string | null
          id: string
          listing_id: string | null
          message_id: string | null
        }
        Insert: {
          created_at?: string
          href?: string | null
          id?: string
          listing_id?: string | null
          message_id?: string | null
        }
        Update: {
          created_at?: string
          href?: string | null
          id?: string
          listing_id?: string | null
          message_id?: string | null
        }
        Relationships: []
      }
      user_domain_import_batches: {
        Row: {
          completed_at: string | null
          connection_id: string | null
          created_at: string
          duplicate_count: number
          error_sample: Json
          failed_count: number
          id: string
          mode: string
          new_count: number
          progress_current: number
          progress_total: number
          source: Database["public"]["Enums"]["user_domain_source"]
          stage: string
          stage_detail: string | null
          stage_updated_at: string
          started_at: string
          total_rows: number
          user_id: string
        }
        Insert: {
          completed_at?: string | null
          connection_id?: string | null
          created_at?: string
          duplicate_count?: number
          error_sample?: Json
          failed_count?: number
          id?: string
          mode?: string
          new_count?: number
          progress_current?: number
          progress_total?: number
          source: Database["public"]["Enums"]["user_domain_source"]
          stage?: string
          stage_detail?: string | null
          stage_updated_at?: string
          started_at?: string
          total_rows?: number
          user_id: string
        }
        Update: {
          completed_at?: string | null
          connection_id?: string | null
          created_at?: string
          duplicate_count?: number
          error_sample?: Json
          failed_count?: number
          id?: string
          mode?: string
          new_count?: number
          progress_current?: number
          progress_total?: number
          source?: Database["public"]["Enums"]["user_domain_source"]
          stage?: string
          stage_detail?: string | null
          stage_updated_at?: string
          started_at?: string
          total_rows?: number
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "user_domain_import_batches_connection_id_fkey"
            columns: ["connection_id"]
            isOneToOne: false
            referencedRelation: "user_registrar_connections"
            referencedColumns: ["id"]
          },
        ]
      }
      user_domains: {
        Row: {
          created_at: string
          default_action: string
          domain: string
          expiry_date: string | null
          id: string
          imported_at: string
          last_sync_at: string | null
          linked_listing_id: string | null
          nameservers: string[] | null
          notes: string | null
          registrar: string | null
          source: Database["public"]["Enums"]["user_domain_source"]
          source_ref: string | null
          suggested_category: string | null
          suggested_currency: string | null
          suggested_description: string | null
          suggested_min_offer: number | null
          suggested_price: number | null
          suggested_tags: string[] | null
          updated_at: string
          user_id: string
          verification_method:
            | Database["public"]["Enums"]["user_domain_verification_method"]
            | null
          verification_status: Database["public"]["Enums"]["user_domain_verification_status"]
          verification_token: string | null
          verified_at: string | null
          whois_registrant_email: string | null
        }
        Insert: {
          created_at?: string
          default_action?: string
          domain: string
          expiry_date?: string | null
          id?: string
          imported_at?: string
          last_sync_at?: string | null
          linked_listing_id?: string | null
          nameservers?: string[] | null
          notes?: string | null
          registrar?: string | null
          source?: Database["public"]["Enums"]["user_domain_source"]
          source_ref?: string | null
          suggested_category?: string | null
          suggested_currency?: string | null
          suggested_description?: string | null
          suggested_min_offer?: number | null
          suggested_price?: number | null
          suggested_tags?: string[] | null
          updated_at?: string
          user_id: string
          verification_method?:
            | Database["public"]["Enums"]["user_domain_verification_method"]
            | null
          verification_status?: Database["public"]["Enums"]["user_domain_verification_status"]
          verification_token?: string | null
          verified_at?: string | null
          whois_registrant_email?: string | null
        }
        Update: {
          created_at?: string
          default_action?: string
          domain?: string
          expiry_date?: string | null
          id?: string
          imported_at?: string
          last_sync_at?: string | null
          linked_listing_id?: string | null
          nameservers?: string[] | null
          notes?: string | null
          registrar?: string | null
          source?: Database["public"]["Enums"]["user_domain_source"]
          source_ref?: string | null
          suggested_category?: string | null
          suggested_currency?: string | null
          suggested_description?: string | null
          suggested_min_offer?: number | null
          suggested_price?: number | null
          suggested_tags?: string[] | null
          updated_at?: string
          user_id?: string
          verification_method?:
            | Database["public"]["Enums"]["user_domain_verification_method"]
            | null
          verification_status?: Database["public"]["Enums"]["user_domain_verification_status"]
          verification_token?: string | null
          verified_at?: string | null
          whois_registrant_email?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "user_domains_linked_listing_id_fkey"
            columns: ["linked_listing_id"]
            isOneToOne: false
            referencedRelation: "listings"
            referencedColumns: ["id"]
          },
        ]
      }
      user_memberships: {
        Row: {
          cancel_at_period_end: boolean
          created_at: string
          current_period_end: string | null
          environment: string
          id: string
          status: string
          stripe_customer_id: string | null
          stripe_subscription_id: string | null
          tier_id: string
          updated_at: string
          user_id: string
        }
        Insert: {
          cancel_at_period_end?: boolean
          created_at?: string
          current_period_end?: string | null
          environment?: string
          id?: string
          status?: string
          stripe_customer_id?: string | null
          stripe_subscription_id?: string | null
          tier_id: string
          updated_at?: string
          user_id: string
        }
        Update: {
          cancel_at_period_end?: boolean
          created_at?: string
          current_period_end?: string | null
          environment?: string
          id?: string
          status?: string
          stripe_customer_id?: string | null
          stripe_subscription_id?: string | null
          tier_id?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "user_memberships_tier_id_fkey"
            columns: ["tier_id"]
            isOneToOne: false
            referencedRelation: "membership_tiers"
            referencedColumns: ["id"]
          },
        ]
      }
      user_notifications: {
        Row: {
          body: string | null
          created_at: string
          id: string
          kind: string
          link: string | null
          metadata: Json
          read_at: string | null
          title: string
          user_id: string
        }
        Insert: {
          body?: string | null
          created_at?: string
          id?: string
          kind: string
          link?: string | null
          metadata?: Json
          read_at?: string | null
          title: string
          user_id: string
        }
        Update: {
          body?: string | null
          created_at?: string
          id?: string
          kind?: string
          link?: string | null
          metadata?: Json
          read_at?: string | null
          title?: string
          user_id?: string
        }
        Relationships: []
      }
      user_registrar_connections: {
        Row: {
          account_ref: string | null
          api_key_ciphertext: string
          api_secret_ciphertext: string | null
          created_at: string
          domains_count: number
          extra: Json
          id: string
          label: string | null
          last_sync_at: string | null
          last_sync_error: string | null
          registrar: Database["public"]["Enums"]["registrar_provider"]
          status: string
          updated_at: string
          user_id: string
        }
        Insert: {
          account_ref?: string | null
          api_key_ciphertext: string
          api_secret_ciphertext?: string | null
          created_at?: string
          domains_count?: number
          extra?: Json
          id?: string
          label?: string | null
          last_sync_at?: string | null
          last_sync_error?: string | null
          registrar: Database["public"]["Enums"]["registrar_provider"]
          status?: string
          updated_at?: string
          user_id: string
        }
        Update: {
          account_ref?: string | null
          api_key_ciphertext?: string
          api_secret_ciphertext?: string | null
          created_at?: string
          domains_count?: number
          extra?: Json
          id?: string
          label?: string | null
          last_sync_at?: string | null
          last_sync_error?: string | null
          registrar?: Database["public"]["Enums"]["registrar_provider"]
          status?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      user_roles: {
        Row: {
          created_at: string
          id: string
          role: Database["public"]["Enums"]["app_role"]
          user_id: string
        }
        Insert: {
          created_at?: string
          id?: string
          role: Database["public"]["Enums"]["app_role"]
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          role?: Database["public"]["Enums"]["app_role"]
          user_id?: string
        }
        Relationships: []
      }
      user_viewdns_keys: {
        Row: {
          api_key_ciphertext: string
          created_at: string
          label: string | null
          last_error: string | null
          last_used_at: string | null
          updated_at: string
          user_id: string
        }
        Insert: {
          api_key_ciphertext: string
          created_at?: string
          label?: string | null
          last_error?: string | null
          last_used_at?: string | null
          updated_at?: string
          user_id: string
        }
        Update: {
          api_key_ciphertext?: string
          created_at?: string
          label?: string | null
          last_error?: string | null
          last_used_at?: string | null
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      watch_alerts: {
        Row: {
          created_at: string
          id: string
          kind: Database["public"]["Enums"]["watch_alert_kind"]
          listing_id: string
          new_value: Json | null
          old_value: Json | null
          read_at: string | null
          user_id: string
        }
        Insert: {
          created_at?: string
          id?: string
          kind: Database["public"]["Enums"]["watch_alert_kind"]
          listing_id: string
          new_value?: Json | null
          old_value?: Json | null
          read_at?: string | null
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          kind?: Database["public"]["Enums"]["watch_alert_kind"]
          listing_id?: string
          new_value?: Json | null
          old_value?: Json | null
          read_at?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "watch_alerts_listing_id_fkey"
            columns: ["listing_id"]
            isOneToOne: false
            referencedRelation: "listings"
            referencedColumns: ["id"]
          },
        ]
      }
      webhook_events: {
        Row: {
          attempts: number
          created_at: string
          environment: string | null
          error_message: string | null
          event_created_at: string | null
          event_id: string | null
          event_type: string | null
          first_seen_at: string
          id: string
          last_attempt_at: string | null
          listing_id: string | null
          payload: Json | null
          source: string
          status: string
          user_id: string | null
        }
        Insert: {
          attempts?: number
          created_at?: string
          environment?: string | null
          error_message?: string | null
          event_created_at?: string | null
          event_id?: string | null
          event_type?: string | null
          first_seen_at?: string
          id?: string
          last_attempt_at?: string | null
          listing_id?: string | null
          payload?: Json | null
          source?: string
          status?: string
          user_id?: string | null
        }
        Update: {
          attempts?: number
          created_at?: string
          environment?: string | null
          error_message?: string | null
          event_created_at?: string | null
          event_id?: string | null
          event_type?: string | null
          first_seen_at?: string
          id?: string
          last_attempt_at?: string | null
          listing_id?: string | null
          payload?: Json | null
          source?: string
          status?: string
          user_id?: string | null
        }
        Relationships: []
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      _auction_notify: {
        Args: {
          p_auction: string
          p_body: string
          p_kind: string
          p_listing: string
          p_meta: Json
          p_title: string
          p_user: string
        }
        Returns: undefined
      }
      admin_ban_bidder: {
        Args: { p_auction_id: string; p_reason: string; p_user_id: string }
        Returns: undefined
      }
      admin_cancel_auction: {
        Args: { p_auction_id: string; p_reason: string }
        Returns: undefined
      }
      admin_extend_auction: {
        Args: { p_auction_id: string; p_minutes: number }
        Returns: undefined
      }
      admin_get_czds_import_schedule: { Args: never; Returns: Json }
      admin_get_drops_schedule: { Args: never; Returns: Json }
      admin_get_takeover_schedule: { Args: never; Returns: Json }
      admin_set_backup_cron: {
        Args: {
          p_enabled: boolean
          p_hook_url: string
          p_schedule: string
          p_secret: string
        }
        Returns: Json
      }
      admin_set_czds_import_schedule: {
        Args: {
          p_budget_ms: number
          p_enabled: boolean
          p_max_domains_per_tld: number
          p_max_tlds: number
          p_schedule: string
        }
        Returns: Json
      }
      admin_set_drops_schedule: {
        Args: { p_import_cap: number; p_schedule: string }
        Returns: Json
      }
      admin_set_takeover_schedule: {
        Args: {
          p_activate_cron: string
          p_deactivate_cron: string
          p_duration_days: number
          p_enabled: boolean
          p_limit: number
          p_secret: string
          p_url: string
        }
        Returns: Json
      }
      archive_expired_banner_slots: { Args: never; Returns: number }
      bump_banner_slot_metric: {
        Args: { p_kind: string; p_seconds?: number; p_slot_id: string }
        Returns: undefined
      }
      bump_listing_metric:
        | { Args: { p_kind: string; p_listing_id: string }; Returns: undefined }
        | {
            Args: {
              p_device?: string
              p_kind: string
              p_listing_id: string
              p_listing_type?: string
            }
            Returns: undefined
          }
      bump_redirect_hit: { Args: { _from_path: string }; Returns: undefined }
      check_rate_limit: {
        Args: {
          p_action: string
          p_identifier: string
          p_max_count: number
          p_window_seconds: number
        }
        Returns: boolean
      }
      get_cron_activity: {
        Args: { p_hours?: number }
        Returns: {
          active: boolean
          avg_ms_24h: number
          avg_ms_window: number
          failed_24h: number
          failed_window: number
          jobid: number
          jobname: string
          last_end: string
          last_return_message: string
          last_start: string
          last_status: string
          max_ms_24h: number
          max_ms_window: number
          runs_24h: number
          runs_window: number
          schedule: string
          succeeded_24h: number
          succeeded_window: number
        }[]
      }
      get_cron_health: {
        Args: never
        Returns: {
          active: boolean
          command: string
          jobid: number
          jobname: string
          last_end: string
          last_return_message: string
          last_start: string
          last_status: string
          schedule: string
        }[]
      }
      get_cron_job_active: { Args: { p_job_name: string }; Returns: boolean }
      get_favorites_counts: {
        Args: { p_listing_ids: string[] }
        Returns: {
          favorites_count: number
          listing_id: string
        }[]
      }
      get_public_listing_promotions: {
        Args: { p_listing_ids: string[] }
        Returns: {
          addon_slug: string
          created_at: string
          ends_at: string
          id: string
          listing_id: string
          starts_at: string
        }[]
      }
      get_public_seller_badges: {
        Args: { p_user_ids: string[] }
        Returns: {
          current_period_end: string
          id: string
          kind: string
          status: string
          user_id: string
        }[]
      }
      get_recent_http_responses: {
        Args: { p_limit?: number }
        Returns: {
          created: string
          error_msg: string
          id: number
          status_code: number
        }[]
      }
      get_sellers_show_in_browse: {
        Args: { p_user_ids: string[] }
        Returns: {
          show_in_browse: boolean
          user_id: string
        }[]
      }
      get_ticker_click_counts: {
        Args: never
        Returns: {
          clicks_7d: number
          href: string
          last_click_at: string
          listing_id: string
          message_id: string
          total_clicks: number
        }[]
      }
      has_role: {
        Args: {
          _role: Database["public"]["Enums"]["app_role"]
          _user_id: string
        }
        Returns: boolean
      }
      insights_devices: {
        Args: { p_from: string; p_to: string }
        Returns: {
          device: string
          events: number
          sessions: number
        }[]
      }
      insights_domain_detail: {
        Args: { p_domain: string; p_from: string; p_to: string }
        Returns: Json
      }
      insights_events_hourly: {
        Args: { p_from: string; p_to: string }
        Returns: {
          bucket: string
          events: number
          sessions: number
          users: number
        }[]
      }
      insights_events_summary: {
        Args: { p_from: string; p_to: string }
        Returns: {
          event_name: string
          total: number
          unique_sessions: number
          unique_users: number
        }[]
      }
      insights_funnel: {
        Args: { p_from: string; p_to: string }
        Returns: {
          count: number
          step: string
        }[]
      }
      insights_recent_events: {
        Args: { p_limit?: number }
        Returns: {
          created_at: string
          event_name: string
          id: string
          path: string
          properties: Json
          session_id: string
          source: string
          user_id: string
        }[]
      }
      insights_referrers: {
        Args: { p_from: string; p_limit?: number; p_to: string }
        Returns: {
          referrer: string
          sessions: number
          visits: number
        }[]
      }
      insights_search_terms: {
        Args: { p_from: string; p_limit?: number; p_to: string }
        Returns: {
          q: string
          searches: number
          zero_results: number
        }[]
      }
      insights_top_ctas: {
        Args: { p_from: string; p_limit?: number; p_to: string }
        Returns: {
          clicks: number
          label: string
          sessions: number
        }[]
      }
      insights_top_domains: {
        Args: { p_from: string; p_limit?: number; p_to: string }
        Returns: {
          clicks: number
          domain: string
          favorites: number
          views: number
        }[]
      }
      insights_top_paths: {
        Args: { p_from: string; p_limit?: number; p_to: string }
        Returns: {
          path: string
          sessions: number
          views: number
        }[]
      }
      mark_auction_paid: {
        Args: { p_auction_id: string; p_order_id?: string }
        Returns: undefined
      }
      place_bid: {
        Args: {
          p_amount: number
          p_auction_id: string
          p_idempotency_key?: string
          p_max_amount?: number
        }
        Returns: Json
      }
      process_auction_lifecycle: { Args: never; Returns: Json }
      prune_backup_event_log: { Args: never; Returns: number }
      prune_loader_failure_logs: { Args: never; Returns: number }
      publish_scheduled_blog_posts: { Args: never; Returns: number }
      record_blog_post_view: { Args: { p_post_id: string }; Returns: undefined }
      record_ticker_click: {
        Args: { p_href: string; p_listing_id: string; p_message_id: string }
        Returns: undefined
      }
      relist_expired_grace_rentals: { Args: never; Returns: undefined }
      set_blog_news_cron: {
        Args: { p_schedule: string; p_secret: string; p_url: string }
        Returns: undefined
      }
      set_blog_post_reaction: {
        Args: { p_post_id: string; p_reaction: string; p_session_hash: string }
        Returns: string
      }
      set_cron_job_active: {
        Args: { p_active: boolean; p_job_name: string }
        Returns: boolean
      }
      unset_blog_news_cron: { Args: never; Returns: undefined }
    }
    Enums: {
      app_role: "admin" | "moderator" | "user" | "auditor"
      drop_status: "pending" | "approved" | "rejected"
      listing_status:
        | "draft"
        | "active"
        | "pending"
        | "sold"
        | "rented"
        | "archived"
      listing_type: "buy" | "rent" | "auction"
      offer_status:
        | "pending"
        | "accepted"
        | "declined"
        | "countered"
        | "withdrawn"
      order_status:
        | "pending"
        | "paid"
        | "transfer_pending"
        | "completed"
        | "refunded"
        | "failed"
      registrar: "namecheap" | "godaddy" | "dynadot" | "porkbun" | "sav"
      registrar_provider:
        | "godaddy"
        | "namecheap"
        | "dynadot"
        | "sav"
        | "namecom"
      rental_status: "pending" | "active" | "past_due" | "canceled" | "ended"
      user_domain_source:
        | "csv"
        | "manual"
        | "godaddy"
        | "namecheap"
        | "dynadot"
        | "sav"
        | "namecom"
        | "oauth_google"
        | "oauth_generic"
        | "whois_lookup"
        | "nameserver_lookup"
      user_domain_verification_method:
        | "registrar_connection"
        | "dns_txt"
        | "whois_email"
      user_domain_verification_status:
        | "not_required"
        | "pending"
        | "verified"
        | "failed"
      verification_status: "unverified" | "pending" | "verified" | "failed"
      watch_alert_kind:
        | "became_available"
        | "became_unavailable"
        | "buy_price_dropped"
        | "buy_price_increased"
        | "rent_price_dropped"
        | "rent_price_increased"
        | "status_changed"
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {
      app_role: ["admin", "moderator", "user", "auditor"],
      drop_status: ["pending", "approved", "rejected"],
      listing_status: [
        "draft",
        "active",
        "pending",
        "sold",
        "rented",
        "archived",
      ],
      listing_type: ["buy", "rent", "auction"],
      offer_status: [
        "pending",
        "accepted",
        "declined",
        "countered",
        "withdrawn",
      ],
      order_status: [
        "pending",
        "paid",
        "transfer_pending",
        "completed",
        "refunded",
        "failed",
      ],
      registrar: ["namecheap", "godaddy", "dynadot", "porkbun", "sav"],
      registrar_provider: ["godaddy", "namecheap", "dynadot", "sav", "namecom"],
      rental_status: ["pending", "active", "past_due", "canceled", "ended"],
      user_domain_source: [
        "csv",
        "manual",
        "godaddy",
        "namecheap",
        "dynadot",
        "sav",
        "namecom",
        "oauth_google",
        "oauth_generic",
        "whois_lookup",
        "nameserver_lookup",
      ],
      user_domain_verification_method: [
        "registrar_connection",
        "dns_txt",
        "whois_email",
      ],
      user_domain_verification_status: [
        "not_required",
        "pending",
        "verified",
        "failed",
      ],
      verification_status: ["unverified", "pending", "verified", "failed"],
      watch_alert_kind: [
        "became_available",
        "became_unavailable",
        "buy_price_dropped",
        "buy_price_increased",
        "rent_price_dropped",
        "rent_price_increased",
        "status_changed",
      ],
    },
  },
} as const
