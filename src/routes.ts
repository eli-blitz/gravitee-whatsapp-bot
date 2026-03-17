import express from "express";
import { z } from "zod";
import { config } from "./config.js";
import { FlowService } from "./services/flowService.js";
import { Repository } from "./repositories/repository.js";
import { CrmService } from "./services/crmService.js";
import { SummaryService } from "./services/summaryService.js";
import { WhatsAppCloudService } from "./services/whatsappCloudService.js";
import { normalizePhoneNumber } from "./utils/phone.js";
import { nowIso } from "./utils/time.js";

const twilioSchema = z.object({
  From: z.string(),
  Body: z.string().default(""),
  MessageSid: z.string().optional(),
  ProfileName: z.string().optional(),
});

const documentSchema = z.object({
  conversationId: z.string().uuid(),
  files: z.array(z.string()).min(1),
});

const signatureSchema = z.object({
  conversationId: z.string().uuid(),
  providerReference: z.string().min(1),
});

const handoffSchema = z.object({
  humanOwner: z.string().optional(),
});

const crmRecordSchema = z.object({
  phone: z.string(),
  recordType: z.enum(["lead", "customer"]),
  whatsappNumberType: z.enum(["bot", "crm"]).default("crm"),
  leadSource: z.string().default("manual_seed"),
  currentStage: z.string().default("human_active"),
  botEligible: z.boolean().default(true),
  ownerUserId: z.string().optional(),
  humanOwner: z.string().optional(),
  fullName: z.string().optional(),
});

const outboundTemplateSchema = z.object({
  phone: z.string(),
  profileName: z.string().optional(),
  templateName: z.string().optional(),
  languageCode: z.string().optional(),
  bodyParameters: z.array(z.string()).default([]),
});

