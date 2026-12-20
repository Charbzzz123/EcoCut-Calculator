import type { Routes } from '@angular/router';

// Served only by the disposable PostgreSQL browser runner.
export const demoRoutes: Routes = [
  {
    path: 'rehearsal/bookings',
    loadComponent: () =>
      import('../app/features/auth/local-bookings-test.component.js').then(
        (m) => m.LocalBookingsTestComponent,
      ),
  },
  {
    path: 'communications/chats/postgres/:companyId',
    loadComponent: () =>
      import('../app/features/communications/postgres-chats-route.component.js').then(
        (m) => m.PostgresChatsRouteComponent,
      ),
  },
  {
    path: 'communications/broadcast/postgres/:companyId/held',
    loadComponent: () =>
      import('../app/features/communications/postgres-held-broadcast.component.js').then(
        (m) => m.PostgresHeldBroadcastComponent,
      ),
  },
];
