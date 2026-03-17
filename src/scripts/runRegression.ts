import { config } from "../config.js";
import { Conversation, Message } from "../types.js";

type StepExpectation = {
  includes?: string[];
  excludes?: string[];
};

type Scenario = {
  name: string;
  phone: string;
  messages: string[];
  expectations: StepExpectation[];
  finalStatus?: Conversation["status"];
};

type ScenarioResult = {
  scenario: Scenario;
  conversationId?: string;
  replies: string[];
  status?: Conversation["status"];
  ok: boolean;
  failures: string[];
};

const baseUrl = process.env.APP_BASE_URL ?? config.appBaseUrl;
const uniqueSuffix = Date.now().toString().slice(-3);
const buildPhone = (index: number): string => `+97254${uniqueSuffix}${String(index).padStart(4, "0")}`;

const scenarios: Scenario[] = [
  {
    name: "refund_opener_to_signup",
    phone: buildPhone(1),
    messages: ["שלום, אני רוצה לבדוק אם מגיע לי החזר מס", "אלי בליץ", "חיפה"],
    expectations: [
      { includes: ["פוטנציאל להחזר מס", "מה השם המלא שלך"] },
      { includes: ["באיזו עיר או אזור אתה נמצא"] },
      { includes: ["https://fillfaster.com/fill/mZQmFfVxtr"] },
    ],
    finalStatus: "document_collection",
  },
  {
    name: "faq_first_then_continue",
    phone: buildPhone(2),
    messages: ["שלום, למה צריך שני בני זוג?", "אלי בליץ", "ירושלים"],
    expectations: [
      { includes: ["שני בני הזוג", "מה השם המלא שלך"] },
      { includes: ["באיזו עיר או אזור אתה נמצא"] },
      { includes: ["https://fillfaster.com/fill/mZQmFfVxtr"] },
    ],
    finalStatus: "document_collection",
  },
  {
    name: "social_after_signup",
    phone: buildPhone(3),
    messages: ["שלום, אני רוצה לבדוק אם מגיע לי החזר מס", "אלי בליץ", "באר שבע", "אתם חמודים?", "מה המצב?"],
    expectations: [
      { includes: ["מה השם המלא שלך"] },
      { includes: ["באיזו עיר או אזור אתה נמצא"] },
      { includes: ["https://fillfaster.com/fill/mZQmFfVxtr"] },
      { includes: ["חמודים", "https://fillfaster.com/fill/mZQmFfVxtr"] },
      { includes: ["הכול טוב", "https://fillfaster.com/fill/mZQmFfVxtr"], excludes: ["חמודים וגם יעילים"] },
    ],
    finalStatus: "document_collection",
  },
  {
    name: "discount_and_timing",
    phone: buildPhone(4),
    messages: ["שלום, אני רוצה לבדוק אם מגיע לי החזר מס", "אלי בליץ", "נהריה", "אפשר לקבל הנחה?", "כמה זמן זה יכול לקחת?"],
    expectations: [
      { includes: ["מה השם המלא שלך"] },
      { includes: ["באיזו עיר או אזור אתה נמצא"] },
      { includes: ["https://fillfaster.com/fill/mZQmFfVxtr"] },
      { includes: ["אני לא רוצה להטעות לגבי הנחות"], excludes: ["אפשר לקבל הנחה?"] },
      { includes: ["משך הטיפול משתנה", "רשות המסים"], excludes: ["עד ימי עסקים"] },
    ],
    finalStatus: "document_collection",
  },
  {
    name: "human_request",
    phone: buildPhone(5),
    messages: ["שלום, אני רוצה לדבר עם בן אדם"],
    expectations: [
      { includes: ["נציג אנושי"] },
    ],
    finalStatus: "human_active",
  },
  {
    name: "greeting_hesitation_and_question",
    phone: buildPhone(6),
    messages: ["היי", "רגע רגע", "למה צריך שני בני זוג?"],
    expectations: [
      { includes: ["כיף שפנית", "איך אפשר לעזור"] },
      { includes: ["קח את הזמן", "כל שאלה"], excludes: ["נציג אנושי"] },
      { includes: ["שני בני הזוג", "מה השם המלא שלך"], excludes: ["נציג אנושי"] },
    ],
    finalStatus: "awaiting_customer_reply",
  },
  {
    name: "restart_after_signup",
    phone: buildPhone(7),
    messages: ["שלום, אני רוצה לבדוק אם מגיע לי החזר מס", "אלי בליץ", "תל אביב", "אני רוצה לבדוק אם מגיע לי החזר מס"],
    expectations: [
      { includes: ["פוטנציאל להחזר מס", "מה השם המלא שלך"] },
      { includes: ["באיזו עיר או אזור אתה נמצא"] },
      { includes: ["https://fillfaster.com/fill/mZQmFfVxtr"] },
      { includes: ["בלי להתחיל מחדש", "https://fillfaster.com/fill/mZQmFfVxtr"] },
    ],
    finalStatus: "document_collection",
  },
];

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${baseUrl}${path}`, {
    headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) },
    ...init,
  });

  const json = (await response.json()) as T & { error?: string };
  if (!response.ok) {
    throw new Error(json.error || `Request failed: ${response.status}`);
  }

  return json;
}

async function sendInbound(phone: string, body: string): Promise<{ conversationId: string; outboundMessages: string[] }> {
  return api("/webhooks/twilio/whatsapp", {
    method: "POST",
    body: JSON.stringify({
      From: `whatsapp:${phone}`,
      Body: body,
      MessageSid: `SM-${Date.now()}-${Math.random()}`,
      ProfileName: "Regression Test",
    }),
  });
}

async function getConversation(conversationId: string): Promise<Conversation | undefined> {
  const data = await api<{ conversations: Conversation[] }>("/conversations");
  return data.conversations.find((conversation) => conversation.conversation_id === conversationId);
}

async function getMessages(conversationId: string): Promise<Message[]> {
  const data = await api<{ messages: Message[] }>(`/conversations/${conversationId}/messages`);
  return data.messages;
}

function evaluateReply(reply: string, expectation: StepExpectation): string[] {
  const failures: string[] = [];

  for (const snippet of expectation.includes ?? []) {
    if (!reply.includes(snippet)) {
      failures.push(`missing "${snippet}"`);
    }
  }

  for (const snippet of expectation.excludes ?? []) {
    if (reply.includes(snippet)) {
      failures.push(`unexpected "${snippet}"`);
    }
  }

  return failures;
}

async function runScenario(scenario: Scenario): Promise<ScenarioResult> {
  const replies: string[] = [];
  const failures: string[] = [];
  let conversationId: string | undefined;

  for (let index = 0; index < scenario.messages.length; index += 1) {
    const message = scenario.messages[index];
    const result = await sendInbound(scenario.phone, message);
    conversationId = result.conversationId;
    const reply = result.outboundMessages.join("\n\n");
    replies.push(reply);

    const stepFailures = evaluateReply(reply, scenario.expectations[index] ?? {});
    for (const failure of stepFailures) {
      failures.push(`step ${index + 1}: ${failure}`);
    }
  }

  let status: Conversation["status"] | undefined;
  if (conversationId) {
    const conversation = await getConversation(conversationId);
    status = conversation?.status;
    if (scenario.finalStatus && status !== scenario.finalStatus) {
      failures.push(`final status expected "${scenario.finalStatus}" but got "${status ?? "missing"}"`);
    }

    const messages = await getMessages(conversationId);
    if (messages.length < scenario.messages.length * 2 - 1) {
      failures.push("stored transcript shorter than expected");
    }
  } else {
    failures.push("missing conversation id");
  }

  return {
    scenario,
    conversationId,
    replies,
    status,
    ok: failures.length === 0,
    failures,
  };
}

async function main(): Promise<void> {
  console.log(`Running regression scenarios against ${baseUrl}\n`);

  const results: ScenarioResult[] = [];
  for (const scenario of scenarios) {
    results.push(await runScenario(scenario));
  }

  let failed = 0;
  for (const result of results) {
    console.log(`${result.ok ? "PASS" : "FAIL"} ${result.scenario.name}`);
    console.log(`phone: ${result.scenario.phone}`);
    console.log(`conversation: ${result.conversationId ?? "n/a"}`);
    console.log(`status: ${result.status ?? "n/a"}`);
    if (!result.ok) {
      failed += 1;
      for (const failure of result.failures) {
        console.log(`  - ${failure}`);
      }
    }
    console.log("");
  }

  if (failed > 0) {
    console.error(`${failed} scenario(s) failed.`);
    process.exitCode = 1;
    return;
  }

  console.log(`All ${results.length} scenarios passed.`);
}

await main();
