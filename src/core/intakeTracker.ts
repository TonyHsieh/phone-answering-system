import { validatePhoneNumber } from './contactValidation.js';

export type IntakeField =
  | 'serviceRequested'
  | 'streetAddress'
  | 'cityState'
  | 'zipCode'
  | 'customerName'
  | 'phoneNumber';

export interface EstimateIntakeState {
  serviceRequested: string | null;
  streetAddress: string | null;
  cityState: string | null;
  zipCode: string | null;
  customerName: string | null;
  phoneNumber: string | null;
}

const SERVICE_KEYWORDS_REGEX =
  /\b(lawn\s+mowing|mow(?:ing)?|edg(?:e|ing)|weed\s*trim(?:ming)?|aerat(?:e|ion)|overseed(?:ing)?|sod(?:\s+install(?:ation)?)?|sprinkler(?:\s+repair)?s?|irrigat(?:e|ion)|mulch(?:\s+delivery)?|yard\s*clean\s*up|leaf\s*removal|cleanup|bush(?:es)?|hedge(?:s)?|trim(?:ming)?|landscap(?:e|ing)|lawn\s+care|fertiliz(?:e|ation))\b/i;

const ESTIMATE_INTENT_REGEX = /\b(estimate|quote|pricing|how\s+much)\b/i;

const US_STATE_ABBREVS =
  'AL|AK|AZ|AR|CA|CO|CT|DE|FL|GA|HI|ID|IL|IN|IA|KS|KY|LA|ME|MD|MA|MI|MN|MS|MO|MT|NE|NV|NH|NJ|NM|NY|NC|ND|OH|OK|OR|PA|RI|SC|SD|TN|TX|UT|VT|VA|WA|WV|WI|WY|DC';

const US_STATE_NAMES =
  'Alabama|Alaska|Arizona|Arkansas|California|Colorado|Connecticut|Delaware|Florida|Georgia|Hawaii|Idaho|Illinois|Indiana|Iowa|Kansas|Kentucky|Louisiana|Maine|Maryland|Massachusetts|Michigan|Minnesota|Mississippi|Missouri|Montana|Nebraska|Nevada|New Hampshire|New Jersey|New Mexico|New York|North Carolina|North Dakota|Ohio|Oklahoma|Oregon|Pennsylvania|Rhode Island|South Carolina|South Dakota|Tennessee|Texas|Utah|Vermont|Virginia|Washington|West Virginia|Wisconsin|Wyoming|District of Columbia';

const STREET_SUFFIXES =
  '(?:Street|St|Avenue|Ave|Road|Rd|Boulevard|Blvd|Drive|Dr|Lane|Ln|Court|Ct|Circle|Cir|Way|Place|Pl|Parkway|Pkwy|Terrace|Ter|Trail|Trl|Loop|Plaza|Plz|Alley|Highway|Hwy|Path|Pass|Crossing|Xing|Ridge|View|Run|Commons|Point|Pt)';

const NON_STREET_UNITS =
  /^(?:sq\.?|square|feet|ft|acres?|yards?|yd|heads?|zones?|hours?|hrs?|minutes?|mins?|dollars?|bucks|percent|%|days?|weeks?|months?|years?|bushes|hedges|trees|sprinklers?)\b/i;

const SPOKEN_DIGITS: Record<string, string> = {
  zero: '0', oh: '0', o: '0', one: '1', two: '2', three: '3',
  four: '4', five: '5', six: '6', seven: '7', eight: '8', nine: '9'
};

const FIELD_PROMPTS: Record<IntakeField, string> = {
  serviceRequested: 'the specific lawn or yard service they need an estimate for',
  streetAddress: 'the street number and street name for the service address',
  cityState: 'the city and state for the service address',
  zipCode: 'the 5-digit zip code for the service address',
  customerName: 'their full name',
  phoneNumber: 'a valid 10-digit phone number to send the estimate'
};

function convertSpokenDigitRun(text: string): string | null {
  const tokens = text.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter(Boolean);
  let run = '';
  for (const tok of tokens) {
    if (SPOKEN_DIGITS[tok] !== undefined) {
      run += SPOKEN_DIGITS[tok];
      if (run.length === 5) return run;
    } else if (/^\d$/.test(tok)) {
      run += tok;
      if (run.length === 5) return run;
    } else {
      run = '';
    }
  }
  return null;
}

