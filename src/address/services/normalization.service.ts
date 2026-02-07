import { Injectable } from '@nestjs/common';

const US_STATE_CODES = new Set([
  'AL',
  'AK',
  'AZ',
  'AR',
  'CA',
  'CO',
  'CT',
  'DE',
  'FL',
  'GA',
  'HI',
  'ID',
  'IL',
  'IN',
  'IA',
  'KS',
  'KY',
  'LA',
  'ME',
  'MD',
  'MA',
  'MI',
  'MN',
  'MS',
  'MO',
  'MT',
  'NE',
  'NV',
  'NH',
  'NJ',
  'NM',
  'NY',
  'NC',
  'ND',
  'OH',
  'OK',
  'OR',
  'PA',
  'RI',
  'SC',
  'SD',
  'TN',
  'TX',
  'UT',
  'VT',
  'VA',
  'WA',
  'WV',
  'WI',
  'WY',
  'DC',
]);

@Injectable()
export class NormalizationService {
  public normalize(input: string): string {
    const trimmed = input.trim();
    const collapsedWhitespace = trimmed.replace(/\s+/g, ' ');

    const normalizedCommas = collapsedWhitespace
      .replace(/\s*,\s*/g, ', ')
      .replace(/(?:,\s*){2,}/g, ', ')
      .replace(/\s+([,.;])/g, '$1')
      .replace(/([.;]){2,}/g, '$1')
      .replace(/\s{2,}/g, ' ');

    return this.uppercaseTrailingState(normalizedCommas).trim();
  }

  private uppercaseTrailingState(address: string): string {
    return address.replace(
      /\b([A-Za-z]{2})\b(?=(?:\s+\d{5}(?:-\d{4})?)?$)/,
      (state) => {
        const candidate = state.toUpperCase();
        return US_STATE_CODES.has(candidate) ? candidate : state;
      },
    );
  }
}
