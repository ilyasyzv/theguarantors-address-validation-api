import { ParsingService } from './parsing.service';

describe('ParsingService', () => {
  const service = new ParsingService();

  it('should parse unit, state and ZIP from well-formed input', () => {
    const result = service.parse('123 Main St Apt 5, New York, NY 10001-1234');

    expect(result.parsed.number).toBe('123');
    expect(result.parsed.street).toContain('Main St');
    expect(result.parsed.unit).toBe('UNIT 5');
    expect(result.parsed.city).toBe('NEW YORK');
    expect(result.parsed.state).toBe('NY');
    expect(result.parsed.zip).toBe('10001');
  });

  it('should mark partial addresses as ambiguous', () => {
    const result = service.parse('Main St, NY');

    expect(result.parsed.number).toBeNull();
    expect(result.warnings).toContain('Address line appears partial or ambiguous');
    expect(result.warnings).toContain('ZIP code missing or unrecognized');
  });

  it('should parse hash unit marker', () => {
    const result = service.parse('500 Broad St #12, Seattle, WA 98109');

    expect(result.parsed.unit).toBe('UNIT 12');
    expect(result.parsed.state).toBe('WA');
    expect(result.parsed.zip).toBe('98109');
  });

  it('should handle empty input after normalization', () => {
    const result = service.parse(' , , ');

    expect(result.parsed).toEqual({
      street: null,
      number: null,
      unit: null,
      city: null,
      state: null,
      zip: null,
    });
    expect(result.warnings).toEqual(['Address appears empty after normalization']);
  });

  it('should flag missing city and state for single-line input', () => {
    const result = service.parse('123 Main Street');

    expect(result.parsed.street).toBe('Main Street');
    expect(result.parsed.number).toBe('123');
    expect(result.parsed.city).toBeNull();
    expect(result.parsed.state).toBeNull();
    expect(result.warnings).toContain('City/state could not be confidently parsed');
  });

  it('should infer city from second segment for two-part street/city input', () => {
    const result = service.parse('350 5th Ave, New York');

    expect(result.parsed.number).toBe('350');
    expect(result.parsed.street).toBe('5th Ave');
    expect(result.parsed.city).toBe('NEW YORK');
    expect(result.parsed.state).toBeNull();
    expect(result.parsed.zip).toBeNull();
    expect(result.warnings).toContain('ZIP code missing or unrecognized');
  });

  it('should not treat state/zip segment as city when only two segments are present', () => {
    const result = service.parse('123 Main St, NY 10001');

    expect(result.parsed.number).toBe('123');
    expect(result.parsed.street).toBe('Main St');
    expect(result.parsed.city).toBeNull();
    expect(result.parsed.state).toBe('NY');
    expect(result.parsed.zip).toBe('10001');
  });
});
