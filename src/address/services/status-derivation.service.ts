import { Injectable } from '@nestjs/common';

import type { AddressValidationResult } from '../providers/address-validation.provider';
import type { ParsedAddress, StandardizedAddress } from '../dto/validate-address.response.dto';

export interface StatusDerivationInput {
  normalizedInput: string;
  parsed: ParsedAddress;
  parseWarnings: string[];
  verificationResult: AddressValidationResult;
}

export interface StatusDerivationOutput {
  status: 'valid' | 'corrected' | 'unverifiable';
  standardizedAddress: StandardizedAddress;
  corrections: string[];
  warnings: string[];
  confidence: number;
}

@Injectable()
export class StatusDerivationService {
  public derive(input: StatusDerivationInput): StatusDerivationOutput {
    const standardizedAddress: StandardizedAddress = {
      street: input.verificationResult.standardizedAddress.street,
      number: input.verificationResult.standardizedAddress.number,
      unit: input.verificationResult.standardizedAddress.unit,
      city: input.verificationResult.standardizedAddress.city,
      state: input.verificationResult.standardizedAddress.state,
      zip: input.verificationResult.standardizedAddress.zip,
      zip4: input.verificationResult.standardizedAddress.zip4,
    };

    const warnings = Array.from(
      new Set([...input.parseWarnings, ...input.verificationResult.warnings]),
    );

    if (!input.verificationResult.deliverable) {
      return {
        status: 'unverifiable',
        standardizedAddress,
        corrections: [],
        warnings: Array.from(
          new Set([
            ...warnings,
            input.verificationResult.provider === 'USPS'
              ? 'USPS could not confirm deliverability'
              : 'Census could not find a matching address',
          ]),
        ),
        confidence: input.verificationResult.provider === 'USPS' ? 0.25 : 0.3,
      };
    }

    const corrections = this.computeCorrections(input.parsed, standardizedAddress);
    const status = corrections.length === 0 ? 'valid' : 'corrected';

    if (input.verificationResult.provider === 'CENSUS') {
      warnings.push('Census match is not USPS deliverability verification.');
    }

    return {
      status,
      standardizedAddress,
      corrections: Array.from(new Set(corrections)),
      warnings: Array.from(new Set(warnings)),
      confidence:
        input.verificationResult.provider === 'USPS'
          ? status === 'valid'
            ? 0.98
            : 0.9
          : status === 'valid'
            ? 0.88
            : 0.8,
    };
  }

  private computeCorrections(
    parsed: ParsedAddress,
    standardizedAddress: StandardizedAddress,
  ): string[] {
    const corrections: string[] = [];

    const fields: Array<keyof ParsedAddress> = ['number', 'street', 'unit', 'city', 'state', 'zip'];
    for (const field of fields) {
      const fromValue = parsed[field];
      const toValue = standardizedAddress[field];

      if (!toValue) {
        continue;
      }

      if (!fromValue) {
        corrections.push(`Filled missing ${field}`);
        continue;
      }

      if (this.canonical(fromValue) !== this.canonical(toValue)) {
        corrections.push(`Standardized ${field}`);
      }
    }

    if (standardizedAddress.zip4) {
      corrections.push('Added ZIP+4');
    }

    return Array.from(new Set(corrections));
  }

  private canonical(value: string): string {
    return value.trim().replace(/\s+/g, ' ').toUpperCase();
  }
}
