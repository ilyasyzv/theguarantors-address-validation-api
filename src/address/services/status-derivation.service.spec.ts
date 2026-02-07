import { StatusDerivationService } from './status-derivation.service';

describe('StatusDerivationService', () => {
  const service = new StatusDerivationService();

  const baseInput = {
    normalizedInput: '123 Main St, New York, NY 10001',
    parsed: {
      street: 'Main St',
      number: '123',
      unit: null,
      city: 'NEW YORK',
      state: 'NY',
      zip: '10001',
    },
    parseWarnings: [] as string[],
  };

  it('returns valid when deliverable and unchanged', () => {
    const result = service.derive({
      ...baseInput,
      verificationResult: {
        deliverable: true,
        warnings: [],
        raw: {},
        provider: 'USPS',
        standardizedAddress: {
          street: 'Main St',
          number: '123',
          unit: null,
          city: 'NEW YORK',
          state: 'NY',
          zip: '10001',
          zip4: null,
        },
      },
    });

    expect(result.status).toBe('valid');
    expect(result.corrections).toEqual([]);
    expect(result.confidence).toBeCloseTo(0.98);
  });

  it('returns corrected when USPS applies meaningful changes', () => {
    const result = service.derive({
      ...baseInput,
      verificationResult: {
        deliverable: true,
        warnings: [],
        raw: {},
        provider: 'USPS',
        standardizedAddress: {
          street: 'MAIN STREET',
          number: '123',
          unit: 'APT 5',
          city: 'NEW YORK',
          state: 'NY',
          zip: '10001',
          zip4: '1234',
        },
      },
    });

    expect(result.status).toBe('corrected');
    expect(result.corrections).toContain('Standardized street');
    expect(result.corrections).toContain('Filled missing unit');
    expect(result.corrections).toContain('Added ZIP+4');
  });

  it('returns unverifiable when USPS cannot confirm deliverability', () => {
    const result = service.derive({
      ...baseInput,
      parseWarnings: ['ZIP code missing or unrecognized'],
      verificationResult: {
        deliverable: false,
        warnings: ['No candidate returned'],
        raw: {},
        provider: 'USPS',
        standardizedAddress: {
          street: null,
          number: null,
          unit: null,
          city: null,
          state: null,
          zip: null,
          zip4: null,
        },
      },
    });

    expect(result.status).toBe('unverifiable');
    expect(result.warnings).toContain('USPS could not confirm deliverability');
    expect(result.confidence).toBeCloseTo(0.25);
  });

  it('adds disclaimer when using Census provider for matched address', () => {
    const result = service.derive({
      ...baseInput,
      verificationResult: {
        deliverable: true,
        warnings: [],
        raw: {},
        provider: 'CENSUS',
        standardizedAddress: {
          street: 'Main St',
          number: '123',
          unit: null,
          city: 'NEW YORK',
          state: 'NY',
          zip: '10001',
          zip4: null,
        },
      },
    });

    expect(result.status).toBe('valid');
    expect(result.warnings).toContain('Census match is not USPS deliverability verification.');
  });
});
