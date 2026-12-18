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
];
