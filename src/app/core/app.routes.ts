import { environment } from '../../environments/environment';
import { hubRoutes } from '../features/hub/hub.routes';
import { Routes } from '@angular/router';
import { demoRoutes } from '../../environments/demo-routes.js';
import { HomeShellComponent } from '../features/home/home-shell.component.js';

const localRoutes: Routes = [
  { path: '', pathMatch: 'full', redirectTo: 'home' },
  {
    path: 'home',
    component: HomeShellComponent,
    title: 'EcoCut | Home',
  },
  {
    path: 'clients',
    loadComponent: () =>
      import('../features/clients/clients-shell.component.js').then((m) => m.ClientsShellComponent),
    title: 'EcoCut | Clients',
  },
  {
    path: 'finances',
    loadComponent: () =>
      import('../features/finances/finances-shell.component.js').then(
        (m) => m.FinancesShellComponent,
      ),
    title: 'EcoCut | Finances',
  },
  {
    path: 'communications/broadcast',
    loadComponent: () =>
      import('../features/communications/broadcast-shell.component.js').then(
        (m) => m.BroadcastShellComponent,
      ),
    title: 'EcoCut | Broadcast',
  },
  {
    path: 'communications/chats',
    loadComponent: () =>
      import('../features/communications/chats-shell.component.js').then(
        (m) => m.ChatsShellComponent,
      ),
    title: 'EcoCut | Chats',
  },
  {
    path: 'employees/manage',
    loadComponent: () =>
      import('../features/employees/manage-employees-shell.component.js').then(
        (m) => m.ManageEmployeesShellComponent,
      ),
    title: 'EcoCut | Manage Employees',
  },
  {
    path: 'jobs/start',
    loadComponent: () =>
      import('../features/jobs/start-next-job-shell.component.js').then(
        (m) => m.StartNextJobShellComponent,
      ),
    title: 'EcoCut | Start Next Job',
  },
  ...demoRoutes,
  { path: '**', redirectTo: 'home' },
];

export const routes: Routes = environment.production ? hubRoutes : localRoutes;
