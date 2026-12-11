import { TestBed } from '@angular/core/testing';
import { QuickActionsComponent } from './quick-actions.component.js';
import type { QuickAction } from '../../home.models';

const actions: QuickAction[] = [
  {
    id: 'start-next-job',
    label: 'Start Next Job',
    description: 'Start a scheduled job',
    icon: '+',
    command: 'start-next-job',
  },
];

describe('QuickActionsComponent', () => {
  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [QuickActionsComponent],
    });
  });

  it('emits selected action', () => {
    const fixture = TestBed.createComponent(QuickActionsComponent);
    const component = fixture.componentInstance as QuickActionsComponent;
    component.actions = actions;
    fixture.detectChanges();

    let emitted: string | undefined;
    component.actionSelected.subscribe((cmd: string) => (emitted = cmd));

    const button = fixture.nativeElement.querySelector('button');
    button.click();

    expect(emitted).toBe('start-next-job');
  });

  it('shows planned actions as disabled and does not emit them', () => {
    const fixture = TestBed.createComponent(QuickActionsComponent);
    const component = fixture.componentInstance as QuickActionsComponent;
    component.actions = [
      {
        id: 'schedule',
        label: 'Schedule',
        description: 'See upcoming work',
        icon: 'calendar',
        planned: true,
      },
    ];
    fixture.detectChanges();

    const button: HTMLButtonElement = fixture.nativeElement.querySelector('button');
    expect(button.disabled).toBe(true);
    expect(button.textContent).toContain('Planned');

    let emitted = false;
    component.actionSelected.subscribe(() => (emitted = true));
    button.click();
    expect(emitted).toBe(false);
  });

  it('shows empty state when no actions', () => {
    const fixture = TestBed.createComponent(QuickActionsComponent);
    fixture.detectChanges();
    expect(
      fixture.nativeElement.querySelector('.quick-actions__empty').textContent.trim(),
    ).toContain('Add actions');
  });
});
