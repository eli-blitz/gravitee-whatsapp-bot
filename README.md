# WhatsApp CRM Bot Technical Product Description

## Implemented MVP

This folder now contains a runnable TypeScript/Express MVP that implements the core behavior from this spec:

- Twilio-style WhatsApp webhook ingestion
- Meta WhatsApp Cloud API webhook ingestion
- Meta WhatsApp Cloud API outbound template sending
- phone normalization to E.164
- CRM lookup by phone number
- new lead creation for unknown numbers
- existing customer routing to human/CRM handling
- structured intake flow for new leads
- document received and signature completed callbacks
- conversation, message, event, and summary persistence
- once-daily summary generation endpoint
- manual human takeover endpoint

### Stack

- Node.js + TypeScript
- Express API
- file-backed JSON persistence in `data/store.json`

### Run locally

1. Install dependencies:

```bash
npm install
```

2. Start the app:

```bash
npm run dev
```

Then open:

```bash
http://localhost:3000/
```

This local UI lets you:

- send inbound customer messages
- seed CRM records for existing customers or leads
- browse conversations and message history
- trigger document receipt
- trigger signature completion
- force manual handoff
- run daily summaries

3. Optional environment variables:

```bash
PORT=3000
DEFAULT_COUNTRY=US
DATA_FILE_PATH=./data/store.json
SUMMARY_WINDOW_HOURS=24
REQUIRE_WEBHOOK_AUTH=false
TWILIO_WEBHOOK_TOKEN=dev-token
OPENAI_API_KEY=your_key_here
OPENAI_MODEL=gpt-5.2-chat-latest
WHATSAPP_API_VERSION=v23.0
WHATSAPP_ACCESS_TOKEN=your_meta_system_user_token
WHATSAPP_PHONE_NUMBER_ID=your_phone_number_id
WHATSAPP_BUSINESS_ACCOUNT_ID=your_business_account_id
WHATSAPP_WEBHOOK_VERIFY_TOKEN=your_verify_token
WHATSAPP_TEMPLATE_NAME=your_approved_template_name
WHATSAPP_TEMPLATE_LANGUAGE_CODE=he
```

### Main endpoints

- `POST /webhooks/twilio/whatsapp`
  - accepts Twilio-style fields such as `From`, `Body`, `MessageSid`, `ProfileName`
- `GET /webhooks/whatsapp/cloud`
  - Meta webhook verification endpoint
- `POST /webhooks/whatsapp/cloud`
  - accepts inbound messages from WhatsApp Cloud API
- `POST /internal/whatsapp/outbound/template`
  - sends an approved WhatsApp template message through the official Cloud API
- `POST /internal/documents/received`
  - marks document receipt and moves the conversation to signature pending
- `POST /internal/signature/completed`
  - marks signature complete and closes onboarding
- `POST /internal/conversations/:conversationId/handoff`
  - manual takeover by a human owner
- `POST /jobs/daily-summaries`
  - generates summary payloads and syncs them into the CRM stub
- `POST /internal/crm/records`
  - local seed helper for testing existing customers/leads
- `GET /conversations`
- `GET /conversations/:conversationId/messages`
- `GET /crm/records`
- `GET /crm/lookup?phone=...`
- `GET /events`
- `GET /summaries`

### Example requests

Create a new inbound lead:

```bash
curl -X POST http://localhost:3000/webhooks/twilio/whatsapp \
  -H 'Content-Type: application/json' \
  -d '{
    "From": "whatsapp:+14155550100",
    "Body": "Hi",
    "MessageSid": "SM-001",
    "ProfileName": "Test Lead"
  }'
```

Seed an existing customer:

```bash
curl -X POST http://localhost:3000/internal/crm/records \
  -H 'Content-Type: application/json' \
  -d '{
    "phone": "+14155550199",
    "recordType": "customer",
    "whatsappNumberType": "crm",
    "currentStage": "human_active",
    "fullName": "Existing Customer"
  }'
```

Trigger daily summaries:

```bash
curl -X POST http://localhost:3000/jobs/daily-summaries
```

Send an approved outbound WhatsApp template:

