(function (global) {
  'use strict';

  function showToast(message, type) {
    const container = document.getElementById('toastContainer');
    if (!container) return;
    const item = document.createElement('div');
    item.className = 'toast-item' + (type === 'error' ? ' is-error' : type === 'warn' ? ' is-warn' : '');
    item.textContent = String(message || '');
    container.appendChild(item);
    setTimeout(function () {
      if (item.parentNode) item.parentNode.removeChild(item);
    }, 3600);
  }
  global.DukaanToast = showToast;

  function applyTheme(theme) {
    const t = theme === 'dark' ? 'dark' : 'light';
    document.documentElement.setAttribute('data-theme', t);
    try { localStorage.setItem('dukaan_theme', t); } catch (_) {}
    const btn = document.getElementById('themeToggleBtn');
    if (btn) btn.textContent = t === 'dark' ? '☀️ Light' : '🌙 Dark';
  }

  function syncActiveNavState(viewName, labelText) {
    const titleEl = document.getElementById('pageTitleMain');
    const crumbEl = document.getElementById('pageBreadcrumb');
    if (titleEl && labelText) titleEl.textContent = labelText;
    if (crumbEl && labelText) crumbEl.textContent = 'Dukaan Dost / ' + labelText;
    document.querySelectorAll('.mobile-bottom-btn[data-go]').forEach(function (b) {
      b.classList.toggle('active', b.dataset.go === viewName);
    });
  }

  document.addEventListener('DOMContentLoaded', function () {
    // 1. Restore saved Light/Dark theme
    let savedTheme = 'light';
    try { savedTheme = localStorage.getItem('dukaan_theme') || 'light'; } catch (_) {}
    applyTheme(savedTheme);

    const themeBtn = document.getElementById('themeToggleBtn');
    if (themeBtn) {
      themeBtn.addEventListener('click', function () {
        const cur = document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light';
        applyTheme(cur === 'dark' ? 'light' : 'dark');
      });
    }

    // 2. Restore desktop sidebar collapse
    try {
      if (localStorage.getItem('dukaan_sidebar_collapsed') === '1') {
        document.body.classList.add('sidebar-collapsed');
      }
    } catch (_) {}

    const collapseBtn = document.getElementById('sidebarCollapseBtn');
    if (collapseBtn) {
      collapseBtn.addEventListener('click', function () {
        const collapsed = document.body.classList.toggle('sidebar-collapsed');
        try { localStorage.setItem('dukaan_sidebar_collapsed', collapsed ? '1' : '0'); } catch (_) {}
      });
    }

    // 3. Mobile drawer toggle
    const mobileMenuBtn = document.getElementById('mobileMenuBtn');
    const backdrop = document.getElementById('mobileSidebarBackdrop');
    const mobileMoreBtn = document.getElementById('mobileMoreBtn');
    function openMobileDrawer() { document.body.classList.add('mobile-drawer-open'); }
    function closeMobileDrawer() { document.body.classList.remove('mobile-drawer-open'); }

    if (mobileMenuBtn) mobileMenuBtn.addEventListener('click', openMobileDrawer);
    if (mobileMoreBtn) mobileMoreBtn.addEventListener('click', openMobileDrawer);
    if (backdrop) backdrop.addEventListener('click', closeMobileDrawer);

    // 4. Sync breadcrumb & close mobile drawer on nav clicks
    document.querySelectorAll('.nav-tab[data-view]').forEach(function (tab) {
      tab.addEventListener('click', function () {
        const label = (tab.querySelector('span[data-ui]') || tab).textContent.trim();
        syncActiveNavState(tab.dataset.view, label);
        closeMobileDrawer();
      });
    });

    // 5. Global search -> Products catalog
    const globalSearch = document.getElementById('globalSearchInput');
    if (globalSearch) {
      globalSearch.addEventListener('keydown', function (e) {
        if (e.key === 'Enter') {
          e.preventDefault();
          const q = globalSearch.value.trim();
          const invTab = document.querySelector('.nav-tab[data-view="inventory"]');
          if (invTab) invTab.click();
          const prodSearch = document.getElementById('prodSearchInput');
          if (prodSearch) {
            prodSearch.value = q;
            prodSearch.dispatchEvent(new Event('input', { bubbles: true }));
          }
        }
      });
    }

    // 6. Floating Voice FAB
    const fab = document.getElementById('floatingVoiceFab');
    if (fab) {
      fab.addEventListener('click', function () {
        const voiceTab = document.querySelector('.nav-tab[data-view="voice"]');
        if (voiceTab) voiceTab.click();
        const siriStart = document.getElementById('siriStartBtn');
        if (siriStart && !siriStart.classList.contains('hidden')) {
          siriStart.focus();
        }
      });
    }
  });
})(window);
