import { v4 as uuidv4 } from "uuid";
import { CrmService } from "./crmService.js";
import { KnowledgeService } from "./knowledgeService.js";
import { MessagingService } from "./messagingService.js";
import {
  ConversationDecision,
  ConversationNextStep,
  MessageIntent,
  OpenAIReplyService,
} from "./openAIReplyService.js";
import { Repository } from "../repositories/repository.js";
import {
  Classification,
  Conversation,
  ConversationLanguage,
  CrmRecord,
  HandoffReason,
  InboundMessagePayload,
} from "../types.js";
import { config } from "../config.js";
import { normalizePhoneNumber } from "../utils/phone.js";
import { isWithinLastHours, nowIso } from "../utils/time.js";

interface FlowResult {
  conversation: Conversation;
  classification: Classification;
  outboundMessages: string[];
}

interface OutboundTemplateResult {
  conversation: Conversation;
  crmRecord: CrmRecord;
  templateName: string;
  languageCode: string;
  providerMessageId?: string;
}

interface ValidationResult {
  valid: boolean;
  retryPrompt?: string;
}

const HUMAN_KEYWORDS = ["human", "agent", "representative", "lawyer", "person", "נציג", "אנושי", "בן אדם"];
const FRUSTRATION_KEYWORDS = ["angry", "upset", "complaint", "terrible", "frustrated", "כועס", "מעצבן", "תלונה"];
const SENSITIVE_KEYWORDS = ["legal", "lawsuit", "privacy", "urgent complaint", "פרטיות", "תביעה", "רגיש"];
const GREETING_ONLY_PATTERNS = [
  /^hi+$/i,
  /^hey+$/i,
  /^hello$/i,
  /^shalom$/i,
  /^היי+$/,
  /^הי+$/,
  /^שלום$/,
];
const HESITATION_PATTERNS = [
  /^wait+$/i,
  /^wait a sec$/i,
  /^one sec$/i,
  /^hold on$/i,
  /^רגע$/,
  /^רגע רגע$/,
  /^שניה$/,
  /^שנייה$/,
  /^תן לי רגע$/,
];
const PLAYFUL_QUESTION_MARKERS = ["חמוד", "cute", "sweet", "nice", "robot", "bot"];
const DISCOUNT_MARKERS = ["הנחה", "discount", "cheap", "cheaper", "מחיר מיוחד", "הוזלה"];
const OUT_OF_SCOPE_MARKERS = [
  "מזג האוויר",
  "weather",
  "טמפרטורה",
  "temperature",
  "חדשות",
  "news",
  "ספורט",
  "sport",
  "כדורגל",
  "football",
];
const CTA_META_MARKERS = [
  "למה אתה חוזר",
  "למה את חוזרת",
  "למה שולח",
  "למה שולחת",
  "למה אתה מזכיר",
  "למה את מזכירה",
  "why do you keep",
  "why are you repeating",
  "why send the link again",
];
const SOCIAL_QUESTION_PATTERNS = [
  /^מה המצב[?؟]?$/,
  /^מה נשמע[?؟]?$/,
  /^הכול טוב[?؟]?$/,
  /^איך הולך[?؟]?$/,
  /^how are you[?؟]?$/i,
  /^what'?s up[?؟]?$/i,
];
const RESTART_FLOW_MARKERS = [
  "אני רוצה לבדוק אם מגיע לי החזר מס",
  "אני רוצה לבדוק החזר מס",
  "אני רוצה לבדוק זכאות",
  "i want to check if i have a tax refund",
  "i want to check my tax refund",
];
const REFUND_INTENT_MARKERS = [
  "החזר מס",
  "מגיע לי החזר",
  "לבדוק זכאות",
  "tax refund",
  "refund",
];

const INTAKE_STEPS: Array<{
  key: string;
  stage: string;
  prompt: Record<ConversationLanguage, string>;
}> = [
  {
    key: "full_name",
    stage: "collecting_full_name",
    prompt: {
      he: "מה השם המלא שלך?",
      en: "What is your full name?",
    },
  },
  {
    key: "location",
    stage: "collecting_location",
    prompt: {
      he: "באיזו עיר או אזור אתה נמצא?",
      en: "Which city or area are you located in?",
    },
  },
];

export class FlowService {
  constructor(
    private readonly repository: Repository,
    private readonly crmService: CrmService,
    private readonly messagingService: MessagingService,
    private readonly knowledgeService: KnowledgeService,
    private readonly openAIReplyService: OpenAIReplyService,
  ) {}

