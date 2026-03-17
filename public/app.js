const state = {
  conversations: [],
  selectedConversationId: null,
  messagesByConversation: new Map(),
  crmRecords: [],
  summaries: [],
  tourStepIndex: -1,
};

const DEFAULT_INITIAL_MESSAGE = "שלום, אני רוצה לבדוק אם מגיע לי החזר מס";

const els = {
  messageForm: document.querySelector("#message-form"),
  messageSubmit: document.querySelector("#message-submit"),
  newCustomer: document.querySelector("#new-customer"),
  seedForm: document.querySelector("#seed-form"),
  refreshAll: document.querySelector("#refresh-all"),
  tourStart: document.querySelector("#tour-start"),
  summaryBtn: document.querySelector("#summary-btn"),
  documentsBtn: document.querySelector("#documents-btn"),
  signatureBtn: document.querySelector("#signature-btn"),
  handoffBtn: document.querySelector("#handoff-btn"),
  conversationList: document.querySelector("#conversation-list"),
  messageThread: document.querySelector("#message-thread"),
  crmRecords: document.querySelector("#crm-records"),
  summaries: document.querySelector("#summaries"),
  selectedConversation: document.querySelector("#selected-conversation"),
  selectedConversationLabel: document.querySelector("#selected-conversation-label"),
  messageResult: document.querySelector("#message-result"),
  seedResult: document.querySelector("#seed-result"),
  summaryResult: document.querySelector("#summary-result"),
  conversationActionResult: document.querySelector("#conversation-action-result"),
  conversationCount: document.querySelector("#conversation-count"),
  crmCount: document.querySelector("#crm-count"),
  phone: document.querySelector("#phone"),
  profileName: document.querySelector("#profileName"),
  message: document.querySelector("#message"),
  seedPhone: document.querySelector("#seed-phone"),
  seedName: document.querySelector("#seed-name"),
  seedType: document.querySelector("#seed-type"),
  documentFiles: document.querySelector("#document-files"),
  signatureReference: document.querySelector("#signature-reference"),
  humanOwner: document.querySelector("#human-owner"),
  tourOverlay: document.querySelector("#tour-overlay"),
  tourCard: document.querySelector("#tour-card"),
  tourStep: document.querySelector("#tour-step"),
  tourTitle: document.querySelector("#tour-title"),
  tourBody: document.querySelector("#tour-body"),
  tourPrev: document.querySelector("#tour-prev"),
  tourNext: document.querySelector("#tour-next"),
  tourSkip: document.querySelector("#tour-skip"),
  globalLoader: document.querySelector("#global-loader"),
  globalLoaderText: document.querySelector("#global-loader-text"),
};

const tourSteps = [
  {
    target: '[data-tour="message-form"]',
    title: "כאן מתחילים",
    body: "זה האזור שמדמה הודעת וואטסאפ נכנסת מלקוח. בוחרים מספר טלפון, שם לקוח, וכותבים את ההודעה הראשונה.",
  },
  {
    target: '[data-tour="conversations"]',
    title: "כל שיחה מופיעה כאן",
    body: "אחרי שליחת הודעה, תופיע רשומת שיחה חדשה. לוחצים על כרטיס שיחה כדי לבחור אותה ולעבור לפרטים המלאים.",
  },
  {
    target: '[data-tour="selected-conversation"]',
    title: "כאן רואים את מצב הבוט",
    body: "האזור הזה מציג את סטטוס השיחה, השפה, מצב הזרימה, וכל ההודעות שנכנסו ויצאו. מכאן גם אפשר לסמן מסמכים, חתימה, או להעביר לנציג.",
  },
  {
    target: '[data-tour="seed-form"]',
    title: "רוצים לבדוק לקוח קיים?",
    body: "האזור הזה יוצר רשומת CRM ידנית. אם תצרו כאן לקוח ואז תשלחו הודעה מאותו מספר, הבוט יזהה אותו כלקוח קיים.",
  },
  {
    target: '[data-tour="crm-records"]',
    title: "כאן רואים את ה-CRM",
    body: "זהו מבט מהיר על כל הרשומות שנוצרו או הוזנו במערכת. טוב לבדיקה שהבוט אכן יוצר לידים ומעדכן סטטוסים.",
  },
  {
    target: '[data-tour="summaries"]',
    title: "סיכום יומי ודוחות",
    body: "בלחיצה על הרצת סיכום יומי אפשר לבדוק מה הבוט שולח חזרה ל-CRM כסיכום שיחה.",
  },
];

