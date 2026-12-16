import { IsEmail, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';
import {
  ORGANIZATION_DESCRIPTION_MAX_LENGTH,
  ORGANIZATION_DESCRIPTION_MAX_MESSAGE,
} from '../../organizations/organization.constants';
import { IsWebsite } from '../../common/url-rules';

export class CreateOrganizationDto {
  @IsString()
  @MinLength(2, { message: 'El nombre comercial debe tener al menos 2 caracteres' })
  @MaxLength(200)
  tradeName!: string;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  legalName?: string;

  @IsOptional()
  @IsString()
  @MaxLength(50)
  taxId?: string;

  @IsOptional()
  @IsEmail({}, { message: 'El correo de la empresa no es válido' })
  email?: string;

  @IsOptional()
  @IsString()
  @MaxLength(50)
  phone?: string;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  @IsWebsite()
  website?: string;

  @IsOptional()
  @IsString()
  @MaxLength(ORGANIZATION_DESCRIPTION_MAX_LENGTH, {
    message: ORGANIZATION_DESCRIPTION_MAX_MESSAGE,
  })
  description?: string;

  // Propietario inicial (opcional): recibe una invitación por correo y es él
  // quien acepta y elige su contraseña.
  @IsOptional()
  @IsEmail({}, { message: 'El correo del propietario no es válido' })
  ownerEmail?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  ownerFirstName?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  ownerLastName?: string;
}
