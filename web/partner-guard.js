(() => {
  const tg = window.Telegram?.WebApp;
  const headers = tg?.initData ? {'X-Telegram-InitData': tg.initData} :
    {'X-Player-ID': localStorage.getItem('tg-game-player') || ''};
  if (!tg?.initData && !headers['X-Player-ID']) return;
  fetch('/api/me', {headers, cache:'no-store'}).then(r => r.ok ? r.json() : null).then(profile => {
    if (profile && ['payment_approver', 'withdraw_approver'].includes(profile.role)) location.replace('/partner');
  }).catch(() => {});
})();
