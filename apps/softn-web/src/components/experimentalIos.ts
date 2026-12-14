import './experimentalIos.css';

/** Host-owned, one-launch confirmation, including for an app nested in a hub. */
export function confirmIos(appName: string, signal: AbortSignal): Promise<boolean> {
  if (signal.aborted || document.querySelector('dialog.softn-ios-prompt[open]')) return Promise.resolve(false);
  const dialog = document.createElement('dialog');
  dialog.className = 'softn-ios-prompt';
  dialog.setAttribute('aria-labelledby', 'softn-ios-title');
  dialog.setAttribute('aria-describedby', 'softn-ios-detail');
  const title = document.createElement('h2');
  title.id = 'softn-ios-title';
  title.textContent = 'Run with experimental iOS support?';
  const detail = document.createElement('p');
  detail.id = 'softn-ios-detail';
  detail.textContent = '“' + appName + '” needs ZIPP-iOS. It supports a limited set of iOS features. Only run unencrypted ARM64 apps you have permission to use.';
  const cancel = document.createElement('button');
  cancel.textContent = 'Cancel';
  cancel.autofocus = true;
  const allow = document.createElement('button');
  allow.textContent = 'Run once';
  const actions = document.createElement('div');
  actions.append(cancel, allow);
  dialog.append(title, detail, actions);
  document.body.append(dialog);
  return new Promise<boolean>(resolve => {
    const finish = (accepted: boolean) => {
      signal.removeEventListener('abort', dismiss);
      dialog.close();
      dialog.remove();
      resolve(accepted);
    };
    const dismiss = () => finish(false);
    signal.addEventListener('abort', dismiss, { once: true });
    cancel.onclick = dismiss;
    dialog.oncancel = dismiss;
    allow.onclick = () => finish(true);
    dialog.showModal();
  });
}
