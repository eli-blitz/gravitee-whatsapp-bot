import express from "express";
import path from "node:path";
import { config } from "./config.js";
import { FileStore } from "./data/fileStore.js";
import { Repository } from "./repositories/repository.js";
import { CrmService } from "./services/crmService.js";
import { FlowService } from "./services/flowService.js";
import { KnowledgeService } from "./services/knowledgeService.js";
import { MessagingService } from "./services/messagingService.js";
import { OpenAIReplyService } from "./services/openAIReplyService.js";
import { SummaryService } from "./services/summaryService.js";
import { WhatsAppCloudService } from "./services/whatsappCloudService.js";
import { buildRouter } from "./routes.js";

const app = express();
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(express.static(path.resolve("public")));

const store = new FileStore();
const repository = new Repository(store);
const crmService = new CrmService(repository);
const whatsappCloudService = new WhatsAppCloudService();
const messagingService = new MessagingService(repository, whatsappCloudService);
const knowledgeService = new KnowledgeService();
const openAIReplyService = new OpenAIReplyService();
const flowService = new FlowService(
  repository,
  crmService,
  messagingService,
  knowledgeService,
  openAIReplyService,
);
const summaryService = new SummaryService(repository, crmService);

const router = buildRouter(flowService, summaryService, crmService, repository, whatsappCloudService);

app.use(router);

app.use((error: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  const message = error instanceof Error ? error.message : "Unknown error";
  res.status(400).json({ ok: false, error: message });
});

app.listen(config.port, () => {
  console.log(`WhatsApp CRM bot listening on port ${config.port}`);
});