  async handleInbound(payload: InboundMessagePayload): Promise<FlowResult> {
    const phoneE164 = normalizePhoneNumber(payload.from);
    const matches = this.crmService.lookupByPhone(phoneE164);
    let classification: Classification;
    let crmRecord: CrmRecord;
    let conversation = this.repository.findActiveConversationByPhone(phoneE164);
    let createdConversation = false;
    const outboundMessages: string[] = [];
    const detectedLanguage = this.detectLanguage(payload.body);

    if (matches.length > 1) {
      classification = "duplicate_ambiguous";
      crmRecord = matches[0];
      conversation =
        conversation ??
        this.createConversation({
          crmRecordId: crmRecord.crm_record_id,
          phoneE164,
          language: detectedLanguage,
          status: "human_review",
          botState: "duplicate_match_review",
          botFlag: "human_review",
        });
      this.messagingService.recordInboundMessage(conversation, payload.body, payload.providerMessageId);
      this.repository.addEvent({
        conversationId: conversation.conversation_id,
        crmRecordId: crmRecord.crm_record_id,
        type: "message_received",
        payload,
      });
      this.repository.markConversationHandoff(conversation.conversation_id, "duplicate_match");
      const reply = this.t(detectedLanguage, {
        he: "תודה שפנית אלינו. אני מעביר את השיחה לנציג אנושי כדי שנבדוק את הפרטים ונמשיך על הרשומה הנכונה.",
        en: "Thanks for messaging us. I’m routing this to a team member so we can review your details carefully and continue on the right thread.",
      });
      const finalReply = await this.sendBotReply(conversation, {
        language: detectedLanguage,
        fallbackReply: reply,
        customerMessage: payload.body,
        objective: "Route the contact to human review because the CRM match is ambiguous.",
      });
      outboundMessages.push(finalReply);
      this.repository.addEvent({
        conversationId: conversation.conversation_id,
        crmRecordId: crmRecord.crm_record_id,
        type: "human_takeover",
        payload: { reason: "duplicate_match" },
      });
      return { conversation, classification, outboundMessages };
    }

    if (matches.length === 0) {
      classification = "new_lead";
      crmRecord = this.crmService.createLead(phoneE164, payload);
      conversation =
        conversation ??
        this.createConversation({
          crmRecordId: crmRecord.crm_record_id,
          phoneE164,
          language: detectedLanguage,
          status: "new_lead_intake",
          botState: this.resolveLeadBotState(crmRecord),
          botFlag: "bot_active",
        });
      createdConversation = true;
      this.repository.addEvent({
        conversationId: conversation.conversation_id,
        crmRecordId: crmRecord.crm_record_id,
        type: "lead_created",
        payload: { phoneE164 },
      });
      this.repository.addEvent({
        conversationId: conversation.conversation_id,
        crmRecordId: crmRecord.crm_record_id,
        type: "bot_flow_started",
        payload: { stage: conversation.bot_state },
      });
    } else {
      crmRecord = matches[0];
      classification = crmRecord.record_type === "customer" ? "existing_customer" : "existing_lead";
      conversation =
        conversation ??
        this.createConversation({
          crmRecordId: crmRecord.crm_record_id,
          phoneE164,
          language: detectedLanguage,
          status:
            classification === "existing_customer" ? "human_active" : "awaiting_customer_reply",
          botState:
            classification === "existing_customer"
              ? "route_to_crm"
              : this.resolveLeadBotState(crmRecord),
          botFlag: classification === "existing_customer" ? "human_review" : "bot_active",
        });
    }

    if (!conversation.language) {
      conversation = this.repository.updateConversation(conversation.conversation_id, (current) => {
        current.language = detectedLanguage;
      });
    }

    const language = conversation.language ?? detectedLanguage;

    this.messagingService.recordInboundMessage(conversation, payload.body, payload.providerMessageId);
    this.crmService.updateLastContact(crmRecord.crm_record_id);
    this.repository.addEvent({
      conversationId: conversation.conversation_id,
      crmRecordId: crmRecord.crm_record_id,
      type: "message_received",
      payload,
    });

    if (conversation.status === "human_active" && classification !== "existing_customer") {
      const reply = this.buildHumanHandoffReply(payload.body, language, conversation.handoff_reason);
      const finalReply = await this.sendBotReply(conversation, {
        language,
        fallbackReply: reply,
        customerMessage: payload.body,
        objective: "Acknowledge that the conversation is with a human team member and keep the explanation calm and consistent.",
      });
      outboundMessages.push(finalReply);
      return { conversation, classification, outboundMessages };
    }

    if (classification === "existing_customer") {
      const reply = this.t(language, {
        he: "תודה שפנית אלינו. סימנתי את השיחה שלך לצוות על גבי הלקוח הקיים, כדי שנוכל להמשיך איתך ישירות.",
        en: "Thanks for contacting us. I’ve flagged your conversation for the team on your existing customer thread so someone can continue with you directly.",
      });
      this.repository.markConversationHandoff(conversation.conversation_id, "manual_takeover");
      const finalReply = await this.sendBotReply(conversation, {
        language,
        fallbackReply: reply,
        customerMessage: payload.body,
        objective: "Route this existing customer to the human CRM workflow.",
      });
      outboundMessages.push(finalReply);
      this.repository.addEvent({
        conversationId: conversation.conversation_id,
        crmRecordId: crmRecord.crm_record_id,
        type: "human_takeover",
        payload: { reason: "existing_customer_route" },
      });
      return { conversation, classification, outboundMessages };
    }

    const decision = await this.detectConversationDecision(
      conversation,
      crmRecord,
      payload.body,
      language,
    );

    if (createdConversation && this.isGreetingOnly(payload.body)) {
      const reply = this.warmGreetingReply(language);
      const finalReply = await this.sendBotReply(conversation, {
        language,
        fallbackReply: reply,
        customerMessage: payload.body,
        objective: "Give a warm first reply that invites the customer to ask or share what they need before collecting details.",
        preserveQuestion: true,
      });
      outboundMessages.push(finalReply);
      return { conversation, classification, outboundMessages };
    }

    if (createdConversation && this.isRefundIntentMessage(payload.body) && !decision.answerFirst) {
      const reply = this.warmRefundIntentReply(language);
      const finalReply = await this.sendBotReply(conversation, {
        language,
        fallbackReply: reply,
        customerMessage: payload.body,
        objective: "Acknowledge the customer's refund-check intent warmly and move smoothly to the first intake question.",
        preserveQuestion: true,
      });
      outboundMessages.push(finalReply);
      return { conversation, classification, outboundMessages };
    }

    if (this.isHesitationMessage(payload.body)) {
      const reply = this.hesitationReply(language);
      const finalReply = await this.sendBotReply(conversation, {
        language,
        fallbackReply: reply,
        customerMessage: payload.body,
        objective: "Respond warmly to hesitation and give the customer space without escalating or pushing the flow.",
      });
      outboundMessages.push(finalReply);
      return { conversation, classification, outboundMessages };
    }

    if (this.isDiscountQuestion(payload.body)) {
      const reply = this.discountReply(language, conversation.status === "document_collection");
      const finalReply = await this.sendBotReply(conversation, {
        language,
        fallbackReply: reply,
        customerMessage: payload.body,
        objective: "Answer discount questions honestly without inventing pricing flexibility, then continue gently if appropriate.",
        preserveQuestion: true,
      });
      outboundMessages.push(finalReply);
      return { conversation, classification, outboundMessages };
    }

    if (this.isTimingQuestion(payload.body)) {
      const reply = this.timingReply(language, conversation.status === "document_collection");
      const finalReply = await this.sendBotReply(conversation, {
        language,
        fallbackReply: reply,
        customerMessage: payload.body,
        objective: "Answer timing questions conservatively and clearly without inventing durations.",
        preserveQuestion: true,
      });
      outboundMessages.push(finalReply);
      return { conversation, classification, outboundMessages };
    }

    if (conversation.status === "document_collection" && this.isSocialQuestion(payload.body)) {
      const reply = this.socialReply(payload.body, language);
      const finalReply = await this.sendBotReply(conversation, {
        language,
        fallbackReply: reply,
        customerMessage: payload.body,
        objective: "Answer light social questions warmly and then gently bring the customer back to the signup link.",
        preserveQuestion: true,
      });
      outboundMessages.push(finalReply);
      return { conversation, classification, outboundMessages };
    }

    if (conversation.status === "document_collection" && this.isRestartFlowMessage(payload.body)) {
      const reply = this.restartFlowReply(language);
      const finalReply = await this.sendBotReply(conversation, {
        language,
        fallbackReply: reply,
        customerMessage: payload.body,
        objective: "When the customer restates the original intent after signup is already available, remind them they can continue from the signup link without restarting intake.",
        preserveQuestion: true,
      });
      outboundMessages.push(finalReply);
      return { conversation, classification, outboundMessages };
    }

    if (conversation.status === "document_collection" && this.isCtaMetaQuestion(payload.body)) {
      const reply = this.ctaMetaReply(language);
      const finalReply = await this.sendBotReply(conversation, {
        language,
        fallbackReply: reply,
        customerMessage: payload.body,
        objective: "Explain briefly and politely why the signup link is repeated, while making it clear the customer can still ask questions.",
        preserveQuestion: true,
      });
      outboundMessages.push(finalReply);
      return { conversation, classification, outboundMessages };
    }

    if (conversation.status === "document_collection" && this.isOutOfScopeQuestion(payload.body)) {
      const reply = this.outOfScopeReply(language);
      const finalReply = await this.sendBotReply(conversation, {
        language,
        fallbackReply: reply,
        customerMessage: payload.body,
        objective: "Acknowledge that the question is outside the bot's scope here, and gently return to the signup link without pretending to know the answer.",
        preserveQuestion: true,
      });
      outboundMessages.push(finalReply);
      return { conversation, classification, outboundMessages };
    }

    if (this.shouldEscalateToHuman(payload.body, decision.intent, decision)) {
      const reason = this.resolveHandoffReason(payload.body, decision.intent, decision);
      this.repository.markConversationHandoff(conversation.conversation_id, reason);
      this.repository.addEvent({
        conversationId: conversation.conversation_id,
        crmRecordId: crmRecord.crm_record_id,
        type: "human_takeover",
        payload: { reason },
      });
      const reply = this.t(language, {
        he: "אני מעביר את השיחה לנציג אנושי כדי שתקבל מענה מדויק יותר. נמשיך איתך כאן בהקדם.",
        en: "I’m bringing a team member into this conversation so you get the right support. They’ll follow up here as soon as possible.",
      });
      const finalReply = await this.sendBotReply(conversation, {
        language,
        fallbackReply: reply,
        customerMessage: payload.body,
        objective: "Escalate to a human while sounding reassuring.",
      });
      outboundMessages.push(finalReply);
      return { conversation, classification, outboundMessages };
    }

    if (this.shouldSendSignup(decision, conversation, crmRecord)) {
      this.transitionToSignup(conversation, crmRecord, payload.body);
      const reply = decision.answerFirst
        ? this.buildAnswerThenFollowupReply(
            payload.body,
            this.signupPrompt(language),
            language,
          )
        : this.signupPrompt(language);
      const finalReply = await this.sendBotReply(conversation, {
        language,
        fallbackReply: reply,
        customerMessage: payload.body,
        objective:
          "Answer naturally if needed, then invite the customer to continue with the signup link.",
        knowledgeContext: this.knowledgeService.getSourceText().slice(0, 4000),
        preserveQuestion: !decision.answerFirst,
      });
      outboundMessages.push(finalReply);
      return { conversation, classification, outboundMessages };
    }

    if (createdConversation && !decision.answerFirst && decision.nextStep !== "none") {
      if (decision.nextStep !== "signup") {
        this.syncConversationToNextStep(conversation, decision.nextStep);
      }

      const reply = this.t(language, {
        he: `היי, אני עוזר הקליטה של הצוות. ${this.promptForNextStep(decision.nextStep, language)}`,
        en: `Hi, I’m the intake assistant for our team. ${this.promptForNextStep(decision.nextStep, language)}`,
      });
      const finalReply = await this.sendBotReply(conversation, {
        language,
        fallbackReply: reply,
        customerMessage: payload.body,
        objective: "Welcome the new lead and continue naturally with the next best step.",
        preserveQuestion: decision.nextStep !== "signup",
      });
      outboundMessages.push(finalReply);
      return { conversation, classification, outboundMessages };
    }

    if (decision.answerFirst) {
      const followup = this.followupTextForDecision(conversation, language, decision);
      const knowledgeResponse = this.knowledgeService.answer(payload.body, language);
      if (knowledgeResponse && knowledgeResponse.confidence >= 0.5) {
        const reply = this.combineAnswerAndFollowup(
          language,
          knowledgeResponse.answer,
          followup,
        );
        const finalReply = await this.sendBotReply(conversation, {
          language,
          fallbackReply: reply,
          customerMessage: payload.body,
          objective:
            "Answer the customer's question using the grounded business knowledge, then continue naturally if appropriate.",
          knowledgeContext: knowledgeResponse.answer,
          preserveQuestion: Boolean(followup && /[?؟]/.test(followup)),
        });
        outboundMessages.push(finalReply);
        return { conversation, classification, outboundMessages };
      }

      const reply = this.buildAnswerThenFollowupReply(
        payload.body,
        followup,
        language,
      );
      const finalReply = await this.sendBotReply(conversation, {
        language,
        fallbackReply: reply,
        customerMessage: payload.body,
        objective:
          "Answer the customer's message so the reply feels relevant to the conversation, then continue naturally if appropriate.",
        knowledgeContext: this.knowledgeService.getSourceText().slice(0, 4000),
        preserveQuestion: Boolean(followup && /[?؟]/.test(followup)),
      });
      outboundMessages.push(finalReply);
      return { conversation, classification, outboundMessages };
    }

    const reply = this.processIntakeOrWorkflow(conversation, crmRecord, payload.body, language, decision);
    if (reply) {
      const finalReply = await this.sendBotReply(conversation, {
        language,
        fallbackReply: reply,
        customerMessage: payload.body,
        objective: "Keep the intake moving while sounding conversational and sales-oriented.",
        preserveQuestion: true,
      });
      outboundMessages.push(finalReply);
    }

    return { conversation, classification, outboundMessages };
  }

