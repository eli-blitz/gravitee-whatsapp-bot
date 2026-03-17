export type ConversationStatus =
  | "new_inbound"
  | "crm_match_pending"
  | "new_lead_intake"
  | "awaiting_customer_reply"
  | "document_collection"
  | "signature_pending"
  | "human_review"
  | "human_active"
  | "completed"
  | "closed_no_response";

export type RecordType = "lead" | "customer";

export type Classification =
  | "new_lead"
  | "existing_lead"
  | "existing_customer"
  | "duplicate_ambiguous";

export type MessageDirection = "inbound" | "outbound";
export type ConversationLanguage = "he" | "en";

export type HandoffReason =
  | "customer_requested_human"
  | "sensitive_question"
  | "frustration_detected"
  | "duplicate_match"
  | "high_value_lead"
  | "manual_takeover"
  | "bot_unclear";

export type EventType =
  | "message_received"
  | "message_sent"
  | "lead_created"
  | "bot_flow_started"
  | "human_takeover"
  | "documents_requested"
  | "documents_received"
  | "signature_requested"
  | "signature_completed"
  | "summary_sent_to_crm";

export type BotFlag =
  | "bot_active"
  | "waiting_for_customer"
  | "human_review"
  | "completed";

export interface Message {
  id: string;
  conversationId: string;
  direction: MessageDirection;
  body: string;
  providerMessageId?: string;
  createdAt: string;
}

export interface IntakeData {
  full_name?: string;
  service_type?: string;
  location?: string;
  urgency?: string;
  existing_business_status?: string;
  qualification_answers: Record<string, string>;
  document_status: "not_requested" | "requested" | "received";
  signature_status: "not_requested" | "pending" | "completed";
  missing_requirements: string[];
}

export interface CrmRecord {
  crm_record_id: string;
  phone_e164: string;
  whatsapp_number_type: "bot" | "crm";
  record_type: RecordType;
  first_contact_at: string;
  last_contact_at: string;
  lead_source: string;
  current_stage: string;
  owner_user_id?: string;
  bot_eligible: boolean;
  human_owner?: string;
  consent_metadata?: {
    optInCaptured: boolean;
    source: string;
  };
  intake: IntakeData;
}

export interface Conversation {
  conversation_id: string;
  crm_record_id: string;
  phone_e164: string;
  channel: "whatsapp";
  language?: ConversationLanguage;
  status: ConversationStatus;
  last_inbound_at?: string;
  last_outbound_at?: string;
  within_24h_window: boolean;
  bot_state: string;
  bot_flag: BotFlag;
  summary_last_sent_at?: string;
  handoff_reason?: HandoffReason;
  human_owner?: string;
  created_at: string;
  updated_at: string;
}

export interface EventLog {
  id: string;
  conversationId: string;
  crmRecordId: string;
  type: EventType;
  occurredAt: string;
  payload: unknown;
}

export interface DailySummary {
  conversationId: string;
  crmRecordId: string;
  generatedAt: string;
  latestCustomerIntent: string;
  currentOnboardingStage: string;
  missingItems: string[];
  unresolvedQuestions: string[];
  recommendedNextAction: string;
}

export interface DataStoreShape {
  crmRecords: CrmRecord[];
  conversations: Conversation[];
  messages: Message[];
  events: EventLog[];
  summaries: DailySummary[];
}

export interface InboundMessagePayload {
  from: string;
  body: string;
  providerMessageId?: string;
  profileName?: string;
}
