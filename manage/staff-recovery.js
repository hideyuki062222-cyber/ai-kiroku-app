(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const dialog = $('staffRecoveryDialog');
  const issueButton = $('issueStaffRecovery');
  const status = $('staffRecoveryStatus');
  const output = $('staffRecoveryCode');
  const resultBox = $('staffRecoveryResult');
  const copyButton = $('copyStaffRecovery');
  let context = null;

  function clear() {
    context = null;
    status.textContent = '';
    output.textContent = '';
    $('staffRecoveryTarget').textContent = '';
    $('staffRecoveryExpiry').textContent = '';
    resultBox.hidden = true;
    issueButton.hidden = false;
    issueButton.disabled = false;
  }

  function close() {
    if (dialog.open) dialog.close();
    clear();
  }

  function matches(context) {
    return session?.user?.id === context.issuerId && activeOrg?.id === context.organizationId
      && activeOrg.is_active && activeMembership?.role === 'admin';
  }

  $('staffList').addEventListener('click', event => {
    const link = event.target.closest('button[data-recovery-user]');
    if (!link || dialog.open || !activeOrg?.is_active || activeMembership?.role !== 'admin') return;
    const row = link.closest('.manage-row');
    if (!row || link.dataset.recoveryUser === session?.user?.id) return;
    clear();
    context = {
      organizationId: activeOrg.id, targetId: link.dataset.recoveryUser, issuerId: session.user.id
    };
    $('staffRecoveryTarget').textContent = [activeOrg.name, row.querySelector('.manage-name')?.textContent,
      row.querySelector('.staff-email')?.textContent].filter(Boolean).join(' ／ ');
    dialog.showModal();
  });

  $('staffRecoveryForm').addEventListener('submit', async event => {
    event.preventDefault();
    if (!context || !matches(context) || !dialog.open || issueButton.disabled || issueButton.hidden) return;
    const pending = context;
    issueButton.disabled = true;
    status.textContent = '発行しています…';
    try {
      const {data, error} = await db.functions.invoke('nexia-staff-recovery', {
        body: {action: 'issue', organizationId: pending.organizationId, targetId: pending.targetId}
      });
      if (pending !== context || !matches(pending) || !dialog.open) return;
      if (error || !/^(?:[0-9A-HJKMNP-TV-Z]{4}-){4}[0-9A-HJKMNP-TV-Z]{4}$/.test(data?.code) || !Number.isFinite(Date.parse(data.expiresAt))) {
        let detail;
        try { detail = (await error?.context?.json())?.error; } catch { /* Generic notice below. */ }
        if (pending !== context || !dialog.open) return;
        const messages = new Map([
          ['recovery_not_allowed', '発行できるのは、選択中の事業所だけに所属する一般職員です。'],
          ['recovery_rate_limited', '発行回数の上限に達しました。時間をおいてお試しください。'],
          ['recovery_processing', 'この職員の再設定を処理しています。少し待ってからお試しください。'],
          ['login_required', 'NEXIAにログインし直してからお試しください。']
        ]);
        status.textContent = messages.get(detail) || '発行できませんでした。時間をおいてお試しください。';
        return;
      }
      output.textContent = data.code;
      const expiry = new Intl.DateTimeFormat('ja-JP', {timeZone: 'Asia/Tokyo', hour: '2-digit', minute: '2-digit'}).format(new Date(data.expiresAt));
      $('staffRecoveryExpiry').textContent = expiry + 'まで（日本時間）';
      resultBox.hidden = false;
      issueButton.hidden = true;
      status.textContent = '発行しました。確認したご本人にだけコードをお渡しください。';
      copyButton.focus();
    } catch {
      if (pending === context && dialog.open) status.textContent = '発行できませんでした。時間をおいてお試しください。';
    } finally {
      if (pending === context) issueButton.disabled = false;
    }
  });

  copyButton.addEventListener('click', async () => {
    const pending = context;
    try {
      await navigator.clipboard.writeText(output.textContent);
      if (pending === context) status.textContent = 'コードをコピーしました。';
    } catch {
      if (pending === context) status.textContent = '表示したコードを選択してコピーしてください。';
    }
  });
  $('closeStaffRecovery').addEventListener('click', close);
  dialog.addEventListener('close', clear);
  $('orgSwitch').addEventListener('change', close);
  window.addEventListener('pagehide', close);
})();