  async handleDocumentReceived(conversationId: string, files: string[]): Promise<Conversation> {
    const conversation = this.requireConversation(conversationId);
    const record = this.requireCrm(conversation.crm_record_id);
    const language = conversation.language ?? "he";

    this.crmService.updateIntakeFields(
      record.crm_record_id,
      {
        document_status: "received",
        missing_requirements: record.intake.missing_requirements.filter((item) => item !== "documents"),
      },
      "documents_received",
    );

    const updated = this.repository.updateConversation(conversationId, (current) => {
      current.status = "signature_pending";
      current.bot_state = "signature_requested";
      current.bot_flag = "waiting_for_customer";
    });

    this.repository.addEvent({
      conversationId,
      crmRecordId: conversation.crm_record_id,
      type: "documents_received",
      payload: { files },
    });
    this.repository.addEvent({
      conversationId,
      crmRecordId: conversation.crm_record_id,
      type: "signature_requested",
      payload: { mode: "digital" },
    });

    const reply = this.t(language, {
        he: "קיבלנו את המסמכים שלך. השלב הבא הוא השלמת חתימה, וכעת נפתחה בקשת חתימה.",
        en: "We’ve received your documents. The next step is signature completion, and a signing request is now pending.",
      });
    await this.sendBotReply(updated, {
      language,
      fallbackReply: reply,
      objective: "Confirm document receipt and guide the customer to the signature step.",
    });

    this.crmService.updateIntakeFields(
      record.crm_record_id,
      {
        signature_status: "pending",
        missing_requirements: record.intake.missing_requirements.filter((item) => item !== "documents"),
      },
      "signature_pending",
    );

    return updated;
  }

