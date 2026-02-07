import { ApiProperty } from '@nestjs/swagger';

export class ParsedAddressDto {
  @ApiProperty({ nullable: true, example: 'Main St' })
  street!: string | null;

  @ApiProperty({ nullable: true, example: '123' })
  number!: string | null;

  @ApiProperty({ nullable: true, example: 'APT 5' })
  unit!: string | null;

  @ApiProperty({ nullable: true, example: 'NEW YORK' })
  city!: string | null;

  @ApiProperty({ nullable: true, example: 'NY' })
  state!: string | null;

  @ApiProperty({ nullable: true, example: '10001' })
  zip!: string | null;
}

export class StandardizedAddressDto extends ParsedAddressDto {
  @ApiProperty({ nullable: true, example: '1234' })
  zip4!: string | null;
}

export class CacheMetadataDto {
  @ApiProperty({ example: true })
  hit!: boolean;

  @ApiProperty({ example: 'addr:v1:84f7a6c1...' })
  key!: string;

  @ApiProperty({ example: 123 })
  ttlSeconds!: number;
}

export class ValidateAddressResponseDto {
  @ApiProperty({ example: '2b6f9684-a1e3-49f4-b4ec-d165e1ce13e1' })
  requestId!: string;

  @ApiProperty({ enum: ['valid', 'corrected', 'unverifiable'] })
  status!: 'valid' | 'corrected' | 'unverifiable';

  @ApiProperty({ example: '123 Main St APT 5, New York, NY 10001' })
  normalizedInput!: string;

  @ApiProperty({ type: ParsedAddressDto })
  parsed!: ParsedAddressDto;

  @ApiProperty({ type: StandardizedAddressDto })
  standardizedAddress!: StandardizedAddressDto;

  @ApiProperty({ example: ['Expanded city abbreviation'] })
  corrections!: string[];

  @ApiProperty({ example: ['Missing ZIP+4 in input'] })
  warnings!: string[];

  @ApiProperty({ example: 0.93 })
  confidence!: number;

  @ApiProperty({ enum: ['USPS', 'CENSUS'], example: 'USPS' })
  source!: 'USPS' | 'CENSUS';

  @ApiProperty({ type: CacheMetadataDto })
  cache!: CacheMetadataDto;
}

export type ParsedAddress = ParsedAddressDto;
export type StandardizedAddress = StandardizedAddressDto;
