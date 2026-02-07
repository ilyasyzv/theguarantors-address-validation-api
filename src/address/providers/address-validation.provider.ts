import type { ParsedAddress } from '../dto/validate-address.response.dto';

export type AddressProvider = 'USPS' | 'CENSUS';

export interface AddressShape {
  street: string | null;
  number: string | null;
  unit: string | null;
  city: string | null;
  state: string | null;
  zip: string | null;
  zip4: string | null;
}

export interface StructuredAddressInput {
  streetAddress: string | null;
  secondaryAddress: string | null;
  city: string | null;
  state: string | null;
  ZIPCode: string | null;
  ZIPPlus4: string | null;
}

export interface AddressValidationInput {
  freeform: string;
  parsed?: ParsedAddress;
  structured?: StructuredAddressInput;
}

export interface AddressValidationResult {
  deliverable: boolean;
  standardizedAddress: AddressShape;
  warnings: string[];
  raw: unknown;
  provider: AddressProvider;
}

export interface IAddressValidationProvider {
  validateAddress(input: AddressValidationInput): Promise<AddressValidationResult>;
}