  async handleSignatureCompleted(
    conversationId: string,
    providerReference: string,
  ): Promise<Conversation> {
    const conversation = this.requireConversation(conversationId);
    const record = this.requireCrm(conversation.crm_record_id);
    const language = conversation.language ?? "he";

    this.crmService.updateIntakeFields(
      record.crm_record_id,
      {
        signature_status: "completed",
        missing_requirements: [],
      },
      "completed",
    );

    const updated = this.repository.updateConversation(conversationId, (current) => {
      current.status = "completed";
      current.bot_state = "completed";
      current.bot_flag = "completed";
    });

    this.repository.addEvent({
      conversationId,
      crmRecordId: conversation.crm_record_id,
      type: "signature_completed",
      payload: { providerReference },
    });

    const reply = this.t(language, {
        he: "תהליך ההצטרפות הושלם. תודה שסיימת את כל השלבים. אם יהיה צורך, נציג מהצוות ייצור איתך קשר להמשך.",
        en: "Your onboarding packet is complete. Thanks for finishing everything with us. A team member will follow up with any next steps if needed.",
      });
    await this.sendBotReply(updated, {
      language,
      fallbackReply: reply,
      objective: "Celebrate completion and close the conversation cleanly.",
    });

    return updated;
  }

  manualTakeover(conversationId: string, humanOwner?: string): Conversation {
    const conversation = this.requireConversation(conversationId);
    const updated = this.repository.markConversationHandoff(
      conversationId,
      "manual_takeover",
      humanOwner,
    );

    this.repository.addEvent({
      conversationId,
      crmRecordId: conversation.crm_record_id,
      type: "human_takeover",
      payload: { humanOwner: humanOwner ?? "unassigned" },
    });

    return updated;
  }

  async sendOutboundTemplate(input: {
    phone: string;
    profileName?: string;
    templateName?: string;
    languageCode?: string;
    bodyParameters?: string[];
  }): Promise<OutboundTemplateResult> {
    const phoneE164 = normalizePhoneNumber(input.phone);
    const matches = this.crmService.lookupByPhone(phoneE164);
    if (matches.length > 1) {
      throw new Error("Cannot send outbound template because the phone number matches multiple CRM records");
    }

    const crmRecord = matches[0] ?? this.crmService.createOutboundLead(phoneE164, input.profileName);
    const language = this.detectLanguageFromTemplateCode(input.languageCode) ?? "he";
    const conversation =
      this.repository.findActiveConversationByPhone(phoneE164) ??
      this.createConversation({
        crmRecordId: crmRecord.crm_record_id,
        phoneE164,
        language,
        status: "awaiting_customer_reply",
        botState: "outbound_template_sent",
        botFlag: "waiting_for_customer",
      });

    const message = await this.messagingService.sendTemplate(conversation, {
      to: phoneE164,
      templateName: input.templateName ?? config.whatsappTemplateName,
      languageCode: input.languageCode ?? config.whatsappTemplateLanguageCode,
      bodyParameters: input.bodyParameters,
    });

    this.repository.addEvent({
      conversationId: conversation.conversation_id,
      crmRecordId: crmRecord.crm_record_id,
      type: "message_sent",
      payload: {
        kind: "template",
        templateName: input.templateName ?? config.whatsappTemplateName,
        languageCode: input.languageCode ?? config.whatsappTemplateLanguageCode,
        bodyParameters: input.bodyParameters ?? [],
        providerMessageId: message.providerMessageId,
      },
    });

    return {
      conversation,
      crmRecord,
      templateName: input.templateName ?? config.whatsappTemplateName,
      languageCode: input.languageCode ?? config.whatsappTemplateLanguageCode,
      providerMessageId: message.providerMessageId,
    };
  }

  private processIntakeOrWorkflow(
    conversation: Conversation,
    crmRecord: CrmRecord,
    inboundBody: string,
    language: ConversationLanguage,
    decision?: ConversationDecision,
  ): string | undefined {
    const normalizedBody = inboundBody.trim();
    const currentStep = INTAKE_STEPS.find((step) => step.stage === conversation.bot_state);
    const currentStepValidation = currentStep
      ? this.validateIntakeAnswer(currentStep.key, normalizedBody, language)
      : undefined;
    const answeringCurrentStep =
      !!currentStep &&
      !!currentStepValidation?.valid &&
      (!decision || decision.intent === "provide_detail" || !this.likelyNeedsAnswerFirst(normalizedBody, decision.intent));

    if (decision && decision.nextStep !== "none" && !this.currentStepMatches(conversation, decision.nextStep) && !answeringCurrentStep) {
      this.syncConversationToNextStep(conversation, decision.nextStep);
      return this.promptForNextStep(decision.nextStep, language);
    }

    if (conversation.status === "document_collection") {
      return this.t(language, {
        he: `כדי להתקדם, אפשר להשלים את ההרשמה כאן: ${config.signupUrl}\n\nאם יש שאלות לפני כן, אפשר לכתוב לי כאן.`,
        en: `To move forward, you can complete signup here: ${config.signupUrl}\n\nIf you have questions before that, you can ask me here.`,
      });
    }

    if (conversation.status === "signature_pending") {
      return this.t(language, {
        he: "בקשת החתימה שלך עדיין ממתינה. אם צריך, נוכל לשלוח שוב את קישור החתימה.",
        en: "Your signature request is still pending. Let us know if you need the signing link resent.",
      });
    }

    if (!currentStep) {
      this.repository.updateConversation(conversation.conversation_id, (current) => {
        current.status = "new_lead_intake";
        current.bot_state = "collecting_full_name";
        current.bot_flag = "bot_active";
      });
      return INTAKE_STEPS[0].prompt[language];
    }

    const validation = currentStepValidation ?? this.validateIntakeAnswer(currentStep.key, normalizedBody, language);
    const treatAsDetail = answeringCurrentStep;

    if (!treatAsDetail) {
      return currentStep.prompt[language];
    }

    if (!validation.valid) {
      return validation.retryPrompt;
    }

    const nextMissing = crmRecord.intake.missing_requirements.filter((item) => item !== currentStep.key);

    const updatedFields: Partial<CrmRecord["intake"]> = {
      ...crmRecord.intake,
      qualification_answers: {
        ...crmRecord.intake.qualification_answers,
        [currentStep.key]: normalizedBody,
      },
      missing_requirements: nextMissing,
    };

    if (currentStep.key === "full_name") {
      updatedFields.full_name = normalizedBody;
    }
    if (currentStep.key === "location") {
      updatedFields.location = normalizedBody;
    }
    this.crmService.updateIntakeFields(crmRecord.crm_record_id, updatedFields);

    const nextStep = INTAKE_STEPS.find((step) => nextMissing.includes(step.key));

    if (nextStep) {
      this.repository.updateConversation(conversation.conversation_id, (current) => {
        current.status = "awaiting_customer_reply";
        current.bot_state = nextStep.stage;
        current.bot_flag = "waiting_for_customer";
      });
      return nextStep.prompt[language];
    }

    const wantsFastTrack = /fast|quick|asap|urgent|מהר|דחוף/i.test(inboundBody);
    const missingRequirements = wantsFastTrack ? ["documents"] : ["documents"];

    this.crmService.updateIntakeFields(
      crmRecord.crm_record_id,
      {
        document_status: "requested",
        signature_status: "not_requested",
        missing_requirements: missingRequirements,
      },
      "document_collection",
    );

    this.repository.updateConversation(conversation.conversation_id, (current) => {
      current.status = "document_collection";
      current.bot_state = "documents_requested";
      current.bot_flag = "waiting_for_customer";
    });

    this.repository.addEvent({
      conversationId: conversation.conversation_id,
      crmRecordId: crmRecord.crm_record_id,
      type: "documents_requested",
      payload: { mode: wantsFastTrack ? "fast_track" : "standard", signupUrl: config.signupUrl },
    });

    return this.t(language, {
      he: `מעולה, זה מספיק כדי להתחיל. הנה קישור ההרשמה להמשך התהליך:\n${config.signupUrl}\n\nאם תרצה, אפשר גם לשאול אותי כאן שאלות לפני ההרשמה.`,
      en: `Great, that is enough to get started. Here is the signup link for the next step:\n${config.signupUrl}\n\nIf you want, you can also ask me questions here before signing up.`,
    });
  }