async function api(path, options = {}) {
  const response = await fetch(path, {
    headers: {
      "Content-Type": "application/json",
      ...(options.headers || {}),
    },
    ...options,
  });

  const data = await response.json();
  if (!response.ok) {
    throw new Error(data.error || `Request failed: ${response.status}`);
  }

  return data;
}

function setLoading(isLoading, text = "ממתין לתשובת הבוט...") {
  els.globalLoader.classList.toggle("hidden", !isLoading);
  els.globalLoaderText.textContent = text;
  els.messageSubmit.disabled = isLoading;
  els.newCustomer.disabled = isLoading;
  els.refreshAll.disabled = isLoading;
}

function generateFreshCustomer() {
  const suffix = String(Date.now()).slice(-7);
  const phone = `+9725${suffix.padStart(8, "0").slice(0, 8)}`;
  const name = `לקוח בדיקה ${suffix.slice(-3)}`;

  els.phone.value = phone;
  els.profileName.value = name;
  els.message.value = DEFAULT_INITIAL_MESSAGE;
  state.selectedConversationId = null;
  renderConversations();
  renderSelectedConversation();
  renderMessages();
  els.messageResult.textContent = `לקוח חדש מוכן לבדיקה:\n${phone}\n${name}`;
  els.message.focus();
}

function formatJson(data) {
  return JSON.stringify(data, null, 2);
}

function extractPrimaryReply(result) {
  if (Array.isArray(result?.outboundMessages) && result.outboundMessages.length > 0) {
    return result.outboundMessages.join("\n\n");
  }

  if (typeof result?.message === "string") {
    return result.message;
  }

  return formatJson(result);
}

function relativeTime(value) {
  if (!value) {
    return "n/a";
  }

  return new Date(value).toLocaleString();
}

function renderConversations() {
  els.conversationCount.textContent = `${state.conversations.length} total`;
  if (state.conversations.length === 0) {
    els.conversationList.innerHTML = `<div class="list-card">עדיין אין שיחות.</div>`;
    return;
  }

  els.conversationList.innerHTML = state.conversations
    .map((conversation) => {
      const active = conversation.conversation_id === state.selectedConversationId ? "active" : "";
      return `
        <article class="conversation-card ${active}" data-id="${conversation.conversation_id}">
          <header>
            <strong>${conversation.phone_e164}</strong>
            <span class="pill">${conversation.status}</span>
          </header>
          <div>CRM: ${conversation.crm_record_id}</div>
          <div>שפה: ${conversation.language || "he"}</div>
          <div>מצב: ${conversation.bot_state}</div>
          <div>עודכן: ${relativeTime(conversation.updated_at)}</div>
        </article>
      `;
    })
    .join("");

  for (const card of els.conversationList.querySelectorAll(".conversation-card")) {
    card.addEventListener("click", () => {
      selectConversation(card.dataset.id);
    });
  }
}

function renderMessages() {
  const conversationId = state.selectedConversationId;
  if (!conversationId) {
    els.messageThread.innerHTML = `<div class="list-card">בחרו שיחה כדי לראות הודעות.</div>`;
    return;
  }

  const messages = state.messagesByConversation.get(conversationId) || [];
  if (messages.length === 0) {
    els.messageThread.innerHTML = `<div class="list-card">עדיין אין הודעות בשיחה הזו.</div>`;
    return;
  }

  els.messageThread.innerHTML = messages
    .map(
      (message) => `
        <article class="message-card">
          <header>
            <span class="pill ${message.direction}">${message.direction}</span>
            <span>${relativeTime(message.createdAt)}</span>
          </header>
          <div>${escapeHtml(message.body)}</div>
        </article>
      `,
    )
    .join("");
}

function renderSelectedConversation() {
  const conversation = state.conversations.find(
    (item) => item.conversation_id === state.selectedConversationId,
  );

  if (!conversation) {
    els.selectedConversation.textContent = "לא נבחרה שיחה.";
    els.selectedConversationLabel.textContent = "לא נבחרה שיחה";
    els.documentsBtn.disabled = true;
    els.signatureBtn.disabled = true;
    els.handoffBtn.disabled = true;
    return;
  }

  els.selectedConversation.textContent = formatJson(conversation);
  els.selectedConversationLabel.textContent = conversation.phone_e164;
  els.documentsBtn.disabled = false;
  els.signatureBtn.disabled = false;
  els.handoffBtn.disabled = false;
}

function renderCrmRecords() {
  els.crmCount.textContent = `${state.crmRecords.length} total`;
  if (state.crmRecords.length === 0) {
    els.crmRecords.innerHTML = `<div class="list-card">עדיין אין רשומות CRM.</div>`;
    return;
  }

  els.crmRecords.innerHTML = state.crmRecords
    .map(
      (record) => `
        <article class="list-card">
          <strong>${record.intake.full_name || "רשומה ללא שם"}</strong>
          <div>${record.phone_e164}</div>
          <div>${record.record_type} • ${record.current_stage}</div>
        </article>
      `,
    )
    .join("");
}

