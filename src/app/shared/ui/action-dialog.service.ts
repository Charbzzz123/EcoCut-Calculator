import { DOCUMENT } from '@angular/common';
import { Injectable, inject } from '@angular/core';

export interface ActionDialogOptions {
  title: string;
  message: string;
  confirmLabel: string;
  noteLabel?: string;
  destructive?: boolean;
}

@Injectable({ providedIn: 'root' })
export class ActionDialogService {
  private readonly document = inject(DOCUMENT);
  private openDialog: HTMLDialogElement | null = null;

  async confirm(options: ActionDialogOptions): Promise<boolean> {
    return (await this.ask(options)) !== null;
  }

  ask(options: ActionDialogOptions): Promise<string | null> {
    if (this.openDialog) return Promise.resolve(null);
    const doc = this.document;
    const previous = doc.activeElement as HTMLElement | null;
    const dialog = doc.createElement('dialog');
    dialog.className = 'action-dialog';
    const title = doc.createElement('h2');
    title.id = 'action-dialog-title';
    title.textContent = options.title;
    const message = doc.createElement('p');
    message.id = 'action-dialog-message';
    message.textContent = options.message;
    dialog.setAttribute('aria-labelledby', title.id);
    dialog.setAttribute('aria-describedby', message.id);
    const form = doc.createElement('form');
    form.method = 'dialog';
    form.append(title, message);
    let note: HTMLTextAreaElement | null = null;
    if (options.noteLabel) {
      const label = doc.createElement('label');
      label.textContent = options.noteLabel;
      note = doc.createElement('textarea');
      note.maxLength = 2000;
      label.append(note);
      form.append(label);
    }
    const actions = doc.createElement('div');
    actions.className = 'action-dialog__actions';
    const cancel = doc.createElement('button');
    cancel.type = 'button';
    cancel.textContent = 'Cancel';
    const accept = doc.createElement('button');
    accept.type = 'submit';
    accept.textContent = options.confirmLabel;
    accept.className = options.destructive ? 'action-dialog__danger' : 'action-dialog__accept';
    actions.append(cancel, accept);
    form.append(actions);
    dialog.append(form);
    doc.body.append(dialog);
    this.openDialog = dialog;
    return new Promise((resolve) => {
      let result: string | null = null;
      cancel.addEventListener('click', () => dialog.close());
      form.addEventListener('submit', (event) => {
        event.preventDefault();
        result = note?.value.trim() ?? '';
        dialog.close();
      });
      dialog.addEventListener(
        'close',
        () => {
          this.openDialog = null;
          dialog.remove();
          if (previous?.isConnected) previous.focus();
          resolve(result);
        },
        { once: true },
      );
      dialog.showModal();
      cancel.focus();
    });
  }
}
