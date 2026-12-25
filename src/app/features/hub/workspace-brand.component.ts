import {
  Component,
  input,
  effect,
  inject,
  ViewEncapsulation,
  ChangeDetectionStrategy,
} from '@angular/core';
import { Title } from '@angular/platform-browser';
import { RouterLink } from '@angular/router';
import { HubCompany } from './hub-api.service';

@Component({
  selector: 'app-workspace-brand',
  styleUrl: './workspace-brand.component.scss',
  encapsulation: ViewEncapsulation.None,
  imports: [RouterLink],
  changeDetection: ChangeDetectionStrategy.Eager,
  template: `
    @if (company(); as active) {
      <a
        [routerLink]="['/hub/workspace', active.id, 'home']"
        [attr.aria-label]="active.name + ' home'"
      >
        @if (active.slug === 'ecocut') {
          <img src="assets/brand/eco-logo.png" alt="EcoCut logo" />
        } @else {
          <strong>{{ active.name }}</strong>
        }
      </a>
    }
    <a routerLink="/hub">Company hub</a>
  `,
})
export class WorkspaceBrandComponent {
  readonly company = input.required<HubCompany | null>();
  readonly section = input.required<string>();
  private readonly title = inject(Title);
  constructor() {
    effect(() => {
      const active = this.company();
      this.title.setTitle(active ? active.name + ' | ' + this.section() : this.section());
    });
  }
}