/**
 * Deterministic Estimate Intake Tracker:
 * Tracks all 6 required estimate fields across caller turns so the voice
 * pipeline never wraps up or hangs up with missing service or address details.
 */
export class EstimateIntakeTracker {
  private estimateIntentSeen = false;
  private state: EstimateIntakeState = {
    serviceRequested: null,
    streetAddress: null,
    cityState: null,
    zipCode: null,
    customerName: null,
    phoneNumber: null
  };

  public updateFromTurn(callerUtterance: string, lastAssistantUtterance = ''): void {
    const trimmed = callerUtterance.trim();
    if (!trimmed) return;

    if (ESTIMATE_INTENT_REGEX.test(trimmed)) {
      this.estimateIntentSeen = true;
    }

    // 1. Requested Service
    if (!this.state.serviceRequested) {
      const svcMatch = trimmed.match(SERVICE_KEYWORDS_REGEX);
      if (svcMatch) {
        this.state.serviceRequested = svcMatch[0].trim();
        this.estimateIntentSeen = true;
      }
    }

    // 2. Valid 10-digit Phone Number (via single-source-of-truth validator)
    const phoneClusters = trimmed.match(/(?:\+?\d[\d\s().-]{8,}\d)/g) || [];
    for (const cluster of phoneClusters) {
      const check = validatePhoneNumber(cluster);
      if (check.valid && check.e164) {
        this.state.phoneNumber = check.e164;
        break;
      }
    }

    // 3. 5-Digit Zip Code (ignoring phone numbers, currency, and square footage)
    const withoutPhone = this.state.phoneNumber
      ? trimmed.replace(/(?:\+?\d[\d\s().-]{8,}\d)/g, ' ')
      : trimmed;
    const withoutCurrencyOrSize = withoutPhone
      .replace(/\$\d[\d,.]*/g, ' ')
      .replace(/\b\d{1,5}\s*(?:sq\.?\s*ft|square\s*feet|acres?|yards?)\b/gi, ' ');
    const zipMatch = withoutCurrencyOrSize.match(/(?:^|[\s,])(\d{5})(?:-\d{4})?(?=$|[\s,.!?])/);
    if (zipMatch) {
      this.state.zipCode = zipMatch[1];
    } else if (!this.state.zipCode && /\bzip\b/i.test(`${lastAssistantUtterance} ${trimmed}`)) {
      const spokenZip = convertSpokenDigitRun(trimmed);
      if (spokenZip) this.state.zipCode = spokenZip;
    }

    // 4. Street Address (Street Number + Street Name)
    const askedForAddress = /\b(street|address)\b/i.test(lastAssistantUtterance);
    const streetWithSuffix = withoutPhone.match(
      new RegExp(`\\b(\\d{1,6}\\s+(?:[NSEW]\\.?\\s+)?[A-Za-z0-9'.-]+(?:\\s+[A-Za-z0-9'.-]+){0,3}\\s+${STREET_SUFFIXES})\\b\\.?`, 'i')
    );
    if (streetWithSuffix) {
      this.state.streetAddress = streetWithSuffix[1].trim();
    } else if (!this.state.streetAddress && (askedForAddress || /\b(address is|live at|located at|property is at)\b/i.test(trimmed))) {
      const genericStreet = withoutPhone.match(
        /\b(\d{1,6}\s+[A-Za-z][A-Za-z'.-]*(?:\s+[A-Za-z][A-Za-z'.-]*){0,3})\b/
      );
      if (genericStreet) {
        const afterNumber = genericStreet[1].replace(/^\d+\s+/, '');
        if (!NON_STREET_UNITS.test(afterNumber)) {
          this.state.streetAddress = genericStreet[1].trim();
        }
      }
    }