  private shouldEscalateToHuman(
    body: string,
    intent?: MessageIntent,
    decision?: ConversationDecision,
  ): boolean {
    if (decision?.escalate || intent === "human_request" || intent === "frustrated" || intent === "sensitive") {
      return true;
    }

    const normalized = body.toLowerCase();
    return (
      HUMAN_KEYWORDS.some((keyword) => normalized.includes(keyword)) ||
      FRUSTRATION_KEYWORDS.some((keyword) => normalized.includes(keyword)) ||
      SENSITIVE_KEYWORDS.some((keyword) => normalized.includes(keyword))
    );
  }

  private resolveHandoffReason(
    body: string,
    intent?: MessageIntent,
    decision?: ConversationDecision,
  ): HandoffReason {
    if (decision?.escalate && intent === "sensitive") {
      return "sensitive_question";
    }
    if (intent === "human_request") {
      return "customer_requested_human";
    }
    if (intent === "frustrated") {
      return "frustration_detected";
    }
    if (intent === "sensitive") {
      return "sensitive_question";
    }

    const normalized = body.toLowerCase();
    if (HUMAN_KEYWORDS.some((keyword) => normalized.includes(keyword))) {
      return "customer_requested_human";
    }
    if (FRUSTRATION_KEYWORDS.some((keyword) => normalized.includes(keyword))) {
      return "frustration_detected";
    }
    return "sensitive_question";
  }

  private createConversation(input: {
    crmRecordId: string;
    phoneE164: string;
    language: ConversationLanguage;
    status: Conversation["status"];
    botState: string;
    botFlag: Conversation["bot_flag"];
  }): Conversation {
    const timestamp = nowIso();

    return this.repository.createConversation({
      conversation_id: uuidv4(),
      crm_record_id: input.crmRecordId,
      phone_e164: input.phoneE164,
      channel: "whatsapp",
      language: input.language,
      status: input.status,
      within_24h_window: true,
      bot_state: input.botState,
      bot_flag: input.botFlag,
      created_at: timestamp,
      updated_at: timestamp,
    });
  }

  private resolveLeadBotState(record: CrmRecord): string {
    const nextRequirement = record.intake.missing_requirements.find((item) =>
      INTAKE_STEPS.some((step) => step.key === item),
    );

    return (
      INTAKE_STEPS.find((step) => step.key === nextRequirement)?.stage ??
      (record.intake.document_status === "requested" ? "documents_requested" : "collecting_full_name")
    );
  }

  private buildAnswerThenFollowupReply(
    customerMessage: string,
    followup: string | undefined,
    language: ConversationLanguage,
  ): string {
    if (!followup) {
      return this.t(language, {
        he: `ענה בקצרה ובאופן טבעי להודעת הלקוח: "${customerMessage}".`,
        en: `Answer the customer's message briefly and naturally: "${customerMessage}".`,
      });
    }

    return this.t(language, {
      he: `ענה בקצרה ובאופן טבעי להודעת הלקוח: "${customerMessage}". לאחר מכן המשך בעדינות עם: ${followup}`,
      en: `Answer the customer's message briefly and naturally: "${customerMessage}". Then gently continue with: ${followup}`,
    });
  }

  private combineAnswerAndFollowup(
    language: ConversationLanguage,
    answer: string,
    followup: string | undefined,
  ): string {
    if (!followup) {
      return answer;
    }

    return `${answer}\n\n${this.t(language, {
      he: "ואם נוח לך, נמשיך מכאן:",
      en: "If you'd like, we can continue from here:",
    })} ${followup}`;
  }

  private likelyNeedsAnswerFirst(body: string, intent: MessageIntent): boolean {
    if (intent === "human_request" || intent === "frustrated" || intent === "sensitive") {
      return false;
    }

    const normalized = body.trim().toLowerCase();
    if (!normalized) {
      return false;
    }

    return (
      /[?؟]/.test(normalized) ||
      this.isPlayfulQuestion(normalized) ||
      ["איך", "כמה", "למה", "מתי", "איזה", "אפשר", "האם", "מה ", "what", "how", "why", "when", "can", "tell me"].some(
        (marker) => normalized.includes(marker),
      )
    );
  }

  private buildHumanHandoffReply(
    customerMessage: string,
    language: ConversationLanguage,
    handoffReason?: HandoffReason,
  ): string {
    if (/למה.*נציג|why.*human|why.*agent/i.test(customerMessage.trim().toLowerCase())) {
      return this.t(language, {
        he: "העברתי את השיחה לנציג רק כדי לוודא שתקבל מענה מדויק ונוח, בלי לפספס שום פרט. אם תרצה, אפשר גם להמשיך כאן בינתיים עד שנציג ייכנס.",
        en: "I routed the conversation to a team member only to make sure you get the most accurate and comfortable help, without missing anything. If you want, we can also keep chatting here in the meantime.",
      });
    }

    if (handoffReason === "frustration_detected") {
      return this.t(language, {
        he: "הכול בסדר, אין לחץ. אם נוח לך, נציג מהצוות יוכל להצטרף ולעזור, ובינתיים אתה גם יכול לשאול אותי כאן כל שאלה.",
        en: "No problem at all, there is no rush. If it helps, a team member can join and assist, and in the meantime you can also ask me anything here.",
      });
    }

    return this.t(language, {
      he: "השיחה כרגע מסומנת להמשך מול נציג מהצוות, כדי לוודא שתקבל מענה מדויק. אם תרצה, אפשר גם לשאול אותי כאן כל שאלה בינתיים.",
      en: "This conversation is currently flagged for a team member so you get accurate follow-up. If you want, you can also ask me questions here in the meantime.",
    });
  }

  private detectLanguage(text: string): ConversationLanguage {
    const trimmed = text.trim();
    if (/[\u0590-\u05FF]/.test(trimmed)) {
      return "he";
    }
    if (/[A-Za-z]/.test(trimmed)) {
      return "en";
    }
    return "he";
  }

  private detectLanguageFromTemplateCode(languageCode?: string): ConversationLanguage | undefined {
    if (!languageCode) {
      return undefined;
    }

    return languageCode.toLowerCase().startsWith("he") ? "he" : "en";
  }

