import { ApiProperty } from '@nestjs/swagger';
import { IsNotEmpty, IsString, MaxLength } from 'class-validator';

export class ValidateAddressRequestDto {
  @ApiProperty({
    example: ' 123  Main st apt 5 , new york ny 10001 ',
    maxLength: 300,
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(300)
  address!: string;
}