export function buildRouter(
  flowService: FlowService,
  summaryService: SummaryService,
  crmService: CrmService,
  repository: Repository,
  whatsappCloudService: WhatsAppCloudService,
): express.Router {
  const router = express.Router();

  router.get("/health", (_req, res) => {
    res.json({ ok: true });
  });

  router.post("/webhooks/twilio/whatsapp", async (req, res, next) => {
    try {
      if (config.requireWebhookAuth) {
        const token = req.header("x-webhook-token");
        if (token !== config.twilioWebhookToken) {
          res.status(401).json({ ok: false, error: "Invalid webhook token" });
          return;
        }
      }

      const payload = twilioSchema.parse(req.body);
      const result = await flowService.handleInbound({
        from: payload.From,
        body: payload.Body,
        providerMessageId: payload.MessageSid,
        profileName: payload.ProfileName,
      });

      res.json({
        ok: true,
        classification: result.classification,
        conversationId: result.conversation.conversation_id,
        outboundMessages: result.outboundMessages,
      });
    } catch (error) {
      next(error);
    }
  });

  router.get("/webhooks/whatsapp/cloud", (req, res) => {
    const challenge = whatsappCloudService.verifyWebhook(
      typeof req.query["hub.mode"] === "string" ? req.query["hub.mode"] : undefined,
      typeof req.query["hub.verify_token"] === "string" ? req.query["hub.verify_token"] : undefined,
      typeof req.query["hub.challenge"] === "string" ? req.query["hub.challenge"] : undefined,
    );

    if (challenge === null) {
      res.status(403).send("Forbidden");
      return;
    }

    res.status(200).send(challenge);
  });

  router.post("/webhooks/whatsapp/cloud", async (req, res, next) => {
    try {
      const messages = whatsappCloudService.extractInboundMessages(req.body);
      const results = [];

      for (const message of messages) {
        const result = await flowService.handleInbound({
          from: message.from,
          body: message.body,
          providerMessageId: message.providerMessageId,
          profileName: message.profileName,
        });

        results.push({
          conversationId: result.conversation.conversation_id,
          classification: result.classification,
          outboundMessages: result.outboundMessages,
        });
      }

      res.json({ ok: true, processed: results.length, results });
    } catch (error) {
      next(error);
    }
  });

  router.post("/internal/documents/received", async (req, res, next) => {
    try {
      const payload = documentSchema.parse(req.body);
      const conversation = await flowService.handleDocumentReceived(payload.conversationId, payload.files);
      res.json({ ok: true, conversation });
    } catch (error) {
      next(error);
    }
  });

  router.post("/internal/signature/completed", async (req, res, next) => {
    try {
      const payload = signatureSchema.parse(req.body);
      const conversation = await flowService.handleSignatureCompleted(
        payload.conversationId,
        payload.providerReference,
      );
      res.json({ ok: true, conversation });
    } catch (error) {
      next(error);
    }
  });

  router.post("/internal/conversations/:conversationId/handoff", (req, res, next) => {
    try {
      const params = z.object({ conversationId: z.string().uuid() }).parse(req.params);
      const body = handoffSchema.parse(req.body);
      const conversation = flowService.manualTakeover(params.conversationId, body.humanOwner);
      res.json({ ok: true, conversation });
    } catch (error) {
      next(error);
    }
  });

  router.post("/jobs/daily-summaries", (_req, res, next) => {
    try {
      const summaries = summaryService.generateDailySummaries();
      res.json({ ok: true, count: summaries.length, summaries });
    } catch (error) {
      next(error);
    }
  });

  router.get("/conversations", (_req, res) => {
    res.json({ conversations: repository.listConversations() });
  });

  router.get("/conversations/:conversationId/messages", (req, res, next) => {
    try {
      const params = z.object({ conversationId: z.string().uuid() }).parse(req.params);
      res.json({ messages: repository.listMessages(params.conversationId) });
    } catch (error) {
      next(error);
    }
  });

  router.get("/crm/records", (_req, res) => {
    res.json({ crmRecords: repository.listCrmRecords() });
  });

  router.post("/internal/crm/records", (req, res, next) => {
    try {
      const payload = crmRecordSchema.parse(req.body);
      const phoneE164 = normalizePhoneNumber(payload.phone);
      const timestamp = nowIso();
      const record = crmService.upsertRecord({
        crm_record_id: crypto.randomUUID(),
        phone_e164: phoneE164,
        whatsapp_number_type: payload.whatsappNumberType,
        record_type: payload.recordType,
        first_contact_at: timestamp,
        last_contact_at: timestamp,
        lead_source: payload.leadSource,
        current_stage: payload.currentStage,
        owner_user_id: payload.ownerUserId,
        bot_eligible: payload.botEligible,
        human_owner: payload.humanOwner,
        consent_metadata: {
          optInCaptured: true,
          source: "manual_seed",
        },
        intake: {
          full_name: payload.fullName,
          qualification_answers: {},
          document_status: "not_requested",
          signature_status: "not_requested",
          missing_requirements: payload.recordType === "lead" ? ["full_name"] : [],
        },
      });

      res.json({ ok: true, record });
    } catch (error) {
      next(error);
    }
  });

  router.post("/internal/whatsapp/outbound/template", async (req, res, next) => {
    try {
      const payload = outboundTemplateSchema.parse(req.body);
      const result = await flowService.sendOutboundTemplate(payload);
      res.json({ ok: true, ...result });
    } catch (error) {
      next(error);
    }
  });

  router.get("/crm/lookup", (req, res, next) => {
    try {
      const query = z.object({ phone: z.string() }).parse(req.query);
      const phoneE164 = normalizePhoneNumber(query.phone);
      res.json({ matches: repository.findCrmByPhone(phoneE164) });
    } catch (error) {
      next(error);
    }
  });

  router.get("/summaries", (_req, res) => {
    res.json({ summaries: repository.listSummaries() });
  });

  router.get("/events", (_req, res) => {
    res.json({ events: repository.listEvents() });
  });

  return router;
}
