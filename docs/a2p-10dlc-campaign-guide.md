# Twilio A2P 10DLC Campaign Approval & Compliance Guide

Use this guide when registering **Apex Home & Lawn Care** (or your registered business brand) for **US A2P 10DLC** in the Twilio Console (**Messaging → Regulatory Compliance → A2P 10DLC**). Every field below is crafted to satisfy CTIA guidelines and Twilio carrier vetting on the first submission.

> [!IMPORTANT]
> **Data Consistency Rule:** Replace `{Brand Name}`, `{Website URL}`, `{Support Email}`, and `{Support Phone}` consistently everywhere so your Brand registration, Website, Privacy Policy, Terms & Conditions, Campaign Description, and Sample Messages all match **character-for-character**. Never put real consumer names or personal phone numbers (PII) in registration fields.

---

## 1. Campaign Details & Description

### Campaign Use Case (`us_app_to_person_usecase`)
- **Recommended (Standard Brand):** `Customer Care` (transactional service estimates, appointment scheduling, and customer support — lowest cost and cleanest vetting for verbal opt-in).
- **If registered as Sole Proprietor Brand:** Select `Sole Proprietor`.
- **If combining multiple transactional types:** `Low Volume Mixed` (Customer Care + Account/Delivery Notifications).
- **Do NOT select `Marketing`** — verbal phone opt-in is not eligible for marketing campaigns.

### Campaign Description (`description`)
> Messages are sent by `{Brand Name}` to homeowners and property owners who call our service line and verbally opt in to receive transactional SMS updates. Messages include service estimate links, approved quote totals, available appointment scheduling windows, and appointment confirmations or reminders.

### Campaign Content Checkboxes
- **Messages will include embedded links (`has_embedded_links`):** Check **Yes** (for quote review / scheduling links using your own brand domain — never URL shorteners like bit.ly).
- **Messages will include phone numbers (`has_embedded_phone`):** Check **Yes** (support callback number in HELP/appointment messages).
- **Direct lending / loan arrangement:** **No**.
- **Age-gated content:** **No**.

---

## 2. Message Flow & Opt-In Proof (`message_flow`)

### Method: Verbal Consent (Inbound Service Call)
**Describe the steps users take to sign up:**
> Customers call `{Brand Name}` at `{Support Phone}` to request a lawn care or landscaping service estimate. After collecting their requested service, property address, name, and mobile number, our voice coordinator asks for explicit verbal consent to send transactional estimate and scheduling SMS messages using the script below. The customer explicitly confirms "yes" before any SMS is dispatched. Calls are logged for compliance verification, and an immediate enrollment confirmation SMS is sent containing brand identification, frequency disclosure, and HELP/STOP instructions.
>
> **Verbal Consent Script:**
> "May `{Brand Name}` send you text messages with your service estimate and appointment scheduling updates? Message frequency varies per service request, typically 1 to 4 messages per job. Message and data rates may apply. You can reply HELP for help or STOP to opt out at any time. Our Terms and Privacy Policy are available at `{Website URL}/terms` and `{Website URL}/privacy`. Do you agree to receive these texts—yes or no?"

**Public URLs for Opt-In Proof:**
- Terms & Conditions: `https://{Website URL}/terms`
- Privacy Policy: `https://{Website URL}/privacy`
- *(Tip: Both URLs must be publicly accessible without Basic Auth login so Twilio's automated compliance scanner and human reviewers can load them.)*

---

## 3. Sample Messages (`message_samples`)

Copy and paste these 4 samples (keep bracket placeholders—zero real PII):

### Sample Message #1 — Opt-In Confirmation
```text
Welcome to {Brand Name}! You are opted in to receive service estimate and scheduling texts. Msg frequency varies (1-4 msgs/job). Msg & data rates may apply. Reply HELP for help, STOP to opt out.
```

### Sample Message #2 — Service Estimate Ready (with Scheduling Windows)
```text
{Brand Name}: Hi [Name], your estimate for [Service] ($[Amount]) is ready. Upcoming openings: [Date/Time 1] or [Date/Time 2]. Reply to pick a time or call {Support Phone}. Msg & data rates may apply. Reply STOP to opt out.
```

### Sample Message #3 — Appointment Confirmation & Reminder
```text
{Brand Name}: Hi [Name], your [Service] appointment at [Address] is confirmed for [Date] at [Time]. Need to reschedule? Call {Support Phone}. Reply HELP for help or STOP to opt out.
```

### Sample Message #4 — Owner Internal Quote Review Alert *(if using same number)*
```text
{Brand Name} Quote Alert: New [Service] estimate ($[Amount]) pending review at https://{Website URL}/quotes/review?token=[Token]. Reply STOP to opt out.
```

---

## 4. Keywords & Automated Responses

Configure these under **Opt-In / Opt-Out / Help** (or Twilio Advanced Opt-Out):

| Category | Keywords | Automated Response Message |
| :--- | :--- | :--- |
| **Opt-In** | `START, YES, UNSTOP` | `Welcome to {Brand Name} Service Alerts! You will receive estimate and appointment updates (msg frequency varies, 1-4 msgs/job). Msg & data rates may apply. Reply HELP for help, STOP to cancel.` |
| **Opt-Out** | `STOP, UNSUBSCRIBE, END, QUIT, CANCEL` | `You have been unsubscribed from {Brand Name} Service Alerts. No further text messages will be sent. Reply START to re-subscribe or call {Support Phone} for assistance.` |
| **Help** | `HELP, INFO, SUPPORT` | `{Brand Name} Service Alerts: For support with your estimate or appointment, email {Support Email} or call {Support Phone}. Msg & data rates may apply. Msg frequency varies. Reply STOP to opt out.` |

---

## 5. Required Public Legal Pages (`/privacy` and `/terms`)

### Privacy Policy (`/privacy`) — Page Title MUST be "Privacy Policy"
Must include:
1. Brand name (`{Brand Name}`).
2. What data is collected (name, phone number, email, service address, requested service details) and how it is used (preparing estimates and scheduling lawn/landscaping services).
3. **Mandatory CTIA non-sharing clause (verbatim):**
   > *"We do not sell or share your SMS opt-in data or personal information with third parties or affiliates for marketing or promotional purposes."*

### Terms & Conditions (`/terms`)
Must include:
1. Program / Brand Name (`{Brand Name} Service Alerts`).
2. Program description (transactional service estimates, scheduling openings, and appointment confirmations).
3. Message frequency disclosure (`Message frequency varies per service request, typically 1 to 4 messages per job`).
4. `Message and data rates may apply.`
5. Customer support contact info (`{Support Email}` and `{Support Phone}`).
6. **Bold** opt-out & help instructions: **Reply STOP to opt out** and **Reply HELP for help**.
7. Link to the Privacy Policy (`https://{Website URL}/privacy`).
8. **Mandatory carrier liability disclaimer (verbatim):**
   > *"Carriers are not liable for any delayed or undelivered messages."*

---

## 6. Pre-Submission Consistency Checklist
- [ ] Brand Name matches identically across Twilio Brand, Campaign Description, Sample Messages, `/privacy`, and `/terms`.
- [ ] Zero real consumer names, addresses, or personal phone numbers in any registration field.
- [ ] Embedded links use your own registered brand domain (no third-party shorteners or redirects).
- [ ] `/privacy` and `/terms` return HTTP `200` publicly (not blocked by Basic Auth).
- [ ] Phone number (`+19252906881`) is attached to the Messaging Service linked to this Campaign once approved.