function renderSummaries() {
  if (state.summaries.length === 0) {
    els.summaries.innerHTML = `<div class="list-card">עדיין לא נוצרו סיכומים.</div>`;
    return;
  }

  els.summaries.innerHTML = state.summaries
    .map(
      (summary) => `
        <article class="list-card">
          <strong>${summary.currentOnboardingStage}</strong>
          <div>${summary.latestCustomerIntent}</div>
          <div>Next: ${summary.recommendedNextAction}</div>
        </article>
      `,
    )
    .join("");
}

function startTour() {
  state.tourStepIndex = 0;
  renderTour();
}

function stopTour() {
  state.tourStepIndex = -1;
  els.tourOverlay.classList.add("hidden");
  els.tourOverlay.setAttribute("aria-hidden", "true");
  document.querySelectorAll("[data-tour].tour-active").forEach((element) => {
    element.classList.remove("tour-active");
  });
}

function renderTour() {
  if (state.tourStepIndex < 0 || state.tourStepIndex >= tourSteps.length) {
    stopTour();
    return;
  }

  const step = tourSteps[state.tourStepIndex];
  const target = document.querySelector(step.target);

  document.querySelectorAll("[data-tour].tour-active").forEach((element) => {
    element.classList.remove("tour-active");
  });

  if (!target) {
    stopTour();
    return;
  }

  target.classList.add("tour-active");
  target.scrollIntoView({ behavior: "smooth", block: "center" });

  els.tourOverlay.classList.remove("hidden");
  els.tourOverlay.setAttribute("aria-hidden", "false");
  els.tourStep.textContent = `שלב ${state.tourStepIndex + 1} מתוך ${tourSteps.length}`;
  els.tourTitle.textContent = step.title;
  els.tourBody.textContent = step.body;
  els.tourPrev.disabled = state.tourStepIndex === 0;
  els.tourNext.textContent =
    state.tourStepIndex === tourSteps.length - 1 ? "סיום הסיור" : "הבא";

  const rect = target.getBoundingClientRect();
  const card = els.tourCard;
  const top = Math.min(window.innerHeight - card.offsetHeight - 16, Math.max(16, rect.top + window.scrollY));
  const left = document.dir === "rtl"
    ? Math.max(16, window.innerWidth - Math.min(window.innerWidth - 16, rect.right) - card.offsetWidth)
    : Math.min(window.innerWidth - card.offsetWidth - 16, Math.max(16, rect.left));

  card.style.top = `${top}px`;
  card.style.left = `${left}px`;
}

function escapeHtml(value) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

async function refreshConversations(selectNewest = false) {
  const data = await api("/conversations");
  state.conversations = data.conversations;

  if (selectNewest && state.conversations.length > 0) {
    state.selectedConversationId = state.conversations[state.conversations.length - 1].conversation_id;
  }

  if (
    state.selectedConversationId &&
    !state.conversations.some((item) => item.conversation_id === state.selectedConversationId)
  ) {
    state.selectedConversationId = null;
  }

  renderConversations();
  renderSelectedConversation();
  renderMessages();
}

async function refreshCrmRecords() {
  const data = await api("/crm/records");
  state.crmRecords = data.crmRecords;
  renderCrmRecords();
}

async function refreshSummaries() {
  const data = await api("/summaries");
  state.summaries = data.summaries;
  renderSummaries();
}

async function selectConversation(conversationId) {
  state.selectedConversationId = conversationId;
  const data = await api(`/conversations/${conversationId}/messages`);
  state.messagesByConversation.set(conversationId, data.messages);
  renderConversations();
  renderSelectedConversation();
  renderMessages();
}

async function refreshAll() {
  await Promise.all([refreshConversations(), refreshCrmRecords(), refreshSummaries()]);
}

els.messageForm.addEventListener("submit", async (event) => {
  event.preventDefault();

  try {
    setLoading(true, "הבוט חושב וכותב תשובה...");
    const payload = {
      From: `whatsapp:${els.phone.value.trim()}`,
      Body: els.message.value,
      MessageSid: `SM-${Date.now()}`,
      ProfileName: els.profileName.value.trim() || undefined,
    };
    const result = await api("/webhooks/twilio/whatsapp", {
      method: "POST",
      body: JSON.stringify(payload),
    });
    els.messageResult.textContent = extractPrimaryReply(result);
    await refreshConversations(true);
    if (result.conversationId) {
      await selectConversation(result.conversationId);
    }
    await refreshCrmRecords();
  } catch (error) {
    els.messageResult.textContent = error.message;
  } finally {
    setLoading(false);
  }
});

