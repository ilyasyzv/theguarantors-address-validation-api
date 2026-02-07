import type {
  AddressValidationInput,
  AddressValidationResult,
  IAddressValidationProvider,
} from '../address/providers/address-validation.provider';

export type CensusValidateInput = AddressValidationInput;

export interface CensusStandardizedResult extends AddressValidationResult {
  provider: 'CENSUS';
}

export interface ICensusClient extends IAddressValidationProvider {
  validateAddress(input: CensusValidateInput): Promise<CensusStandardizedResult>;
}

export interface CensusAddressComponents {
  city?: string;
  state?: string;
  zip?: string;
  houseNumber?: string;
  fromAddress?: string;
  preQualifier?: string;
  preDirection?: string;
  preType?: string;
  streetName?: string;
  suffixType?: string;
  suffixDirection?: string;
  suffixQualifier?: string;
}

export interface CensusAddressMatch {
  matchedAddress?: string;
  addressComponents?: CensusAddressComponents;
}

export interface CensusGeocoderResponse {
  result?: {
    addressMatches?: CensusAddressMatch[];
  };
}

export const CENSUS_CLIENT = 'CENSUS_CLIENT';