```bash
curl -X POST http://localhost:3000/internal/whatsapp/outbound/template \
  -H 'Content-Type: application/json' \
  -d '{
    "phone": "+972501234567",
    "profileName": "אלי כהן",
    "templateName": "your_approved_template_name",
    "languageCode": "he",
    "bodyParameters": ["אלי כהן"]
  }'
```

### Official WhatsApp Cloud API setup

Yes: if you want to start a conversation outbound through the official WhatsApp Business Platform, you generally need a pre-approved message template. Free-form messages are usually only available inside the active customer-service window after the customer has replied.

What to set up in Meta:

1. Create or connect your WhatsApp Business Account and phone number in Meta Business Manager.
2. Create and submit an outbound template for approval.
3. Generate a system user access token with WhatsApp permissions.
4. Add your webhook callback URL:
   - verification: `GET /webhooks/whatsapp/cloud`
   - events: `POST /webhooks/whatsapp/cloud`
5. Put these values into `.env`:
   - `WHATSAPP_ACCESS_TOKEN`
   - `WHATSAPP_PHONE_NUMBER_ID`
   - `WHATSAPP_WEBHOOK_VERIFY_TOKEN`
   - optionally `WHATSAPP_TEMPLATE_NAME` and `WHATSAPP_TEMPLATE_LANGUAGE_CODE`
6. Use `POST /internal/whatsapp/outbound/template` to send the approved template and open the thread.
7. Once the customer replies, inbound messages will hit the Cloud webhook and the bot will continue through the normal flow.

Useful official docs:

- Template messages: `https://developers.facebook.com/docs/whatsapp/cloud-api/guides/send-message-templates/`
- Sending messages: `https://developers.facebook.com/docs/whatsapp/cloud-api/guides/send-messages`
- Webhooks: `https://developers.facebook.com/docs/whatsapp/cloud-api/guides/set-up-webhooks/`

### Important assumptions

- The CRM, document upload system, and signature provider are implemented here as local service layers and callback endpoints, not vendor-specific integrations.
- Persistence is file-backed for MVP speed. The repository/service boundaries are set up so this can be swapped for a relational database later.
- Secure upload links, Twilio request-signature validation, queueing, retries, and dead-letter infrastructure are not fully productionized in this first pass.
- The intake script uses the example qualification fields from the spec because the exact mandatory questionnaire was still listed as an open decision.

## 1. Product Summary

This product is a WhatsApp-based customer intake and onboarding system integrated with the business CRM. It is designed to:

- respond to inbound WhatsApp leads automatically
- distinguish between new and existing customers based on phone number matching in the CRM
- collect qualification and onboarding data through structured chat flows
- guide users through document upload and signature collection
- synchronize conversation state, lead data, and document milestones back into the CRM
- support a two-number operating model where one number is bot-facing and one number remains the familiar CRM-facing number for existing customers

The system should reduce manual intake work, speed up lead handling, maintain CRM data quality, and create a reliable handoff from automated intake to human follow-up.

## 2. Business Goals

- Increase lead capture from website and direct WhatsApp entry points
- Automate first-response and basic qualification for unknown contacts
- Shorten time from first contact to document completion
- Preserve continuity for existing customers by keeping CRM conversations on the known number
- Give the team visibility into all conversations through the CRM
- Maintain compliance with WhatsApp Business Platform rules while minimizing delivery risk

## 3. Core Use Cases

### 3.1 New lead from website WhatsApp button

1. Customer clicks a WhatsApp button on the website.
2. Customer opens a conversation with the bot number.
3. System receives the inbound message through the messaging provider.
4. Bot checks whether the phone number exists in the CRM.
5. If not found, bot starts an intake flow.
6. Bot asks a series of questions to qualify the customer and collect required details.
7. If the customer wants a fast-track process, bot requests document upload.
8. Bot triggers signature/document workflow.
9. CRM receives the new lead, collected fields, document statuses, and conversation transcript or summary.
10. Team can monitor the thread and step in if needed.

### 3.2 Existing customer contacts the business

