/**
 * Structured Service Catalog & Size-of-Effort Pricing Reference
 * =============================================================
 * Single source of truth for offered services and typical effort tiers.
 * Descriptions feed the live voice prompt; effort tiers feed post-call
 * quote extraction only (never exposing internal markup formulas to callers).
 */

export interface ServiceEffortTier {
  label: string;
  scopeHint: string;
  typicalHours: number;
  typicalMaterials: number;
  typicalPriceRange: string;
}

export interface ServiceCatalogItem {
  id: string;
  name: string;
  description: string;
  tiers: ServiceEffortTier[];
}

export const DEFAULT_SERVICE_CATALOG: ServiceCatalogItem[] = [
  {
    id: 'lawn-mowing',
    name: 'Lawn mowing, edging, and weed trimming',
    description: 'Lawn mowing, edging, and weed trimming',
    tiers: [
      { label: 'Small', scopeHint: '<3,000 sq ft', typicalHours: 0.75, typicalMaterials: 0, typicalPriceRange: '$55-$85' },
      { label: 'Medium', scopeHint: '3,000-6,000 sq ft', typicalHours: 1.25, typicalMaterials: 0, typicalPriceRange: '$85-$130' },
      { label: 'Large', scopeHint: '>6,000 sq ft', typicalHours: 2.0, typicalMaterials: 0, typicalPriceRange: '$130-$210' }
    ]
  },
  {
    id: 'aeration-overseeding',
    name: 'Lawn aeration and overseeding',
    description: 'Lawn aeration and overseeding',
    tiers: [
      { label: 'Small', scopeHint: '<3,000 sq ft', typicalHours: 1.5, typicalMaterials: 45, typicalPriceRange: '$180-$250' },
      { label: 'Medium', scopeHint: '3,000-6,000 sq ft', typicalHours: 2.5, typicalMaterials: 90, typicalPriceRange: '$280-$390' },
      { label: 'Large', scopeHint: '>6,000 sq ft', typicalHours: 4.0, typicalMaterials: 150, typicalPriceRange: '$420-$620' }
    ]
  },
  {
    id: 'sod-installation',
    name: 'Sod delivery and professional installation',
    description: 'Sod delivery and professional installation',
    tiers: [
      { label: 'Small', scopeHint: '<500 sq ft', typicalHours: 3.0, typicalMaterials: 350, typicalPriceRange: '$650-$950' },
      { label: 'Medium', scopeHint: '500-1,500 sq ft', typicalHours: 6.0, typicalMaterials: 900, typicalPriceRange: '$1,500-$2,400' },
      { label: 'Large', scopeHint: '>1,500 sq ft', typicalHours: 10.0, typicalMaterials: 1800, typicalPriceRange: '$2,800-$4,800' }
    ]
  },
  {
    id: 'sprinkler-irrigation',
    name: 'Sprinkler and irrigation repairs, head replacement, and seasonal tune-ups',
    description: 'Sprinkler and irrigation repairs, head replacement, and seasonal tune-ups',
    tiers: [
      { label: '1-2 heads', scopeHint: 'Replace or adjust 1-2 sprinkler heads', typicalHours: 1.0, typicalMaterials: 30, typicalPriceRange: '$125-$195' },
      { label: '3-5 heads', scopeHint: 'Replace or adjust 3-5 sprinkler heads', typicalHours: 2.0, typicalMaterials: 75, typicalPriceRange: '$240-$360' },
      { label: 'Zone valve or full tune-up', scopeHint: 'Zone valve repair or full seasonal tune-up', typicalHours: 3.0, typicalMaterials: 120, typicalPriceRange: '$350-$550' }
    ]
  },
  {
    id: 'mulch-spreading',
    name: 'Mulch delivery and garden bed spreading',
    description: 'Mulch delivery and garden bed spreading',
    tiers: [
      { label: 'Small', scopeHint: '2-3 cu yd', typicalHours: 2.0, typicalMaterials: 140, typicalPriceRange: '$320-$450' },
      { label: 'Medium', scopeHint: '4-6 cu yd', typicalHours: 3.5, typicalMaterials: 270, typicalPriceRange: '$580-$790' },
      { label: 'Large', scopeHint: '7+ cu yd', typicalHours: 5.5, typicalMaterials: 450, typicalPriceRange: '$900-$1,350' }
    ]
  },
  {
    id: 'yard-cleanup',
    name: 'Spring and fall yard cleanups and leaf removal',
    description: 'Spring and fall yard cleanups and leaf removal',
    tiers: [
      { label: 'Small', scopeHint: '<3,000 sq ft', typicalHours: 2.0, typicalMaterials: 20, typicalPriceRange: '$190-$280' },
      { label: 'Medium', scopeHint: '3,000-6,000 sq ft', typicalHours: 3.5, typicalMaterials: 35, typicalPriceRange: '$330-$480' },
      { label: 'Large', scopeHint: '>6,000 sq ft', typicalHours: 5.5, typicalMaterials: 60, typicalPriceRange: '$520-$780' }
    ]
  },
  {
    id: 'bush-hedge-trimming',
    name: 'Bush and hedge trimming',
    description: 'Bush and hedge trimming',
    tiers: [
      { label: 'Small', scopeHint: '1-5 bushes', typicalHours: 1.5, typicalMaterials: 15, typicalPriceRange: '$150-$230' },
      { label: 'Medium', scopeHint: '6-12 bushes', typicalHours: 2.5, typicalMaterials: 25, typicalPriceRange: '$250-$380' },
      { label: 'Large', scopeHint: '13+ or tall hedges', typicalHours: 4.5, typicalMaterials: 45, typicalPriceRange: '$450-$690' }
    ]
  }
];

export function getServiceDescriptions(catalog: ServiceCatalogItem[] = DEFAULT_SERVICE_CATALOG): string[] {
  return catalog.map((item) => item.description);
}

export function formatServicePricingReference(catalog: ServiceCatalogItem[] = DEFAULT_SERVICE_CATALOG): string {
  return catalog
    .map((item) => {
      const tierSummary = item.tiers
        .map(
          (t) =>
            `${t.label} (${t.scopeHint}): ~${t.typicalHours}h labor, ~$${t.typicalMaterials} materials, typical customer range ${t.typicalPriceRange}`
        )
        .join('; ');
      return `- ${item.name}: ${tierSummary}`;
    })
    .join('\n');
}
