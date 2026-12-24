/*
 * recovery.js — recoveryCodeBox(code): the recovery code with a Copy button.
 * Used after sign-up (register.js), after a reset (reset-password.js) and in Settings.
 */
function recoveryCodeBox(code) {
  const box = document.createElement('div');
  box.className = 'code-box';
  const text = document.createElement('code');
  text.textContent = code;
  const copy = document.createElement('button');
  copy.type = 'button';
  copy.className = 'code-copy';
  copy.textContent = 'Copy';
  copy.addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(code); copy.textContent = 'Copied'; }
    catch { getSelection().selectAllChildren(text); copy.textContent = 'Press Ctrl+C'; }   // clipboard blocked: select it instead
    setTimeout(() => { copy.textContent = 'Copy'; }, 2000);
  });
  box.append(text, copy);
  return box;
}