1. Customer sends a message from a number already known to the business.
2. System checks CRM and recognizes an existing record.
3. Based on routing rules, conversation is either:
   - redirected to the CRM communication workflow on the existing customer number, or
   - surfaced to the team with minimal bot interaction
4. Team continues the conversation in the CRM using the number the customer already recognizes.

### 3.3 Customer uploads documents and signs forms

1. Bot identifies that documents are needed.
2. Bot sends secure upload instructions or links.
3. Customer uploads required files.
4. Signature process is initiated digitally or tracked manually if physical signature is required.
5. External signing/document system posts status changes back to the orchestration layer.
6. CRM is updated when:
   - documents are requested
   - documents are uploaded
   - signature is pending
   - signature is completed
   - onboarding packet is complete

## 4. Product Scope

### In scope

- inbound WhatsApp messaging
- bot-driven intake for unknown numbers
- CRM lookup by phone number
- lead creation and CRM field updates
- structured question flows
- document request and upload workflow
- signature status tracking
- team monitoring of conversations through CRM
- daily conversation summary generation for CRM
- event-based synchronization between messaging platform and CRM

### Out of scope for initial release

- advanced AI sales coaching
- multilingual localization unless required later
- outbound marketing blasts
- complex campaign automation
- voice calls
- custom mobile app

## 5. Operating Model: Two WhatsApp Numbers

The business uses two distinct WhatsApp numbers:

- **Bot Number**
  - connected to the official WhatsApp Business API
  - used for new lead intake and automation
  - website CTA points here
  - optimized for templates, structured flows, and system-triggered messaging

- **CRM Number**
  - used for direct communication with existing customers
  - preserves customer familiarity and continuity
  - mainly human-operated through CRM workflows

### Routing Principle

- unknown number -> bot flow
- known customer with active relationship -> CRM workflow
- ambiguous record or duplicate match -> human review queue

This split reduces confusion for existing customers while allowing automation to scale initial handling for new leads.

## 6. Functional Requirements

### 6.1 Identity and CRM Matching

The system must:

- normalize incoming phone numbers to E.164
- search CRM contacts/leads by normalized phone number
- classify sender as:
  - new lead
  - existing lead
  - existing customer
  - duplicate/ambiguous
- create a new CRM lead when no match exists
- store WhatsApp identifiers and consent metadata where applicable

### 6.2 Bot Conversation Flow

The bot must:

- greet unknown contacts
- explain its role clearly
- collect required qualification fields
- support branching logic based on answers
- recognize handoff triggers
- detect when the customer wants a quick process
- move the customer into document collection when appropriate
- stop or reduce automation when a human agent takes over

Example intake fields:

- full name
- service type / inquiry type
- location
- urgency
- existing business status
- required onboarding details

### 6.3 Human Handoff

The system must allow:

- team visibility into live threads
- manual takeover from bot to human
- internal notes or CRM-side annotations
- reassignment to the correct team member
- status flags such as `bot_active`, `waiting_for_customer`, `human_review`, and `completed`

### 6.4 Document Collection

The system must:

- request documents contextually
- send a secure upload path or approved message flow
- validate receipt of uploaded assets
- link uploaded files to the correct CRM record
- track missing vs completed document checklist items

### 6.5 Signature Workflow

The system must:

- initiate digital signature when available
- support manual status updates for physical signature scenarios
- update CRM when signature request is sent
- update CRM when signature is complete
- expose document/signature state inside the customer timeline

### 6.6 Daily Summaries

The system should generate once-daily summaries per active conversation and send them to the CRM, including:

- latest customer intent
- current onboarding stage
- missing items
- unresolved questions
- recommended next action

## 7. Non-Functional Requirements

- high delivery reliability for inbound and approved outbound messages
- auditability of every inbound/outbound event
- idempotent CRM updates to avoid duplicate records or repeated field writes
- low-latency routing for new inbound messages
- secure handling of customer documents and PII
- observability with logs, metrics, and alerting
- graceful degradation when CRM or external providers are unavailable
- support for operator review of failed events

## 8. Channel and Platform Constraints

### 8.1 Official WhatsApp Business Platform

