import { IsBoolean, IsEmail, IsIn, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';
import {
  ORGANIZATION_DESCRIPTION_MAX_LENGTH,
  ORGANIZATION_DESCRIPTION_MAX_MESSAGE,
} from '../../organizations/organization.constants';
import { IsOwnMediaUrl, IsWebsite } from '../../common/url-rules';

export const ORGANIZATION_STATUSES = ['pending', 'active', 'suspended', 'inactive'] as const;
export const VERIFICATION_STATUSES = [
  'not_verified',
  'pending',
  'verified',
  'rejected',
  'expired',
] as const;

/** Edicion completa reservada al administrador general. */
export class AdminUpdateOrganizationDto {
  @IsOptional()
  @IsString()
  @MaxLength(200)
  tradeName?: string;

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

  @IsOptional()
  @IsString()
  @MaxLength(500)
  @IsOwnMediaUrl()
  logoUrl?: string;

  @IsOptional()
  @IsIn(ORGANIZATION_STATUSES)
  status?: (typeof ORGANIZATION_STATUSES)[number];

  @IsOptional()
  @IsIn(VERIFICATION_STATUSES)
  verificationStatus?: (typeof VERIFICATION_STATUSES)[number];

  /** Obligatorio cuando se cambia manualmente el estado de verificación. */
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  verificationReason?: string;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @IsOptional()
  @IsBoolean()
  isPublic?: boolean;

  @IsOptional()
  @IsBoolean()
  allowContact?: boolean;

  @IsOptional()
  @IsUUID()
  sectorId?: string;

  @IsOptional()
  @IsUUID()
  countryId?: string;
}
