import { Injectable } from '@nestjs/common';

import type { ParsedAddress } from '../dto/validate-address.response.dto';

export interface ParseResult {
  parsed: ParsedAddress;
  warnings: string[];
}

const UNIT_REGEX = /(?:\b(?:APT|UNIT|STE|SUITE)\b\.?\s*#?\s*([A-Za-z0-9-]+)|#\s*([A-Za-z0-9-]+))/i;
const ZIP_REGEX = /\b(\d{5}(?:-\d{4})?)\b/;
const STATE_REGEX = /\b([A-Za-z]{2})\b(?:\s+\d{5}(?:-\d{4})?)?$/;
const STREET_SUFFIX_REGEX =
  /\b(ST|STREET|AVE|AVENUE|RD|ROAD|DR|DRIVE|BLVD|BOULEVARD|LN|LANE|CT|COURT|PL|PLACE|PKWY|PARKWAY|TER|TERRACE|WAY|HWY|HIGHWAY|CIR|CIRCLE)\b/i;

@Injectable()
export class ParsingService {
  public parse(input: string): ParseResult {
    const warnings: string[] = [];

    const parsed: ParsedAddress = {
      street: null,
      number: null,
      unit: null,
      city: null,
      state: null,
      zip: null,
    };

    const normalized = input.trim();
    const segments = normalized
      .split(',')
      .map((segment) => segment.trim())
      .filter((segment) => segment.length > 0);

    if (segments.length === 0) {
      warnings.push('Address appears empty after normalization');
      return { parsed, warnings };
    }

    const firstLine = segments[0] ?? '';

    const unitMatch = firstLine.match(UNIT_REGEX);
    if (unitMatch) {
      const value = unitMatch[1] ?? unitMatch[2];
      if (value) {
        parsed.unit = `UNIT ${value.toUpperCase()}`;
      }
    }

    const streetLineWithoutUnit = firstLine.replace(UNIT_REGEX, '').trim();
    const numberStreetMatch = streetLineWithoutUnit.match(/^(\d+[A-Za-z-]*)\s+(.+)$/);

    if (numberStreetMatch) {
      parsed.number = numberStreetMatch[1] ?? null;
      parsed.street = numberStreetMatch[2] ?? null;
    } else if (streetLineWithoutUnit.length > 0) {
      parsed.street = streetLineWithoutUnit;
      warnings.push('Street number could not be confidently parsed');
    }

    const tailSegment = segments[segments.length - 1] ?? '';
    const stateMatch = tailSegment.match(STATE_REGEX);
    if (stateMatch?.[1]) {
      parsed.state = stateMatch[1].toUpperCase();
    }

    const zipMatch = normalized.match(ZIP_REGEX);
    if (zipMatch?.[1]) {
      parsed.zip = zipMatch[1].slice(0, 5);
    }

    const cityCandidate = this.resolveCityCandidate(segments, tailSegment);
    if (cityCandidate) {
      parsed.city = cityCandidate.toUpperCase();
    }

    if (!parsed.city && !parsed.state && segments.length === 1) {
      warnings.push('City/state could not be confidently parsed');
    }

    if (!parsed.zip) {
      warnings.push('ZIP code missing or unrecognized');
    }

    if (!parsed.number || !parsed.street) {
      warnings.push('Address line appears partial or ambiguous');
    }

    return {
      parsed,
      warnings: Array.from(new Set(warnings)),
    };
  }

  private resolveCityCandidate(segments: string[], tailSegment: string): string | null {
    if (segments.length < 2) {
      return null;
    }

    if (segments.length >= 3) {
      const candidate = segments[segments.length - 2];
      if (candidate && !this.looksStreetLike(candidate)) {
        return candidate;
      }
      return null;
    }

    const tailLooksStateOrZip = STATE_REGEX.test(tailSegment) || ZIP_REGEX.test(tailSegment);
    if (tailLooksStateOrZip) {
      return null;
    }

    if (this.looksStreetLike(tailSegment) || UNIT_REGEX.test(tailSegment)) {
      return null;
    }

    return tailSegment;
  }

  private looksStreetLike(value: string): boolean {
    return STREET_SUFFIX_REGEX.test(value);
  }
}
