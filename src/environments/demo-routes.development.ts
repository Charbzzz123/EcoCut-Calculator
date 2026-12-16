import type { Routes } from '@angular/router';
import { importProvidersFrom } from '@angular/core';
import { MsalModule } from '@azure/msal-angular';
import { InteractionType, PublicClientApplication } from '@azure/msal-browser';
import { environment } from './environment.development';
import { AuthProofService } from '../app/features/auth/auth-proof.service';

const authRouteProviders = environment.entra.enabled
  ? [
      importProvidersFrom(
        MsalModule.forRoot(
          new PublicClientApplication({
            auth: {
              clientId: environment.entra.clientId,
              authority: environment.entra.authority,
              knownAuthorities: [environment.entra.knownAuthority],
              redirectUri: `${window.location.origin}/auth/callback`,
              postLogoutRedirectUri: `${window.location.origin}/auth/test`,
            },
            cache: { cacheLocation: 'sessionStorage' },
          }),
          {
            interactionType: InteractionType.Redirect,
            loginFailedRoute: '/auth/test',
          },
          {
            interactionType: InteractionType.Redirect,
            protectedResourceMap: new Map(),
          },
        ),
      ),
      AuthProofService,
    ]
  : [];

export const demoRoutes: Routes = [
  ...(environment.entra.enabled
    ? [
        {
          path: 'storage/postgres/:companyId/reconciliation',
          providers: authRouteProviders,
          loadComponent: () =>
            import('../app/features/storage/postgres-reconciliation.component.js').then(
              (m) => m.PostgresReconciliationComponent,
            ),
          title: 'EcoGrand CRM | PostgreSQL reconciliation',
        },
        {
          path: 'communications/broadcast/postgres/:companyId/held',
          providers: authRouteProviders,
          loadComponent: () =>
            import('../app/features/communications/postgres-held-broadcast.component.js').then(
              (m) => m.PostgresHeldBroadcastComponent,
            ),
          title: 'EcoGrand CRM | Held Broadcast campaigns',
        },
        {
          path: 'communications/chats/postgres/:companyId',
          providers: authRouteProviders,
          loadComponent: () =>
            import('../app/features/communications/postgres-chats-route.component.js').then(
              (m) => m.PostgresChatsRouteComponent,
            ),
          title: 'EcoGrand CRM | PostgreSQL Chats rehearsal',
        },
      ]
    : []),
  {
    path: 'auth/callback',
    redirectTo: 'auth/test',
  },
  {
    path: 'auth/test',
    providers: authRouteProviders,
    loadComponent: () =>
      import('../app/features/auth/auth-test.component.js').then((m) => m.AuthTestComponent),
    title: 'EcoGrand CRM | Sign-in test',
  },
  {
    path: 'finances/payroll',
    loadComponent: () =>
      import('../app/features/finances/payroll/payroll-preview.component.js').then(
        (m) => m.PayrollPreviewComponent,
      ),
    title: 'EcoCut | Payroll demo',
  },
  {
    path: 'finances/equipment',
    loadComponent: () =>
      import('../app/features/finances/equipment/equipment-preview.component.js').then(
        (m) => m.EquipmentPreviewComponent,
      ),
    title: 'EcoCut | Equipment demo',
  },
  {
    path: 'finances/expenses',
    loadComponent: () =>
      import('../app/features/finances/expenses/expenses-preview.component.js').then(
        (m) => m.ExpensesPreviewComponent,
      ),
    title: 'EcoCut | Expenses demo',
  },
  {
    path: 'finances/contracts',
    loadComponent: () =>
      import('../app/features/finances/contracts/contracts-preview.component.js').then(
        (m) => m.ContractsPreviewComponent,
      ),
    title: 'EcoCut | Contracts demo',
  },
];