The official API should be the primary production path for the bot number because it offers lower compliance risk and stable infrastructure through approved providers such as Twilio.

Constraints to design around:

- the 24-hour customer service window applies
- outbound messages outside that window require approved templates
- certain message types, wording, and automation patterns are restricted
- account quality and spam signals must be monitored
- opt-in and messaging relevance matter for template approval and account health

### 8.2 Unofficial WhatsApp Methods

Unofficial APIs may offer more flexibility but introduce major risks:

- account blocking or rate limitation
- unstable behavior
- compliance exposure
- operational fragility

Recommendation:

- use official API for production customer-facing automation
- treat unofficial approaches, if used at all, as temporary experiments and isolate them from core production flows

## 9. Proposed System Architecture

### 9.1 Logical Components

1. **Messaging Provider Layer**
   - Twilio or equivalent provider connected to WhatsApp Business API
   - receives inbound webhooks
   - sends outbound messages and templates

2. **Conversation Orchestrator**
   - central application service
   - owns routing, flow state, rules, timing windows, and human handoff logic

3. **CRM Integration Service**
   - reads and writes CRM records
   - performs lookup by phone
   - updates lead/customer fields and interaction timeline

4. **Conversation State Store**
   - stores message history, state machine position, flags, and summary metadata

5. **Document Service**
   - manages upload links, file receipt events, and file metadata mapping

6. **Signature Integration**
   - listens for signature request/completion events from digital signing tools

7. **Summary Service**
   - produces daily summaries for CRM

8. **Operations Dashboard / CRM View**
   - gives team members visibility into conversations, statuses, and takeover controls

### 9.2 Suggested Integration Pattern

- webhook-driven inbound ingestion
- event bus or queue for internal asynchronous processing
- REST or webhook-based CRM synchronization
- persistent conversation state in a relational database
- object storage for document metadata references if files are stored externally

## 10. High-Level Message Flow

### Inbound lead flow

1. WhatsApp message arrives at provider webhook.
2. Inbound event is validated and persisted.
3. Number is normalized.
4. CRM lookup is executed.
5. Orchestrator decides route:
   - new lead flow
   - existing customer route
   - human review
6. Bot sends next message or creates task for human.
7. All actions are logged and synchronized to CRM.

### Document completion flow

1. Bot requests documents.
2. Customer uploads required files.
3. Document service emits `documents_received`.
4. CRM integration updates relevant fields and checklist state.
5. If signature required, signature flow begins.
6. Signature provider emits `signature_completed`.
7. CRM is updated and conversation moves to next status.

## 11. CRM Data Contract

The CRM should support or map the following entities and fields.

### Lead / Customer

- `crm_record_id`
- `phone_e164`
- `whatsapp_number_type` (`bot`, `crm`)
- `record_type` (`lead`, `customer`)
- `first_contact_at`
- `last_contact_at`
- `lead_source`
- `current_stage`
- `owner_user_id`
- `bot_eligible`
- `human_owner`

### Conversation

- `conversation_id`
- `crm_record_id`
- `channel`
- `status`
- `last_inbound_at`
- `last_outbound_at`
- `within_24h_window`
- `bot_state`
- `summary_last_sent_at`
- `handoff_reason`

### Intake Data

- `full_name`
- `service_type`
- `location`
- `urgency`
- `qualification_answers`
- `document_status`
- `signature_status`
- `missing_requirements`

### Events

- `message_received`
- `message_sent`
- `lead_created`
- `bot_flow_started`
- `human_takeover`
- `documents_requested`
- `documents_received`
- `signature_requested`
- `signature_completed`
- `summary_sent_to_crm`

## 12. State Model

Suggested conversation states:

- `new_inbound`
- `crm_match_pending`
- `new_lead_intake`
- `awaiting_customer_reply`
- `document_collection`
- `signature_pending`
- `human_review`
- `human_active`
- `completed`
- `closed_no_response`

Suggested transition triggers:

- inbound customer reply
- CRM match result
- timeout / 24-hour window expiry
- document upload event
- signature event
- manual agent takeover
- workflow completion

## 13. Automation Rules

### Rule Set A: Contact classification

