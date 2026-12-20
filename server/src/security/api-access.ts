import { SetMetadata } from '@nestjs/common';

export const API_ACCESS = 'ecogrand:api-access';
export type ApiAccess =
  | 'public'
  | 'authenticated'
  | 'company-owner'
  | 'disabled';
export const PublicApi = () =>
  SetMetadata(API_ACCESS, 'public' satisfies ApiAccess);
export const CompanyOwnerApi = () =>
  SetMetadata(API_ACCESS, 'company-owner' satisfies ApiAccess);

export const DisabledInDeployment = () =>
  SetMetadata(API_ACCESS, 'disabled' satisfies ApiAccess);

export const AuthenticatedApi = () =>
  SetMetadata(API_ACCESS, 'authenticated' satisfies ApiAccess);
