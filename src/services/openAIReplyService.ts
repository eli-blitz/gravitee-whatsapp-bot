import OpenAI from "openai";
import { config } from "../config.js";
import { ConversationLanguage, Message } from "../types.js";

export type MessageIntent =
  | "question"
  | "provide_detail"
  | "human_request"
  | "frustrated"
  | "sensitive"
  | "other";

export type ConversationNextStep = "full_name" | "location" | "signup" | "none";

export interface ConversationDecision {
  intent: MessageIntent;
  answerFirst: boolean;
  escalate: boolean;
  nextStep: ConversationNextStep;
}

interface ComposeReplyInput {
  language: ConversationLanguage;
  fallbackReply: string;
  customerMessage?: string;
  recentMessages: Message[];
  conversationState: string;
  objective: string;
  knowledgeContext?: string;
  preserveQuestion?: boolean;
}

export class OpenAIReplyService {
  private readonly client?: OpenAI;
  private readonly model: string;

  constructor() {
    this.model = config.openAIModel;
    this.client = config.openAIApiKey ? new OpenAI({ apiKey: config.openAIApiKey }) : undefined;
  }

  isEnabled(): boolean {
    return Boolean(this.client);
  }

  async classifyIntent(input: {
    language: ConversationLanguage;
    customerMessage: string;
    recentMessages: Message[];
    conversationState: string;
  }): Promise<MessageIntent | undefined> {
    if (!this.client) {
      return undefined;
    }

    const transcript = input.recentMessages
      .slice(-6)
      .map((message) => `${message.direction === "inbound" ? "Customer" : "Bot"}: ${message.body}`)
      .join("\n");

    try {
      const response = await this.client.responses.create({
        model: this.model,
        input: [
          {
            role: "system",
            content: [
              {
                type: "input_text",
                text: [
                  "You classify the latest WhatsApp customer message for a sales and intake bot.",
                  "Return only one label from this exact list:",
                  "question, provide_detail, human_request, frustrated, sensitive, other",
                  "Use question when the customer is asking for information even without a question mark.",
                  "Use provide_detail when they are mainly supplying the requested intake detail.",
                  "Use human_request when they ask for a person, agent, representative, or human help.",
                  "Use frustrated when they clearly sound upset, angry, or are complaining.",
                  "Do not mark brief hesitation like 'wait', 'one sec', 'רגע', 'רגע רגע', or 'שניה' as frustrated.",
                  "Use sensitive for legal/privacy/escalation-risk content.",
                  "Return only the label and nothing else.",
                ].join(" "),
              },
            ],
          },
          {
            role: "user",
            content: [
              {
                type: "input_text",
                text: [
                  `Language: ${input.language}`,
                  `Conversation state: ${input.conversationState}`,
                  `Latest customer message: ${input.customerMessage}`,
                  transcript ? `Recent transcript:\n${transcript}` : "",
                ]
                  .filter(Boolean)
                  .join("\n\n"),
              },
            ],
          },
        ],
      });

      const label = response.output_text?.trim().toLowerCase() as MessageIntent | undefined;
      if (
        label === "question" ||
        label === "provide_detail" ||
        label === "human_request" ||
        label === "frustrated" ||
        label === "sensitive" ||
        label === "other"
      ) {
        return label;
      }

      return undefined;
    } catch {
      return undefined;
    }
  }

  async decideConversation(input: {
    language: ConversationLanguage;
    customerMessage: string;
    recentMessages: Message[];
    conversationState: string;
    conversationStatus: string;
    missingRequirements: string[];
    signupAlreadySent: boolean;
  }): Promise<ConversationDecision | undefined> {
    if (!this.client) {
      return undefined;
    }

    const transcript = input.recentMessages
      .slice(-8)
      .map((message) => `${message.direction === "inbound" ? "Customer" : "Bot"}: ${message.body}`)
      .join("\n");

    try {
      const response = await this.client.responses.create({
        model: this.model,
        input: [
          {
            role: "system",
            content: [
              {
                type: "input_text",
                text: [
                  "You decide the next conversational move for a WhatsApp sales and intake bot.",
                  "The bot's real goal is to answer questions naturally, warm the lead up briefly, and send the signup link when appropriate.",
                  "Ask for full_name and location only if they are still missing and useful.",
                  "If the customer asks a question, usually set answerFirst to true.",
                  "If the customer asks a playful, social, or rapport-building question, answer it briefly and warmly before continuing.",
                  "If the customer sounds ready to continue, wants to move forward, or enough warmup already happened, prefer nextStep signup.",
                  "If the latest message is only a greeting like hi/hello/shalom, respond warmly and do not jump straight into asking for personal details.",
                  "If the customer briefly hesitates with phrases like 'wait', 'one sec', 'רגע', 'רגע רגע', or 'שניה', do not escalate.",
                  "Escalate only for human requests, frustration, or sensitive/legal/privacy content.",
                  "Return strict JSON only with keys: intent, answerFirst, escalate, nextStep.",
                  'Allowed intent values: "question", "provide_detail", "human_request", "frustrated", "sensitive", "other".',
                  'Allowed nextStep values: "full_name", "location", "signup", "none".',
                ].join(" "),
              },
            ],
          },
          {
            role: "user",
            content: [
              {
                type: "input_text",
                text: [
                  `Language: ${input.language}`,
                  `Conversation status: ${input.conversationStatus}`,
                  `Conversation state: ${input.conversationState}`,
                  `Missing requirements: ${input.missingRequirements.join(", ") || "none"}`,
                  `Signup already sent: ${input.signupAlreadySent}`,
                  `Latest customer message: ${input.customerMessage}`,
                  transcript ? `Recent transcript:\n${transcript}` : "",
                ]
                  .filter(Boolean)
                  .join("\n\n"),
              },
            ],
          },
        ],
      });

      const parsed = this.parseJsonObject(response.output_text ?? "");
      if (!parsed || typeof parsed !== "object") {
        return undefined;
      }

      const intent = parsed.intent;
      const answerFirst = parsed.answerFirst;
      const escalate = parsed.escalate;
      const nextStep = parsed.nextStep;

      if (
        (intent === "question" ||
          intent === "provide_detail" ||
          intent === "human_request" ||
          intent === "frustrated" ||
          intent === "sensitive" ||
          intent === "other") &&
        typeof answerFirst === "boolean" &&
        typeof escalate === "boolean" &&
        (nextStep === "full_name" ||
          nextStep === "location" ||
          nextStep === "signup" ||
          nextStep === "none")
      ) {
        return {
          intent,
          answerFirst,
          escalate,
          nextStep,
        };
      }

      return undefined;
    } catch {
      return undefined;
    }
  }

