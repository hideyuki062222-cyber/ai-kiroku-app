(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const form = $('resetForm');
  const status = $('resetStatus');
  const button = $('savePassword');
  const encoder = new TextEncoder();

  function notice(message, error = false) {
    status.textContent = message;
    status.classList.toggle('error', error);
    status.hidden = false;
  }

  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (button.disabled || form.hidden) return;
    const email = $('resetEmail').value.trim();
    const code = $('resetCode').value;
    const password = $('newPassword').value;
    if (password !== $('confirmPassword').value) {
      notice('同じパスワードを2回入力してください。', true);
      $('confirmPassword').focus();
      return;
    }
    if (Array.from(password).length < 12 || encoder.encode(password).byteLength > 72 || !password.trim()) {
      notice('12文字以上で、半角72文字相当までのパスワードを設定してください。', true);
      $('newPassword').focus();
      return;
    }
    button.disabled = true;
    notice('パスワードを変更しています…');
    try {
      const response = await fetch('https://pagamoaxhqszojxrpxyu.supabase.co/functions/v1/nexia-staff-recovery', {
        method: 'POST', headers: {
          'Content-Type': 'application/json',
          apikey: 'sb_publishable_GQFRQYCo2oACYAh9lj9ZyA_JqfIPJGT'
        },
        body: JSON.stringify({action: 'redeem', email, code, password}),
        cache: 'no-store'
      });
      const result = await response.json();
      if (!response.ok || result.changed !== true) {
        const messages = new Map([
          ['invalid_code', 'コードを確認できませんでした。登録メールアドレスと、管理者から最後に受け取ったコードを確認してください。期限切れの場合は、再発行を依頼してください。'],
          ['same_password', '以前と異なるパスワードを設定してください。'],
          ['weak_password', 'より推測されにくいパスワードを設定してください。'],
          ['issue_new_code', '処理結果を確認できませんでした。新しいパスワードでログインを試し、入れない場合は管理者に新しいコードを依頼してください。']
        ]);
        notice(messages.get(result.error) || '操作を完了できませんでした。時間をおいてお試しください。', true);
        return;
      }
      form.reset();
      form.hidden = true;
      notice('パスワードを変更しました。新しいパスワードでログインしてください。');
      $('resetBack').focus();
    } catch {
      notice('通信が中断されました。新しいパスワードでログインを試し、入れない場合は管理者にコードの再発行を依頼してください。', true);
    } finally {
      button.disabled = false;
    }
  });

  window.addEventListener('pagehide', () => form.reset());
  button.disabled = false;
})();
