// GENERATED from the live database schema. Do not edit by hand.
//
// These types describe every table, column, enum and function in
// supabase/migrations/0001_init.sql, so TypeScript can catch a misspelled column
// or a wrong value before the code runs. After any new migration, regenerate:
//   npx supabase@latest gen types typescript --project-id tblyljrfwatmqjxmbwna > lib/supabase/database.types.ts
// (or ask Claude to run "generate_typescript_types" through the Supabase connector).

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
      items: {
        Row: {
          created_at: string
          cycle_ends_on: string | null
          gate_decision: string | null
          gate_note: string | null
          gates: string | null
          id: string
          lesson: string | null
          park_reason: string | null
          review_on: string | null
          status: Database["public"]["Enums"]["item_status"]
          title: string
          track: Database["public"]["Enums"]["track"]
          updated_at: string
          user_id: string
          why: string | null
        }
        Insert: {
          created_at?: string
          cycle_ends_on?: string | null
          gate_decision?: string | null
          gate_note?: string | null
          gates?: string | null
          id?: string
          lesson?: string | null
          park_reason?: string | null
          review_on?: string | null
          status?: Database["public"]["Enums"]["item_status"]
          title: string
          track: Database["public"]["Enums"]["track"]
          updated_at?: string
          user_id: string
          why?: string | null
        }
        Update: {
          created_at?: string
          cycle_ends_on?: string | null
          gate_decision?: string | null
          gate_note?: string | null
          gates?: string | null
          id?: string
          lesson?: string | null
          park_reason?: string | null
          review_on?: string | null
          status?: Database["public"]["Enums"]["item_status"]
          title?: string
          track?: Database["public"]["Enums"]["track"]
          updated_at?: string
          user_id?: string
          why?: string | null
        }
        Relationships: []
      }
      log_entries: {
        Row: {
          created_at: string
          entry_date: string
          first_step: string | null
          id: string
          item_id: string | null
          learned: string | null
          moved_forward: string
          user_id: string
        }
        Insert: {
          created_at?: string
          entry_date: string
          first_step?: string | null
          id?: string
          item_id?: string | null
          learned?: string | null
          moved_forward: string
          user_id: string
        }
        Update: {
          created_at?: string
          entry_date?: string
          first_step?: string | null
          id?: string
          item_id?: string | null
          learned?: string | null
          moved_forward?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "log_entries_item_same_user"
            columns: ["item_id", "user_id"]
            isOneToOne: false
            referencedRelation: "items"
            referencedColumns: ["id", "user_id"]
          },
        ]
      }
      notifications: {
        Row: {
          body: string
          dedupe_key: string
          error: string | null
          fire_at: string
          id: string
          kind: string
          sent_at: string | null
          title: string
          url: string
          user_id: string
        }
        Insert: {
          body: string
          dedupe_key: string
          error?: string | null
          fire_at: string
          id?: string
          kind: string
          sent_at?: string | null
          title: string
          url?: string
          user_id: string
        }
        Update: {
          body?: string
          dedupe_key?: string
          error?: string | null
          fire_at?: string
          id?: string
          kind?: string
          sent_at?: string | null
          title?: string
          url?: string
          user_id?: string
        }
        Relationships: []
      }
      partner_emails: {
        Row: {
          error: string | null
          sent_at: string
          user_id: string
          week_start: string
        }
        Insert: {
          error?: string | null
          sent_at?: string
          user_id: string
          week_start: string
        }
        Update: {
          error?: string | null
          sent_at?: string
          user_id?: string
          week_start?: string
        }
        Relationships: []
      }
      plans: {
        Row: {
          action: string
          created_at: string
          done_at: string | null
          id: string
          item_id: string | null
          trigger_at: string
          trigger_place: string | null
          user_id: string
        }
        Insert: {
          action: string
          created_at?: string
          done_at?: string | null
          id?: string
          item_id?: string | null
          trigger_at: string
          trigger_place?: string | null
          user_id: string
        }
        Update: {
          action?: string
          created_at?: string
          done_at?: string | null
          id?: string
          item_id?: string | null
          trigger_at?: string
          trigger_place?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "plans_item_same_user"
            columns: ["item_id", "user_id"]
            isOneToOne: false
            referencedRelation: "items"
            referencedColumns: ["id", "user_id"]
          },
        ]
      }
      push_subscriptions: {
        Row: {
          auth: string
          created_at: string
          endpoint: string
          id: string
          p256dh: string
          user_id: string
        }
        Insert: {
          auth: string
          created_at?: string
          endpoint: string
          id?: string
          p256dh: string
          user_id: string
        }
        Update: {
          auth?: string
          created_at?: string
          endpoint?: string
          id?: string
          p256dh?: string
          user_id?: string
        }
        Relationships: []
      }
      reviews: {
        Row: {
          completed_at: string | null
          decisions: string | null
          evidence: string | null
          id: string
          last_priority_note: string | null
          user_id: string
          week_start: string
          woop: Json
        }
        Insert: {
          completed_at?: string | null
          decisions?: string | null
          evidence?: string | null
          id?: string
          last_priority_note?: string | null
          user_id: string
          week_start: string
          woop?: Json
        }
        Update: {
          completed_at?: string | null
          decisions?: string | null
          evidence?: string | null
          id?: string
          last_priority_note?: string | null
          user_id?: string
          week_start?: string
          woop?: Json
        }
        Relationships: []
      }
      settings: {
        Row: {
          display_name: string | null
          evening_time: string
          forgiveness_line: string
          morning_time: string
          partner_email: string | null
          partner_name: string | null
          review_dow: number
          review_time: string
          timezone: string
          updated_at: string
          user_id: string
        }
        Insert: {
          display_name?: string | null
          evening_time?: string
          forgiveness_line?: string
          morning_time?: string
          partner_email?: string | null
          partner_name?: string | null
          review_dow?: number
          review_time?: string
          timezone?: string
          updated_at?: string
          user_id: string
        }
        Update: {
          display_name?: string | null
          evening_time?: string
          forgiveness_line?: string
          morning_time?: string
          partner_email?: string | null
          partner_name?: string | null
          review_dow?: number
          review_time?: string
          timezone?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      stuck_events: {
        Row: {
          feeling: Database["public"]["Enums"]["feeling"]
          finished: boolean | null
          id: string
          started_at: string
          tiny_step: string
          user_id: string
        }
        Insert: {
          feeling: Database["public"]["Enums"]["feeling"]
          finished?: boolean | null
          id?: string
          started_at?: string
          tiny_step: string
          user_id: string
        }
        Update: {
          feeling?: Database["public"]["Enums"]["feeling"]
          finished?: boolean | null
          id?: string
          started_at?: string
          tiny_step?: string
          user_id?: string
        }
        Relationships: []
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      claim_due_notifications: {
        Args: { p_limit?: number }
        Returns: {
          body: string
          dedupe_key: string
          error: string | null
          fire_at: string
          id: string
          kind: string
          sent_at: string | null
          title: string
          url: string
          user_id: string
        }[]
        SetofOptions: {
          from: "*"
          to: "notifications"
          isOneToOne: false
          isSetofReturn: true
        }
      }
    }
    Enums: {
      feeling: "overwhelm" | "fear" | "no_conviction" | "other"
      item_status: "live" | "parked" | "retired" | "done"
      track: "cash" | "build" | "signal"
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
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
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
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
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
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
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
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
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
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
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
      feeling: ["overwhelm", "fear", "no_conviction", "other"],
      item_status: ["live", "parked", "retired", "done"],
      track: ["cash", "build", "signal"],
    },
  },
} as const
