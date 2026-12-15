---
name: twilio-a2p-10dlc
description: >-
  Guides Twilio US A2P 10DLC campaign registration, web/verbal opt-in compliance,
  Sole Proprietor vs. Standard brand phrasing, and Cloudflare bot-blocking fixes.
  Use when registering, troubleshooting, or updating a Twilio A2P 10DLC campaign,
  opt-in form, or legal compliance pages (/privacy, /terms).
---

# Twilio US A2P 10DLC Registration & Pre-Check Runbook

## 1. Opt-In Flow & Web Form Rules
- **Prefer an Online Form with an Unchecked, Optional Checkbox:** Add a public estimate/contact form with an `<input type="checkbox">` that is **unchecked by default** and **not `required`**. Place the full CTIA disclosure beside it (brand name, message types, frequency, "Message and data rates may apply", STOP/HELP, "consent is not a condition of service", and links to `/privacy` and `/terms`).
- **Strict 1,000-Char Message Flow Limit:** Keep Twilio's *"Describe the steps users take to sign up"* field under **1,000 characters**. Put only clean URLs (no `#` anchor fragments) in the separate *"Provide public URLs"* box.
- **No Unexplained Verbal Opt-In Mentions:** If you mention verbal phone opt-in anywhere in the Message Flow, you **must** include **who** asks, **when**, and the **exact verbatim script** inside that same 1,000-char field (otherwise omit verbal opt-in from the web-form flow).

## 2. Brand Type & Phrasing Alignment
- **Standard Brand (with EIN):** Use `CUSTOMER_CARE` (or `LOW_VOLUME_MIXED`) and standard business phrasing.
- **Sole Proprietor Brand (no EIN):** Twilio locks the use case to `SOLE_PROPRIETOR` and rejects multi-person/corporate wording (*"our service line"*, *"our voice coordinator"*, *"multiple homeowners"*).
  - Write Campaign Description and Message Flow in **first-person, single-owner** terms (*"I am an individual sole proprietor operating {Brand Name} (no employees). I send low-volume, 1-on-1 texts to individual clients..."*).
  - Keep **3 client-facing Sample Messages** only — omit internal team/owner alert samples.
- **Character-for-Character Brand Match:** Ensure `{Brand Name}`, `{Support Phone}`, `{Support Email}`, and `{Website URL}` match identically across Brand Registration, Campaign Description, Sample Messages, `/privacy`, and `/terms`.

## 3. Cloudflare & Scanner Accessibility Pre-Flight
- **Disable Cloudflare Bot Blocking During Vetting:** Cloudflare **Bot Fight Mode** and **Block AI Scrapers and Crawlers** allow residential IPs (`curl` returns `200`) but block Twilio's AWS/GCP compliance crawler, triggering *"We couldn't open your Terms & Conditions / Privacy Policy page"*.
  - Fix: **Cloudflare Dashboard → Security → Bots** → temporarily turn **OFF** Bot Fight Mode and AI Bot Blocking until the campaign is approved.
- **Verify Public `HTTP 200`:** Confirm `/`, `/privacy`, and `/terms` are publicly accessible without Basic Auth.
