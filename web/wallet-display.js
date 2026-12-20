// Display the account wallet consistently across hosted games.
(() => {
  const script = document.currentScript;
  const game = script.dataset.game;
  const ready = script.dataset.ready === 'true';
  const tg = window.Telegram?.WebApp;
  const style = document.createElement('style');
  style.textContent = `
    #ab-wallet-status{position:fixed;left:8px;bottom:8px;z-index:2147483646;background:#17243a;color:#e8f5ff;border:1px solid #536681;border-radius:10px;padding:7px 11px;font:700 12px/1.4 system-ui,sans-serif;box-shadow:0 3px 12px #0005}
    [data-ab-local-wallet]{display:none!important}
  `;
  document.head.append(style);
  const badge = document.createElement('div');
  badge.id = 'ab-wallet-status';
  badge.textContent = 'Home wallet · Loading…';
  function mount() {
    // These elements display or add simulated funds in the supplied games.
    function hideLocalWallet() {
      if (ready) return;
      document.querySelectorAll('#bal, #coins, #lw, #addbtn, #addpanel, .top .wallet, .bal, .bank').forEach(el => {
        el.setAttribute('data-ab-local-wallet', '');
      });
      if (game === 'bingo') document.querySelectorAll('header .pill').forEach(el => el.setAttribute('data-ab-local-wallet', ''));
      for (const id of ['bal', 'coins', 'lw']) {
        const el = document.getElementById(id);
        if (el?.parentElement && /balance|wallet|birr|etb|coins/i.test(el.parentElement.textContent || '')) {
          const parent = el.parentElement;
          if (parent !== document.body && !parent.querySelector('canvas,button,input,select')) parent.setAttribute('data-ab-local-wallet', '');
        }
      }
    }
    hideLocalWallet();
    if (!ready) new MutationObserver(hideLocalWallet).observe(document.body, {childList:true,subtree:true});
    document.body.append(badge);
  }
  function headers() {
    if (tg?.initData) return {'X-Telegram-InitData': tg.initData};
    let id = localStorage.getItem('tg-game-player');
    if (!id) { id = 'guest-' + crypto.randomUUID(); localStorage.setItem('tg-game-player', id); }
    return {'X-Player-ID': id, 'X-Player-Name': 'Player'};
  }
  async function refresh() {
    try {
      const response = await fetch('/api/me', {headers: headers(), cache:'no-store'});
      if (!response.ok) throw new Error();
      const profile = await response.json();
      badge.textContent = profile.role === 'owner' ? 'Owner account' :
        'Home wallet · Br ' + Number(profile.balance || 0).toLocaleString(undefined, {minimumFractionDigits:2,maximumFractionDigits:2}) +
        (ready ? '' : ' · Free play');
    } catch { badge.textContent = 'Home wallet · Unavailable'; }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount, {once:true});
  else mount();
  window.addEventListener('tg-wallet-update', refresh);
  refresh();
  setInterval(refresh, 15000);
})();