  private isGreetingOnly(text: string): boolean {
    const normalized = text.trim().toLowerCase();
    return GREETING_ONLY_PATTERNS.some((pattern) => pattern.test(normalized));
  }

  private isPlayfulQuestion(text: string): boolean {
    return PLAYFUL_QUESTION_MARKERS.some((marker) => text.includes(marker));
  }

  private isDiscountQuestion(text: string): boolean {
    const normalized = text.trim().toLowerCase();
    return DISCOUNT_MARKERS.some((marker) => normalized.includes(marker));
  }

  private isTimingQuestion(text: string): boolean {
    const normalized = text.trim().toLowerCase();
    return ["כמה זמן", "משך", "timing", "how long", "מתי אקבל", "מתי מקבלים"].some((marker) =>
      normalized.includes(marker),
    );
  }

  private isOutOfScopeQuestion(text: string): boolean {
    const normalized = text.trim().toLowerCase();
    return OUT_OF_SCOPE_MARKERS.some((marker) => normalized.includes(marker));
  }

  private isCtaMetaQuestion(text: string): boolean {
    const normalized = text.trim().toLowerCase();
    return CTA_META_MARKERS.some((marker) => normalized.includes(marker));
  }

  private isSocialQuestion(text: string): boolean {
    const normalized = text.trim().toLowerCase();
    return (
      SOCIAL_QUESTION_PATTERNS.some((pattern) => pattern.test(normalized)) ||
      this.isPlayfulQuestion(normalized)
    );
  }

  private isRestartFlowMessage(text: string): boolean {
    const normalized = text.trim().toLowerCase();
    return RESTART_FLOW_MARKERS.some((marker) => normalized.includes(marker.toLowerCase()));
  }

  private isRefundIntentMessage(text: string): boolean {
    const normalized = text.trim().toLowerCase();
    return REFUND_INTENT_MARKERS.some((marker) => normalized.includes(marker.toLowerCase()));
  }

  private isHesitationMessage(text: string): boolean {
    const normalized = text.trim().toLowerCase();
    return HESITATION_PATTERNS.some((pattern) => pattern.test(normalized));
  }

  private warmGreetingReply(language: ConversationLanguage): string {
    return this.t(language, {
      he: "היי, כיף שפנית אלינו. אני כאן כדי לענות על שאלות ולעזור לך להבין אם כדאי להתקדם. איך אפשר לעזור?",
      en: "Hi, glad you reached out. I’m here to answer questions and help you understand whether it makes sense to move forward. How can I help?",
    });
  }

  private warmRefundIntentReply(language: ConversationLanguage): string {
    return this.t(language, {
      he: "בשמחה. נבדוק יחד אם יש פוטנציאל להחזר מס וננסה לעשות לך סדר מהר ובפשטות. כדי שנתחיל, מה השם המלא שלך?",
      en: "Absolutely. We can check whether there is tax refund potential and keep the process simple. To get started, what is your full name?",
    });
  }

  private hesitationReply(language: ConversationLanguage): string {
    return this.t(language, {
      he: "בטח, קח את הזמן. אם תרצה, אפשר לשאול אותי כאן כל שאלה לפני שממשיכים.",
      en: "Of course, take your time. If you want, you can ask me anything here before we continue.",
    });
  }

  private discountReply(
    language: ConversationLanguage,
    includeSignupFollowup: boolean,
  ): string {
    const base = this.t(language, {
      he: "אני לא רוצה להטעות לגבי הנחות. לפי המידע שיש לי, המודל הוא בדיקה ראשונית ללא עלות ותשלום רק במקרה של הצלחה. אם חשוב לך לבדוק חריגים או תנאים מסחריים, עדיף שנציג מהצוות יאשר זאת מולך.",
      en: "I do not want to mislead you about discounts. Based on the information I have, the model is an initial review at no charge and payment only in a success case. If you want to check exceptions or commercial terms, it is better for a team member to confirm that with you.",
    });

    if (!includeSignupFollowup) {
      return base;
    }

    return `${base}\n\n${this.t(language, {
      he: `אם תרצה להתקדם, אפשר להשלים את ההרשמה כאן: ${config.signupUrl}`,
      en: `If you want to continue, you can complete signup here: ${config.signupUrl}`,
    })}`;
  }

  private timingReply(
    language: ConversationLanguage,
    includeSignupFollowup: boolean,
  ): string {
    const base = this.t(language, {
      he: "משך הטיפול משתנה ממקרה למקרה. בדרך כלל הבדיקה הראשונית אצלנו נעשית תוך כמה ימי עסקים, אבל מועד קבלת ההחזר בפועל תלוי ברשות המסים ובאופן הטיפול בתיק.",
      en: "Timing varies by case. The initial review is usually handled within a few business days, but the actual refund timing depends on the tax authority and how the case is processed.",
    });

    if (!includeSignupFollowup) {
      return base;
    }

    return `${base}\n\n${this.t(language, {
      he: `אם תרצה להתקדם, אפשר להשלים את ההרשמה כאן: ${config.signupUrl}`,
      en: `If you want to continue, you can complete signup here: ${config.signupUrl}`,
    })}`;
  }

  private socialReply(text: string, language: ConversationLanguage): string {
    const normalized = text.trim().toLowerCase();

    if (normalized.includes("חמוד") || normalized.includes("cute") || normalized.includes("sweet")) {
      return this.t(language, {
        he: `משתדלים להיות גם חמודים וגם יעילים :) אם מתאים, אפשר להמשיך מכאן: ${config.signupUrl}`,
        en: `We try to be nice and useful too :) If you want to continue, you can pick it up here: ${config.signupUrl}`,
      });
    }

    if (
      normalized.includes("מה המצב") ||
      normalized.includes("מה נשמע") ||
      normalized.includes("הכול טוב") ||
      normalized.includes("how are you") ||
      normalized.includes("what's up")
    ) {
      return this.t(language, {
        he: `הכול טוב, תודה :) כשתרצה, אפשר להמשיך מכאן: ${config.signupUrl}`,
        en: `All good, thanks :) Whenever you are ready, you can continue here: ${config.signupUrl}`,
      });
    }

    return this.t(language, {
      he: `ברוך השם, הכול טוב. כשתרצה, אפשר להמשיך מכאן: ${config.signupUrl}`,
      en: `Doing well, thanks. Whenever you are ready, you can continue here: ${config.signupUrl}`,
    });
  }

  private restartFlowReply(language: ConversationLanguage): string {
    return this.t(language, {
      he: `אנחנו כבר בשלב שבו אפשר פשוט להמשיך מכאן עם ההרשמה, בלי להתחיל מחדש:\n${config.signupUrl}\n\nאם יש משהו שתרצה לברר לפני כן, אני כאן.`,
      en: `We are already at the point where you can just continue from here without starting over:\n${config.signupUrl}\n\nIf you want to clarify anything first, I am here.`,
    });
  }

