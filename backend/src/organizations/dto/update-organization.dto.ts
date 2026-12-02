import { IsBoolean, IsEmail, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';
import {
  ORGANIZATION_DESCRIPTION_MAX_LENGTH,
  ORGANIZATION_DESCRIPTION_MAX_MESSAGE,
} from '../organization.constants';
import { IsOwnMediaUrl, IsPresentationUrl, IsWebsite } from '../../common/url-rules';

/** Campos que un administrador de la empresa puede editar por si mismo. */
export class UpdateOrganizationDto {
  @IsOptional()
  @IsString()
  @MaxLength(200)
  tradeName?: string;

  /** URL pública del perfil (/empresa/<slug>). Se normaliza en el servidor. */
  @IsOptional()
  @IsString()
  @MaxLength(160)
  slug?: string;

  /** Imagen o vídeo de presentación que acompaña a la descripción. */
  @IsOptional()
  @IsString()
  @MaxLength(500)
  @IsPresentationUrl()
  presentationUrl?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  @IsOwnMediaUrl()
  coverUrl?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  legalName?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(50)
  taxId?: string | null;

  @IsOptional()
  @IsEmail({}, { message: 'El correo de la empresa no es válido' })
  email?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(50)
  phone?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  @IsWebsite()
  website?: string | null;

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
  logoUrl?: string | null;

  @IsOptional()
  @IsBoolean()
  isPublic?: boolean;

  @IsOptional()
  @IsBoolean()
  allowContact?: boolean;

  /** El perfil público no muestra las reseñas de 1 y 2 estrellas. */
  @IsOptional()
  @IsBoolean()
  hideLowRatings?: boolean;

  /** Aviso (en la app y por correo) de cada reseña nueva de 3 a 5 estrellas. */
  @IsOptional()
  @IsBoolean()
  notifyNewReviews?: boolean;

  /** Aviso destacado de las reseñas de 1 y 2 estrellas al publicarse. */
  @IsOptional()
  @IsBoolean()
  notifyNegativeReviews?: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(10)
  locale?: string;

  @IsOptional()
  @IsUUID()
  sectorId?: string;

  @IsOptional()
  @IsUUID()
  countryId?: string;
}
