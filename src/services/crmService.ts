import { v4 as uuidv4 } from "uuid";
import { Repository } from "../repositories/repository.js";
import { CrmRecord, InboundMessagePayload } from "../types.js";
import { nowIso } from "../utils/time.js";

export class CrmService {
  constructor(private readonly repository: Repository) {}

  lookupByPhone(phoneE164: string): CrmRecord[] {
    return this.repository.findCrmByPhone(phoneE164);
  }

  createLead(phoneE164: string, payload: InboundMessagePayload): CrmRecord {
    const timestamp = nowIso();
    const record: CrmRecord = {
      crm_record_id: uuidv4(),
      phone_e164: phoneE164,
      whatsapp_number_type: "bot",
      record_type: "lead",
      first_contact_at: timestamp,
      last_contact_at: timestamp,
      lead_source: "whatsapp",
      current_stage: "new_lead_intake",
      bot_eligible: true,
      consent_metadata: {
        optInCaptured: true,
        source: "inbound_whatsapp",
      },
      intake: {
        service_type: "tax_refund_onboarding",
        full_name: payload.profileName,
        qualification_answers: {
          service_type: "tax_refund_onboarding",
        },
        document_status: "not_requested",
        signature_status: "not_requested",
        missing_requirements: [
          "full_name",
          "location",
        ],
      },
    };

    this.repository.upsertCrmRecord(record);
    return record;
  }

  createOutboundLead(phoneE164: string, profileName?: string): CrmRecord {
    const timestamp = nowIso();
    const record: CrmRecord = {
      crm_record_id: uuidv4(),
      phone_e164: phoneE164,
      whatsapp_number_type: "bot",
      record_type: "lead",
      first_contact_at: timestamp,
      last_contact_at: timestamp,
      lead_source: "whatsapp_outbound_template",
      current_stage: "outbound_template_sent",
      bot_eligible: true,
      consent_metadata: {
        optInCaptured: true,
        source: "outbound_whatsapp_template",
      },
      intake: {
        service_type: "tax_refund_onboarding",
        full_name: profileName,
        qualification_answers: {
          service_type: "tax_refund_onboarding",
        },
        document_status: "not_requested",
        signature_status: "not_requested",
        missing_requirements: profileName ? ["location"] : ["full_name", "location"],
      },
    };

    this.repository.upsertCrmRecord(record);
    return record;
  }

  upsertRecord(record: CrmRecord): CrmRecord {
    this.repository.upsertCrmRecord(record);
    return record;
  }

  updateLastContact(crmRecordId: string): CrmRecord {
    const record = this.repository.findCrmById(crmRecordId);
    if (!record) {
      throw new Error(`CRM record not found: ${crmRecordId}`);
    }

    const updated: CrmRecord = {
      ...record,
      last_contact_at: nowIso(),
    };
    this.repository.upsertCrmRecord(updated);
    return updated;
  }

  updateIntakeFields(
    crmRecordId: string,
    fields: Partial<CrmRecord["intake"]>,
    currentStage?: string,
  ): CrmRecord {
    const record = this.repository.findCrmById(crmRecordId);
    if (!record) {
      throw new Error(`CRM record not found: ${crmRecordId}`);
    }

    const intake = {
      ...record.intake,
      ...fields,
    };

    const updated: CrmRecord = {
      ...record,
      last_contact_at: nowIso(),
      current_stage: currentStage ?? record.current_stage,
      intake,
    };

    this.repository.upsertCrmRecord(updated);
    return updated;
  }

  pushSummary(crmRecordId: string, summaryText: string): void {
    const record = this.repository.findCrmById(crmRecordId);
    if (!record) {
      throw new Error(`CRM record not found: ${crmRecordId}`);
    }

    const updated: CrmRecord = {
      ...record,
      current_stage: `${record.current_stage} | summary:${summaryText.slice(0, 80)}`,
      last_contact_at: nowIso(),
    };

    this.repository.upsertCrmRecord(updated);
  }
}