els.message.addEventListener("keydown", (event) => {
  if (event.key !== "Enter" || event.shiftKey) {
    return;
  }

  event.preventDefault();
  if (els.messageSubmit.disabled) {
    return;
  }

  els.messageForm.requestSubmit();
});

els.seedForm.addEventListener("submit", async (event) => {
  event.preventDefault();

  try {
    setLoading(true, "יוצר רשומת CRM...");
    const result = await api("/internal/crm/records", {
      method: "POST",
      body: JSON.stringify({
        phone: els.seedPhone.value.trim(),
        fullName: els.seedName.value.trim(),
        recordType: els.seedType.value,
        whatsappNumberType: els.seedType.value === "customer" ? "crm" : "bot",
        currentStage: els.seedType.value === "customer" ? "human_active" : "new_lead_intake",
      }),
    });
    els.seedResult.textContent = formatJson(result);
    await refreshCrmRecords();
  } catch (error) {
    els.seedResult.textContent = error.message;
  } finally {
    setLoading(false);
  }
});

els.documentsBtn.addEventListener("click", async () => {
  if (!state.selectedConversationId) {
    return;
  }

  try {
    setLoading(true, "מעדכן שהמסמכים התקבלו...");
    const files = els.documentFiles.value
      .split(",")
      .map((value) => value.trim())
      .filter(Boolean);

    const result = await api("/internal/documents/received", {
      method: "POST",
      body: JSON.stringify({
        conversationId: state.selectedConversationId,
        files,
      }),
    });
    els.conversationActionResult.textContent = formatJson(result);
    await refreshConversations();
    await selectConversation(state.selectedConversationId);
    await refreshCrmRecords();
  } catch (error) {
    els.conversationActionResult.textContent = error.message;
  } finally {
    setLoading(false);
  }
});

els.signatureBtn.addEventListener("click", async () => {
  if (!state.selectedConversationId) {
    return;
  }

  try {
    setLoading(true, "מעדכן שהחתימה הושלמה...");
    const result = await api("/internal/signature/completed", {
      method: "POST",
      body: JSON.stringify({
        conversationId: state.selectedConversationId,
        providerReference: els.signatureReference.value.trim(),
      }),
    });
    els.conversationActionResult.textContent = formatJson(result);
    await refreshConversations();
    await selectConversation(state.selectedConversationId);
    await refreshCrmRecords();
  } catch (error) {
    els.conversationActionResult.textContent = error.message;
  } finally {
    setLoading(false);
  }
});

els.handoffBtn.addEventListener("click", async () => {
  if (!state.selectedConversationId) {
    return;
  }

  try {
    setLoading(true, "מעביר את השיחה לנציג...");
    const result = await api(`/internal/conversations/${state.selectedConversationId}/handoff`, {
      method: "POST",
      body: JSON.stringify({
        humanOwner: els.humanOwner.value.trim() || undefined,
      }),
    });
    els.conversationActionResult.textContent = formatJson(result);
    await refreshConversations();
    await selectConversation(state.selectedConversationId);
  } catch (error) {
    els.conversationActionResult.textContent = error.message;
  } finally {
    setLoading(false);
  }
});

els.summaryBtn.addEventListener("click", async () => {
  try {
    setLoading(true, "מריץ סיכומים יומיים...");
    const result = await api("/jobs/daily-summaries", {
      method: "POST",
    });
    els.summaryResult.textContent = formatJson(result);
    await refreshSummaries();
    await refreshConversations();
    await refreshCrmRecords();
  } catch (error) {
    els.summaryResult.textContent = error.message;
  } finally {
    setLoading(false);
  }
});

els.refreshAll.addEventListener("click", refreshAll);
els.newCustomer.addEventListener("click", generateFreshCustomer);
els.tourStart.addEventListener("click", startTour);
els.tourSkip.addEventListener("click", stopTour);
els.tourPrev.addEventListener("click", () => {
  if (state.tourStepIndex > 0) {
    state.tourStepIndex -= 1;
    renderTour();
  }
});
els.tourNext.addEventListener("click", () => {
  if (state.tourStepIndex >= tourSteps.length - 1) {
    stopTour();
    return;
  }
  state.tourStepIndex += 1;
  renderTour();
});
window.addEventListener("resize", () => {
  if (state.tourStepIndex >= 0) {
    renderTour();
  }
});

await refreshAll();
generateFreshCustomer();
