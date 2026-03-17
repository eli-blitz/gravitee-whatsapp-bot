import { Repository } from "../repositories/repository.js";
import { CrmService } from "./crmService.js";
import { DailySummary } from "../types.js";
import { config } from "../config.js";
import { isWithinLastHours, nowIso } from "../utils/time.js";

export class SummaryService {
  constructor(
    private readonly repository: Repository,
    private readonly crmService: CrmService,
  ) {}

  generateDailySummaries(): DailySummary[] {
    const conversations = this.repository
      .listConversations()
      .filter((conversation) => isWithinLastHours(conversation.updated_at, config.summaryWindowHours));

    return conversations.map((conversation) => {
      const crmRecord = this.repository.findCrmById(conversation.crm_record_id);
      if (!crmRecord) {
        throw new Error(`CRM record not found for conversation ${conversation.conversation_id}`);
      }

      const messages = this.repository.listMessages(conversation.conversation_id);
      const latestInbound = [...messages].reverse().find((message) => message.direction === "inbound");
      const unresolvedQuestions = crmRecord.intake.missing_requirements.map(
        (item) => `Awaiting ${item.replaceAll("_", " ")}`,
      );

      const summary: DailySummary = {
        conversationId: conversation.conversation_id,
        crmRecordId: crmRecord.crm_record_id,
        generatedAt: nowIso(),
        latestCustomerIntent: latestInbound?.body ?? "No recent customer reply",
        currentOnboardingStage: crmRecord.current_stage,
        missingItems: crmRecord.intake.missing_requirements,
        unresolvedQuestions,
        recommendedNextAction: this.recommendNextAction(conversation.status, crmRecord.intake.missing_requirements),
      };

      this.repository.saveSummary(summary);
      this.crmService.pushSummary(
        crmRecord.crm_record_id,
        `${summary.currentOnboardingStage} | next:${summary.recommendedNextAction}`,
      );
      this.repository.addEvent({
        conversationId: conversation.conversation_id,
        crmRecordId: crmRecord.crm_record_id,
        type: "summary_sent_to_crm",
        payload: summary,
      });
      this.repository.updateConversation(conversation.conversation_id, (current) => {
        current.summary_last_sent_at = summary.generatedAt;
      });

      return summary;
    });
  }

  private recommendNextAction(status: string, missingItems: string[]): string {
    if (status === "human_active" || status === "human_review") {
      return "Team follow-up required";
    }
    if (missingItems.includes("documents")) {
      return "Remind customer to upload documents";
    }
    if (status === "signature_pending") {
      return "Resend signing request if not completed";
    }
    if (missingItems.length > 0) {
      return "Continue intake collection";
    }
    return "Confirm onboarding completion";
  }
}
