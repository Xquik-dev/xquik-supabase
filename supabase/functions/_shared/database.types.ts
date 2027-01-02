interface TableShape<Row, Insert> {
  Row: Row;
  ComputedFields: never;
  Insert: Insert;
  Update: Partial<Insert>;
  Relationships: [];
}

type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[];

interface Database {
  "public": {
    Tables: {
      "xquik_actions": TableShape<{
        "created_at": string;
        "finished_at": string | null;
        "http_status": number | null;
        "id": number;
        "idempotency_key": string | null;
        "operation_id": string;
        "params": NonNullable<Json>;
        "request_id": number | null;
        "response": Json | null;
        "status": string;
      }, {
        "created_at"?: string;
        "finished_at"?: string | null;
        "http_status"?: number | null;
        "id"?: never;
        "idempotency_key"?: string | null;
        "operation_id": string;
        "params"?: NonNullable<Json>;
        "request_id"?: number | null;
        "response"?: Json | null;
        "status"?: string;
      }>;
      "xquik_events": TableShape<{
        "delivery_id": string | null;
        "event_type": string;
        "monitor_id": string | null;
        "occurred_at": string;
        "payload": NonNullable<Json>;
        "received_at": string;
        "stream_event_id": string;
      }, {
        "delivery_id"?: string | null;
        "event_type": string;
        "monitor_id"?: string | null;
        "occurred_at": string;
        "payload": NonNullable<Json>;
        "received_at"?: string;
        "stream_event_id": string;
      }>;
      "xquik_webhook_nonces": TableShape<{
        "nonce": string;
        "seen_at": string;
      }, {
        "nonce": string;
        "seen_at"?: string;
      }>;
    };
    Views: Record<symbol, never>;
    Functions: Record<symbol, never>;
    Enums: Record<symbol, never>;
    CompositeTypes: Record<symbol, never>;
  };
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">;

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">];

type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  } ? keyof (
      & DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
      & DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"]
    )
    : never = never,
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals } ? (
    & DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    & DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"]
  )[TableName] extends {
    Row: infer Row;
  } ? Row
  : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] & DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
      Row: infer Row;
    } ? Row
    : never
  : never;

type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  } ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
    Insert: infer Insert;
  } ? Insert
  : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
      Insert: infer Insert;
    } ? Insert
    : never
  : never;

type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  } ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
    Update: infer Update;
  } ? Update
  : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
      Update: infer Update;
    } ? Update
    : never
  : never;

type Enums<
  DefaultSchemaEnumNameOrOptions extends { schema: keyof DatabaseWithoutInternals },
  EnumName extends DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  } ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never = never,
> = DefaultSchemaEnumNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
  : never;

type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  } ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never = never,
> = PublicCompositeTypeNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
  : never;

const Constants = {
  "public": {
    Enums: {},
  },
} as const;

export type { CompositeTypes, Database, Enums, Json, Tables, TablesInsert, TablesUpdate };
export { Constants };
