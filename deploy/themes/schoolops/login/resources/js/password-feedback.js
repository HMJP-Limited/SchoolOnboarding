(() => {
  const estimatorURL = new URL('zxcvbn.js', document.currentScript.src);
  document.addEventListener('DOMContentLoaded', () => {
    const password = document.querySelector('input[autocomplete="new-password"]:not([name="password-confirm"])');
    if (!password) return;
    const confirmation = password.form.querySelector('input[name="password-confirm"]');

    function describe(field, element) {
      element.id = field.id + '-feedback';
      field.setAttribute('aria-describedby', [field.getAttribute('aria-describedby'), element.id].filter(Boolean).join(' '));
      (field.closest('.pf-c-input-group') || field).after(element);
    }
    const block = document.createElement('div');
    block.className = 'password-feedback';
    const meter = document.createElement('meter');
    meter.min = 0;
    meter.max = 5;
    meter.hidden = true;
    meter.setAttribute('aria-label', 'Estimated password strength');
    const status = document.createElement('span');
    status.setAttribute('aria-live', 'polite');
    const hint = document.createElement('small');
    hint.textContent = 'Use a unique password or a long phrase with unrelated words.';
    block.append(meter, status, hint);
    describe(password, block);

    const match = document.createElement('small');
    match.className = 'password-confirmation';
    match.setAttribute('aria-live', 'polite');
    if (confirmation) describe(confirmation, match);
    function write(node, message) {
      if (node.textContent !== message) node.textContent = message;
    }
    const levels = ['Very weak', 'Weak', 'Fair', 'Strong', 'Very strong'];
    function update() {
      const value = password.value;
      if (confirmation) write(match, confirmation.value ? (value === confirmation.value ? 'Passwords match.' : 'Passwords do not match.') : '');
      if (!value || typeof window.zxcvbn !== 'function') {
        meter.hidden = true;
        write(status, '');
        return;
      }
      const identifiers = ['username', 'email', 'firstName', 'lastName'].map(name => password.form.elements.namedItem(name)?.value || '').filter(Boolean);
      const score = window.zxcvbn(value.slice(0, 64), identifiers).score;
      meter.value = score + 1;
      meter.hidden = false;
      meter.setAttribute('aria-valuetext', levels[score]);
      write(status, 'Password strength: ' + levels[score]);
    }
    let timer;
    function schedule() {
      clearTimeout(timer);
      timer = setTimeout(update, 100);
    }
    for (const field of [password, confirmation].filter(Boolean)) {
      field.addEventListener('input', schedule);
      field.addEventListener('change', update);
    }
    window.addEventListener('pageshow', update);
    const script = document.createElement('script');
    script.src = estimatorURL.href;
    script.addEventListener('load', update);
    document.head.append(script);
    update();
  });
})();
