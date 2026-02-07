import type {
  AddressShape,
  AddressValidationInput,
  AddressValidationResult,
  IAddressValidationProvider,
} from '../address/providers/address-validation.provider';

export type UspsValidateInput = AddressValidationInput;

export interface UspsStandardizedResult extends AddressValidationResult {
  provider: 'USPS';
}

export interface IUspsClient extends IAddressValidationProvider {
  getAccessToken(): Promise<string>;
  validateAddress(input: UspsValidateInput): Promise<UspsStandardizedResult>;
}

export type { AddressShape };

export const USPS_CLIENT = 'USPS_CLIENT';