- if exact CRM customer match exists -> route to CRM workflow
- if exact lead match exists -> continue based on prior stage
- if no match exists -> create new lead and start intake
- if multiple matches exist -> flag for human review

### Rule Set B: 24-hour messaging window

- if customer replied within last 24 hours -> free-form reply allowed
- if outside 24 hours -> only approved template or wait for customer re-engagement
- if follow-up is required outside the window -> use a template designed for allowed reactivation use cases

### Rule Set C: Bot takeover/handoff

- if customer asks complex or sensitive questions -> escalate to human
- if customer shows frustration -> escalate to human
- if bot confidence/state is unclear -> escalate to human
- if high-value lead -> notify owner and optionally hand off immediately

## 14. Security and Compliance

The system will process personal data and customer documents. It should therefore include:

- secure webhook verification
- encrypted data at rest where supported
- controlled access to documents and conversation history
- least-privilege credentials for CRM and messaging providers
- audit logging for data changes
- retention and deletion policies aligned with business/legal requirements
- explicit handling of customer consent and messaging permissions

## 15. Reliability and Observability

Required operational capabilities:

- retry logic with backoff for CRM/provider failures
- dead-letter handling for failed events
- correlation IDs across provider, orchestrator, and CRM events
- dashboards for:
  - inbound volume
  - bot completion rate
  - handoff rate
  - document completion rate
  - template send success
  - provider/API failure rate
- alerts for webhook failures, CRM sync backlog, and signature callback failures

## 16. Recommended MVP

The fastest buildable MVP should include:

- official WhatsApp API via Twilio
- inbound webhook ingestion
- CRM phone lookup
- new lead creation
- basic intake flow for unknown numbers
- existing customer routing
- simple document request flow
- CRM field updates for document and signature status
- manual human takeover
- once-daily conversation summary to CRM

This MVP is enough to support real customer testing within a short timeline while leaving room for richer automation later.

## 17. Phased Delivery Plan

### Phase 1: Core messaging and routing

- connect WhatsApp Business API
- configure provider webhooks
- implement phone normalization and CRM lookup
- create new-lead vs existing-customer routing
- persist message history and conversation state

### Phase 2: Intake automation

- implement structured bot flows
- collect qualification answers
- create/update CRM records from answers
- add human takeover controls

### Phase 3: Documents and signature sync

- integrate document request/upload flow
- connect signature provider callbacks
- update CRM statuses automatically

### Phase 4: Summaries and optimization

- generate daily summaries
- improve analytics and routing rules
- tune templates and reactivation logic

## 18. Open Decisions

These items need confirmation before build begins:

- Which CRM platform is the source of truth?
- Will the CRM number remain on a separate provider/channel stack?
- Which document upload system will be used?
- Which e-signature provider will be used?
- Which exact intake questions are mandatory?
- What is the required language set?
- Who owns manual review queues?
- What template messages will be submitted for WhatsApp approval?

## 19. Acceptance Criteria for Initial Go-Live

- New inbound numbers are correctly identified as unknown and create CRM leads.
- Existing customers are recognized and routed without entering the wrong bot flow.
- Bot can collect required intake fields and store them in the CRM.
- Bot can request documents and reflect receipt state in the CRM.
- Signature completion updates the CRM reliably.
- Team can monitor conversations and take over manually.
- System respects the 24-hour WhatsApp window.
- Failures are logged and recoverable.

## 20. Suggested Next Build Artifacts

After approval of this product description, the next deliverables should be:

1. detailed event schema
2. CRM field mapping document
3. bot conversation scripts and fallback prompts
4. system architecture diagram
5. API contract for CRM integration
6. database schema for conversation state
7. delivery checklist for WhatsApp template approval

## 21. Summary

This product is a hybrid automation and human-support system for WhatsApp-based lead intake and onboarding. The technical design should prioritize official API compliance, CRM synchronization, reliable state management, document/signature tracking, and a clean split between bot handling for new leads and CRM handling for known customers. If implemented in phased form, the team can launch a practical MVP quickly and expand into richer automation after the core routing and synchronization flows are stable.