  private outOfScopeReply(language: ConversationLanguage): string {
    return this.t(language, {
      he: `על זה אני לא רוצה להמציא תשובה כאן. אני יכול לעזור בכל מה שקשור לתהליך, לעלויות ולהרשמה, ואם תרצה להתקדם הקישור נשאר כאן: ${config.signupUrl}`,
      en: `I do not want to make something up about that here. I can help with the process, pricing, and signup, and if you want to continue the link is here: ${config.signupUrl}`,
    });
  }

  private ctaMetaReply(language: ConversationLanguage): string {
    return this.t(language, {
      he: `אני מזכיר את הקישור רק כדי שיהיה לך נוח להמשיך מתי שתרצה, בלי לחפש אותו שוב. אם בא לך לשאול עוד משהו לפני כן, בשמחה, והקישור נשאר כאן: ${config.signupUrl}`,
      en: `I keep the link handy only so it is easy for you to continue whenever you want, without having to look for it again. If you want to ask anything else first, happy to help, and the link stays here: ${config.signupUrl}`,
    });
  }

  private fallbackIntent(text: string): MessageIntent {
    const normalized = text.trim().toLowerCase();
    if (!normalized) {
      return "other";
    }

    if (this.isHesitationMessage(normalized) || this.isGreetingOnly(normalized)) {
      return "other";
    }

    if (HUMAN_KEYWORDS.some((keyword) => normalized.includes(keyword))) {
      return "human_request";
    }
    if (FRUSTRATION_KEYWORDS.some((keyword) => normalized.includes(keyword))) {
      return "frustrated";
    }
    if (SENSITIVE_KEYWORDS.some((keyword) => normalized.includes(keyword))) {
      return "sensitive";
    }
    if (
      /[?؟]/.test(normalized) ||
      this.isPlayfulQuestion(normalized) ||
      [
        "איך",
        "כמה",
        "למה",
        "מתי",
        "איזה",
        "אפשר",
        "האם",
        "ספר",
        "תספר",
        "ספרו",
        "תספרו",
        "קצת עליכם",
        "מי אתם",
        "פרטים",
        "what",
        "how",
        "why",
        "when",
        "can",
        "do you",
        "tell me",
        "about you",
        "who are you",
        "more about",
      ].some((marker) => normalized.includes(marker))
    ) {
      return "question";
    }

    return "other";
  }

  private async detectMessageIntent(
    conversation: Conversation,
    body: string,
    language: ConversationLanguage,
  ): Promise<MessageIntent> {
    const recentMessages = this.repository
      .listMessages(conversation.conversation_id)
      .slice(-6);

    const openAIIntent = await this.openAIReplyService.classifyIntent({
      language,
      customerMessage: body,
      recentMessages,
      conversationState: conversation.bot_state,
    });

    return openAIIntent ?? this.fallbackIntent(body);
  }

  private async detectConversationDecision(
    conversation: Conversation,
    crmRecord: CrmRecord,
    body: string,
    language: ConversationLanguage,
  ): Promise<ConversationDecision> {
    const recentMessages = this.repository.listMessages(conversation.conversation_id).slice(-8);
    const openAIDecision = await this.openAIReplyService.decideConversation({
      language,
      customerMessage: body,
      recentMessages,
      conversationState: conversation.bot_state,
      conversationStatus: conversation.status,
      missingRequirements: crmRecord.intake.missing_requirements,
      signupAlreadySent: conversation.status === "document_collection" || crmRecord.intake.document_status === "requested",
    });

    if (openAIDecision) {
      return this.normalizeDecision(openAIDecision, conversation, crmRecord);
    }

    const intent = await this.detectMessageIntent(conversation, body, language);
    return this.fallbackDecision(conversation, crmRecord, intent);
  }

  private normalizeDecision(
    decision: ConversationDecision,
    conversation: Conversation,
    crmRecord: CrmRecord,
  ): ConversationDecision {
    if (conversation.status === "document_collection" || conversation.status === "signature_pending") {
      return {
        ...decision,
        nextStep: "none",
      };
    }

    const latestCustomerMessage = this.latestCustomerMessage(conversation);
    const currentStep = INTAKE_STEPS.find((step) => step.stage === conversation.bot_state);
    if (
      currentStep &&
      this.validateIntakeAnswer(
        currentStep.key,
        latestCustomerMessage,
        conversation.language ?? "he",
      ).valid &&
      !this.likelyNeedsAnswerFirst(latestCustomerMessage, decision.intent)
    ) {
      return {
        ...decision,
        intent: "provide_detail",
        answerFirst: false,
        escalate: false,
      };
    }

    if (crmRecord.intake.missing_requirements.includes("full_name") && decision.nextStep === "location") {
      return {
        ...decision,
        nextStep: "full_name",
      };
    }

    if (
      decision.nextStep === "none" &&
      !decision.escalate
    ) {
      return {
        ...decision,
        nextStep: this.resolveFallbackNextStep(conversation, crmRecord),
      };
    }

    if (decision.answerFirst && !this.likelyNeedsAnswerFirst(latestCustomerMessage, decision.intent)) {
      return {
        ...decision,
        answerFirst: false,
      };
    }

    if (!decision.answerFirst && this.likelyNeedsAnswerFirst(latestCustomerMessage, decision.intent)) {
      return {
        ...decision,
        answerFirst: true,
      };
    }

    return decision;
  }

  private fallbackDecision(
    conversation: Conversation,
    crmRecord: CrmRecord,
    intent: MessageIntent,
  ): ConversationDecision {
    if (intent === "human_request" || intent === "frustrated" || intent === "sensitive") {
      return {
        intent,
        answerFirst: false,
        escalate: true,
        nextStep: "none",
      };
    }

    if (intent === "question") {
      return {
        intent,
        answerFirst: true,
        escalate: false,
        nextStep: this.resolveFallbackNextStep(conversation, crmRecord),
      };
    }

    return {
      intent,
      answerFirst: false,
      escalate: false,
      nextStep: this.resolveFallbackNextStep(conversation, crmRecord),
    };
  }

  private resolveFallbackNextStep(
    conversation: Conversation,
    crmRecord: CrmRecord,
  ): ConversationNextStep {
    if (conversation.status === "document_collection" || conversation.status === "signature_pending") {
      return "none";
    }

    if (crmRecord.intake.missing_requirements.includes("full_name")) {
      return "full_name";
    }
    if (crmRecord.intake.missing_requirements.includes("location")) {
      return "location";
    }
    return "signup";
  }

  private followupTextForDecision(
    conversation: Conversation,
    language: ConversationLanguage,
    decision: ConversationDecision,
  ): string | undefined {
    if (decision.nextStep === "signup") {
      return this.signupPrompt(language);
    }

    if (decision.nextStep !== "none") {
      this.syncConversationToNextStep(conversation, decision.nextStep);
      return this.promptForNextStep(decision.nextStep, language);
    }

    if (conversation.status === "document_collection") {
      return this.t(language, {
        he: `אם תרצה להתקדם, אפשר להשלים את ההרשמה כאן: ${config.signupUrl}`,
        en: `If you want to continue, you can complete signup here: ${config.signupUrl}`,
      });
    }

    return undefined;
  }

