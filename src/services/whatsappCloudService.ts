import { config } from "../config.js";

export interface CloudInboundMessage {
  from: string;
  body: string;
  providerMessageId?: string;
  profileName?: string;
}

export interface SendTemplateInput {
  to: string;
  templateName: string;
  languageCode: string;
  bodyParameters?: string[];
}

export class WhatsAppCloudService {
  private readonly apiVersion = config.whatsappApiVersion;
  private readonly accessToken = config.whatsappAccessToken;
  private readonly phoneNumberId = config.whatsappPhoneNumberId;

  isEnabled(): boolean {
    return Boolean(this.accessToken && this.phoneNumberId);
  }

  verifyWebhook(mode?: string, verifyToken?: string, challenge?: string): string | null {
    if (mode !== "subscribe" || verifyToken !== config.whatsappWebhookVerifyToken) {
      return null;
    }

    return challenge ?? "";
  }

  extractInboundMessages(payload: unknown): CloudInboundMessage[] {
    const root = this.asObject(payload);
    const entries = Array.isArray(root.entry) ? root.entry : [];
    const messages: CloudInboundMessage[] = [];

    for (const entry of entries) {
      const entryObject = this.asObject(entry);
      const changes = Array.isArray(entryObject.changes) ? entryObject.changes : [];

      for (const change of changes) {
        const changeObject = this.asObject(change);
        const value = this.asObject(changeObject.value);
        const contacts = Array.isArray(value.contacts) ? value.contacts : [];
        const profileName =
          this.asObject(contacts[0]).profile &&
          this.asObject(this.asObject(contacts[0]).profile).name
            ? String(this.asObject(this.asObject(contacts[0]).profile).name)
            : undefined;

        const inboundMessages = Array.isArray(value.messages) ? value.messages : [];
        for (const message of inboundMessages) {
          const messageObject = this.asObject(message);
          const from = typeof messageObject.from === "string" ? messageObject.from : undefined;
          const providerMessageId = typeof messageObject.id === "string" ? messageObject.id : undefined;
          const body = this.extractMessageBody(messageObject);

          if (from && body) {
            messages.push({
              from: `whatsapp:${from}`,
              body,
              providerMessageId,
              profileName,
            });
          }
        }
      }
    }

    return messages;
  }

  async sendTextMessage(to: string, body: string): Promise<string | undefined> {
    if (!this.isEnabled()) {
      return undefined;
    }

    const response = await this.postMessages({
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to: this.normalizePhone(to),
      type: "text",
      text: {
        preview_url: false,
        body,
      },
    });

    return this.extractOutgoingMessageId(response);
  }

  async sendTemplateMessage(input: SendTemplateInput): Promise<string | undefined> {
    if (!this.isEnabled()) {
      return undefined;
    }

    const components = input.bodyParameters?.length
      ? [
          {
            type: "body",
            parameters: input.bodyParameters.map((text) => ({
              type: "text",
              text,
            })),
          },
        ]
      : undefined;

    const response = await this.postMessages({
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to: this.normalizePhone(input.to),
      type: "template",
      template: {
        name: input.templateName,
        language: {
          code: input.languageCode,
        },
        ...(components ? { components } : {}),
      },
    });

    return this.extractOutgoingMessageId(response);
  }

  private async postMessages(payload: Record<string, unknown>): Promise<unknown> {
    if (!this.accessToken || !this.phoneNumberId) {
      throw new Error("WhatsApp Cloud API is not configured");
    }

    const response = await fetch(
      `https://graph.facebook.com/${this.apiVersion}/${this.phoneNumberId}/messages`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${this.accessToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(payload),
      },
    );

    const json = (await response.json()) as { error?: { message?: string } };
    if (!response.ok) {
      throw new Error(json.error?.message ?? `WhatsApp Cloud API request failed with ${response.status}`);
    }

    return json;
  }

  private extractOutgoingMessageId(payload: unknown): string | undefined {
    const root = this.asObject(payload);
    const messages = Array.isArray(root.messages) ? root.messages : [];
    const first = this.asObject(messages[0]);
    return typeof first.id === "string" ? first.id : undefined;
  }

  private extractMessageBody(message: Record<string, unknown>): string | undefined {
    if (typeof message.text === "object" && message.text) {
      const text = this.asObject(message.text).body;
      if (typeof text === "string") {
        return text;
      }
    }

    if (typeof message.button === "object" && message.button) {
      const text = this.asObject(message.button).text;
      if (typeof text === "string") {
        return text;
      }
    }

    if (typeof message.interactive === "object" && message.interactive) {
      const interactive = this.asObject(message.interactive);
      const buttonReply = this.asObject(interactive.button_reply);
      if (typeof buttonReply.title === "string") {
        return buttonReply.title;
      }

      const listReply = this.asObject(interactive.list_reply);
      if (typeof listReply.title === "string") {
        return listReply.title;
      }
    }

    return undefined;
  }

  private normalizePhone(phone: string): string {
    return phone.replace(/^whatsapp:/, "").replace(/^\+/, "");
  }

  private asObject(value: unknown): Record<string, unknown> {
    return value && typeof value === "object" ? (value as Record<string, unknown>) : {};
  }
}
