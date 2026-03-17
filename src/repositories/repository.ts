import { v4 as uuidv4 } from "uuid";
import { FileStore } from "../data/fileStore.js";
import {
  Conversation,
  CrmRecord,
  DailySummary,
  EventLog,
  HandoffReason,
  Message,
} from "../types.js";
import { nowIso } from "../utils/time.js";

export class Repository {
  constructor(private readonly store: FileStore) {}

  listConversations(): Conversation[] {
    return this.store.getState().conversations;
  }

  listCrmRecords(): CrmRecord[] {
    return this.store.getState().crmRecords;
  }

  listMessages(conversationId?: string): Message[] {
    const messages = this.store.getState().messages;
    return conversationId
      ? messages.filter((message) => message.conversationId === conversationId)
      : messages;
  }

  listSummaries(): DailySummary[] {
    return this.store.getState().summaries;
  }

  listEvents(): EventLog[] {
    return this.store.getState().events;
  }

  findCrmByPhone(phoneE164: string): CrmRecord[] {
    return this.store
      .getState()
      .crmRecords.filter((record) => record.phone_e164 === phoneE164);
  }

  findCrmById(crmRecordId: string): CrmRecord | undefined {
    return this.store
      .getState()
      .crmRecords.find((record) => record.crm_record_id === crmRecordId);
  }

  findConversationById(conversationId: string): Conversation | undefined {
    return this.store
      .getState()
      .conversations.find((conversation) => conversation.conversation_id === conversationId);
  }

  findActiveConversationByPhone(phoneE164: string): Conversation | undefined {
    return this.store
      .getState()
      .conversations.find(
        (conversation) =>
          conversation.phone_e164 === phoneE164 &&
          conversation.status !== "completed" &&
          conversation.status !== "closed_no_response",
      );
  }

  upsertCrmRecord(record: CrmRecord): CrmRecord {
    this.store.update((state) => {
      const index = state.crmRecords.findIndex(
        (existing) => existing.crm_record_id === record.crm_record_id,
      );

      if (index >= 0) {
        state.crmRecords[index] = record;
      } else {
        state.crmRecords.push(record);
      }
    });

    return record;
  }

  createConversation(conversation: Conversation): Conversation {
    this.store.update((state) => {
      state.conversations.push(conversation);
    });
    return conversation;
  }

  updateConversation(conversationId: string, updater: (conversation: Conversation) => void): Conversation {
    let updated: Conversation | undefined;

    this.store.update((state) => {
      const conversation = state.conversations.find(
        (item) => item.conversation_id === conversationId,
      );

      if (!conversation) {
        throw new Error(`Conversation not found: ${conversationId}`);
      }

      updater(conversation);
      conversation.updated_at = nowIso();
      updated = { ...conversation };
    });

    if (!updated) {
      throw new Error(`Conversation not updated: ${conversationId}`);
    }

    return updated;
  }

  addMessage(message: Message): Message {
    this.store.update((state) => {
      state.messages.push(message);
    });
    return message;
  }

  addEvent(event: Omit<EventLog, "id" | "occurredAt">): EventLog {
    const entry: EventLog = {
      id: uuidv4(),
      occurredAt: nowIso(),
      ...event,
    };

    this.store.update((state) => {
      state.events.push(entry);
    });

    return entry;
  }

  saveSummary(summary: DailySummary): DailySummary {
    this.store.update((state) => {
      const index = state.summaries.findIndex(
        (item) => item.conversationId === summary.conversationId,
      );

      if (index >= 0) {
        state.summaries[index] = summary;
      } else {
        state.summaries.push(summary);
      }
    });
    return summary;
  }

  markConversationHandoff(
    conversationId: string,
    handoffReason: HandoffReason,
    humanOwner?: string,
  ): Conversation {
    return this.updateConversation(conversationId, (conversation) => {
      conversation.status = "human_active";
      conversation.bot_state = "human_takeover";
      conversation.bot_flag = "human_review";
      conversation.handoff_reason = handoffReason;
      conversation.human_owner = humanOwner;
    });
  }
}
