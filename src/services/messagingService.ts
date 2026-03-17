import { v4 as uuidv4 } from "uuid";
import { Repository } from "../repositories/repository.js";
import { Conversation, Message } from "../types.js";
import { nowIso } from "../utils/time.js";
import { SendTemplateInput, WhatsAppCloudService } from "./whatsappCloudService.js";

export class MessagingService {
  constructor(
    private readonly repository: Repository,
    private readonly whatsappCloudService?: WhatsAppCloudService,
  ) {}

  recordInboundMessage(
    conversation: Conversation,
    body: string,
    providerMessageId?: string,
  ): Message {
    const message: Message = {
      id: uuidv4(),
      conversationId: conversation.conversation_id,
      direction: "inbound",
      body,
      providerMessageId,
      createdAt: nowIso(),
    };

    this.repository.addMessage(message);
    this.repository.updateConversation(conversation.conversation_id, (current) => {
      current.last_inbound_at = message.createdAt;
      current.within_24h_window = true;
    });

    return message;
  }

  async sendText(conversation: Conversation, body: string): Promise<Message> {
    let providerMessageId: string | undefined;
    if (this.whatsappCloudService?.isEnabled()) {
      if (!conversation.within_24h_window) {
        throw new Error("Cannot send a free-form WhatsApp reply outside the 24-hour window. Use a template message instead.");
      }
      providerMessageId = await this.whatsappCloudService.sendTextMessage(conversation.phone_e164, body);
    }

    const message: Message = {
      id: uuidv4(),
      conversationId: conversation.conversation_id,
      direction: "outbound",
      body,
      providerMessageId,
      createdAt: nowIso(),
    };

    this.repository.addMessage(message);
    this.repository.updateConversation(conversation.conversation_id, (current) => {
      current.last_outbound_at = message.createdAt;
    });

    return message;
  }

  async sendTemplate(
    conversation: Conversation,
    input: SendTemplateInput,
  ): Promise<Message> {
    const providerMessageId = await this.whatsappCloudService?.sendTemplateMessage(input);
    const bodySummary = `template:${input.templateName} (${input.languageCode})`;

    const message: Message = {
      id: uuidv4(),
      conversationId: conversation.conversation_id,
      direction: "outbound",
      body: bodySummary,
      providerMessageId,
      createdAt: nowIso(),
    };

    this.repository.addMessage(message);
    this.repository.updateConversation(conversation.conversation_id, (current) => {
      current.last_outbound_at = message.createdAt;
      current.within_24h_window = false;
    });

    return message;
  }
}
