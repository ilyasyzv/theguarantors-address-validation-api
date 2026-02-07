import { NormalizationService } from './normalization.service';

describe('NormalizationService', () => {
  const service = new NormalizationService();

  it('should trim and collapse whitespace', () => {
    expect(service.normalize('   123   Main   St   ')).toBe('123 Main St');
  });

  it('should normalize commas and repeated punctuation', () => {
    expect(service.normalize('123 Main St,,   New York,, ny 10001')).toBe(
      '123 Main St, New York, NY 10001',
    );
  });

  it('should uppercase trailing 2-letter state', () => {
    expect(service.normalize('123 Main St, New York, ny 10001')).toBe('123 Main St, New York, NY 10001');
  });
});
