import type { Routes } from '@angular/router';

export const demoRoutes: Routes = [
  {
    path: 'finances/contracts',
    loadComponent: () =>
      import('../app/features/finances/contracts/contracts-preview.component.js').then(
        (m) => m.ContractsPreviewComponent,
      ),
    title: 'EcoCut | Contracts demo',
  },
];
