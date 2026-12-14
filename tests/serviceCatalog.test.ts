import { describe, it, expect } from 'vitest';
import {
  DEFAULT_SERVICE_CATALOG,
  getServiceDescriptions,
  formatServicePricingReference
} from '../src/config/serviceCatalog.js';
import { DEFAULT_VOICE_RULES } from '../src/config/voiceRules.js';

describe('Service Catalog & Size-of-Effort Pricing', () => {
  it('defines all 7 core services with valid effort tiers', () => {
    expect(DEFAULT_SERVICE_CATALOG).toHaveLength(7);

    const ids = new Set<string>();
    for (const service of DEFAULT_SERVICE_CATALOG) {
      expect(service.id.trim().length).toBeGreaterThan(0);
      expect(ids.has(service.id)).toBe(false);
      ids.add(service.id);

      expect(service.name.trim().length).toBeGreaterThan(0);
      expect(service.description.trim().length).toBeGreaterThan(0);
      expect(service.tiers).toHaveLength(3);

      for (const tier of service.tiers) {
        expect(tier.label.trim().length).toBeGreaterThan(0);
        expect(tier.scopeHint.trim().length).toBeGreaterThan(0);
        expect(tier.typicalHours).toBeGreaterThan(0);
        expect(tier.typicalMaterials).toBeGreaterThanOrEqual(0);
        expect(tier.typicalPriceRange.trim().length).toBeGreaterThan(0);
        expect(tier.typicalPriceRange).toMatch(/\$/);
      }
    }
  });

  it('serves as the single source of truth for DEFAULT_VOICE_RULES.servicesOffered', () => {
    const descriptions = getServiceDescriptions();
    expect(descriptions).toHaveLength(7);
    expect(DEFAULT_VOICE_RULES.servicesOffered).toEqual(descriptions);
  });

  it('formats a compact pricing reference containing service names and tier price ranges', () => {
    const reference = formatServicePricingReference();
    for (const service of DEFAULT_SERVICE_CATALOG) {
      expect(reference).toContain(service.name);
      for (const tier of service.tiers) {
        expect(reference).toContain(tier.label);
        expect(reference).toContain(tier.typicalPriceRange);
      }
    }
  });
});