  async composeReply(input: ComposeReplyInput): Promise<string> {
    if (!this.client) {
      return input.fallbackReply;
    }

    const languageInstruction =
      input.language === "he"
        ? "Answer in natural, concise Hebrew. Do not switch to English unless the customer already started in English."
        : "Answer in natural, concise English.";

    const transcript = input.recentMessages
      .slice(-6)
      .map((message) => `${message.direction === "inbound" ? "Customer" : "Bot"}: ${message.body}`)
      .join("\n");
    const exactQuestion = input.preserveQuestion ? this.extractQuestion(input.fallbackReply) : undefined;

    try {
      const response = await this.client.responses.create({
        model: this.model,
        input: [
          {
            role: "system",
            content: [
              {
                type: "input_text",
                text:
                  "You are a WhatsApp sales and intake assistant. Keep replies warm, clear, and conversion-oriented. Preserve the operational intent exactly. Do not invent policies, pricing, requirements, numbers, or timelines beyond the supplied context. If the supplied context is broad, stay broad rather than becoming more specific. Always keep the reply short enough for chat. Never ask for a different field than the one already requested in the fallback reply.",
              },
            ],
          },
          {
            role: "user",
            content: [
              {
                type: "input_text",
                text: [
                  languageInstruction,
                  `Conversation state: ${input.conversationState}`,
                  `Objective: ${input.objective}`,
                  `Fallback reply that must remain semantically true: ${input.fallbackReply}`,
                  exactQuestion
                    ? `You must end with this exact question verbatim and must not replace it with another question: ${exactQuestion}. Do not ask any additional question before or after it. If you include a question at all, it must be only this exact question.`
                    : "",
                  input.customerMessage ? `Latest customer message: ${input.customerMessage}` : "",
                  input.knowledgeContext ? `Knowledge context: ${input.knowledgeContext}` : "",
                  transcript ? `Recent transcript:\n${transcript}` : "",
                ]
                  .filter(Boolean)
                  .join("\n\n"),
              },
            ],
          },
        ],
      });

      let text = response.output_text?.trim() || input.fallbackReply;
      text = this.stripMarkdownLinks(text);
      if (exactQuestion && !text.includes(exactQuestion)) {
        text = `${text.replace(/\s+$/, "")}\n\n${exactQuestion}`;
      }
      return text;
    } catch {
      return input.fallbackReply;
    }
  }

  private extractQuestion(text: string): string | undefined {
    const trimmed = text.trim();
    const questionIndex = Math.max(trimmed.lastIndexOf("?"), trimmed.lastIndexOf("؟"));
    if (questionIndex === -1) {
      return undefined;
    }

    const sentenceStart = Math.max(
      trimmed.lastIndexOf(". ", questionIndex),
      trimmed.lastIndexOf("! ", questionIndex),
      trimmed.lastIndexOf("\n", questionIndex),
    );

    return trimmed.slice(sentenceStart === -1 ? 0 : sentenceStart + 1).trim();
  }

  private parseJsonObject(text: string): Record<string, unknown> | undefined {
    const trimmed = text.trim();
    if (!trimmed) {
      return undefined;
    }

    try {
      return JSON.parse(trimmed) as Record<string, unknown>;
    } catch {
      const match = trimmed.match(/\{[\s\S]*\}/);
      if (!match) {
        return undefined;
      }

      try {
        return JSON.parse(match[0]) as Record<string, unknown>;
      } catch {
        return undefined;
      }
    }
  }

  private stripMarkdownLinks(text: string): string {
    return text.replace(/\[([^\]]+)\]\((https?:\/\/[^)]+)\)/g, "$2");
  }

  isInternalInstruction(text: string): boolean {
    const trimmed = text.trim();
    return (
      trimmed.startsWith("ענה ") ||
      trimmed.startsWith("Answer the customer's") ||
      trimmed.startsWith("Answer the customer") ||
      trimmed.startsWith("Answer briefly") ||
      trimmed.startsWith("Answer ")
    );
  }
}
