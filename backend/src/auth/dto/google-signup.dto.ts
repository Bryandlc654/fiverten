import { IsOptional, IsString, MaxLength, MinLength } from 'class-validator';

export class GoogleSignupDto {
  @IsString()
  @MinLength(20)
  @MaxLength(4000)
  ticket!: string;

  @IsString()
  @MinLength(2, { message: 'El nombre de la empresa es obligatorio' })
  @MaxLength(200)
  companyName!: string;

  /** Campo trampa anti-bot: debe quedar vacío. */
  @IsOptional()
  @IsString()
  @MaxLength(200)
  website?: string;
}
