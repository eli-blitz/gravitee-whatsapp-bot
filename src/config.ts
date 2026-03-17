import dotenv from "dotenv";

dotenv.config();

const port = Number(process.env.PORT ?? 3000);
const appBaseUrl = process.env.APP_BASE_URL ?? `http://localhost:${port}`;

export const config = {
  port,
  appBaseUrl,
  twilioWebhookToken: process.env.TWILIO_WEBHOOK_TOKEN ?? "dev-token",
  requireWebhookAuth: process.env.REQUIRE_WEBHOOK_AUTH === "true",
  openAIApiKey: process.env.OPENAI_API_KEY,
  openAIModel: process.env.OPENAI_MODEL ?? "gpt-5.2-chat-latest",
  signupUrl: process.env.SIGNUP_URL ?? "https://example.com/signup",
  defaultCountry: process.env.DEFAULT_COUNTRY ?? "US",
  dataFilePath: process.env.DATA_FILE_PATH ?? "./data/store.json",
  summaryWindowHours: Number(process.env.SUMMARY_WINDOW_HOURS ?? 24),
  whatsappApiVersion: process.env.WHATSAPP_API_VERSION ?? "v23.0",
  whatsappAccessToken: process.env.WHATSAPP_ACCESS_TOKEN,
  whatsappPhoneNumberId: process.env.WHATSAPP_PHONE_NUMBER_ID,
  whatsappBusinessAccountId: process.env.WHATSAPP_BUSINESS_ACCOUNT_ID,
  whatsappWebhookVerifyToken: process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN ?? "dev-whatsapp-verify-token",
  whatsappTemplateName: process.env.WHATSAPP_TEMPLATE_NAME ?? "hello_world",
  whatsappTemplateLanguageCode: process.env.WHATSAPP_TEMPLATE_LANGUAGE_CODE ?? "en_US",
};