    // 5. City & State
    const cityStateFullRegex = new RegExp(
      `\\b([A-Za-z][A-Za-z'.-]*(?:\\s+[A-Za-z][A-Za-z'.-]*){0,2}),?\\s+(${US_STATE_NAMES})\\b`,
      'i'
    );
    const cityStateAbbrevRegex = new RegExp(
      `\\b([A-Za-z][A-Za-z'.-]*(?:\\s+[A-Za-z][A-Za-z'.-]*){0,2}),?\\s+(${US_STATE_ABBREVS})\\b`
    );
    const cityCandidateText = this.state.streetAddress
      ? withoutPhone.replace(this.state.streetAddress, ' ')
      : withoutPhone;
    const csMatch = cityCandidateText.match(cityStateFullRegex) || cityCandidateText.match(cityStateAbbrevRegex);
    if (csMatch) {
      const rawCity = csMatch[1].replace(/^(?:in|at|from|near|city\s+of)\s+/i, '').trim();
      if (rawCity && !/^(?:i|my|the|is|it|and|or|to|for|we|you|a|an)$/i.test(rawCity)) {
        this.state.cityState = `${rawCity}, ${csMatch[2]}`;
      }
    }

    // 6. Caller Name
    const explicitName = trimmed.match(
      /\b(?:my name is|this is|i'm|i am|it's|call me)\s+([A-Z][a-zA-Z'-]+(?:\s+[A-Z][a-zA-Z'-]+)?)/i
    );
    if (explicitName) {
      const candidate = explicitName[1].trim();
      if (!/^(?:calling|in|at|looking|needing|interested|here|ready|sorry|okay|ok|good|fine|a|the)$/i.test(candidate.split(/\s+/)[0])) {
        this.state.customerName = candidate;
      }
    } else if (!this.state.customerName && /\bname\b/i.test(lastAssistantUtterance)) {
      const cleaned = withoutPhone.replace(/[^A-Za-z\s'-]/g, ' ').trim();
      const words = cleaned.split(/\s+/).filter(Boolean);
      if (words.length >= 1 && words.length <= 4 && !SERVICE_KEYWORDS_REGEX.test(cleaned)) {
        this.state.customerName = words.slice(0, 2).join(' ');
      }
    }
  }

  public isEstimateActive(): boolean {
    return this.estimateIntentSeen || Boolean(this.state.serviceRequested);
  }

  public getMissingFields(): IntakeField[] {
    const order: IntakeField[] = [
      'serviceRequested',
      'streetAddress',
      'cityState',
      'zipCode',
      'customerName',
      'phoneNumber'
    ];
    return order.filter((field) => !this.state[field]);
  }

  public isComplete(): boolean {
    return this.getMissingFields().length === 0;
  }

  public getSnapshot(): EstimateIntakeState {
    return { ...this.state };
  }

  public formatFullAddress(): string | null {
    const parts = [this.state.streetAddress, this.state.cityState, this.state.zipCode].filter(Boolean);
    return parts.length > 0 ? parts.join(', ') : null;
  }

  /**
   * Builds a deterministic system-prompt directive when an estimate intake is active
   * and one or more required fields are still missing.
   */
  public buildPromptDirective(): string | null {
    if (!this.isEstimateActive()) return null;

    const missing = this.getMissingFields();
    if (missing.length === 0) {
      return 'ESTIMATE INTAKE COMPLETE: You have the requested service, full service address (street, city/state, zip), caller name, and valid 10-digit phone number. Confirm you will send the estimate for owner review and end with "Have a great day!"';
    }

    const collected: string[] = [];
    if (this.state.serviceRequested) collected.push(`service (${this.state.serviceRequested})`);
    if (this.state.streetAddress) collected.push(`street (${this.state.streetAddress})`);
    if (this.state.cityState) collected.push(`city/state (${this.state.cityState})`);
    if (this.state.zipCode) collected.push(`zip (${this.state.zipCode})`);
    if (this.state.customerName) collected.push(`name (${this.state.customerName})`);
    if (this.state.phoneNumber) collected.push(`phone (${this.state.phoneNumber})`);

    const nextField = missing[0];
    return `ESTIMATE INTAKE CHECKLIST: Collected so far: ${collected.join(', ')}. STILL MISSING: ${missing.join(', ')}. DO NOT wrap up or say goodbye until ALL required fields are collected. Ask ONLY for ${FIELD_PROMPTS[nextField]} in one short sentence.`;
  }
}