  private currentStepMatches(conversation: Conversation, nextStep: ConversationNextStep): boolean {
    if (nextStep === "none" || nextStep === "signup") {
      return false;
    }
    return INTAKE_STEPS.some((step) => step.key === nextStep && step.stage === conversation.bot_state);
  }

  private syncConversationToNextStep(
    conversation: Conversation,
    nextStep: ConversationNextStep,
  ): void {
    if (nextStep === "none" || nextStep === "signup") {
      return;
    }

    const step = INTAKE_STEPS.find((item) => item.key === nextStep);
    if (!step) {
      return;
    }

    this.repository.updateConversation(conversation.conversation_id, (current) => {
      current.status = "awaiting_customer_reply";
      current.bot_state = step.stage;
      current.bot_flag = "waiting_for_customer";
    });
  }

  private promptForNextStep(
    nextStep: ConversationNextStep,
    language: ConversationLanguage,
  ): string {
    const step = INTAKE_STEPS.find((item) => item.key === nextStep);
    return step?.prompt[language] ?? this.signupPrompt(language);
  }

  private shouldSendSignup(
    decision: ConversationDecision,
    conversation: Conversation,
    crmRecord: CrmRecord,
  ): boolean {
    return (
      decision.nextStep === "signup" &&
      conversation.status !== "document_collection" &&
      conversation.status !== "signature_pending" &&
      crmRecord.intake.document_status !== "requested"
    );
  }

  private transitionToSignup(
    conversation: Conversation,
    crmRecord: CrmRecord,
    inboundBody: string,
  ): void {
    const wantsFastTrack = /fast|quick|asap|urgent|מהר|דחוף/i.test(inboundBody);

    this.crmService.updateIntakeFields(
      crmRecord.crm_record_id,
      {
        document_status: "requested",
        signature_status: "not_requested",
        missing_requirements: ["documents"],
      },
      "document_collection",
    );

    this.repository.updateConversation(conversation.conversation_id, (current) => {
      current.status = "document_collection";
      current.bot_state = "documents_requested";
      current.bot_flag = "waiting_for_customer";
    });

    this.repository.addEvent({
      conversationId: conversation.conversation_id,
      crmRecordId: crmRecord.crm_record_id,
      type: "documents_requested",
      payload: { mode: wantsFastTrack ? "fast_track" : "standard", signupUrl: config.signupUrl },
    });
  }

  private signupPrompt(language: ConversationLanguage): string {
    return this.t(language, {
      he: `מעולה, אפשר להמשיך מכאן עם ההרשמה:\n${config.signupUrl}\n\nאם יש משהו שתרצה לברר לפני כן, אני כאן.`,
      en: `Great, you can continue here with signup:\n${config.signupUrl}\n\nIf you want to clarify anything first, I am here.`,
    });
  }

  private t(language: ConversationLanguage, copy: Record<ConversationLanguage, string>): string {
    return copy[language];
  }

  private validateIntakeAnswer(
    field: string,
    value: string,
    language: ConversationLanguage,
  ): ValidationResult {
    const normalized = value.trim().toLowerCase();
    const blockedValues = ["banana", "בננה", "test", "testing", "asdf", "qwerty", "בלה", "סתם"];
    const blockedTokens = new Set(blockedValues);
    const tokens = normalized.split(/\s+/).filter(Boolean);

    if (!normalized || blockedValues.includes(normalized) || tokens.some((token) => blockedTokens.has(token))) {
      return {
        valid: false,
        retryPrompt: this.retryPrompt(field, language),
      };
    }

    if (field === "full_name") {
      const words = value.trim().split(/\s+/).filter(Boolean);
      const looksLikeName = words.every((word) =>
        /^[A-Za-z\u0590-\u05FF'-]{2,}$/.test(word),
      );
      if (words.length < 2 || value.trim().length < 5 || !looksLikeName) {
        return {
          valid: false,
          retryPrompt: this.retryPrompt(field, language),
        };
      }
    }

    if (field === "location") {
      if (value.trim().length < 2) {
        return {
          valid: false,
          retryPrompt: this.retryPrompt(field, language),
        };
      }
    }

    return { valid: true };
  }

  private latestCustomerMessage(conversation: Conversation): string {
    const latestInbound = [...this.repository.listMessages(conversation.conversation_id)]
      .reverse()
      .find((message) => message.direction === "inbound");
    return latestInbound?.body ?? "";
  }

  private retryPrompt(field: string, language: ConversationLanguage): string {
    if (field === "full_name") {
      return this.t(language, {
        he: "נראה שלא קיבלתי שם מלא ברור. אפשר לכתוב לי את השם הפרטי ושם המשפחה?",
        en: "I did not catch a clear full name. Could you send your first and last name?",
      });
    }

    if (field === "location") {
      return this.t(language, {
        he: "כדי להמשיך, צריך עיר או אזור מגורים. באיזו עיר או אזור אתה נמצא?",
        en: "To continue, I need your city or area. Which city or area are you located in?",
      });
    }

    return this.t(language, {
      he: "לא בטוח שהבנתי את התשובה. אפשר לנסח אותה שוב בקצרה?",
      en: "I am not sure I understood that answer. Could you phrase it again briefly?",
    });
  }

  private requireConversation(conversationId: string): Conversation {
    const conversation = this.repository.findConversationById(conversationId);
    if (!conversation) {
      throw new Error(`Conversation not found: ${conversationId}`);
    }

    conversation.within_24h_window = isWithinLastHours(conversation.last_inbound_at, 24);
    if (!conversation.language) {
      conversation.language = "he";
    }
    return conversation;
  }

  private requireCrm(crmRecordId: string): CrmRecord {
    const record = this.repository.findCrmById(crmRecordId);
    if (!record) {
      throw new Error(`CRM record not found: ${crmRecordId}`);
    }
    return record;
  }

  private async sendBotReply(
    conversation: Conversation,
    input: {
      language: ConversationLanguage;
      fallbackReply: string;
      customerMessage?: string;
      objective: string;
      knowledgeContext?: string;
      preserveQuestion?: boolean;
    },
  ): Promise<string> {
    if (input.preserveQuestion && !this.openAIReplyService.isInternalInstruction(input.fallbackReply)) {
      await this.messagingService.sendText(conversation, input.fallbackReply);
      return input.fallbackReply;
    }

    const recentMessages = this.repository.listMessages(conversation.conversation_id);
    const finalReply = await this.openAIReplyService.composeReply({
      language: input.language,
      fallbackReply: input.fallbackReply,
      customerMessage: input.customerMessage,
      recentMessages,
      conversationState: conversation.bot_state,
      objective: input.objective,
      knowledgeContext:
        input.knowledgeContext ??
        this.knowledgeService.getSourceText().slice(0, 2000),
      preserveQuestion: input.preserveQuestion,
    });

    await this.messagingService.sendText(conversation, finalReply);
    return finalReply;
  }
}
