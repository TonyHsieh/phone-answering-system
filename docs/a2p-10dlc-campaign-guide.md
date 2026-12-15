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
- **For Standard Brand (`CUSTOMER_CARE` / `LOW_VOLUME_MIXED`):**
  > Messages are sent by `{Brand Name}` to homeowners and property owners who opt in via the estimate request form on `https://{Website URL}` or when calling our service line. Messages include service estimate details, approved quote totals, available appointment scheduling windows, and appointment confirmations or reminders.
- **For Sole Proprietor Brand (`SOLE_PROPRIETOR`, no EIN):**
  > [!IMPORTANT]
  > Twilio's AI pre-check rejects multi-person/corporate wording (*"our service line"*, *"our voice coordinator"*, *"multiple homeowners"*) on `SOLE_PROPRIETOR` campaigns. Use first-person, single-owner phrasing and omit internal team alert Sample #4:
  >
  > I am an individual sole proprietor operating `{Brand Name}`. I send low-volume, 1-on-1 text messages directly to individual clients who request a lawn or yard care estimate from me via `https://{Website URL}` or by calling `{Support Phone}`. Messages share their personal service estimate, available appointment times, and appointment confirmations or reminders.

### Campaign Content Checkboxes
- **Messages will include embedded links (`has_embedded_links`):** Check **Yes** (for quote review / scheduling links using your own brand domain — never URL shorteners like bit.ly).
- **Messages will include phone numbers (`has_embedded_phone`):** Check **Yes** (support callback number in HELP/appointment messages).
- **Direct lending / loan arrangement:** **No**.
- **Age-gated content:** **No**.

---

## 2. Message Flow & Opt-In Proof (`message_flow`)

> [!IMPORTANT]
> Twilio's updated UI enforces a **1,000-character max** on *"Describe the steps users take to sign up"* and splits public URLs into a separate field. **Never mention verbal opt-in in passing without including who asks, when, and the exact script inside the same 1,000-char field.**

### Recommended Method: Online Form (Unchecked Optional Checkbox) + Verbal Call Script
**1. Sign-Up Type Dropdown:** Select **Online form / Website**.

**2. Describe the steps users take to sign up** *(strictly `< 1,000` chars; adjust to first-person `"I am a sole proprietor..."` if using a `SOLE_PROPRIETOR` brand)*:
> 1. Online Form (Primary): Clients visit `https://{Website URL}`, enter their contact and lawn service details, and check the optional, unchecked SMS consent box above "Request Estimate." The disclosure lists `{Brand Name}`, 1-on-1 estimate/scheduling texts, frequency (1-4 msgs/job), msg & data rates may apply, STOP/HELP, optional consent, and links to Privacy Policy and Terms.
> 2. Phone Call: After collecting estimate details on `{Support Phone}`, we/I ask using this exact script before sending any text: "May `{Brand Name}` text you your service estimate and appointment updates? Msg frequency varies (1-4 msgs/job). Msg & data rates may apply. Reply HELP for help or STOP to opt out. Terms and Privacy Policy are at `{Website URL}/terms` and `{Website URL}/privacy`. Do you agree—yes or no?" SMS is only sent after an explicit "yes."

**3. Public URLs for Opt-In Proof** *(use clean URLs without `#` anchor fragments)*:
- Sign-up Form: `https://{Website URL}`
- Terms & Conditions: `https://{Website URL}/terms`
- Privacy Policy: `https://{Website URL}/privacy`
- *(Tip: All URLs must be publicly accessible without Basic Auth login.)*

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
- [ ] **Cloudflare Bot Fight Mode / AI Crawl Control:** Temporarily turned **OFF** under **Cloudflare Dashboard → Security → Bots** during A2P vetting (otherwise Cloudflare blocks Twilio's AWS/GCP compliance crawler even when `curl` from a residential IP returns `200`).
- [ ] Phone number (`+19252906881`) is attached to the Messaging Service linked to this Campaign once approved.
